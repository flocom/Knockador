import assert from 'node:assert/strict';
import test from 'node:test';
import { filter } from '../public/filters.js';
import { nafLabel, nafSection, osmActivity } from '../src/activity.mjs';
import { toCsv } from '../src/csv.mjs';
import { distance, split } from '../src/geo.mjs';
import { merge, sameName, words } from '../src/merge.mjs';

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

test('fusion : coordonnées ajoutées, aucun doublon, aucun mariage lointain', () => {
  const reg = (siret, name, lat) => ({ key: siret, siret, names: [name], lat, lon: 2, phone: '', website: '', email: '', source: 'registre' });
  const osm = (key, name, lat, siret = '') => ({ key, siret, names: [name], lat, lon: 2, phone: `tel-${key}`, website: '', email: '', source: 'osm' });
  const list = merge(
    [reg('1', 'BREIZH CAFE', 48), reg('2', 'HOTEL DU PORT', 48.001), reg('3', 'AUTRE NOM', 48.002)],
    [osm('a', 'Breizh Café', 48.0002), osm('b', 'Hôtel du Port', 48.05), osm('c', 'Enseigne', 48.002, '3'), osm('d', 'Breizh Café', 48.0002)],
  );
  const by = Object.fromEntries(list.map((c) => [c.key, c]));
  assert.equal(by['1'].phone, 'tel-a');
  assert.equal(by['2'].phone, '');
  assert.equal(by['3'].phone, 'tel-c');
  assert.deepEqual(list.map((c) => c.key), ['1', '2', '3', 'b', 'd']);
});

test('filtres', () => {
  const list = [
    { name: 'Café Été', section: 'I', phone: '1', headcount: '3 à 5' },
    { name: 'Garage', section: 'G', headcount: 'Aucun salarié' },
    { name: 'Discret', section: 'G', optout: true },
  ];
  const names = (f) => filter(list, f).map((c) => c.name);
  assert.deepEqual(names({}), ['Café Été', 'Garage']);
  assert.deepEqual(names({ optout: '1' }).length, 3);
  assert.deepEqual(names({ q: 'cafe ete' }), ['Café Été']);
  assert.deepEqual(names({ contact: '1' }), ['Café Été']);
  assert.deepEqual(names({ staff: '1' }), ['Café Été']);
  assert.deepEqual(names({ section: 'G' }), ['Garage']);
});

test('CSV : accents, séparateurs et formules neutralisées', () => {
  const csv = toCsv([{ name: '=HYPERLINK("x")', legal: 'A; B', phone: '+33 2 99 00 00 00', address: '-1+cmd', lat: 48.6, lon: -2.02, source: 'osm' }]);
  assert.ok(csv.startsWith('\uFEFFNom;'));
  assert.ok(csv.includes('"\'=HYPERLINK(""x"")"'));
  assert.ok(csv.includes('"A; B"'));
  assert.ok(csv.includes(';+33 2 99 00 00 00;'));
  assert.ok(csv.includes(";'-1+cmd;"));
  assert.ok(csv.includes(';-2.02;'));
});
