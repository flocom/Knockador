// Données touristiques régionales, édition précédente d'Overture, liens e-mail mal écrits.
import assert from 'node:assert/strict';
import test from 'node:test';
import { NONE } from '../src/contact.mjs';
import { openDb } from '../src/db.mjs';
import { Searches } from '../src/search.mjs';
import { Regions, entry } from '../src/sources/regions.mjs';
import { extract } from '../src/web.mjs';
import { fake, quiet, until } from './help.mjs';

const at = { lat: 47.26, lon: -0.08 };
const feed = (host, more = {}) => ({ host, box: [-1, 47, 1, 48], geo: 'point', sets: [['restos', 'I', 'Restaurant']], name: 'nom', address: 'rue', mail: 'mel', tel: 'tel', web: 'web', ...more });

test('régions : zone, champs simples ou en liste, adresses d’office écartées, portail en panne ignoré', async (t) => {
  const asked = [];
  const base = await fake(t, (u) => {
    asked.push(u);
    if (u.pathname.includes('panne')) return { status: 404 };
    return [
      { nom: 'Le Puits', rue: '3, rue du Puits', mel: 'Puits-invente@orange.fr', tel: '02 41 00 00 01 / 06 00 00 00 01', web: ['http://puits.test'], point: at },
      { nom: 'La Cour', rue: null, mel: ['accueil@ville-tourisme.test', 'cour-invente@orange.fr'], tel: ['02 41 00 00 02'], web: null, point: at },
      ...[1, 2, 3, 4].map((n) => ({ nom: `Gîte ${n}`, mel: 'centrale@reservation.test', point: at })),
      { nom: 'Sans lieu', mel: 'x-invente@orange.fr', point: null },
    ];
  });
  const host = new URL(base).host;
  const r = new Regions({ feeds: [feed(host), feed(host, { sets: [['panne']] }), feed(host, { box: [5, 40, 6, 41], sets: [['ailleurs']] })], scheme: 'http', agent: 'test', wait: 1, log: quiet });
  const rows = await r.search({ ...at, radius: 500 });
  assert.ok(!asked.some((u) => u.pathname.includes('ailleurs')));
  assert.match(asked[0].searchParams.get('where'), /within_distance\(point,geom'POINT\(-0\.08 47\.26\)',650m\)/);
  assert.equal(rows.length, 6);
  assert.deepEqual(rows[0], { name: 'Le Puits', address: '3, rue du Puits', ...at, links: [], section: 'I', activity: 'Restaurant', phones: ['+33241000001', '+33600000001'], emails: ['puits-invente@orange.fr'], website: 'http://puits.test' });
  assert.deepEqual([rows[1].emails, rows[2].emails], [['cour-invente@orange.fr'], []]);
  await new Regions({ agent: 'test', log: quiet }).search({ lat: 45.76, lon: 4.83, radius: 500 }).then((l) => assert.deepEqual(l, [], 'aucun portail ici, aucune demande'));
});

const row = (key, more) => ({ key, siret: '', siren: '', names: [more.name], name: more.name, legal: '', naf: '', section: 'I', activity: 'Café', address: '', postcode: '49400', city: 'Saumur', ...at, distance: 1, headcount: '', created: '', sources: ['osm'], ...NONE, ...more });

test('recherche : les fiches régionales et passées complètent, sans remplacer ni se tromper de commerce', async () => {
  const past = (name, more) => ({ name, address: '', ...at, phones: [], emails: [], links: [], website: '', section: '', activity: '', ...more });
  const seen = [];
  const s = new Searches({
    db: openDb(':memory:'), log: quiet, registry: { search: async () => ({ companies: [] }) },
    osm: { search: async () => ({ companies: [row('a', { name: 'Café Bleu' }), row('b', { name: 'Garage Gris', emails: ['garage-invente@gmail.com'], lat: 47.262 }), row('c', { name: 'Salon Vert', phones: ['+33241000003'], lat: 47.264 })] }) },
    overture: {
      search: async () => ({ companies: [] }),
      before: async () => [past('Café Bleu', { website: 'https://bleu.test/' }), past('Autre Enseigne', { phones: ['+33241000003'], lat: 47.264, website: 'https://autre.test/' })],
    },
    regions: { search: async () => [past('CAFE BLEU', { phones: ['+33241000009'] }), past('Garage Gris', { emails: ['autre-invente@gmail.com'], lat: 47.262 }), past('Crêperie Neuve', { section: 'I', activity: 'Restaurant', address: '3 rue du Puits, 49400 Saumur', emails: ['neuve-invente@orange.fr'], lat: 47.258 }),
      past('Vieux lavoir', { emails: ['lavoir-invente@orange.fr'], lat: 47.257 }), past('Trop loin', { section: 'I', emails: ['loin-invente@orange.fr'], lat: 47.4 }), past('Sans contact', { section: 'I', lat: 47.256 })] },
    web: { visit: async (u) => (seen.push(u), { emails: [], phones: [], urls: [], form: '' }), gone: async () => false, discover: async () => null },
  });
  const { id } = s.create({ label: 'x', ...at, country: 'FR', radius: 1000, sections: [] });
  await until(() => s.idle);
  const by = Object.fromEntries(s.companies(id).map((c) => [c.key, c]));
  assert.deepEqual([by.a.phones, by.a.website, by.a.sources], [['+33241000009'], 'https://bleu.test/', ['osm', 'region', 'overture']]);
  assert.deepEqual(by.b.emails, ['garage-invente@gmail.com'], 'un e-mail connu reste seul');
  assert.equal(by.c.website, '', 'même téléphone mais autre nom : une vieille fiche ne suffit pas');
  assert.deepEqual(seen, ['https://bleu.test/']);
  const added = s.companies(id).filter((c) => c.key.startsWith('reg-'));
  assert.deepEqual(added.map((c) => [c.name, c.emails, c.postcode, c.section, c.sources]), [['Crêperie Neuve', ['neuve-invente@orange.fr'], '49400', 'I', ['region']]], 'seuls les commerces de la zone, avec un contact, entrent dans la liste');
  assert.equal(entry(past('A', {}), at).key, entry(past('A', {}), at).key);
});

test('lien e-mail mal écrit : lu quand même', () => {
  const read = (href) => extract(`<a href="${href}"><i></i></a>`, 'https://atelier.test/').emails;
  assert.deepEqual(read('http://atelier74-invente@gmail.com'), ['atelier74-invente@gmail.com']);
  assert.deepEqual(read('contact@atelier.test'), ['contact@atelier.test']);
  assert.deepEqual(read('https://user@evil.test/page'), []);
  assert.deepEqual(read('https://agence@webagence.test'), [], 'l’agence qui a fait le site ne compte pas');
});
