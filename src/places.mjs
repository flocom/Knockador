// Recherche d'un lieu dans le monde entier (Photon, données OpenStreetMap).
import { getJson, pace } from './net.mjs';

export class Places {
  #cache = new Map();

  constructor({ base = 'https://photon.komoot.io', agent } = {}) {
    Object.assign(this, { base, agent });
    this.turn = pace(200);
  }

  find(q, lang = 'fr') {
    return this.#get(`/api/?${new URLSearchParams({ q, limit: '6', lang })}`);
  }

  async at(lat, lon, lang = 'fr') {
    return (await this.#get(`/reverse?${new URLSearchParams({ lat: lat.toFixed(6), lon: lon.toFixed(6), lang })}`))[0] ?? null;
  }

  async #get(path) {
    if (this.#cache.has(path)) return this.#cache.get(path);
    const data = await getJson(this.base + path, { timeout: 8000, tries: 2, wait: 500, turn: this.turn, headers: { 'User-Agent': this.agent } });
    const seen = new Set();
    const list = [];
    for (const f of data.features ?? []) {
      const p = f.properties ?? {};
      const line = [p.housenumber, p.street].filter(Boolean).join(' ');
      const town = [p.postcode, p.city ?? (p.type === 'city' ? '' : p.county)].filter(Boolean).join(' ');
      const label = [...new Set([p.name, line, town, p.state, p.country].filter(Boolean))].join(', ');
      if (!label || seen.has(label)) continue;
      seen.add(label);
      list.push({ label, lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0], country: String(p.countrycode ?? '').toUpperCase() });
    }
    if (this.#cache.size > 500) this.#cache.clear();
    this.#cache.set(path, list);
    return list;
  }
}
