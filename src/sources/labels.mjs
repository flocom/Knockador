// Annuaires officiels français de professionnels labellisés : ils donnent les contacts avec le SIRET.
import { email, phone } from '../contact.mjs';
import { distance } from '../geo.mjs';
import { getJson, pace } from '../net.mjs';
import { flat, townOf } from '../names.mjs';
import { ROLE } from '../web.mjs';

/** Artisans et bureaux d'études RGE (ADEME). Rend [{ siret, phones, emails, urls }]. */
export class Rge {
  constructor({ base = 'https://data.ademe.fr/data-fair/api/v1/datasets/liste-des-entreprises-rge-2', agent, wait } = {}) {
    Object.assign(this, { base, agent, wait });
  }

  async contacts({ lat, lon, radius, signal }) {
    const out = new Map();
    let url = `${this.base}/lines?${new URLSearchParams({ size: '5000', select: 'siret,telephone,email,site_internet', geo_distance: `${lon},${lat},${Math.ceil(radius)}` })}`;
    for (let i = 0; url && i < 20; i++) {
      const d = await getJson(url, { signal, tries: 2, wait: this.wait, headers: { 'User-Agent': this.agent } });
      for (const r of d.results ?? []) {
        if (r.siret) out.set(String(r.siret), { siret: String(r.siret), phones: [r.telephone], emails: [r.email], urls: [r.site_internet] });
      }
      url = d.results?.length && typeof d.next === 'string' && new URL(d.next).origin === new URL(this.base).origin ? d.next : '';
    }
    return [...out.values()];
  }
}

/** Producteurs, transformateurs et magasins bio (Agence Bio), du plus proche au plus lointain. */
export class Bio {
  constructor({ base = 'https://opendata.agencebio.org/api/gouv/operateurs', agent, wait } = {}) {
    Object.assign(this, { base, agent, wait });
    this.turn = pace(250);
  }

  async contacts({ lat, lon, radius, signal }) {
    const out = [];
    for (let from = 0; from < 3000; from += 100) {
      const d = await getJson(`${this.base}?${new URLSearchParams({ lat, lng: lon, nb: '100', debut: String(from) })}`, { signal, tries: 2, wait: this.wait, turn: this.turn, headers: { 'User-Agent': this.agent } });
      let near = 0;
      for (const o of d.items ?? []) {
        if (!(o.adressesOperateurs ?? []).some((a) => a.lat && distance(lat, lon, a.lat, a.long) <= radius)) continue;
        near++;
        if (o.siret) out.push({ siret: String(o.siret), phones: [o.telephoneCommerciale, o.telephone], emails: [o.email], urls: (o.siteWebs ?? []).filter((s) => s.active !== false).map((s) => s.url) });
      }
      if (!near || (d.items ?? []).length < 100) break;
    }
    return out;
  }
}

/** Écoles, collèges et lycées, privés compris (Éducation nationale). */
export class Schools {
  constructor({ base = 'https://data.education.gouv.fr/api/explore/v2.1/catalog/datasets/fr-en-annuaire-education', agent, wait } = {}) {
    Object.assign(this, { base, agent, wait });
  }

  async contacts({ lat, lon, radius, sections = [], signal }) {
    if (sections.length && !sections.includes('P')) return [];
    const where = `within_distance(position,geom'POINT(${lon} ${lat})',${Math.ceil(radius)}m) and mail is not null and siren_siret is not null`;
    const rows = await getJson(`${this.base}/exports/json?${new URLSearchParams({ select: 'siren_siret,mail,telephone,web', where })}`, { signal, tries: 2, wait: this.wait, headers: { 'User-Agent': this.agent } });
    return rows.map((r) => ({ siret: String(r.siren_siret), phones: [r.telephone], emails: [r.mail], urls: [r.web] }));
  }
}

const parse = (s) => {
  try {
    return JSON.parse(s || '[]');
  } catch {
    return [];
  }
};

/** Services publics : mairies, missions locales, CCAS… (annuaire de l'administration, DILA), par code postal. */
export class Services {
  constructor({ base = 'https://api-lannuaire.service-public.gouv.fr/api/explore/v2.1/catalog/datasets/api-lannuaire-administration', agent, wait } = {}) {
    Object.assign(this, { base, agent, wait });
  }

  async #ask(select, filter, postcodes, signal) {
    const list = [...postcodes].filter((p) => /^\d{5}$/.test(p)).slice(0, 60);
    if (!list.length) return [];
    const where = `${filter} and (${list.map((p) => `adresse like "${p}"`).join(' or ')})`;
    return getJson(`${this.base}/exports/json?${new URLSearchParams({ select, where })}`, { signal, tries: 2, wait: this.wait, headers: { 'User-Agent': this.agent } });
  }

  /** Sites des mairies de ces codes postaux. */
  async halls({ postcodes, signal }) {
    const rows = await this.#ask('site_internet', 'nom like "Mairie*" and site_internet is not null', postcodes, signal);
    return [...new Set(rows.flatMap((r) => parse(r.site_internet).map((x) => x.valeur)).filter(Boolean))];
  }

  async contacts({ postcodes, signal }) {
    const rows = await this.#ask('nom,siret,adresse,adresse_courriel,telephone', 'adresse_courriel is not null', postcodes, signal);
    return rows.map((r) => ({ siret: r.siret ?? '', postcode: parse(r.adresse)[0]?.code_postal ?? '', person: '', names: [String(r.nom ?? '').split(' - ')[0]], phones: parse(r.telephone).map((t) => phone(t.valeur, 'FR')).filter(Boolean), email: email(String(r.adresse_courriel).split(/[;,\s]/)[0]), fit: () => false })).filter((r) => r.email);
  }
}

/** Établissements labellisés par l'État pour l'accueil des touristes : Tourisme et Handicap, Destination d'excellence (licence ouverte). */
export class Tourism {
  constructor({ base = 'https://tabular-api.data.gouv.fr/api/resources', tables = ['6ebbad0e-edd8-460d-acb2-3d73640c80d3', '247634b8-f722-4fd4-9610-d6b3d0d87123'], agent, wait } = {}) {
    Object.assign(this, { base, tables, agent, wait });
  }

  async contacts({ postcodes, signal }) {
    const list = [...postcodes].filter((p) => /^\d{5}$/.test(p)).slice(0, 60);
    if (!list.length) return [];
    const [name, legal, mail, tel, code, right] = ['Nom du professionnel', 'Raison sociale', 'Email de l\'établissement', 'Téléphone', 'Code postal du professionnel', 'Droit d\'utilisation du label'];
    const town = 'Ville';
    const rows = [];
    for (const t of this.tables) {
      for (let page = 1; page <= 10; page++) {
        const query = new URLSearchParams({ [`${code}__in`]: list.join(','), columns: [name, legal, mail, tel, code, town, right].join(','), page_size: '200', page: String(page) });
        const { data = [] } = await getJson(`${this.base}/${t}/data/?${query}`, { signal, tries: 2, wait: this.wait, headers: { 'User-Agent': this.agent } });
        rows.push(...data);
        if (data.length < 200) break;
      }
    }
    const good = rows.filter((r) => r[right] === 'actif').map((r) => ({ siret: '', postcode: String(r[code]), town: flat(r[town]), person: '', names: [r[name], r[legal]].filter(Boolean).map(String), phones: [phone(r[tel], 'FR')].filter(Boolean), email: email(r[mail]) })).filter((r) => r.email && !ROLE.test(r.email));
    // Une même adresse pour plusieurs lieux est celle d'un office ou d'une mairie. Un numéro partagé non plus ne suffit pas : le nom doit y être.
    const uses = Map.groupBy(good, (r) => r.email);
    return good.filter((r) => new Set(uses.get(r.email).map((x) => x.names[0])).size < 4).map((r) => ({ ...r, named: true, fit: (c) => !!r.town && r.town === townOf(c) }));
  }
}

/** Hôtels, campings et résidences classés (Atout France, licence ouverte) : leur site officiel. */
export class Hotels {
  #saved = null;

  constructor({ url = 'https://data.classement.atout-france.fr/static/exportHebergementsClasses/hebergements_classes.csv', agent } = {}) {
    Object.assign(this, { url, agent });
  }

  async contacts({ postcodes, signal }) {
    if (!this.#saved || Date.now() - this.#saved.at > 24 * 3600_000) {
      const limit = AbortSignal.timeout(60_000);
      const res = await fetch(this.url, { headers: { 'User-Agent': this.agent }, signal: signal ? AbortSignal.any([signal, limit]) : limit });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const [head, ...rows] = (await res.text()).replace(/^\uFEFF/, '').split(/\r?\n/).map((l) => l.split(';'));
      const [name, code, site] = ['NOM COMMERCIAL', 'CODE POSTAL', 'SITE INTERNET'].map((t) => head.indexOf(t));
      if (name < 0 || code < 0 || site < 0) throw new Error('fichier illisible');
      this.#saved = { at: Date.now(), rows: rows.filter((r) => r[site]?.length > 4).map((r) => ({ name: r[name], postcode: r[code], url: r[site] })) };
    }
    return this.#saved.rows.filter((r) => postcodes.has(r.postcode));
  }
}

/** Lieux ouverts au public (Acceslibre, licence ouverte) : le site des commerces, donné par leurs exploitants ou des bénévoles. */
export class Access {
  constructor({ base = 'https://tabular-api.data.gouv.fr/api/resources/5b0f44f2-e6ea-4a58-874d-6fe364b40342/data/', agent, wait } = {}) {
    Object.assign(this, { base, agent, wait });
  }

  async search({ lat, lon, radius, signal }) {
    const [y, x] = [radius / 111_000, radius / (111_000 * Math.max(0.1, Math.cos((lat * Math.PI) / 180)))];
    const out = [];
    for (let page = 1; page <= 60; page++) {
      const query = new URLSearchParams({
        latitude__greater: (lat - y).toFixed(5), latitude__less: (lat + y).toFixed(5), longitude__greater: (lon - x).toFixed(5), longitude__less: (lon + x).toFixed(5),
        site_internet__isnotnull: 'true', columns: 'name,numero,voie,site_internet,latitude,longitude', page_size: '200', page: String(page),
      });
      const { data = [] } = await getJson(`${this.base}?${query}`, { signal, tries: 2, wait: this.wait, headers: { 'User-Agent': this.agent } });
      for (const r of data) if (r.name && r.site_internet) out.push({ name: String(r.name), address: [r.numero, r.voie].filter(Boolean).join(' '), lat: Number(r.latitude), lon: Number(r.longitude), phones: [], website: String(r.site_internet) });
      if (data.length < 200) break;
    }
    return out;
  }
}
