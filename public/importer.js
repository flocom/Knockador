// Lit un fichier de contacts (CSV ou JSON) et n'en garde que les colonnes utiles. Sert au navigateur et aux tests.

/** Lignes d'un fichier dont les champs peuvent contenir le séparateur ou un retour à la ligne entre guillemets. */
export function* csvRows(text, separator) {
  let row = [];
  let i = 0;
  while (i < text.length) {
    let cell;
    if (text[i] === '"') {
      cell = '';
      for (i++; ; ) {
        const end = text.indexOf('"', i);
        if (end < 0) {
          cell += text.slice(i);
          i = text.length;
          break;
        }
        cell += text.slice(i, end);
        i = end + 1;
        if (text[i] !== '"') break;
        cell += '"';
        i++;
      }
    }
    let end = i;
    while (end < text.length && text[end] !== separator && text[end] !== '\n') end++;
    cell = (cell ?? '') + text.slice(i, end).replace(/\r$/, '');
    row.push(cell);
    i = end + 1;
    if (text[end] !== separator) {
      yield row;
      row = [];
    } else if (i >= text.length) row.push('');
  }
  if (row.length) yield row;
}

const COLUMNS = {
  name: ['nom', 'name', 'title', 'pagename', 'enseigne', 'company', 'companyname', 'businessname', 'entreprise', 'etablissement', 'raisonsociale', 'legalname'],
  phones: ['telephone', 'telephones', 'phone', 'phones', 'pagephone', 'phonenumber', 'tel', 'mobile', 'portable', 'telephone2'],
  emails: ['email', 'emails', 'pageemail', 'mail', 'courriel', 'emailaddress', 'adresseemail'],
  website: ['site', 'website', 'pagewebsite', 'siteweb', 'siteinternet', 'websiteurl'],
  links: ['reseauxetannuaires', 'socialanddirectories', 'sociallinks', 'pagesocialaccounts', 'facebook', 'facebookurl', 'instagram', 'linkedin', 'pageurl', 'producturl', 'url'],
  siret: ['siret'], address: ['adresse', 'address', 'pageaddress', 'streetaddress', 'fulladdress'], postcode: ['codepostal', 'postcode', 'postalcode', 'zipcode', 'zip', 'cp'], city: ['ville', 'city', 'commune', 'town'],
  lat: ['latitude', 'lat'], lon: ['longitude', 'longtitude', 'lon', 'lng'], activity: ['activite', 'activity', 'category', 'pagecategory', 'categorie'], status: ['status', 'statut'], parts: ['completeaddress'],
};
const MANY = new Set(['phones', 'emails', 'links']);
const plain = (s) => String(s).normalize('NFD').replace(/[^A-Za-z0-9]/g, '').toLowerCase();
const show = (v) => (v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v)).trim();
const list = (s) => s.split(/[,;|\n]+/).map((x) => x.replace(/^[\s"'[\]]+|[\s"'[\]]+$/g, '')).filter(Boolean);

function records(text) {
  const t = text.replace(/^\uFEFF/, '').trim();
  if (/^[[{]/.test(t)) {
    try {
      const v = JSON.parse(t);
      return Array.isArray(v) ? v : [v];
    } catch {
      // Un objet par ligne ; une dernière ligne coupée est laissée de côté.
      return t.split('\n').flatMap((l) => {
        try {
          return [JSON.parse(l)];
        } catch {
          return [];
        }
      });
    }
  }
  const head = t.split('\n', 1)[0];
  const separator = [';', ',', '\t', '|'].sort((a, b) => head.split(b).length - head.split(a).length)[0];
  const rows = csvRows(t, separator);
  const titles = rows.next().value ?? [];
  return Array.from(rows, (r) => Object.fromEntries(titles.map((k, i) => [k, r[i] ?? ''])));
}

/** Entreprises du fichier, avec seulement les colonnes connues. Les établissements fermés sont écartés. */
export function readFile(text) {
  const out = [];
  for (const r of records(text)) {
    if (!r || typeof r !== 'object') continue;
    const by = new Map(Object.entries(r).map(([k, v]) => [plain(k), show(v)]));
    const row = {};
    for (const [key, names] of Object.entries(COLUMNS)) {
      const values = names.map((n) => by.get(n)).filter((v) => v && v !== 'null' && v !== 'None');
      if (key === 'links') row.links = [...new Set(values.flatMap((v) => v.match(/https?:\/\/[^\s"',;|}\]]+/g) ?? []))].slice(0, 12);
      else if (MANY.has(key)) row[key] = [...new Set(values.flatMap(list))].slice(0, 8);
      else row[key] = (values[0] ?? '').slice(0, 300);
    }
    try {
      const p = JSON.parse(row.parts);
      if (p.street) row.address = String(p.street);
      row.postcode ||= String(p.postal_code ?? '');
      row.city ||= String(p.city ?? '');
    } catch {}
    const closed = /perman|définitiv/i.test(row.status);
    delete row.parts;
    delete row.status;
    if (!closed && (row.name || row.siret) && (row.phones.length || row.emails.length || row.website || row.links.length)) out.push(row);
  }
  return out;
}
