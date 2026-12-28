import { SOURCES, showPhone } from '../public/filters.js';
import { tr } from '../public/i18n.js';

const COLUMNS = [
  ['Nom', 'name'], ['Raison sociale', 'legal'], ['Enseigne probable', (c, t) => (c.unsure ? t('{name} (à vérifier)', { name: c.aka }) : c.aka)], ['Activité', 'activity'], ['Code NAF', 'naf'], ['Adresse', 'address'], ['Code postal', 'postcode'],
  ['Ville', 'city'], ['Distance (m)', 'distance'], ['Téléphone', (c, t, lang) => c.phones.map((p) => showPhone(p, lang)).join(', ')], ['E-mail', (c) => c.emails.join(', ')], ['E-mail partagé avec', (c) => c.via?.name], ['Site', 'website'],
  ['Site disparu', 'oldSite'], ['Page de contact', 'form'], ['Réseaux et annuaires', (c) => c.links.map((l) => l.url).join(' ')], ['Salariés', (c, t) => t(c.headcount)],
  ['Création', 'created'], ['SIRET', 'siret'], ['Latitude', 'lat'], ['Longitude', 'lon'],
  ['Refuse la prospection', (c, t) => (c.optout ? t('oui') : '')],
  ['Sources', (c, t) => c.sources.map((s) => t(SOURCES[s] ?? s)).join(', ')],
];

function cell(v, separator) {
  let s = String(v ?? '');
  // Un tableur exécuterait une cellule qui commence ainsi. Les numéros (+33…) et les nombres restent intacts.
  if (/^[=@\t\r]/.test(s) || (/^[+-]/.test(s) && !/^[+-][\d\s().-]*$/.test(s))) s = `'${s}`;
  return /["\r\n]/.test(s) || s.includes(separator) ? `"${s.replaceAll('"', '""')}"` : s;
}

/** CSV lisible directement par Excel : point-virgule en français, virgule en anglais. */
export function toCsv(list, lang = 'fr') {
  const t = (key, values) => tr(lang, key, values);
  const separator = lang === 'fr' ? ';' : ',';
  const rows = [COLUMNS.map(([k]) => t(k)), ...list.map((c) => COLUMNS.map(([, k]) => (typeof k === 'function' ? k(c, t, lang) : c[k])))];
  return '\uFEFF' + rows.map((r) => r.map((v) => cell(v, separator)).join(separator)).join('\r\n') + '\r\n';
}
