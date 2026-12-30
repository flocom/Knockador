// Relecture des listes officielles et des noms : à qui va l'adresse d'une ligne, ce qu'une panne ou un refus en laisse. Aucun accès au réseau.
import assert from 'node:assert/strict';
import dns from 'node:dns';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { NONE } from '../src/contact.mjs';
import { openDb } from '../src/db.mjs';
import { distance } from '../src/geo.mjs';
import { dedupe, join, pairs } from '../src/merge.mjs';
import { cores, undot } from '../src/names.mjs';
import { Searches } from '../src/search.mjs';
import { Areas } from '../src/sources/areas.mjs';
import { matcher } from '../src/sources/directories.mjs';
import { LISTS, OFFICIAL, sit, table } from '../src/sources/official.mjs';
import { discover, guesses } from '../src/web.mjs';
import { quiet, until } from './help.mjs';

dns.promises.Resolver.prototype.resolveMx = async () => [{ exchange: 'mx.test' }];

const M = 1 / 111_195; // un mètre, en degrés de latitude
const at = (m) => 46.2 + m * M;
const box = (n) => `${n}-invente@gmail.com`;
const card = (name, more) => ({ key: name, sources: ['osm'], siret: '', siren: '', name, legal: '', names: [name], naf: '', section: 'I', activity: 'Restaurant', address: '', postcode: '', city: '', lat: 46.2, lon: 6.1, headcount: '', created: '', ...NONE, ...more });
const firm = (name, more) => card(name, { key: '12345678900012', sources: ['registre'], siret: '12345678900012', siren: '123456789', naf: '56.10A', address: '12 rue du Port', ...more });
const line = (name, mail, more) => ({ name, address: '', postcode: '', city: '', lat: 46.2, lon: 6.1, tel: [], mail: box(mail), website: '', kind: ['I', 'Restaurant'], ...more });
const region = (name, mail, more) => ({ name, address: '', lat: 46.2, lon: 6.1, links: [], section: 'I', activity: 'Restaurant', phones: [], emails: [box(mail)], website: '', ...more });

/** Une recherche dont chaque base est une liste, ou une fonction qui peut tomber en panne. Le registre filtre comme le vrai. */
function start({ registry = [], osm = [], lines, regions, country = 'CH', radius = 500, sections = [], ...more }) {
  const read = (l) => (typeof l === 'function' ? l() : l);
  const base = (l) => ({ search: async (a) => ({ companies: structuredClone(read(l)).map((c) => ({ ...c, distance: Math.round(distance(a.lat, a.lon, c.lat, c.lon)) })).filter((c) => c.distance <= a.radius + (a.margin ?? 0) && (!a.sections.length || a.sections.includes(c.section))) }) });
  const s = new Searches({
    db: openDb(':memory:'), log: quiet, registry: base(registry), osm: base(osm), overture: base([]), web: { gone: async () => false, visit: async () => null, discover: async () => null },
    areas: lines && new Areas({ areas: [{ name: 'a', country, box: [6, 46, 6.3, 46.4], live: async () => read(lines) }], cache: os.tmpdir(), agent: 'test', log: quiet }),
    regions: regions && { search: async () => structuredClone(regions) }, ...more,
  });
  const { id } = s.create({ label: 'x', lat: 46.2, lon: 6.1, country, radius, sections });
  const list = async () => (await until(() => s.idle), s.companies(id));
  /** { nom: e-mail, '' sans adresse, 'refus' } */
  const seen = async () => Object.fromEntries((await list()).map((c) => [c.name, c.optout ? 'refus' : c.emails.join().replace('-invente@gmail.com', '')]));
  return { s, id, list, seen, again: () => (s.again(id), seen()) };
}
const down = () => {
  throw new Error('HTTP 503');
};

test('une adresse ou un téléphone en commun ne donne pas l’e-mail d’une ligne au voisin', async () => {
  const same = { address: '120 rue Principale' };
  assert.deepEqual(await start({ osm: [card('Café Zanvel', { activity: 'Café', ...same })], lines: [line('Restaurant Norvik', 'norvik', same)] }).seen(), { 'Café Zanvel': '', 'Restaurant Norvik': 'norvik' });
  const phone = { osm: [card('Coiffure Zanvel', { section: 'S', lat: at(445), phones: ['+41225550199'] })], lines: [line('Fiduciaire Norvik', 'norvik', { lat: at(610), tel: ['022 555 01 99'], kind: ['M', 'Comptable'] })] };
  assert.deepEqual(await start(phone).seen(), { 'Coiffure Zanvel': '' }, 'ni une ligne hors du cercle');
  const twice = await start({ ...phone, lines: [{ ...phone.lines[0], lat: at(230) }] }).list();
  assert.deepEqual(twice.map((c) => [c.name, c.via?.name]), [['Fiduciaire Norvik', undefined], ['Coiffure Zanvel', 'Fiduciaire Norvik']], 'prêtée, et dite telle');
});

test('une ligne complète toujours la fiche du même nom, et une ligne inconnue s’ajoute', async () => {
  assert.deepEqual(await start({ osm: [card('Müller Bäckerei GmbH', { section: 'C', lat: at(60) })], lines: [line('Bäckerei Müller', 'muller', { kind: ['C', 'Boulangerie'] }), line('Zorvel', 'zorvel', { lat: at(-200) })] }).seen(), { 'Müller Bäckerei GmbH': 'muller', Zorvel: 'zorvel' });
  assert.deepEqual(await start({ osm: [card('Zorvel', { address: '4 rue du Lac' })], lines: [line('Zorvel', 'zorvel', { address: '88 rue Basse', lat: at(90) })] }).seen(), { Zorvel: 'zorvel' }, 'même métier : une adresse mal notée');
  assert.deepEqual(await start({ osm: [card('Zorvel', { lat: at(530) })], lines: [line('Zorvel', 'zorvel', { lat: at(480) })] }).seen(), { Zorvel: 'zorvel' });
});

test('homonymes : ni l’autre métier d’une autre rue, ni l’autre magasin de la même enseigne', async () => {
  const hotel = line('Zorvel', 'zorvel', { address: '88 rue Basse', lat: at(90), kind: ['I', 'Hôtel'] });
  const shop = (more) => card('Zorvel', { section: 'G', activity: 'Vêtements', address: '4 rue du Lac', ...more });
  const list = await start({ osm: [shop()], lines: [hotel] }).list();
  assert.deepEqual(list.map((c) => [c.section, c.emails.length]), [['G', 0], ['I', 1]]);
  assert.equal(pairs([shop({ phones: ['+41225550199'] })], [{ ...region('Zorvel', 'zorvel', hotel), section: 'I', phones: ['+41225550199'] }], true).length, 1, 'le même téléphone : le même commerce');
  const two = await start({ osm: [shop({ key: 'a' }), shop({ key: 'b', address: '9 rue du Lac', lat: at(120) })], lines: [line('Zorvel', 'zorvel', { address: 'Rue du Lac 9', lat: at(50), kind: ['G', 'Commerce'] })] }).list();
  assert.deepEqual(two.map((c) => [c.key, c.emails.length]), [['a', 0], ['b', 1]]);
});

test('une ligne au nom trop commun pour la fiche voisine garde sa propre fiche', async () => {
  const shop = { section: 'G', activity: 'Pharmacie' };
  assert.deepEqual(await start({ osm: [card('Pharmacie', { ...shop, address: '4 rue du Lac' })], lines: [line('Pharmacie Zorvel', 'zorvel', { address: '88 rue Basse', lat: at(100), kind: ['G', 'Pharmacie'] })] }).seen(), { Pharmacie: '', 'Pharmacie Zorvel': 'zorvel' });
});

test('une entreprise qui refuse la prospection ne revient pas par une liste', async () => {
  const camp = { naf: '55.30Z', optout: true };
  const edge = { country: 'FR', registry: [firm('CAMPING NORVIK', { ...camp, lat: at(511) })] };
  assert.deepEqual(await start({ ...edge, lines: [line('Camping Norvik', 'norvik', { address: '12 rue du Port', lat: at(496) })] }).seen(), {}, 'le registre la place juste au-delà du cercle');
  assert.deepEqual(await start({ ...edge, osm: [card('Camping Norvik', { address: '12 rue du Port', lat: at(496) })] }).seen(), { 'Camping Norvik': 'refus' });
  for (const [address, more] of [['12 rue du Port', {}], ['12 rue du Port 35400 Ville', {}], ['8 quai Sud', { phones: ['+33299000001'] }]]) {
    assert.deepEqual(await start({ country: 'FR', registry: [firm('SARL BOULVIN', { optout: true, phones: ['+33299000001'] })], regions: [region('Le Norvik', 'norvik', { address, ...more })] }).seen(), { 'SARL BOULVIN': 'refus' }, address);
  }
  assert.deepEqual(await start({ country: 'FR', registry: [firm('BOULVIN', { naf: '62.01Z', section: 'J', optout: true })], lines: [line('Le Norvik', 'norvik', { address: '12 rue du Port' })] }).seen(), { BOULVIN: 'refus', 'Le Norvik': 'norvik' }, 'un bureau du même immeuble n’est pas le restaurant');
});

test('registre en panne : les refus connus tiennent, une ligne jamais vue attend', async () => {
  let ok = true;
  const lines = [line('Camping Norvik', 'norvik', { address: '12 rue du Port' }), line('Zorvel', 'zorvel', { lat: at(200) })];
  const osm = [card('Zed', { lat: at(300) }), card('Auberge Brimbel', { address: '3 quai Sud', lat: at(-300) })];
  const all = [firm('CAMPING NORVIK', { optout: true }), firm('AUBERGE BRIMBEL', { key: '98765432100012', siret: '98765432100012', siren: '987654321', address: '3 QUAI SUD', lat: at(-300), optout: true })];
  const s = start({ country: 'FR', registry: () => (ok ? all : down()), osm, lines });
  assert.deepEqual(await s.seen(), { 'CAMPING NORVIK': 'refus', 'AUBERGE BRIMBEL': 'refus', Zed: '', Zorvel: 'zorvel' });
  ok = false;
  assert.deepEqual(await s.again(), { 'Auberge Brimbel': 'refus', Zed: '', Zorvel: 'zorvel' });
  assert.deepEqual(await start({ country: 'FR', registry: down, osm: osm.slice(0, 1), lines }).seen(), { Zed: '' });
});

test('liste en panne : ce qu’elle avait ajouté reste, même complété depuis, sauf refus', async () => {
  let [ok, opposed] = [true, false];
  const lines = () => (ok ? [line('Camping Norvik', 'norvik', { address: '12 rue du Port' })] : down());
  const more = { foursquare: { search: async () => [region('Camping Norvik', 'x', { emails: [], phones: ['+33299000001'] })] } };
  const s = start({ country: 'FR', registry: () => (opposed ? [firm('CAMPING NORVIK', { optout: true })] : []), osm: [card('Zed')], lines, ...more });
  const c = (await s.list()).find((x) => x.name === 'Camping Norvik');
  assert.deepEqual([c.emails, c.sources], [[box('norvik')], ['region', 'foursquare']]);
  s.s.complete(s.id, c.key, { phones: ['02 99 00 00 02'] });
  ok = false;
  assert.deepEqual(await s.again(), { Zed: '', 'Camping Norvik': 'norvik' });
  assert.ok((await s.list()).find((x) => x.key === c.key).mine.length, 'le numéro ajouté à la main se retire encore');
  opposed = true;
  assert.deepEqual(await s.again(), { Zed: '', 'CAMPING NORVIK': 'refus' });
  [ok, opposed] = [true, false];
  assert.deepEqual(await s.again(), { Zed: '', 'Camping Norvik': 'norvik' }, 'sans doublon au retour');
});

test('liste en plusieurs fichiers : une page de maintenance ne remplace pas la bonne copie', async (t) => {
  const cache = fs.mkdtempSync(path.join(os.tmpdir(), 'kn-'));
  t.after(() => fs.rmSync(cache, { recursive: true, force: true }));
  const html = { text: async (u) => (/ricettive|restauration/.test(u) ? '<html><body>Manutenzione in corso</body></html>' : 'denominazione,NomEtablissement\n') };
  const get = (name) => OFFICIAL.find((a) => a.name === name);
  const file = path.join(cache, 'zone-2-pouilles.gz');
  fs.writeFileSync(file, gzipSync(JSON.stringify([region('Albergo Zorvel', 'zorvel')])));
  const old = new Date(Date.now() - 31 * 86_400_000);
  fs.utimesSync(file, old, old);
  const errors = [];
  const areas = new Areas({ areas: [{ ...get('pouilles'), box: [6, 46, 6.3, 46.4], load: () => get('pouilles').load(html) }], cache, agent: 'test', log: { error: (e) => errors.push(e) } });
  assert.equal((await areas.search({ lat: 46.2, lon: 6.1, radius: 500, country: 'IT' })).length, 1);
  await until(() => errors.length);
  assert.match(errors[0], /illisible/);
  assert.ok(Date.now() - fs.statSync(file).mtimeMs > 30 * 86_400_000, 'la copie reste, à renouveler');
  await assert.rejects(get('quebec-tourisme').load(html), /illisible/);
  assert.throws(() => table('', ',', 'NomEtablissement'));
  assert.deepEqual(sit('\uFEFFIdentifiantUnique;NomEtablissement;Courriel\n1;Auberge Zorvel, table;a-invente@zorvel.test\n').map((r) => [r.NomEtablissement, r.Courriel]), [['Auberge Zorvel, table', 'a-invente@zorvel.test']]);
  assert.deepEqual(table('\uFEFFNomEtablissement,b\nZ,1\n', ',', 'NomEtablissement'), [{ NomEtablissement: 'Z', b: '1' }]);
});

test('annuaire sans lieu : le même nom et le même code postal ne suffisent pas, il faut le métier', () => {
  const mail = (name, r, c) => {
    const s = LISTS.find((l) => l.name === name);
    return matcher([{ ...s.row(r), siret: '', phones: [], fit: s.fit, ...(s.country && { abroad: true }) }])({ siret: '', legal: '', naf: '', activity: '', address: '', phones: [], ...c }).length;
  };
  const grave = (c) => mail('funeraire', { 'Code postal *': '35200', 'Raison sociale': c.legal ?? c.name, 'Adresse *': '', "Courriel de l'établissement": 'x@zorvel.test' }, { postcode: '35200', section: 'S', ...c });
  assert.equal(grave({ name: 'Boulangerie Zorvel', legal: 'ZORVEL', naf: '10.71C', section: 'C' }), 0);
  assert.deepEqual([grave({ name: 'ZORVEL', naf: '96.03Z' }), grave({ name: 'POMPES FUNEBRES ZORVEL', naf: '86.90A', section: 'Q' }), grave({ name: 'Zorvel', activity: 'Pompes funèbres' })], [1, 1, 1]);
  const drive = (c) => mail('auto-ecoles-idf', { 'Code Postal': '75011', 'Nom partenaire': c.name, Email: 'x@zorvel.test' }, { postcode: '75011', section: 'P', ...c });
  assert.deepEqual([drive({ name: 'École Zorvel', activity: 'École de danse' }), drive({ name: 'ECOLE ZORVEL', naf: '85.20Z' }), drive({ name: 'Zorvel', activity: 'Auto-école' }), drive({ name: 'AUTO ECOLE ZORVEL', naf: '85.59B' })], [0, 0, 1, 1]);
  const spain = (list, activity, section = 'I') => mail(`castille-${list}`, { 'C.Postal': '37001', Nombre: 'Zorvela', 'Dirección': '', Email: 'x@zorvela.test' }, { name: 'Zorvela', postcode: '37001', activity, section });
  for (const a of ['Hôtel', 'Motel', 'Location de vacances']) assert.deepEqual([spain('bares', a), spain('alojamientos-hoteleros', a)], [0, 1], a);
  assert.deepEqual([spain('bares', 'Bar'), spain('alojamientos-hoteleros', 'Bar'), spain('salones-banquetes', 'Salle d’événements', 'N'), spain('salones-banquetes', 'Nettoyage', 'N')], [1, 0, 1, 0]);
});

test('« AB », « MB », « S.C. » : une forme de société dans son pays, des initiales ailleurs', () => {
  const same = (a, b) => pairs([card(a, { address: '4 rue du Lac' })], [region(b, 'x', { address: '88 rue Basse', lat: at(50) })], true).length;
  for (const [a, b] of [['Delta AB', 'Delta MB'], ['Fiduciaire AB', 'Fiduciaire MB'], ['Tirvolerie AS', 'Tirvolerie MB'], ['Delta AB', 'Delta']]) assert.equal(same(a, b), 0, a);
  assert.equal(same('Zorvel Bau KG', 'Zorvel Bau'), 1);
  const first = (name, country) => [...cores({ name, city: 'Zorp' }, country).keys()][0];
  for (const c of ['CH', 'CA', 'IT', 'FR', '']) for (const n of ['Tirvolerie MB', 'Tirvolerie S.C.', 'Tirvolerie A.S.']) assert.notEqual(first(n, c), 'tirvolerie', `${n} ${c}`);
  for (const [n, c] of [['Rovalin AB', 'SE'], ['Rovalin AS', 'NO'], ['Rovalin A/S', 'DK'], ['Rovalin OÜ', 'EE'], ['Rovalin a.s.', 'CZ'], ['Rovalin S.L.', 'ES'], ['Rovalin B.V.', 'NL'], ['Rovalin d.d.', 'HR'], ['Rovalin S.p.A.', 'IT'], ['Rovalin S.A.', 'CH']]) assert.equal(first(n, c), 'rovalin', n);
  assert.equal(undot('A.S. Rovalin', 'NO'), 'A.S. Rovalin');
  for (const [n, c, hosts] of [['Rovalin AB', 'SE', ['rovalin.se', 'rovalinab.se', 'rovalin-ab.se']], ['Rovalin S.r.l.', 'IT', ['rovalin.it', 'rovalinsrl.it']], ['Tirvolerie MB', 'CH', ['tirvoleriemb.ch', 'tirvolerie-mb.ch']], ['L’A.S. du Volant', 'FR', ['asduvolant.fr']]]) for (const h of hosts) assert.ok(guesses({ name: n, city: 'Zorp' }, c).includes(h), h);
});

test('site cherché : celui de « Tirvolerie MB », pas celui d’un confrère de la ville', async (t) => {
  const pages = { 'tirvoleriemb.ch': 'Tirvolerie MB 027 555 01 11 info@tirvoleriemb.ch', 'tirvolerie-zorvaz.ch': 'Tirvolerie Dupraz, 1950 Zorvaz info@tirvolerie-zorvaz.ch', 'rovalinab.se': 'Rovalin 08-555 01 11 info@rovalinab.se' };
  const s = http.createServer((q, r) => {
    const page = q.url === '/' && pages[q.headers.host.split(':')[0]];
    r.writeHead(page ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' }).end(page || '');
  });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  t.after(() => (s.closeAllConnections(), s.close()));
  const find = async (name, country, there, more) => (await discover(card(name, { activity: 'Garage', address: 'Rue du Lac 4', postcode: '1950', city: 'Zorvaz', ...more }), {
    country, agent: 'test', any: true, gap: 1, resolve: (h, o, cb) => (o.all ? cb(null, [{ address: '127.0.0.1', family: 4 }]) : cb(null, '127.0.0.1', 4)), known: async (h) => h === there, origin: (h) => [`http://${h}:${s.address().port}/`],
  }))?.emails.join() ?? null;
  assert.equal(await find('Tirvolerie MB', 'CH', 'tirvoleriemb.ch', { phones: ['+41275550111'] }), 'info@tirvoleriemb.ch');
  for (const n of ['Tirvolerie MB', 'Tirvolerie B.V.']) assert.equal(await find(n, 'CH', 'tirvolerie-zorvaz.ch'), null, n);
  assert.equal(await find('Rovalin AB', 'SE', 'rovalinab.se', { phones: ['+4685550111'] }), 'info@rovalinab.se');
});

test('immeuble de bureaux : « (Suisse) » n’est pas un second nom, et un standard partagé ne prouve rien', () => {
  const at = { lat: 46.2, lon: 6.14, address: 'Rue du Commerce 4', postcode: '1204', city: 'Genève', section: 'K' };
  const a = card('Zorvel Marketing (Suisse)', { ...at, phones: ['+41225550001'], emails: ['a-invente@bluewin.ch'] });
  const b = card('Tirvolet (suisse) SA', { ...at, phones: ['+41225550002'] });
  assert.equal(dedupe([a, b]).length, 2);
  const row = (name, email, phone = '+41225550003') => ({ ...at, name, names: [name], phones: [phone], emails: [email], website: '', links: [] });
  const f = card('Fiduciaire Zorvel', { ...at, phones: ['+41225550003'] });
  const rows = [row('Brimbelle Tours', 'x-invente@bluewin.ch'), row('Fiduciaire Zorvel SA', 'y-invente@bluewin.ch')];
  assert.deepEqual(pairs([f], rows, true).map(([, r]) => r.emails[0]), ['y-invente@bluewin.ch']);
  assert.deepEqual(pairs([{ ...f, name: 'Kiro', names: ['Kiro'] }], rows, true), []); // deux noms au même numéro
  assert.equal(pairs([{ ...f, name: 'Kiro', names: ['Kiro'] }], rows.slice(0, 1), true).length, 1); // une seule société : ancienne enseigne
  assert.deepEqual(pairs([{ ...f, name: 'Kro', names: ['Kro'] }], [...rows, row('Boutique KRO Centre', 'k-invente@bluewin.ch')], true).map(([, r]) => r.emails[0]), ['k-invente@bluewin.ch']);
});

test('homonymes : le poissonnier et l’agence de voyages restent deux', () => {
  const fish = card('Zorvelin', { section: 'G', address: '16 quai du Test', phones: ['+33299000001'] });
  const trips = card('Zorvelin Voyages', { section: 'N', address: '14 rue du Parc', phones: ['+33299000002'], emails: ['voyages-invente@orange.fr'] });
  assert.equal(join([structuredClone(fish)], [trips]).length, 2);
  assert.equal(join([structuredClone(fish)], [{ ...trips, address: '16 quai du Test' }]).length, 1); // même adresse : le même
  assert.equal(join([structuredClone(fish)], [{ ...trips, phones: ['+33299000001'] }]).length, 1);
  assert.equal(join([structuredClone({ ...fish, phones: [] })], [trips]).length, 2); // le registre ne donne pas de téléphone
  assert.equal(join([structuredClone({ ...fish, name: 'Zorvelin Voyages', names: ['Zorvelin Voyages'], phones: [] })], [trips]).length, 1); // le nom entier suffit
  const agency = card('Zorvelin', { key: 'b', section: 'N' });
  assert.deepEqual(join([structuredClone({ ...fish, address: '' }), agency], [{ ...trips, address: '' }]).map((c) => c.emails.length), [0, 1]); // deux candidats : le même métier d'abord
});
