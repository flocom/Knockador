// Overture Maps : base mondiale et libre de lieux, avec téléphones, e-mails, sites et réseaux.
// Les fichiers pèsent des gigaoctets : seuls les blocs qui touchent la zone sont lus.
import fs from 'node:fs';
import path from 'node:path';
import { NONE, add } from '../contact.mjs';
import { CATEGORIES, NOT_BUSINESS } from '../data/overture.mjs';
import { distance } from '../geo.mjs';
import { getBytes, getJson } from '../net.mjs';
import { footerSize, readColumn, readIndex } from '../parquet.mjs';

const L = '.list.element';
const COLUMNS = [
  'id', 'names.primary', 'basic_category', 'confidence', 'operating_status', `websites${L}`, `emails${L}`, `socials${L}`, `phones${L}`,
  `addresses${L}.freeform`, `addresses${L}.postcode`, `addresses${L}.locality`, `addresses${L}.country`, 'bbox.xmin', 'bbox.ymin',
];
const DAY = 24 * 3600_000;
const FORMAT = 1; // à augmenter si l'index enregistré change de forme
const HOST = 'https://overturemaps-us-west-2.s3.us-west-2.amazonaws.com/';

export class Overture {
  #index = new Map();

  constructor({ catalog = 'https://stac.overturemaps.org', host = HOST, cache, agent, maxBlocks = 60, maxPlaces = 60_000, wait } = {}) {
    Object.assign(this, { catalog, host, cache, agent, maxBlocks, maxPlaces, wait });
  }

  async search({ sections, ...where }) {
    return this.#scan(await this.#files(where.signal), { sections, ...where });
  }

  /** Édition précédente, tant qu'Overture la publie (60 jours) : des fiches et des contacts y figurent encore. */
  async before(where) {
    const saved = this.#read('avant');
    const latest = this.#read('liste')?.release;
    let files = saved && saved.for === latest ? saved.files : null;
    if (!files) {
      const { links = [] } = await this.#get(`${this.catalog}/catalog.json`, where.signal);
      const release = links.filter((l) => l.rel === 'child').map((l) => String(l.href).match(/(\d{4}-\d\d-\d\d\.\d+)\/catalog\.json$/)?.[1]).filter((r) => r && r < latest).sort().at(-1);
      files = release ? await this.#edition(release, where.signal) : [];
      this.#write('avant', { for: latest, files });
    }
    return (await this.#scan(files, { sections: [], ...where })).companies;
  }

  async #scan(list, { lat, lon, radius, margin = 0, sections, signal }) {
    radius += margin;
    const dy = (radius / 111_195) * 1.01 + 1e-4;
    const dx = Math.min(180, dy / Math.max(0.01, Math.cos((lat * Math.PI) / 180)));
    const touch = ([x0, y0, x1, y1]) => y0 <= lat + dy && y1 >= lat - dy && x0 <= lon + dx && x1 >= lon - dx;
    const files = list.filter((f) => touch(f.bbox));
    let blocks = [];
    for (const f of files) {
      for (const b of await this.#blocks(f, signal)) if (touch(b.bbox)) blocks.push({ url: f.url, ...b });
    }
    // Les blocs les plus proches d'abord, au cas où la zone en toucherait trop.
    const far = ({ bbox: [x0, y0, x1, y1] }) => distance(lat, lon, Math.min(y1, Math.max(y0, lat)), Math.min(x1, Math.max(x0, lon)));
    blocks = blocks.map((b) => ({ ...b, far: far(b) })).filter((b) => b.far <= radius).sort((a, b) => a.far - b.far);
    const partial = blocks.length > this.maxBlocks;
    blocks.length = Math.min(blocks.length, this.maxBlocks);
    const companies = [];
    const work = async () => {
      for (let b; (b = blocks.shift()); ) {
        const buf = await getBytes(b.url, { range: `${b.start}-${b.end - 1}`, signal, wait: this.wait, headers: { 'User-Agent': this.agent } });
        const col = Object.fromEntries(COLUMNS.map((c) => [c, readColumn(buf, b.start, b.columns[c])]));
        for (let i = 0; i < b.rows; i++) {
          const d = distance(lat, lon, col['bbox.ymin'][i], col['bbox.xmin'][i]);
          if (d > radius) continue;
          const c = convert(col, i);
          if (c && (!sections.length || sections.includes(c.section))) companies.push({ ...c, distance: Math.round(d) });
        }
      }
    };
    await Promise.all([work(), work(), work()]);
    companies.sort((a, b) => a.distance - b.distance);
    return { companies: companies.slice(0, this.maxPlaces), partial: partial || companies.length > this.maxPlaces };
  }

  #get(url, signal) {
    return getJson(url, { signal, tries: 2, wait: this.wait, headers: { 'User-Agent': this.agent } });
  }

  /** Fichiers de lieux d'une publication. */
  async #edition(release, signal) {
    const home = `${this.catalog}/${release}/places/place/`;
    const { links } = await this.#get(`${home}collection.json`, signal);
    return Promise.all(links.filter((l) => l.rel === 'item').map(async (l) => {
      const item = await this.#get(new URL(l.href, home).href, signal);
      const url = Object.values(item.assets).map((a) => a.href).find((h) => String(h).startsWith(this.host) && h.endsWith('.parquet'));
      if (!url) throw new Error('catalogue Overture illisible');
      return { url, bbox: item.bbox };
    }));
  }

  /** Fichiers de la dernière publication mensuelle. */
  async #files(signal) {
    const saved = this.#read('liste');
    if (saved && Date.now() - saved.at < DAY) return saved.files;
    try {
      const { latest } = await this.#get(`${this.catalog}/catalog.json`, signal);
      if (!/^\d{4}-\d\d-\d\d\.\d+$/.test(latest)) throw new Error('catalogue Overture illisible');
      if (saved?.release === latest) {
        this.#write('liste', { ...saved, at: Date.now() });
        return saved.files;
      }
      const files = await this.#edition(latest, signal);
      this.#clean();
      this.#write('liste', { at: Date.now(), release: latest, files });
      return files;
    } catch (e) {
      signal?.throwIfAborted();
      if (saved) return saved.files; // l'édition précédente reste valable
      throw e;
    }
  }

  async #blocks(file, signal) {
    const name = path.basename(file.url).replace(/[^\w-]/g, '_');
    let blocks = this.#index.get(name) ?? this.#read(name);
    if (!blocks) {
      const get = (range) => getBytes(file.url, { range, signal, wait: this.wait, headers: { 'User-Agent': this.agent } });
      const n = footerSize(await get('-8'));
      if (n > 64 << 20) throw new Error('index Overture trop gros');
      blocks = readIndex((await get(`-${n + 8}`)).subarray(0, n), COLUMNS).map((b) => {
        const x = b.columns['bbox.xmin'];
        const y = b.columns['bbox.ymin'];
        return { ...b, bbox: [x.min ?? -180, y.min ?? -90, x.max ?? 180, y.max ?? 90] };
      });
      this.#write(name, blocks);
    }
    this.#index.set(name, blocks);
    if (this.#index.size > 4) this.#index.delete(this.#index.keys().next().value);
    return blocks;
  }

  #file(name) {
    return path.join(this.cache, `overture-${FORMAT}-${name}.json`);
  }

  #read(name) {
    try {
      return JSON.parse(fs.readFileSync(this.#file(name), 'utf8'));
    } catch {
      return null;
    }
  }

  #write(name, value) {
    try {
      fs.mkdirSync(this.cache, { recursive: true, mode: 0o700 });
      fs.writeFileSync(`${this.#file(name)}.tmp`, JSON.stringify(value), { mode: 0o600 });
      fs.renameSync(`${this.#file(name)}.tmp`, this.#file(name));
    } catch {} // sans cache, tout marche en plus lent
  }

  #clean() {
    this.#index.clear();
    try {
      for (const f of fs.readdirSync(this.cache)) if (f.startsWith('overture-')) fs.rmSync(path.join(this.cache, f), { force: true });
    } catch {}
  }
}

function convert(col, i) {
  const name = col['names.primary'][i]?.trim();
  const category = col.basic_category[i] ?? '';
  if (!name || col.operating_status[i] === 'permanently_closed' || NOT_BUSINESS.test(category)) return null;
  const kind = CATEGORIES.get(category) ?? { section: '', activity: '' };
  const one = (k) => (col[`addresses${L}.${k}`][i]?.[0] ?? '').trim();
  const c = {
    key: `ovt-${col.id[i]}`, sources: ['overture'], siret: '', siren: '', name, legal: '', names: [name], naf: '', ...kind,
    address: one('freeform'), postcode: one('postcode').replace(/^(\d\d) (\d{3})$/, '$1$2'), city: one('locality'),
    lat: col['bbox.ymin'][i], lon: col['bbox.xmin'][i], headcount: '', created: '', head: false, ...NONE, optout: false,
    sure: col.confidence[i] ?? 0,
  };
  add(c, { phones: col[`phones${L}`][i] ?? [], emails: col[`emails${L}`][i] ?? [], urls: [...(col[`websites${L}`][i] ?? []), ...(col[`socials${L}`][i] ?? [])] }, one('country'));
  return c;
}
