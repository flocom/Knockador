import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import http from 'node:http';
import { zstdCompressSync } from 'node:zlib';
import { Overture } from '../src/sources/overture.mjs';
import { fake } from './help.mjs';

// ---- Petit encodeur Parquet : juste de quoi imiter un fichier d'Overture ----
const varint = (n) => {
  const b = [];
  for (; n > 127; n = Math.floor(n / 128)) b.push((n % 128) | 128);
  return Buffer.from([...b, n]);
};
const zig = (n) => varint(n * 2);
const T = { int: (n) => [5, zig(n)], long: (n) => [6, zig(n)], bin: (s) => { const b = Buffer.from(s); return [8, Buffer.concat([varint(b.length), b])]; } };
const list = (items) => [9, Buffer.concat([items.length < 15 ? Buffer.from([(items.length << 4) | (items[0]?.[0] ?? 5)]) : Buffer.concat([Buffer.from([0xf0 | items[0][0]]), varint(items.length)]), ...items.map((i) => i[1])])];
const struct = (fields) => {
  let last = 0;
  const parts = Object.entries(fields).map(([id, [type, data]]) => {
    const head = Buffer.from([((id - last) << 4) | type]);
    last = Number(id);
    return Buffer.concat([head, data]);
  });
  return [12, Buffer.concat([...parts, Buffer.from([0])])];
};
const float = (n) => { const b = Buffer.alloc(4); b.writeFloatLE(n); return b; };
const bytes = (s) => { const b = Buffer.from(s); const n = Buffer.alloc(4); n.writeUInt32LE(b.length); return Buffer.concat([n, b]); };

/** Niveaux en paquets de bits, comme parquet-cpp quand les valeurs alternent. */
function packed(levels, width) {
  const groups = Math.ceil(levels.length / 8);
  const out = Buffer.alloc(groups * width);
  levels.forEach((v, i) => { for (let k = 0; k < width; k++) if ((v >> k) & 1) out[(i * width + k) >> 3] |= 1 << ((i * width + k) & 7); });
  return Buffer.concat([varint(groups * 2 + 1), out]);
}
const sized = (b) => { const n = Buffer.alloc(4); n.writeUInt32LE(b.length); return Buffer.concat([n, b]); };

const LISTS = ['websites', 'emails', 'socials', 'phones'];
const ADDRESS = ['freeform', 'postcode', 'locality', 'country'];

function parquet(rows) {
  const schema = [struct({ 4: T.bin('schema'), 5: T.int(10 + LISTS.length) })];
  const leaf = (name, type) => schema.push(struct({ 1: T.int(type), 3: T.int(1), 4: T.bin(name) }));
  const group = (name, rep, n) => schema.push(struct({ 3: T.int(rep), 4: T.bin(name), 5: T.int(n) }));
  const cols = [];
  const flat = (name, type, get) => cols.push({ path: name.split('.'), type, def: name.includes('.') ? 2 : 1, rep: 0, cells: rows.map((r) => [get(r)]) });
  for (const [n, t] of [['id', 6], ['basic_category', 6], ['confidence', 5], ['operating_status', 6]]) { leaf(n, t === 5 ? 4 : t); flat(n, t === 5 ? 4 : t, (r) => r[n]); }
  group('names', 1, 1); leaf('primary', 6); flat('names.primary', 6, (r) => r.name);
  for (const n of LISTS) { group(n, 1, 1); group('list', 2, 1); leaf('element', 6); cols.push({ path: [n, 'list', 'element'], type: 6, def: 3, rep: 1, cells: rows.map((r) => r[n] ?? [null]) }); }
  group('addresses', 1, 1); group('list', 2, 1); group('element', 1, 4);
  for (const n of ADDRESS) { leaf(n, 6); cols.push({ path: ['addresses', 'list', 'element', n], type: 6, def: 4, rep: 1, cells: rows.map((r) => [r[n]]) }); }
  group('bbox', 1, 2); leaf('xmin', 4); leaf('ymin', 4);
  flat('bbox.xmin', 4, (r) => r.lon); flat('bbox.ymin', 4, (r) => r.lat);
  schema[0] = struct({ 4: T.bin('schema'), 5: T.int(4 + 1 + LISTS.length + 1 + 1) });

  let file = Buffer.from('PAR1');
  const chunks = cols.map((c, n) => {
    const start = file.length;
    const flatCells = c.cells.flat();
    const values = flatCells.filter((v) => v !== null && v !== undefined);
    const enc = c.type === 6 ? bytes : float;
    const dict = [...new Set(values)];
    const levels = Buffer.concat([
      ...(c.rep ? [sized(packed(c.cells.flatMap((x) => x.map((_, i) => (i ? 1 : 0))), 1))] : []),
      sized(packed(flatCells.map((v) => (v === null || v === undefined ? 0 : c.def)), 32 - Math.clz32(c.def))),
    ]);
    const page = (type, raw, more) => {
      const z = zstdCompressSync(raw);
      file = Buffer.concat([file, struct({ 1: T.int(type), 2: T.int(raw.length), 3: T.int(z.length), ...more })[1], z]);
    };
    // Une colonne sur deux passe par un dictionnaire, l'autre écrit ses valeurs directement.
    const useDict = n % 2 === 0;
    let dictAt = 0;
    if (useDict) {
      dictAt = file.length;
      page(2, Buffer.concat(dict.map(enc)), { 7: struct({ 1: T.int(dict.length), 2: T.int(0) }) });
    }
    const dataAt = file.length;
    const width = Math.max(1, 32 - Math.clz32(Math.max(0, dict.length - 1)));
    const body = useDict ? Buffer.concat([Buffer.from([width]), packed(values.map((v) => dict.indexOf(v)), width)]) : Buffer.concat(values.map(enc));
    page(0, Buffer.concat([levels, body]), { 5: struct({ 1: T.int(flatCells.length), 2: T.int(useDict ? 8 : 0), 3: T.int(3), 4: T.int(3) }) });
    const stats = c.type === 4 ? { 12: struct({ 5: T.bin(float(Math.max(...values))), 6: T.bin(float(Math.min(...values))) }) } : {};
    return struct({ 2: T.long(0), 3: struct({ 1: T.int(c.type), 2: list([T.int(0)]), 3: list(c.path.map(T.bin)), 4: T.int(6), 5: T.long(flatCells.length), 6: T.long(1), 7: T.long(file.length - start), 9: T.long(dataAt), ...(useDict && { 11: T.long(dictAt) }), ...stats }) });
  });
  const footer = struct({ 1: T.int(2), 2: list(schema), 3: T.long(rows.length), 4: list([struct({ 1: list(chunks), 2: T.long(1), 3: T.long(rows.length) })]) })[1];
  const n = Buffer.alloc(4);
  n.writeUInt32LE(footer.length);
  return Buffer.concat([file, footer, n, Buffer.from('PAR1')]);
}

const HERE = { lat: 48.65, lon: -2.02 };
const rows = [
  { id: 'a', name: 'Café Olé', basic_category: 'cafe', confidence: 0.9, operating_status: 'open', phones: ['+33299000001', '+33299000002'], emails: ['info@ole.fr'], websites: ['https://facebook.com/ole'], socials: ['https://instagram.com/ole'], freeform: '1 rue A', postcode: '35 400', locality: 'Saint-Malo', country: 'FR', ...HERE },
  { id: 'b', name: 'Sans rien', basic_category: 'gym', confidence: 0.3, ...HERE },
  { id: 'c', name: 'Fermé', basic_category: 'cafe', confidence: 0.9, operating_status: 'permanently_closed', ...HERE },
  { id: 'd', name: 'Plage', basic_category: 'beach', confidence: 0.9, ...HERE },
  { id: 'e', name: 'Loin', basic_category: 'cafe', confidence: 0.9, lat: 48.9, lon: -2.02 },
  { id: 'f', name: 'Inconnu', basic_category: null, confidence: 0.8, phones: ['02 99 00 00 03'], country: 'FR', ...HERE },
  { id: 'g', name: null, basic_category: 'cafe', confidence: 0.8, ...HERE },
];

async function world(t) {
  const file = parquet(rows);
  const reads = [];
  const s = http.createServer((req, res) => {
    const [, a, b] = req.headers.range.match(/bytes=(\d*)-(\d*)/);
    reads.push(req.headers.range);
    const part = a === '' ? file.subarray(-Number(b)) : file.subarray(Number(a), Number(b) + 1);
    res.writeHead(206).end(part);
  });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  t.after(() => (s.closeAllConnections(), s.close()));
  const host = `http://127.0.0.1:${s.address().port}/`;
  const state = { calls: 0, down: false };
  const catalog = await fake(t, (u) => {
    state.calls++;
    state.last = u.pathname;
    if (state.down) return { status: 500 };
    if (u.pathname === '/catalog.json') return { latest: '2026-12-16.0', links: ['2026-10-21.0', '2026-11-18.0', '2026-12-16.0'].map((r) => ({ rel: 'child', href: `https://ailleurs.test/${r}/catalog.json` })) };
    if (u.pathname.endsWith('/collection.json')) return { links: [{ rel: 'item', href: './00000/00000.json' }, { rel: 'item', href: './00001/00001.json' }] };
    const n = u.pathname.includes('00001') ? 1 : 0;
    return { bbox: n ? [10, 10, 20, 20] : [-3, 48, 0, 49], assets: { aws: { href: `${host}part-0000${n}.parquet` } } };
  });
  const cache = fs.mkdtempSync(path.join(os.tmpdir(), 'knockador-'));
  t.after(() => fs.rmSync(cache, { recursive: true, force: true }));
  return { options: { catalog, host, cache, agent: 'test', wait: 1 }, reads, state };
}

test('Overture : contacts lus à distance, fermés, lointains et lieux publics écartés', async (t) => {
  const { options, reads } = await world(t);
  const { companies, partial } = await new Overture(options).search({ ...HERE, radius: 500, sections: [] });
  assert.equal(partial, false);
  const by = Object.fromEntries(companies.map((c) => [c.name, c]));
  assert.deepEqual(Object.keys(by).sort(), ['Café Olé', 'Inconnu', 'Sans rien']);
  const c = by['Café Olé'];
  assert.deepEqual([c.phones, c.emails, c.website, c.links.map((l) => l.name)], [['+33299000001', '+33299000002'], ['info@ole.fr'], '', ['Facebook', 'Instagram']]);
  assert.deepEqual([c.section, c.activity, c.address, c.postcode, c.city, c.key], ['I', 'Café', '1 rue A', '35400', 'Saint-Malo', 'ovt-a']);
  assert.deepEqual(by.Inconnu.phones, ['+33299000003']);
  assert.ok(Math.abs(by['Sans rien'].sure - 0.3) < 1e-6);
  assert.equal(reads.length, 3); // fin de fichier, index, un seul bloc
  assert.equal((await new Overture(options).search({ ...HERE, radius: 500, sections: ['R'] })).companies.length, 1);
  assert.equal(reads.length, 4); // l'index vient du cache
});

test('Overture : le catalogue en panne laisse servir l’édition déjà connue', async (t) => {
  const { options, state } = await world(t);
  await new Overture(options).search({ ...HERE, radius: 500, sections: [] });
  const f = path.join(options.cache, 'overture-1-liste.json');
  fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), at: 0 }));
  state.down = true;
  assert.equal((await new Overture(options).search({ ...HERE, radius: 500, sections: [] })).companies.length, 3);
  fs.rmSync(options.cache, { recursive: true });
  await assert.rejects(new Overture(options).search({ ...HERE, radius: 500, sections: [] }));
});

test('Overture : édition précédente lue une fois, jamais de plus ancienne', async (t) => {
  const { options, state } = await world(t);
  const o = new Overture(options);
  assert.deepEqual(await o.before({ ...HERE, radius: 500 }), [], 'rien sans édition courante connue');
  await o.search({ ...HERE, radius: 500, sections: [] });
  fs.rmSync(path.join(options.cache, 'overture-1-avant.json'), { force: true });
  assert.equal((await o.before({ ...HERE, radius: 500 })).length, 3);
  assert.match(state.last, /2026-11-18\.0/);
  const { calls } = state;
  await o.before({ ...HERE, radius: 500 });
  assert.equal(state.calls, calls, 'la liste des fichiers est gardée');
});
