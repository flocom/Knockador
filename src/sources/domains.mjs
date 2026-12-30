// Tous les noms de domaine en .fr (Afnic, licence ouverte) : le site d'une entreprise porte souvent son nom.
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip, createGzip, createInflateRaw } from 'node:zlib';
import { PLAIN, clues, company, cores, explained, townOf } from '../names.mjs';

const LIFE = 30 * 24 * 3600_000;
const EACH = 8; // sites essayés au plus par entreprise
const PAGE = 'https://www.afnic.fr/produits-services/services-associes/donnees-partagees/';

/** Contenu du seul fichier d'une archive zip, au fil de la lecture : l'en-tête est retiré, le reste est compressé tel quel. */
export function unzip() {
  let head = Buffer.alloc(0);
  let open = false;
  return new Transform({
    transform(part, _, done) {
      if (open) return done(null, part);
      head = Buffer.concat([head, part]);
      if (head.length < 30) return done();
      if (head.readUInt32LE(0) !== 0x04034b50 || head.readUInt16LE(8) !== 8) return done(new Error('archive illisible'));
      const start = 30 + head.readUInt16LE(26) + head.readUInt16LE(28);
      if (head.length < start) return done();
      open = true;
      return done(null, head.subarray(start));
    },
  });
}

export class Domains {
  #loading = null;

  constructor({ page = PAGE, cache, agent, log = console, patience = 120_000 } = {}) {
    Object.assign(this, { page, cache, agent, log, patience });
  }

  /** Noms de domaine possibles de chaque entreprise. `late` : la liste se télécharge encore. */
  async match(companies, signal, wanted = new Set()) {
    const found = new Map();
    const real = new Set();
    if (!companies.length) return { found, late: false };
    let timer;
    const file = await Promise.race([
      this.#ready().catch((e) => (this.log.error(`Noms de domaine : ${e.message}`), '')),
      new Promise((ok) => (timer = setTimeout(ok, this.patience, null))),
      new Promise((ok) => signal?.addEventListener('abort', () => ok(''), { once: true })),
    ]);
    clearTimeout(timer);
    signal?.throwIfAborted();
    if (!file) return { found, late: file === null };
    const names = new Map();
    const words = new Map();
    for (const c of companies) {
      words.set(c, company(c));
      const plain = new Set([...PLAIN, ...townOf(c).split(' '), townOf(c).replace(/ /g, '')].filter(Boolean));
      for (const n of [...cores(c).keys(), ...clues(c).filter((n) => !explained(n, plain))]) names.has(n) ? names.get(n).push(c) : names.set(n, [c]);
    }
    const hit = (c, host, exact) => {
      if (!found.has(c)) found.set(c, []);
      found.get(c).push([exact ? 0 : 1, host]);
    };
    let n = 0;
    for await (const label of readline.createInterface({ input: fs.createReadStream(file).pipe(createGunzip()) })) {
      if (++n % 50_000 === 0) {
        await new Promise(setImmediate); // le serveur répond pendant la lecture
        signal?.throwIfAborted();
      }
      if (wanted.has(`${label}.fr`)) real.add(`${label}.fr`);
      const s = label.replaceAll('-', '');
      for (const c of names.get(s) ?? []) hit(c, `${label}.fr`, true);
      for (let i = 4; i < s.length; i++) {
        for (const c of names.get(s.slice(0, i)) ?? []) if (explained(s.slice(i), words.get(c))) hit(c, `${label}.fr`);
        for (const c of names.get(s.slice(i)) ?? []) if (explained(s.slice(0, i), words.get(c))) hit(c, `${label}.fr`);
      }
    }
    for (const [c, list] of found) found.set(c, [...new Set(list.sort((a, b) => a[0] - b[0]).map((x) => x[1]))].slice(0, EACH));
    // La liste ne dit rien des noms de moins de quatre lettres.
    return { found, late: false, absent: (host) => wanted.has(host) && host.length > 6 && !real.has(host) };
  }

  #ready() {
    const file = path.join(this.cache, 'domaines-1.gz');
    const age = Date.now() - (fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0);
    if (age < LIFE) return Promise.resolve(file);
    this.#loading ??= this.#download(file).catch((e) => {
      if (!fs.existsSync(file)) throw e;
      this.log.error(`Noms de domaine : ${e.message}`);
      return file;
    }).finally(() => (this.#loading = null));
    return this.#loading;
  }

  async #download(file) {
    const headers = { 'User-Agent': this.agent };
    const home = await fetch(this.page, { headers, signal: AbortSignal.timeout(30_000) });
    const url = (await home.text()).match(/https?:\/\/[^"'\s]+OPENDATA_A-NomsDeDomaine[^"'\s]*\.zip/)?.[0];
    if (!url || new URL(url).hostname !== new URL(this.page).hostname) throw new Error('fichier introuvable');
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(20 * 60_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    fs.mkdirSync(this.cache, { recursive: true, mode: 0o700 });
    const part = `${file}.part`;
    const raw = createInflateRaw();
    const out = createGzip();
    const written = pipeline(out, fs.createWriteStream(part, { mode: 0o600 }));
    written.catch(() => {}); // attendu plus bas : un disque plein ne doit pas arrêter le serveur
    try {
      const flow = pipeline(Readable.fromWeb(res.body), unzip(), raw);
      flow.catch(() => {});
      let n = 0;
      for await (const line of readline.createInterface({ input: raw, crlfDelay: Infinity })) {
        const cells = line.split(';');
        // Dernière colonne : date d'abandon. Les noms accentués et les sous-domaines sont laissés de côté.
        const label = cells.at(-1).trim() === '' && cells[0].match(/^([a-z0-9-]{4,50})\.fr$/)?.[1];
        if (!label) continue;
        n++;
        if (!out.write(`${label}\n`)) await Promise.race([once(out, 'drain'), written]);
      }
      await flow;
      out.end();
      await written;
      if (!n) throw new Error('liste vide');
      fs.renameSync(part, file);
      return file;
    } catch (e) {
      out.destroy();
      fs.rmSync(part, { force: true });
      throw e;
    }
  }
}
