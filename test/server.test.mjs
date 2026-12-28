import assert from 'node:assert/strict';
import test from 'node:test';
import { Auth } from '../src/auth.mjs';
import { NONE } from '../src/contact.mjs';
import { openDb } from '../src/db.mjs';
import { Searches } from '../src/search.mjs';
import { createServer } from '../src/server.mjs';
import { quiet, until } from './help.mjs';

const PASS = 'motdepasse-de-test';

async function app(t) {
  const db = openDb(':memory:');
  const auth = new Auth(db);
  const c = { key: '1', siret: '', names: [], name: 'Alpha', section: 'I', lat: 1, lon: 1, distance: 5, ...NONE, sources: ['osm'] };
  const osm = { search: async () => ({ companies: [c, { ...c, key: '2', siret: '2', name: 'Beta', section: 'G' }], partial: false }) };
  const searches = new Searches({ db, osm, overture: { search: async () => ({ companies: [] }) }, registry: null, log: quiet });
  const places = { find: async (q) => [{ label: q, lat: 1, lon: 1, country: 'CA' }], at: async () => ({ label: 'Trouvé', country: 'CA' }) };
  const s = createServer({ auth, searches, places, version: '1.2.3', log: quiet });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  t.after(() => (s.closeAllConnections(), s.close()));
  const base = `http://127.0.0.1:${s.address().port}`;
  let cookie = '';
  const call = async (method, path, body, headers = {}) => {
    const res = await fetch(base + path, { method, headers: { cookie, 'x-lang': 'fr', ...(body && { 'content-type': 'application/json' }), ...headers }, body: body && JSON.stringify(body) });
    if (res.headers.get('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
    return res;
  };
  return { call, auth, searches, base };
}

test('parcours complet : installation, recherche, filtre, export, suppression', async (t) => {
  const { call, auth, searches } = await app(t);
  assert.deepEqual(await (await call('GET', '/api/etat')).json(), { configured: false, connected: false, version: '1.2.3' });
  assert.equal((await call('GET', '/api/recherches')).status, 401);
  assert.equal((await call('POST', '/api/installation', { code: 'FAUX', password: PASS })).status, 401);
  assert.equal((await call('POST', '/api/installation', { code: auth.code(), password: 'court' })).status, 400);
  const ok = await call('POST', '/api/installation', { code: auth.code().toLowerCase(), password: PASS }, { 'x-forwarded-proto': 'https' });
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get('set-cookie'), /HttpOnly; SameSite=Lax.*; Secure/);
  assert.equal((await call('POST', '/api/installation', { code: 'X', password: PASS })).status, 409);

  assert.equal((await call('POST', '/api/recherches', { lat: 100, lon: 0, radius: 500 })).status, 400);
  assert.equal((await call('POST', '/api/recherches', { lat: null, lon: 0, radius: 500 })).status, 400);
  assert.equal((await call('POST', '/api/recherches', { lat: 1, lon: 1, radius: 500, sections: ['constructor'] })).status, 400);
  const s = await (await call('POST', '/api/recherches', { lat: 1, lon: 1, radius: 500, sections: [] })).json();
  assert.equal(s.label, 'Trouvé');
  await until(() => searches.idle);
  assert.equal((await (await call('GET', `/api/recherches/${s.id}/entreprises`)).json()).length, 2);
  const csv = await call('GET', `/api/recherches/${s.id}/export.csv?section=G`);
  assert.match(csv.headers.get('content-disposition'), /entreprises-trouve\.csv/);
  const text = await csv.text();
  assert.ok(text.includes('Beta') && !text.includes('Alpha'));
  assert.equal((await call('DELETE', `/api/recherches/${s.id}`)).status, 200);
  assert.equal((await call('GET', `/api/recherches/${s.id}`)).status, 404);
  await call('POST', '/api/deconnexion', {});
  assert.equal((await call('GET', '/api/recherches')).status, 401);
});

test('langue : écran, erreurs et export suivent la demande', async (t) => {
  const { call, auth, searches } = await app(t);
  const say = async (headers) => (await (await call('GET', '/api/recherches', undefined, headers)).json()).error;
  assert.equal(await say({ 'x-lang': 'en' }), 'Please sign in.');
  assert.equal(await say({ 'x-lang': '', 'accept-language': 'fr-FR,fr;q=0.9' }), 'Connectez-vous.');
  assert.equal(await say({ 'x-lang': '', 'accept-language': 'de' }), 'Please sign in.');
  await call('POST', '/api/installation', { code: auth.code(), password: PASS });
  const s = await (await call('POST', '/api/recherches', { lat: 1, lon: 1, radius: 500 })).json();
  await until(() => searches.idle);
  const res = await call('GET', `/api/recherches/${s.id}/export.csv?lang=en`);
  assert.match(res.headers.get('content-disposition'), /businesses-trouve\.csv/);
  assert.match(await res.text(), /^\uFEFF?Name,Legal name/);
});

test('import : complète la liste, survit à une actualisation, refuse un fichier vide', async (t) => {
  const { call, auth, searches } = await app(t);
  await call('POST', '/api/installation', { code: auth.code(), password: PASS });
  const s = await (await call('POST', '/api/recherches', { lat: 1, lon: 1, radius: 500 })).json();
  await until(() => searches.idle);
  const url = `/api/recherches/${s.id}/importer`;
  assert.equal((await call('POST', url, { rows: [] })).status, 400);
  assert.equal((await call('POST', url, { rows: 'x' })).status, 400);
  const rows = [{ name: 'Importée', lat: '1', lon: '1', emails: ['ici@importee.fr'] }];
  assert.deepEqual(await (await call('POST', url, { rows })).json(), { completed: 0, added: 1, ignored: 0 });
  await until(() => searches.idle);
  assert.equal(searches.get(s.id).status, 'fini');
  assert.match(searches.get(s.id).message[0][0], /^Import/);
  searches.again(s.id);
  await until(() => searches.idle);
  assert.ok(searches.companies(s.id).some((c) => c.emails[0] === 'ici@importee.fr'), 'gardée après actualisation');
  searches.db.prepare("UPDATE searches SET status='contacts'").run();
  assert.equal((await call('POST', url, { rows })).status, 409);
  assert.equal((await call('POST', '/api/recherches', { x: 'y'.repeat(30_000) })).status, 413);
});

test('réglages : lecture, changement et mot de passe, seulement une fois connecté', async (t) => {
  const { call, auth } = await app(t);
  assert.equal((await call('GET', '/api/reglages')).status, 401);
  await call('POST', '/api/installation', { code: auth.code(), password: PASS });
  assert.equal((await (await call('GET', '/api/reglages')).json()).options.osm, true);
  assert.equal((await (await call('POST', '/api/reglages', { osm: false })).json()).options.osm, false);
  assert.deepEqual((await (await call('POST', '/api/sites/oublier', {})).json()).sites, 0);
  assert.equal((await call('POST', '/api/motdepasse', { current: 'faux', password: 'nouveau-mot-de-passe' })).status, 401);
  assert.equal((await call('POST', '/api/motdepasse', { current: PASS, password: 'nouveau-mot-de-passe' })).status, 200);
  assert.equal((await call('GET', '/api/reglages')).status, 200, 'cet appareil reste connecté');
});

test('connexion : essais limités, et par visiteur', async (t) => {
  const { call, auth } = await app(t);
  await auth.setup('x', auth.code(), PASS);
  const from = (ip) => ({ 'x-forwarded-for': `9.9.9.9, ${ip}` });
  const bad = await Promise.all(Array.from({ length: 12 }, () => call('POST', '/api/connexion', { password: 'mauvais' }, from('1.1.1.1'))));
  assert.equal(bad.filter((r) => r.status === 401).length, 8);
  assert.equal(bad.filter((r) => r.status === 429).length, 4);
  assert.equal((await call('POST', '/api/connexion', { password: PASS }, from('1.1.1.1'))).status, 429);
  assert.equal((await call('POST', '/api/connexion', { password: PASS }, from('2.2.2.2'))).status, 200);
});

test('nouveau code : l’ancien mot de passe et les connexions ne marchent plus', async (t) => {
  const { call, auth } = await app(t);
  await call('POST', '/api/installation', { code: auth.code(), password: PASS });
  assert.equal((await call('GET', '/api/recherches')).status, 200);
  auth.reset();
  assert.equal((await call('GET', '/api/recherches')).status, 401);
  assert.equal((await call('POST', '/api/connexion', { password: PASS })).status, 409);
});

test('les demandes d’un autre site et les fichiers hors du dossier public sont refusés', async (t) => {
  const { call, base } = await app(t);
  assert.equal((await call('POST', '/api/connexion', { password: PASS }, { 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal((await fetch(`${base}/api/connexion`, { method: 'POST', body: '{}' })).status, 415);
  for (const p of ['/..%2fpackage.json', '/../package.json', '/package.json', '/constructor']) assert.equal((await fetch(base + p)).status, 404);
  const page = await fetch(base + '/');
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /default-src 'self'/);
  // Aucune adresse absolue dans la page : elle marche sur n'importe quelle URL.
  assert.doesNotMatch(await page.text(), /(src|href)="(\/|http)/);
});
