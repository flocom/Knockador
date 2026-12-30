// À qui est cette adresse ? Relecture de l'attribution : voisins, clients, siège, mairie, annuaire. Commerces et noms inventés.
import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { openDb } from '../src/db.mjs';
import { nick, towns } from '../src/names.mjs';
import { Searches } from '../src/search.mjs';
import { beside, extract, own, proves, visit } from '../src/web.mjs';
import { quiet, until } from './help.mjs';

const TEL = '03 89 00 00 01';
const shop = (o) => ({ name: 'Zoupla', aka: '', legal: '', section: 'G', activity: 'Commerce', address: '', postcode: '', city: 'Colmar', phones: ['+33389000001'], key: 'k1', ...o });
const mail = (e) => `<a href="mailto:${e}">Écrire</a>`;
const options = { agent: 'test', any: true, gap: 0, resolve: (h, o, done) => (o.all ? done(null, [{ address: '127.0.0.1', family: 4 }]) : done(null, '127.0.0.1', 4)) };

async function serve(t, pages) {
  const s = http.createServer((req, res) => res.writeHead(pages[req.url] === undefined ? 404 : 200, { 'content-type': 'text/html; charset=utf-8' }).end(pages[req.url] ?? ''));
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  t.after(() => (s.closeAllConnections(), s.close()));
  return s.address().port;
}
/** Lit vraiment le site, comme une recherche, et rend les adresses données à ce commerce. */
async function given(t, c, site, pages, { country = 'FR', ...more } = {}) {
  const me = shop(c);
  const { host, pathname } = new URL(site);
  me.website = `http://${host}:${await serve(t, typeof pages === 'string' ? { [pathname]: pages } : pages)}${pathname}`;
  const found = await visit(me.website, { ...options, country, names: [me.name], town: towns(me), boxes: nick(me), shops: [me], here: (text, phones) => (proves(me, text, phones, country, '', 'numéro') ? ['k1'] : []), ...more });
  return own(me, found, country).emails;
}
const kept = (c, emails, more) => own(shop(c), { emails, ...more }, 'FR').emails;
const lone = { lone: true };

test('l’adresse écrite sous le téléphone du voisin n’est pas celle du magasin', () => {
  const near = (html, emails, c, country = 'FR') => beside(html, emails, shop(c), country);
  const next = 'voisin-invente@orange.fr';
  const his = 'patron-invente@orange.fr';
  assert.equal(near(`<p>Tél. ${TEL}</p><h2>Magasin le plus proche</h2><p>Zoupla Metz, 03 87 00 00 02, ${mail(next)}</p>`, [next]), '');
  assert.equal(near(`Zoupla A ${TEL} / Zoupla B 03 89 00 00 02 ${next}`, [next]), '', 'même région');
  assert.equal(near(`Lausanne 021 000 00 01. Sion 027 000 00 02 ${next}`, [next], { phones: ['+41210000001'] }, 'CH'), '');
  assert.equal(near(`Tél. ${TEL} Fax 03 89 00 00 09 Mobile 06 00 00 00 09 ${his} <h2>Metz</h2> 03 87 00 00 02 ${next}`, [next, his]), his, 'son fax et son portable sont les siens');
  assert.equal(near(`<p>${his}</p><p>+33 3 89 00 00 01</p><h2>Metz</h2><p>${next}</p><p>03 87 00 00 02</p>`, [next, his]), his, 'l’adresse avant le téléphone');
  // Fiches qui se suivent dans des données, l'adresse avant ou après le numéro.
  assert.equal(near(`[{"email":"${his}","phone":"0389000001"},{"email":"${next}","phone":"0387000002"}]`, [next, his]), his);
  assert.equal(near(`[{"phone":"0389000001"},{"phone":"0387000002","email":"${next}"}]`, [next]), '');
  assert.equal(near(`Tél. 081 00 00 01 - TVA BE 0412.345.678 - ${his}`, [his], { phones: ['+3281000001'] }, 'BE'), his, 'un numéro de TVA n’est pas un téléphone');
  assert.equal(near(`${TEL}. Entreprise Kiro 03 89 00 00 09 ${next}`, [next]), '');
});

test('petite enseigne ou annuaire : l’adresse écrite près d’un numéro d’une autre région est écartée', async (t) => {
  const next = 'metz-invente@orange.fr';
  const html = `Tél. ${TEL} <h2>À côté</h2> Zoupla Metz 03 87 00 00 02 ${next}`;
  assert.deepEqual(await given(t, {}, 'http://zoupla.test/magasins/colmar', html), []);
  assert.deepEqual(await given(t, {}, 'http://zoupla.test/magasins/colmar', `${html} contact@zoupla.test`), ['contact@zoupla.test']);
  assert.deepEqual(await given(t, {}, 'http://annuaire-zed.test/colmar/zoupla', `Tél. ${TEL}, demander Marie au 06 00 00 00 09 : marie.zed-invente@gmail.com`), ['marie.zed-invente@gmail.com'], 'un portable');
  assert.deepEqual(await given(t, {}, 'http://zoupla.test/index.html', `Colmar ${TEL}. Metz 03 87 00 00 02 ${next}`), [next], 'son propre site');
});

test('page qui nomme la ville : ni l’adresse d’un client, ni celle d’une association', async (t) => {
  const read = (body, name = 'Tirvolet') => given(t, { name }, 'http://tirvolet.test/', { '/': `Tél. ${TEL} <a href="/marche-de-colmar">Marché de Colmar</a>`, '/marche-de-colmar': `<header>Tél. ${TEL}</header>${body}` });
  assert.deepEqual(await read('Inscription : marie.zed-invente@gmail.com'), []);
  assert.deepEqual(await read(mail('contact@association-zed.test')), []);
  assert.deepEqual(await read('colmar@tirvolet.test'), ['colmar@tirvolet.test']);
  assert.deepEqual(await read('tirvolet.colmar@gmail.com'), ['tirvolet.colmar@gmail.com']);
});

test('annuaire, mairie, office de tourisme : connaître le téléphone n’annule pas les refus', async (t) => {
  const c = { name: 'Boulangerie Tirvolet' };
  const read = (site, ...boxes) => given(t, c, site, `<p>Tél. ${TEL}</p>${boxes.map(mail).join(' ')}`);
  assert.deepEqual(await read('http://www.annuaire-zed.test/colmar/boulangerie-tirvolet', 'contact@annuaire-zed.test'), []);
  assert.deepEqual(await read('http://www.annuaire-zed.test/colmar/boulangerie-tirvolet', 'info@tourisme-invente.test'), []);
  assert.deepEqual(await read('http://www.colmar.test/commerces/tirvolet', 'mairie@colmar.test'), []);
  assert.deepEqual(await read('http://www.colmar.test/commerces/tirvolet', 'mairie-invente@orange.fr'), [], 'mairie chez un fournisseur');
  assert.deepEqual(await read('http://www.annuaire-zed.test/colmar/boulangerie-tirvolet', 'tirvolet-invente@orange.fr', 'contact@annuaire-zed.test'), ['tirvolet-invente@orange.fr']);
  assert.deepEqual(kept({ name: 'Café de la Mairie' }, ['mairie-invente@orange.fr']), ['mairie-invente@orange.fr']);
});

test('site au nom de la ville : à la mairie, sauf si la maison porte ce nom et y montre d’abord son téléphone', async (t) => {
  const c = { name: 'Château de Fontbelle', city: 'Fontbelle', section: 'I', activity: 'Hôtel' };
  assert.deepEqual(await given(t, c, 'http://fontbelle.test/', `Château ${TEL} contact@fontbelle.test`), ['contact@fontbelle.test']);
  assert.deepEqual(await given(t, c, 'http://fontbelle.test/', `Mairie 03 89 00 00 77, château ${TEL} contact@fontbelle.test`), []);
  const hall = own(shop({ name: 'Le Zinzolin', city: 'Fontbelle', website: 'https://fontbelle.test/' }), { emails: ['contact@fontbelle.test'], phones: ['03 89 00 00 77'], urls: ['https://www.facebook.com/fontbelle-invente'] }, 'FR');
  assert.deepEqual([hall.emails, hall.phones, hall.urls], [[], [], []], 'ni son téléphone, ni sa page');
});

test('page du menu : tout le nom de la maison, pas cinq lettres en commun', async (t) => {
  const read = (name, host, body) => given(t, { name }, `http://${host}/`, { '/': '<a href="/autre">Autre</a>', '/autre': body });
  assert.deepEqual(await read('Chez Laurent', 'chez-laurent.test', 'Merci ! laurent.kiro@gmail.com'), []);
  assert.deepEqual(await read('Chez Laurent', 'chez-laurent.test', mail('contact@laurent-kiro.test')), []);
  assert.deepEqual(await read('Zoupla', 'zoupla.test', 'Zoupla Lyon 04 78 00 00 01 zoupla.lyon@gmail.com'), []);
  assert.deepEqual(await read('Zoupla', 'zoupla.test', 'Zoupla Lyon 04 78 00 00 01 contact@zoupla-lyon.test'), []);
  for (const e of ['zoupla.colmar@gmail.com', 'contact@zoupla.test', 'contact@zoupla-colmar.test', 'info@groupe-zoupla.test']) assert.deepEqual(await read('Zoupla', 'zoupla.test', mail(e)), [e]);
});

test('page seule d’une enseigne : ni le siège, ni le recrutement, ni un autre magasin de la ville', () => {
  const page = (e, o) => kept({ website: 'https://www.zoupla.test/magasins/colmar', ...o }, [e], { ...lone, mine: { '+33389000001': e } });
  for (const e of ['contact@zoupla.test', 'contact@groupe-zoupla.test', 'recrutement@zoupla.test', 'recrutement.colmar@zoupla.test']) assert.deepEqual(page(e), [], e);
  for (const e of ['contact@zoupla-colmar.test', 'contact@garage-kiro.test', 'patron-invente@orange.fr', 'agence.colmar@zoupla.test']) assert.deepEqual(page(e), [e], e);
  const paris = { name: 'Zoupla Bastille', city: 'Paris', phones: [], website: 'https://www.zoupla.test/magasins/paris-bastille' };
  assert.deepEqual(kept(paris, ['contact@zoupla.test', 'paris-opera@zoupla.test', 'paris-bastille@zoupla.test'], lone), ['paris-bastille@zoupla.test']);
});

test('centre commercial ou théâtre nommé dans l’adresse de la page : ce n’est pas la maison', () => {
  const c = (slug) => ({ name: 'Kiro', website: `https://www.reseau-zed.test/magasins/${slug}` });
  assert.deepEqual(kept(c('mode-colmar-rivebelle'), ['info@rivebelle.test']), []);
  assert.deepEqual(kept(c('kiro-place-tribord-colmar'), ['billetterie@theatre-tribord.test']), []);
  assert.deepEqual(kept({ ...c('garage-expert-tirou-automobiles'), name: 'Garage Expert' }, ['atelier@groupe-tirou.test']), ['atelier@groupe-tirou.test']);
});

test('boîtes en série : des villes, pas les services ni la famille d’une seule maison', () => {
  const list = (words) => words.split(' ').map((w) => `${w}@tirvolet.test`);
  const read = (words) => kept({ name: 'Garage Tirvolet', website: 'https://tirvolet.test/' }, list(words));
  for (const l of ['service.vente service.atelier service.pieces', 'jean.morel luc.morel anne.morel', 'service.paie service.social service.juridique', 'contact.mariage contact.seminaire contact.cocktail']) assert.deepEqual(read(l), list(l));
  for (const l of ['contact.lyon contact.nice contact.metz', 'austria.customer cyprus.customer norway.customer']) assert.deepEqual(read(l), []);
  assert.deepEqual(read('agence.lyon agence.nice agence.metz agence.colmar contact'), list('agence.colmar contact'));
});

test('plusieurs médecins sur hin.ch : la boîte au nom du cabinet, sinon toutes, mais seulement sur son site', () => {
  const read = (name, host, boxes) => extract(boxes.map((b) => mail(`${b}@hin.ch`)).join(' '), `https://${host}/`, { names: [name], town: ['lausanne'], country: 'CH' }).emails;
  assert.deepEqual(read('Cabinet Dorval', 'cabinet-dorval.test', ['zed', 'dorval', 'mol']), ['dorval@hin.ch']);
  assert.deepEqual(read('Centre Sorbiers', 'centre-sorbiers.test', ['a.zed', 'b.mol', 'c.gwa']), ['a.zed@hin.ch', 'b.mol@hin.ch', 'c.gwa@hin.ch']);
  assert.deepEqual(read('Centre Sorbiers', 'annuaire-zed.test', ['a.zed', 'b.mol', 'c.gwa']), []);
  const others = ['zoupla.lyon', 'zoupla.nice', 'zoupla.metz'].map((b) => `${b}@gmail.com`);
  assert.deepEqual(extract(others.join(' '), 'https://zoupla.test/', { names: ['Zoupla'], town: ['colmar'], country: 'FR' }).emails, []);
});

test('son propre site, page profonde : l’adresse près du téléphone n’efface pas les autres', async (t) => {
  const read = (near, path = 'index.html') => given(t, { name: 'Tirvolet' }, `http://tirvolet.test/${path}`, `Tél. ${TEL} ${near} ${'Nos produits. '.repeat(9)} contact@tirvolet.test`);
  for (const e of ['marie.zed-invente@gmail.com', 'recrutement@tirvolet.test']) assert.deepEqual((await read(e)).sort(), ['contact@tirvolet.test', e].sort());
  assert.deepEqual(await read('patron-invente@orange.fr', 'magasins/colmar'), ['patron-invente@orange.fr'], 'la page d’un magasin');
});

test('recherche entière chez une enseigne : chaque magasin a son adresse ou rien', async (t) => {
  const names = ['Kermo', 'Balzo', 'Tirvi', 'Dolmu', 'Pasco', 'Gwalo'];
  const tel = (i) => `02 99 00 00 1${i}`;
  const body = ['<h2>À côté</h2> Zoupla Vannes 02 97 00 00 02 vannes-invente@orange.fr', mail('contact@groupe-zoupla.test'), 'Fax 02 99 00 00 99 tirvi-invente@orange.fr', 'recrutement@zoupla.test', 'pasco-invente@orange.fr', 'contact@zoupla.test'];
  const port = await serve(t, Object.fromEntries(names.map((n, i) => [`/magasins/${n.toLowerCase()}`, `Zoupla ${n} Tél. ${tel(i)} ${body[i]}`])));
  const rows = names.map((n, i) => shop({ key: `osm-${i}`, sources: ['osm'], name: `Zoupla ${n}`, names: [`Zoupla ${n}`], siret: '', siren: '', naf: '', headcount: '', created: '', form: '', emails: [], links: [], address: `${i + 1} rue ${n}`, postcode: '35000', city: 'Rennes', lat: 48.11 + i / 500, lon: -1.68, distance: i * 220, phones: [`+3329900001${i}`], website: `http://zoupla.test:${port}/magasins/${n.toLowerCase()}` }));
  const none = { search: async () => ({ companies: [] }) };
  const db = openDb(':memory:');
  t.after(() => db.close());
  const s = new Searches({ db, log: quiet, pause: 0, registry: none, overture: none, osm: { search: async () => ({ companies: structuredClone(rows) }) }, web: { gone: async () => false, discover: async () => null, visit: (u, o) => visit(u, { ...o, ...options }) } });
  t.after(() => s.stop());
  const { id } = s.create({ label: 'Rennes', lat: 48.11, lon: -1.68, country: 'fr', radius: 5000, sections: [] });
  await until(() => s.get(id).status === 'fini');
  const list = Object.fromEntries(s.companies(id).map((c) => [c.name.slice(7), c.emails.join()]));
  assert.deepEqual(list, { Kermo: '', Balzo: '', Tirvi: 'tirvi-invente@orange.fr', Dolmu: '', Pasco: 'pasco-invente@orange.fr', Gwalo: '' });
});

test('messagerie des médecins : pas pour une école, et sans chasser ses propres boîtes', () => {
  const html = ['paul.zed-invente@gmail.com', 'anne.mol-invente@gmail.com', 'clinique-invente@hin.ch'].map((e) => `<a href="mailto:${e}">x</a>`).join(' ');
  const { emails } = extract(html, 'https://formations-kiro.test/', { names: ['Formations Kiro'], town: ['geneve'], country: 'CH' });
  const c = { name: 'Formations Kiro', section: 'P', address: '', city: 'Genève', phones: [], website: 'https://formations-kiro.test/' };
  assert.deepEqual(own(c, { emails, phones: [], urls: [] }, 'CH').emails.sort(), ['anne.mol-invente@gmail.com', 'paul.zed-invente@gmail.com']);
  assert.ok(own({ ...c, section: 'Q' }, { emails: ['clinique-invente@hin.ch'], phones: [], urls: [] }, 'CH').emails.length);
});
