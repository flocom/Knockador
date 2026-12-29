// Une seule entreprise : lecture d'un clic, texte collé, ajout et retrait à la main.
import assert from 'node:assert/strict';
import test from 'node:test';
import { filter, seekLinks } from '../public/filters.js';
import { Auth } from '../src/auth.mjs';
import { NONE } from '../src/contact.mjs';
import { openDb } from '../src/db.mjs';
import { bears } from '../src/names.mjs';
import { Searches } from '../src/search.mjs';
import { createServer } from '../src/server.mjs';
import { pasted } from '../src/web.mjs';
import { quiet, until } from './help.mjs';

const row = (key, more) => ({ key, siret: '', siren: '', names: [more.name], name: more.name, legal: '', naf: '', section: 'I', activity: 'Café', address: '3 rue du Puits', postcode: '35400', city: 'Saint-Malo', lat: 48.65, lon: -2.02, distance: 1, headcount: '', created: '', sources: ['osm'], ...NONE, ...more });
const page = (more) => ({ emails: [], phones: [], urls: [], form: '', dead: false, deep: 3, ...more });
const make = (rows, more = {}) => new Searches({
  db: openDb(':memory:'), log: quiet, registry: { search: async () => ({ companies: [] }) }, overture: { search: async () => ({ companies: [] }) },
  osm: { search: async () => ({ companies: rows.map((r) => structuredClone(r)) }) }, web: { visit: async () => page(), gone: async () => false, discover: async () => null }, ...more,
});
const begin = async (s) => {
  const { id } = s.create({ label: 'x', lat: 48.65, lon: -2.02, country: 'FR', radius: 5000, sections: [] });
  await until(() => s.idle);
  return { id, get: (key) => s.companies(id).find((c) => c.key === key) };
};

test('texte collé : e-mails, téléphones et sites, sans le bruit de la page', () => {
  const x = pasted('Café du Puits\n1 234 J’aime\nPage · Café\n3 rue du Puits, Saint-Malo\n02 99 00 00 01\ncafe [at] puits-test.fr\nCafe.Puits@gmail.com\ncafe-puits-test.fr\nhttps://www.instagram.com/cafepuits?a=1&b=2\nfacebook.com\n2026-12-28\ndpo@puits-test.fr\nMeta © 2026', 'FR');
  assert.deepEqual(x, { emails: ['cafe.puits@gmail.com', 'cafe@puits-test.fr'], phones: ['+33299000001'], urls: ['https://cafe-puits-test.fr/', 'https://www.instagram.com/cafepuits?a=1&b=2'] });
  assert.deepEqual(pasted('info@garage-test.ca', 'CA').emails, ['info@garage-test.ca']);
  assert.deepEqual(pasted('(514) 555-0142\nappelez le +41 22 555 01 42 !', 'CA').phones.sort(), ['+15145550142', '+41225550142']);
  for (const nothing of ['', null, 'bonjour', '<script>alert(1)</script>', '@'.repeat(200_000)]) assert.deepEqual(pasted(nothing, 'FR'), { emails: [], phones: [], urls: [] });
});

test('lecture d’un clic : relit le site, garde le résultat, dit ce qu’il y a de nouveau', async () => {
  let mail = [];
  const s = make([row('a', { name: 'Café Bleu', website: 'https://bleu.test/' })], { web: { visit: async () => page({ emails: mail }), gone: async () => false, discover: async () => null } });
  const { id, get } = await begin(s);
  assert.deepEqual((await s.read(id, 'a')).found, []);
  mail = ['contact@bleu.test'];
  const [r, twin] = await Promise.all([s.read(id, 'a'), s.read(id, 'a')]);
  assert.equal(r, twin, 'deux clics, une seule lecture');
  assert.deepEqual([r.found, r.notes[0][0]], [mail, 'Son site a été relu.']);
  assert.deepEqual(get('a').emails, mail);
  s.again(id);
  await until(() => s.idle);
  assert.deepEqual(get('a').emails, mail, 'gardé après une actualisation');
  assert.equal(await s.read(id, 'absente'), undefined);
});

test('lecture d’un clic : site disparu, trouvé, fermé aux robots, archives, enseigne nationale', async () => {
  const asked = [];
  const site = { 'https://mort.test/': { dead: true }, 'https://ferme.test/': page({ closed: true }), 'https://muet.test/': page() };
  const s = make([
    row('mort', { name: 'Bar Mort', website: 'https://mort.test/' }), row('ferme', { name: 'Bar Fermé', website: 'https://ferme.test/', lat: 48.66 }), row('muet', { name: 'Bar Muet', website: 'https://muet.test/', lat: 48.67 }),
    ...Array.from({ length: 6 }, (_, i) => row(`e${i}`, { name: `Enseigne ${i}`, website: 'https://enseigne.test/', lat: 48.6 + i / 100, lon: -2.1 })),
  ], {
    web: { visit: async (u) => site[u] ?? assert.fail(u), gone: async () => false, discover: async (c) => (c.name === 'Bar Mort' ? page({ site: 'https://vivant.test/', emails: ['bar@vivant.test'] }) : null) },
    archive: { resting: false, emails: async (u) => (asked.push(u), []) },
  });
  const { id, get } = await begin(s);
  s.db.exec("DELETE FROM sites");
  s.db.prepare('UPDATE companies SET data=? WHERE key=?').run(JSON.stringify(row('mort', { name: 'Bar Mort', website: 'https://mort.test/' })), 'mort');
  asked.length = 0;
  const texts = async (key) => (await s.read(id, key)).notes.map(([k]) => k);
  assert.deepEqual(await texts('mort'), ['Son site n’existe plus.', 'Son site a été trouvé.']);
  assert.deepEqual([get('mort').website, get('mort').emails, get('mort').oldSite], ['https://vivant.test/', ['bar@vivant.test'], undefined]);
  assert.match((await texts('ferme')).join(), /refuse la lecture automatique/);
  assert.deepEqual(asked, [], 'jamais les archives d’un site qui refuse les robots');
  assert.deepEqual(await texts('muet'), ['Son site a été relu : il n’affiche aucun e-mail.', 'Rien non plus dans les archives du web.']);
  assert.match((await texts('e0')).join(), /enseigne nationale/);
});

test('ajout à la main : gardé à l’actualisation, remplace l’e-mail d’une voisine, se retire', async () => {
  const phones = ['+33299000001'];
  const s = make([row('a', { name: 'Boutique Verte', phones }), row('b', { name: 'Atelier Bleu', phones, emails: ['bleu@gmail.com'], lat: 48.652 }), row('c', { name: 'Garage Gris', lat: 48.66 })]);
  const { id, get } = await begin(s);
  assert.equal(get('a').via.name, 'Atelier Bleu');
  const c = s.complete(id, 'a', { emails: ['Verte@Gmail.com'], phones: ['02 99 00 00 02'], urls: ['verte.test', 'https://www.facebook.com/verte'] });
  assert.deepEqual([c.emails, c.via, c.website, c.sources], [['verte@gmail.com'], undefined, 'https://verte.test/', ['osm', 'main']]);
  s.again(id);
  await until(() => s.idle);
  const kept = get('a');
  assert.deepEqual([kept.emails, kept.phones, kept.website, kept.links.map((l) => l.name)], [['verte@gmail.com'], ['+33299000001', '+33299000002'], 'https://verte.test/', ['Facebook']]);
  assert.deepEqual(kept.mine.length, 4);
  assert.deepEqual([get('b').emails, get('c').emails, s.companies(id).length], [['bleu@gmail.com'], [], 3]);
  s.withdraw(id, 'a', '+33299000001');
  assert.ok(get('a').phones.includes('+33299000001'), 'seul un ajout à la main se retire');
  for (const v of kept.mine) s.withdraw(id, 'a', v);
  assert.deepEqual([get('a').emails, get('a').website, get('a').links, get('a').sources], [[], '', [], ['osm']]);
  assert.equal(s.db.prepare('SELECT count(*) n FROM imports').get().n, 0);
  assert.equal(s.complete(id, 'a', { emails: ['pas une adresse'] }), null);
  assert.equal(s.complete(id, 'absente', { emails: ['a@b-test.fr'] }), undefined);
});

test('ajout pendant la lecture des sites : pas écrasé par la recherche en cours', async () => {
  let go;
  let reading = false;
  const gate = new Promise((ok) => (go = ok));
  const s = make([row('a', { name: 'Café Bleu', website: 'https://bleu.test/' })], { web: { visit: async () => ((reading = true), await gate, page({ phones: ['0299000003'] })), gone: async () => false, discover: async () => null } });
  const { id } = s.create({ label: 'x', lat: 48.65, lon: -2.02, country: 'FR', radius: 5000, sections: [] });
  await until(() => reading);
  s.complete(id, 'a', { emails: ['moi@gmail.com'] });
  go();
  await until(() => s.idle);
  const [c] = s.companies(id);
  assert.deepEqual([c.emails, c.phones], [['moi@gmail.com'], ['+33299000003']]);
});

test('par le réseau : connexion exigée, erreurs claires, source non falsifiable', async (t) => {
  const s = make([row('a', { name: 'Café Bleu' })]);
  const auth = new Auth(s.db);
  const web = createServer({ auth, searches: s, places: null, version: '1.0.0', log: quiet });
  await new Promise((r) => web.listen(0, '127.0.0.1', r));
  t.after(() => (web.closeAllConnections(), web.close()));
  let cookie = '';
  const call = async (path, body) => {
    const res = await fetch(`http://127.0.0.1:${web.address().port}/api/${path}`, { method: 'POST', headers: { cookie, 'x-lang': 'fr', 'content-type': 'application/json' }, body: JSON.stringify(body) });
    cookie = res.headers.get('set-cookie')?.split(';')[0] ?? cookie;
    return { status: res.status, data: await res.json() };
  };
  const { id } = await begin(s);
  for (const p of ['lire', 'texte', 'completer', 'retirer']) assert.equal((await call(`recherches/${id}/${p}`, { key: 'a' })).status, 401);
  await call('installation', { code: auth.code(), password: 'motdepasse-de-test' });
  assert.deepEqual((await call(`recherches/${id}/texte`, { text: `x@gmail.com ${'y '.repeat(40_000)}` })).data.emails, ['x@gmail.com']);
  assert.deepEqual((await call(`recherches/${id}/texte`, { text: { a: 1 } })).data.emails, []);
  assert.equal((await call(`recherches/${id}/completer`, { key: 'a', emails: [5, 'non'] })).status, 400);
  assert.equal((await call(`recherches/${id}/completer`, { key: 'z', emails: ['x@gmail.com'] })).status, 404);
  assert.deepEqual((await call(`recherches/${id}/completer`, { key: 'a', emails: ['x@gmail.com'], urls: ['javascript:alert(1)'] })).data.mine, ['x@gmail.com']);
  assert.deepEqual((await call(`recherches/${id}/lire`, { key: 'a' })).data.notes, [['Aucun site à son nom n’a été trouvé.']]);
  assert.deepEqual((await call(`recherches/${id}/retirer`, { key: 'a', value: 'x@gmail.com' })).data.emails, []);
  s.db.prepare("UPDATE searches SET status='encours'").run();
  for (const p of ['lire', 'completer', 'retirer']) assert.equal((await call(`recherches/${id}/${p}`, { key: 'a', emails: ['x@gmail.com'] })).status, 409);
});

test('filtres : sans e-mail, avec un formulaire ou une page Facebook à ouvrir', () => {
  const list = [row('1', { name: 'A', emails: ['a@b.test'] }), row('2', { name: 'B' }), row('3', { name: 'C', links: [{ name: 'Facebook', url: 'https://facebook.com/c' }] }), row('4', { name: 'D', form: 'https://d.test/contact' })];
  const keys = (contact) => filter(list, { contact }).map((c) => c.key);
  assert.deepEqual([keys('noemail'), keys('facebook'), keys('form')], [['2', '3', '4'], ['3'], ['4']]);
});

test('recherches toutes prêtes : nom, téléphone, Facebook, et rien pour qui refuse la prospection', () => {
  const asked = (c, around) => seekLinks({ ...NONE, city: '', ...c }, around).map((l) => {
    const u = new URL(l.url);
    assert.equal(u.origin + u.pathname, 'https://www.google.com/search');
    return u.searchParams.get('q');
  });
  assert.deepEqual(asked({ name: 'Chez "Zoé" & fils', city: 'Vannes Cedex 9', phones: ['+33299000001'] }), ['"Chez Zoé & fils" Vannes e-mail contact', '"02 99 00 00 01" OR "0299000001" e-mail', 'site:facebook.com "Chez Zoé & fils" Vannes']);
  assert.deepEqual(asked({ name: 'SARL ZF', aka: 'Chez Zoé', links: [{ name: 'Facebook', url: 'https://facebook.com/zoe' }] }, 'Genève'), ['"Chez Zoé" Genève e-mail contact']);
  assert.equal(asked({ name: 'Bar', phones: ['+15145550142'] }, 'Montréal')[1], '"514 555 0142" OR "5145550142" e-mail');
  assert.deepEqual(asked({ name: 'Bar', optout: true }), []);
});

test('page de résultats collée : l’adresse au nom du commerce passe devant celles des voisins', () => {
  const c = row('a', { name: 'Atelier Bleu' });
  const others = Array.from({ length: 14 }, (_, i) => `voisin${i}@annuaire-test.fr`);
  const x = pasted([...others, 'atelierbleu35@courrier-test.fr'].join('\n'), 'FR', c);
  assert.deepEqual([x.emails[0], x.emails.length, x.sure], ['atelierbleu35@courrier-test.fr', 12, ['atelierbleu35@courrier-test.fr']]);
  assert.deepEqual(pasted('voisin@annuaire-test.fr', 'FR', c).sure, []);
  assert.ok(bears({ ...c, website: 'https://www.zinc-test.fr/' }, 'bonjour@zinc-test.fr'), 'le domaine de son site');
  assert.ok(bears(row('b', { name: 'Boulangerie Kerouan' }), 'boulangerie.kerouan@courrier-test.fr'));
  for (const [name, mail] of [['Le Restaurant', 'restaurant@autre-test.fr'], ['Boulangerie de Saint-Malo', 'boulangerie@saint-malo-test.fr'], ['Atelier Bleu', 'atelier@courrier-test.fr']]) assert.ok(!bears(row('z', { name }), mail), `${name} / ${mail}`);
});
