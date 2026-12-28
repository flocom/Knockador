// Réglages choisis à l'écran. Tout est actif par défaut : rien n'est à régler pour se servir de Knockador.
import { getSetting, setSetting } from './db.mjs';

export const DEFAULTS = { registre: true, osm: true, overture: true, foursquare: true, annuaires: true, sites: true, trouver: true, archives: true, rayon: 1000 };

export function options(db) {
  try {
    return { ...DEFAULTS, ...JSON.parse(getSetting(db, 'options') || '{}') };
  } catch {
    return { ...DEFAULTS };
  }
}

/** Enregistre les réglages connus et bien formés ; ignore le reste. */
export function setOptions(db, values) {
  const next = options(db);
  for (const [k, v] of Object.entries(DEFAULTS)) {
    if (typeof v === 'boolean' && typeof values[k] === 'boolean') next[k] = values[k];
    if (typeof v === 'number' && Number.isInteger(values[k]) && values[k] >= 50 && values[k] <= 50_000) next[k] = values[k];
  }
  setSetting(db, 'options', JSON.stringify(next));
  return next;
}
