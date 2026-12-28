import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from '../public/importer.js';
import { NONE } from '../src/contact.mjs';
import { clean, merge } from '../src/importer.mjs';

const GMAPS = `input_id,link,title,category,address,website,phone,latitude,longitude,status,complete_address,emails,social_links
1,https://www.google.com/maps/place/x,"Café ""Olé""",Café,"4 Rue de Dinan, 35400 Saint-Malo, France",https://cafe-ole.fr/,+33 2 99 00 00 01,48.6495,-2.026,Open,"{""street"":""4 Rue de Dinan"",""city"":""Saint-Malo"",""postal_code"":""35400""}","a@cafe-ole.fr, b@cafe-ole.fr",https://www.instagram.com/cafeole
2,https://www.google.com/maps/place/y,Fermé,Bar,x,https://ferme.fr/,,48.6,-2,Permanently closed,,,
`;
const FACEBOOK = JSON.stringify([{ page_name: 'Chez Zoé', page_url: 'https://www.facebook.com/ChezZoe/', page_email: 'zoe@orange.fr', page_phone: '02 99 00 00 02', page_website: null, page_address: '1 Quai X, 35400 Saint-Malo', page_social_accounts: { Instagram: 'https://www.instagram.com/chezzoe' } }]);

test('lecture : Google Maps, Facebook, export de Knockador, CSV d’Excel, JSON par lignes', () => {
  const [g, ...rest] = readFile(GMAPS);
  assert.equal(rest.length, 0, 'fermé définitivement');
  assert.deepEqual([g.name, g.phones, g.emails, g.website, g.address, g.postcode, g.city, g.lat, g.links], ['Café "Olé"', ['+33 2 99 00 00 01'], ['a@cafe-ole.fr', 'b@cafe-ole.fr'], 'https://cafe-ole.fr/', '4 Rue de Dinan', '35400', 'Saint-Malo', '48.6495', ['https://www.instagram.com/cafeole']]);
  const [f] = readFile(FACEBOOK);
  assert.deepEqual([f.name, f.emails, f.website, f.links], ['Chez Zoé', ['zoe@orange.fr'], '', ['https://www.instagram.com/chezzoe', 'https://www.facebook.com/ChezZoe/']]);
  assert.deepEqual(readFile('\uFEFFNom;E-mail;Code postal\r\nAlpha;a@alpha.fr;35400\r\nSans contact;;\r\n').map((r) => [r.name, r.emails, r.postcode]), [['Alpha', ['a@alpha.fr'], '35400']]);
  assert.deepEqual(readFile('{"title":"A","web_site":"https://a.fr","longtitude":1,"latitude":2}\n{"title":"B","phone":"1"}\n{"coup').map((r) => [r.name, r.website, r.lon]), [['A', 'https://a.fr', '1'], ['B', '', '']]);
  for (const bad of ['', '[]', 'bonjour', '{"a":1}', '\u0000\u0001', '"']) assert.deepEqual(readFile(bad), [], JSON.stringify(bad));
});

const here = { lat: 48.6495, lon: -2.026, radius: 300, country: 'FR' };
const co = (key, more) => ({ key, name: key, legal: '', aka: '', siret: '', address: '', postcode: '35400', city: '', section: '', activity: 'x', naf: '', lat: 48.6495, lon: -2.026, distance: 0, sources: ['osm'], ...NONE, ...more });

test('rapprochement : lieu, page Facebook, téléphone, nom et code postal ; ajout dans la zone seulement', () => {
  const base = () => [co('Cafe Ole'), co('X', { links: [{ name: 'Facebook', url: 'https://facebook.com/chezzoe' }] }), co('Y', { phones: ['+33299000009'] }), co('Garage Martin'), co('Dupont'), co('Dupont ', { key: 'd2' })];
  const rows = clean([
    ...readFile(GMAPS), ...readFile(FACEBOOK),
    { name: 'Autre nom', phones: ['0299000009'], emails: ['y@y.fr'] }, { name: 'Garage Martin', postcode: '35400', emails: ['g@m.fr'] }, { name: 'Dupont', postcode: '35400', emails: ['d@d.fr'] },
    { name: 'Nouveau', lat: '48.6496', lon: '-2.0261', website: 'nouveau.fr' }, { name: 'Loin', lat: '45', lon: '4', website: 'loin.fr' }, { name: 'Inconnu', emails: ['i@i.fr'] },
  ]);
  const r = merge(base(), rows, here);
  const by = Object.fromEntries(r.list.map((c) => [c.key, c]));
  assert.deepEqual([r.completed, r.added, r.ignored], [4, 1, 3]);
  assert.deepEqual([by['Cafe Ole'].emails, by['Cafe Ole'].website, by['Cafe Ole'].phones], [['a@cafe-ole.fr', 'b@cafe-ole.fr'], 'https://cafe-ole.fr/', ['+33299000001']]);
  assert.deepEqual(by.X.emails, ['zoe@orange.fr']);
  assert.deepEqual([by.Y.emails, by['Garage Martin'].emails, by.Dupont.emails], [['y@y.fr'], ['g@m.fr'], []]);
  const added = r.list.find((c) => c.name === 'Nouveau');
  assert.deepEqual([added.website, added.sources, added.distance < 30], ['https://nouveau.fr/', ['import'], true]);
  const again = merge(r.list, rows, here);
  assert.deepEqual([again.added, again.list.length], [0, r.list.length], 'le même fichier deux fois n’ajoute rien');
});

test('lignes reçues : seules des chaînes courtes passent', () => {
  assert.deepEqual(clean([null, 5, {}, { name: { a: 1 } }]), []);
  const [r] = clean([{ name: 'n'.repeat(999), phones: 'x', emails: [1, 'a@b.fr'], lat: 48 }]);
  assert.deepEqual([r.name.length, r.phones, r.emails, r.lat], [200, [], ['a@b.fr'], '']);
  assert.equal(clean([{ name: 'A', website: 'javascript:alert(1)', links: ['https://169.254.1.1/'] }]).length, 1);
  assert.equal(merge([], clean([{ name: 'A', website: 'javascript:alert(1)', phones: ['0299000001'], lat: '48.6495', lon: '-2.026' }]), here).list[0].website, '');
});
