// Recherche d'un lieu dans le monde entier (Photon, données OpenStreetMap), avec la Géoplateforme de l'IGN pour la France.
// Si Photon est en panne, Nominatim prend le relais : ses règles interdisent les suggestions pendant la frappe et plus d'un appel par seconde.
import { getJson, pace } from './net.mjs';

export class Places {
  #cache = new Map();
  #down = 0; // Photon ne répond plus : inutile de l'attendre à chaque lettre

  constructor({ base = 'https://photon.komoot.io', france = 'https://data.geopf.fr/geocodage', spare = 'https://nominatim.openstreetmap.org', agent, wait = 500 } = {}) {
    Object.assign(this, { base, france, spare, agent, wait });
    this.slow = pace(this.wait < 100 ? 0 : 1100);
    this.turn = pace(200);
  }

  /** `final` : la personne a validé, ce n'est plus une suggestion pendant la frappe. */
  async find(q, lang = 'fr', final = false) {
    const world = () => this.#get(`/api/?${new URLSearchParams({ q, limit: '6', lang })}`);
    // Un code postal seul : Photon le cherche dans le monde entier et propose souvent un autre pays.
    if (/^\d{5}$/.test(q)) {
      const [here, there] = await Promise.allSettled([this.#french(q, true), world()]);
      const list = [...(here.value ?? []), ...(there.value ?? [])].slice(0, 6);
      if (!list.length && there.reason) throw there.reason;
      return list;
    }
    try {
      return await world();
    } catch (e) {
      const spare = final && (await this.#nominatim(`/search?${new URLSearchParams({ q, limit: '6' })}`, lang).catch(() => null));
      if (spare?.length) return spare;
      const list = await this.#french(q, false).catch(() => []);
      if (list.length || spare) return list; // Nominatim a répondu : le lieu n'existe pas
      throw e;
    }
  }

  /** Communes et adresses françaises. */
  async #french(q, postcode) {
    // Sans chiffre, seules les communes : sinon « Tokyo » mène à la place de Tokyo, à Paris.
    const street = !postcode && /\d/.test(q);
    const d = await getJson(`${this.france}/search?${new URLSearchParams({ q, limit: '8', ...(!street && { type: 'municipality' }) })}`, { timeout: 6000, tries: 1, headers: { 'User-Agent': this.agent } });
    const found = (d.features ?? []).filter((f) => (postcode ? f.properties.postcode === q : f.properties.score > (street ? 0.6 : 0.8)));
    // « Paris » et « Paris 1er Arrondissement » partagent le code 75001 : le second est le bon.
    const districts = found.filter((f) => /arrondissement/i.test(f.properties.label));
    return (postcode && districts.length ? districts : found).map((f) => {
      const p = f.properties;
      const region = String(p.context ?? '').split(', ').pop();
      return { label: [...new Set([p.name, p.city === p.name ? p.postcode : [p.postcode, p.city].filter(Boolean).join(' '), region, 'France'].filter(Boolean))].join(', '), lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0], country: 'FR' };
    });
  }

  async at(lat, lon, lang = 'fr') {
    const here = { lat: lat.toFixed(6), lon: lon.toFixed(6) };
    return (await this.#get(`/reverse?${new URLSearchParams({ ...here, lang })}`).catch(() => this.#nominatim(`/reverse?${new URLSearchParams(here)}`, lang)))[0] ?? null;
  }

  async #nominatim(path, lang) {
    const data = await getJson(`${this.spare}${path}&format=jsonv2&addressdetails=1&accept-language=${lang}`, { timeout: 8000, tries: 1, turn: this.slow, headers: { 'User-Agent': this.agent } });
    return (Array.isArray(data) ? data : [data]).filter((r) => r.lat && r.lon).map((r) => {
      const a = r.address ?? {};
      const town = [a.postcode, a.city ?? a.town ?? a.village ?? a.municipality].filter(Boolean).join(' ');
      return { label: [...new Set([r.name, [a.house_number, a.road].filter(Boolean).join(' '), town, a.state, a.country].filter(Boolean))].join(', '), lat: Number(r.lat), lon: Number(r.lon), country: String(a.country_code ?? '').toUpperCase() };
    });
  }

  async #get(path) {
    if (this.#cache.has(path)) return this.#cache.get(path);
    if (Date.now() < this.#down) throw new Error('connexion impossible');
    const data = await getJson(this.base + path, { timeout: 4000, tries: 2, wait: this.wait, turn: this.turn, headers: { 'User-Agent': this.agent } }).catch((e) => {
      this.#down = Date.now() + this.wait * 60;
      throw e;
    });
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
