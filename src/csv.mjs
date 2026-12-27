const COLUMNS = [
  ['Nom', 'name'], ['Raison sociale', 'legal'], ['Activité', 'activity'], ['Code NAF', 'naf'], ['Adresse', 'address'], ['Code postal', 'postcode'],
  ['Ville', 'city'], ['Distance (m)', 'distance'], ['Téléphone', 'phone'], ['E-mail', 'email'], ['Site', 'website'], ['Salariés', 'headcount'],
  ['Création', 'created'], ['SIRET', 'siret'], ['Latitude', 'lat'], ['Longitude', 'lon'],
  ['Refuse la prospection', (c) => (c.optout ? 'oui' : '')],
  ['Source', (c) => ({ registre: 'Registre', osm: 'OpenStreetMap' })[c.source] ?? 'Registre et OpenStreetMap'],
];

function cell(v) {
  let s = String(v ?? '');
  // Un tableur exécuterait une cellule qui commence ainsi. Les numéros (+33…) et les nombres restent intacts.
  if (/^[=@\t\r]/.test(s) || (/^[+-]/.test(s) && !/^[+-][\d\s().-]*$/.test(s))) s = `'${s}`;
  return /[";\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

/** CSV lisible directement par Excel en français. */
export function toCsv(list) {
  const rows = [COLUMNS.map(([t]) => t), ...list.map((c) => COLUMNS.map(([, k]) => (typeof k === 'function' ? k(c) : c[k])))];
  return '\uFEFF' + rows.map((r) => r.map(cell).join(';')).join('\r\n') + '\r\n';
}
