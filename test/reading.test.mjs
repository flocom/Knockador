import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { NONE } from '../src/contact.mjs';
import { openDb } from '../src/db.mjs';
import { Searches } from '../src/search.mjs';
import { FREE, extract, own, visit } from '../src/web.mjs';
import { quiet, until } from './help.mjs';

const read = (html, url = 'https://cafe-ole.test/', more = {}) => extract(html, url, more);

/** Site de test : chemin -> page HTML. */
async function site(t, pages) {
  const seen = [];
  const s = http.createServer((req, res) => {
    seen.push(req.url);
    const page = pages[req.url];
    res.writeHead(page === undefined ? 404 : 200, { 'content-type': 'text/html; charset=utf-8' }).end(page ?? '');
  });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  t.after(() => (s.closeAllConnections(), s.close()));
  const { port } = s.address();
  return { seen, url: `http://cafe-ole.test:${port}/`, options: { agent: 'test', any: true, gap: 0, country: 'FR', resolve: (h, o, done) => (o.all ? done(null, [{ address: '127.0.0.1', family: 4 }]) : done(null, '127.0.0.1', 4)) } };
}

test('Adresse dans un attribut : celle de la maison, jamais celle d’un tiers ni un modèle', () => {
  assert.deepEqual(read('<img alt="Candidature : tiroule@gmail.com">', undefined, { names: ['Tiroule'] }).emails, ['tiroule@gmail.com']);
  assert.deepEqual(read('<form data-to="agence@cafe-ole.test" data-from="robot@cafe-ole.test" data-subject="x">').emails, ['agence@cafe-ole.test']);
  assert.deepEqual(read('<a title="photo de marie.zed-invente@gmail.com"></a><i data-placeholder="moi@cafe-ole.test"></i><img alt="info@zoupla.test">', undefined, { names: ['Café Olé'] }).emails, []);
});

test('Lien aux lettres accentuées, dans l’adresse ou dans le texte', () => {
  assert.equal(read('<a href="/mentions-l%C3%A9gales"><img src="x.png"></a>').pages.legal, 'https://cafe-ole.test/mentions-l%C3%A9gales');
  assert.equal(read('<a href="/ml">Mentions l&eacute;gales</a>').pages.legal, 'https://cafe-ole.test/ml');
});

test('Page du magasin d’ici : son adresse, si la page montre son téléphone', async (t) => {
  const s = await site(t, {
    '/': '<a href="/nos-agences">Nos agences</a>', '/nos-agences': '<a href="/agence-de-colmar">Colmar</a><a href="/agence-de-lyon">Lyon</a>',
    '/agence-de-colmar': 'Tél. 03 89 00 00 01 colmar@cafe-ole.test', '/agence-de-lyon': 'Tél. 04 78 00 00 01 lyon@cafe-ole.test',
  });
  const go = (number) => visit(s.url, { ...s.options, names: ['Café Olé'], town: ['colmar'], here: (_, phones) => (phones.includes(number) ? ['k1'] : []) });
  const x = await go('+33389000001');
  assert.deepEqual([x.emails, x.only.keys], [['colmar@cafe-ole.test'], ['k1']]);
  assert.ok(!s.seen.includes('/agence-de-lyon'));
  assert.deepEqual((await go('+33389000099')).emails, []); // une autre agence de la même ville
  const c = { name: 'Café Olé', city: 'Colmar', website: s.url, phones: [], key: 'k1' };
  assert.deepEqual(own(c, x, 'FR').emails, ['colmar@cafe-ole.test']);
  assert.deepEqual(own({ ...c, key: 'k2' }, x, 'FR').emails, []);
});

test('Liste des agences d’une ville : les adresses sont celles des autres', async (t) => {
  const s = await site(t, { '/': '<a href="/colmar">Colmar</a>', '/colmar': '03 89 00 00 01 / 03 89 00 00 02 anne@cafe-ole.test / 03 89 00 00 03 paul@cafe-ole.test' });
  assert.deepEqual((await visit(s.url, { ...s.options, town: ['colmar'], here: () => ['k1'] })).emails, []);
});

test('Adresse au fond du site : une boîte courante ou au nom du commerce, pas celle d’un client', async (t) => {
  const s = await site(t, { '/': '<a href="/livre-or">Livre d’or</a><a href="/concert">Concert</a>', '/livre-or': 'Merci ! marie.zed-invente@gmail.com', '/concert': 'Réservation : tiroule@gmail.com' });
  assert.deepEqual((await visit(s.url, { ...s.options, names: ['Tiroule'] })).emails, ['tiroule@gmail.com']);
  const other = await site(t, { '/': '<a href="/article">Article</a>', '/article': 'paul@cafe-ole.test, marie.zed-invente@gmail.com' });
  assert.deepEqual((await visit(other.url, { ...other.options, names: ['Café Olé'] })).emails, []);
});

test('Page chez une enseigne : l’adresse qui porte le nom écrit dans son lien, ou un nom court', () => {
  const url = 'https://www.zoupla.test/garage/garage-expert-kiro-automobiles';
  assert.deepEqual(read('<a href="mailto:info@zoupla.test">a</a> atelier@groupe-kiro.test accueil@autre-garage.test', url, { close: true }).emails, ['info@zoupla.test', 'atelier@groupe-kiro.test']);
  const c = (website, name) => ({ name, city: 'Valence', postcode: '26000', website, phones: [], key: 'k' });
  assert.deepEqual(own(c(url, 'Garage Expert'), { emails: ['info@maison-mere.test', 'atelier@groupe-kiro.test'] }, 'FR').emails, ['atelier@groupe-kiro.test']);
  assert.deepEqual(own(c('https://www.zoupla.test/train/', 'Balade'), { emails: ['info@petit-train.test'] }, 'FR').emails, []); // une rubrique
  assert.deepEqual(own(c('https://www.zoupla-italie.test/magasins/12-le-zoupla-du-marche', 'Mini'), { emails: ['politique@reseau3.zoupla.test'] }, 'FR').emails, []); // le nom de l'enseigne
  assert.deepEqual(own(c('https://kzrn-26.test/fr/page/contact', 'KZRN'), { emails: ['direction@entreprisekzrn.test', 'x@agence-zoupla.test'] }, 'FR').emails, ['direction@entreprisekzrn.test']);
});

test('Accueil renvoyé vers un certificat incomplet, alors que robots.txt répondait', async (t) => {
  const s = await site(t, { '/': 'contact@cafe-ole.test' });
  let refused = 0;
  const resolve = (h, o, done) => (h === 'www.cafe-ole.test' && !refused++ ? done(Object.assign(new Error('x'), { code: 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY' })) : s.options.resolve(h, o, done));
  const { port } = new URL(s.url);
  const door = http.createServer((req, res) => (req.url === '/' ? res.writeHead(302, { location: `http://www.cafe-ole.test:${port}/` }).end() : res.writeHead(404).end()));
  await new Promise((r) => door.listen(0, '127.0.0.1', r));
  t.after(() => (door.closeAllConnections(), door.close()));
  assert.deepEqual((await visit(`http://cafe-ole.test:${door.address().port}/`, { ...s.options, resolve })).emails, ['contact@cafe-ole.test']);
  assert.equal(refused > 0, true);
});

test('Messagerie des médecins suisses', () => {
  assert.ok(FREE.test('dr.zed@hin.ch') && FREE.test('cabinet.zed@svmed-hin.ch'));
  assert.ok(!FREE.test('info@hin.fr') && !FREE.test('info@zhin.ch'));
});

test('L’enseigne a changé d’adresse : la page d’arrivée est reprise si elle montre le magasin', async (t) => {
  const s = await site(t, { '/magasins/colmar-7': 'Tél. 03 89 00 00 01 colmar7@cafe-ole.test' });
  const { port } = new URL(s.url);
  const door = http.createServer((req, res) => res.writeHead(302, { location: `http://cafe-ole.test:${port}${req.url}` }).end());
  await new Promise((r) => door.listen(0, '127.0.0.1', r));
  t.after(() => (door.closeAllConnections(), door.close()));
  const go = (keys) => visit(`http://zoupla.test:${door.address().port}/magasins/colmar-7`, { ...s.options, town: ['colmar'], here: () => keys });
  const x = await go(['k1']);
  assert.deepEqual([x.moved, x.only], [`${s.url}magasins/colmar-7`, { emails: ['colmar7@cafe-ole.test'], keys: ['k1'] }]);
  assert.equal((await go([])).moved, undefined);
});

test('Site renvoyé vers Facebook : la page n’est pas lue, son lien est gardé', async (t) => {
  const door = http.createServer((req, res) => res.writeHead(302, { location: 'https://www.facebook.com/tiroule.test' }).end());
  await new Promise((r) => door.listen(0, '127.0.0.1', r));
  t.after(() => (door.closeAllConnections(), door.close()));
  const asked = [];
  const resolve = (h, o, done) => (asked.push(h), o.all ? done(null, [{ address: '127.0.0.1', family: 4 }]) : done(null, '127.0.0.1', 4));
  const x = await visit(`http://cafe-ole.test:${door.address().port}/`, { agent: 'test', any: true, gap: 0, resolve });
  assert.deepEqual([x.closed, x.urls, x.emails], [undefined, ['https://www.facebook.com/tiroule.test'], []]);
  assert.ok(!asked.some((h) => /facebook/.test(h)));
});

test('Recherche : la nouvelle adresse et son e-mail ne vont qu’au magasin prouvé', async () => {
  const row = (key, phones) => ({ key, siret: '', siren: '', names: ['Zoupla'], name: 'Zoupla', legal: '', naf: '', section: 'G', activity: 'Commerce', address: '', postcode: '68000', city: 'Colmar', lat: 48.08, lon: 7.36, distance: 1, headcount: '', created: '', sources: ['osm'], ...NONE, phones, website: `https://zoupla.test/${key}` });
  const rows = [row('a', ['+33389000001']), { ...row('b', ['+33389000002']), lat: 48.081 }];
  const s = new Searches({
    db: openDb(':memory:'), log: quiet, registry: { search: async () => ({ companies: [] }) }, overture: { search: async () => ({ companies: [] }) }, osm: { search: async () => ({ companies: structuredClone(rows) }) },
    web: {
      gone: async () => false, discover: async () => null,
      visit: async (u, { here }) => {
        const keys = here('', ['03 89 00 00 01']);
        return { emails: ['colmar1@tiroule.test'], phones: [], urls: [], form: '', dead: false, deep: 99, moved: 'https://tiroule.test/magasins/colmar-1', only: { emails: ['colmar1@tiroule.test'], keys } };
      },
    },
  });
  const { id } = s.create({ label: 'x', lat: 48.08, lon: 7.36, country: 'FR', radius: 500, sections: [] });
  await until(() => s.idle);
  const by = Object.fromEntries(s.companies(id).map((c) => [c.key, c]));
  assert.deepEqual([by.a.website, by.a.emails], ['https://tiroule.test/magasins/colmar-1', ['colmar1@tiroule.test']]);
  assert.deepEqual([by.b.website, by.b.emails], ['https://zoupla.test/b', []]);
});
