// Bases ouvertes d'un canton, d'une région ou d'un petit pays, avec le lieu de chaque établissement : elles complètent les fiches connues.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { gunzipSync, gzipSync } from 'node:zlib';
import { email, phone } from '../contact.mjs';
import { distance } from '../geo.mjs';
import { getJson } from '../net.mjs';
import { OFFICIAL, noga, number, table } from './official.mjs';
import { ROLE } from '../web.mjs';

const LIFE = 30 * 24 * 3600_000;
const MARGIN = 150; // mètres
const PEC = /@(.*\.)?(pec|legalmail|postacert|arubapec|pecagricoltura|cert)\./i; // courrier recommandé italien : pas pour écrire à un commerce
const MANY = 4; // une adresse sur autant de lieux est celle d'un office ou d'une fiduciaire
const LUX = 'https://data.public.lu/api/1/datasets/base-de-donnees-nationale-des-attractions-touristiques-national-database-of-tourism-attractions/';

/** Milieu d'un point ou d'un contour. */
const center = (g) => {
  const all = g.rings?.[0] ?? g.points;
  return all?.length ? [0, 1].map((i) => all.reduce((sum, p) => sum + p[i], 0) / all.length) : [g.x, g.y];
};

/** Lignes communes : { name, address, lat, lon, phones, emails, website }, et de quoi faire une fiche quand l'activité est connue. */
export const AREAS = [
  {
    // Répertoire des entreprises du canton de Genève (Système d'information du territoire à Genève), accès libre avec mention de la source.
    name: 'geneve', country: 'CH', box: [5.95, 46.12, 6.32, 46.37],
    live: async ({ lat, lon, reach, json }) => {
      const out = [];
      for (let from = 0; from < 40_000; ) {
        const query = new URLSearchParams({
          where: 'EMAIL IS NOT NULL', geometry: `${lon},${lat}`, geometryType: 'esriGeometryPoint', inSR: '4326', outSR: '4326', distance: String(reach), units: 'esriSRUnit_Meter', orderByFields: 'OBJECTID',
          outFields: 'NOM,RAISON_SOCIALE,ADRESSE,PHYS_NPA,PHYS_LOCALITE,CODE_NOGA,BRANCHE,STATUT_REG,EMAIL,TEL_PRINCIPAL,SITE_INTERNET', resultOffset: String(from), resultRecordCount: '4000', f: 'json',
        });
        const d = await json(`https://vector.sitg.ge.ch/arcgis/rest/services/REG_ENTREPRISE_ETABLISSEMENT/FeatureServer/0/query?${query}`);
        if (d.error) throw new Error(d.error.message ?? 'réponse illisible');
        for (const { attributes: a, geometry: g } of d.features ?? []) if (g && !/radi|cess/i.test(a.STATUT_REG ?? '')) out.push({ name: a.NOM || a.RAISON_SOCIALE, address: a.ADRESSE, postcode: a.PHYS_NPA, city: a.PHYS_LOCALITE, ...noga(a.CODE_NOGA, a.BRANCHE), lat: g.y, lon: g.x, tel: [a.TEL_PRINCIPAL], mail: a.EMAIL, website: a.SITE_INTERNET });
        const n = d.features?.length ?? 0;
        if (!n || (n < 4000 && !d.exceededTransferLimit)) break;
        from += n;
      }
      return out;
    },
  },
  {
    // Restaurants et hébergements de Suisse orientale (offices de tourisme), CC0 ou CC BY.
    name: 'suisse-orientale', country: 'CH', box: [8.2, 46.6, 10.2, 47.85],
    load: async ({ json }) => {
      const lists = [await json('https://opendata.ost.contentdesk.io/api/FoodEstablishment.json'), await json('https://opendata.ost.contentdesk.io/api/LodgingBusiness.json')];
      if (!lists.every(Array.isArray)) throw new Error('réponse illisible');
      return lists.flatMap((l, i) => l.map((x) => ({ ...x, kind: ['I', i ? 'Hébergement' : 'Restaurant'] }))).filter((x) => /^(CC0|CC BY)$/.test(x.license)).map((x) => ({ kind: x.kind, postcode: x.address?.postalCode, city: x.address?.addressLocality, name: x.name?.de ?? x.name?.fr ?? x.name?.en, address: x.address?.streetAddress, lat: x.geo?.latitude, lon: x.geo?.longitude, tel: [x.address?.telephone], mail: x.address?.email, website: x.address?.url }));
    },
  },
  {
    // Lieux touristiques du Luxembourg (Luxembourg for Tourism), CC BY.
    name: 'luxembourg', country: 'LU', box: [5.7, 49.4, 6.55, 50.2],
    load: async ({ json, file }) => {
      const url = (await json(LUX)).resources?.find((r) => /gpkg/i.test(r.format))?.url;
      if (!url || !/(^|\.)public\.lu$/.test(new URL(url).hostname)) throw new Error('fichier introuvable');
      return file(url, (name) => {
        const db = new DatabaseSync(name, { readOnly: true });
        try {
          return db.prepare('SELECT table_name t FROM gpkg_contents').all().filter(({ t }) => !/nature/i.test(t)).flatMap(({ t }) => db.prepare(`SELECT * FROM "${t.replaceAll('"', '""')}"`).all())
            .map((r) => ({ name: r.title_fr || r.title_de || r.title_en, address: [r.address_streetno, r.address_street].filter(Boolean).join(' '), lat: r.latitude, lon: r.longitude, tel: [r.address_phone1], mail: r.address_email, website: r.address_homepage_fr || r.address_homepage_de }));
        } finally {
          db.close();
        }
      });
    },
  },
  {
    // Hébergements de Flandre (registre de base, Toerisme Vlaanderen), utilisable sans inscription. Les logements de vacances, souvent des particuliers, n'y sont pas repris.
    name: 'flandre', country: 'BE', box: [2.5, 50.65, 5.95, 51.55],
    load: async ({ text }) => {
      const home = 'https://linked.toerismevlaanderen.be';
      const url = (await text(`${home}/datasets`)).match(/href="(\/files\/[\w-]+\/download\?name=public\.csv)"/)?.[1];
      if (!url) throw new Error('fichier introuvable');
      return table(await text(home + url), ';').filter((r) => /hotel|b&b|bed|camping|youth/i.test(r.discriminator))
        .map((r) => ({ kind: ['I', 'Hébergement'], name: r.name, address: [r.street, r.house_number].filter(Boolean).join(' '), lat: r.lat, lon: r.long, tel: [r.phone1, r.phone2], mail: r.email, website: r.website }));
    },
  },
  {
    // Hébergements et entreprises d'animation touristique du Portugal (Turismo de Portugal), CC BY 4.0.
    name: 'portugal', country: 'PT', box: [-31.5, 30, -6, 42.3],
    live: async ({ lat, lon, reach, json }) => {
      const out = [];
      for (const [layer, more] of [['OpenData_ETExistentes/MapServer/0', ['EntExploradora', 'FiabilidadeGeo']], ['OpenData_AAT/MapServer/8', ['Marcas', 'FiabilidadeGeo']]]) {
        const query = new URLSearchParams({
          where: 'Email IS NOT NULL', geometry: `${lon},${lat}`, geometryType: 'esriGeometryPoint', inSR: '4326', outSR: '4326', distance: String(reach), units: 'esriSRUnit_Meter', spatialRel: 'esriSpatialRelIntersects', outFields: ['Denominacao', 'Endereco', 'Email', 'Website', ...more].join(','), f: 'json',
        });
        const features = [];
        for (let d = {}, n = 1; n && (!features.length || d.exceededTransferLimit) && features.length < 40_000; ) {
          if (features.length) query.set('resultOffset', String(features.length));
          d = await json(`https://geo.turismodeportugal.pt/server/rest/services/TDP/${layer}/query?${query}`);
          if (d.error) throw new Error(d.error.message ?? 'réponse illisible');
          n = d.features?.length ?? 0;
          features.push(...(d.features ?? []));
        }
        for (const { attributes: a, geometry: g } of features) {
          if (!g || /^nao/i.test(a.FiabilidadeGeo ?? '')) continue; // position peu sûre
          const [x, y] = center(g);
          for (const name of new Set([a.Denominacao, a.Marcas].filter(Boolean))) out.push({ name, address: a.Endereco, lat: y, lon: x, tel: [], mail: a.Email, website: a.Website });
        }
      }
      return out;
    },
  },
  {
    // Hébergements d'Ombrie (Regione Umbria), CC BY.
    name: 'ombrie', country: 'IT', box: [11.85, 42.3, 13.3, 43.65],
    load: async ({ text }) => table(await text('https://dati.regione.umbria.it/dataset/fe851d0b-e735-482b-9828-de81c9818b4b/resource/062d7bd6-f9c6-424e-9003-0b7cb3744cab/download/dati_strutture_ricettive.csv'), ';')
      .map((r) => ({ kind: ['I', 'Hébergement'], name: r.DENOMINAZIONE, address: r.INDIRIZZO, lat: number(r.COORDY), lon: number(r.COORDX), tel: [r.TELEFONO, r.TELEFONO2], mail: r.EMAIL, website: r.WEB })),
  },
  {
    // Fermes-auberges de Lombardie (Regione Lombardia), CC0.
    name: 'lombardie', country: 'IT', box: [8.45, 44.65, 11.45, 46.65],
    load: async ({ json }) => (await json('https://www.dati.lombardia.it/resource/t2jf-hcxi.json?$limit=10000')).map((r) => ({ kind: ['I', 'Hébergement'], name: r.nome_agriturismo, address: r.indirizzo_completo, lat: r.latitudine_wgs84, lon: r.longitudine_wgs84, tel: [r.tel_1], mail: r.email, website: r.sito })),
  },
  {
    // Restaurants et hébergements du Pays basque espagnol (Gobierno Vasco), CC BY 4.0.
    name: 'euskadi', country: 'ES', box: [-3.5, 42.4, -1.7, 43.5],
    load: async ({ json }) => {
      const base = 'https://opendata.euskadi.eus/contenidos/ds_recursos_turisticos/';
      const lists = [await json(`${base}restaurantes_sidrerias_bodegas/opendata/restaurantes.geojson`), await json(`${base}alojamiento_de_euskadi/opendata/alojamientos.geojson`)];
      if (!lists.every((l) => Array.isArray(l.features))) throw new Error('réponse illisible');
      return lists.flatMap((l, i) => l.features.map((f) => ({ ...f, kind: ['I', i ? 'Hébergement' : 'Restaurant'] }))).map(({ properties: p, geometry: g, kind }) => ({ kind, name: p.documentname, address: '', lat: g?.coordinates?.[1], lon: g?.coordinates?.[0], tel: [], mail: p.tourismemail, website: p.web }));
    },
  },
  ...OFFICIAL,
];

export class Areas {
  #loading = new Map();

  constructor({ areas = AREAS, cache, agent, wait, log = console, patience = 45_000 } = {}) {
    Object.assign(this, { areas, cache, agent, wait, log, patience });
  }

  async search({ lat, lon, radius, country, signal }) {
    const reach = Math.ceil(radius) + MARGIN;
    const [y, x] = [reach / 111_000, reach / (111_000 * Math.max(0.1, Math.cos((lat * Math.PI) / 180)))];
    const near = this.areas.filter(({ country: c, box: [x0, y0, x1, y1] }) => c === country && lon + x >= x0 && lon - x <= x1 && lat + y >= y0 && lat - y <= y1);
    let broken = false;
    let late = false; // une grande liste se télécharge encore
    const lists = await Promise.all(near.map(async (a) => {
      let timer;
      let stop;
      try {
        const work = a.live ? a.live({ lat, lon, reach, json: (u) => this.#json(u, signal) }).then((r) => this.#clean(r, a.country)) : this.#saved(a);
        work.catch(() => {});
        const rows = await Promise.race([work, new Promise((_, no) => {
          timer = setTimeout(no, this.patience, Object.assign(new Error('trop lent, laissé de côté'), { late: !a.live }));
          stop = () => no(signal.reason);
          signal?.addEventListener('abort', stop, { once: true });
        })]);
        return rows.filter((r) => distance(lat, lon, r.lat, r.lon) <= reach);
      } catch (e) {
        signal?.throwIfAborted();
        if (e.late) late = true;
        else broken = true;
        this.log.error(`${a.name} : ${e.message}`); // une base en panne ne prive pas des autres
        return [];
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', stop);
      }
    }));
    return Object.defineProperties(lists.flat(), { broken: { value: broken }, late: { value: late } });
  }

  #json(url, signal) {
    return getJson(url, { signal, tries: 2, wait: this.wait, timeout: 90_000, headers: { 'User-Agent': this.agent } });
  }

  #clean(rows, country) {
    const out = rows.map((r) => {
      const mail = PEC.test(r.mail ?? '') ? '' : email(r.mail);
      return { name: String(r.name ?? '').trim(), address: String(r.address ?? '').trim(), lat: Number(r.lat), lon: Number(r.lon), postcode: String(r.postcode ?? '').trim(), city: String(r.city ?? '').trim(), links: [], section: r.kind?.[0] ?? '', activity: r.kind?.[1] ?? '', naf: r.naf ?? '', country, phones: [...new Set((r.tel ?? []).map((t) => phone(t, country)).filter(Boolean))], emails: mail && !ROLE.test(mail) ? [mail] : [], website: String(r.website ?? '').trim() };
    }).filter((r) => r.name && r.lat && r.lon && (r.emails.length || r.website));
    const names = Map.groupBy(out.filter((r) => r.emails.length), (r) => r.emails[0]);
    for (const r of out) if (r.emails.length && new Set(names.get(r.emails[0]).map((o) => o.name.toLowerCase())).size >= MANY) r.emails = [];
    return out.filter((r) => r.emails.length || r.website);
  }

  /** Base téléchargée en entier, une fois par mois. Une panne laisse servir l'ancienne. */
  async #saved(a) {
    const file = path.join(this.cache, `zone-2-${a.name}.gz`);
    const read = () => JSON.parse(gunzipSync(fs.readFileSync(file)));
    if (Date.now() - (fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0) < LIFE) return read();
    if (!this.#loading.has(a.name)) {
      this.#loading.set(a.name, this.#load(a, file).catch((e) => {
        if (!fs.existsSync(file)) throw e;
        this.log.error(`${a.name} : ${e.message}`);
        return read();
      }).finally(() => this.#loading.delete(a.name)));
    }
    return fs.existsSync(file) ? read() : this.#loading.get(a.name); // l'ancienne sert pendant que la nouvelle arrive
  }

  async #load(a, file) {
    const get = async (url) => {
      const res = await fetch(url, { headers: { 'User-Agent': this.agent }, signal: AbortSignal.timeout(180_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res;
    };
    fs.mkdirSync(this.cache, { recursive: true, mode: 0o700 });
    const rows = this.#clean(await a.load({
      json: (u) => this.#json(u), text: async (u) => (await get(u)).text(),
      file: async (u, use) => {
        const temp = `${file}.part`;
        try {
          fs.writeFileSync(temp, Buffer.from(await (await get(u)).arrayBuffer()), { mode: 0o600 });
          return use(temp);
        } finally {
          fs.rmSync(temp, { force: true });
        }
      },
    }), a.country);
    if (!rows.length) throw new Error('base vide');
    fs.writeFileSync(`${file}.new`, gzipSync(JSON.stringify(rows)), { mode: 0o600 });
    fs.renameSync(`${file}.new`, file);
    return rows;
  }
}
