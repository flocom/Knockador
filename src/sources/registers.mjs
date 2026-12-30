// Registres nationaux d'entreprises qui publient les coordonnées déclarées, sans compte ni clé.
import { email, phone } from '../contact.mjs';
import { getJson, pace } from '../net.mjs';
import { ROLE } from '../web.mjs';

const DAY = 24 * 3600_000;
const FORM = /\s+(AS|ASA|ANS|DA|NUF|SA|BA|KS|ENK)\b/g;

/**
 * Norvège : registre des unités (Brønnøysundregistrene, licence NLOD). Un appel toutes les 10 secondes, comme son robots.txt le demande.
 * Les entreprises individuelles (ENK) sont laissées de côté : ce sont des personnes, que la loi norvégienne protège de la prospection.
 */
export class Norway {
  #saved = new Map(); // codes postaux -> { at, rows }

  constructor({ base = 'https://data.brreg.no/enhetsregisteret/api', agent, wait, gap = 10_000 } = {}) {
    Object.assign(this, { base, agent, wait });
    this.turn = pace(gap);
  }

  async #list(kind, field, codes, signal) {
    const out = [];
    for (let page = 0; page < 5; page++) {
      const query = new URLSearchParams({ [field]: codes.join(','), size: '1000', page: String(page) });
      const d = await getJson(`${this.base}/${kind}?${query}`, { signal, tries: 2, wait: this.wait, turn: this.turn, timeout: 60_000, headers: { 'User-Agent': this.agent } });
      const rows = d._embedded?.[kind] ?? [];
      out.push(...rows);
      if (rows.length < 1000) break;
    }
    return out;
  }

  async contacts({ postcodes, signal }) {
    const codes = [...postcodes].filter((p) => /^\d{4}$/.test(p)).slice(0, 60).sort();
    if (!codes.length) return [];
    const key = codes.join();
    const old = this.#saved.get(key);
    if (old && Date.now() - old.at < DAY) return old.rows;
    const places = await this.#list('underenheter', 'beliggenhetsadresse.postnummer', codes, signal);
    const parents = new Map((await this.#list('enheter', 'forretningsadresse.postnummer', codes, signal)).map((e) => [e.organisasjonsnummer, e]));
    // Siège hors de la zone, ou au-delà des lignes lues : demandé à part. Sans lui, impossible de savoir si c'est une personne.
    const missing = [...new Set(places.filter((p) => email(p.epostadresse) && !parents.has(p.overordnetEnhet)).map((p) => p.overordnetEnhet).filter(Boolean))].slice(0, 500);
    let whole = true;
    for (let i = 0; whole && i < missing.length; i += 100) {
      const list = await this.#list('enheter', 'organisasjonsnummer', missing.slice(i, i + 100), signal).catch(() => (signal?.throwIfAborted(), (whole = false), []));
      for (const e of list) parents.set(e.organisasjonsnummer, e);
    }
    const size = Map.groupBy(places, (p) => p.overordnetEnhet);
    const spot = (a) => JSON.stringify([a?.postnummer, a?.adresse]).toLowerCase();
    const rows = [];
    for (const p of places) {
      const parent = parents.get(p.overordnetEnhet);
      if (!parent || parent.organisasjonsform?.kode === 'ENK' || parent.konkurs || parent.underAvvikling || p.nedleggelsesdato) continue;
      // L'adresse et le nom de la société servent à l'établissement du siège, pas à chaque magasin d'une chaîne.
      const seat = p.beliggenhetsadresse?.adresse?.length && spot(p.beliggenhetsadresse) === spot(parent.forretningsadresse);
      const mail = email(p.epostadresse) || (seat && p.navn === parent.navn ? email(parent.epostadresse) : '');
      if (!mail || ROLE.test(mail)) continue;
      const phones = [p.telefon, p.mobil].map((n) => phone(n, 'NO')).filter(Boolean);
      rows.push({ siret: '', postcode: p.beliggenhetsadresse?.postnummer ?? '', person: '', address: p.beliggenhetsadresse?.adresse?.join(', ') ?? '', chain: size.get(p.overordnetEnhet).length > 1, names: [...new Set([p.navn, seat && parent.navn].filter(Boolean).map((n) => n.replace(FORM, '')))], phones, email: mail, abroad: true, fit: () => true });
    }
    if (this.#saved.size > 50) this.#saved.clear();
    if (whole) this.#saved.set(key, { at: Date.now(), rows });
    return rows;
  }
}
