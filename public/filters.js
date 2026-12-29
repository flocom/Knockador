// Filtres de la liste, communs à l'écran et à l'export.
export const SECTIONS = {
  A: 'Agriculture et pêche', B: 'Industries extractives', C: 'Industrie et fabrication', D: 'Énergie', E: 'Eau et déchets', F: 'Bâtiment', G: 'Commerce et garages',
  H: 'Transport et logistique', I: 'Hôtels et restaurants', J: 'Informatique et médias', K: 'Banque et assurance', L: 'Immobilier', M: 'Conseil et professions libérales',
  N: 'Services aux entreprises', O: 'Administration', P: 'Enseignement', Q: 'Santé et social', R: 'Loisirs et culture', S: 'Services aux particuliers', T: 'Ménages employeurs', U: 'Organisations internationales',
};

export const SOURCES = { registre: 'Registre', osm: 'OpenStreetMap', overture: 'Overture Maps', foursquare: 'Foursquare', region: 'Données régionales', import: 'Fichier importé', main: 'Ajout à la main' };

/** +33299569641 -> 02 99 56 96 41 en français ; les autres gardent leur indicatif. */
export function showPhone(p, lang = 'fr') {
  if (lang !== 'fr' && /^\+33\d{9}$/.test(p)) return p.replace(/^\+33(\d)/, '+33 $1').replace(/(\d\d)(?=(\d\d)*$)/g, ' $1');
  if (/^\+33\d{9}$/.test(p)) return `0${p.slice(3)}`.replace(/(\d\d)(?=\d)/g, '$1 ');
  if (/^\+1\d{10}$/.test(p)) return p.replace(/^\+1(\d{3})(\d{3})(\d{4})$/, '+1 $1 $2 $3');
  if (/^\+41\d{9}$/.test(p)) return p.replace(/^\+41(\d\d)(\d{3})(\d\d)(\d\d)$/, '+41 $1 $2 $3 $4');
  return p;
}

export const reachable = (c) => !!(c.phones.length || c.emails.length || c.links.length || c.form);
const CONTACT = { any: reachable, phone: (c) => c.phones.length, email: (c) => c.emails.length, noemail: (c) => !c.emails.length, form: (c) => !c.emails.length && c.form, facebook: (c) => !c.emails.length && c.links.some((l) => l.name === 'Facebook') };

const fold = (s) => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** f : { q, section, contact (any, phone, email, noemail, form, facebook), nosite, staff, optout } */
export function filter(list, f) {
  const terms = fold(f.q).split(/\s+/).filter(Boolean);
  return list.filter((c) => {
    if (f.section && c.section !== f.section) return false;
    if (!f.optout && c.optout) return false;
    if (CONTACT[f.contact] && !CONTACT[f.contact](c)) return false;
    if (f.nosite && c.website) return false;
    if (f.staff && (!c.headcount || c.headcount === 'Aucun salarié')) return false;
    if (!terms.length) return true;
    const text = fold([c.name, c.legal, c.aka, c.activity, c.address, c.postcode, c.city, c.siret, c.naf].join(' '));
    return terms.every((t) => text.includes(t));
  });
}

/** Lien qui ouvre l'entreprise dans Google Maps. Knockador n'y lit rien : c'est le navigateur qui s'y rend. */
export function mapsLink(c, around = '') {
  const town = [c.postcode, c.city].filter(Boolean).join(' ');
  const name = (!c.unsure && c.aka) || c.name;
  const where = [c.address, town].filter(Boolean).join(', ') || around;
  return `https://www.google.com/maps/search/?${new URLSearchParams({ api: 1, query: [name, where].filter(Boolean).join(', ').slice(0, 300) })}`;
}

/** Recherches toutes prêtes, à ouvrir soi-même : l'adresse figure souvent chez un tiers (annuaire, mairie, association de commerçants). */
export function seekLinks(c, around = '') {
  if (c.optout) return [];
  const name = ((!c.unsure && c.aka) || c.name).replace(/["\s]+/g, ' ').trim().slice(0, 100);
  const town = (c.city || around).replace(/ cedex.*/i, '').slice(0, 100);
  const google = (q) => `https://www.google.com/search?${new URLSearchParams({ q })}`;
  const out = [{ name: 'Son nom et « e-mail »', url: google(`"${name}" ${town} e-mail contact`) }];
  const [p] = c.phones;
  const said = p && showPhone(p).replace(/^\+1 /, ''); // tel qu'il s'écrit dans le pays
  if (p) out.push({ name: 'Son téléphone', url: google(`"${said}" OR "${said.replace(/ /g, '')}" e-mail`) });
  if (!c.links.some((l) => l.name === 'Facebook')) out.push({ name: 'Sa page Facebook', url: google(`site:facebook.com "${name}" ${town}`) });
  return out;
}
