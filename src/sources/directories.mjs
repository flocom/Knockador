// Annuaires nationaux publiés en un seul gros fichier : lus une fois par mois, seules les lignes avec un e-mail sont gardées.
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { Readable } from 'node:stream';
import { createGunzip, createGzip } from 'node:zlib';
import { email, phone } from '../contact.mjs';
import { words } from '../merge.mjs';
import { getJson } from '../net.mjs';

const FORMAT = 1;
const LIFE = 30 * 24 * 3600_000;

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
];

/** Lignes d'un fichier dont les champs peuvent contenir le séparateur ou un retour à la ligne entre guillemets. */
export function* csvRows(text, separator) {
  let row = [];
  let cell = '';
  let inside = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inside) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') cell += text[++i];
      else inside = false;
    } else if (c === '"') inside = true;
    else if (c === separator) {
      row.push(cell);
      cell = '';
    } else if (c === '\n') {
      row.push(cell.replace(/\r$/, ''));
      yield row;
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell || row.length) yield [...row, cell];
}

export class Directories {
  #loading = new Map();

  constructor({ base = 'https://www.data.gouv.fr/api/1/datasets', cache, agent, sources = SOURCES, wait, log = console, patience = 180_000 } = {}) {
    Object.assign(this, { base, cache, agent, sources, wait, log, patience });
  }

  /** Lignes des annuaires pour ces codes postaux. `late` : un annuaire se télécharge encore. */
  async contacts({ postcodes, sections = [], signal }) {
    const rows = [];
    let late = false;
    await Promise.all(this.sources.filter((s) => !sections.length || sections.some((x) => s.sections.includes(x))).map(async (s) => {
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
        if (postcodes.has(line.slice(0, line.indexOf('\t')))) rows.push({ ...JSON.parse(line.slice(line.indexOf('\t') + 1)), fit: s.fit });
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
    const info = await getJson(`${this.base}/${s.dataset}/`, { tries: 2, wait: this.wait, headers });
    const url = (info.resources ?? []).filter((r) => s.file.test(r.title ?? '')).sort((a, b) => String(b.last_modified).localeCompare(String(a.last_modified)))[0]?.url;
    if (!url) throw new Error('fichier introuvable');
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(20 * 60_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    fs.mkdirSync(this.cache, { recursive: true, mode: 0o700 });
    const part = `${file}.part`;
    const out = createGzip();
    const disk = out.pipe(fs.createWriteStream(part, { mode: 0o600 }));
    const seen = new Set();
    let titles;
    const put = async (cells) => {
      if (!titles) {
        titles = cells.map((t) => t.replace(/^\uFEFF/, '').trim());
        return;
      }
      const r = s.row(Object.fromEntries(titles.map((t, i) => [t, cells[i] ?? ''])));
      const mail = email(r.email);
      const postcode = String(r.postcode ?? '').trim();
      if (!mail || /mssante/.test(mail) || !/^\d{5}$/.test(postcode)) return;
      const line = `${postcode}\t${JSON.stringify({ siret: /^\d{14}$/.test(r.siret) ? r.siret : '', postcode, person: r.person.trim(), names: r.names.filter(Boolean), phones: [...new Set(r.phones.map((p) => phone(p, 'FR')).filter(Boolean))], email: mail })}\n`;
      if (seen.has(line)) return;
      seen.add(line);
      if (!out.write(line)) await once(out, 'drain');
    };
    try {
      if (s.quoted) for (const cells of csvRows(new TextDecoder(s.encoding).decode(await res.arrayBuffer()), s.separator)) await put(cells);
      else {
        for await (const line of readline.createInterface({ input: Readable.fromWeb(res.body), crlfDelay: Infinity })) {
          if (!titles || line.includes('@')) await put(line.split(s.separator).map((x) => x.replace(/^"|"$/g, '')));
        }
      }
      out.end();
      await once(disk, 'close');
      if (!seen.size) throw new Error('aucune adresse dans le fichier');
      fs.renameSync(part, file);
    } catch (e) {
      out.destroy();
      disk.destroy();
      fs.rmSync(part, { force: true });
      throw e;
    }
    return file;
  }
}

const FEW = 3; // au-delà, l'établissement est partagé (clinique, hôpital) : aucune adresse n'est la sienne

/** E-mails de ces annuaires pour une entreprise : même SIRET, même téléphone, ou même nom et même code postal. */
export function matcher(rows) {
  const by = { siret: new Map(), phone: new Map(), postcode: new Map() };
  const put = (map, k, r) => k && (map.has(k) ? map.get(k).push(r) : map.set(k, [r]));
  for (const row of rows) {
    const r = { ...row, who: words(row.person), firms: row.names.map((n) => words(n).join(' ')).filter((n) => n.length > 3) };
    put(by.siret, r.siret, r);
    for (const p of r.phones) put(by.phone, p, r);
    put(by.postcode, r.postcode, r);
  }
  const mails = (list) => {
    const set = [...new Set((list ?? []).map((r) => r.email))];
    return set.length <= FEW ? set : [];
  };
  return (c) => {
    const names = (c.names ?? [c.name, c.legal, c.aka]).filter(Boolean).map(words);
    const named = (r) => names.some((n) => r.firms.includes(n.join(' ')) || (r.who.length > 1 && r.who.every((w) => n.includes(w))));
    const direct = [...(by.siret.get(c.siret) ?? []), ...c.phones.flatMap((p) => by.phone.get(p) ?? [])];
    // Des confrères partagent souvent un cabinet et son téléphone : le nom départage.
    const own = mails(direct.filter(named));
    if (own.length) return own;
    const sure = mails(direct.filter((r) => (c.siret ? r.siret === c.siret : true)));
    return sure.length ? sure : mails((by.postcode.get(c.postcode) ?? []).filter((r) => r.fit(c) && named(r)));
  };
}
