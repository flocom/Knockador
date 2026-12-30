// Adresses vues puis refusées ou gardées : à qui sont-elles ? Commerces et noms inventés.
import assert from 'node:assert/strict';
import test from 'node:test';
import { NONE } from '../src/contact.mjs';
import { openDb } from '../src/db.mjs';
import { matcher } from '../src/sources/directories.mjs';
import { Osm } from '../src/sources/osm.mjs';
import { Searches } from '../src/search.mjs';
import { ROLE, extract, own, visit } from '../src/web.mjs';
import { fake, quiet, until } from './help.mjs';

const shop = (name, website, more) => ({ name, website, city: 'Redon', section: 'G', activity: 'Commerce', phones: [], ...more });
const kept = (c, ...emails) => own(c, { emails, phones: [], urls: [] }, 'FR').emails;

test('le site de la ville, noté pour un commerce : pas l’adresse de la mairie', () => {
  assert.deepEqual(kept(shop('Le Zinzolin', 'https://www.redon.test/', { section: 'I' }), 'contact@redon.test', 'zinzolin-invente@gmail.com'), ['zinzolin-invente@gmail.com']);
  assert.deepEqual(kept(shop('Mairie de Redon', 'https://www.redon.test/', { section: 'O' }), 'contact@redon.test'), ['contact@redon.test']);
  assert.deepEqual(kept(shop('Les Halles de Redon', 'https://www.redon.test/'), 'contact@redon.test'), ['contact@redon.test']);
});

test('page chez un tiers : l’adresse de l’annuaire n’est pas celle du commerce', () => {
  const page = 'https://www.annuaire-invente.test/redon/boutique-zinzolin-12';
  assert.deepEqual(kept(shop('Zinzolin', page), 'info@annuaire-invente.test', 'zinzolin-invente@orange.fr'), ['zinzolin-invente@orange.fr']);
  assert.deepEqual(kept(shop('Au Bazar Mauve', 'http://membres.pages-inventees.test/bazarmauve'), 'contact@pages-inventees.test'), []);
  assert.deepEqual(kept(shop('Zinzolin', 'https://www.kwa.test/boutiques/zinzolin-redon', { aka: 'Kwa' }), 'contact@kwa.test'), ['contact@kwa.test'], 'le site de son enseigne');
  assert.deepEqual(kept(shop('7Z Bikes', 'https://alliance7z.test/7z-bikes/'), 'contact@alliance7z.test'), ['contact@alliance7z.test'], 'un groupe et son sigle');
  assert.deepEqual(kept(shop('Zinzolin', page), 'redon@annuaire-invente.test'), ['redon@annuaire-invente.test'], 'la boîte de sa ville');
  assert.deepEqual(kept(shop('Gîte du Zinzolin', 'https://sejours-inventes.test/gite-du-zinzolin', { section: 'I', activity: 'Hébergement' }), 'contact@sejours-inventes.test'), ['contact@sejours-inventes.test'], 'un loueur a une page par gîte');
  assert.deepEqual(kept(shop('Le Zinzolin', 'https://www.kwartz-palace.test/restaurants/zinzolin', { section: 'I', activity: 'Restaurant' }), 'info@kwartz-palace.test'), ['info@kwartz-palace.test'], 'le restaurant d’un hôtel');
  assert.deepEqual(kept(shop('Z&K', 'https://www.z-und-k.test/magasins/redon-rue-du-puits', { aka: 'Redon Rue du Puits', address: '12 rue du Puits' }), 'clients@z-und-k.test'), ['clients@z-und-k.test'], 'une rue n’est pas un nom');
  assert.deepEqual(kept(shop('Maître Zinzolin', 'https://cabinet-invente.test/equipe/zinzolin', { section: 'M', activity: 'Avocat' }), 'contact@cabinet-invente.test'), ['contact@cabinet-invente.test']);
});

test('des boîtes en série : une par agence, seulement celle d’ici', () => {
  const c = shop('Zinzolin Services', 'https://www.zinzolin.test/');
  const all = ['contact.lyon.69@zinzolin.test', 'contact.metz@zinzolin.test', 'contact.nice@zinzolin.test'];
  assert.deepEqual(kept(c, ...all), []);
  assert.deepEqual(kept(c, ...all, 'contact.redon@zinzolin.test', 'info@zinzolin.test'), ['contact.redon@zinzolin.test', 'info@zinzolin.test']);
  assert.deepEqual(kept(c, 'austria.customer@zinzolin.test', 'cyprus.customer@zinzolin.test', 'norway.customer@zinzolin.test'), []);
  const family = ['jean.kerbiquet@kerbiquet.test', 'luc.kerbiquet@kerbiquet.test', 'anne.kerbiquet@kerbiquet.test'];
  assert.deepEqual(kept(shop('Garage Kerbiquet', 'https://kerbiquet.test/'), ...family), family, 'une famille');
});

test('« boutique.lenomdusite@ » et un nom de quatre lettres : bien les siennes', () => {
  assert.deepEqual(kept(shop('Yann Kerbiquet', 'https://www.atelierduzinzolin.test/'), 'boutique.atelierduzinzolin@gmail.com', 'boutique.vannes@kwa.test'), ['boutique.atelierduzinzolin@gmail.com']);
  assert.deepEqual(kept(shop('KZRH', 'https://kzrh-35.test/fr/page/contact'), 'direction@entreprisekzrh.test', 'info@autre-invente.test'), ['direction@entreprisekzrh.test']);
  assert.deepEqual(kept(shop('ZK Séjours', 'https://www.zkvoyages.test/fr/sejours'), 'cours@zk.test', 'info@zkw.test'), ['cours@zk.test']);
  assert.deepEqual(kept(shop('Dr Aude Kerbiquet', 'https://rendez-vous-inventes.test/lausanne/dr-aude-kerbiquet', { section: 'Q', city: 'Lausanne' }), 'cabinet-invente@svmed-hin.ch', 'aide@autre-invente.test'), ['cabinet-invente@svmed-hin.ch']);
});

test('presse, retours et données personnelles : personne n’y répond à un client', () => {
  for (const e of ['presse@zinzolin.test', 'press@zinzolin.test', 'returns@zinzolin.test', 'rpd.normandie@zinzolin.test', 'lgpd@zinzolin.test', 'contact@agence.local.test']) assert.ok(ROLE.test(e), e);
  for (const e of ['pressing@zinzolin.test', 'contact@presse-invente.test', 'contact@local-invente.test']) assert.ok(!ROLE.test(e), e);
  const read = (html) => extract(html, 'https://www.zinzolin.test/contact', { close: true }).emails;
  assert.deepEqual(read('<div><h3>Agence de relations presse</h3><p>Dix-Sept : <a href="mailto:anne@dixsept-invente.test">écrire</a></p></div>'), []);
  assert.deepEqual(read('<div><h3>Nous écrire</h3><p><a href="mailto:anne@dixsept-invente.test">écrire</a></p></div>'), ['anne@dixsept-invente.test']);
});

test('mentions légales : l’hébergeur et l’agence cités ensemble ne laissent aucune adresse', async (t) => {
  const pages = { '/': '<a href="/mentions-legales">Mentions légales</a>', '/mentions-legales': '' };
  const http = await fake(t, (u) => (pages[u.pathname] === undefined ? { status: 404 } : Buffer.from(pages[u.pathname])));
  const read = async (html) => {
    pages['/mentions-legales'] = html;
    const { emails } = await visit(http.replace('127.0.0.1', 'zinzolin.test'), { agent: 'test', any: true, gap: 1, names: ['Zinzolin'], country: 'FR', resolve: (h, o, cb) => (o.all ? cb(null, [{ address: '127.0.0.1', family: 4 }]) : cb(null, '127.0.0.1', 4)) });
    return emails;
  };
  const line = (e) => `<p>Société au siège social de Redon, immatriculée au RCS. Contact : ${e}</p>`;
  assert.deepEqual(await read(line('contact@machines-inventees.fr') + line('contact@pixels-inventes.fr')), []);
  assert.deepEqual(await read(line('contact@groupe-kwa.test')), ['contact@groupe-kwa.test']);
});

test('annuaire : un remplaçant n’a pas l’adresse des cabinets où il passe', () => {
  const line = (firm, email) => ({ siret: '', postcode: '35600', person: 'Aude Kerbiquet', names: [firm], phones: [], email, fit: () => true });
  const c = { name: 'AUDE KERBIQUET', legal: '', aka: '', siret: '', phones: [], postcode: '35600', city: 'Redon', address: '' };
  assert.deepEqual(matcher([line('Cabinet Zinzolin', 'zinzolin-invente@orange.fr'), line('Cabinet Kwartz', 'kwartz-invente@orange.fr')])(c), []);
  assert.deepEqual(matcher([line('Kerbiquet Aude', 'aude-inventee@orange.fr'), line('Cabinet Zinzolin', 'aude-inventee@orange.fr')])(c), ['aude-inventee@orange.fr']);
});

const at = { lat: 47.65, lon: -2.08 };
const row = (key, name, more) => ({ key, siret: '', siren: '', names: [name], name, legal: '', naf: '', section: 'G', activity: 'Commerce', address: '', postcode: '35600', city: 'Redon', ...at, distance: 1, headcount: '', created: '', sources: ['osm'], ...NONE, ...more });
const run = async ({ osm = [], overture = [], before = [] }) => {
  const asked = [];
  const source = (companies) => ({ search: async (q) => (asked.push([q.radius, q.margin]), { companies }) });
  const s = new Searches({ db: openDb(':memory:'), log: quiet, registry: { search: async () => ({ companies: [] }) }, osm: source(osm), overture: { ...source(overture), before: async () => before }, web: { visit: async () => null, gone: async () => false, discover: async () => null } });
  const { id } = s.create({ label: 'x', ...at, country: 'FR', radius: 300, sections: [] });
  await until(() => s.idle);
  return { list: Object.fromEntries(s.companies(id).map((c) => [c.key, c.emails])), asked };
};

test('au bord du cercle : le commerce posé un peu plus loin par une autre base donne ses contacts, sans entrer seul', async () => {
  const { list, asked } = await run({
    osm: [row('a', 'Zinzolin', { distance: 298 }), row('b', 'Kwartz', { distance: 320, lat: 47.6526 })],
    overture: [row('c', 'Zinzolin', { distance: 304, sure: 0.3, emails: ['zinzolin-invente@gmail.com'], sources: ['overture'] }), row('d', 'Bazar Mauve', { distance: 330, sure: 0.9, lat: 47.6529, sources: ['overture'] })],
  });
  assert.deepEqual(list, { a: ['zinzolin-invente@gmail.com'] });
  assert.deepEqual(asked, [[300, 60], [300, 60]]);
});

test('OpenStreetMap : la marge s’ajoute au rayon', async (t) => {
  const base = await fake(t, () => ({ elements: [{ type: 'node', id: 1, lat: at.lat + 0.0029, lon: at.lon, tags: { name: 'Zinzolin', shop: 'gift' } }] }));
  const osm = new Osm({ servers: [base], agent: 'test', wait: 1 });
  const ask = { ...at, radius: 300, sections: [], country: 'FR' };
  assert.equal((await osm.search(ask)).companies.length, 0);
  assert.equal((await osm.search({ ...ask, margin: 60 })).companies[0].distance, 322);
});

test('édition passée : même téléphone et noms qui se recoupent, ou même nom à la ville près', async () => {
  const past = (name, more) => ({ name, address: '', ...at, phones: [], emails: [], links: [], website: '', section: '', activity: '', ...more });
  const osm = [
    row('a', 'Zinzolin La Maison', { phones: ['+33299000001'] }), row('b', 'Le Kwartz', { lat: 47.652 }), row('c', 'Redon', { phones: ['+33299000003'], lat: 47.654 }), row('d', 'Bazar Mauve', { phones: ['+33299000004'], lat: 47.656 }), row('e', 'Boulangerie', { lat: 47.658 }),
  ];
  const { list } = await run({ osm, before: [
    past('Zinzolin', { phones: ['+33299000001'], emails: ['zinzolin-invente@gmail.com'], lat: 47.651 }), past('Le Kwartz Redon', { emails: ['kwartz-invente@gmail.com'], lat: 47.652 }),
    past('Friterie Redon', { phones: ['+33299000003'], emails: ['friterie-invente@gmail.com'], lat: 47.654 }), past('Pub Vert', { phones: ['+33299000004'], emails: ['pub-invente@gmail.com'], lat: 47.656 }), past('Boulangerie Redon', { emails: ['pain-invente@gmail.com'], lat: 47.658 }),
  ] });
  assert.deepEqual(list, { a: ['zinzolin-invente@gmail.com'], b: ['kwartz-invente@gmail.com'], c: [], d: [], e: [] });
});

test('page qui cite plusieurs associations : aucune n’est l’entreprise', () => {
  const read = (html) => extract(html, 'https://www.prefecture-invente.test/qui-contacter', { names: ['Amicale Zorvel'], town: ['quimper'], country: 'FR' }).emails;
  const mail = (e) => `<p><a href="mailto:${e}">${e}</a></p>`;
  assert.deepEqual(read(['ecoute@aide-a.test', 'contact@aide-b.test', 'contact@aide-c.test'].map(mail).join('')), []);
  assert.deepEqual(read(['ecoute@aide-a.test', 'contact@aide-b.test', 'contact@aide-c.test', 'zorvel@prefecture-invente.test'].map(mail).join('')), ['zorvel@prefecture-invente.test']);
  assert.deepEqual(read(mail('contact@groupe-kiro.test')), ['contact@groupe-kiro.test']); // une seule : la boîte de son groupe
  assert.ok(ROLE.test('affari.legali@marque.test'));
  for (const e of ['vulndisclosure@marque.test', 'protectionvieprivee@marque.test', 'politiche.sociali@marque.test', 'press_office@marque.test']) assert.ok(ROLE.test(e), e);
  assert.ok(!ROLE.test('vulcain@marque.test'));
});
