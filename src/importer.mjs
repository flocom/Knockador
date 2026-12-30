// Complète une liste avec les lignes d'un fichier importé, et ajoute les entreprises de la zone qui y manquaient.
import { createHash } from 'node:crypto';
import { NONE, add, link, phone, platform } from './contact.mjs';
import { distance } from './geo.mjs';
import { join, sameName, words } from './merge.mjs';

export const MAX_ROWS = 20_000;
const text = (v, max = 300) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const texts = (v, n) => (Array.isArray(v) ? v.slice(0, n).map((x) => text(x)).filter(Boolean) : []);

/** Lignes reçues du navigateur : seules des chaînes courtes sont gardées. */
export const clean = (rows) => rows.slice(0, MAX_ROWS).filter((r) => r && typeof r === 'object').map((r) => ({
  name: text(r.name, 200), siret: text(r.siret).replace(/\s/g, ''), phones: texts(r.phones, 8), emails: texts(r.emails, 8), website: text(r.website), links: texts(r.links, 12),
  address: text(r.address), postcode: text(r.postcode, 12), city: text(r.city, 80), lat: text(r.lat, 25), lon: text(r.lon, 25), activity: text(r.activity, 80),
})).filter((r) => r.name || r.siret);

/** Même page Facebook ou Instagram, quelle que soit l'écriture de l'adresse. */
function profile(url) {
  const name = platform(url);
  if (!name || name === 'Google') return '';
  const u = new URL(url);
  const id = u.searchParams.get('id');
  const path = u.pathname.replace(/\/+$/, '').toLowerCase();
  return id ? `${name}|${id}` : path && path !== '/profile.php' ? `${name}|${path.replace(/^\/(pages|p|people)\/.*?-?(\d{8,})$/, '/$2')}` : '';
}

/** Retient ce qui vient d'un ajout à la main : lui seul peut être retiré. */
export function mark(c, values) {
  const there = new Set([...c.phones, ...c.emails, c.website, ...c.links.map((l) => l.url)]);
  c.mine = [...new Set([...(c.mine ?? []), ...values])].filter((v) => v && there.has(v));
}

export function merge(base, rows, { lat, lon, radius, country }) {
  const keys = new Map(base.map((c) => [c.key, c]));
  const maps = { siret: new Map(), profile: new Map(), phone: new Map(), postcode: new Map() };
  const put = (map, k, c) => k && (map.has(k) ? map.get(k).push(c) : map.set(k, [c]));
  const names = new Map();
  for (const c of base) {
    c.names ??= [c.name, c.legal, c.aka].filter(Boolean);
    names.set(c, c.names.map((n) => words(n)));
    put(maps.siret, c.siret, c);
    for (const l of c.links) put(maps.profile, profile(l.url), c);
    for (const p of c.phones) put(maps.phone, p, c);
    put(maps.postcode, c.postcode, c);
  }
  let completed = 0;
  const others = [];
  let ignored = 0;
  for (const r of rows) {
    const phones = r.phones.map((p) => phone(p, country)).filter(Boolean);
    const urls = [r.website, ...r.links].map(link).filter((u) => u && platform(u) !== 'Google' && (u === link(r.website) || platform(u)));
    const at = r.lat && r.lon ? [Number(r.lat), Number(r.lon)] : [NaN, NaN];
    const far = distance(lat, lon, ...at);
    const w = words(r.name);
    const alike = (c) => names.get(c).some((n) => sameName(n, w));
    const origin = r.source ?? 'import';
    const values = [...phones, ...r.emails, ...urls];
    const same = keys.get(r.key) ?? maps.siret.get(r.siret)?.[0] ?? urls.map((u) => maps.profile.get(profile(u))?.[0]).find(Boolean);
    const postcode = r.postcode || r.address.match(/\b\d{5}\b/)?.[0] || '';
    // Sans position : le même téléphone, ou le même nom dans la même commune, à condition d'être seul.
    const near = Number.isFinite(far) ? null : [phones.flatMap((p) => maps.phone.get(p) ?? []), (maps.postcode.get(postcode) ?? []).filter(alike)].map((l) => [...new Set(l)]).map((l) => (l.length > 1 ? l.filter(alike) : l)).find((l) => l.length === 1)?.[0];
    const c = same ?? near;
    if (c) {
      add(c, { phones, emails: r.emails, urls }, country);
      c.sources = [...new Set([...c.sources, origin])];
      if (origin === 'main') mark(c, values);
      completed++;
    } else if (Number.isFinite(far) && far <= radius + 100 && r.name) {
      const o = {
        key: `imp-${createHash('sha1').update(`${r.name}|${r.lat}|${r.lon}`).digest('hex').slice(0, 14)}`, sources: [origin], siret: /^\d{14}$/.test(r.siret) ? r.siret : '', siren: '', name: r.name, legal: '', names: [r.name], naf: '',
        section: '', activity: r.activity, address: r.address, postcode, city: r.city, lat: at[0], lon: at[1], distance: Math.round(far), headcount: '', created: '', ...NONE,
      };
      add(o, { phones, emails: r.emails, urls }, country);
      if (origin === 'main') mark(o, values);
      others.push(o);
    } else ignored++;
  }
  const wide = [...new Map(others.map((o) => [o.key, o])).values()];
  let outside = 0;
  const out = join(base, wide, (o) => o.distance <= radius || (outside++, false));
  const added = out.length - base.length;
  return { list: out, completed: completed + wide.length - added - outside, added, ignored: ignored + outside };
}
