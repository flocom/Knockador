// Rapproche les sources : la première liste fait foi, les suivantes la complètent.
import { add } from './contact.mjs';
import { distance } from './geo.mjs';
import { FORMS, PLAIN, STATUS, explained, latin, plainWords, stem, townOf } from './names.mjs';
import { NEARBY, SHAPES, SHARED_PHONE } from './lands.mjs';

const REGIONS = 'alsace aquitaine auvergne bourgogne bretagne centre champagne corse franche comte ile france languedoc limousin lorraine midi pyrenees nord normandie nouvelle occitanie paca picardie poitou charentes provence alpes azur cote rhone savoie touraine anjou vendee atlantique ouest sud est'.split(' ');
const NEAR = 150; // mètres, pour un même nom
const NEAR_PHONE = 300; // mètres, pour un même téléphone
const NEAR_ADDRESS = 400; // mètres, pour une même adresse postale
const CELL = 0.002; // degrés
const NOISE = new Set(['le', 'la', 'les', 'l', 'de', 'du', 'des', 'd', 'et', 'a', 'au', 'aux', 'sarl', 'sas', 'sasu', 'eurl', 'sa', 'sci', 'snc', 'ste', 'societe', 'the', 'and', 'und', ...SHAPES]);

const fold = (s) => latin(s).replace(/\p{M}/gu, '').replace(/&/g, ' et ');

/** Nom réduit à ses mots utiles, sans accents ni forme juridique. */
export const words = (name, country = '') => stem(fold(name).split(/[^\p{L}\p{N}]+/u).filter((w) => w && !NOISE.has(w)), country);

/** Même nom, ou l'un contient l'autre en mots entiers et consécutifs. */
export function sameName(a, b) {
  if (!a.length || !b.length) return false;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  const s = short.join(' ');
  if (s === long.join(' ')) return true;
  if (short.length === long.length && [...short].sort().join(' ') === [...long].sort().join(' ')) return true; // « Dupont Marie », « Marie Dupont »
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

/** « Salaun », le poissonnier du quai, et « Salaun Voyages », deux rues plus loin : autre métier, autre adresse, autre téléphone. */
const stranger = (c, o, thin) => { // thin : un seul mot en commun, au milieu d'autres
  const [at, his] = [street(c), street(o)];
  return !!c.section && !!o.section && c.section !== o.section && !!at && !!his && !sameStreet(at, his) && (thin || (c.phones.length > 0 && o.phones.length > 0)) && !c.phones.some((p) => o.phones.includes(p));
};

/** Complète `base` avec `others` et rend la liste réunie. `keep` : faut-il garder un lieu non rapproché ? */
export function join(base, others, keep = () => true) {
  const near = new Map();
  const phones = new Map();
  const sirets = new Map();
  const push = (map, k, v) => (map.has(k) ? map.get(k).push(v) : map.set(k, [v]));
  for (const c of base) {
    push(near, `${Math.floor(c.lat / CELL)},${Math.floor(c.lon / CELL)}`, { c, names: c.names.map((n) => words(n)) });
    for (const p of c.phones) push(phones, p, c);
    if (c.siret) sirets.set(c.siret, c);
  }
  const taken = new Set();
  const link = (c, o, unsure = false) => {
    taken.add(c);
    add(c, { phones: o.phones, emails: o.emails, urls: [o.website, ...o.links.map((l) => l.url)], form: o.form });
    c.sources = [...new Set([...c.sources, ...o.sources])];
    if (o.mine) c.mine = [...new Set([...(c.mine ?? []), ...o.mine])];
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
    const names = o.names.slice(0, 2).map((n) => words(n));
    const y = Math.floor(o.lat / CELL);
    const x = Math.floor(o.lon / CELL);
    const same = [];
    for (let i = -1; i <= 1; i++) {
      for (let j = -2; j <= 2; j++) {
        for (const r of near.get(`${y + i},${x + j}`) ?? []) {
          const hits = names.flatMap((n) => r.names.filter((m) => sameName(n, m)).map((m) => [n, m]));
          if (hits.length && !stranger(r.c, o, hits.every(([n, m]) => Math.min(n.length, m.length) === 1 && n.length !== m.length))) same.push(r.c);
        }
      }
    }
    const c = free(o, same.filter((x) => x.section && x.section === o.section), NEAR) ?? free(o, same, NEAR) ?? free(o, o.phones.flatMap((p) => phones.get(p) ?? []), NEAR_PHONE);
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

/**
 * Rapproche des fiches d'une base plus ancienne : le même nom à côté, ou le même téléphone à la même adresse.
 * Un commerce a pu en remplacer un autre : l'adresse seule ne prouve rien ici. Rend des paires [fiche, ligne].
 * « all » : avec celles qui refusent la prospection, pour savoir quelles lignes sont déjà connues.
 */
export function pairs(base, rows, strict = false, all = false) {
  const land = strict ? 'XX' : '';
  // « Pharmacie » ou « Balexert » : un nom trop court ou trop commun demande aussi le téléphone ou l'adresse.
  const spot = (x) => street(x) || street({ address: String(x.address ?? '').replace(/^([^,\d]+?)[\s,]+(\d+\s*[a-z]?)(?=$|[\s,])/i, '$2 $1') });
  const safe = (c, list, name, o) => {
    if (!strict) return true;
    const [call, at, his] = [c.phones.some((p) => o.phones.includes(p)), spot(c), spot(o)];
    if (!call && at && his && c.section && o.section && c.section !== o.section && !sameStreet(at, his)) return false; // un homonyme : autre métier, autre adresse
    const known = new Set([...plainWords('XX'), ...townOf(c).split(' '), townOf(c).replace(/ /g, '')].filter(Boolean));
    const plain = (w) => w.every((x) => /^\d+$/.test(x) || explained(x, known));
    const best = list.filter((n) => sameName(n, name)).map((n) => (n.length <= name.length ? n : name));
    if (best.some((w) => !plain(w) && (w.length > 1 || list.some((n) => n.join(' ') === name.join(' '))))) return true;
    if (call || sameStreet(at, his)) return true;
    return best.some((w) => !plain(w)) && !(at && his);
  };
  const cells = new Map();
  const phones = new Map();
  const push = (map, k, v) => (map.has(k) ? map.get(k).push(v) : map.set(k, [v]));
  for (const c of base) {
    push(cells, `${Math.floor(c.lat / CELL)},${Math.floor(c.lon / CELL)}`, { c, names: names(c, land) });
    for (const p of c.phones) push(phones, p, c);
  }
  const out = [];
  const sure = new Set(); // fiches dont une ligne porte le nom
  for (const o of rows) {
    const name = words(o.name, land);
    const [y, x] = [Math.floor(o.lat / CELL), Math.floor(o.lon / CELL)];
    const close = [];
    for (let i = -1; i <= 1; i++) for (let j = -2; j <= 2; j++) for (const r of cells.get(`${y + i},${x + j}`) ?? []) if (r.names.some((n) => sameName(n, name)) && safe(r.c, r.names, name, o)) close.push(r.c);
    const near = (list, max) => list.map((c) => [distance(o.lat, o.lon, c.lat, c.lon), c]).filter(([d]) => d <= max).sort((a, b) => a[0] - b[0])[0]?.[1];
    const named = near(strict ? close.filter((x) => sameStreet(spot(x), spot(o))) : [], NEAR) ?? near(close, NEAR);
    if (named) sure.add(named);
    const c = named ?? near(o.phones.flatMap((p) => phones.get(p) ?? []).filter((x) => distance(o.lat, o.lon, x.lat, x.lon) <= 25 || sameStreet(street(o), street(x))), NEAR_PHONE);
    if (c && (all || !c.optout)) out.push([c, o, !!named]);
  }
  if (!strict || all) return out.map(([c, o]) => [c, o]);
  // Une fiduciaire répond pour plusieurs sociétés : le même numéro sous plusieurs noms, ou une ligne au nom de la fiche à côté, et le téléphone seul ne prouve plus rien.
  const lines = Map.groupBy(rows.flatMap((o) => o.phones.map((p) => [p, words(o.name, land)])), (x) => x[0]);
  const desk = (o) => o.phones.some((p) => lines.get(p).some(([, n]) => !sameName(n, words(o.name, land))));
  // « Sep » et « Boutique SEP » : trop court pour le nom seul, mais le téléphone est le même.
  const within = (c, o) => names(c, land).some((w) => w.every((x) => words(o.name, land).includes(x)));
  return out.filter(([c, o, named]) => named || (!sure.has(c) && (!desk(o) || within(c, o)))).map(([c, o]) => [c, o]);
}

const DESK = 5; // au-delà, le numéro est celui d'un standard ou d'une plateforme
const BRANCHES = 3; // au-delà, c'est un réseau : chaque établissement a sa propre adresse
const CLOSE = 1000; // mètres

/** Même téléphone ou même société à côté : l'entreprise qui répond aussi pour celle qui n'a pas d'e-mail. Rend [[sans e-mail, celle qui en a un]]. */
export function lenders(list) {
  const phones = new Map();
  const firms = new Map();
  const push = (map, k, c) => (map.has(k) ? map.get(k).push(c) : map.set(k, [c]));
  const siren = (c) => (/^\d{14}$/.test(c.siret ?? '') ? c.siret.slice(0, 9) : '');
  for (const c of list) {
    for (const p of c.phones) if (!SHARED_PHONE.test(p)) push(phones, p, c);
    if (siren(c)) push(firms, siren(c), c);
  }
  const out = [];
  for (const c of list) {
    if (c.emails.length || c.optout) continue;
    const group = (all, max) => (all?.length <= max ? all : []);
    const near = (all) => all.filter((o) => o.emails.length && !o.optout).map((o) => [distance(c.lat, c.lon, o.lat, o.lon), o]).filter(([d]) => d <= CLOSE).sort((a, b) => a[0] - b[0])[0]?.[1];
    const o = near(c.phones.flatMap((p) => group(phones.get(p), DESK))) ?? near(group(firms.get(siren(c)), BRANCHES));
    if (o) out.push([c, o]);
  }
  return out;
}

const TWIN = 150; // mètres
const SIDE = 60; // mètres, pour un nom identique sans autre preuve
const WALLS = /^(68\.|64\.|66\.30|70\.10|81\.10|82\.99)/; // murs, holdings, copropriétés : l'activité est ailleurs
const TYPES = new Set([...Object.values(SHORT), 'pl', 'qua']);
const EACH = 40; // au-delà, la clé est trop commune pour comparer chaque fiche

// « Alpha (Suisse) SA » et « Bêta (Suisse) SA » : un pays, une ville ou un métier entre parenthèses n'est pas un second nom.
const LANDS = new Set(['fr', 'en', 'de', 'it', 'es', 'nl', 'pt'].flatMap((l) => {
  const say = new Intl.DisplayNames([l], { type: 'region' });
  return [...NEARBY, 'US'].flatMap((k) => fold(say.of(k)).split(/[^\p{L}]+/u));
}).concat(REGIONS, ['uk', 'usa', 'ue', 'eu', 'europe', 'europa', 'emea', 'international', 'holding', 'group', 'groupe']));
const place = (n, c) => {
  const known = new Set([...plainWords('XX'), ...LANDS, ...townOf(c).split(' ')]);
  return words(n).every((w) => known.has(w) || /^\d+$/.test(w));
};
const names = (c, country = '') => [c.name, c.legal, !c.unsure && c.aka, ...(c.names ?? [])].filter(Boolean).flatMap((n) => [n, ...(n.match(/\(([^()]+)\)/g) ?? []).filter((x) => !place(x, c)), n.replace(/\(.*\)/g, ' ')]).map((n) => words(n, country)).filter((w) => w.length);
const street = (c) => {
  const m = fold(c.address).match(/(?:^|\s)(\d+)\s*(bis|ter|quater|[a-d](?=[\s,]))?[\s,]+([^,\d]+)/);
  if (!m) return '';
  const w = m[3].split(/[^a-z0-9]+/).map((x) => SHORT[x] ?? x).filter((x) => x.length > 1 && !NOISE.has(x) && !TYPES.has(x));
  return w.length ? `${m[1]}${m[2] ?? ''} ${w.join('').replace(/^grand$/, 'grande')}` : '';
};

/** Même numéro, et une rue écrite à deux lettres près (« Poids du Roi », « Poids du Roy »). */
function sameStreet(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  const [[n, s], [m, r]] = [a.split(' '), b.split(' ')];
  if (n !== m || Math.min(s.length, r.length) < 6 || Math.abs(s.length - r.length) > 2 || s.length > 60) return false;
  let row = Array.from({ length: r.length + 1 }, (_, i) => i);
  for (let i = 1; i <= s.length; i++) {
    const next = [i];
    for (let j = 1; j <= r.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (s[i - 1] === r[j - 1] ? 0 : 1));
    row = next;
  }
  return row[r.length] <= 2;
}

/** Le registre connaît une opposition à la prospection : elle vaut aussi pour la fiche d'une carte au même numéro, dans la même rue, sous le même nom. */
export function oppose(list) {
  const kind = (c) => {
    const w = fold(c.address).match(/(?:^|\s)\d+\s*(?:bis|ter|quater|[a-d](?=[\s,]))?[\s,]+([a-z]+)/)?.[1] ?? '';
    return TYPES.has(SHORT[w] ?? w) ? SHORT[w] ?? w : '';
  };
  const against = Map.groupBy(list.filter((c) => c.optout && c.siret && street(c)), street);
  const PLACES = 'marche halles gare port poste eglise cathedrale mairie centre commercial place pont plage parc jardin chateau theatre ville village vieux vieille grand grande petit petite nouveau nouvelle associes angle coin'.split(' ');
  const common = new Set([...PLACES, ...PLAIN, ...FORMS, ...STATUS, ...REGIONS]);
  for (const c of against.size ? list : []) {
    if (c.optout || c.siret) continue;
    const at = street(c);
    const same = (against.get(at) ?? []).some((o) => {
      if (distance(c.lat, c.lon, o.lat, o.lon) > CLOSE || (kind(c) && kind(o) && kind(c) !== kind(o))) return false;
      const skip = new Set([...common, ...townOf(c).split(' '), ...townOf(o).split(' ')]);
      // Le même nom entier, ou ce qui en reste sans métier, lieu ni forme juridique. Le nom de la rue ne prouve rien.
      const own = (x) => names(x).flatMap((w) => [[...w].sort().join(' '), w.filter((y) => !skip.has(y) && !/^\d+$/.test(y)).sort().join('')]).filter((s) => s.length >= 4 && !at.split(' ')[1].includes(s));
      const theirs = new Set(own(o));
      return own(c).some((s) => theirs.has(s));
    });
    if (same) c.optout = true;
  }
  return list;
}

const page = (c) => c.website.replace(/^https?:\/\/(www\.)?/i, '').replace(/[/#?]+$/, '').toLowerCase();

/** Ce que deux fiches ont en commun suffit-il à dire que c'est le même commerce ? */
function twins(a, b) {
  const far = distance(a.c.lat, a.c.lon, b.c.lat, b.c.lon);
  if (far > TWIN) return false;
  const place = sameStreet(a.street, b.street);
  const apart = a.street && b.street && !place;
  const call = a.c.phones.some((p) => b.c.phones.includes(p));
  const online = a.c.emails.some((e) => b.c.emails.includes(e)) || (!!a.page && a.page === b.page);
  const contact = call || online;
  if (call && online && (far <= 25 || place)) return true; // mêmes contacts, au même endroit : un seul commerce à joindre
  const equal = [...a.names].some((n) => b.names.has(n));
  const close = equal || a.list.some((x) => b.list.some((y) => sameName(x, y)));
  const siren = (c) => c.siren || c.siret.slice(0, 9);
  if (a.c.siret && b.c.siret) {
    if (siren(a.c) === siren(b.c)) {
      if (close) return true;
      // Deux services d'un même organisme, chacun avec ses contacts, restent séparés.
      const both = [a.c, b.c].every((c) => c.phones.length || c.emails.length);
      return (place || (far <= 20 && !apart)) && (contact || !both);
    }
    if (equal && (place || (contact && !apart))) return true;
    return close && place && (contact || [a.c, b.c].some((c) => WALLS.test(c.naf ?? '')));
  }
  if (equal) return contact || place || far <= SIDE;
  if (close) return contact || place || (far <= 20 && !apart);
  // Autre nom, mais même numéro de téléphone à la même adresse : ancienne enseigne ou second nom. Un cabinet partagé n'en est pas la preuve.
  const shared = [a.c, b.c].some((c) => /^[QMKL]$/.test(c.section) || WALLS.test(c.naf ?? ''));
  return !shared && contact && (place || (far <= 20 && !apart));
}

/** Réunit les fiches d'un même commerce, en gardant la plus complète. Rend la même liste s'il n'y a rien à réunir. */
export function dedupe(list) {
  const index = new Map();
  const gone = new Set();
  const view = (c) => {
    const all = names(c);
    return { c, list: all, names: new Set(all.map((w) => [...w].sort().join(' '))), street: street(c), page: page(c) };
  };
  const rank = (c) => (c.siret ? 10 : 0) - (WALLS.test(c.naf ?? '') ? 8 : 0) + c.sources.length + (c.phones.length ? 1 : 0) + (c.emails.length ? 1 : 0) + (c.headcount && c.headcount !== 'Aucun salarié' ? 1 : 0);
  const keys = (v) => [...v.names, ...v.c.phones, ...v.c.emails, v.page && `/${v.page}`, v.street && `@${v.street}`, v.c.siret && `#${v.c.siren || v.c.siret.slice(0, 9)}`].filter(Boolean);
  for (const c of list) {
    let v = view(c);
    for (;;) {
      const seen = new Set();
      let twin = null;
      for (const k of keys(v)) {
        for (const o of index.get(k) ?? []) {
          if (gone.has(o.c) || seen.has(o) || o.c === v.c) continue;
          seen.add(o);
          if (twins(v, o)) twin = o;
          if (twin) break;
        }
        if (twin) break;
      }
      if (!twin) break;
      const [a, b] = rank(v.c) > rank(twin.c) ? [v.c, twin.c] : [twin.c, v.c];
      unite(a, b);
      gone.add(b);
      v = view(a); // la fiche réunie peut en rejoindre une troisième
    }
    for (const k of keys(v)) {
      const at = index.get(k) ?? [];
      if (at.length < EACH) index.set(k, [...at.filter((o) => o.c !== v.c && !gone.has(o.c)), v]);
    }
  }
  return gone.size ? list.filter((c) => !gone.has(c)) : list;
}

function unite(a, b) {
  // Une opposition à la prospection vaut pour toute la société, et ses contacts ne passent pas à une autre.
  const same = a.siret && b.siret && (a.siren || a.siret.slice(0, 9)) === (b.siren || b.siret.slice(0, 9));
  if (b.optout && (same || (!a.siret && !b.siret))) a.optout = true;
  if (!b.optout || a.optout) add(a, { phones: b.phones, emails: b.emails, urls: [b.website, ...b.links.map((l) => l.url)], form: b.form });
  a.sources = [...new Set([...a.sources, ...b.sources])];
  if (b.mine) a.mine = [...new Set([...(a.mine ?? []), ...b.mine])];
  if (!a.activity || (WALLS.test(a.naf ?? '') && b.activity && !b.siret)) Object.assign(a, { section: b.section || a.section, activity: b.activity || a.activity });
  for (const k of ['address', 'postcode', 'city']) a[k] ||= b[k];
  if (a.names && b.names) a.names = [...new Set([...a.names, ...b.names])];
  if (!a.aka && ![a.name, a.legal].some((n) => sameName(words(n ?? ''), words(b.name)))) a.aka = b.name;
}
