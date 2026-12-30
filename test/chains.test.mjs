// Enseignes : l'adresse du bon magasin, jamais celle du siège ni d'un magasin voisin.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';
import { openDb } from '../src/db.mjs';
import { Searches } from '../src/search.mjs';
import { ROLE, beside, extract, own, visit } from '../src/web.mjs';
import { quiet, until } from './help.mjs';

const shop = (o) => ({ name: 'Zoupla', aka: '', legal: '', siret: '', siren: '', naf: '', headcount: '', created: '', form: '', phones: [], emails: [], links: [], website: '', address: '', postcode: '35000', city: 'Rennes', lat: 48.11, lon: -1.68, ...o });

test('page d’un magasin : l’adresse écrite à côté de son téléphone, pas celles du siège, des voisins ou des clients', () => {
  const html = `<div>Garage Kermo <a href="tel:0299000001">02 99 00 00 01</a> <a href="mailto:atelier@kermo-auto.test">Écrire</a></div>
    <div>${'Nos services. '.repeat(80)}</div><div>Autre garage 02 99 00 00 02 voisin-invente@orange.fr</div><footer>info@siege-zoupla.test</footer>`;
  const all = ['info@siege-zoupla.test', 'voisin-invente@orange.fr', 'atelier@kermo-auto.test'];
  assert.equal(beside(html, all, shop({ phones: ['+33299000001'] }), 'FR'), 'atelier@kermo-auto.test');
  assert.equal(beside(html, all, shop({ phones: ['+33299000009'] }), 'FR'), '', 'son téléphone n’y est pas : aucune preuve');
});

test('sans téléphone connu, celui écrit à côté de sa rue sert de repère', () => {
  const html = `<script type="application/ld+json">{"streetAddress":"12 RUE DU PUITS","addressLocality":"RENNES","postalCode":"35000","telephone":"02 99 00 00 01"},"publisher":{"name":"Zoupla France, le réseau de garages près de chez vous","email":"info@siege-zoupla.test"}</script>
    <script>{"phoneNumber":"02 99 00 00 01","email":"atelier@kermo-auto.test"}</script>`;
  const all = ['info@siege-zoupla.test', 'atelier@kermo-auto.test'];
  assert.equal(beside(html, all, shop({ address: '12 rue du Puits' }), 'FR'), 'atelier@kermo-auto.test');
  assert.equal(beside(html, all, shop({ address: '14 rue du Puits' }), 'FR'), '');
});

test('adresse d’un autre nom de domaine, acceptée pour ce magasin seulement', () => {
  const c = shop({ name: 'Garage Kermo', phones: ['+33299000001'], website: 'https://zoupla.test/garage/kermo' });
  const found = { emails: ['info@tresgrandreseau.test'], phones: [], urls: [], mine: { '+33299000001': 'atelier@kermo-auto.test' } };
  assert.deepEqual(own(c, found, 'FR').emails, ['atelier@kermo-auto.test']);
  assert.deepEqual(own({ ...c, phones: ['+33299000005'] }, found, 'FR').emails, []);
  // La boîte au nom de la ville l'emporte sur le standard écrit près d'un numéro national.
  assert.deepEqual(own(c, { ...found, emails: ['ventes@zoupla.test', 'rennes@zoupla.test'], mine: { '+33299000001': 'ventes@zoupla.test' } }, 'FR').emails, ['rennes@zoupla.test']);
});

test('boîtes « ville-quartier@ » des salons voisins écartées', () => {
  const near = [['rennes-gare', '35000 Rennes'], ['vannes-cc', '56000 Vannes'], ['lorient-port', '56100 Lorient'], ['quimper-halles', '29000 Quimper'], ['brest-siam', '29200 Brest'], ['laval-cc', '53000 Laval']];
  const html = `${near.map(([b, t]) => `<p>${t} <a href="mailto:${b}@zoupla.test">${b}</a></p>`).join('')}<p>voisin-invente@orange.fr</p>`;
  assert.deepEqual(extract(html, 'https://www.zoupla.test/salons/rennes', { names: ['Zoupla'], town: ['rennes'], country: 'FR' }).emails, ['rennes-gare@zoupla.test']);
});

test('boîtes « rpd. » : protection des données, pas un contact', () => {
  assert.ok(ROLE.test('rpd.ouest@labo.test'));
  assert.ok(!ROLE.test('contact@rpdesign.test'));
});

test('page seule : ni contact, ni mentions légales, ni accueil si elle a disparu', async (t) => {
  const asked = [];
  const s = createServer((q, r) => {
    asked.push(q.url);
    if (q.url === '/robots.txt' || q.url.endsWith('/ferme')) return r.writeHead(404).end();
    return r.setHeader('content-type', 'text/html').end('<a href="/contact">Contact</a> <a href="/mentions-legales">Mentions</a>');
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  t.after(() => (s.closeAllConnections(), s.close()));
  const base = `http://127.0.0.1:${s.address().port}`;
  const ask = { agent: 'x', any: true, gap: 0, resolve: undefined, lone: true, country: 'FR' };
  assert.deepEqual((await visit(`${base}/magasins/rennes`, ask)).emails, []);
  assert.equal((await visit(`${base}/magasins/ferme`, ask)).dead, false);
  assert.deepEqual(asked, ['/robots.txt', '/magasins/rennes', '/robots.txt', '/magasins/ferme']);
});

/** Lance une recherche sur ces magasins ; « page » dit ce que montre chaque adresse. */
async function run(t, shops, page) {
  const db = openDb(':memory:');
  t.after(() => db.close());
  const asked = [];
  const s = new Searches({
    db, log: quiet, pause: 0, registry: { search: async () => ({ companies: [] }) }, overture: { search: async () => ({ companies: [] }) }, osm: { search: async () => ({ companies: structuredClone(shops) }) },
    web: { gone: async () => false, discover: async () => null, visit: async (url, { lone }) => (asked.push([url, lone]), { emails: [], phones: [], urls: [], form: '', dead: false, deep: 99, ...page(url) }) },
  });
  t.after(() => s.stop());
  const { id } = s.create({ label: 'Rennes', lat: 48.11, lon: -1.68, country: 'fr', radius: 5000, sections: [] });
  await until(() => s.get(id).status === 'fini');
  return { asked, list: s.companies(id) };
}
const NAMES = ['Kermo', 'Balzo', 'Tirvi', 'Dolmu', 'Pasco', 'Vernu', 'Gwalo', 'Ribou'];
const shops = NAMES.map((n, i) => shop({ key: `osm-${i}`, sources: ['osm'], name: `Zoupla ${n}`, names: [`Zoupla ${n}`], section: 'G', activity: 'Commerce', address: `${i + 1} rue ${n}`, lat: 48.11 + i / 500, distance: i * 220, phones: [`+3329900000${i}`], website: `https://zoupla.test/magasins/${n.toLowerCase()}` }));

test('enseigne à plus de cinq magasins : la page de chacun, pour sa seule adresse', async (t) => {
  const { asked, list } = await run(t, shops, (url) => {
    const i = NAMES.findIndex((n) => url.endsWith(n.toLowerCase()));
    return i % 2 ? { emails: ['contact@zoupla.test'] } : { emails: ['contact@zoupla.test'], mine: { [`+3329900000${i}`]: `patron${i}@kermo-invente.test` } };
  });
  assert.equal(asked.length, 8);
  assert.ok(asked.every(([, lone]) => lone === true));
  for (const [i, n] of NAMES.entries()) assert.deepEqual(list.find((c) => c.name === `Zoupla ${n}`).emails, i % 2 ? [] : [`patron${i}@kermo-invente.test`]);
});

test('enseigne : arrêt au premier refus, ou quand les premières pages ne montrent rien', async (t) => {
  assert.equal((await run(t, shops, () => ({ closed: true }))).asked.length, 1);
  assert.equal((await run(t, shops, () => ({}))).asked.length, 5);
});
