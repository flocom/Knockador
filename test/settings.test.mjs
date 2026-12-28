import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { Auth } from '../src/auth.mjs';
import { NONE } from '../src/contact.mjs';
import { openDb } from '../src/db.mjs';
import { dedupe } from '../src/merge.mjs';
import { Places } from '../src/places.mjs';
import { Searches } from '../src/search.mjs';
import { DEFAULTS, options, setOptions } from '../src/settings.mjs';
import { visit } from '../src/web.mjs';
import { until } from './help.mjs';

const quiet = { error() {}, log() {} };
const row = (key, more) => ({ key, siret: '', names: [key], name: key, legal: '', lat: 48.65, lon: -2.02, distance: 1, address: '', postcode: '', city: '', section: 'G', activity: 'x', ...NONE, sources: ['osm'], ...more });
const at = { label: 'Ici', lat: 48.65, lon: -2.02, country: 'FR', radius: 500, sections: [] };

test('réglages : valeurs connues seulement, base abîmée tolérée', () => {
  const db = openDb(':memory:');
  assert.deepEqual(options(db), DEFAULTS);
  setOptions(db, { osm: false, sites: 'non', rayon: 3, inconnu: 1, __proto__: { x: 1 } });
  assert.deepEqual(options(db), { ...DEFAULTS, osm: false });
  setOptions(db, { rayon: 5000 });
  assert.deepEqual(options(db), { ...DEFAULTS, osm: false, rayon: 5000 });
  db.prepare("UPDATE settings SET value='{' WHERE key='options'").run();
  assert.deepEqual(options(db), DEFAULTS);
});

test('réglages : une base désactivée n’est pas interrogée, les sites non plus', async () => {
  const asked = [];
  const source = (name, companies) => ({ search: async () => (asked.push(name), { companies, partial: false }) });
  const s = new Searches({
    db: openDb(':memory:'), log: quiet, registry: source('registre', []), osm: source('osm', [row('Alpha', { website: 'https://a.fr/' }), row('Bravo')]), overture: source('overture', []),
    labels: [{ contacts: async () => (asked.push('rge'), []) }], directories: { contacts: async () => (asked.push('annuaires'), { rows: [], late: false }) },
    web: { visit: async () => (asked.push('site'), null), gone: async () => false, discover: async () => (asked.push('trouver'), null) },
  });
  const run = async (o) => {
    asked.length = 0;
    s.configure({ registre: true, osm: true, overture: true, annuaires: true, sites: true, trouver: true, ...o });
    const { id } = s.create(at);
    await until(() => s.idle);
    return { seen: asked.toSorted(), ...s.get(id) };
  };
  assert.deepEqual((await run({})).seen, ['annuaires', 'osm', 'overture', 'registre', 'rge', 'site', 'site', 'trouver']); // un site en panne est retenté à la fin
  assert.deepEqual((await run({ registre: false, annuaires: false, sites: false, trouver: false })).seen, ['osm', 'overture']);
  const none = await run({ registre: false, osm: false, overture: false, annuaires: false });
  assert.deepEqual([none.seen, none.status, none.total], [[], 'fini', 0]);
  assert.match(none.message[0][0], /réglages/);
});

test('deux files : une nouvelle liste n’attend pas la lecture des sites de la précédente', async () => {
  let release;
  const wait = new Promise((r) => (release = r));
  const s = new Searches({
    db: openDb(':memory:'), log: quiet, registry: null, overture: { search: async () => ({ companies: [] }) }, osm: { search: async () => ({ companies: [row('Alpha', { website: 'https://a.fr/' })] }) },
    web: { visit: async () => (await wait, { emails: ['x@a.fr'], phones: [], urls: [], form: '', deep: 1 }), gone: async () => false, discover: async () => null },
  });
  const a = s.create({ ...at, country: 'CA' }).id;
  const b = s.create({ ...at, country: 'CA' }).id;
  await until(() => s.get(b).status === 'contacts');
  assert.deepEqual([s.get(a).status, s.companies(b).length, s.idle], ['contacts', 1, false]);
  release();
  await until(() => s.idle);
  assert.deepEqual([a, b].map((id) => [s.get(id).status, s.companies(id)[0].emails[0]]), [['fini', 'x@a.fr'], ['fini', 'x@a.fr']]);
  assert.deepEqual([s.settings.sites, s.forget().sites], [1, 0]);
});

test('doublons : même nom et même téléphone à quelques pas', () => {
  const p = { phones: ['+33299000001'] };
  const list = dedupe([
    row('Le Studio', { ...p, key: '1' }), row('LE STUDIO', { ...p, key: '2', siret: '1', emails: ['a@b.fr'], sources: ['registre', 'osm'] }), row('Le Studio', { ...p, key: '3', lat: 48.66 }),
    row('Intérim Zéphyr', { ...p, key: '4', siret: '2' }), row('Intérim Zéphyr', { ...p, key: '5', siret: '3' }), row('Cabinet', { ...p, key: '6', section: 'M' }), row('Le Studio', { key: '7', lat: 48.652 }),
  ]);
  assert.deepEqual(list.map((c) => c.key), ['2', '3', '4', '6', '7']);
  assert.deepEqual([list[0].emails, list[0].phones], [['a@b.fr'], ['+33299000001']]);
});

test('mot de passe : l’actuel est exigé, les autres appareils sont déconnectés', async () => {
  const auth = new Auth(openDb(':memory:'));
  const req = (t) => ({ headers: { cookie: `${auth.cookie({ headers: {} }, t).split('=')[0]}=${t}` } });
  const first = await auth.setup('a', auth.code(), 'premier-mot-de-passe');
  await assert.rejects(auth.change('a', 'faux', 'second-mot-de-passe'), { status: 401 });
  await assert.rejects(auth.change('a', 'premier-mot-de-passe', 'court'), { status: 400 });
  assert.ok(auth.check(req(first)));
  const second = await auth.change('a', 'premier-mot-de-passe', 'second-mot-de-passe');
  assert.deepEqual([auth.check(req(first)), auth.check(req(second))], [false, true]);
  await assert.rejects(auth.login('a', 'premier-mot-de-passe'), { status: 401 });
  await auth.login('a', 'second-mot-de-passe');
});

async function serve(t, answer) {
  const s = http.createServer(answer);
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  t.after(() => (s.closeAllConnections(), s.close()));
  return `http://127.0.0.1:${s.address().port}`;
}

test('lieux : un code postal français passe avant l’étranger, et la France secourt une panne', async (t) => {
  let broken = false;
  const base = await serve(t, (req, res) => {
    if (broken) return res.writeHead(503).end();
    return res.end(JSON.stringify({ features: [{ geometry: { coordinates: [26, 51] }, properties: { name: '35400', country: 'Ukraine', countrycode: 'UA' } }] }));
  });
  const town = (label, postcode, score = 0.9) => ({ geometry: { coordinates: [-2, 48.6] }, properties: { label, name: label, postcode, city: label, context: '35, Ille-et-Vilaine, Bretagne', score } });
  const france = await serve(t, (req, res) => {
    const q = new URL(req.url, 'http://x').searchParams.get('q');
    res.end(JSON.stringify({ features: q === '35400' ? [town('Saint-Malo', '35400')] : q === '75001' ? [town('Paris', '75001'), town('Paris 1er Arrondissement', '75001')] : q === 'dinan' ? [town('Dinan', '22100')] : [town('Au hasard', '1', 0.2)] }));
  });
  const asked = [];
  const spare = await serve(t, (req, res) => {
    asked.push(req.url);
    const r = { name: 'Tokyo', lat: '35.6', lon: '139.7', address: { city: 'Tokyo', country: 'Japon', country_code: 'jp' } };
    res.end(JSON.stringify(req.url.startsWith('/reverse') ? r : [r]));
  });
  const p = new Places({ base, france, spare, agent: 'test', wait: 1 });
  assert.deepEqual((await p.find('35400')).map((x) => [x.label, x.country]), [['Saint-Malo, 35400, Bretagne, France', 'FR'], ['35400, Ukraine', 'UA']]);
  assert.match((await p.find('75001'))[0].label, /1er Arrondissement/);
  broken = true;
  assert.equal((await p.find('dinan'))[0].country, 'FR');
  await assert.rejects(p.find('tokyo'));
  assert.equal(asked.length, 0, 'Nominatim interdit les suggestions pendant la frappe');
  assert.deepEqual(await p.find('tokyo', 'fr', true), [{ label: 'Tokyo, Japon', lat: 35.6, lon: 139.7, country: 'JP' }]);
  assert.equal((await p.at(35.6, 139.7)).country, 'JP');
});

test('visite : un site très lent est abandonné sans perdre ce qui a été lu', async (t) => {
  const real = Date.now;
  t.after(() => (Date.now = real));
  const url = await serve(t, (req, res) => {
    if (req.url === '/') {
      const now = real();
      Date.now = () => now + 60_000; // le délai du site est dépassé après l'accueil
    }
    res.writeHead(200, { 'content-type': 'text/html' }).end('02 99 00 00 01 <a href="/contact">Contact</a>');
  });
  const r = await visit(`${url}/`, { agent: 'test', any: true, gap: 1, country: 'FR' });
  assert.deepEqual([r.phones, r.emails], [['02 99 00 00 01'], []]);
});
