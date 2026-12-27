import assert from 'node:assert/strict';
import test from 'node:test';
import { distance } from '../src/geo.mjs';
import { openDb } from '../src/db.mjs';
import { Searches } from '../src/search.mjs';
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
  const { companies } = await new Osm({ servers: [down, up], agent: 'test', wait: 5 }).search({ lat: 45.5, lon: -73.56, radius: 300, sections: [] });
  assert.match(asked, /around:300,45\.500000,-73\.560000/);
  assert.deepEqual(companies.map((c) => [c.name, c.phone, c.website, c.address]), [['Café Olé', '+1 514 555 0100', 'https://ole.example/', '12 Rue X'], ['Piège', '', '', '']]);
});

test('OpenStreetMap : une réponse tronquée n’est pas prise pour une liste complète', async (t) => {
  const url = await fake(t, () => ({ elements: [cafe], remark: 'runtime error: Query timed out' }));
  await assert.rejects(new Osm({ servers: [url], agent: 'test', wait: 5 }).search({ lat: 45.5, lon: -73.56, radius: 300, sections: [] }), /trop grande/);
});

const place = (country) => ({ label: 'Ici', ...HERE, country, radius: 500, sections: [] });
const row = (key, more) => ({ key, siret: key, names: [key], name: key, lat: HERE.lat, lon: HERE.lon, distance: 1, phone: '', website: '', email: '', source: 'registre', ...more });

test('recherche : la France interroge le registre, le reste du monde seulement OpenStreetMap', async () => {
  const asked = [];
  const s = new Searches({
    db: openDb(':memory:'), log: quiet,
    registry: { search: async () => (asked.push('registre'), { companies: [row('1')], partial: false }) },
    osm: { search: async () => (asked.push('osm'), { companies: [row('o', { source: 'osm', lat: 10 })], partial: false }) },
  });
  const fr = s.create(place('FR'));
  const ca = s.create(place('CA'));
  assert.equal(s.get(ca.id).status, 'attente');
  await until(() => s.idle);
  assert.equal(s.get(fr.id).total, 2);
  assert.equal(s.get(ca.id).total, 1);
  assert.deepEqual(asked, ['osm', 'registre', 'osm']);
  assert.equal(s.companies(fr.id)[0].names, undefined);
});

test('recherche : une source en panne laisse l’autre, deux pannes gardent l’ancienne liste', async () => {
  let osmDown = true;
  let regDown = false;
  const s = new Searches({
    db: openDb(':memory:'), log: quiet,
    registry: { search: async () => { if (regDown) throw new Error('panne'); return { companies: [row('1')], partial: false }; } },
    osm: { search: async () => { if (osmDown) throw new Error('panne'); return { companies: [], partial: false }; } },
  });
  const { id } = s.create(place('FR'));
  await until(() => s.idle);
  assert.equal(s.get(id).status, 'fini');
  assert.match(s.get(id).message, /OpenStreetMap n’a pas répondu/);
  regDown = true;
  s.again(id);
  await until(() => s.idle);
  assert.equal(s.get(id).status, 'erreur');
  assert.equal(s.companies(id).length, 1);
});

test('recherche : supprimer pendant la lecture arrête tout et libère la file', async () => {
  const s = new Searches({
    db: openDb(':memory:'), log: quiet, registry: null,
    osm: { search: ({ signal }) => new Promise((_, no) => signal.addEventListener('abort', () => no(signal.reason))) },
  });
  const { id } = s.create(place('CA'));
  s.remove(id);
  await until(() => s.idle);
  assert.equal(s.get(id), undefined);
});
