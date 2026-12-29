// Base nationale des commerces ouverte (Koumoul, d'après OpenStreetMap) : retrouve une entreprise par son SIREN ou son téléphone, où qu'elle soit en France.
import { email, phone } from '../contact.mjs';
import { getJson, pace } from '../net.mjs';

const SIRENS = 120; // par demande
const PHONES = 60;
const MOST = 10; // demandes de chaque sorte, pour une recherche

export class Banco {
  constructor({ base = 'https://opendata.koumoul.com/data-fair/api/v1/datasets/skhn9yvc0np-8k7n3u9jdng8/lines', agent, gap = 1000, wait } = {}) {
    Object.assign(this, { base, agent, wait, turn: pace(gap) });
  }

  /** Rend { sirens: Map(siren, lignes), phones: Map(téléphone, lignes) }. Ligne : { siret, town, email, website }. */
  async search({ sirens = [], phones = [], signal }) {
    const out = { sirens: new Map(), phones: new Map() };
    const put = (map, key, r) => map.set(key, [...(map.get(key) ?? []), { siret: String(r.siret ?? ''), town: String(r.com_nom ?? ''), email: email(r.email), website: String(r.website ?? '') }]);
    const known = new Set(sirens);
    let failed = null;
    // Une panne arrête les demandes, pas ce qui est déjà reçu.
    const ask = async (qs) => (failed ? [] : this.#ask(qs, signal).catch((e) => {
      signal?.throwIfAborted();
      failed = e;
      return [];
    }));
    for (let i = 0; i < Math.min(sirens.length, SIRENS * MOST); i += SIRENS) {
      const list = sirens.slice(i, i + SIRENS).filter((s) => /^\d{9}$/.test(s));
      for (const r of await ask(`siret:(${list.map((s) => `${s}*`).join(' OR ')}) AND (_exists_:email OR _exists_:website)`)) {
        const siren = String(r.siret ?? '').slice(0, 9);
        if (known.has(siren)) put(out.sirens, siren, r);
      }
    }
    const lines = [...new Set(phones)].filter((p) => /^\+33[1-79]\d{8}$/.test(p));
    for (let i = 0; i < Math.min(lines.length, PHONES * MOST); i += PHONES) {
      const list = new Set(lines.slice(i, i + PHONES));
      const spelled = [...list].flatMap((p) => {
        const pairs = p.slice(4).match(/\d\d/g).join(' ');
        return [`"+33 ${p[3]} ${pairs}"`, `"${p}"`, `"0${p[3]} ${pairs}"`, `"0${p.slice(3)}"`];
      });
      for (const r of await ask(`phone:(${spelled.join(' OR ')}) AND _exists_:website`)) {
        const p = phone(r.phone, 'FR');
        if (list.has(p)) put(out.phones, p, r);
      }
    }
    if (failed && !out.sirens.size && !out.phones.size) throw failed;
    return out;
  }

  async #ask(qs, signal) {
    await this.turn(signal);
    const query = new URLSearchParams({ size: '3000', select: 'name,siret,email,website,phone,com_nom', qs });
    return (await getJson(`${this.base}?${query}`, { signal, tries: 2, wait: this.wait, headers: { 'User-Agent': this.agent } })).results ?? [];
  }
}
