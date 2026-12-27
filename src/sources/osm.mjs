// OpenStreetMap par Overpass : le monde entier, avec téléphones et sites quand ils sont renseignés.
import { OSM_FILTERS, osmActivity } from '../activity.mjs';
import { distance } from '../geo.mjs';
import { getJson } from '../net.mjs';

const LIMIT = 40_000;

export class Osm {
  constructor({ servers = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter'], agent, wait = 4000 } = {}) {
    Object.assign(this, { servers, agent, wait });
  }

  async search({ lat, lon, radius, sections, signal }) {
    const at = `around:${Math.ceil(radius)},${lat.toFixed(6)},${lon.toFixed(6)}`;
    const query = `[out:json][timeout:120];(${OSM_FILTERS.map((f) => `nwr(${at})[name]${f};`).join('')});out center tags ${LIMIT};`;
    const data = await this.#ask(query, signal);
    const elements = data.elements ?? [];
    const companies = [];
    for (const el of elements) {
      const c = convert(el);
      if (!c) continue;
      const d = distance(lat, lon, c.lat, c.lon);
      if (d > radius || (sections.length && !sections.includes(c.section))) continue;
      companies.push({ ...c, distance: Math.round(d) });
    }
    return { companies, partial: elements.length >= LIMIT };
  }

  async #ask(query, signal) {
    let error;
    for (let round = 0; round < 2; round++) {
      for (const url of this.servers) {
        try {
          const data = await getJson(url, {
            method: 'POST', body: new URLSearchParams({ data: query }), headers: { 'User-Agent': this.agent },
            signal, timeout: 130_000, tries: 2, wait: this.wait,
          });
          // Overpass signale un dépassement dans une réponse 200, avec une liste tronquée.
          if (/error/i.test(data.remark ?? '')) throw new Error('zone trop grande ou serveur chargé');
          return data;
        } catch (e) {
          signal?.throwIfAborted();
          error = e;
        }
      }
    }
    throw error;
  }
}

const first = (s) => String(s ?? '').split(';')[0].trim();

function website(s) {
  const v = first(s);
  if (!v) return '';
  try {
    const u = new URL(/^https?:\/\//i.test(v) ? v : `https://${v}`);
    return u.hostname.includes('.') ? u.href : '';
  } catch {
    return '';
  }
}

function convert(el) {
  const t = el.tags ?? {};
  const kind = osmActivity(t);
  const lat = el.lat ?? el.center?.lat;
  const lon = el.lon ?? el.center?.lon;
  if (!kind || !t.name || lat === undefined || lon === undefined) return null;
  return {
    key: `osm-${el.type}-${el.id}`, source: 'osm', siret: (t['ref:FR:SIRET'] ?? '').replace(/\D/g, ''), siren: '', name: t.name.trim(), legal: t.operator ?? '',
    names: [t.name, t.brand, t.operator, t.official_name].filter(Boolean),
    naf: '', section: kind.section, activity: kind.activity,
    address: [t['addr:housenumber'], t['addr:street'] ?? t['addr:place']].filter(Boolean).join(' '), postcode: t['addr:postcode'] ?? '', city: t['addr:city'] ?? '',
    lat, lon, headcount: '', created: '', head: false,
    phone: first(t.phone ?? t['contact:phone'] ?? t['contact:mobile']), website: website(t.website ?? t['contact:website'] ?? t.url), email: first(t.email ?? t['contact:email']),
    optout: false,
  };
}
