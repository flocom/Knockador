// Registre officiel français : API Recherche d'entreprises (sans clé, 7 appels par seconde au plus).
import { HEADCOUNT, nafLabel, nafSection } from '../activity.mjs';
import { distance, split } from '../geo.mjs';
import { NONE } from '../contact.mjs';
import { getJson, pace } from '../net.mjs';

const PER_PAGE = 25;
const CAP = 10_000; // l'API ne rend jamais plus de résultats par question
const SECTIONS = 'ABCDEFGHIJKLMNOPQRSTU'.split('');
const MIN_RADIUS = 60; // mètres : en dessous, redécouper ne sert plus
const WORKERS = 5;

export class Registry {
  constructor({ base = 'https://recherche-entreprises.api.gouv.fr', agent, gap = 170, maxPages = 2400, wait } = {}) {
    Object.assign(this, { base, agent, maxPages, wait });
    this.turn = pace(gap);
  }

  /** Rend { companies, partial }. partial : la zone contient plus que ce qui a été lu. */
  async search({ lat, lon, radius, sections, signal, onProgress = () => {} }) {
    const found = new Map();
    let pages = 0;
    let expected = 0;
    let partial = false;
    const queue = [{ lat, lon, radius, sections }];
    const read = async (job) => {
      pages++;
      const data = await this.#page(job, signal);
      for (const r of data.results ?? []) {
        for (const c of convert(r)) {
          const d = distance(lat, lon, c.lat, c.lon);
          if (d <= radius && (!sections.length || sections.includes(c.section))) found.set(c.key, { ...c, distance: Math.round(d) });
        }
      }
      onProgress(found.size, expected ? Math.min(0.99, pages / expected) : 0);
      return data;
    };
    // Les zones trop denses sont découpées, d'abord par activité, puis en disques plus petits.
    const plan = async (job) => {
      const total = Number((await read({ ...job, page: 1 })).total_results) || 0;
      if (total >= CAP) {
        if (job.sections.length !== 1) {
          return (job.sections.length ? job.sections : SECTIONS).map((s) => ({ ...job, sections: [s] }));
        }
        if (job.radius / 2 >= MIN_RADIUS) return split(job).map((z) => ({ ...job, ...z }));
        partial = true;
      }
      const last = Math.ceil(Math.min(total, CAP) / PER_PAGE);
      expected += last;
      return Array.from({ length: Math.max(0, last - 1) }, (_, i) => ({ ...job, page: i + 2 }));
    };
    await pool(queue, WORKERS, async (job) => {
      if (pages >= this.maxPages) {
        partial = true;
        return [];
      }
      if (!job.page) return plan(job);
      await read(job);
      return [];
    });
    return { companies: [...found.values()], partial };
  }

  #page({ lat, lon, radius, sections, page }, signal) {
    const q = new URLSearchParams({
      lat: lat.toFixed(6), long: lon.toFixed(6), radius: String(Math.min(50, Math.max(0.001, radius / 1000))),
      per_page: String(PER_PAGE), page: String(page), minimal: 'true', include: 'matching_etablissements',
    });
    if (sections.length) q.set('section_activite_principale', sections.join(','));
    return getJson(`${this.base}/near_point?${q}`, { signal, turn: this.turn, headers: { 'User-Agent': this.agent }, ...(this.wait && { wait: this.wait }) });
  }
}

/** Traite une file qui peut s'allonger en cours de route. La première erreur arrête tout. */
async function pool(queue, size, work) {
  let busy = 0;
  await new Promise((resolve, reject) => {
    let failed = false;
    const next = () => {
      if (failed) return;
      if (!queue.length && !busy) return resolve();
      while (busy < size && queue.length) {
        busy++;
        work(queue.shift()).then(
          (more) => {
            busy--;
            for (const job of more) queue.push(job);
            next();
          },
          (e) => {
            failed = true;
            reject(e);
          },
        );
      }
    };
    next();
  });
}

const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

function convert(r) {
  const out = [];
  for (const e of r.matching_etablissements ?? []) {
    const lat = Number(e.latitude);
    const lon = Number(e.longitude);
    if (e.etat_administratif !== 'A' || !e.latitude || !e.longitude || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const naf = e.activite_principale || r.activite_principale || '';
    const legal = clean(r.nom_complet || r.nom_raison_sociale);
    const brand = clean(e.nom_commercial || e.liste_enseignes?.[0]);
    if (!legal && !brand) continue;
    out.push({
      key: e.siret, sources: ['registre'], siret: e.siret, siren: r.siren, name: brand || legal, legal,
      names: [legal, clean(r.nom_raison_sociale), brand, ...(e.liste_enseignes ?? []).map(clean)].filter(Boolean),
      naf, section: nafSection(naf), activity: nafLabel(naf), address: street(e), postcode: clean(e.code_postal), city: clean(e.libelle_commune),
      lat, lon, headcount: HEADCOUNT[e.tranche_effectif_salarie] ?? '', created: clean(e.date_creation || r.date_creation), head: !!e.est_siege,
      ...NONE,
      ...(/^1/.test(r.nature_juridique ?? '') && { person: true }), // entrepreneur individuel
      ...(Number(r.nombre_etablissements_ouverts) > 3 && { network: true }), // l'adresse du siège n'est pas celle de chaque agence
      optout: r.opposition_diffusion_commerciale === true || r.statut_diffusion === 'P' || e.statut_diffusion_etablissement === 'P',
    });
  }
  return out;
}

// « 4 PLACE X 35400 SAINT-MALO » : le code postal et la ville ont leurs propres colonnes.
function street(e) {
  const all = clean(e.adresse);
  const i = e.code_postal ? all.lastIndexOf(` ${e.code_postal} `) : -1;
  return i > 0 ? all.slice(0, i) : all;
}
