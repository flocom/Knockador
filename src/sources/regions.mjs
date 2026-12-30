// Données touristiques et commerciales publiées par des régions, départements et villes, sur leurs portails Opendatasoft.
// Les offices de tourisme y tiennent à jour les contacts des restaurants, commerces, hébergements et lieux d'activité.
import { createHash } from 'node:crypto';
import { NONE, add, email, phone } from '../contact.mjs';
import { distance } from '../geo.mjs';
import { getJson } from '../net.mjs';
import { ROLE } from '../web.mjs';

const LOIRE = '234400034_070-0';
// Chaque jeu : [nom, secteur, activité]. Sans secteur, il complète des fiches connues mais n'en ajoute pas.
const FEEDS = [
  {
    host: 'data.paysdelaloire.fr', box: [-2.7, 46.2, 1, 48.6], geo: 'localisation',
    sets: [
      ['08_offre-touristique-restaurants-rpdl', 'I', 'Restaurant'], ['11_offre-touristique-activites-rpdl', 'R', 'Loisirs'], ['12_offre-touristique-patrimoineculturel-rpdl'], ['06_offre-touristique-hotels-rpdl', 'I', 'Hôtel'],
      ['04_offre-touristique-hebergements-locatifs-rpdl', 'I', 'Location de vacances'], ['05_offre-touristique-hotelleries-de-plein-air-rpdl', 'I', 'Camping'], ['03_offre-touristique-hebergements-collectifs-rpdl', 'I', 'Hébergement'],
    ].map(([s, ...kind]) => [LOIRE + s, ...kind]),
    name: 'nomoffre', address: 'adresse2', mail: 'commmail', tel: 'commtel', web: 'commweb',
  },
  {
    host: 'tourisme62.opendatasoft.com', box: [1.5, 50, 3.25, 51.05], geo: 'geo_point_2d',
    sets: [['cdt62_commerces_services', 'G', 'Commerce'], ['cdt62_restaurants', 'I', 'Restaurant'], ['cdt62_gastronomie', 'G', 'Commerce'], ['cdt62_artisans', 'C', 'Artisan'], ['cdt62_hebergements', 'I', 'Hébergement'], ['cdt62_patrimoine_culturel']],
    name: 'titre', address: 'adr_etab', mail: 'personne_mel1_etab', tel: 'personne_tel1_etab', web: 'site_web',
  },
  { host: 'data.issy.com', box: [2.22, 48.8, 2.3, 48.85], geo: 'geo_point_2d', sets: [['touslescommercesdissy-les-moulineaux-feuille1', 'G', 'Commerce']], name: 'nom_commerce', address: '', mail: 'courriel', tel: 'telephone', web: 'site_web' },
  { host: 'data.iledefrance.fr', box: [1.4, 48.1, 3.6, 49.3], geo: 'geo', sets: [['produit-en-ile-de-france-les-producteurs']], name: 'nomducompte', address: 'adresse', mail: 'emailetablissement', tel: 'telephonediffuse', web: 'siteinternet' },
  { host: 'data.centrevaldeloire.fr', box: [0, 46.3, 3.2, 49], geo: 'coordonnees_geographiques_lieu', sets: [['base_lieux_culturels_rcvl']], name: 'nom_du_lieu', address: 'adresse_complete', mail: 'courriels', tel: 'telephones', web: 'site_internet_et_autres_liens' },
  // La Baule, Guérande et leurs voisines : lu dans la copie de data.gouv.fr.
  { host: 'tabular-api.data.gouv.fr', table: '4d3bb369-c276-4fc0-82d7-3c91ff93efe3', box: [-2.65, 47.2, -2.2, 47.55], sets: [['Cap Atlantique']], name: 'libelle', address: 'adresse', mail: 'email', tel: 'telephone', web: 'site_web', geo: 'point' },
];
const OFFICE = /touris|mairie|ville-|agglo/i; // l'adresse de l'office qui a rempli la fiche
const MARGIN = 150; // mètres

/** Un champ vaut un texte, une liste, ou une liste écrite dans un texte. */
const values = (v) => (Array.isArray(v) ? v : [v]).flatMap((x) => String(x ?? '').split(/[\s,;|]*[\n;,|]\s*|\s+\/\s+/)).map((s) => s.trim()).filter(Boolean);

export class Regions {
  constructor({ feeds = FEEDS, scheme = 'https', agent, wait, log = console } = {}) {
    Object.assign(this, { feeds, scheme, agent, wait, log });
  }

  async search({ lat, lon, radius, signal }) {
    const [y, x] = [radius / 111_000, radius / (111_000 * Math.max(0.1, Math.cos((lat * Math.PI) / 180)))];
    const near = this.feeds.filter(({ box: [x0, y0, x1, y1] }) => lon + x >= x0 && lon - x <= x1 && lat + y >= y0 && lat - y <= y1);
    const rows = (await Promise.all(near.flatMap((f) => f.sets.map((set) => this.#read(f, ...set, { lat, lon, radius, signal }))))).flat();
    const times = new Map();
    for (const e of rows.flatMap((r) => r.emails)) times.set(e, (times.get(e) ?? 0) + 1);
    // Une adresse sur plusieurs fiches, ou celle d'un office, n'est pas celle du commerce.
    for (const r of rows) r.emails = r.emails.filter((e) => times.get(e) < 4 && (!OFFICE.test(e) || OFFICE.test(r.name)));
    return rows;
  }

  async #read(f, set, ...rest) {
    const { lat, lon, radius, signal } = rest.pop();
    const [section = '', activity = ''] = rest;
    const query = new URLSearchParams({
      select: [f.name, f.address, f.mail, f.tel, f.web, f.geo].filter(Boolean).join(','),
      where: `within_distance(${f.geo},geom'POINT(${lon} ${lat})',${Math.ceil(radius) + MARGIN}m)`,
    });
    try {
      const list = f.table ? await this.#table(f, { lat, lon, radius, signal }) : await getJson(`${this.scheme}://${f.host}/api/explore/v2.1/catalog/datasets/${set}/exports/json?${query}`, { signal, tries: 2, wait: this.wait, headers: { 'User-Agent': this.agent } });
      return list.filter((r) => r[f.name] && r[f.geo]).map((r) => ({
        name: String(r[f.name]).trim(), address: String([r[f.address]].flat()[0] ?? '').trim(), lat: r[f.geo].lat, lon: r[f.geo].lon, links: [], section, activity,
        phones: [...new Set(values(r[f.tel]).map((t) => phone(t, 'FR')).filter(Boolean))].slice(0, 2), emails: [...new Set(values(r[f.mail]).map(email).filter((e) => e && !ROLE.test(e)))].slice(0, 2), website: values(r[f.web])[0] ?? '',
      }));
    } catch (e) {
      signal?.throwIfAborted();
      this.log.error(`${f.host} : ${e.message}`); // un portail en panne ne prive pas des autres
      return [];
    }
  }

  /** Tableau publié sur data.gouv.fr, avec sa latitude et sa longitude en colonnes. */
  async #table(f, { lat, lon, radius, signal }) {
    const reach = radius + MARGIN;
    const [y, x] = [reach / 111_000, reach / (111_000 * Math.max(0.1, Math.cos((lat * Math.PI) / 180)))];
    const out = [];
    for (let page = 1; page <= 40; page++) {
      const query = new URLSearchParams({
        lat__greater: (lat - y).toFixed(5), lat__less: (lat + y).toFixed(5), long__greater: (lon - x).toFixed(5), long__less: (lon + x).toFixed(5),
        columns: [f.name, f.address, f.mail, f.tel, f.web, 'lat', 'long'].join(','), page_size: '200', page: String(page),
      });
      const { data = [] } = await getJson(`${this.scheme}://${f.host}/api/resources/${f.table}/data/?${query}`, { signal, tries: 2, wait: this.wait, headers: { 'User-Agent': this.agent } });
      out.push(...data.map((r) => ({ ...r, point: { lat: Number(r.lat), lon: Number(r.long) } })));
      if (data.length < 200) break;
    }
    return out;
  }
}

/** Fiche complète d'une ligne régionale dont le commerce n'est connu d'aucune autre base. */
export function entry(r, { lat, lon }) {
  const postcode = r.postcode || (r.country && r.country !== 'FR' ? '' : (r.address.match(/\b(\d{5})\b/)?.[1] ?? ''));
  const c = {
    key: `reg-${createHash('sha1').update(`${r.name}|${r.lat}|${r.lon}`).digest('hex').slice(0, 14)}`, sources: ['region'], siret: '', siren: '', name: r.name, legal: '', names: [r.name], naf: r.naf ?? '', section: r.section, activity: r.activity,
    address: r.address.split('\n')[0], postcode, city: r.city ?? '', lat: r.lat, lon: r.lon, distance: Math.round(distance(lat, lon, r.lat, r.lon)), headcount: '', created: '', ...NONE,
  };
  add(c, { phones: r.phones, emails: r.emails, urls: [r.website] }, r.country ?? 'FR');
  return c;
}
