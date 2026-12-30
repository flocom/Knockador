// Indices venus d'ailleurs : autre établissement, hébergeur renommé, page d'un autre magasin, opposition connue du registre.
import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { email, NONE } from '../src/contact.mjs';
import { openDb } from '../src/db.mjs';
import { clean } from '../src/importer.mjs';
import { oppose } from '../src/merge.mjs';
import { Searches } from '../src/search.mjs';
import { trade } from '../src/sources/archive.mjs';
import { Banco } from '../src/sources/banco.mjs';
import { Registry } from '../src/sources/registry.mjs';
import { discover, extract, guesses, others, own, renamed, visit } from '../src/web.mjs';
import { quoted } from '../src/reveal.mjs';
import { company, fake, quiet, until } from './help.mjs';

const row = (key, more) => ({ key, siret: '', siren: '', names: [more.name], name: more.name, legal: '', naf: '', section: 'G', activity: 'Commerce', address: '3 rue du Puits', postcode: '35400', city: 'Saint-Malo', lat: 48.65, lon: -2.02, distance: 1, headcount: '', created: '', sources: ['osm'], ...NONE, ...more });
const page = (more) => ({ emails: [], phones: [], urls: [], form: '', dead: false, deep: 99, ...more });
const make = (rows, more = {}) => new Searches({
  db: openDb(':memory:'), log: quiet, registry: { search: async () => ({ companies: [] }) }, overture: { search: async () => ({ companies: [] }) },
  osm: { search: async ({ lat }) => ({ companies: rows.filter((r) => Math.abs(r.lat - lat) < 0.1).map((r) => structuredClone(r)) }) },
  web: { visit: async () => page(), gone: async () => false, discover: async () => null }, ...more,
});
const begin = async (s, lat = 48.65) => {
  const { id } = s.create({ label: 'x', lat, lon: -2.02, country: 'FR', radius: 5000, sections: [] });
  await until(() => s.idle);
  return (key) => s.companies(id).find((c) => c.key === key);
};

async function site(t, pages) {
  const s = http.createServer((req, res) => {
    const p = pages[req.url];
    res.writeHead(p ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' }).end(p);
  });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  t.after(() => (s.closeAllConnections(), s.close()));
  return { url: `http://cafe-ole.test:${s.address().port}/`, options: { agent: 'test', any: true, gap: 1, country: 'FR', resolve: (h, o, cb) => (o.all ? cb(null, [{ address: '127.0.0.1', family: 4 }]) : cb(null, '127.0.0.1', 4)) } };
}

test('enseigne : la page d’un magasin ne sert pas pour celui d’une autre ville', async () => {
  const rows = [row('a', { name: 'Lunettes Exemple', website: 'https://enseigne.test/saint-malo' }), row('b', { name: 'Lunettes Exemple', website: 'https://enseigne.test/ailleurs', lat: 47 })];
  const s = make(rows, { web: { visit: async (u) => page({ emails: [`${u.split('/').pop()}@enseigne.test`] }), gone: async () => false, discover: async () => null } });
  assert.deepEqual((await begin(s))('a').emails, ['saint-malo@enseigne.test']);
  assert.deepEqual((await begin(s, 47))('b').emails, ['ailleurs@enseigne.test']);
});

test('hébergeur renommé : la nouvelle adresse du même compte', async () => {
  assert.equal(renamed('http://cafe-ole.jimdo.com/contact/'), 'https://cafe-ole.jimdofree.com/');
  assert.equal(renamed('http://www.cafeole.wix.com/accueil'), 'https://cafeole.wixsite.com/accueil');
  assert.equal(renamed('http://www.wix.com/CafeOle/accueil'), 'https://cafeole.wixsite.com/accueil');
  for (const no of ['', 'https://fr.jimdo.com.test/', 'https://cafe-ole.fr/', 'https://cafeole.wix.com/', 'https://www.wix.com/']) assert.equal(renamed(no), '', no);
  const seen = [];
  const s = make([row('a', { name: 'Café Olé', website: 'http://cafe-ole.jimdo.com/' })], { web: { visit: async () => page(), gone: async () => false, discover: async (c) => (seen.push([c.oldSite, c.website]), { ...page({ emails: ['cafe@gmail.com'] }), site: 'https://cafe-ole.jimdofree.com/' }) } });
  const c = (await begin(s))('a');
  assert.deepEqual(seen, [['http://cafe-ole.jimdo.com/', '']]);
  assert.deepEqual([c.website, c.emails, c.oldSite], ['https://cafe-ole.jimdofree.com/', ['cafe@gmail.com'], undefined]);
});

test('site effacé chez un hébergeur qui répond encore : disparu, et le suivant demande une preuve forte', async (t) => {
  const none = await site(t, {});
  assert.deepEqual(await visit(none.url, none.options).then((r) => [r.dead, r.lost]), [true, true]);
  assert.equal((await visit(`${none.url}page`, none.options)).dead, true);
  const s = await site(t, { '/': 'Café Olé, 4 rue de Dinan 35400 Saint-Malo contact@cafe-ole.test' });
  assert.equal((await visit(`${s.url}page-disparue`, s.options)).dead, false, 'l’accueil est toujours là');
  const c = row('a', { name: 'Café Olé', address: '4 rue de Dinan', phones: ['+33299000001'], oldSite: 'http://vieux.test/' });
  const options = { ...s.options, known: async (h) => h === 'cafe-ole.fr', origin: () => [s.url] };
  assert.deepEqual((await discover(c, options)).emails, ['contact@cafe-ole.test']);
  assert.equal(await discover(c, { ...options, sure: true }), null);
});

test('site en cadres : la page affichée dedans est lue', async (t) => {
  const s = await site(t, { '/': '<frameset><frame src="menu.htm"><frame src="page.htm"></frameset>', '/page.htm': 'contact@cafe-ole.test' });
  assert.deepEqual((await visit(s.url, s.options)).emails, ['contact@cafe-ole.test']);
  const lone = await site(t, { '/': '<p>salut@cafe-ole.test</p><frameset><frame src="http://autre.test:1/"></frameset>' });
  assert.deepEqual((await visit(lone.url, lone.options)).emails, ['salut@cafe-ole.test'], 'un cadre en panne ne cache pas le reste');
});

test('adresses cachées : Joomla récent, texte dans les données d’une page', () => {
  const read = (html) => extract(html, 'https://cafe-ole.fr/').emails;
  const b = (s) => Buffer.from(s).toString('base64');
  assert.deepEqual(read(`<joomla-hidden-mail is-link="1" first="${b('bonjour')}" last="${b('cafe-ole.fr')}" text="${b('x')}">protégé</joomla-hidden-mail>`), ['bonjour@cafe-ole.fr']);
  assert.deepEqual(read(`<joomla-hidden-mail first="${b('bonjour')}">x</joomla-hidden-mail>`), []);
  assert.deepEqual(read('<script>window.x={"A":"Écrivez à bonjour@cafe-ole.fr \\nou passez"}</script>'), ['bonjour@cafe-ole.fr']);
  assert.deepEqual(extract('<p>help.fr@booksy.com</p>', 'https://cafe-ole.fr/'), { ...extract('<p></p>', 'https://cafe-ole.fr/') });
  assert.deepEqual(extract('<p>cpo@cafe-ole.fr</p>', 'https://cafe-ole.fr/').emails, []);
});

test('noms à essayer : les autres noms du registre, avec une preuve stricte, jamais pour un réseau', async (t) => {
  const c = row('a', { name: 'Café Olé', aka: 'Bistrot Zed', legal: 'SARL DUPUITS', siret: '12345678900012', city: 'Saint-Malo' });
  assert.equal(guesses(c, 'FR')[0], 'bistrotzed.fr');
  assert.deepEqual(others(c, 'FR'), ['cafeole.fr', 'cafeole.com', 'cafe-ole.fr', 'cafe-ole.com', 'dupuits.fr', 'dupuits.com']);
  assert.deepEqual([others({ ...c, siret: '' }, 'FR'), others({ ...c, network: true }, 'FR')], [[], []]);
  const s = await site(t, { '/': '<p>Dupuits Plomberie, 9 avenue Exemple 35400 Saint-Malo contact@cafe-ole.test</p>' });
  assert.equal(await discover(c, { ...s.options, known: async (h) => h === 'dupuits.fr', origin: () => [s.url] }), null, 'un homonyme de la même ville');
});

test('base des commerces : demandes groupées, lignes rangées par SIREN et par téléphone', async (t) => {
  const asked = [];
  const base = await fake(t, (u) => {
    const q = u.searchParams.get('qs');
    asked.push(q);
    return { results: q.startsWith('siret') ? !q.includes('123456789*') ? [] : [{ siret: '12345678900012', com_nom: 'Rennes', website: 'https://a.test' }, { siret: '99999999900012', email: 'x@y.test' }] : [{ phone: '02 99 00 00 01', com_nom: 'Saint-Malo', website: 'https://b.test' }, { phone: '01 00 00 00 00', website: 'https://c.test' }] };
  });
  const r = await new Banco({ base, agent: 'test', gap: 0 }).search({ sirens: ['123456789', ...Array.from({ length: 120 }, (_, i) => String(200000000 + i))], phones: ['+33299000001', '+33299000001', '+33800000000', '+15145550142'] });
  assert.equal(asked.length, 3);
  assert.match(asked[0], /^siret:\(123456789\* OR 200000000\*/);
  assert.equal(asked[2], 'phone:("+33 2 99 00 00 01" OR "+33299000001" OR "02 99 00 00 01" OR "0299000001") AND _exists_:website');
  assert.deepEqual([...r.sirens].map(([k, l]) => [k, l.length, l[0].town]), [['123456789', 1, 'Rennes']]);
  assert.deepEqual([...r.phones].map(([k, l]) => [k, l[0].website]), [['+33299000001', 'https://b.test']]);
});

test('recherche : autre établissement ou même téléphone, avec leurs limites', async () => {
  const line = (more) => ({ siret: '12345678900012', town: 'Rennes', email: '', website: '', ...more });
  const seen = {};
  const rows = [
    row('a', { name: 'Librairie Une', siret: '12345678900011' }), row('b', { name: 'Bureau Deux', siret: '22222222200011', lat: 48.655 }), row('c', { name: 'Réseau Trois', siret: '33333333300011', lat: 48.66 }),
    row('d', { name: 'Salon Quatre', phones: ['+33299000004'], lat: 48.665 }), row('e', { name: 'Garage Cinq', siret: '55555555500011', optout: true, lat: 48.67 }),
  ];
  let asked;
  const s = make(rows, {
    banco: { search: async (q) => {
      asked = q;
      return { sirens: new Map([
        ['123456789', [line({ email: 'rennes@gmail.com', website: 'https://une.test/' })]],
        ['222222222', [line({ siret: '22222222200011', town: 'Saint-Malo', email: 'dpo@gmail.com' }), line({ siret: '22222222200011', town: 'SAINT-MALO', email: 'bureau2@gmail.com' })]],
        ['333333333', [1, 2, 3, 4].map((n) => line({ siret: `3333333330001${n}`, website: 'https://trois.test/' }))],
      ]), phones: new Map([['+33299000004', [line({ town: 'Rennes', website: 'https://ailleurs.test/' }), line({ town: 'Saint-Malo', email: 'autre@gmail.com', website: 'https://portail.test/commerces/quatre' }), line({ town: 'Saint-Malo', website: 'https://quatre.test/' })]]]) };
    } },
    web: { visit: async () => page(), gone: async () => false, discover: async (c, o) => {
      seen[c.key] = o.pages;
      return null;
    } },
  });
  const get = await begin(s);
  assert.deepEqual(asked.sirens, ['123456789', '222222222', '333333333'], 'jamais une entreprise opposée à la prospection');
  assert.deepEqual([seen.a, seen.b, seen.c, seen.d], [[], undefined, [], ['https://quatre.test/']]);
  assert.deepEqual(['a', 'b', 'c', 'd', 'e'].map((k) => get(k).emails), [[], ['bureau2@gmail.com'], [], [], []]);
});

test('archives : pas d’adresse au nom d’une personne', () => {
  const shop = row('a', { name: 'Le Cerf Bleu' });
  assert.deepEqual(trade(shop, ['contact@bleu.test', 'contact.saintmalo@bleu.test', 'jeanne.exemple@bleu.test', 'jeanne.bleu@bleu.test', 'lecerfbleu35@courrier.test', 'cerf-bleu.saintmalo@courrier.test']), ['contact@bleu.test', 'contact.saintmalo@bleu.test', 'lecerfbleu35@courrier.test', 'cerf-bleu.saintmalo@courrier.test']);
  for (const [name, mail] of [['Hôtel de France', 'hoteldefrance@courrier.test'], ['Le Bistrot', 'lebistrot@courrier.test'], ['Le Cerf Bleu', 'boulangerie@cerfbleu.fr'], ['Le Cerf Bleu', 'serviceclient@cerfbleu.fr'], ['Alfa Zed Telecom', 'alfazedtelecoms@courrier.test'], ['Le Rialto', 'saintmalorestaurant@courrier.test'], ['Le Cerf Bleu', 'boutique.saint-malo@cerfbleu.fr']]) assert.deepEqual(trade(row('a', { name }), [mail]), [mail]);
  const desks = ['info', 'infos', 'accueil', 'bonjour', 'reservation', 'secretariat', 'direction', 'commande', 'devis', 'service-client', 'info56', 'contact.saint-malo'].map((x) => `${x}@cerfbleu.fr`);
  assert.deepEqual(trade(shop, desks), desks);
  assert.deepEqual(trade(row('p', { name: 'Jeanne Exemple', person: true }), desks), desks);
  assert.deepEqual(trade(row('a', { name: 'Zed', website: 'https://www.bistrotducerf.fr/' }), ['bistrot.du.cerf@courrier.test', 'paul.cerf@courrier.test']), ['bistrot.du.cerf@courrier.test']);
  assert.deepEqual(trade(row('a', { name: 'Clinique du Cerf Bleu', section: 'Q' }), ['clinique.cerfbleu@courrier.test']), ['clinique.cerfbleu@courrier.test']);
  assert.deepEqual(trade(row('a', { name: 'Boulangerie Dupuits' }), ['d.dupuits@courrier.test', 'l.dupuits@courrier.test', 'direction.jeanne.exemple@dupuits.fr', 'contact.jeanne.exemple@dupuits.fr', 'contact-paul.martin@dupuits.fr']), []);
  assert.deepEqual(trade(row('b', { name: 'Jeanne Exemple', person: true }), ['jeanne.exemple@courrier.test', 'contact@exemple.test']), ['contact@exemple.test']);
  assert.deepEqual(trade(row('c', { name: 'Jeanne Exemple', section: 'Q' }), ['jeanne.exemple@courrier.test', 'savannah@exemple.test', 'salessia@exemple.test']), []);
});

test('archives : rien de personnel dans les fiches ni en mémoire, et un tri par commerce', async () => {
  const asked = [];
  const rows = [row('a', { name: 'Zedco', section: 'M', website: 'https://petitcerf.test/' }), row('b', { name: 'Petit Cerf', website: 'https://petitcerf.test/', lat: 48.66 })];
  const s = make(rows, { archive: { resting: false, emails: async (u, o) => (asked.push(o.keep(['jeanne.exemple@courrier.test'])), ['jeanne.exemple@courrier.test', 'petitcerf@gmail.com']) } });
  const get = await begin(s);
  assert.deepEqual([get('a').emails, get('b').emails, asked], [[], ['petitcerf@gmail.com'], [[], []]]);
  assert.ok(!JSON.stringify(s.db.prepare('SELECT * FROM sites').all()).includes('jeanne'));
});

test('registre : entrepreneur individuel et réseau d’établissements', async (t) => {
  const base = await fake(t, () => ({ total_pages: 1, total_results: 2, results: [company('12345678900012', 48.65, -2.02, {}, { nature_juridique: '1000', nombre_etablissements_ouverts: 1 }), company('22345678900012', 48.65, -2.02, {}, { nature_juridique: '5710', nombre_etablissements_ouverts: 9 })] }));
  const { companies } = await new Registry({ base, agent: 'test', gap: 0 }).search({ lat: 48.65, lon: -2.02, radius: 100, sections: [] });
  assert.deepEqual(companies.map((c) => [c.person, c.network]), [[true, undefined], [undefined, true]]);
});

test('opposition du registre : vaut pour la fiche de carte au même numéro et au même nom', () => {
  const official = (more) => row('r', { sources: ['registre'], siret: '12345678900012', optout: true, name: 'BOULANGERIE DUPUITS SAINT MALO', address: '3 RUE DU PUITS', ...more });
  const flagged = (card, more) => !!oppose([official(more), row('a', card)])[1].optout;
  assert.ok(flagged({ name: 'Dupuits' }));
  assert.ok(!flagged({ name: 'Dupuits', address: '5 rue du Puits' }));
  assert.ok(!flagged({ name: 'Boulangerie Saint-Malo' }), 'rien de propre dans ce nom');
  assert.ok(!flagged({ name: 'Boulangerie du Puits' }, { name: 'PUITS' }), 'le nom de la rue ne prouve rien');
  assert.ok(!flagged({ name: 'Dupuits' }, { optout: false }));
  assert.ok(!flagged({ name: 'Dupuits', city: 'Dinan', lat: 48.45 }), 'une autre ville');
  assert.ok(!flagged({ name: 'Dupuits', address: '3 place du Puits' }), 'une autre voie');
  assert.ok(flagged({ name: 'Boulangerie Dupuits Saint-Malo', city: '' }));
  for (const name of ['SELARL DUPUITS', 'ETABLISSEMENTS DUPUITS', 'ZEDCO (DUPUITS)']) assert.ok(flagged({ name: 'Cabinet Dupuits' }, { name }), name);
  for (const [name, other] of [['Restaurant du Marché', 'BOUCHERIE DU MARCHE'], ['Pharmacie de la Gare', 'HOTEL DE LA GARE'], ['Notaires Associés', 'AVOCATS ASSOCIES']]) assert.ok(!flagged({ name }, { name: other }), name);
  assert.ok(flagged({ name: 'Hôtel de la Gare' }, { name: 'HOTEL DE LA GARE' }), 'le même nom entier');
  assert.ok(flagged({ name: 'Le Petit Cerf' }, { name: 'ZEDCO', names: ['ZEDCO', 'LE PETIT CERF'] }));
});

test('opposition : dans une recherche, à l’import et quand deux fiches se rejoignent', async () => {
  const official = row('r', { sources: ['registre'], siret: '12345678900012', siren: '123456789', optout: true, name: 'BOULANGERIE DUPUITS SAINT MALO', names: ['BOULANGERIE DUPUITS SAINT MALO'], address: '3 RUE DU PUITS', lat: 48.655 });
  const s = make([row('a', { name: 'Dupuits', phones: ['+33299000001'] }), row('b', { name: 'Boulangerie Dupuits', address: '', website: 'https://dupuits.test/' })], {
    registry: { search: async () => ({ companies: [structuredClone(official)] }) },
    web: { visit: async () => page({ emails: ['contact@dupuits.test'], phones: ['02 99 00 00 01'] }), gone: async () => false, discover: async () => null },
  });
  const { id } = s.create({ label: 'x', lat: 48.65, lon: -2.02, country: 'FR', radius: 5000, sections: [] });
  await until(() => s.idle);
  assert.ok(s.companies(id).every((c) => c.optout), JSON.stringify(s.companies(id).map((c) => [c.name, c.optout])));
  const t = make([], { registry: { search: async () => ({ companies: [structuredClone(official)] }) } });
  const two = t.create({ label: 'x', lat: 48.65, lon: -2.02, country: 'FR', radius: 5000, sections: [] }).id;
  await until(() => t.idle);
  t.import(two, clean([{ name: 'Dupuits', address: '3 rue du Puits', phones: ['02 99 00 00 01'], emails: ['contact@dupuits.test'], lat: '48.65', lon: '-2.02' }]));
  await until(() => t.idle);
  assert.ok(t.companies(two).every((c) => c.optout));
});

test('mémoire : un indice ne sert qu’à son entreprise, et un nouvel indice relance la recherche', async () => {
  const seen = [];
  let sent = [];
  const rows = [row('k', { name: 'Kiki', address: '', postcode: '', city: '', phones: ['+33299000001'] }), row('l', { name: 'Lulu', address: '', postcode: '', city: '', phones: ['+33299000002'], lat: 48.66 })];
  const s = make(rows, {
    banco: { search: async () => ({ sirens: new Map(), phones: new Map(sent) }) },
    web: { visit: async () => page(), gone: async () => false, discover: async (c, o) => (seen.push([c.key, o.pages]), o.pages.length ? { ...page({ emails: [`contact@${c.key}.test`] }), site: o.pages[0], page: o.pages[0] } : null) },
  });
  const { id } = s.create({ label: 'x', lat: 48.65, lon: -2.02, country: 'FR', radius: 5000, sections: [] });
  await until(() => s.idle);
  sent = [['+33299000001', [{ siret: '', town: '', email: '', website: 'https://k.test/' }]], ['+33299000002', [{ siret: '', town: '', email: '', website: 'https://l.test/' }]]];
  s.again(id);
  await until(() => s.idle);
  assert.deepEqual(s.companies(id).map((c) => c.emails).sort(), [['contact@k.test'], ['contact@l.test']]);
});

test('une boîte par ville : celle d’ici', () => {
  const c = row('a', { name: 'Agence Une', website: 'https://une.test/' });
  const list = ['rennes@une.test', 'saint-malo@une.test', 'contact@une.test'];
  assert.deepEqual(own(c, page({ emails: list })).emails, ['saint-malo@une.test', 'contact@une.test']);
  assert.deepEqual(own({ ...c, city: 'Agen' }, page({ emails: ['agence.rennes@une.test', 'contact@une.test'] })).emails, ['contact@une.test'], '« Agen » n’est pas dans « agence », et cette boîte est celle de Rennes');
});

test('site proposé par une autre base : seulement après ceux au nom du commerce', async (t) => {
  const s = await site(t, { '/': '<p>contact@cafe-ole.test</p><a href="tel:0299000001">02 99 00 00 01</a>', '/autre': '<p>autre@cafe-ole.test</p><a href="tel:0299000001">02 99 00 00 01</a>' });
  const c = row('a', { name: 'Café Olé', phones: ['+33299000001'] });
  const options = { ...s.options, origin: () => [s.url], pages: [`${s.url}autre`] };
  assert.deepEqual((await discover(c, { ...options, known: async (h) => h === 'cafeole.fr' })).emails, ['contact@cafe-ole.test']);
  assert.deepEqual((await discover(c, { ...options, known: async () => false })).emails, ['autre@cafe-ole.test']);
});

test('adresse précise en panne ou trop lente : à revoir, et le site au nom du commerce est cherché quand même', async (t) => {
  const s = await site(t, { '/': '<p>contact@cafe-ole.test</p><a href="tel:0299000001">02 99 00 00 01</a>' });
  const down = await fake(t, () => ({ status: 500 }));
  const c = row('a', { name: 'Café Olé', phones: ['+33299000001'] });
  const options = { ...s.options, origin: () => [s.url], known: async () => false };
  assert.equal(await discover(c, { ...options, pages: [`${down}/`] }), undefined);
  const r = await discover(c, { ...options, known: async (h) => h === 'cafeole.fr', pages: [`${down}/`] });
  assert.deepEqual(r.emails, ['contact@cafe-ole.test']);
});

test('lecture d’un clic : un compte renommé introuvable garde son lien, une preuve forte reste exigée', async () => {
  const sure = [];
  let dead = false;
  const s = make([row('a', { name: 'Café Olé', website: 'http://cafe-ole.jimdo.com/' }), row('b', { name: 'Atelier Zed', website: 'https://zed.test/', lat: 48.66 })], {
    web: { visit: async (u) => page(dead && u.includes('zed') ? { dead: true, lost: true } : {}), gone: async () => false, discover: async (c, o) => (o.only || o.except || sure.push([c.key, o.sure]), undefined) },
  });
  const get = await begin(s);
  const { id } = s.db.prepare('SELECT id FROM searches').get();
  await s.read(id, 'a');
  assert.deepEqual([get('a').website, get('a').oldSite], ['http://cafe-ole.jimdo.com/', undefined]);
  dead = true;
  await s.read(id, 'b');
  await s.read(id, 'b');
  assert.equal(get('b').oldSite, 'https://zed.test/');
  assert.deepEqual(sure, [['b', true], ['b', true]]);
});

test('site en cadres : une publicité n’est pas l’entreprise, les liens partent du bon dossier', async (t) => {
  const ad = await site(t, { '/': 'commercial@pub.test' });
  const s = await site(t, { '/': `<frameset><frame src="/fr/page.htm"><frame src="${ad.url.replace('cafe-ole', 'pub')}"></frameset>`, '/fr/page.htm': '<a href="contact.htm">Contact</a>', '/fr/contact.htm': 'contact@cafe-ole.test' });
  const r = await visit(s.url, s.options);
  assert.deepEqual([r.emails, r.form], [['contact@cafe-ole.test'], `${s.url}fr/contact.htm`]);
});

test('texte d’un programme : jamais la signature de son auteur', () => {
  assert.deepEqual(quoted('/*! truc\n * Contact: auteur@courrier.test \n */ var x={"A":"contact@cafe-ole.fr"};'), ['contact@cafe-ole.fr']);
  assert.deepEqual(quoted('/*! truc\n * Contact: auteur@courrier.test \n */ var x="rien";// par auteur@courrier.test \n'), []);
  assert.deepEqual(quoted('x={"A":"Écrivez à contact@cafe-ole.fr ou passez"}'), ['contact@cafe-ole.fr']);
  assert.deepEqual(quoted('m={"err":"Adresse invalide, exemple : paul.martin@courrier.test"}'), []);
  const start = Date.now();
  quoted(`@${'/*'.repeat(500_000)}`);
  quoted(`x="${'a '.repeat(300_000)}@`);
  assert.ok(Date.now() - start < 3000);
});

test('base des commerces : une panne ne perd pas ce qui est déjà reçu', async (t) => {
  let n = 0;
  const base = await fake(t, () => (n++ ? { status: 500 } : { results: [{ siret: '12345678900012', com_nom: 'Rennes', email: 'DPO@Une-Exemple.fr', website: 'https://a.test' }] }));
  const banco = new Banco({ base, agent: 'test', gap: 0, wait: 1 });
  const r = await banco.search({ sirens: ['123456789'], phones: ['+33299000001'] });
  assert.equal(r.sirens.get('123456789')[0].email, 'dpo@une-exemple.fr');
  await assert.rejects(banco.search({ sirens: ['123456789'] }), /500/);
});


test('mémoire : le tri des archives et les réponses « rien trouvé » ne passent pas d’une recherche à l’autre', async () => {
  let sent = [];
  const rows = [row('a', { name: 'Zedco', section: 'M', website: 'https://petitcerf.test/' }), row('b', { name: 'Petit Cerf', website: 'https://petitcerf.test/', lat: 47 }), row('c', { name: 'Café Olé', phones: ['+33299000003'] })];
  const s = make(rows, {
    archive: { resting: false, emails: async () => ['petitcerf@gmail.com'] },
    banco: { search: async () => ({ sirens: new Map(), phones: new Map(sent) }) },
    web: { visit: async () => page(), gone: async () => false, discover: async (c, o) => (o.pages.length ? { ...page({ emails: ['contact@ole.test'] }), site: o.pages[0], page: o.pages[0] } : null) },
  });
  assert.deepEqual((await begin(s))('a').emails, []);
  assert.deepEqual((await begin(s, 47))('b').emails, ['petitcerf@gmail.com']);
  const two = make([row('a', { name: 'Le Cerf', website: 'https://cerf.test/' }), row('b', { name: 'Le Cerf', city: 'Rennes', website: 'https://cerf.test/', lat: 47 })], { archive: { resting: false, emails: async () => ['cerf.saintmalo@gmail.com', 'cerf.rennes@gmail.com'] } });
  assert.deepEqual([(await begin(two))('a').emails, (await begin(two, 47))('b').emails], [['cerf.saintmalo@gmail.com'], ['cerf.rennes@gmail.com']]);
  sent = [['+33299000003', [{ siret: '', town: 'Saint-Malo', email: '', website: 'https://ole.test/' }]]];
  assert.deepEqual((await begin(s))('c').emails, ['contact@ole.test']);
});

test('site effacé : la preuve forte est demandée dès la recherche', async () => {
  const sure = [];
  const s = make([row('a', { name: 'Atelier Zed', website: 'https://zed.test/' })], { web: { visit: async () => page({ dead: true, lost: true }), gone: async () => false, discover: async (c, o) => (sure.push(o.sure), null) } });
  assert.equal((await begin(s))('a').oldSite, 'https://zed.test/');
  assert.deepEqual(sure, [true]);
});

test('site : 404 sans « www » alors que le vrai site répond avec ; plusieurs cadres étrangers', async (t) => {
  const s = http.createServer((req, res) => {
    const host = req.headers.host.split(':')[0];
    const body = { 'www.cafe-ole.test': 'contact@cafe-ole.test', 'cadres.test': '<p>salut@cadres.test</p><frameset><frame src="http://un.test:PORT/"><frame src="http://deux.test:PORT/"></frameset>', 'un.test': 'a@un.test', 'deux.test': 'b@deux.test', 'zed.test': '<frameset><frame src="http://portail.test:PORT/"></frameset>', 'portail.test': 'contact@portail.test zed.commerce@gmail.com 01 40 00 00 00', 'www.compte.hote.test': 'contact@hote.test' }[host];
    if (host === 'www.refus.test') return res.writeHead(req.url === '/robots.txt' ? 404 : 403).end();
    if (host === 'www.panne.test') return res.writeHead(req.url === '/robots.txt' ? 404 : 500).end();
    return res.writeHead(body && req.url === '/' ? 200 : 404, { 'content-type': 'text/html' }).end(body?.replaceAll('PORT', s.address().port));
  });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  t.after(() => (s.closeAllConnections(), s.close()));
  const { options } = await site(t, {});
  const see = (host) => visit(`http://${host}:${s.address().port}/`, options);
  assert.deepEqual(await see('cafe-ole.test').then((r) => [r.dead, r.emails]), [false, ['contact@cafe-ole.test']]);
  assert.deepEqual((await see('cadres.test')).emails, ['salut@cadres.test']);
  assert.deepEqual(await see('refus.test').then((r) => [r.dead, r.closed]), [false, true]);
  assert.deepEqual(await see('panne.test').then((r) => [r.dead, r.deep]), [false, 0]);
  assert.equal((await see('compte.hote.test')).dead, true, 'un compte effacé, pas la page de l’hébergeur');
  assert.deepEqual(await see('zed.test').then((r) => [r.emails, r.phones]), [['zed.commerce@gmail.com'], []]);
  assert.equal(email('nospam@cafe-ole.fr'), '');
});
