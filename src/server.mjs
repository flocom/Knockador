// Pages et API. Aucune adresse n'est écrite en dur : l'application marche sur l'URL qui l'ouvre.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import { SECTIONS, filter } from '../public/filters.js';
import { pick, tr } from '../public/i18n.js';
import { activityIn } from './activity.mjs';
import { clean } from './importer.mjs';
import { fail } from './auth.mjs';
import { toCsv } from './csv.mjs';
import { pasted } from './web.mjs';

const zip = promisify(gzip);
const GOAL = 5000; // entreprises avec e-mail, au plus
const READS = 6; // lectures d'un clic en même temps
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png' };
const HEADERS = {
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data: https://tile.openstreetmap.org; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'Referrer-Policy': 'strict-origin-when-cross-origin', // les cartes d'OpenStreetMap demandent l'origine
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
};

export function createServer({ auth, searches, places, version, log = console }) {
  const files = load(ROOT);

  const routes = {
    'GET etat': (c) => ({ configured: auth.configured, connected: auth.check(c.req), version }),
    'POST installation': async (c) => enter(c, await auth.setup(c.client, c.body.code, c.body.password)),
    'POST connexion': async (c) => enter(c, await auth.login(c.client, c.body.password)),
    'POST deconnexion': (c) => {
      auth.logout(c.req);
      return enter(c, '');
    },
    'GET reglages': () => searches.settings,
    'POST reglages': (c) => searches.configure(c.body),
    'POST motdepasse': async (c) => enter(c, await auth.change(c.client, c.body.current, c.body.password)),
    'POST sites/oublier': () => searches.forget(),
    'GET lieux': async (c) => {
      const q = (c.query.get('q') ?? '').trim().slice(0, 200);
      return q.length < 2 ? [] : outside(places.find(q, c.lang, c.query.has('valider')));
    },
    'GET lieu': (c) => outside(places.at(number(c.query.get('lat'), -90, 90), number(c.query.get('lon'), -180, 180), c.lang)),
    'GET recherches': () => searches.list(),
    'POST recherches': async (c) => {
      const b = c.body;
      const lat = number(b.lat, -90, 90);
      const lon = number(b.lon, -180, 180);
      const radius = Math.round(number(b.radius, 50, 50_000));
      const sections = Array.isArray(b.sections) ? [...new Set(b.sections)] : [];
      if (sections.some((s) => !Object.hasOwn(SECTIONS, s))) throw fail(400, 'Activité inconnue.');
      const goal = Math.round(number(b.goal ?? 0, 0, GOAL));
      let label = String(b.label ?? '').trim().slice(0, 200);
      let country = String(b.country ?? '').toUpperCase();
      if (!/^[A-Z]{2}$/.test(country) || !label) {
        const p = await places.at(lat, lon, c.lang).catch(() => null); // la recherche marche aussi sans nom de lieu
        label ||= p?.label ?? `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
        country = p?.country ?? '';
      }
      return searches.create({ label, lat, lon, country, radius, sections, goal });
    },
    'GET recherches/:id': (c) => c.search,
    'DELETE recherches/:id': (c) => (searches.remove(c.search.id), { ok: true }),
    'POST recherches/:id/objectif': (c) => searches.aim(c.search.id, Math.round(number(c.body.goal, 0, GOAL))),
    'POST recherches/:id/relancer': (c) => searches.again(c.search.id),
    'POST recherches/:id/importer': (c) => {
      const rows = Array.isArray(c.body.rows) ? clean(c.body.rows) : [];
      if (!rows.length) throw fail(400, 'Aucune entreprise reconnue dans ce fichier. Il faut une colonne de nom et au moins un contact.');
      if (searches.busy(c.search.id)) throw fail(409, 'Attendez la fin de la recherche en cours.');
      return searches.import(c.search.id, rows);
    },
    // Une seule entreprise : lecture demandée d'un clic, texte collé, ajout et retrait à la main.
    'POST recherches/:id/lire': async (c) => {
      if (searches.reading >= READS) throw fail(429, 'Trop de lectures en même temps. Réessayez dans un instant.');
      const r = there(await searches.read(settled(c), key(c)));
      return { ...r, company: view(c)(r.company) };
    },
    'POST recherches/:id/texte': (c) => pasted(typeof c.body.text === 'string' ? c.body.text : '', c.search.country, searches.companies(c.search.id).find((x) => x.key === key(c)) ?? null),
    'POST recherches/:id/completer': (c) => {
      const list = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, 12).map((x) => x.trim().slice(0, 300)) : []);
      const r = there(searches.complete(settled(c), key(c), { emails: list(c.body.emails), phones: list(c.body.phones), urls: list(c.body.urls) }));
      if (!r) throw fail(400, 'Aucun contact valable à ajouter.');
      return view(c)(r);
    },
    'POST recherches/:id/retirer': (c) => view(c)(there(searches.withdraw(settled(c), key(c), String(c.body.value ?? '')))),
    'GET recherches/:id/entreprises': (c) => companies(c),
    'GET recherches/:id/export.csv': (c) => {
      const g = (k) => c.query.get(k) ?? '';
      const list = filter(companies(c), { q: g('q'), section: g('section'), contact: g('contact'), nosite: g('nosite'), staff: g('staff'), optout: g('optout') });
      const slug = c.search.label.normalize('NFD').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50).toLowerCase() || 'liste';
      c.res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      c.res.setHeader('Content-Disposition', `attachment; filename="${c.lang === 'fr' ? 'entreprises' : 'businesses'}-${slug}.csv"`);
      return Buffer.from(toCsv(list, c.lang));
    },
  };
  const view = (c) => ({ names, ...x }) => ({ ...x, activity: activityIn(c.lang, x) });
  const companies = (c) => searches.companies(c.search.id).map(view(c));
  const key = (c) => String(c.body.key ?? '');
  const there = (r) => {
    if (r === undefined) throw fail(404, 'Cette entreprise n’est plus dans la liste.');
    return r;
  };
  /** Une liste en train d'être refaite effacerait l'ajout. */
  const settled = (c) => {
    if (['attente', 'encours'].includes(c.search.status)) throw fail(409, 'Attendez la fin de la recherche en cours.');
    return c.search.id;
  };
  const open = new Set(['GET etat', 'POST installation', 'POST connexion']);

  function enter(c, token) {
    c.res.setHeader('Set-Cookie', auth.cookie(c.req, token));
    return { ok: true };
  }

  async function api(req, res, url) {
    const parts = url.pathname.slice(5).split('/');
    const id = parts[0] === 'recherches' && parts[1];
    const name = `${req.method} ${id ? ['recherches', ':id', ...parts.slice(2)].join('/') : parts.join('/')}`;
    if (!Object.hasOwn(routes, name)) throw fail(404, 'Adresse inconnue.');
    if (req.method !== 'GET') sameSite(req);
    if (!open.has(name) && !auth.check(req)) throw fail(401, 'Connectez-vous.');
    const c = { req, res, query: url.searchParams, client: client(req), lang: language(req, url) };
    if (id) {
      c.search = /^\d{1,15}$/.test(id) && searches.get(Number(id));
      if (!c.search) throw fail(404, 'Cette recherche n’existe plus.');
    }
    if (req.method === 'POST') c.body = await json(req, name.endsWith('/importer') ? 12_000_000 : name.endsWith('/texte') ? 1_000_000 : 20_000);
    const out = await routes[name](c);
    if (Buffer.isBuffer(out)) return send(req, res, 200, out);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    return send(req, res, 200, Buffer.from(JSON.stringify(out ?? null)));
  }

  return http.createServer(async (req, res) => {
    for (const [k, v] of Object.entries(HEADERS)) res.setHeader(k, v);
    try {
      const url = new URL(req.url, 'http://local');
      if (url.pathname === '/sante') return res.end('ok');
      if (url.pathname.startsWith('/api/')) {
        res.setHeader('Cache-Control', 'no-store');
        return await api(req, res, url);
      }
      const file = files.get(url.pathname === '/' ? '/index.html' : url.pathname);
      if (!file || !['GET', 'HEAD'].includes(req.method)) throw fail(404, 'Page introuvable.');
      res.setHeader('Content-Type', file.type);
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('ETag', `"${version}"`);
      if (req.headers['if-none-match'] === `"${version}"`) return res.writeHead(304).end();
      return await send(req, res, 200, file.data);
    } catch (e) {
      if (!e.status) log.error(e);
      if (res.headersSent) return res.destroy();
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.writeHead(e.status ?? 500).end(JSON.stringify({ error: tr(language(req), e.status ? e.message : 'Erreur interne. Consultez les journaux.', e.values) }));
    }
  });
}

async function send(req, res, status, data) {
  if (data.length > 1400 && /\bgzip\b/.test(req.headers['accept-encoding'] ?? '') && !/png/.test(res.getHeader('Content-Type'))) {
    data = await zip(data, { level: 5 });
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Vary', 'Accept-Encoding');
  }
  res.writeHead(status, { 'Content-Length': data.length });
  res.end(req.method === 'HEAD' ? undefined : data);
}

function load(root) {
  const out = new Map();
  for (const f of fs.readdirSync(root, { recursive: true, withFileTypes: true })) {
    const type = TYPES[path.extname(f.name)];
    if (!f.isFile() || !type) continue;
    const full = path.join(f.parentPath, f.name);
    out.set('/' + path.relative(root, full).split(path.sep).join('/'), { type, data: fs.readFileSync(full) });
  }
  return out;
}

// Langue demandée par l'écran, sinon celle du navigateur.
const language = (req, url) => pick([url?.searchParams.get('lang'), req.headers['x-lang'], ...String(req.headers['accept-language'] ?? '').split(',')].filter(Boolean).map((l) => l.trim()));

// Le port n'est ouvert que sur le serveur : la dernière adresse est posée par le proxy.
const client = (req) => String(req.headers['x-forwarded-for'] ?? '').split(',').pop().trim() || req.socket.remoteAddress;

/** Refuse une écriture envoyée par un autre site. */
function sameSite(req) {
  const site = req.headers['sec-fetch-site'];
  if (site && site !== 'same-origin' && site !== 'none') throw fail(403, 'Demande refusée.');
  if (req.method === 'POST' && !/^application\/json\b/.test(req.headers['content-type'] ?? '')) throw fail(415, 'Format refusé.');
}

async function json(req, max) {
  let raw = '';
  req.setEncoding('utf8');
  for await (const p of req) if ((raw += p).length > max) throw fail(413, 'Demande trop longue.');
  try {
    const v = JSON.parse(raw || '{}');
    if (v && typeof v === 'object') return v;
  } catch {}
  throw fail(400, 'Demande illisible.');
}

function number(v, min, max) {
  const n = v === '' || v === null || v === undefined ? NaN : Number(v);
  if (!(n >= min && n <= max)) throw fail(400, 'Valeur hors limites.');
  return n;
}

const outside = (p) => p.catch((e) => { throw Object.assign(fail(502, 'La recherche de lieux ne répond pas ({e}).'), { values: { e: e.message } }); });
