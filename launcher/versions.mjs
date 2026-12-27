// Versions installées dans /data. Partagé par le lanceur (dans l'image) et par l'application.
// Le format d'etat.json est un contrat entre les versions : ne jamais le changer.
import fs from 'node:fs';
import path from 'node:path';

export const RESTART = 75; // code de sortie : « relance-moi sur la nouvelle version »
export const MAX_STARTS = 3; // essais laissés à une nouvelle version
export const DB_FILE = 'knockador.db';

const VERSION = /^\d{1,5}\.\d{1,5}\.\d{1,5}$/;
export const isVersion = (v) => typeof v === 'string' && VERSION.test(v);

/** Dit si a est plus récente que b. Une version illisible ne l'est jamais. */
export function newer(a, b) {
  if (!isVersion(a) || !isVersion(b)) return false;
  const x = a.split('.').map(Number);
  const y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

export class Versions {
  constructor(data) {
    this.data = data;
    this.root = path.join(data, 'versions');
    this.file = path.join(this.root, 'etat.json');
    this.copy = path.join(this.root, 'avant.db');
  }

  dir(v) {
    return path.join(this.root, v);
  }

  load() {
    let s = {};
    try {
      s = JSON.parse(fs.readFileSync(this.file, 'utf8')) ?? {};
    } catch {}
    return {
      active: isVersion(s.active) ? s.active : '',
      trial: isVersion(s.trial) ? s.trial : '',
      starts: Number.isInteger(s.starts) ? s.starts : 0,
      bad: Array.isArray(s.bad) ? s.bad.filter(isVersion) : [],
    };
  }

  save(s) {
    fs.mkdirSync(this.root, { recursive: true, mode: 0o700 });
    const tmp = this.file + '.tmp';
    const fd = fs.openSync(tmp, 'w', 0o600);
    try {
      fs.writeSync(fd, JSON.stringify(s));
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, this.file);
  }

  /** Met une version téléchargée à l'essai pour le prochain démarrage. */
  prepare(v) {
    this.save({ ...this.load(), trial: v, starts: 0 });
  }

  /** Choisit la version à lancer. Rend { version, dir, trial } ; dir vide : celle de l'image. */
  choose(image) {
    const s = this.load();
    if (s.trial && !newer(s.trial, image)) {
      s.trial = ''; // l'image a été reconstruite entre-temps
      this.save(s);
    }
    if (s.trial) {
      if (s.starts < MAX_STARTS && this.#complete(s.trial)) {
        s.starts++;
        this.save(s);
        return { version: s.trial, dir: this.dir(s.trial), trial: true };
      }
      this.#restore();
      s.bad = [...s.bad, s.trial].slice(-20);
      s.trial = '';
      s.starts = 0;
      this.save(s);
    }
    if (newer(s.active, image) && this.#complete(s.active)) {
      return { version: s.active, dir: this.dir(s.active), trial: false };
    }
    return { version: image, dir: '', trial: false };
  }

  /** La version à l'essai a démarré : elle devient la version en service. */
  confirm(v) {
    const s = this.load();
    if (s.trial !== v) return;
    this.save({ ...s, active: v, trial: '', starts: 0 });
    fs.rmSync(this.copy, { force: true });
    for (const name of fs.readdirSync(this.root)) {
      if (isVersion(name) && name !== v) fs.rmSync(this.dir(name), { recursive: true, force: true });
    }
  }

  #complete(v) {
    return fs.existsSync(path.join(this.dir(v), 'src', 'main.mjs'));
  }

  // Rien n'a été servi par la version ratée : la copie de la base est encore à jour.
  #restore() {
    if (!fs.existsSync(this.copy)) return;
    const db = path.join(this.data, DB_FILE);
    fs.rmSync(db + '-wal', { force: true });
    fs.rmSync(db + '-shm', { force: true });
    fs.renameSync(this.copy, db);
  }
}
