// Filtres de la liste, communs à l'écran et à l'export.
export const SECTIONS = {
  A: 'Agriculture et pêche', B: 'Industries extractives', C: 'Industrie et fabrication', D: 'Énergie', E: 'Eau et déchets', F: 'Bâtiment', G: 'Commerce et garages',
  H: 'Transport et logistique', I: 'Hôtels et restaurants', J: 'Informatique et médias', K: 'Banque et assurance', L: 'Immobilier', M: 'Conseil et professions libérales',
  N: 'Services aux entreprises', O: 'Administration', P: 'Enseignement', Q: 'Santé et social', R: 'Loisirs et culture', S: 'Services aux particuliers', T: 'Ménages employeurs', U: 'Organisations internationales',
};

const fold = (s) => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** f : { q, section, contact, staff, optout } */
export function filter(list, f) {
  const terms = fold(f.q).split(/\s+/).filter(Boolean);
  return list.filter((c) => {
    if (f.section && c.section !== f.section) return false;
    if (!f.optout && c.optout) return false;
    if (f.contact && !c.phone && !c.email && !c.website) return false;
    if (f.staff && (!c.headcount || c.headcount === 'Aucun salarié')) return false;
    if (!terms.length) return true;
    const text = fold([c.name, c.legal, c.activity, c.address, c.postcode, c.city, c.siret, c.naf].join(' '));
    return terms.every((t) => text.includes(t));
  });
}
