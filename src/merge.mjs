// Complète le registre avec les coordonnées d'OpenStreetMap, sans jamais marier deux noms différents.
import { distance } from './geo.mjs';

const NEAR = 150; // mètres
const CELL = 0.002; // degrés, soit au moins 150 m jusqu'à 47° ; les cellules voisines élargies couvrent le reste
const NOISE = new Set(['le', 'la', 'les', 'l', 'de', 'du', 'des', 'd', 'et', 'a', 'au', 'aux', 'sarl', 'sas', 'sasu', 'eurl', 'sa', 'sci', 'snc', 'ste', 'societe']);

/** Nom réduit à ses mots utiles, sans accents ni forme juridique. */
export function words(name) {
  return String(name).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/œ/g, 'oe').replace(/&/g, ' et ')
    .split(/[^a-z0-9]+/).filter((w) => w && !NOISE.has(w));
}

/** Même nom, ou l'un contient l'autre en mots entiers et consécutifs. */
export function sameName(a, b) {
  if (!a.length || !b.length) return false;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  const s = short.join(' ');
  if (s === long.join(' ')) return true;
  return s.length >= 6 && ` ${long.join(' ')} `.includes(` ${s} `);
}

export function merge(registry, osm) {
  const bySiret = new Map(registry.map((c) => [c.siret, c]));
  const grid = new Map();
  const cell = (lat, lon) => [Math.floor(lat / CELL), Math.floor(lon / CELL)];
  for (const c of registry) {
    const k = cell(c.lat, c.lon).join();
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push({ c, names: c.names.map(words) });
  }
  const taken = new Set();
  const extra = [];
  for (const o of osm) {
    let hit = o.siret ? bySiret.get(o.siret) : undefined;
    if (!hit) {
      const names = o.names.slice(0, 2).map(words);
      const [y, x] = cell(o.lat, o.lon);
      let best = NEAR + 1;
      for (let i = -1; i <= 1; i++) {
        for (let j = -2; j <= 2; j++) {
          for (const r of grid.get(`${y + i},${x + j}`) ?? []) {
            if (taken.has(r.c.key)) continue;
            const d = distance(o.lat, o.lon, r.c.lat, r.c.lon);
            if (d < best && names.some((n) => r.names.some((m) => sameName(n, m)))) {
              best = d;
              hit = r.c;
            }
          }
        }
      }
    }
    if (!hit || taken.has(hit.key)) {
      extra.push(o);
      continue;
    }
    taken.add(hit.key);
    for (const k of ['phone', 'website', 'email']) hit[k] ||= o[k];
    hit.source = 'registre+osm';
  }
  return [...registry, ...extra];
}
