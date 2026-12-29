import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { SECTIONS, SOURCES, mapsLink, seekLinks, showPhone } from '../public/filters.js';
import { activity, known, notes, pick, tr } from '../public/i18n.js';
import { HEADCOUNT, activityIn } from '../src/activity.mjs';
import { NONE } from '../src/contact.mjs';
import { toCsv } from '../src/csv.mjs';
import { CATEGORIES } from '../src/data/overture.mjs';

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const strings = (code, re) => [...code.matchAll(re)].map((m) => m[1]);

test('chaque texte montré a sa traduction', () => {
  const app = read('public/app.js');
  const html = read('public/index.html').replace(/<select class="lang"[\s\S]*?<\/select>/g, '');
  const server = ['src/server.mjs', 'src/auth.mjs'].map(read).join('\n');
  const search = read('src/search.mjs');
  const wanted = [
    // t('…') et t(condition ? '…' : '…') : toute chaîne qui commence par une majuscule accentuée ou un {
    ...strings(app, /\bt\('([^']+)'/g), ...strings(app, /[?:] '((?:[A-ZÀ-Ý{]|recherche)[^']*[ ’…][^']*)'/g),
    ...strings(html.slice(html.indexOf('<body>')), />\s*([^<>]*[A-Za-zÀ-ÿ][^<>]*?)\s*</g), ...strings(html, /(?:placeholder|title|aria-label)="([^"]+)"/g),
    ...strings(server, /fail\(\d+, '([^']+)'/g), ...strings(server, /#miss\(client, '([^']+)'/g), ...strings(search, /\['([^'\n]{12,})'/g), ...strings(search, /message='([^']{5,})'/g),
    ...strings(read('src/csv.mjs'), /^ *\[?\['([^']+)'|, \['([^']+)', /gm), ...Object.values(SECTIONS), ...seekLinks({ ...NONE, name: 'A', phones: ['+33299000001'] }).map((l) => l.name), ...Object.values(SOURCES), ...Object.values(HEADCOUNT),
  ].filter((s) => s && !['Knockador', 'XXXX-XXXX-XXXX', '×'].includes(s));
  assert.ok(wanted.length > 130, `trop peu de textes trouvés : ${wanted.length}`);
  assert.deepEqual([...new Set(wanted.filter((s) => !known(s)))], []);
});

test('chaque activité a sa traduction', () => {
  const osm = strings(read('src/activity.mjs'), /\['[A-U]?', '([^']+)'\]/g);
  assert.ok(osm.length > 150);
  assert.deepEqual([...osm, ...[...CATEGORIES.values()].map((c) => c.activity)].filter((a) => !known(a)), []);
  for (const naf of Object.keys(JSON.parse(read('src/data/naf.json')))) assert.ok(activityIn('en', { naf, activity: 'x' }).length > 3, naf);
});

test('les traductions gardent les mêmes valeurs à remplacer', () => {
  const holes = (s) => (s.match(/\{\w+\}/g) ?? []).sort().join();
  for (const [, fr, en] of read('public/i18n.js').matchAll(/'([^'\n]+)': '([^'\n]+)'/g)) assert.equal(holes(en), holes(fr), fr);
});

test('langue du navigateur', () => {
  assert.equal(pick(['fr-CA', 'en']), 'fr');
  assert.equal(pick(['de-DE', 'en-US', 'fr']), 'en');
  assert.equal(pick(['es', 'fr;q=0.8']), 'fr');
  assert.equal(pick([]), 'en');
});

test('textes composés, nombres et messages de la version précédente', () => {
  assert.equal(tr('en', '{n} trouvées…', { n: 12345 }), '12,345 found…');
  assert.match(tr('fr', '{n} trouvées…', { n: 12345 }), /^12\s345 trouvées…$/);
  assert.equal(notes('en', [['Sans réponse : {sources}. La liste est moins complète, actualisez plus tard.', { sources: ['registre français', 'OpenStreetMap'] }]]), 'No response from: French register, OpenStreetMap. The list is less complete, refresh later.');
  assert.equal(notes('en', 'Recherche interrompue par un redémarrage. Relancez-la.'), 'The search was interrupted by a restart. Run it again.');
  assert.equal(notes('en', 'Ancien message.'), 'Ancien message.');
  assert.equal(notes('fr', []), '');
  // Un nom qui contient des accolades n'est pas interprété.
  assert.equal(tr('en', 'Also {name}', { name: '{n}' }), 'Also {n}');
});

test('activités, téléphones et export en anglais', () => {
  assert.equal(activityIn('en', { naf: '96.02A', activity: 'Coiffure' }), 'Hairdressing and other beauty treatment');
  assert.equal(activityIn('fr', { naf: '96.02A', activity: 'Coiffure' }), 'Coiffure');
  assert.equal(activity('en', 'Boulangerie'), 'Bakery');
  assert.equal(showPhone('+33299569641', 'en'), '+33 2 99 56 96 41');
  const csv = toCsv([{ ...NONE, name: 'A, B', phones: ['+33299569641'], headcount: '3 à 5', aka: 'Z', unsure: true, optout: true, sources: ['registre'] }], 'en');
  assert.ok(csv.startsWith('\uFEFFName,Legal name,'));
  for (const s of ['"A, B",', '+33 2 99 56 96 41', '3 to 5', 'Z (to check)', ',yes,Register']) assert.ok(csv.includes(s), s);
});

test('lien Google Maps : enseigne sûre, adresse, sinon lieu de la recherche', () => {
  const query = (...a) => { const u = new URL(mapsLink(...a)); assert.equal(u.origin + u.pathname, 'https://www.google.com/maps/search/'); assert.equal(u.searchParams.get('api'), '1'); return u.searchParams.get('query'); };
  const c = { ...NONE, name: 'SARL A & B', address: '1 rue #2', postcode: '35400', city: 'Saint-Malo' };
  assert.equal(query(c), 'SARL A & B, 1 rue #2, 35400 Saint-Malo');
  assert.equal(query({ ...c, aka: 'Chez Zoé' }), 'Chez Zoé, 1 rue #2, 35400 Saint-Malo');
  assert.equal(query({ ...c, aka: 'Chez Zoé', unsure: true }), 'SARL A & B, 1 rue #2, 35400 Saint-Malo');
  assert.equal(query({ ...NONE, name: 'Bar' }, 'Genève'), 'Bar, Genève');
});

test('écran : aucun clic n’est annulé par un gestionnaire qui rend « false »', () => {
  const source = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.deepEqual(source.match(/\.on(?:click|submit|keydown) = \([^)]*\) => [^{\n]*(?:&&|===|!)[^\n]*/g), null);
});
