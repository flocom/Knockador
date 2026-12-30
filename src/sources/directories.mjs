// Annuaires nationaux publiés en un seul gros fichier : lus une fois par mois, seules les lignes avec un e-mail sont gardées.
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip, createGzip, createInflateRaw } from 'node:zlib';
import { csvRows } from '../../public/importer.js';
import { email, phone } from '../contact.mjs';
import { words } from '../merge.mjs';
import { FORMS, explained, flat, plainWords, townOf } from '../names.mjs';
import { getJson, pace } from '../net.mjs';
import { ROLE } from '../web.mjs';
import { unzip } from './domains.mjs';
import { LISTS } from './official.mjs';

const FORMAT = 1;
const LIFE = 30 * 24 * 3600_000;

const VALENCIA = pace(10_000);

export const SOURCES = [
  {
    // Professionnels de santé en accès libre (Agence du Numérique en Santé), licence ouverte.
    name: 'sante', dataset: 'annuaire-sante-extractions-des-donnees-en-libre-acces-des-professionnels-intervenant-dans-le-systeme-de-sante-rpps', file: /personne-activite/, separator: '|', encoding: 'utf-8', sections: 'QG', fit: (c) => c.section === 'Q',
    row: (r) => ({
      siret: r['Numéro SIRET site'], postcode: r['Code postal (coord. structure)'], person: `${r['Prénom d\'exercice']} ${r['Nom d\'exercice']}`, names: [r['Raison sociale site'], r['Enseigne commerciale site']],
      phones: [r['Téléphone (coord. structure)'], r['Téléphone 2 (coord. structure)']], email: r['Adresse e-mail (coord. structure)'],
    }),
  },
  {
    // Diagnostiqueurs immobiliers certifiés (ministère du Logement), licence ouverte.
    name: 'diagnostic', dataset: 'annuaire-des-diagnostiqueurs-immobiliers', file: /diagnostiqueurs/i, separator: ';', encoding: 'latin1', quoted: true, sections: 'M', fit: (c) => c.section === 'M',
    row: (r) => ({ siret: '', postcode: r.CP, person: `${r.Prenom} ${r.Nom}`, names: [r.Societe], phones: [r.Tel1, r.Tel2], email: r.email }),
  },
  {
    // Pharmacies de Pologne (Centrum e-Zdrowia), CC BY 4.0. Les noms de personnes ne sont pas gardés.
    name: 'pl-pharmacies', country: 'PL', separator: '|', encoding: 'utf-8', quoted: true, sections: 'QG', fit: (c) => c.section === 'Q' || /pharma/i.test(c.activity),
    find: async (json) => (await json('https://api.dane.gov.pl/1.4/datasets/1925/resources?per_page=50')).data.map((d) => d.attributes).filter((a) => a.format === 'csv').sort((a, b) => String(b.data_date).localeCompare(String(a.data_date)))[0]?.file_url,
    row: (r) => ({ siret: '', postcode: r.kod_pocztowy, person: '', names: [r.nazwa_apteki], phones: [r.telefon], email: /^aktywn/i.test(r.stan_apteki) ? r.email : '' }),
  },
  {
    // Pharmacies de Lettonie (Zāļu valsts aģentūra), données ouvertes de l'État.
    name: 'lv-pharmacies', country: 'LV', url: 'https://dati.zva.gov.lv/fdu-registrs/export/fdu_register.csv', separator: ',', encoding: 'utf-8', quoted: true, sections: 'QG', fit: (c) => c.section === 'Q' || /pharma/i.test(c.activity),
    row: (r) => ({ siret: '', postcode: String(r.object_zipcode).replace(/^LV-/i, ''), person: '', names: [String(r.object_name).replace(/^SIA\s+"[^"]*"\s*/i, '')], phones: [r.object_phone], email: r.object_email }),
  },
  {
    // Entrepreneurs en construction du Québec (Régie du bâtiment), CC BY 4.0. Les particuliers n'y ont pas d'adresse.
    name: 'qc-batiment', country: 'CA', url: 'https://www.donneesquebec.ca/recherche/dataset/755b45d6-7aee-46df-a216-748a0191c79f/resource/32f6ec46-85fd-45e9-945b-965d9235840a/download/rdl01_extractiondonneesouvertes.zip', zip: true, separator: ',', encoding: 'utf-8', sections: 'FMNG', fit: () => true,
    where: (p) => [...p].some((x) => /^[GHJ]\d/i.test(x)),
    row: (r) => ({ siret: '', postcode: r.Adresse?.toUpperCase().match(/([A-Z]\d[A-Z]) ?(\d[A-Z]\d)\W*$/)?.slice(1).join('') ?? '', person: '', names: [r["Nom de l'intervenant"], r['Autre nom']], phones: [r['Numéro de téléphone']], email: /physique/i.test(r['Statut juridique']) ? '' : r.Courriel }),
  },
  // Tourisme de la Communauté valencienne (Generalitat Valenciana), CC BY 4.0. Un fichier toutes les 10 secondes, comme son robots.txt le demande.
  ...[
    ['agences', '61644465-0612-467c-9c81-63e5e8ce1180/resource/23e56d9e-d31b-4f28-8f5f-3ce45dccdf31/download/lista-de-agencias-de-viajes.csv'], ['campings', 'aef08ab5-c480-46aa-a99b-8d4ab7a1e49e/resource/fd47e816-1c56-49fa-a931-0d64756be3e2/download/lista-de-campings.csv'],
    ['hotels', '247d0314-ecb0-4d25-a0f3-bd3d977fc911/resource/04795475-2072-404f-8f1d-d75bd963ab2f/download/listarthoteles_19600101.csv', 'latin1'], ['gites', '981cda16-b6a5-428e-920a-729cb153f9b8/resource/6b31800d-f2e8-4e99-ad4d-913aa71ad1dc/download/lista-de-casas-rurales.csv'],
    ['auberges', '7b1766e8-cd5a-41fd-8867-825b0d6a74ce/resource/2ccc33a9-0e63-4bcd-a3af-f5b94c5787d0/download/lista-de-albergues.csv'],
  ].map(([name, file, encoding = 'utf-8']) => ({
    name: `valencia-${name}`, country: 'ES', url: `https://dadesobertes.gva.es/dataset/${file}`, turn: VALENCIA, separator: ';', encoding, quoted: true, sections: 'IN', fit: () => true,
    where: (p) => [...p].some((x) => /^(03|12|46)\d{3}$/.test(x)),
    row: (r) => {
      const v = Object.fromEntries(Object.entries(r).map(([k, x]) => [k.toLowerCase(), x]));
      return { siret: '', postcode: v.cp, person: '', names: [v.nombre], phones: [String(v.telefono ?? '').replace(/^\+00 /, '+')], email: /baja/i.test(v.estado) ? '' : v.email };
    },
  })),
  ...LISTS,
];
const MANY = 4; // une adresse sous autant de noms est celle d'un groupe ou d'un office
/** Code postal sans espace ni tiret, pour comparer. */
const code = (p) => String(p ?? '').replace(/[\s-]/g, '').toUpperCase();

export class Directories {
  #loading = new Map();

  constructor({ base = 'https://www.data.gouv.fr/api/1/datasets', cache, agent, sources = SOURCES, wait, log = console, patience = 180_000 } = {}) {
    Object.assign(this, { base, cache, agent, sources, wait, log, patience });
  }

  /** Lignes des annuaires pour ces codes postaux. `late` : un annuaire se télécharge encore. */
  async contacts({ postcodes, sections = [], country = 'FR', signal }) {
    const codes = new Set([...postcodes].map(code));
    const rows = [];
    let late = false;
    await Promise.all(this.sources.filter((s) => (s.country ?? 'FR') === country && (!s.where || s.where(codes))).filter((s) => !sections.length || sections.some((x) => s.sections.includes(x))).map(async (s) => {
      let timer;
      const file = await Promise.race([
        this.#ready(s).catch((e) => (this.log.error(`Annuaire ${s.name} : ${e.message}`), '')),
        new Promise((ok) => (timer = setTimeout(ok, this.patience, null))),
        new Promise((ok) => signal?.addEventListener('abort', () => ok(''), { once: true })),
      ]);
      clearTimeout(timer);
      if (file === null) late = true;
      if (!file) return;
      for await (const line of readline.createInterface({ input: fs.createReadStream(file).pipe(createGunzip()) })) {
        if (codes.has(line.slice(0, line.indexOf('\t')))) rows.push({ ...JSON.parse(line.slice(line.indexOf('\t') + 1)), fit: s.fit, ...(s.country && { abroad: true }) });
      }
    }));
    signal?.throwIfAborted();
    return { rows, late };
  }

  /** Fichier local à jour, téléchargé si besoin. Une panne laisse servir l'ancien. */
  #ready(s) {
    const file = path.join(this.cache, `annuaire-${FORMAT}-${s.name}.gz`);
    const age = Date.now() - (fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0);
    if (age < LIFE) return Promise.resolve(file);
    if (!this.#loading.has(s.name)) {
      this.#loading.set(s.name, this.#download(s, file).catch((e) => {
        if (!fs.existsSync(file)) throw e;
        this.log.error(`Annuaire ${s.name} : ${e.message}`);
        return file;
      }).finally(() => this.#loading.delete(s.name)));
    }
    return this.#loading.get(s.name);
  }

  async #download(s, file) {
    const headers = { 'User-Agent': this.agent };
    const json = (u) => getJson(u, { tries: 2, wait: this.wait, headers });
    const info = s.dataset ? await json(`${this.base}/${s.dataset}/`) : {};
    const url = s.url ?? (await s.find?.(json)) ?? (info.resources ?? []).filter((r) => s.file.test(r.title ?? '')).sort((a, b) => String(b.last_modified).localeCompare(String(a.last_modified)))[0]?.url;
    if (!url) throw new Error('fichier introuvable');
    await s.turn?.();
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(20 * 60_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    fs.mkdirSync(this.cache, { recursive: true, mode: 0o700 });
    const part = `${file}.part`;
    const out = createGzip();
    const written = pipeline(out, fs.createWriteStream(part, { mode: 0o600 }));
    written.catch(() => {}); // attendu plus bas : un disque plein ne doit pas arrêter le serveur
    const seen = new Set();
    const shared = new Set();
    let titles;
    const put = async (cells) => {
      if (!titles) {
        titles = cells.map((t) => t.replace(/^\uFEFF/, '').trim());
        return;
      }
      const r = s.row(Object.fromEntries(titles.map((t, i) => [t, cells[i] ?? ''])));
      const mail = email(r.email);
      const postcode = code(r.postcode);
      if (!mail || /mssante/.test(mail) || (s.quoted && (ROLE.test(mail) || shared.has(mail))) || !(s.country ? /^[A-Z0-9]{4,8}$/ : /^\d{5}$/).test(postcode)) return;
      const line = `${postcode}\t${JSON.stringify({ siret: /^\d{14}$/.test(r.siret) ? r.siret : '', postcode, person: r.person.trim(), names: r.names.filter(Boolean), ...(r.address && { address: r.address.trim() }), phones: [...new Set(r.phones.map((p) => phone(p, s.country ?? 'FR')).filter(Boolean))], email: mail })}\n`;
      if (seen.has(line)) return;
      seen.add(line);
      if (!out.write(line)) await Promise.race([once(out, 'drain'), written]);
    };
    try {
      if (s.quoted) {
        const [head = [], ...lines] = csvRows(new TextDecoder(s.encoding).decode(await res.arrayBuffer()), s.separator);
        await put(head);
        const names = new Map();
        for (const cells of lines) {
          const r = s.row(Object.fromEntries(titles.map((t, i) => [t, cells[i] ?? ''])));
          const mail = email(r.email);
          if (mail) names.set(mail, (names.get(mail) ?? new Set()).add(words(r.names.find(Boolean) ?? r.person).join(' ')));
        }
        for (const [mail, all] of names) if (all.size >= MANY) shared.add(mail);
        for (const cells of lines) await put(cells);
      }
      if (!s.quoted) {
        const raw = Readable.fromWeb(res.body);
        const input = s.zip ? createInflateRaw() : raw;
        const flow = s.zip ? pipeline(raw, unzip(), input) : null;
        flow?.catch(() => {});
        for await (const line of readline.createInterface({ input, crlfDelay: Infinity })) {
          if (titles && !line.includes('@')) continue;
          if (s.zip) for (const cells of csvRows(line, s.separator)) await put(cells);
          else await put(line.split(s.separator).map((x) => x.replace(/^"|"$/g, '')));
        }
        await flow;
      }
      out.end();
      await written;
      if (!seen.size) throw new Error('aucune adresse dans le fichier');
      fs.renameSync(part, file);
    } catch (e) {
      out.destroy();
      fs.rmSync(part, { force: true });
      throw e;
    }
    return file;
  }
}

const FEW = 3; // au-delà, l'établissement est partagé (clinique, hôpital) : aucune adresse n'est la sienne

/** E-mails de ces annuaires pour une entreprise : même SIRET, même téléphone, ou même nom et même code postal. */
const bare = (n) => words(n, 'XX').filter((w) => !FORMS.has(w)); // « SELARL Pharmacie du Port » est la « Pharmacie du Port »

/** « Apteka » ou « Restaurant Bergen » : tout confrère du quartier peut porter ce nom. */
const common = (r, c) => {
  const known = new Set([...plainWords('XX'), ...townOf(c).split(' '), townOf(c).replace(/ /g, '')].filter(Boolean));
  return r.firms.every((n) => n.split(' ').every((w) => /^\d+$/.test(w) || explained(w, known)));
};

export function matcher(rows) {
  const by = { siret: new Map(), phone: new Map(), postcode: new Map() };
  const put = (map, k, r) => k && (map.has(k) ? map.get(k).push(r) : map.set(k, [r]));
  for (const row of rows) {
    const r = { ...row, who: words(row.person), firms: row.names.map((n) => bare(n).join(' ')).filter((n) => n.length > 3), full: row.names.map((n) => words(n).join(' ')).filter((n) => n.length > 3) };
    put(by.siret, r.siret, r);
    for (const p of r.phones) put(by.phone, p, r);
    put(by.postcode, code(r.postcode), r);
  }
  const mails = (list) => {
    const set = [...new Set((list ?? []).map((r) => r.email))];
    return set.length <= FEW ? set : [];
  };
  return (c) => {
    const names = (c.names ?? [c.name, c.legal, c.aka]).filter(Boolean).map(bare);
    const named = (r) => names.some((n) => r.firms.includes(n.join(' ')) || (r.who.length > 1 && r.who.every((w) => n.includes(w))));
    // En France, la forme compte ici : « SCM Cabinet infirmier » n'est pas n'importe quel « Cabinet infirmier ».
    const whole = (c.names ?? [c.name, c.legal, c.aka]).filter(Boolean).map((n) => words(n));
    const exact = (r) => whole.some((n) => r.full.includes(n.join(' ')) || (r.who.length > 1 && r.who.every((w) => n.includes(w))));
    // Avec le même téléphone, deux mots communs suffisent : nom d'usage, second prénom…
    const akin = (r) => named(r) || names.some((n) => r.who.filter((w) => w.length > 2 && n.includes(w)).length > 1);
    const direct = [...(by.siret.get(c.siret) ?? []), ...c.phones.flatMap((p) => by.phone.get(p) ?? [])];
    // Des confrères partagent souvent un cabinet et son téléphone : le nom départage.
    const own = mails(direct.filter(akin));
    if (own.length) return own;
    const sure = mails(direct.filter((r) => !r.named && (c.siret ? r.siret === c.siret : true)));
    if (sure.length) return sure;
    const near = (by.postcode.get(code(c.postcode)) ?? []).filter((r) => r.fit(c) && (r.abroad ? named(r) && !common(r, c) : exact(r)));
    const at = (x) => flat(String(x.address ?? '').split(',')[0]).split(' ').sort().join(' ');
    const here = near.filter((r) => r.abroad && at(r) && at(r) === at(c));
    // Une chaîne a une boîte par magasin : seulement celle de cette adresse.
    if (here.length) return mails(here);
    // Un remplaçant figure une fois par cabinet, avec l'adresse de chaque confrère : aucune n'est la sienne.
    return near.some((r) => r.chain) || new Set(near.map((r) => r.email)).size > 1 ? [] : near.map((r) => r.email).slice(0, 1);
  };
}
