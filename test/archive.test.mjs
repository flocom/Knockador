import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { NONE } from '../src/contact.mjs';
import { ROLE } from '../src/web.mjs';
import { toCsv } from '../src/csv.mjs';
import { openDb } from '../src/db.mjs';
import { clean } from '../src/importer.mjs';
import { delivers } from '../src/mail.mjs';
import { lenders, pairs } from '../src/merge.mjs';
import { unsnap } from '../src/parquet.mjs';
import { Searches } from '../src/search.mjs';
import { Archive } from '../src/sources/archive.mjs';
import { Foursquare } from '../src/sources/foursquare.mjs';
import { Access } from '../src/sources/labels.mjs';
import { fake, quiet, until } from './help.mjs';

const row = (key, more) => ({ key, siret: '', siren: '', names: [more.name], legal: '', lat: 48.65, lon: -2.02, distance: 1, address: '', postcode: '35400', city: 'SAINT-MALO', section: 'I', activity: 'Restaurant', naf: '', ...NONE, sources: ['osm'], ...more });

/** Petite archive du web : { année: { 'site.fr/page': 'html' } }. */
async function crawl(t, years) {
  const files = {};
  const tables = {};
  for (const [year, pages] of Object.entries(years)) {
    const home = `/cc-index/collections/${year}/indexes/`;
    const lines = Object.entries(pages).map(([url, html], n) => {
      const u = new URL(`https://${url}`);
      const name = `${year}/${n}.warc.gz`;
      files[`/${name}`] = gzipSync(`WARC/1.0\r\nWARC-Type: response\r\n\r\nHTTP/1.1 200 OK\r\nContent-Type: text/html\r\n\r\n${html}`);
      return [`${u.hostname.split('.').reverse().join(',')})${u.pathname}`, `20240101000000 ${JSON.stringify({ url: u.href, mime: 'text/html', status: '200', length: String(files[`/${name}`].length), offset: '0', filename: name })}`];
    }).sort((a, b) => (a[0] < b[0] ? -1 : 1));
    // Un index assez long pour demander plusieurs sauts
    const empty = gzipSync('aa,site)/ 2024 {}');
    files[`${home}cdx-00000.gz`] = empty;
    const filler = Array.from({ length: 9000 }, (_, i) => `aa,site${String(i).padStart(6, '0')})/ 2024\tcdx-00000.gz\t0\t${empty.length}\t${i}`);
    const cdx = gzipSync(lines.map((l) => l.join(' ')).join('\n'));
    files[`${home}cdx-00001.gz`] = cdx;
    files[`${home}cluster.idx`] = Buffer.from([...filler, `${lines[0][0]} 2024\tcdx-00001.gz\t0\t${cdx.length}\t9000`, 'zz,fin)/ 2024\tcdx-00001.gz\t0\t10\t9001'].join('\n') + '\n');
    const idx = files[`${home}cluster.idx`];
    const keys = [];
    for (let p = 0; p < idx.length; p += 131_072) keys.push(idx.toString('latin1', p && idx.indexOf('\n', p) + 1).split(')')[0]);
    tables[year] = { size: idx.length, keys };
  }
  const asked = [];
  let refuse = false;
  const s = http.createServer((q, r) => {
    asked.push(q.url);
    const f = files[q.url];
    if (refuse || !f) return r.writeHead(refuse ? 403 : 404).end();
    const [a, b] = q.headers.range.slice(6).split('-').map(Number);
    return r.writeHead(206).end(f.subarray(a, b + 1));
  });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const cache = fs.mkdtempSync(path.join(os.tmpdir(), 'knk-'));
  t.after(() => (s.closeAllConnections(), s.close(), fs.rmSync(cache, { recursive: true })));
  return { archive: new Archive({ base: `http://127.0.0.1:${s.address().port}/`, tables, cache, agent: 'test', pace: 0 }), asked, block: () => (refuse = true) };
}

test('archives : l’adresse la plus récente, d’une année à l’autre', async (t) => {
  const { archive, asked } = await crawl(t, {
    A: { 'cerf.fr/': 'Écrivez-nous par le formulaire', 'autre.fr/': 'x' },
    B: { 'cerf.fr/contact': '<a href="mailto:petitcerf@orange.fr">Écrire</a>', 'cerf.fr/zzz': 'non@cerf.fr', 'www.lune.fr/vannes': 'vannes@lune.fr', 'www.lune.fr/tours': 'tours@lune.fr' },
  });
  assert.deepEqual(await archive.emails('https://www.cerf.fr/', { names: ['Le Petit Cerf'] }), ['petitcerf@orange.fr']);
  assert.ok(!asked.some((u) => u.includes('zzz')));
  assert.deepEqual(await archive.emails('https://inconnu.fr/'), []);
  const before = asked.length;
  await archive.emails('https://inconnu.fr/');
  assert.ok(asked.length - before <= 2, 'l’index reste en mémoire');
});

test('archives : la page d’un magasin ne donne pas l’adresse d’un autre', async (t) => {
  const { archive } = await crawl(t, { B: { 'lune.fr/tours': 'tours@lune.fr', 'lune.fr/vannes': 'vannes@lune.fr' } });
  assert.deepEqual(await archive.emails('https://lune.fr/vannes', { names: ['Lune'] }), ['vannes@lune.fr']);
});

test('archives : un refus arrête tout pour la journée', async (t) => {
  const { archive, asked, block } = await crawl(t, { A: { 'cerf.fr/': 'x' } });
  block();
  await assert.rejects(archive.emails('https://cerf.fr/'), /403/);
  assert.equal(archive.resting, true);
  const before = asked.length;
  await assert.rejects(archive.emails('https://cerf.fr/'), /pause/);
  assert.equal(asked.length, before);
});

test('une adresse ancienne n’est gardée que si son domaine reçoit du courrier', async () => {
  const no = (code) => Promise.reject(Object.assign(new Error(code), { code }));
  const dig = {
    resolveMx: async (d) => ({ 'a1.test': [{ exchange: 'mx.a1.test' }], 'nul.test': [{ exchange: '.' }] })[d] ?? no({ 'mort.test': 'ENOTFOUND', 'panne.test': 'ESERVFAIL' }[d] ?? 'ENODATA'),
    resolve4: async (d) => (d === 'sansmx.test' ? ['1.2.3.4'] : no('ENODATA')),
  };
  const seen = [];
  for (const d of ['a1.test', 'sansmx.test', 'nul.test', 'mort.test', 'panne.test', 'vide.test']) if (await delivers(`x@${d}`, dig)) seen.push(d);
  assert.deepEqual(seen, ['a1.test', 'sansmx.test']);
});

test('base plus ancienne : même nom à côté, ou même téléphone à la même adresse', () => {
  const tel = ['+33299000001'];
  const list = [row('a', { name: 'Le Petit Cerf' }), row('b', { name: 'Zinzolin', phones: tel, address: '4 rue du Puits', lat: 48.651 }), row('c', { name: 'Opposé', optout: true })];
  const old = [
    { name: 'Petit Cerf', lat: 48.6501, lon: -2.02, address: '', phones: [] },
    { name: 'Ancienne Enseigne', lat: 48.6515, lon: -2.02, address: '4, rue du Puits', phones: tel },
    { name: 'Ailleurs', lat: 48.6521, lon: -2.02, address: '9 quai Neuf', phones: tel },
    { name: 'Opposé', lat: 48.65, lon: -2.02, address: '', phones: [] },
  ];
  assert.deepEqual(pairs(list, old).map(([c, o]) => [c.key, o.name]), [['a', 'Petit Cerf'], ['b', 'Ancienne Enseigne']]);
});

test('Snappy : texte, renvois qui se recouvrent, bloc abîmé', () => {
  const text = (s) => Buffer.concat([Buffer.from([(s.length - 1) << 2]), Buffer.from(s)]);
  assert.equal(String(unsnap(Buffer.concat([Buffer.from([10]), text('ab'), Buffer.from([((8 - 1) << 2) | 2, 2, 0])]))), 'ababababab');
  assert.equal(String(unsnap(Buffer.concat([Buffer.from([7]), text('abc'), Buffer.from([1, 3])]))), 'abcabca');
  assert.throws(() => unsnap(Buffer.from([10, 0, 97, 2, 9, 0])), /illisible/);
  assert.throws(() => unsnap(Buffer.from([200, 1, 0, 97]), 50), /grosse/);
});

test('recherche : Foursquare puis les archives complètent la liste', async () => {
  const asked = [];
  const s = new Searches({
    db: openDb(':memory:'), log: quiet, registry: { search: async () => ({ companies: [] }) }, overture: { search: async () => ({ companies: [] }) },
    osm: { search: async () => ({ companies: [row('v', { name: 'Salon Vert' }), row('b', { name: 'Atelier Bleu', website: 'https://bleu.test/', lat: 48.66 }), row('r', { name: 'Caves Rouges', website: 'https://ferme.test/', lat: 48.67 })] }) },
    foursquare: { search: async () => [{ name: 'Salon Vert', lat: 48.65, lon: -2.02, address: '', phones: [], emails: [], website: 'https://vert.test/', links: [] }] },
    archive: { resting: false, emails: async (u) => (asked.push(u), ['contact@bleu.test', 'atelierbleu@gmail.com']) },
    web: {
      visit: async (u) => ({ emails: u.includes('vert') ? ['salon@vert.test'] : [], phones: [], urls: [], form: '', deep: 9, ...(u.includes('ferme') && { closed: true }) }),
      gone: async () => false, discover: async () => null,
    },
  });
  const { id } = s.create({ label: 'x', lat: 48.65, lon: -2.02, country: 'CA', radius: 5000, sections: [] });
  await until(() => s.idle);
  const got = Object.fromEntries(s.companies(id).map((c) => [c.key, c]));
  assert.deepEqual([got.v.emails, got.v.sources], [['salon@vert.test'], ['osm', 'foursquare']]);
  assert.deepEqual(asked, ['https://bleu.test/'], 'jamais pour un site qui refuse les robots');
  assert.equal(s.get(id).status, 'fini');
  // Archives en pause : l'adresse trouvée la première fois n'est pas perdue à l'actualisation, et rien n'est redemandé.
  s.db.prepare("INSERT OR REPLACE INTO sites VALUES('#archive|https://bleu.test/',?,?)").run(Date.now(), JSON.stringify(['atelierbleu@gmail.com']));
  s.archive.resting = true;
  s.again(id);
  await until(() => s.idle);
  assert.equal(asked.length, 1);
  assert.deepEqual(s.companies(id).find((c) => c.key === 'b').emails, got.b.emails);
});

/** Fichier Parquet sans compression : une page par colonne, valeurs à la suite. */
function parquet(cols) {
  const varint = (n) => { const b = []; for (; n > 127; n = Math.floor(n / 128)) b.push((n % 128) | 128); return Buffer.from([...b, n]); };
  const int = (n) => [5, varint(n * 2)];
  const long = (n) => [6, varint(n * 2)];
  const bin = (x) => [8, Buffer.concat([varint(Buffer.from(x).length), Buffer.from(x)])];
  const struct = (o) => {
    let last = 0;
    return [12, Buffer.concat([...Object.entries(o).map(([id, [type, data]]) => { const h = Buffer.from([((id - last) << 4) | type]); last = Number(id); return Buffer.concat([h, data]); }), Buffer.from([0])])];
  };
  const list = (l) => [9, Buffer.concat([l.length < 15 ? Buffer.from([(l.length << 4) | l[0][0]]) : Buffer.concat([Buffer.from([0xf0 | l[0][0]]), varint(l.length)]), ...l.map((x) => x[1])])];
  const size = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
  const double = (n) => { const b = Buffer.alloc(8); b.writeDoubleLE(n); return b; };
  let file = Buffer.from('PAR1');
  const n = Object.values(cols)[0].length;
  const chunks = Object.entries(cols).map(([name, cells]) => {
    const real = typeof cells[0] === 'number';
    const values = cells.filter((v) => v !== null);
    const levels = Buffer.concat([varint(Math.ceil(n / 8) * 2 + 1), Buffer.from([cells.reduce((b, v, i) => b | (v === null ? 0 : 1 << i), 0)])]);
    const page = Buffer.concat([size(levels.length), levels, ...values.map((v) => (real ? double(v) : Buffer.concat([size(Buffer.from(v).length), Buffer.from(v)])))]);
    const at = file.length;
    file = Buffer.concat([file, struct({ 1: int(0), 2: int(page.length), 3: int(page.length), 5: struct({ 1: int(n), 2: int(0), 3: int(3), 4: int(3) }) })[1], page]);
    return struct({ 2: long(0), 3: struct({ 1: int(real ? 5 : 6), 2: list([int(0)]), 3: list([bin(name)]), 4: int(0), 5: long(n), 6: long(1), 7: long(file.length - at), 9: long(at), ...(real && { 12: struct({ 5: bin(double(Math.max(...values))), 6: bin(double(Math.min(...values))) }) }) }) });
  });
  const schema = [struct({ 4: bin('schema'), 5: int(chunks.length) }), ...Object.entries(cols).map(([name, c]) => struct({ 1: int(typeof c[0] === 'number' ? 5 : 6), 3: int(1), 4: bin(name) }))];
  const footer = struct({ 1: int(1), 2: list(schema), 3: long(n), 4: list([struct({ 1: list(chunks), 2: long(1), 3: long(n) })]) })[1];
  return Buffer.concat([file, footer, size(footer.length), Buffer.from('PAR1')]);
}

test('Foursquare : lieux ouverts de la zone, index gardé', async (t) => {
  const file = parquet({
    fsq_place_id: ['1', '2', '3'], name: ['Café Olé', 'Fermé', 'Loin'], latitude: [48.65, 48.65, 48.7], longitude: [-2.02, -2.02, -2.02], address: ['1 rue A', null, null], country: ['FR', 'FR', 'FR'],
    date_closed: [null, '2024-01-01', null], tel: ['02 99 00 00 01', null, null], website: ['http://ole.test', null, null], email: ['ole@orange.fr', null, null], facebook_id: ['123456', null, null], instagram: ['ole.cafe', null, null],
  });
  const reads = [];
  const s = http.createServer((q, r) => {
    reads.push(q.url);
    const [, a, b] = q.headers.range.match(/bytes=(\d*)-(\d*)/);
    r.writeHead(206).end(a ? file.subarray(Number(a), Number(b) + 1) : file.subarray(-Number(b)));
  });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const cache = fs.mkdtempSync(path.join(os.tmpdir(), 'knk-'));
  t.after(() => (s.closeAllConnections(), s.close(), fs.rmSync(cache, { recursive: true })));
  const f = new Foursquare({ base: `http://127.0.0.1:${s.address().port}/`, areas: [[10, 10, 20, 20], [-3, 48, -2, 49]], cache, agent: 'test' });
  const [c, ...rest] = await f.search({ lat: 48.65, lon: -2.02, radius: 300 });
  assert.deepEqual([rest.length, c.name, c.phones, c.emails, c.website, c.links.map((l) => l.url)], [0, 'Café Olé', ['+33299000001'], ['ole@orange.fr'], 'http://ole.test/', ['https://www.facebook.com/123456', 'https://www.instagram.com/ole.cafe/']]);
  assert.deepEqual([...new Set(reads)], ['/1.parquet']);
  const before = reads.length;
  await f.search({ lat: 48.65, lon: -2.02, radius: 300 });
  assert.equal(reads.length - before, 1);
  assert.deepEqual(await f.search({ lat: 0, lon: 0, radius: 300 }), []);
});

test('adresses de services juridiques ou techniques : écartées', () => {
  for (const e of ['dpd@ville.test', 'dpolune@lune.test', 'infolegale@lune.test', 'accessibilite.france@lune.test', 'tech@lune.test', 'migration@lune.test']) assert.ok(ROLE.test(e), e);
  for (const e of ['contact@lune.test', 'techno.pain@lune.test', 'lea.dupontel@lune.test', 'boutique@lune.test']) assert.ok(!ROLE.test(e), e);
});

test('une voisine de même téléphone ou de même société prête son e-mail', () => {
  const tel = ['+33299000001'];
  const siret = (n) => `12345678900${n}`;
  const mail = ['contact@cabinet.test'];
  const pick = (list) => lenders(list).map(([c, o]) => [c.key, o.key]);
  const me = row('moi', { name: 'Moi', phones: tel });
  assert.deepEqual(pick([me, row('loin', { name: 'Loin', phones: tel, emails: mail, lat: 48.653 }), row('pres', { name: 'Près', phones: tel, emails: mail, lat: 48.651 })]), [['moi', 'pres']]);
  assert.deepEqual(pick([me, row('ailleurs', { name: 'Ailleurs', phones: tel, emails: mail, lat: 48.7 })]), []);
  assert.deepEqual(pick([me, row('refus', { name: 'Refus', phones: tel, emails: mail, optout: true })]), []);
  assert.deepEqual(pick([me, ...[1, 2, 3, 4, 5].map((n) => row(`s${n}`, { name: `S${n}`, phones: tel, emails: mail }))]), [], 'un standard ne compte pas');
  assert.deepEqual(pick([row('cher', { name: 'Cher', phones: ['+33800000001'] }), row('b', { name: 'B', phones: ['+33800000001'], emails: mail })]), []);
  const firm = (n) => [row('x', { name: 'X', siret: siret('001') }), ...Array.from({ length: n }, (_, i) => row(`y${i}`, { name: `Y${i}`, siret: siret(`00${i + 2}`), emails: mail }))];
  assert.deepEqual(pick(firm(2)), [['x', 'y0']]);
  assert.deepEqual(pick(firm(3)), [], 'un réseau ne compte pas');
});

test('recherche : e-mail partagé signalé, puis rendu quand l’entreprise a le sien', async () => {
  const phones = ['+33299000001'];
  const s = new Searches({
    db: openDb(':memory:'), log: quiet, registry: { search: async () => ({ companies: [] }) }, overture: { search: async () => ({ companies: [] }) },
    osm: { search: async () => ({ companies: [row('a', { name: 'Boutique Verte', phones }), row('b', { name: 'Atelier Bleu', phones, emails: ['bleu@gmail.com'], lat: 48.652 })] }) },
    web: { visit: async () => null, gone: async () => false, discover: async () => null },
  });
  const { id } = s.create({ label: 'x', lat: 48.65, lon: -2.02, country: 'FR', radius: 5000, sections: [] });
  await until(() => s.idle);
  const get = () => s.companies(id).find((c) => c.key === 'a');
  assert.deepEqual([get().emails, get().via], [['bleu@gmail.com'], { name: 'Atelier Bleu', emails: ['bleu@gmail.com'] }]);
  assert.match(toCsv([get()]), /;bleu@gmail\.com;Atelier Bleu;/);
  s.import(id, clean([{ name: 'Boutique Verte', phones: ['02 99 00 00 01'], emails: ['verte@gmail.com'], lat: '48.65', lon: '-2.02' }]));
  await until(() => s.idle);
  assert.deepEqual([get().emails, get().via], [['verte@gmail.com'], undefined]);
});

test('Acceslibre : zone, pages, et site donné aux seuls commerces qui n’en ont pas', async (t) => {
  const asked = [];
  const at = await fake(t, (u) => {
    asked.push(u);
    const n = u.searchParams.get('page') === '1' ? 200 : 1;
    return Buffer.from(JSON.stringify({ data: Array.from({ length: n }, (_, i) => ({ name: `Lieu ${i}`, numero: '3', voie: 'rue du Puits', site_internet: i ? '' : 'https://lieu.test', latitude: 48.65, longitude: -2.02 })) }));
  });
  const rows = await new Access({ base: `${at}/`, agent: 'test' }).search({ lat: 48.65, lon: -2.02, radius: 1110 });
  assert.equal(asked.length, 2);
  assert.deepEqual(['latitude__greater', 'latitude__less'].map((k) => asked[0].searchParams.get(k)), ['48.64000', '48.66000']);
  assert.deepEqual(rows[0], { name: 'Lieu 0', address: '3 rue du Puits', lat: 48.65, lon: -2.02, phones: [], website: 'https://lieu.test' });
  assert.equal(rows.length, 2);

  const seen = [];
  const s = new Searches({
    db: openDb(':memory:'), log: quiet, registry: { search: async () => ({ companies: [] }) }, overture: { search: async () => ({ companies: [] }) },
    osm: { search: async () => ({ companies: [row('v', { name: 'Salon Vert' }), row('b', { name: 'Atelier Bleu', website: 'https://bleu.test/', lat: 48.66 })] }) },
    access: { search: async () => [{ name: 'SALON VERT', lat: 48.65, lon: -2.02, address: '', phones: [], website: 'https://vert.test/' }, { name: 'Atelier Bleu', lat: 48.66, lon: -2.02, address: '', phones: [], website: 'https://autre.test/' }] },
    web: { visit: async (u) => (seen.push(u), { emails: [`a@${new URL(u).hostname}`, 'x@almapay.com'], phones: [], urls: [], form: '' }), gone: async () => false, discover: async () => null },
  });
  const { id } = s.create({ label: 'x', lat: 48.65, lon: -2.02, country: 'FR', radius: 5000, sections: [] });
  await until(() => s.idle);
  assert.deepEqual(seen.sort(), ['https://bleu.test/', 'https://vert.test/']);
  assert.deepEqual(s.companies(id).map((c) => c.emails).sort(), [['a@bleu.test'], ['a@vert.test']]);
});
