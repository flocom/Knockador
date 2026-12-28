// Foursquare OS Places (licence Apache 2.0), copie ouverte de Source Cooperative rangée par zone.
// Édition de février 2025 : elle complète des commerces trouvés ailleurs, elle n'en ajoute pas.
import fs from 'node:fs';
import path from 'node:path';
import { NONE, add } from '../contact.mjs';
import { AREAS } from '../data/foursquare.mjs';
import { distance } from '../geo.mjs';
import { getBytes } from '../net.mjs';
import { footerSize, readColumn, readIndex } from '../parquet.mjs';

const COLUMNS = ['fsq_place_id', 'name', 'latitude', 'longitude', 'address', 'country', 'date_closed', 'tel', 'website', 'email', 'facebook_id', 'instagram'];
const MAX_BLOCKS = 40;

export class Foursquare {
  constructor({ base = 'https://data.source.coop/fused/fsq-os-places/2025-02-06/places/', areas = AREAS, cache, agent, wait } = {}) {
    Object.assign(this, { base, areas, cache, agent, wait });
  }

  /** Lieux encore ouverts autour d'un point, avec leurs contacts. */
  async search({ lat, lon, radius, signal }) {
    const dy = (radius / 111_195) * 1.01 + 1e-4;
    const dx = Math.min(180, dy / Math.max(0.01, Math.cos((lat * Math.PI) / 180)));
    const touch = ([x0, y0, x1, y1]) => y0 <= lat + dy && y1 >= lat - dy && x0 <= lon + dx && x1 >= lon - dx;
    const blocks = [];
    for (const [n, area] of this.areas.entries()) {
      if (!touch(area)) continue;
      for (const b of await this.#blocks(n, signal)) if (touch(b.bbox)) blocks.push({ n, ...b });
    }
    blocks.length = Math.min(blocks.length, MAX_BLOCKS);
    const places = [];
    const work = async () => {
      for (let b; (b = blocks.shift()); ) {
        const buf = await this.#get(b.n, `${b.start}-${b.end - 1}`, signal);
        const col = Object.fromEntries(COLUMNS.map((c) => [c, readColumn(buf, b.start, b.columns[c])]));
        for (let i = 0; i < b.rows; i++) {
          const name = col.name[i]?.trim();
          if (!name || col.date_closed[i] || !(distance(lat, lon, col.latitude[i], col.longitude[i]) <= radius + 150)) continue;
          const c = { key: `fsq-${col.fsq_place_id[i]}`, sources: ['foursquare'], name, address: col.address[i] ?? '', lat: col.latitude[i], lon: col.longitude[i], ...NONE };
          const fb = col.facebook_id[i];
          const ig = col.instagram[i];
          add(c, {
            phones: [col.tel[i]], emails: [col.email[i]],
            urls: [col.website[i], fb && /^\d+$/.test(fb) && `https://www.facebook.com/${fb}`, ig && /^[\w.]+$/.test(ig) && `https://www.instagram.com/${ig}/`],
          }, col.country[i] ?? '');
          places.push(c);
        }
      }
    };
    await Promise.all([work(), work(), work()]);
    return places;
  }

  #get(n, range, signal) {
    return getBytes(`${this.base}${n}.parquet`, { range, signal, wait: this.wait, headers: { 'User-Agent': this.agent } });
  }

  /** Index d'un fichier : cette édition ne change plus, il est gardé pour toujours. */
  async #blocks(n, signal) {
    const file = path.join(this.cache, `foursquare-1-${n}.json`);
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {}
    const size = footerSize(await this.#get(n, '-8', signal));
    if (size > 16 << 20) throw new Error('index Foursquare trop gros');
    const blocks = readIndex((await this.#get(n, `-${size + 8}`, signal)).subarray(0, size), COLUMNS).map((b) => {
      const { latitude: y, longitude: x } = b.columns;
      return { ...b, bbox: [x.min ?? -180, y.min ?? -90, x.max ?? 180, y.max ?? 90] };
    });
    try {
      fs.mkdirSync(this.cache, { recursive: true, mode: 0o700 });
      fs.writeFileSync(`${file}.tmp`, JSON.stringify(blocks), { mode: 0o600 });
      fs.renameSync(`${file}.tmp`, file);
    } catch {} // sans cache, tout marche en plus lent
    return blocks;
  }
}
