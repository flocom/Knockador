// Cherche une nouvelle version sur GitHub, la vérifie, puis demande au lanceur de redémarrer dessus.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { gunzipSync } from 'node:zlib';
import { Versions, isVersion, newer } from '../launcher/versions.mjs';

const MAX = 40 << 20;
const FILE = /^(package\.json|(launcher|src|public)(\/[A-Za-z0-9_-][A-Za-z0-9._-]*)+)$/;

export class Updater {
  constructor({ base, data, version, agent, idle, restart, log = console, every = 5 * 60_000, first = 20_000 }) {
    Object.assign(this, { base: base.replace(/\/$/, ''), version, agent, idle, restart, log, every, first });
    this.versions = new Versions(data);
    this.lastError = '';
  }

  start() {
    const tick = async (wait) => {
      this.timer = setTimeout(async () => {
        try {
          await this.check();
          this.lastError = '';
        } catch (e) {
          if (e.message !== this.lastError) this.log.error(`Mise à jour : ${e.message}`);
          this.lastError = e.message;
        }
        if (this.timer) tick(this.every);
      }, wait);
    };
    tick(this.first);
  }

  stop() {
    clearTimeout(this.timer);
    this.timer = null;
  }

  /** Rend vrai si une nouvelle version a été installée. */
  async check() {
    const res = await this.#get('version.json', 20_000);
    if (!res) return false; // aucune version publiée pour l'instant
    const r = JSON.parse((await body(res, 4096)).toString());
    if (!isVersion(r.version) || !/^[0-9a-f]{64}$/.test(r.sha256)) throw new Error('la version publiée est illisible');
    if (!newer(r.version, this.version) || this.versions.load().bad.includes(r.version)) return false;
    if (r.node > Number(process.versions.node.split('.')[0])) {
      throw new Error(`la version ${r.version} demande une image plus récente : docker compose up -d --build --pull always`);
    }
    if (!this.idle()) return false; // une recherche est en cours : au prochain passage
    await this.#install(r);
    this.log.log(`Version ${r.version} prête : redémarrage.`);
    await this.restart(r.version, this.versions);
    return true;
  }

  async #install({ version, sha256 }) {
    const res = await this.#get('knockador.json.gz', 5 * 60_000);
    if (!res) throw new Error('le fichier de la version est introuvable');
    const raw = await body(res, MAX);
    if (createHash('sha256').update(raw).digest('hex') !== sha256) throw new Error('le fichier téléchargé ne correspond pas à son empreinte');
    const { files } = JSON.parse(gunzipSync(raw, { maxOutputLength: 4 * MAX }).toString());
    const tmp = path.join(this.versions.root, 'telechargement');
    fs.rmSync(tmp, { recursive: true, force: true });
    for (const [name, content] of Object.entries(files)) {
      if (!FILE.test(name)) throw new Error(`fichier inattendu : ${name}`);
      const to = path.join(tmp, name);
      fs.mkdirSync(path.dirname(to), { recursive: true, mode: 0o700 });
      fs.writeFileSync(to, Buffer.from(content, 'base64'), { mode: 0o600 });
    }
    const { stdout } = await promisify(execFile)(process.execPath, [path.join(tmp, 'src', 'main.mjs'), 'version'], { timeout: 30_000 })
      .catch(() => ({ stdout: '' }));
    if (stdout.trim() !== version) throw new Error(`la version ${version} ne fonctionne pas sur ce serveur`);
    const dir = this.versions.dir(version);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.renameSync(tmp, dir);
  }

  async #get(name, timeout) {
    const res = await fetch(`${this.base}/${name}`, { headers: { 'User-Agent': this.agent }, signal: AbortSignal.timeout(timeout) })
      .catch(() => { throw new Error('GitHub ne répond pas'); });
    if (res.ok) return res;
    await res.body?.cancel();
    if (res.status === 404) return null;
    throw new Error(`GitHub répond HTTP ${res.status}`);
  }
}

async function body(res, max) {
  const parts = [];
  let n = 0;
  for await (const p of res.body) {
    n += p.length;
    if (n > max) throw new Error('fichier trop gros');
    parts.push(p);
  }
  return Buffer.concat(parts);
}
