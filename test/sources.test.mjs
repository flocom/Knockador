import assert from 'node:assert/strict';
import test from 'node:test';
import { notes } from '../public/i18n.js';
import { distance } from '../src/geo.mjs';
import { NONE } from '../src/contact.mjs';
import { openDb } from '../src/db.mjs';
import { Searches } from '../src/search.mjs';
import { Bio, Rge } from '../src/sources/labels.mjs';
import { Osm } from '../src/sources/osm.mjs';
import { Registry } from '../src/sources/registry.mjs';
import { company, fake, quiet, until } from './help.mjs';

const HERE = { lat: 48.6495, lon: -2.026 };

/** Imite l'API : 25 par page, 10 000 résultats au plus. */
function api(all, calls = []) {
  return (url) => {
    const g = (k) => url.searchParams.get(k);
    calls.push(url.search);
    const wanted = g('section_activite_principale')?.split(',');
    const hits = all.filter((c) => {
      const e = c.matching_etablissements[0];
      return distance(+g('lat'), +g('long'), +e.latitude, +e.longitude) <= +g('radius') * 1000 && (!wanted || wanted.includes(c.section));
    });
    const p = +g('page');
    assert.ok(p * 25 <= 10_000);
    return { results: hits.slice((p - 1) * 25, p * 25), total_results: Math.min(10_000, hits.length) };
  };
}

test('registre : toutes les pages, sans les fermées ni celles hors du rayon', async (t) => {
  const all = Array.from({ length: 60 }, (_, i) => company(String(10_000_000_000_000 + i), HERE.lat + i * 1e-5, HERE.lon));
  all.push(company('99999999900001', HERE.lat, HERE.lon, { etat_administratif: 'F' }));
  all.push(company('99999999900002', HERE.lat, HERE.lon, { nom_commercial: 'Chez Moi' }, { opposition_diffusion_commerciale: true }));
  const r = new Registry({ base: await fake(t, api(all)), agent: 'test', gap: 0 });
  const { companies, partial } = await r.search({ ...HERE, radius: 500, sections: [] });
  assert.equal(companies.length, 61);
  assert.equal(partial, false);
  const mine = companies.find((c) => c.siret === '99999999900002');
  assert.equal(mine.name, 'Chez Moi');
  assert.equal(mine.address, '6 RUE DE L’ORME');
  assert.equal(mine.headcount, '6 à 9');
  assert.equal(mine.activity, 'Restauration traditionnelle');
  assert.equal(mine.optout, true);
});

test('registre : une zone de plus de 10 000 entreprises est lue en entier', async (t) => {
  // 12 000 entreprises de la même activité : il faut découper par activité, puis par disques.
  const all = Array.from({ length: 12_000 }, (_, i) => {
    const a = i * 2.399963;
    const d = Math.sqrt(i / 12_000) * 990;
    const lat = HERE.lat + (d * Math.cos(a)) / 111_195;
    const lon = HERE.lon + (d * Math.sin(a)) / 111_195 / Math.cos((HERE.lat * Math.PI) / 180);
    return Object.assign(company(String(20_000_000_000_000 + i), lat, lon), { section: 'I' });
  });
  const r = new Registry({ base: await fake(t, api(all)), agent: 'test', gap: 0 });
  const { companies, partial } = await r.search({ ...HERE, radius: 1000, sections: [] });
  assert.equal(companies.length, 12_000);
  assert.equal(partial, false);
});

test('registre : une limite atteinte est signalée', async (t) => {
  const all = Array.from({ length: 200 }, (_, i) => company(String(30_000_000_000_000 + i), HERE.lat, HERE.lon));
  const r = new Registry({ base: await fake(t, api(all)), agent: 'test', gap: 0, maxPages: 3 });
  assert.equal((await r.search({ ...HERE, radius: 100, sections: [] })).partial, true);
});

test('registre : une panne passagère est retentée, une vraie panne remonte', async (t) => {
  let n = 0;
  const good = await fake(t, () => (n++ < 2 ? { status: 429 } : { results: [company('10000000000001', HERE.lat, HERE.lon)], total_results: 1 }));
  const one = await new Registry({ base: good, agent: 'test', gap: 0, wait: 5 }).search({ ...HERE, radius: 100, sections: [] });
  assert.equal(one.companies.length, 1);
  const bad = await fake(t, () => ({ status: 500 }));
  await assert.rejects(new Registry({ base: bad, agent: 'test', gap: 0, wait: 5 }).search({ ...HERE, radius: 100, sections: [] }), /500/);
});

const cafe = { type: 'node', id: 1, lat: 45.5, lon: -73.56, tags: { name: 'Café Olé', amenity: 'cafe', phone: '+1 514 555 0100;+1 514', website: 'ole.example', 'addr:housenumber': '12', 'addr:street': 'Rue X' } };

test('OpenStreetMap : lecture, et passage au second serveur', async (t) => {
  let asked;
  const down = await fake(t, () => ({ status: 504 }));
  const up = await fake(t, (_, body) => {
    asked = new URLSearchParams(body).get('data');
    return { elements: [cafe, { type: 'way', id: 2, center: { lat: 45.5, lon: -73.56 }, tags: { name: 'Piège', shop: 'clothes', website: 'javascript:alert(1)' } }, { type: 'node', id: 3, lat: 46, lon: -73.56, tags: { name: 'Loin', shop: 'yes' } }] };
  });
  const { companies } = await new Osm({ servers: [down, up], agent: 'test', wait: 5 }).search({ lat: 45.5, lon: -73.56, radius: 300, sections: [], country: 'CA' });
  assert.match(asked, /around:300,45\.500000,-73\.560000/);
  assert.deepEqual(companies.map((c) => [c.name, c.phones, c.website, c.address]), [['Café Olé', ['+15145550100'], 'https://ole.example/', '12 Rue X'], ['Piège', [], '', '']]);
});

test('OpenStreetMap : une réponse tronquée n’est pas prise pour une liste complète', async (t) => {
  const url = await fake(t, () => ({ elements: [cafe], remark: 'runtime error: Query timed out' }));
  await assert.rejects(new Osm({ servers: [url], agent: 'test', wait: 5 }).search({ lat: 45.5, lon: -73.56, radius: 300, sections: [] }), /trop grande/);
});

const place = (country) => ({ label: 'Ici', ...HERE, country, radius: 500, sections: [] });
const row = (key, more) => ({ key, siret: key, names: [key], name: key, lat: HERE.lat, lon: HERE.lon, distance: 1, address: '', activity: 'x', ...NONE, sources: ['registre'], ...more });
const source = (list, calls = [], name = '') => ({ search: async () => (calls.push(name), { companies: list.map((c) => ({ ...c })), partial: false }) });
const down = { search: async () => { throw new Error('panne'); } };
const silent = { visit: async () => { throw new Error('non prévu'); }, gone: async () => false };

test('recherche : la France interroge le registre et les annuaires, le reste du monde non', async () => {
  const asked = [];
  const s = new Searches({
    db: openDb(':memory:'), log: quiet, web: silent,
    registry: source([row('1')], asked, 'registre'), osm: source([row('o', { siret: '', lat: 10 })], asked, 'osm'), overture: source([], asked, 'overture'),
    labels: [{ contacts: async () => (asked.push('rge'), [{ siret: '1', phones: ['02 99 00 00 01'] }]) }],
  });
  const fr = s.create(place('FR'));
  const ca = s.create(place('CA'));
  assert.equal(s.get(ca.id).status, 'attente');
  await until(() => s.idle);
  assert.equal(s.get(fr.id).total, 2);
  assert.equal(s.get(ca.id).total, 1);
  assert.deepEqual(asked, ['registre', 'osm', 'overture', 'rge', 'osm', 'overture']);
  assert.deepEqual(s.companies(fr.id)[0].phones, ['+33299000001']);
  assert.equal(s.companies(fr.id)[0].names, undefined);
});

test('recherche : une source en panne laisse les autres, toutes en panne gardent l’ancienne liste', async () => {
  const s = new Searches({ db: openDb(':memory:'), log: quiet, web: silent, registry: source([row('1')]), osm: down, overture: down, labels: [{ contacts: down.search }] });
  const { id } = s.create(place('FR'));
  await until(() => s.idle);
  assert.equal(s.get(id).status, 'fini');
  assert.match(notes('fr', s.get(id).message), /^Sans réponse : OpenStreetMap, Overture Maps\. /);
  assert.match(notes('en', s.get(id).message), /^No response from: OpenStreetMap, Overture Maps\. /);
  s.registry = down;
  s.again(id);
  await until(() => s.idle);
  assert.equal(s.get(id).status, 'erreur');
  assert.equal(s.companies(id).length, 1);
});

test('contacts : deux commerces chez le même hébergeur, la page de l’un a disparu', async () => {
  const web = { ...silent, visit: async (u) => (await new Promise((r) => setTimeout(r, u.endsWith('/zou') ? 0 : 40)), { emails: [], phones: [], urls: [], form: '', deep: 99, dead: u.endsWith('/zou') }), gone: async () => false, discover: async () => null };
  const s = new Searches({ db: openDb(':memory:'), log: quiet, web, pause: 0, osm: source(['zou', 'kiro', 'mol'].map((n, i) => row(n, { siret: '', lat: 10 + i / 100, website: `https://pages-zorvel.test/boutique/${n}` })), [], 'osm'), overture: source([]) });
  const { id } = s.create(place('CA'));
  await until(() => s.idle);
  assert.equal(s.get(id).status, 'fini');
  assert.deepEqual(s.companies(id).map((c) => !!c.website).sort(), [false, true, true]);
});

test('recherche : une base muette est redemandée toute seule, trois fois au plus', async () => {
  let calls = 0;
  const lame = { search: async () => { if (++calls < 3) throw new Error('HTTP 504'); return { companies: [] }; } };
  const s = new Searches({ db: openDb(':memory:'), log: quiet, web: silent, waits: [0.001, 0.001, 0.001], registry: source([row('1')]), osm: lame, overture: source([]) });
  const { id } = s.create(place('FR'));
  await until(() => s.idle && calls === 1);
  assert.match(notes('fr', s.get(id).message), /^Sans réponse : OpenStreetMap\. .*Nouvel essai automatique/);
  assert.equal(s.get(id).later, true);
  await until(() => s.idle && calls === 3);
  assert.equal(s.get(id).later, false); // tout a répondu : plus d'essai
  assert.doesNotMatch(notes('fr', s.get(id).message), /essai|Actualisez/);
  s.osm = { search: async () => { calls++; throw new Error('HTTP 504'); } };
  s.again(id);
  await until(() => s.idle && calls === 7);
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(calls, 7); // la demande et ses trois essais
  assert.match(notes('fr', s.get(id).message), /Actualisez plus tard/);
  s.remove(id);
  s.stop();
});

test('contacts : sites visités une seule fois, enseignes nationales évitées, site disparu signalé', async () => {
  const seen = [];
  const chain = Array.from({ length: 6 }, (_, i) => row(`c${i}`, { siret: '', website: `https://banque.fr/${i}` }));
  const s = new Searches({
    db: openDb(':memory:'), log: quiet, registry: null, overture: source([]),
    osm: source([
      row('a', { website: 'https://a.fr/' }), row('mort', { website: 'https://mort.fr/' }), row('panne', { website: 'https://panne.fr/' }),
      row('plein', { website: 'https://plein.fr/', phones: ['+33299000009'], emails: ['x@plein.fr'] }), row('rien'), ...chain,
    ]),
    web: {
      visit: async (url) => {
        seen.push(url);
        if (url.includes('mort')) throw Object.assign(new Error('x'), { code: 'ENOTFOUND' });
        if (url.includes('panne')) throw new Error('délai');
        return { emails: ['info@a.fr'], phones: ['+33299000001'], urls: ['https://instagram.com/a'], form: 'https://a.fr/contact' };
      },
      gone: async (h) => h === 'mort.fr',
      discover: async () => null,
    },
  });
  const { id } = s.create(place('CA'));
  await until(() => s.idle);
  const by = Object.fromEntries(s.companies(id).map((c) => [c.key, c]));
  assert.deepEqual(seen.sort(), ['https://a.fr/', 'https://mort.fr/', 'https://panne.fr/', 'https://panne.fr/']);
  assert.deepEqual([by.a.emails, by.a.phones, by.a.links[0].name, by.a.form], [['info@a.fr'], ['+33299000001'], 'Instagram', 'https://a.fr/contact']);
  assert.deepEqual([by.mort.website, by.mort.oldSite], ['', 'https://mort.fr/']);
  assert.equal(by.panne.website, 'https://panne.fr/');
  s.again(id);
  await until(() => s.idle);
  assert.equal(seen.length, 6); // seul le site en panne est retenté, deux fois
});

test('contacts : le site des commerces sans site est cherché, une seule fois, et pas pour les refus de prospection', async () => {
  const asked = [];
  const s = new Searches({
    db: openDb(':memory:'), log: quiet, registry: null, overture: source([]),
    osm: source([row('trouve', { name: 'Trouvé', sources: ['osm'] }), row('rate', { name: 'Raté bis', sources: ['osm'] }), row('registre', { name: 'Sans activité' }), row('refus', { name: 'Refus', optout: true, sources: ['osm'] }), row('complet', { name: 'Complet', emails: ['a@b.fr'], sources: ['osm'] })]),
    web: { visit: async () => null, gone: async () => false, discover: async (c) => (asked.push(c.name), c.key === 'trouve' ? { site: 'https://trouve.fr/', emails: ['ici@trouve.fr'], phones: [], urls: [], form: '' } : null) },
  });
  const { id } = s.create(place('CA'));
  await until(() => s.idle);
  const c = s.companies(id).find((x) => x.key === 'trouve');
  assert.deepEqual([c.website, c.emails], ['https://trouve.fr/', ['ici@trouve.fr']]);
  assert.deepEqual(asked.sort(), ['Raté bis', 'Trouvé']);
  s.again(id);
  await until(() => s.idle);
  assert.equal(asked.length, 2);
});

test('recherche : supprimer pendant la lecture arrête tout et libère la file', async () => {
  const wait = { search: ({ signal }) => new Promise((_, no) => signal.addEventListener('abort', () => no(signal.reason))) };
  const s = new Searches({ db: openDb(':memory:'), log: quiet, registry: null, osm: wait, overture: wait });
  const { id } = s.create(place('CA'));
  s.remove(id);
  await until(() => s.idle);
  assert.equal(s.get(id), undefined);
});

test('annuaires RGE et Bio', async (t) => {
  const ademe = await fake(t, (u) => (u.searchParams.get('after') ? { results: [] } : { results: [{ siret: '1', telephone: '0299000001' }, { siret: '1', telephone: '0299000001' }], next: 'http://ailleurs.example/' }));
  assert.equal((await new Rge({ base: ademe, agent: 'test' }).contacts({ ...HERE, radius: 100 })).length, 1);
  const bio = await fake(t, () => ({ items: [
    { siret: '2', telephone: '0299000002', email: 'a@b.fr', siteWebs: [{ url: 'b.fr', active: true }], adressesOperateurs: [{ lat: HERE.lat, long: HERE.lon }] },
    { siret: '3', adressesOperateurs: [{ lat: 40, long: 2 }] },
  ] }));
  assert.deepEqual((await new Bio({ base: bio, agent: 'test' }).contacts({ ...HERE, radius: 100 })).map((r) => [r.siret, r.urls]), [['2', ['b.fr']]]);
});
