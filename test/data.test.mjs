import assert from 'node:assert/strict';
import test from 'node:test';
import { filter, showPhone } from '../public/filters.js';
import { nafLabel, nafSection, osmActivity } from '../src/activity.mjs';
import { NONE, add, email, link, modern, phone } from '../src/contact.mjs';
import { toCsv } from '../src/csv.mjs';
import { distance, split } from '../src/geo.mjs';
import { addressKey, bySiret, join, sameName, words } from '../src/merge.mjs';

test('distance entre Paris et Londres', () => {
  assert.ok(Math.abs(distance(48.8566, 2.3522, 51.5074, -0.1278) - 343_500) < 1500);
});

test('les sept disques recouvrent tout le disque, y compris au nord et à l’antiméridien', () => {
  for (const [lat, lon] of [[48.85, 2.35], [69.6, 18.9], [-17.8, 179.99]]) {
    const big = { lat, lon, radius: 5000 };
    const parts = split(big);
    for (let i = 0; i < 4000; i++) {
      const a = Math.random() * 2 * Math.PI;
      const r = Math.sqrt(Math.random()) * 5000;
      const y = lat + ((r * Math.cos(a)) / 6371008.8) * (180 / Math.PI);
      const x = lon + ((r * Math.sin(a)) / 6371008.8 / Math.cos((lat * Math.PI) / 180)) * (180 / Math.PI);
      if (distance(lat, lon, y, x) > 5000) continue;
      assert.ok(parts.some((p) => distance(p.lat, p.lon, y, x) <= p.radius * 1.002), `trou en ${y}, ${x}`);
    }
  }
});

test('sections et libellés NAF', () => {
  assert.equal(nafSection('56.10A'), 'I');
  assert.equal(nafSection('01.11Z'), 'A');
  assert.equal(nafSection('96.02A'), 'S');
  assert.equal(nafSection(''), '');
  assert.equal(nafLabel('56.10A'), 'Restauration traditionnelle');
});

test('activités OpenStreetMap', () => {
  assert.deepEqual(osmActivity({ amenity: 'restaurant' }), { section: 'I', activity: 'Restaurant' });
  assert.equal(osmActivity({ shop: 'truc_inconnu' }).section, 'G');
  assert.equal(osmActivity({ amenity: 'bench' }), null);
  assert.equal(osmActivity({ shop: 'vacant' }), null);
  assert.equal(osmActivity({ office: 'government' }), null);
});

test('rapprochement des noms', () => {
  const same = (a, b) => sameName(words(a), words(b));
  assert.ok(same('Breizh Café', 'BREIZH CAFE'));
  assert.ok(same('Boulangerie Dupont', 'SARL BOULANGERIE DUPONT ET FILS'));
  assert.ok(!same('Le Café', 'CAFE DE LA PLAGE'));
  assert.ok(!same('Dupont', 'DUPONTEL'));
  assert.ok(!same('', ''));
});

const base = (key, name, lat, more) => ({ key, siret: key, siren: key.slice(0, 9), names: [name], name, lat, lon: 2, naf: '', section: '', activity: '', address: '', ...NONE, sources: ['registre'], ...more });
const other = (key, name, lat, more) => ({ ...base(key, name, lat), siret: '', siren: '', sources: ['osm'], phones: [`+3329900000${key.length}`], ...more });

test('rapprochement : nom proche, SIRET ou téléphone, sans doublon ni mariage lointain', () => {
  const list = join(
    [base('1', 'BREIZH CAFE', 48), base('2', 'HOTEL DU PORT', 48.001), base('3', 'AUTRE NOM', 48.002), base('4', 'SARL MARTIN', 48.003, { phones: ['+33299111111'] })],
    [
      other('a', 'Breizh Café', 48.0002, { phones: ['+33299000001'] }), other('b', 'Hôtel du Port', 48.05), other('c', 'Enseigne', 48.002, { siret: '3', phones: ['+33299000003'] }),
      other('d', 'Breizh Café', 48.0002), other('e', 'Chez Paul', 48.0045, { phones: ['+33299111111'], emails: ['paul@chezpaul.fr'] }), other('f', 'Douteux', 48.02, { sure: 0.2 }),
    ],
    (o) => (o.sure ?? 1) > 0.5,
  );
  const by = Object.fromEntries(list.map((c) => [c.key, c]));
  assert.deepEqual(by['1'].phones, ['+33299000001']);
  assert.deepEqual(by['1'].sources, ['registre', 'osm']);
  assert.deepEqual(by['2'].phones, []);
  assert.deepEqual(by['3'].phones, ['+33299000003']);
  assert.deepEqual([by['4'].aka, by['4'].emails, by['4'].unsure], ['Chez Paul', ['paul@chezpaul.fr'], undefined]);
  assert.deepEqual(list.map((c) => c.key), ['1', '2', '3', '4', 'b', 'd']);
});

test('même adresse : accepté pour un commerce seul candidat, signalé à vérifier', () => {
  const at = (address, naf) => ({ address, naf, section: 'I' });
  const place = (address, more) => ({ address, section: 'I', activity: 'Restaurant', ...more });
  assert.equal(addressKey(at('1 PLACE DU GUET', '56.10A')), addressKey(place('1 Pl. du Guet, 35400')));
  assert.notEqual(addressKey(at('1 PLACE DU GUET', '55.10Z')), addressKey(place('1 Pl. du Guet')));
  assert.equal(addressKey(at('PLACE DU GUET', '56.10A')), '');
  assert.equal(addressKey({ address: '1 rue A', naf: '70.22Z', section: 'M' }), '');
  const go = (n) => join([base('1', 'GILLES URBANI', 48, at('15 RUE CARTIER', '56.10A')), ...(n > 1 ? [base('2', 'AUTRE', 48, at('15 RUE CARTIER', '56.10A'))] : [])], [other('a', 'La Pignatta', 48.001, place('15 Rue Cartier'))]);
  assert.deepEqual([go(1).length, go(1)[0].aka, go(1)[0].unsure], [1, 'La Pignatta', true]);
  assert.equal(go(2).length, 3);
});

test('annuaires : contacts rattachés par SIRET, ou par SIREN s’il n’y a qu’un établissement', () => {
  const list = [base('11111111100001', 'A', 48), base('22222222200001', 'B', 48), base('22222222200002', 'B', 48)];
  bySiret(list, [{ siret: '11111111100099', phones: ['02 99 00 00 01'], emails: ['A@a.fr'], urls: ['a.fr'] }, { siret: '22222222200099', phones: ['02 99 00 00 02'] }]);
  assert.deepEqual([list[0].phones, list[0].emails, list[0].website], [['+33299000001'], ['a@a.fr'], 'https://a.fr/']);
  assert.deepEqual([list[1].phones, list[2].phones], [[], []]);
});

test('téléphones', () => {
  for (const p of ['02 99 56 96 41', '0033 2 99 56 96 41', '+33 (0)2 99 56 96 41', '02.99.56.96.41']) assert.equal(phone(p, 'FR'), '+33299569641');
  assert.equal(phone('(514) 555-0123', 'CA'), '+15145550123');
  assert.equal(phone('022 731 00 00', 'CH'), '+41227310000');
  assert.equal(phone('06 1234567', 'IT'), '+39061234567');
  for (const p of ['', '12', '0000000000', '35400', null]) assert.equal(phone(p, 'FR'), '');
  assert.equal(phone('02 99 56 96 41', ''), '');
  assert.equal(showPhone('+33299569641'), '02 99 56 96 41');
});

test('e-mails et liens : les faux et les dangereux sont écartés', () => {
  assert.equal(email('mailto:Info@Cafe-Ole.fr?subject=x'), 'info@cafe-ole.fr');
  for (const e of ['utilisateur@domaine.com', 'logo@2x.png', 'a@b', 'x@example.com', 'abc@sentry.io', '605a7baede844d278b89dc95ae0a9123@sentry-next.wixpress.com']) assert.equal(email(e), '', e);
  assert.equal(link('ole.fr/x?utm_source=g&a=1'), 'https://ole.fr/x?a=1');
  for (const u of ['javascript:alert(1)', 'http://127.0.0.1/', 'http://localhost/', 'ftp://a.fr', 'https://moi:mdp@a.fr/', 'data:text/html,x']) assert.equal(link(u), '', u);
});

test('une page Facebook n’est pas un site web', () => {
  const c = { ...NONE };
  add(c, { urls: ['https://www.facebook.com/ole', 'https://ole.fr', 'https://autre.fr', 'https://fr-fr.facebook.com/ole2'] });
  assert.equal(c.website, 'https://ole.fr/');
  assert.deepEqual(c.links, [{ name: 'Facebook', url: 'https://www.facebook.com/ole' }]);
  assert.deepEqual(NONE.links, []);
});

test('les listes de la version 1.0 restent lisibles', () => {
  const c = modern({ name: 'A', siret: '1', phone: '02 99 56 96 41', email: '', website: 'https://a.fr/', source: 'registre+osm' });
  assert.deepEqual([c.phones, c.emails, c.website, c.sources], [['+33299569641'], [], 'https://a.fr/', ['registre', 'osm']]);
});

test('filtres', () => {
  const list = [
    { name: 'Café Été', section: 'I', phones: ['1'], headcount: '3 à 5', website: 'https://x.fr' },
    { name: 'Garage', section: 'G', emails: ['a@b.fr'], headcount: 'Aucun salarié' },
    { name: 'Page', section: 'S', links: [{ name: 'Facebook' }] },
    { name: 'Muet', section: 'S' },
    { name: 'Discret', section: 'G', optout: true },
  ].map((c) => ({ ...NONE, ...c }));
  const names = (f) => filter(list, f).map((c) => c.name);
  assert.deepEqual(names({}), ['Café Été', 'Garage', 'Page', 'Muet']);
  assert.equal(names({ optout: '1' }).length, 5);
  assert.deepEqual(names({ q: 'cafe ete' }), ['Café Été']);
  assert.deepEqual(names({ contact: 'any' }), ['Café Été', 'Garage', 'Page']);
  assert.deepEqual(names({ contact: 'phone' }), ['Café Été']);
  assert.deepEqual(names({ contact: 'email' }), ['Garage']);
  assert.deepEqual(names({ contact: 'any', nosite: '1' }), ['Garage', 'Page']);
  assert.deepEqual(names({ staff: '1' }), ['Café Été']);
  assert.deepEqual(names({ section: 'G' }), ['Garage']);
});

test('CSV : accents, séparateurs et formules neutralisées', () => {
  const csv = toCsv([{ ...NONE, name: '=HYPERLINK("x")', legal: 'A; B', phones: ['+33299000000', '+41227310000'], address: '-1+cmd', lat: 48.6, lon: -2.02, sources: ['osm'], aka: 'Z', unsure: true }]);
  assert.ok(csv.startsWith('\uFEFFNom;'));
  assert.ok(csv.includes('"\'=HYPERLINK(""x"")"'));
  assert.ok(csv.includes('"A; B"'));
  assert.ok(csv.includes(';02 99 00 00 00, +41 22 731 00 00;'));
  assert.ok(csv.includes(";'-1+cmd;"));
  assert.ok(csv.includes(';-2.02;'));
  assert.ok(csv.includes(';Z (à vérifier);'));
});
