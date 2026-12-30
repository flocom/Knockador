// Site connu sans e-mail, autres noms, labels du tourisme, annuaire local publié en tableau.
import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { NONE } from '../src/contact.mjs';
import { openDb } from '../src/db.mjs';
import { lookups } from '../src/lookup.mjs';
import { briefs, clues } from '../src/names.mjs';
import { Searches } from '../src/search.mjs';
import { matcher } from '../src/sources/directories.mjs';
import { Tourism } from '../src/sources/labels.mjs';
import { Regions } from '../src/sources/regions.mjs';
import { discover, extract, own, proves, variants, visit } from '../src/web.mjs';
import { fake, quiet, until } from './help.mjs';

const row = (key, more) => ({ key, siret: '', siren: '', names: [more.name], name: more.name, legal: '', naf: '', section: 'G', activity: 'Commerce', address: '3 rue du Puits', postcode: '35400', city: 'Saint-Malo', lat: 48.65, lon: -2.02, distance: 1, headcount: '', created: '', sources: ['osm'], ...NONE, ...more });
const page = (more) => ({ emails: [], phones: [], urls: [], form: '', dead: false, deep: 99, ...more });

async function site(t, pages) {
  const s = http.createServer((req, res) => {
    const p = pages[req.url];
    res.writeHead(p ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' }).end(p);
  });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  t.after(() => (s.closeAllConnections(), s.close()));
  return { url: `http://cafe-ole.test:${s.address().port}/`, options: { agent: 'test', any: true, gap: 1, country: 'FR', resolve: (h, o, cb) => (o.all ? cb(null, [{ address: '127.0.0.1', family: 4 }]) : cb(null, '127.0.0.1', 4)) } };
}

const make = (rows, discover) => new Searches({
  db: openDb(':memory:'), log: quiet, registry: { search: async () => ({ companies: [] }) }, overture: { search: async () => ({ companies: [] }) }, osm: { search: async () => ({ companies: structuredClone(rows) }) },
  web: { gone: async () => false, visit: async () => page(), discover },
});
const begin = async (s) => {
  const { id } = s.create({ label: 'x', lat: 48.65, lon: -2.02, country: 'FR', radius: 500, sections: [] });
  await until(() => s.idle);
  return (key) => s.companies(id).find((c) => c.key === key);
};

test('autres noms : second nom incertain et page sociale, jamais un numéro ni une page commune', () => {
  const c = row('a', { name: 'Association Les Voiles Bleues', aka: 'Zoupla', unsure: true, links: [
    { name: 'Facebook', url: 'https://www.facebook.com/pages/Voilier-Bleu/123456789012' }, { name: 'Instagram', url: 'https://instagram.com/bateau.bleu_officiel' },
    { name: 'X', url: 'https://x.com/hashtag/mer' }, { name: 'YouTube', url: 'https://youtube.com/channel/UCabcdef' }, { name: 'LinkedIn', url: 'https://linkedin.com/company/groupe-invente' },
  ] });
  const l = clues(c);
  for (const n of ['zoupla', 'voilesbleues', 'voilierbleu', 'bateaubleuofficiel', 'bateaubleu']) assert.ok(l.includes(n), n);
  assert.ok(!l.some((n) => /hashtag|channel|ucabc|groupe|\d/.test(n)), l.join());
  assert.deepEqual(clues(row('b', { name: 'Zed', links: [{ name: 'Facebook', url: 'https://facebook.com/profile.php?id=1000000' }] })), []);
});

test('noms de site à essayer : jamais un simple métier ou une ville', () => {
  const l = variants(row('a', { name: 'Le Shabada', activity: 'Avocat' }), 'FR');
  assert.ok(l.includes('shabada-avocat.com') && l.includes('shabada-saintmalo.com') && l.includes('shabada.bzh'), l.join());
  assert.ok(l.length <= 14 && !l.some((h) => h.endsWith('.fr')), 'les .fr viennent de la liste officielle');
  assert.deepEqual(variants(row('b', { name: 'Restaurant Saint-Malo' }), 'FR'), []);
});

test('nom réduit à ses mots propres : jamais un métier, une ville ou un code postal', () => {
  const list = (name, country = 'FR', more) => [...briefs(row('a', { name, ...more }), country).keys()];
  assert.deepEqual(list('Boutique Rovalin Saint-Malo 35'), ['rovalin']);
  assert.deepEqual(list('Ondine Karvelac'), ['ondine', 'ondinekarvelac', 'karvelac'], 'le nom de famille aussi');
  assert.deepEqual(list('Les Volets de Karvelac'), ['volets', 'voletsdekarvelac', 'karvelac'], 'pas « volets de »');
  assert.deepEqual(list('Restaurant de Saint-Malo'), []);
  const swedish = { city: 'Göteborg', postcode: '411 01' };
  assert.deepEqual(list('Zorvik Hotell AB', 'SE', swedish).slice(0, 1), ['zorvik']);
  assert.ok(variants(row('b', { name: 'Zorvik Arkitekter', ...swedish }), 'SE').includes('zorvik.se'));
  assert.ok(!variants(row('c', { name: 'Ondine Karvelac' }), 'FR').includes('karvelac.com'), 'en France, trop de sites lus pour rien');
});

test('site au nom réduit : le téléphone ou l’adresse complète, le nom et la ville ne suffisent pas', async (t) => {
  const c = row('a', { name: 'Zorvik Arkitekter', address: 'Storgatan 3', city: 'Göteborg', postcode: '411 01', phones: ['+46310000001'] });
  const from = async (html) => {
    const s = await site(t, { '/': html });
    return discover(c, { ...s.options, country: 'SE', known: async (h) => h === 'zorvik.se', origin: () => [s.url] });
  };
  assert.equal(await from('Zorvik, 411 01 Göteborg contact@cafe-ole.test'), null);
  assert.deepEqual((await from('Zorvik 031-000 00 01 contact@cafe-ole.test')).emails, ['contact@cafe-ole.test']);
});

test('preuve : le numéro écrit dans la page, quand le lien en contient deux', () => {
  const c = row('a', { name: 'Zoupla', address: '', postcode: '', phones: ['+33299000001'] });
  assert.ok(proves(c, 'Tél. 02 99 00 00 01 • 06 00 00 00 02', ['02 99 00 00 01 • 06 00 00 00 02'], 'FR', 'zoupla.fr'));
  assert.ok(!proves(c, 'Annuaire : 02 99 00 00 01', [], 'FR', '', true), 'pas sur une page qui n’est pas à son nom');
});

test('preuve par l’adresse complète : numéro, rue et code postal, sauf si le nom du site vient de la rue', () => {
  const c = row('a', { name: 'Zed', phones: ['+33299000001'] });
  const ok = (text, host = 'zed.com', phones = []) => proves(c, text, phones, 'FR', host, 'numéro');
  assert.ok(ok('3, rue du Puits – 35400 Saint-Malo'));
  assert.ok(ok('3 bis rue du Puits, 35400 Saint-Malo'));
  assert.ok(ok('', 'zed.com', ['02 99 00 00 01']));
  for (const no of ['13 rue du Puits 35400 Saint-Malo', 'rue du Puits 35400 Saint-Malo', '3 rue du Puits 22000', 'Zed 35400 Saint-Malo', '3 place du Puits 35400 Saint-Malo', '3 impasse du Puits, 35400 Saint-Malo', 'Ouvert de 9 à 3 rue du Puits 35400 Saint-Malo'.replace('à 3', 'à 13'), `3 rue du Puits. ${'mot '.repeat(20)} 35400`]) assert.ok(!ok(no), no);
  assert.ok(!ok('3 rue du Puits 35400 Saint-Malo', 'hotel-du-puits.com'));
});

test('recherche par un autre nom : preuve complète exigée, même quand la page porte le nom', async (t) => {
  const c = row('a', { name: 'Shabada', links: [{ name: 'Facebook', url: 'https://facebook.com/zouplabar' }] });
  const from = async (html) => {
    const s = await site(t, { '/': html });
    return discover(c, { ...s.options, known: async (h) => h === 'zouplabar.fr', hosts: ['zouplabar.fr'], origin: () => [s.url] });
  };
  assert.equal(await from('Shabada, 35400 Saint-Malo contact@cafe-ole.test'), null);
  assert.deepEqual((await from('Shabada, 3 rue du Puits 35400 Saint-Malo contact@cafe-ole.test')).emails, ['contact@cafe-ole.test']);
});

test('sites cités : rendus quand le site n’a pas d’e-mail, sans les liens que tout le monde a', async (t) => {
  const s = await site(t, { '/': '<a href="https://www.cnil.fr/">CNIL</a><a href="https://www.facebook.com/x">f</a><a href="https://partenaire.test/x">p</a><a href="/contact">Contact</a><a href="https://zouplaga-nouveau.test/">Notre nouveau site</a>', '/contact': 'rien' });
  assert.deepEqual((await visit(s.url, { ...s.options, names: ['Zouplaga'] })).away, ['https://zouplaga-nouveau.test/', 'https://partenaire.test/x']);
  const full = await site(t, { '/': '<a href="https://partenaire.test/">p</a>contact@cafe-ole.test' });
  assert.equal((await visit(full.url, full.options)).away, undefined);
});

test('adresses : « at » en toutes lettres, lettres invisibles, même nom avec une autre fin', () => {
  const read = (html) => extract(html, 'https://www.cafe-ole.fr/').emails;
  assert.deepEqual(read('<p>Écrivez à contact at cafe-ole.fr</p>'), ['contact@cafe-ole.fr']);
  for (const no of ['Apache/2.4 Server at cafe-ole.fr Port 80', 'Look at autre-site.fr', 'Find our menu at cafe-ole.fr', 'Book at cafe-ole.fr', 'More information at cafe-ole.fr', 'Leave your mail at cafe-ole.fr', 'online at www.autre.fr']) assert.deepEqual(read(`<p>${no}</p>`), [], no);
  for (const s of ['contact@cafe-\u200bole.f\u200dr et &shy;', 'contact@cafe-ole.f&shy;r', 'Courriel\u200bcontact@cafe-ole.fr', 'contact@cafe-ole.fr\u200bTel 02', 'con\u200btact@cafe-ole.fr', 'contact\u200b@cafe-ole.fr', '\u200bcontact@cafe-ole.fr\u200b']) assert.deepEqual(read(`<p>${s}</p>`), ['contact@cafe-ole.fr'], JSON.stringify(s));
  const c = { name: 'Taverne', website: 'https://los-zouplas.fr/une-page/' };
  assert.deepEqual(own(c, page({ emails: ['hola@los-zouplas.com', 'agence@studio-invente.test'] })).emails, ['hola@los-zouplas.com']);
});

test('site connu sans e-mail : un autre est cherché, et remplace celui d’une marque', async () => {
  const asked = [];
  const rows = [
    row('a', { name: 'Zoupla Bagages', website: 'https://marque.test/' }), row('b', { name: 'Atelier Brindille', website: 'https://brindille.test/', address: '4 rue du Puits' }),
    row('c', { name: 'Chez Farfelu', website: 'https://farfelu.test/', emails: ['farfelu@gmail.com'], phones: ['+33299000009'], address: '5 rue du Puits' }), row('d', { name: 'Fermé Aux Robots', website: 'https://clos.test/', address: '6 rue du Puits' }),
  ];
  const s = new Searches({
    db: openDb(':memory:'), log: quiet, registry: { search: async () => ({ companies: [] }) }, overture: { search: async () => ({ companies: [] }) }, osm: { search: async () => ({ companies: structuredClone(rows) }) },
    web: {
      gone: async () => false, visit: async (u) => page(u.includes('marque') ? { away: ['https://zoupla-bagages.test/'] } : u.includes('clos') ? { closed: true } : {}),
      discover: async (c, o) => {
        asked.push([c.key, o.except, o.pages]);
        if (c.key === 'a') return page({ site: 'https://zoupla-bagages.test/', emails: ['contact@zoupla-bagages.test', 'agence@web-invente.test'], phones: ['0299000008'] });
        return c.key === 'b' ? page({ site: 'https://groupe.test/', emails: ['brindille@gmail.com'] }) : null;
      },
    },
  });
  const { id } = s.create({ label: 'x', lat: 48.65, lon: -2.02, country: 'FR', radius: 500, sections: [] });
  await until(() => s.idle);
  const by = Object.fromEntries(s.companies(id).map((c) => [c.key, c]));
  assert.deepEqual([by.a.website, by.a.emails], ['https://zoupla-bagages.test/', ['contact@zoupla-bagages.test']]);
  assert.deepEqual([by.b.website, by.b.emails], ['https://brindille.test/', ['brindille@gmail.com']], 'son site reste');
  assert.deepEqual([by.d.emails, asked.map((x) => x[0]).sort()], [[], ['a', 'b']], 'ni avec un e-mail, ni si le site refuse les robots');
  assert.deepEqual(asked.find((x) => x[0] === 'a'), ['a', 'marque.test', ['https://zoupla-bagages.test/']]);
  s.again(id);
  await until(() => s.idle);
  assert.equal(asked.length, 2, 'la réponse est gardée');
});

test('annuaire de santé : la forme juridique ne cache pas le nom', () => {
  const match = matcher([{ siret: '', postcode: '35400', person: '', names: ['SELARL PHARMACIE DU PUITS'], phones: ['+33299000001'], email: 'puits-invente@gmail.com', fit: () => false }]);
  assert.deepEqual(match(row('a', { name: 'Pharmacie du Puits', siret: '12345678900012', phones: ['+33299000001'] })), ['puits-invente@gmail.com']);
  assert.deepEqual(match(row('b', { name: 'Autre Commerce', siret: '12345678900012', phones: ['+33299000001'] })), []);
});

test('labels du tourisme : droit en cours, adresse propre au lieu, nom exigé', async (t) => {
  const line = (n, mail, more = {}) => ({ 'Nom du professionnel': n, 'Email de l\'établissement': mail, Téléphone: '02 99 00 00 01', 'Code postal du professionnel': '35400', Ville: 'SAINT-MALO', 'Droit d\'utilisation du label': 'actif', ...more });
  const asked = [];
  const base = await fake(t, (u) => {
    asked.push(u);
    return { data: u.pathname.includes('un') ? [line('Musée du Puits', 'musee-invente@orange.fr'), line('Vieux Gîte', 'gite-invente@orange.fr', { 'Droit d\'utilisation du label': 'expiré' })] : ['A', 'B', 'C', 'D'].map((n) => line(`Parc ${n}`, 'office-invente@orange.fr')) };
  });
  const rows = await new Tourism({ base, tables: ['un', 'deux'], agent: 'test', wait: 1 }).contacts({ postcodes: new Set(['35400', 'x']) });
  assert.equal(asked[0].searchParams.get('Code postal du professionnel__in'), '35400');
  assert.deepEqual(rows.map((r) => r.email), ['musee-invente@orange.fr']);
  const match = matcher(rows);
  assert.deepEqual(match(row('a', { name: 'Musée du Puits' })), ['musee-invente@orange.fr']);
  assert.deepEqual(match(row('c', { name: 'Musée du Puits', city: 'Saint-Coulomb' })), [], 'même code postal, autre commune');
  assert.deepEqual(match(row('b', { name: 'Jardin Public', phones: ['+33299000001'] })), [], 'le même standard ne suffit pas');
});

test('annuaire local en tableau : zone demandée, lignes au format commun', async (t) => {
  const asked = [];
  const base = await fake(t, (u) => (asked.push(u), { data: [{ libelle: 'Le Puits', adresse: '3 rue du Puits', email: 'puits-invente@orange.fr', telephone: '02 40 00 00 01', site_web: null, lat: 47.3, long: -2.4 }] }));
  const feed = { host: new URL(base).host, table: 'abc', box: [-3, 47, -2, 48], sets: [['x']], name: 'libelle', address: 'adresse', mail: 'email', tel: 'telephone', web: 'site_web', geo: 'point' };
  const rows = await new Regions({ feeds: [feed], scheme: 'http', agent: 'test', wait: 1, log: quiet }).search({ lat: 47.3, lon: -2.4, radius: 500 });
  assert.equal(asked[0].pathname, '/api/resources/abc/data/');
  assert.ok(Number(asked[0].searchParams.get('lat__greater')) < 47.3 && Number(asked[0].searchParams.get('long__less')) > -2.4);
  assert.deepEqual(rows, [{ name: 'Le Puits', address: '3 rue du Puits', lat: 47.3, lon: -2.4, links: [], section: '', activity: '', phones: ['+33240000001'], emails: ['puits-invente@orange.fr'], website: '' }]);
});

test('nom court dans un pseudo : preuve complète, pas seulement la rue', async (t) => {
  const s = await site(t, { '/': 'Autre Enseigne, 48 rue du Puits 35400 Saint-Malo contact@cafe-ole.test' });
  assert.equal(await discover(row('a', { name: 'Luna' }), { ...s.options, known: async (h) => h === 'lunaticbeauty.fr', hosts: ['lunaticbeauty.fr'], origin: () => [s.url] }), null);
});

test('sites cités : hébergeurs de pages gardés, page d’un portail limitée au nom de l’entreprise', async (t) => {
  const { away } = extract('<a href="https://zoupla.jimdofree.com/">a</a><a href="https://www.wordpress.com/">b</a><a href="https://policies.google.com/x">c</a><a href="https://opera.ville.test/">d</a>', 'https://zed.test/');
  assert.deepEqual(away, ['https://zoupla.jimdofree.com/', 'https://opera.ville.test/']);
  const s = make([row('a', { name: 'Zoupla Bagages', website: 'https://marque.test/' })], async () => page({ site: 'https://office.test/', from: 'https://office.test/commerces/zoupla', emails: ['accueil@office.test', 'voisin-invente@gmail.com', 'zoupla-invente@gmail.com'] }));
  assert.deepEqual((await begin(s))('a').emails, ['zoupla-invente@gmail.com']);
});

test('site connu sans e-mail : lien ajouté par l’utilisateur gardé, entreprise opposée jamais cherchée, panne jamais retenue', async () => {
  const asked = [];
  let answer = page({ site: 'https://zoupla-bagages.test/', emails: ['contact@zoupla-bagages.test'] });
  const s = make([row('a', { name: 'Zoupla Bagages', phones: ['+33299000001'] }), row('b', { name: 'Atelier Brindille', website: 'https://brindille.test/', optout: true, address: '4 rue du Puits' })], async (c, o) => (o.except && asked.push(c.key), o.except ? answer : null));
  const get = await begin(s);
  const { id } = s.db.prepare('SELECT id FROM searches').get();
  s.complete(id, 'a', { urls: ['https://mon-ajout.test/'] });
  answer = undefined;
  s.again(id);
  await until(() => s.idle);
  assert.deepEqual([get('a').emails, asked], [[], ['a']]);
  answer = page({ site: 'https://zoupla-bagages.test/', emails: ['contact@zoupla-bagages.test'] });
  s.again(id);
  await until(() => s.idle);
  assert.deepEqual([get('a').website, get('a').emails, asked], ['https://mon-ajout.test/', ['contact@zoupla-bagages.test'], ['a', 'a']]);
  assert.equal(await s.read(id, 'b'), undefined);
  assert.equal(s.settings.sites, 2, 'les réponses gardées ne comptent pas comme des sites');
});

test('recherche : une lecture incomplète n’est pas une absence', async (t) => {
  const s = http.createServer((req, res) => (req.url === '/contact' ? res.writeHead(503).end() : res.writeHead(req.url === '/' ? 200 : 404, { 'content-type': 'text/html' }).end(req.url === '/' ? '3 rue du Puits 35400 Saint-Malo <a href="/contact">Contact</a>' : '')));
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  t.after(() => (s.closeAllConnections(), s.close()));
  const url = `http://cafe-ole.test:${s.address().port}/`;
  const { options } = await site(t, {});
  assert.equal(await discover(row('a', { name: 'Zouplaga' }), { ...options, known: async (h) => h === 'zouplaga.fr', origin: () => [url], except: 'marque.test' }), undefined);
});

test('site repris par d’autres : tenu pour disparu, sans son e-mail', async (t) => {
  const s = await site(t, { '/': '<p>Phim sex, JAV, XXX admin@cafe-ole.test</p>' });
  const r = await visit(s.url, s.options);
  assert.deepEqual([r.dead, r.emails], [true, []]);
  const ok = await site(t, { '/': '<p>Supermarché Casino, situé à deux pas. contact@cafe-ole.test</p>' });
  assert.deepEqual((await visit(ok.url, ok.options)).emails, ['contact@cafe-ole.test']);
});

test('enseigne : la boîte d’un autre magasin ou du service des réclamations ne sert pas', () => {
  const c = { name: 'Conserves Zoupla', city: 'Vannes', website: 'https://zoupla.test/' };
  const keep = (...emails) => own(c, page({ emails })).emails;
  assert.deepEqual(keep('magasin.labarredemonts@zoupla.test', 'contact@zoupla.test'), ['contact@zoupla.test']);
  assert.deepEqual(keep('magasin.vannes@zoupla.test', 'boutique.contact@zoupla.test'), ['magasin.vannes@zoupla.test', 'boutique.contact@zoupla.test']);
  assert.deepEqual(keep('relations.clientele@zoupla.test'), []);
});

test('noms de domaine : rythme ralenti après un refus, réponse gardée, vraie panne signalée', async () => {
  let asked = 0;
  const say = (code) => Promise.reject(Object.assign(new Error(code), { code }));
  const resolver = { resolve4: (h) => (asked++, h === 'panne.test' ? say('ETIMEOUT') : h === 'refus.test' && asked < 3 ? say('EREFUSED') : h === 'rien.test' ? say('ENOTFOUND') : Promise.resolve(['1.2.3.4'])) };
  const find = lookups({ resolver, rate: 1000, rest: 5 });
  assert.deepEqual(await find('refus.test'), ['1.2.3.4']);
  assert.deepEqual([await find('rien.test'), await find('rien.test')], [[], []]);
  assert.equal(asked, 4);
  assert.equal(await find('panne.test'), undefined);
});

test('recherche en France : les noms absents de la liste officielle ne sont pas demandés, sauf le premier', async (t) => {
  const s = await site(t, { '/': '3 rue du Puits 35400 Saint-Malo contact@cafe-ole.test' });
  const asked = [];
  await discover(row('a', { name: 'Zouplaga' }), { ...s.options, known: async (h) => (asked.push(h), false), absent: (h) => h.endsWith('.fr') });
  assert.deepEqual(asked.filter((h) => h.endsWith('.fr')), ['zouplaga.fr']); // le plus évident peut être plus récent que la liste
});
