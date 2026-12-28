// Un seul compte : un mot de passe choisi au premier lancement avec le code affiché dans les journaux.
import { createHash, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { dropSetting, getSetting, setSetting, tx } from './db.mjs';

const derive = promisify(scrypt);
const COOKIE = 'knockador';
const LIFE = 30 * 24 * 3600; // secondes
const COST = { N: 32768, r: 8, p: 1, maxmem: 64 << 20 };
const TRIES = 8;
const WINDOW = 15 * 60_000;

const sha = (s) => createHash('sha256').update(s).digest('hex');
const same = (a, b) => timingSafeEqual(Buffer.from(sha(a)), Buffer.from(sha(b)));

export class Auth {
  #fails = new Map();

  constructor(db, now = Date.now) {
    this.db = db;
    this.now = now;
  }

  get configured() {
    return getSetting(this.db, 'password') !== '';
  }

  /** Code à saisir pour choisir le mot de passe. */
  code() {
    let c = getSetting(this.db, 'setup_code');
    if (!c) {
      const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      c = Array.from({ length: 12 }, () => abc[randomInt(abc.length)]).join('').replace(/(.{4})(?=.)/g, '$1-');
      setSetting(this.db, 'setup_code', c);
    }
    return c;
  }

  /** Oublie le mot de passe et toutes les connexions. */
  reset() {
    tx(this.db, () => {
      dropSetting(this.db, 'password');
      dropSetting(this.db, 'setup_code');
      this.db.exec('DELETE FROM sessions');
    });
    return this.code();
  }

  async setup(client, code, password) {
    this.#guard(client);
    if (this.configured) throw fail(409, 'Un mot de passe est déjà choisi.');
    const clean = String(code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!same(clean, this.code().replaceAll('-', ''))) this.#miss(client, 'Ce code n’est pas le bon.');
    if (typeof password !== 'string' || password.length < 10 || password.length > 200) {
      throw fail(400, 'Choisissez un mot de passe d’au moins 10 caractères.');
    }
    const secret = await seal(password);
    if (this.configured) throw fail(409, 'Un mot de passe est déjà choisi.');
    setSetting(this.db, 'password', secret);
    dropSetting(this.db, 'setup_code');
    return this.#open();
  }

  /** Change le mot de passe et ferme toutes les sessions. Rend une nouvelle session pour cet appareil. */
  async change(client, current, password) {
    await this.#verify(client, current);
    if (typeof password !== 'string' || password.length < 10 || password.length > 200) throw fail(400, 'Choisissez un mot de passe d’au moins 10 caractères.');
    setSetting(this.db, 'password', await seal(password));
    this.db.exec('DELETE FROM sessions');
    return this.#open();
  }

  async login(client, password) {
    await this.#verify(client, password);
    return this.#open();
  }

  async #verify(client, password) {
    this.#guard(client);
    const saved = getSetting(this.db, 'password');
    if (!saved) throw fail(409, 'Aucun mot de passe n’est encore choisi.');
    if (typeof password !== 'string' || password.length > 200) throw fail(400, 'Mot de passe illisible.');
    // Compté avant le calcul : des essais simultanés ne contournent pas la limite.
    this.#count(client);
    const [salt, hash] = saved.split('.').map((x) => Buffer.from(x, 'base64'));
    if (!timingSafeEqual(await derive(password, salt, 32, COST), hash)) throw fail(401, 'Mot de passe incorrect.');
    this.#fails.delete(client);
  }

  logout(req) {
    const t = token(req);
    if (t) this.db.prepare('DELETE FROM sessions WHERE hash=?').run(sha(t));
  }

  check(req) {
    const t = token(req);
    if (!t || !this.configured) return false;
    const row = this.db.prepare('SELECT created_at FROM sessions WHERE hash=?').get(sha(t));
    return !!row && this.now() / 1000 - row.created_at < LIFE;
  }

  cookie(req, value) {
    const https = String(req.headers['x-forwarded-proto'] ?? '').split(',')[0].trim() === 'https';
    return `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${value ? LIFE : 0}${https ? '; Secure' : ''}`;
  }

  #open() {
    const now = Math.floor(this.now() / 1000);
    const t = randomBytes(32).toString('base64url');
    this.db.prepare('DELETE FROM sessions WHERE created_at<?').run(now - LIFE);
    this.db.prepare('INSERT INTO sessions VALUES(?,?)').run(sha(t), now);
    return t;
  }

  #guard(client) {
    const f = this.#fails.get(client);
    if (f && this.now() - f.at > WINDOW) this.#fails.delete(client);
    else if (f && f.n >= TRIES) throw fail(429, 'Trop d’essais. Réessayez dans 15 minutes.');
  }

  #count(client) {
    if (this.#fails.size > 5000) this.#fails.clear();
    const f = this.#fails.get(client) ?? { n: 0, at: this.now() };
    f.n++;
    this.#fails.set(client, f);
  }

  #miss(client, message) {
    this.#count(client);
    throw fail(401, message);
  }
}

async function seal(password) {
  const salt = randomBytes(16);
  return `${salt.toString('base64')}.${(await derive(password, salt, 32, COST)).toString('base64')}`;
}

function token(req) {
  for (const part of String(req.headers.cookie ?? '').split(';')) {
    const [k, v] = part.trim().split('=');
    if (k === COOKIE) return v;
  }
  return '';
}

export function fail(status, message) {
  return Object.assign(new Error(message), { status });
}
