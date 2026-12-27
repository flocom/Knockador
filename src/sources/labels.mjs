// Annuaires officiels français de professionnels labellisés : ils donnent les contacts avec le SIRET.
import { distance } from '../geo.mjs';
import { getJson, pace } from '../net.mjs';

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
