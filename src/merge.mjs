// Rapproche les sources : la première liste fait foi, les suivantes la complètent.
import { add } from './contact.mjs';
import { distance } from './geo.mjs';

const NEAR = 150; // mètres, pour un même nom
const NEAR_PHONE = 300; // mètres, pour un même téléphone
const NEAR_ADDRESS = 400; // mètres, pour une même adresse postale
const CELL = 0.002; // degrés
const NOISE = new Set(['le', 'la', 'les', 'l', 'de', 'du', 'des', 'd', 'et', 'a', 'au', 'aux', 'sarl', 'sas', 'sasu', 'eurl', 'sa', 'sci', 'snc', 'ste', 'societe', 'the', 'inc', 'ltd', 'gmbh']);

const fold = (s) => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/œ/g, 'oe').replace(/&/g, ' et ');

/** Nom réduit à ses mots utiles, sans accents ni forme juridique. */
export const words = (name) => fold(name).split(/[^\p{L}\p{N}]+/u).filter((w) => w && !NOISE.has(w));

/** Même nom, ou l'un contient l'autre en mots entiers et consécutifs. */
export function sameName(a, b) {
  if (!a.length || !b.length) return false;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  const s = short.join(' ');
  if (s === long.join(' ')) return true;
  return s.length >= 6 && ` ${long.join(' ')} `.includes(` ${s} `);
}

const SHORT = {
  r: 'rue', av: 'avenue', ave: 'avenue', bd: 'boulevard', bld: 'boulevard', blvd: 'boulevard', boul: 'boulevard', pl: 'place', rte: 'route', all: 'allee', imp: 'impasse',
  ch: 'chemin', che: 'chemin', q: 'quai', st: 'saint', ste: 'sainte', dr: 'docteur', gal: 'general', mal: 'marechal', pdt: 'president', sq: 'square', crs: 'cours', fg: 'faubourg', fbg: 'faubourg',
};
// Seuls les locaux ouverts au public : une adresse de bureaux ou de domiciliation ne prouve rien.
const FAMILY = { G: 'boutique', I: 'table', S: 'salon', R: 'loisirs', Q: 'soins' };
const NAF_FAMILY = [[/^55/, 'lit'], [/^56\.(10|30)/, 'table'], [/^(47\.[1-7]|45\.[1-4]|10\.7)/, 'boutique'], [/^9[56]/, 'salon'], [/^9[13]/, 'loisirs'], [/^86/, 'soins']];
const BED = /^(Hôtel|Motel|Auberge|Hébergement|Location de vacances|Chambres d’hôtes)$/;

function family(c) {
  if (c.naf) return NAF_FAMILY.find(([re]) => re.test(c.naf))?.[1] ?? '';
  if (BED.test(c.activity)) return 'lit';
  return /^(Boulangerie|Pâtisserie)$/.test(c.activity) ? 'boutique' : FAMILY[c.section] ?? '';
}

/** « 1 Pl. du Guet » et « 1 PLACE DU GUET » donnent la même clé ; '' sans numéro ou sans métier de comptoir. */
export function addressKey(c) {
  const kind = family(c);
  const m = fold(c.address).match(/^\s*(\d+)\s*(bis|ter|quater|[a-d](?=[\s,]))?[\s,]+(.+)$/);
  if (!kind || !m) return '';
  const street = m[3].split(',')[0].split(/[^a-z0-9]+/).map((w) => SHORT[w] ?? w).filter((w) => w && !NOISE.has(w));
  return street.length ? `${kind}|${m[1]}${m[2] ?? ''}|${street.join(' ')}` : '';
}

/** Ajoute les contacts d'un annuaire où chaque ligne porte son SIRET. */
export function bySiret(base, rows) {
  const siret = new Map(base.filter((c) => c.siret).map((c) => [c.siret, c]));
  const siren = new Map();
  for (const c of base) if (c.siren) siren.set(c.siren, siren.has(c.siren) ? null : c);
  for (const r of rows) {
    const c = siret.get(r.siret) ?? siren.get(r.siret.slice(0, 9));
    if (c) add(c, r, 'FR');
  }
}

/** Complète `base` avec `others` et rend la liste réunie. `keep` : faut-il garder un lieu non rapproché ? */
export function join(base, others, keep = () => true) {
  const near = new Map();
  const phones = new Map();
  const sirets = new Map();
  const push = (map, k, v) => (map.has(k) ? map.get(k).push(v) : map.set(k, [v]));
  for (const c of base) {
    push(near, `${Math.floor(c.lat / CELL)},${Math.floor(c.lon / CELL)}`, { c, names: c.names.map(words) });
    for (const p of c.phones) push(phones, p, c);
    if (c.siret) sirets.set(c.siret, c);
  }
  const taken = new Set();
  const link = (c, o, unsure = false) => {
    taken.add(c);
    add(c, { phones: o.phones, emails: o.emails, urls: [o.website, ...o.links.map((l) => l.url)], form: o.form });
    c.sources = [...new Set([...c.sources, ...o.sources])];
    if (!c.names.some((n) => sameName(words(n), words(o.name)))) Object.assign(c, { aka: o.name }, unsure && { unsure });
    if (!c.activity) Object.assign(c, { section: c.section || o.section, activity: o.activity });
    for (const k of ['address', 'postcode', 'city']) c[k] ||= o[k];
  };
  const free = (o, list, max) => {
    let best;
    let far = max + 1;
    for (const c of list ?? []) {
      const d = taken.has(c) ? Infinity : distance(o.lat, o.lon, c.lat, c.lon);
      if (d < far) [best, far] = [c, d];
    }
    return best;
  };

  let left = [];
  for (const o of others) {
    const known = o.siret && sirets.get(o.siret);
    if (known && !taken.has(known)) {
      link(known, o);
      continue;
    }
    const names = o.names.slice(0, 2).map(words);
    const y = Math.floor(o.lat / CELL);
    const x = Math.floor(o.lon / CELL);
    const same = [];
    for (let i = -1; i <= 1; i++) {
      for (let j = -2; j <= 2; j++) {
        for (const r of near.get(`${y + i},${x + j}`) ?? []) if (names.some((n) => r.names.some((m) => sameName(n, m)))) same.push(r.c);
      }
    }
    const c = free(o, same, NEAR) ?? free(o, o.phones.flatMap((p) => phones.get(p) ?? []), NEAR_PHONE);
    if (c) link(c, o);
    else left.push(o);
  }

  // Enseigne et raison sociale différentes : la même adresse suffit quand il n'y a qu'un candidat de chaque côté.
  const here = new Map();
  const there = new Map();
  for (const c of base) if (!taken.has(c)) push(here, addressKey(c), c);
  for (const o of left) push(there, addressKey(o), o);
  left = left.filter((o) => {
    const k = addressKey(o);
    const c = k && here.get(k)?.length === 1 && there.get(k).length === 1 ? free(o, here.get(k), NEAR_ADDRESS) : null;
    if (c) link(c, o, true);
    return !c;
  });
  return [...base, ...left.filter(keep)];
}

const TWIN = 150; // mètres

/** Réunit les fiches d'un même commerce : même nom et même téléphone ou même page web, à quelques pas. */
export function dedupe(list) {
  const seen = new Map();
  const gone = new Set();
  const rank = (c) => (c.siret ? 10 : 0) + c.sources.length;
  for (const c of list) {
    const name = words(c.name).join(' ');
    if (!name) continue;
    const keys = [...c.phones, c.website].filter(Boolean).map((k) => `${name}|${k}`);
    const twin = keys.flatMap((k) => seen.get(k) ?? []).find((o) => !gone.has(o) && !(o.siret && c.siret) && distance(o.lat, o.lon, c.lat, c.lon) <= TWIN);
    let kept = c;
    if (twin) {
      const [a, b] = rank(c) > rank(twin) ? [c, twin] : [twin, c];
      add(a, { phones: b.phones, emails: b.emails, urls: [b.website, ...b.links.map((l) => l.url)], form: b.form });
      a.sources = [...new Set([...a.sources, ...b.sources])];
      if (!a.activity) Object.assign(a, { section: a.section || b.section, activity: b.activity });
      for (const k of ['address', 'postcode', 'city']) a[k] ||= b[k];
      gone.add(b);
      kept = a;
    }
    for (const k of keys) seen.set(k, [...(seen.get(k) ?? []), kept]);
  }
  return gone.size ? list.filter((c) => !gone.has(c)) : list;
}
