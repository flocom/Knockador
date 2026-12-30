import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { deflateRawSync } from 'node:zlib';
import { NONE } from '../src/contact.mjs';
import { openDb } from '../src/db.mjs';
import { dedupe } from '../src/merge.mjs';
import { company, cores, explained, kin } from '../src/names.mjs';
import { Searches } from '../src/search.mjs';
import { Domains } from '../src/sources/domains.mjs';
import { Hotels, Services } from '../src/sources/labels.mjs';
import { Portals } from '../src/sources/portals.mjs';
import { extract, own, proves } from '../src/web.mjs';
import { fake, quiet, until } from './help.mjs';

const row = (key, more) => ({ key, siret: '', names: [more.name], legal: '', lat: 48.65, lon: -2.02, distance: 1, address: '', postcode: '35400', city: 'SAINT-MALO', section: 'I', activity: 'Restaurant', naf: '', ...NONE, sources: ['osm'], ...more });
const reg = (siret, more) => row(siret, { siret, siren: siret.slice(0, 9), sources: ['registre'], ...more });
const kept = (...list) => dedupe(list).map((c) => c.key);

test('doublons : les cas rencontrés dans de vraies villes', () => {
  const tel = { phones: ['+33299000001'] };
  // Nom et prénom inversés
  assert.deepEqual(kept(reg('11111111100011', { name: 'PASCALINE DUMOULIN', address: '2 EME ETAGE 7 PASSAGE DE L’ETOILE' }), row('o', { name: 'Dumoulin Pascaline', address: '7 passage de l’Étoile' })), ['11111111100011']);
  // Plusieurs établissements d'une même société, à la même adresse ou sous le même nom
  assert.deepEqual(kept(reg('11111111100011', { name: 'LE SAN MARINO', address: '1 RUE SAINTE-ANNE' }), reg('11111111100029', { name: 'SAN MARINO', address: '17 RUE DE LA CROSSE' })).length, 1);
  // Les murs portent le nom du commerce
  assert.deepEqual(kept(reg('11111111100011', { name: 'SCI DE LA NOISETTE', naf: '68.20B', address: '3 RUE DES ETATS' }), reg('22222222200011', { name: 'LA NOISETTE', naf: '56.10A', address: '3 RUE DES ETATS' })), ['22222222200011']);
  // Rue écrite autrement
  assert.deepEqual(kept(reg('11111111100011', { name: 'SUPERETTE CITY', address: '6 AVENUE DU MARECHAL FOCH' }), reg('22222222200011', { name: 'SUPERETTE CITY', address: '6 RUE MAL FOCH', phones: ['+33299000002'] })), ['22222222200011']);
  // Second nom : même téléphone, même adresse
  const [one] = dedupe([row('a', { name: 'Le Central', address: '8 rue des Cordiers', ...tel }), row('b', { name: 'Au Grand Four', address: '8 Rue des Cordiers', ...tel, emails: ['a@b.fr'], sources: ['osm', 'overture'] })]);
  assert.deepEqual([one.key, one.aka, one.emails], ['b', 'Le Central', ['a@b.fr']]);
  // Mêmes téléphone et e-mail à quelques pas, ou rue écrite à une lettre près
  assert.equal(kept(reg('11111111100011', { name: 'LE PETIT 31', address: '2 RUE DES MERCIERS', emails: ['a@b.fr'], ...tel }), reg('22222222200011', { name: 'LE 31 VINTAGE', address: '9 GRANDE RUE', emails: ['a@b.fr'], ...tel })).length, 1);
  assert.equal(kept(row('a', { name: 'Le Bout du Monde', address: '2, place du Poids du Roy', ...tel }), row('b', { name: 'Voyages Hermine', address: '2 Place du Poids du Roi', ...tel })).length, 1);
  // Trois fiches réunies de proche en proche
  assert.equal(kept(row('a', { name: 'Zinzolin', address: '4 rue X', ...tel }), row('b', { name: 'Zinzolin', emails: ['z@z.fr'], lat: 48.6512 }), row('c', { name: 'Zinzolin', emails: ['z@z.fr'], ...tel })).length, 1);
});

test('doublons : ce qui doit rester séparé', () => {
  const tel = { phones: ['+33299000001'] };
  assert.equal(kept(row('a', { name: 'Pomme d’Api', address: '12 Grande rue', ...tel }), row('b', { name: 'Ouistiti', address: '9 Grande Rue', ...tel })).length, 2);
  assert.equal(kept(row('a', { name: 'Dubosquet Alain', section: 'Q', address: '15 rue du Puits', ...tel }), row('b', { name: 'Maison de santé', section: 'Q', address: '15 rue du Puits', ...tel })).length, 2);
  assert.equal(kept(row('a', { name: 'Assurances Lune', address: '2 rue Foch' }), row('b', { name: 'Assurances Lune', address: '4 rue Notre-Dame', lat: 48.651 })).length, 2);
  assert.equal(kept(reg('11111111100011', { name: 'SCI TOURNESOL', naf: '68.20B', address: '1 RUE DE LA CORNE' }), reg('22222222200011', { name: 'TOURNESOL', address: '13 RUE SAINT-VINCENT' })).length, 2);
  assert.equal(kept(reg('11111111100011', { name: 'ECOLE', address: '6 RUE X', emails: ['a@x.fr'] }), reg('11111111100029', { name: 'CRECHE', address: '6 RUE X', emails: ['b@x.fr'] })).length, 2);
  // Les contacts d'une société opposée à la prospection ne passent pas à une autre
  const [c] = dedupe([reg('11111111100011', { name: 'LE BAR', address: '1 RUE X', headcount: '10' }), reg('22222222200011', { name: 'LE BAR', address: '1 RUE X', optout: true, ...tel })]);
  assert.ok(c.optout ? c.key === '22222222200011' : !c.phones.length);
});

test('listes déjà enregistrées : doublons réunis une seule fois au démarrage', () => {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO searches(label,lat,lon,country,radius,sections,status,total,created_at) VALUES('x',48.65,-2.02,'FR',500,'','fini',2,1)").run();
  for (const c of [row('a', { name: 'Zinzolin' }), row('b', { name: 'Zinzolin' })]) db.prepare('INSERT INTO companies VALUES(1,?,1,?)').run(c.key, JSON.stringify(c));
  assert.equal(new Searches({ db, log: quiet }).companies(1).length, 1);
  assert.equal(new Searches({ db, log: quiet }).get(1).total, 1);
});

test('noms : ce qui rapproche une adresse, un site et une entreprise', () => {
  for (const [name, mail] of [['martinot-avocat', 'lea.martinot@avocat.fr'], ['capetvoilesassurances', 'contact@capetvoiles.com'], ['zephyrius.webnode', 'contact@zephyrius.com']]) assert.ok(kin([name], mail), mail);
  for (const [name, mail, town] of [['fleurs-petunia', 'hello@agencezz.co'], ['creperie-saint-malo', 'contact@auberge-saintmalo.fr', 'saintmalo'], ['restaurant-x', 'contact@restaurant-y.fr']]) assert.ok(!kin([name], mail, town), mail);
  const c = { name: 'SARL LE PETIT CERF (LE CERF)', city: 'SAINT-MALO', postcode: '35400', activity: 'Restaurant' };
  assert.deepEqual([...cores(c).keys()], ['lepetitcerf', 'petitcerf', 'lecerf', 'cerf']);
  assert.ok(explained('restaurantstmalo', company(c)));
  assert.ok(!explained('voyages', company(c)));
});

test('page : adresse d’un autre domaine, seulement si elle est bien de l’entreprise', () => {
  const of = (html, url, o) => extract(html, url, o);
  assert.deepEqual(of('<h3>contact@zephyrius.com</h3>', 'https://zephyrius.webnode.fr/contact/').emails, ['contact@zephyrius.com']);
  assert.deepEqual(of('<!--&#x2b07;</p><p><a href="mailto:petitcerf35@gmail.com">x</a>', 'https://www.petitcerf.fr/').maybe, ['petitcerf35@gmail.com']);
  assert.deepEqual(of('info@cerf.fe exercice-droits@cerf.fr resa@cerf.fr', 'https://cerf.fr/').emails, ['resa@cerf.fr']);
  assert.deepEqual(of('<a href="mailto:info@apst.travel">x</a>', 'https://cerf.fr/').emails, []);
  const page = 'Écrivez-nous : patron@autre-domaine.fr. Site réalisé par bonjour@lagence.fr';
  assert.deepEqual([of(page, 'https://le5.fr/contact', { close: true }).maybe, of(page, 'https://le5.fr/').maybe], [['patron@autre-domaine.fr'], []]);
  assert.deepEqual(of('Éditeur du site : SARL Dupré, patron@autre-domaine.fr. <br> Hébergeur : OVH, support@ovh.com', 'https://le5.fr/ml', { legal: true }).maybe, ['patron@autre-domaine.fr']);
});

test('preuve : un site au nom de l’entreprise peut se contenter du code postal et de la ville', () => {
  const c = row('x', { name: 'Reno Bat Go', siret: '12345678900012' });
  assert.ok(proves(c, 'Nous trouver : 35 400 Saint-Malo', [], 'FR', 'reno-bat-go.fr'));
  assert.ok(!proves(c, 'Nous trouver : 35400 Saint-Malo', [], 'FR'));
  assert.ok(!proves(c, '35400 Saint-Malo — RCS 987 654 321', [], 'FR', 'reno-bat-go.fr'));
  assert.ok(!proves(c, '35400 Saint-Malo, 44000 Nantes, 35000 Rennes, 56000 Vannes', [], 'FR', 'reno-bat-go.fr'));
  // Un métier et une ville ne désignent personne : c'est peut-être le site d'un confrère.
  const psy = row('p', { name: 'Psychologue Saint-Malo - Zoé Untel' });
  assert.ok(!proves(psy, '35400 Saint-Malo', [], 'FR', 'psychologue-saint-malo.fr'));
  assert.ok(!proves(psy, 'Jean Autre, 35400 Saint-Malo', [], 'FR', 'psychologue-saint-malo.fr'));
  assert.ok(proves(psy, 'Zoé Untel, 35400 Saint-Malo', [], 'FR', 'psychologue-saint-malo.fr'));
  assert.ok(proves(psy, '35400 Saint-Malo', [], 'FR', 'zoeuntel.fr'));
  // La ville écrite à la fin de l'adresse ne fait pas partie de la rue.
  const port = row('r', { name: 'X', address: '12 rue du Grand Quai Saint-Malo' });
  assert.ok(proves(port, '12, rue du Grand Quai, 35400 Saint-Malo', [], 'FR'));
  assert.ok(!proves(port, '12, rue du Grand Quai, 35400 Saint-Malo', [], 'FR', '', true));
});

test('page chez un portail : les contacts du portail sont écartés', () => {
  const found = { emails: ['contact@federation.test', 'salon.zephyrine@orange.fr'], phones: ['+33299000004'], urls: ['x'] };
  const c = row('x', { name: 'Salon Zéphyrine', website: 'https://mesvitrines.test/salon-z' });
  assert.deepEqual(own(c, found), { emails: ['salon.zephyrine@orange.fr'], phones: [], urls: [] });
  assert.equal(own({ ...c, website: 'https://mesvitrines.test/' }, found), found);
  assert.equal(own({ ...c, name: 'Mes Vitrines' }, found), found);
});

test('noms de domaine : liste de l’Afnic lue dans son archive, puis rapprochée', async (t) => {
  const csv = Buffer.from(['"Nom de domaine";"x";"Date de retrait du WHOIS"', 'le-petit-cerf.fr;FR;', 'petitcerf-restaurant.fr;FR;', 'petitcerfvolant.fr;FR;', 'lepetitcerf.fr;FR;01-01-2020', 'autre.fr;FR;'].join('\n'));
  const head = Buffer.alloc(30);
  head.writeUInt32LE(0x04034b50, 0);
  head.writeUInt16LE(8, 8);
  head.writeUInt16LE(5, 26);
  const zip = Buffer.concat([head, Buffer.from('a.csv'), deflateRawSync(csv), Buffer.from('PK\x01\x02 table des matières')]);
  const at = await fake(t, (u) => (u.pathname === '/page' ? Buffer.from(`<a href="${at}/202611_OPENDATA_A-NomsDeDomaineEnPointFr.zip">`) : u.pathname.endsWith('.zip') ? zip : { status: 404 }));
  const cache = fs.mkdtempSync(path.join(os.tmpdir(), 'knk-'));
  t.after(() => fs.rmSync(cache, { recursive: true }));
  const c = row('x', { name: 'Le Petit Cerf' });
  const { found, late } = await new Domains({ page: `${at}/page`, cache, agent: 'test', log: quiet }).match([c, row('y', { name: 'Zzz' })]);
  assert.deepEqual([late, [...found]], [false, [[c, ['le-petit-cerf.fr', 'petitcerf-restaurant.fr']]]]);
  assert.deepEqual(fs.readdirSync(cache), ['domaines-1.gz']);
});

test('portails locaux : la fiche d’un commerce est retenue avec une preuve, jamais l’adresse du portail', async () => {
  const site = {
    'https://office.fr/robots.txt': { type: 'text/plain', text: 'User-agent: *\nDisallow: /prive\nSitemap: https://office.fr/plan.xml' },
    'https://office.fr/plan.xml': { text: '<loc>https://office.fr/commerce/le-petit-cerf/</loc><loc>https://office.fr/commerce/zanzibar/</loc><loc>https://office.fr/prive/kiosque-bleu/</loc>' },
    'https://office.fr/commerce/le-petit-cerf/': { text: 'Tél. 02 99 00 00 01 <a href="mailto:petitcerf@orange.fr">écrire</a> info@office.fr dev@concepteur-portail.fr <a href="https://petitcerf.fr/">site</a><footer>pied@agence.fr</footer>' },
    'https://office.fr/commerce/zanzibar/': { text: 'Tél. 02 99 99 99 99 autre@orange.fr' },
  };
  const asked = [];
  const p = new Portals({
    osm: { ask: async () => [{ lat: 48.65, lon: -2.02, tags: { website: 'https://office.fr/fr/accueil' } }, { center: { lat: 1, lon: 1 }, tags: { 'contact:website': 'pas une adresse' } }] },
    agent: 'test', gap: 1, open: async (u) => (asked.push(u), { status: site[u] ? 200 : 404, type: 'text/html', text: '', url: u, ...site[u] }),
  });
  const saved = new Map();
  const run = async () => {
    const got = [];
    await p.contacts({
      companies: [row('a', { name: 'Le Petit Cerf', phones: ['+33299000001'] }), row('b', { name: 'Zanzibar', phones: ['+33299000002'] }), row('c', { name: 'Kiosque Bleu' })],
      country: 'FR', lat: 48.65, lon: -2.02, radius: 500, store: { get: (k) => saved.get(k) ?? null, put: (k, v) => saved.set(k, v) }, found: (c, x) => got.push([c.key, x]),
    });
    return got;
  };
  assert.deepEqual(await run(), [['a', { emails: ['petitcerf@orange.fr'], urls: ['https://petitcerf.fr/'] }]]);
  assert.ok(!asked.some((u) => u.includes('prive')));
  const before = asked.length;
  await run();
  assert.equal(asked.length - before, 2, 'le plan du site est gardé en mémoire');
});

test('portails locaux : un annuaire où les commerces se suivent, sans donner à l’un l’e-mail de l’autre', async () => {
  const fiche = (name, address, phone, mail) => `<tr><td>${name}</td><td>${address}</td><td>${phone && `<a href="tel:${phone}">${phone}</a>`}</td><td>${mail && `<a href="mailto:${mail}">${mail}</a>`}</td></tr>`;
  const site = {
    'https://ville.test/': '<a href="/vivre">Vivre ici</a><a href="/actualites/commerces">Actualités des commerces</a>',
    'https://ville.test/vivre': '<a href="/annuaire-des-commercants"><span>Nos commerçants</span></a>',
    'https://ville.test/annuaire-des-commercants': [
      fiche('Au Petit Cerf', '1 place du Port 35400 Ville', '02 99 00 00 01', ''),
      fiche('Garage Zed', '2 rue du Four 35400 Ville', '02 99 00 00 02', 'zed@garage-zed.test'),
      fiche('Kiosque Bleu', '3 rue du Four 35400 Ville', '', 'lecteur@bleu.test'),
      fiche('Fleurs Violine', '4 rue du Four 35400 Ville', '02 99 00 00 04', 'mairie@ville.test'),
      fiche('Salon Ocre', '9 rue Neuve 35400 Ville', '02 99 00 00 99', 'autre@ocre.test'),
      fiche('Optique Rubis', '5 rue du Four 35400 Ville', '02 99 00 00 05', 'rubis@optique.test'),
      fiche('École Grenat', '6 rue du Four 35400 Ville', '02 99 00 00 06', 'ecole@grenat.test'),
      '<a href="?page=2">2</a><a href="/fiche/41">Atelier Garance</a><a href="/fiche/42">Le Palais des Congrès</a>',
    ].join(''),
    'https://ville.test/annuaire-des-commercants?page=2': `Café Indigo Email : cafe@indigo.test Site internet Téléphone : 02 99 00 00 07 ${fiche('Dupuis Marcel', '', '02 99 00 00 08', '')} Plomberie Durand depannage zinguerie toiture <a href="mailto:durand@plomberie.test">écrire</a>`,
    'https://ville.test/fiche/41': 'Atelier Garance Tél. 02 99 00 00 09 atelier@garance.test',
    'https://ville.test/fiche/42': '8 rue du Palais 35400 Ville congres@palais.test', // un nom tiré de la rue n'est pas prouvé par elle
  };
  const got = [];
  const asked = [];
  const p = new Portals({ osm: { ask: async () => [] }, agent: 'test', gap: 1, open: async (u) => (asked.push(u), { status: site[u] ? 200 : 404, type: 'text/html', text: site[u] ?? '', url: u }) });
  const c = (key, name, n, more = {}) => row(key, { name, phones: n ? [`+3329900000${n}`] : [], ...more });
  const list = [c('cerf', 'Au Petit Cerf', 1), c('zed', 'Garage Zed', 2), c('bleu', 'Kiosque Bleu', 0, { address: '3 RUE DU FOUR' }), c('violine', 'Fleurs Violine', 4), c('ocre', 'Salon Ocre', 3), c('rubis', 'Optique Rubis', 5, { optout: true }), c('indigo', 'Café Indigo', 7), c('dupuis', 'Dupuis Marcel', 8), c('garance', 'Atelier Garance', 9), c('apel', 'Amicale Grenat Soleil', 6), c('palais', 'Le Palais', 0, { address: '6 RUE DU PALAIS', postcode: '35400', city: 'Ville' })];
  await p.contacts({ halls: ['https://ville.test'], companies: list.filter((x) => !x.optout), everyone: list, country: 'FR', lat: 48.65, lon: -2.02, radius: 500, store: { get: () => null, put: () => {} }, found: (x, y) => (got.push([x.key, ...y.emails]), x.emails = y.emails) });
  assert.deepEqual(got, [['zed', 'zed@garage-zed.test'], ['bleu', 'lecteur@bleu.test'], ['indigo', 'cafe@indigo.test'], ['garance', 'atelier@garance.test']]);
  assert.ok(!asked.some((u) => u.includes('actualites')));
});

test('recherche en France : la mairie d’un siège social lointain n’est pas lue', async () => {
  let asked;
  const s = new Searches({
    db: openDb(':memory:'), log: quiet, registry: { search: async () => ({ companies: [] }) }, overture: { search: async () => ({ companies: [] }) },
    osm: { search: async () => ({ companies: Array.from({ length: 60 }, (_, i) => row(`k${i}`, { name: `Zed${String.fromCharCode(97 + (i % 26), 97 + (i >> 3))}ka`, lat: 48.62 + i / 1000, postcode: i ? '35400' : '99000' })) }) },
    services: { contacts: async () => [], halls: async ({ postcodes }) => ((asked = [...postcodes]), []) }, portals: { contacts: async () => {} },
    web: { visit: async () => null, gone: async () => false, discover: async () => null },
  });
  s.create({ label: 'x', lat: 48.65, lon: -2.02, country: 'FR', radius: 5000, sections: [] });
  await until(() => s.idle);
  assert.deepEqual(asked, ['35400']);
});

test('administrations et hôtels classés', async (t) => {
  const at = await fake(t, (u) => (u.pathname.endsWith('json')
    ? [{ nom: 'Mairie - Ville', siret: '21000000000015', adresse: '[{"code_postal":"35600"}]', adresse_courriel: 'contact@mairie.test', telephone: '[{"valeur":"02 99 00 00 03"}]' }, { nom: 'X', adresse_courriel: 'illisible' }]
    : Buffer.from('\uFEFFTYPE;NOM COMMERCIAL;CODE POSTAL;SITE INTERNET\nH;HÔTEL DU CERF;35600;https://hotel-cerf.fr/\nH;SANS SITE;35600;-\n')));
  const [m, ...rest] = await new Services({ base: at, agent: 'test' }).contacts({ postcodes: new Set(['35600', 'x']) });
  assert.deepEqual([m.siret, m.postcode, m.names, m.phones, m.email, rest], ['21000000000015', '35600', ['Mairie'], ['+33299000003'], 'contact@mairie.test', []]);
  assert.deepEqual(await new Hotels({ url: `${at}/h.csv`, agent: 'test' }).contacts({ postcodes: new Set(['35600']) }), [{ name: 'HÔTEL DU CERF', postcode: '35600', url: 'https://hotel-cerf.fr/' }]);
});

test('recherche en France : nom de domaine, portail et hôtel classé complètent la liste', async () => {
  const visited = [];
  const s = new Searches({
    db: openDb(':memory:'), log: quiet, registry: { search: async () => ({ companies: [] }) }, overture: { search: async () => ({ companies: [] }) },
    osm: { search: async () => ({ companies: [row('d', { name: 'Domaine Vert' }), row('p', { name: 'Portail Bleu', lat: 48.66 }), row('h', { name: 'Hôtel Rouge', lat: 48.67 })] }) },
    hotels: { contacts: async () => [{ name: 'HOTEL ROUGE', postcode: '35400', url: 'https://rouge.fr/' }] },
    domains: { match: async (list) => ({ found: new Map(list.filter((c) => c.key === 'd').map((c) => [c, ['domainevert.fr']])), late: false }) },
    portals: { contacts: async ({ companies, found }) => found(companies.find((c) => c.key === 'p'), { emails: [], urls: ['https://bleu.fr/'] }) },
    services: { contacts: async () => { throw new Error('panne'); } },
    web: {
      visit: async (u) => (visited.push(u), { emails: [`a@${new URL(u).hostname}`], phones: [], urls: [], form: '' }), gone: async () => false,
      discover: async (c, o) => (o.hosts.length ? { site: `https://${o.hosts[0]}/`, emails: ['a@domainevert.fr'], phones: [], urls: [], form: '' } : null),
    },
  });
  const { id } = s.create({ label: 'x', lat: 48.65, lon: -2.02, country: 'FR', radius: 5000, sections: [] });
  await until(() => s.idle);
  assert.deepEqual(Object.fromEntries(s.companies(id).map((c) => [c.key, c.emails[0]])), { d: 'a@domainevert.fr', p: 'a@bleu.fr', h: 'a@rouge.fr' });
  assert.deepEqual(visited.sort(), ['https://bleu.fr/', 'https://rouge.fr/']);
  assert.equal(s.get(id).status, 'fini');
});
