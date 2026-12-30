// OpenStreetMap par Overpass : le monde entier, avec téléphones et sites quand ils sont renseignés.
import { OSM_FILTERS, osmActivity } from '../activity.mjs';
import { NONE, add } from '../contact.mjs';
import { distance } from '../geo.mjs';
import { getJson } from '../net.mjs';

const LIMIT = 40_000;

export class Osm {
  constructor({ servers = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter'], agent, wait = 4000 } = {}) {
    Object.assign(this, { servers, agent, wait });
  }

  async search({ lat, lon, radius, margin = 0, sections, country, signal }) {
    radius += margin; // « margin » : lieux posés juste au-delà, pour les rapprocher des autres bases
    const at = `around:${Math.ceil(radius)},${lat.toFixed(6)},${lon.toFixed(6)}`;
    const query = `[out:json][timeout:120];(${OSM_FILTERS.map((f) => `nwr(${at})[name]${f};`).join('')});out center tags ${LIMIT};`;
    const data = await this.#ask(query, signal);
    const elements = data.elements ?? [];
    const companies = [];
    for (const el of elements) {
      const c = convert(el, country);
      if (!c) continue;
      const d = distance(lat, lon, c.lat, c.lon);
      if (d > radius || (sections.length && !sections.includes(c.section))) continue;
      companies.push({ ...c, distance: Math.round(d) });
    }
    return { companies, partial: elements.length >= LIMIT };
  }

  /** Autre question à Overpass. Rend les éléments. */
  async ask(query, signal) {
    return (await this.#ask(query, signal)).elements ?? [];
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

const many = (...all) => all.flatMap((s) => String(s ?? '').split(';')).map((s) => s.trim()).filter(Boolean);

function convert(el, country) {
  const t = el.tags ?? {};
  const kind = osmActivity(t);
  const lat = el.lat ?? el.center?.lat;
  const lon = el.lon ?? el.center?.lon;
  if (!kind || !t.name || lat === undefined || lon === undefined) return null;
  const c = {
    key: `osm-${el.type}-${el.id}`, sources: ['osm'], siret: (t['ref:FR:SIRET'] ?? '').replace(/\D/g, ''), siren: '', name: t.name.trim(), legal: t.operator ?? '',
    names: [t.name, t.brand, t.operator, t.official_name].filter(Boolean),
    naf: '', section: kind.section, activity: kind.activity,
    address: [t['addr:housenumber'], t['addr:street'] ?? t['addr:place']].filter(Boolean).join(' '), postcode: t['addr:postcode'] ?? '', city: t['addr:city'] ?? '',
    lat, lon, headcount: '', created: '', head: false, ...NONE, optout: false,
  };
  const g = (k) => [t[k], t[`contact:${k}`]];
  add(c, {
    phones: many(...g('phone'), ...g('mobile')),
    emails: many(...g('email')),
    urls: many(...g('website'), t.url, ...g('facebook').map((v) => social(v, 'facebook.com')), ...g('instagram').map((v) => social(v, 'instagram.com')), ...g('linkedin'), ...g('tiktok'), ...g('youtube')),
  }, country);
  return c;
}

// Le compte est parfois donné seul (« @lecafe »).
const social = (v, host) => (v && !/[/.]/.test(v) ? `https://www.${host}/${v.replace(/^@/, '')}` : v);
