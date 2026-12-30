// Listes officielles avec le lieu de chaque établissement : ministères, régions et villes, en France et ailleurs.
// « kind » : [section, activité] d'un établissement qui peut être ajouté à la liste ; sans lui, la ligne ne fait que compléter une fiche connue.
import { nafSection } from '../activity.mjs';
import { csvRows } from '../../public/importer.js';
import { email } from '../contact.mjs';
import { kin } from '../names.mjs';
import { pace } from '../net.mjs';

export const number = (s) => Number(String(s ?? '').replace(',', '.'));
/** « need » : une colonne sans laquelle la réponse n'est pas le fichier attendu (page de maintenance, fichier vide). */
export const table = (text, separator, need) => {
  const [head = [], ...rows] = csvRows(text.replace(/^\uFEFF/, ''), separator);
  if (need && !head.some((t) => t.trim() === need)) throw new Error('fichier illisible');
  return rows.map((l) => Object.fromEntries(head.map((t, i) => [t.trim(), (l[i] ?? '').trim()])));
};

const TABULAR = 'https://tabular-api.data.gouv.fr/api/resources';
const FRANCE = [-64, -22, 56, 52];
const STEP = pace(1000);
const QUEBEC = pace(10_000); // demandé par son robots.txt
const LOMBARDY = pace(1000);

/** Tableau de data.gouv.fr en entier. */
const whole = async (id, text) => {
  await STEP();
  return table(await text(`${TABULAR}/${id}/data/csv/`), ',');
};
/** Lignes d'un tableau de data.gouv.fr autour d'un lieu. */
async function around(id, { lat, lon, reach, json }, columns, filled) {
  const [y, x] = [reach / 111_000, reach / (111_000 * Math.max(0.1, Math.cos((lat * Math.PI) / 180)))];
  const out = [];
  for (let page = 1; page <= 40; page++) {
    const query = new URLSearchParams({
      latitude__greater: (lat - y).toFixed(5), latitude__less: (lat + y).toFixed(5), longitude__greater: (lon - x).toFixed(5), longitude__less: (lon + x).toFixed(5),
      [`${filled}__isnotnull`]: 'true', columns: columns.join(','), page_size: '200', page: String(page),
    });
    const { data } = await json(`${TABULAR}/${id}/data/?${query}`);
    if (!Array.isArray(data)) throw new Error('réponse illisible');
    out.push(...data);
    if (data.length < 200) break;
  }
  return out;
}
/** Liste rangée dans un texte : « ["a","b"] », « a|b ». */
const several = (s) => {
  try {
    const v = JSON.parse(s);
    return (Array.isArray(v) ? v : [v]).filter(Boolean).map(String);
  } catch {
    return String(s ?? '').split(/[|;,\s]+/).filter(Boolean);
  }
};
const pick = (list, text) => list.find(([re]) => re.test(text ?? ''))?.[1];
const point = (s) => String(s ?? '').split(',').map(number);

const TOURISM = [
  [/^camping/i, ['I', 'Camping']], [/^h[ôo]tel/i, ['I', 'Hôtel']], [/^restaurant/i, ['I', 'Restaurant']], [/^caf[ée]/i, ['I', 'Café']], [/^chambre d/i, ['I', 'Chambres d’hôtes']], [/^(r[ée]sidence|village)/i, ['I', 'Hébergement']],
  [/^caveaux/i, ['A', 'Domaine viticole']], [/^commerce/i, ['G', 'Commerce']], [/^([ée]tablissement|parc) (de|à) (loisir|th[èe]me)/i, ['R', 'Parc de loisirs']], [/^sport/i, ['R', 'Loisirs']],
];
const CULTURE = [[/cin[ée]ma/i, ['R', 'Cinéma']], [/th[ée][âa]tre/i, ['R', 'Théâtre']], [/mus[ée]e/i, ['R', 'Musée']], [/galerie/i, ['R', 'Galerie d’art']]];
const PORT_MOODY = [
  [/^HEALTH/, ['Q', 'Santé']], [/^CONTRACT/, ['F', 'Construction']], [/^BEAUTY/, ['S', 'Beauté et bien-être']], [/^FOOD/, ['I', 'Restauration']], [/^RETAIL/, ['G', 'Commerce']], [/^PROPERTY/, ['L', 'Agence immobilière']], [/^AUTO/, ['G', 'Garage']],
  [/^ACCOMM/, ['I', 'Hébergement']], [/^BANK/, ['K', 'Services financiers']], [/^(BUSINESS|PROFESS|MARKET)/, ['M', 'Services professionnels']], [/^COMPUTER/, ['J', 'Informatique']], [/^(SPORT|ENTERT)/, ['R', 'Loisirs']],
];
// Classement nord-américain (NAICS) : deux premiers chiffres.
const NAICS = {
  23: ['F', 'Construction'], 31: ['C', 'Fabrication'], 32: ['C', 'Fabrication'], 33: ['C', 'Fabrication'], 41: ['G', 'Commerce'], 44: ['G', 'Commerce'], 45: ['G', 'Commerce'], 48: ['H', 'Transport'], 51: ['J', 'Médias et communication'],
  52: ['K', 'Services financiers'], 53: ['L', 'Immobilier'], 54: ['M', 'Services professionnels'], 56: ['N', 'Services professionnels'], 61: ['P', 'Enseignement'], 62: ['Q', 'Santé'], 71: ['R', 'Loisirs'], 72: ['I', 'Restauration'], 81: ['S', 'Services'],
};
const HUB = 'https://opendata.arcgis.com/api/v3/datasets/';
const FLAT = '_0/downloads/data?format=csv&spatialRefId=4326';
const PUGLIA = 'https://osservatorio.dms.puglia.it/opendata/';

/** Tourisme au Québec (Alliance de l'industrie touristique), CC BY 4.0. Les chalets et les gîtes, souvent chez des particuliers, n'y sont pas repris. */
const SIT = [
  ['17dfa825-9515-4fac-be6b-3964d25194c3/resource/64d52e5a-5cc5-40ce-a0c4-96c318087e97/download/sit-quebec-restauration', ['I', 'Restaurant']],
  ['2125099f-486b-422d-bc23-f46864d9b41c/resource/8ea2fd71-b4e7-4cef-95fc-c36d4a0c44d3/download/sit-quebec-hotels', ['I', 'Hôtel']],
  ['667c131f-9e38-4b85-b98a-17160800c66a/resource/6ed4e0b9-9330-4883-b770-211fdfbd4494/download/sit-quebec-agrotourisme-et-saveurs-regionales', ['G', 'Alimentation']],
  ['8184607d-4969-4d29-ab12-7a1e0109bc46/resource/f0bf3291-0a9e-4133-a0c5-01c148eab9d2/download/sit-quebec-culture-art-et-patrimoine', ['R', 'Arts et spectacles']],
  ['d470ab2b-deb2-4aba-86e6-85cbceab4fa8/resource/5b9ec554-6cfc-4559-8715-c9212cc2c44e/download/sit-quebec-divertissements-et-loisirs', ['R', 'Loisirs']],
  ['3adf4522-2eae-4600-80d3-7df6e7c62ef1/resource/fe020f80-c2b8-487a-ab92-13b0080b7ca4/download/sit-quebec-nature-sports-et-plein-air', ['R', 'Loisirs']],
  ['3f1aef13-48f9-41d0-9575-245d931f28ea/resource/2a61cf34-020f-43b4-a9c0-24a836a12922/download/sit-quebec-services-connexes'],
  ['40064258-2c6b-44d5-8d1b-fdefd7590fbf/resource/fd890189-1633-405e-b0e5-594a57d487ac/download/sit-quebec-campings', ['I', 'Camping']],
  ['f43fbfd7-2b40-4f40-99da-2e0ac1339012/resource/d2f8c9e6-cdb7-4faa-976f-2cac089ee692/download/sit-quebec-pourvoiries', ['R', 'Loisirs']],
];

/** Fichier du tourisme québécois : des points-virgules, pas des virgules. */
export const sit = (text) => table(text, ';', 'NomEtablissement');

export const OFFICIAL = [
  {
    // Établissements « Qualité Tourisme » (Direction générale des entreprises), licence ouverte.
    name: 'qualite-tourisme', country: 'FR', box: FRANCE,
    load: async ({ text }) => (await whole('1cd1df88-bed9-4645-a83e-9ce36fa8053b', text)).map((r) => {
      const [lat, lon] = point(r.coordonnees_geographiques);
      return { name: r['Nom du professionnel'], address: r.Adresse, postcode: r['Code postal du professionnel'], city: r.Ville, lat, lon, tel: [r['Téléphone']], mail: r["Email de l'établissement"], website: r['Site Web'], kind: pick(TOURISM, r['Activité du professionnel']) };
    }),
  },
  {
    // Lieux culturels ouverts (ministère de la Culture), licence ouverte.
    name: 'culture', country: 'FR', box: FRANCE,
    live: async (at) => (await around('4bd1a20e-4dfd-40ff-bd4d-c714f7085de8', at, ['nom_du_lieu', 'nom_usuel_du_lieu', 'adresse_entree_public', 'code_postal', 'commune', 'latitude', 'longitude', 'courriels', 'telephones', 'site_internet_et_autres_liens', 'sous_domaines_noms_publics'], 'courriels'))
      .map((r) => ({ name: r.nom_usuel_du_lieu || r.nom_du_lieu, address: r.adresse_entree_public, postcode: String(r.code_postal ?? ''), city: r.commune, lat: r.latitude, lon: r.longitude, tel: several(r.telephones), mail: several(r.courriels)[0], website: several(r.site_internet_et_autres_liens)[0], kind: pick(CULTURE, String(r.sous_domaines_noms_publics ?? '')) })),
  },
  {
    // Recensement des tiers-lieux (France Tiers-Lieux), licence ouverte.
    name: 'tiers-lieux', country: 'FR', box: FRANCE,
    load: async ({ text }) => (await whole('2e87f191-c5a4-488c-bc0e-b442993e72a2', text))
      .map((r) => ({ name: r.NOM.replace(/^"+|"+$/g, ''), address: r.ADRESSE, postcode: r.CODPOST, city: r.VILLE, lat: number(r.LATITUDE), lon: number(r.LONGITUDE), tel: [r.TELEPHONE], mail: r.EMAIL, website: r.INTERNET, kind: /coworking/i.test(r.FAM_TL) ? ['N', 'Espace de coworking'] : undefined })),
  },
  {
    // Écoles de danse (Viens Danser), licence ouverte.
    name: 'danse', country: 'FR', box: FRANCE,
    load: async ({ text }) => (await whole('e74ac4b3-85c2-46a8-bf74-c9fd27113075', text))
      .map((r) => ({ name: r["NOM DE L'ÉCOLE"], address: r.ADRESSE, postcode: r['CODE POSTAL'], city: r.VILLE, lat: number(r['GPS LAT']), lon: number(r['GPS LONG']), tel: [r['TÉLÉPHONE']], mail: r.EMAIL, website: r['SITE WEB'], kind: ['P', 'École de danse'] })),
  },
  {
    // Commerces de la seconde main, du vrac et de la réparation (Métropole de Lyon), licence ouverte.
    name: 'lyon-reemploi', country: 'FR', box: [4.6, 45.5, 5.2, 46],
    load: async ({ text }) => (await whole('a5018afb-0144-4cc1-8524-af6832c789b6', text)).map((r) => {
      const [lon, lat] = (r.the_geom.match(/-?\d+\.\d+/g) ?? []).map(Number);
      return { name: r.nom, address: r.adresse, lat, lon, tel: [r.telephone], mail: r.courriel, website: r.url };
    }),
  },
  {
    // Hébergements de toute la Suisse (discover.swiss, par l'Open Data Hub de Bolzano), CC BY ou CC0 : la licence est écrite sur chaque fiche.
    name: 'suisse-hebergements', country: 'CH', box: [5.9, 45.7, 10.6, 47.9],
    live: async ({ lat, lon, reach, json }) => {
      const query = new URLSearchParams({ pagesize: '1000', source: 'discoverswiss', active: 'true', latitude: String(lat), longitude: String(lon), radius: String(reach), fields: 'AccoTypeId,LicenseInfo.License,AccoDetail.de,AccoDetail.fr,AccoDetail.it,AccoDetail.en,GpsInfo' });
      const out = [];
      for (let page = 1, last = 1; page <= last && page <= 8; page++) {
        const d = await json(`https://tourism.api.opendatahub.com/v1/Accommodation?${query}&pagenumber=${page}`);
        if (!Array.isArray(d.Items)) throw new Error('réponse illisible');
        out.push(...d.Items);
        last = d.TotalPages;
      }
      return out.filter((x) => /^(CC BY|CC0)$/.test(x['LicenseInfo.License']) && x.AccoTypeId !== 'Apartment').flatMap((x) => {
        const d = ['de', 'fr', 'it', 'en'].map((l) => x[`AccoDetail.${l}`]).find((v) => v?.Name);
        const g = x.GpsInfo?.[0];
        return d && g ? [{ name: d.Name, address: d.Street, postcode: d.Zip, city: d.City, lat: g.Latitude, lon: g.Longitude, tel: [d.Phone], mail: d.Email, website: d.Website, kind: ['I', x.AccoTypeId === 'HotelPension' ? 'Hôtel' : 'Hébergement'] }] : [];
      });
    },
  },
  {
    name: 'quebec-tourisme', country: 'CA', box: [-79.9, 44.9, -57, 62.7],
    load: async ({ text }) => {
      const out = new Map();
      for (const [file, kind] of SIT) {
        await QUEBEC();
        for (const r of sit(await text(`https://www.donneesquebec.ca/recherche/dataset/${file}.csv`))) if (!out.has(r.IdentifiantUnique)) out.set(r.IdentifiantUnique, { ...r, kind });
      }
      return [...out.values()].map((r) => ({ name: r.NomEtablissement, address: r.NumeroVoie, postcode: r.CodePostal, city: r.Municipalite, lat: number(r.Latitude), lon: number(r.Longitude), tel: [r.TelephonePrincipal], mail: r.Courriel, website: r.SiteInternet, kind: r.kind }));
    },
  },
  {
    // Entreprises de Port Moody, en Colombie-Britannique (licence ouverte de la ville).
    name: 'port-moody', country: 'CA', box: [-122.95, 49.24, -122.78, 49.36],
    load: async ({ text }) => table(await text(`${HUB}16ebf34b002d41b4b207d167f75ef08f${FLAT}`), ',').map((r) => ({ name: r.Business_Name, address: r.Address.split(',')[0], postcode: r.POSTAL_CODE, city: 'Port Moody', lat: number(r.Y_LAT), lon: number(r.X_LONG), tel: [r.Phone_], mail: r.Email, website: r.Website_, kind: pick(PORT_MOODY, r.Business_Category) })),
  },
  {
    // Entreprises de Kitchener, en Ontario (licence ouverte de la ville). Les noms de personnes ne sont pas lus.
    name: 'kitchener', country: 'CA', box: [-80.65, 43.33, -80.35, 43.55],
    load: async ({ text }) => table(await text(`${HUB}9b9c871eafce491da8a3d926a8a44ef2${FLAT}`), ',')
      .map((r) => ({ name: r.COMPANY_NAME, address: `${r.STREET_NUMBER} ${r.STREET_NAME}`, postcode: r.POSTAL_CODE, city: 'Kitchener', lat: number(r.Y), lon: number(r.X), tel: [r.PHONE], mail: r.EMAIL, website: r.WEBSITE, kind: NAICS[(r.PRIMARY_NAICS || r.PRIMARY_NAICS_SECTOR).slice(0, 2)] })),
  },
  {
    // Pharmacies et entreprises autochtones de Colombie-Britannique (licence ouverte de la province).
    name: 'colombie-britannique', country: 'CA', box: [-139.1, 48.2, -114, 60.1],
    live: async ({ lat, lon, reach, json }) => {
      const [y, x] = [reach / 111_000, reach / (111_000 * Math.max(0.1, Math.cos((lat * Math.PI) / 180)))];
      const query = new URLSearchParams({
        service: 'WFS', version: '2.0.0', request: 'GetFeature', typeNames: 'pub:WHSE_IMAGERY_AND_BASE_MAPS.GSR_OCCUPANTS_OGL_SVW', outputFormat: 'application/json', srsName: 'EPSG:4326', count: '5000',
        cql_filter: `CONTACT_EMAIL IS NOT NULL AND OCCUPANT_TYPE_DESCRIPTION IN ('Pharmacies','Indigenous Business Listings') AND LATITUDE BETWEEN ${lat - y} AND ${lat + y} AND LONGITUDE BETWEEN ${lon - x} AND ${lon + x}`,
      });
      const d = await json(`https://openmaps.gov.bc.ca/geo/pub/WHSE_IMAGERY_AND_BASE_MAPS.GSR_OCCUPANTS_OGL_SVW/ows?${query}`);
      if (!Array.isArray(d.features)) throw new Error('réponse illisible');
      return d.features.map(({ properties: p }) => ({ name: p.OCCUPANT_NAME, address: p.PHYSICAL_ADDRESS, postcode: p.POSTAL_CODE, city: p.LOCALITY, lat: p.LATITUDE, lon: p.LONGITUDE, tel: [p.CONTACT_PHONE], mail: p.CONTACT_EMAIL, website: p.WEBSITE_URL, kind: p.OCCUPANT_TYPE_DESCRIPTION === 'Pharmacies' ? ['G', 'Pharmacie'] : undefined }));
    },
  },
  {
    // Cabinets de médecine générale d'Irlande (Health Service Executive), CC BY 4.0. « healthmail » est une messagerie réservée aux soignants.
    name: 'irlande-medecins', country: 'IE', box: [-10.8, 51.3, -5.9, 55.5],
    load: async ({ text }) => table(await text(`${HUB}976a76eb20444684a2e437bcdbb48a1a${FLAT}`), ',').map((r) => ({ name: r.Name, address: r.Address, lat: number(r.Latitude), lon: number(r.Longitude), tel: [], mail: /healthmail/i.test(r.Email) ? '' : r.Email, website: '' })),
  },
  {
    // Pharmacies de Vienne (Stadt Wien), CC BY 4.0.
    name: 'vienne-pharmacies', country: 'AT', box: [16.15, 48.1, 16.6, 48.35],
    load: async ({ json }) => {
      const d = await json('https://data.wien.gv.at/daten/geo?service=WFS&request=GetFeature&version=1.1.0&typeName=ogdwien:APOTHEKEOGD&srsName=EPSG:4326&outputFormat=json');
      if (!Array.isArray(d.features)) throw new Error('réponse illisible');
      return d.features.map(({ properties: p, geometry: g }) => ({ name: p.BEZEICHNUNG, address: [p.STRASSE, p.ONR].filter(Boolean).join(' '), postcode: `1${String(p.BEZIRK).padStart(2, '0')}0`, city: 'Wien', lat: g?.coordinates?.[1], lon: g?.coordinates?.[0], tel: [p.TELEFON], mail: p.EMAIL, website: p.WEBLINK1, kind: ['G', 'Pharmacie'] }));
    },
  },
  {
    // Hôtels, restaurants, agences et plages des Pouilles (Pugliapromozione), CC BY 4.0. Les logements de particuliers n'y sont pas repris.
    name: 'pouilles', country: 'IT', box: [14.8, 39.7, 18.7, 42.4],
    load: async ({ text }) => {
      const out = [];
      for (const [file, kind] of [
        ['puglia_sr_lt/strutture_ricettive', (t) => (/^CAV|Affittacamere/i.test(t) ? null : ['I', /^Alberghi/i.test(t) ? 'Hôtel' : /^Campeggi/i.test(t) ? 'Camping' : /^Bed/i.test(t) ? 'Chambres d’hôtes' : 'Hébergement'])],
        ['puglia_servizi_turismo/servizi_turismo', (t) => (/^Ristorazione/i.test(t) ? ['I', 'Restaurant'] : /^(Agenzie|Tour op)/i.test(t) ? ['N', 'Agence de voyages'] : undefined)],
        ['puglia_stabilimenti_balneari/stabilimenti_balneari', () => ['R', 'Loisirs']],
      ]) {
        await STEP();
        for (const r of table(await text(`${PUGLIA}${file}.csv`), ',', 'denominazione')) {
          const k = kind(r.tipologia);
          if (k !== null) out.push({ name: r.denominazione, address: `${r.via_sede_operativa} ${r.civico_sede_operativa}`.trim(), city: r.comune_sede_operativa, lat: number(r.latitudine), lon: number(r.longitudine), tel: [r.telefono_sede_operativa], mail: r.mail_sede_operativa, website: r.sito_web, kind: k });
        }
      }
      return out;
    },
  },
  {
    // Crèches, structures pour personnes âgées ou handicapées de Lombardie (Regione Lombardia), IODL 2.0 ou CC BY.
    name: 'lombardie-social', country: 'IT', box: [8.45, 44.65, 11.45, 46.65],
    load: async ({ json }) => {
      const out = [];
      for (const [id, kind] of [['pej5-wp65', ['P', 'Crèche ou maternelle']], ['i846-pq8q', ['Q', 'Santé']], ['tzm4-w5hs', ['Q', 'Santé']]]) {
        await LOMBARDY();
        for (const r of await json(`https://www.dati.lombardia.it/resource/${id}.json?$limit=20000`)) out.push({ name: r.denominazione_struttura, address: r.indirizzo_struttura, postcode: r.cap, city: r.comune_di_ubicazione, lat: r.wgs84_y, lon: r.wgs84_x, tel: [r.telefono_struttura], mail: r.email_struttura, website: '', kind });
      }
      return out;
    },
  },
];

/** Genève : la section et le code de l'activité (NOGA suisse, dont les quatre premiers chiffres sont ceux de la nomenclature européenne). */
export const noga = (code, label) => {
  const s = String(code ?? '');
  const section = nafSection(s);
  return section && /^\d{4}/.test(s) ? { kind: [section, label || 'Entreprise'], naf: `${s.slice(0, 2)}.${s.slice(2, 4)}` } : {};
};

const near = (codes, re) => [...codes].some((x) => re.test(x));
const kept = (name, raw) => (email(raw) && kin([name], email(raw)) ? raw : ''); // une association a souvent la messagerie d'un bénévole : seulement une adresse à son nom
const csv = (id) => `${TABULAR}/${id}/data/csv/`;
const french = { separator: ',', encoding: 'utf-8', quoted: true, turn: STEP };
/** Le nom et le code postal ne suffisent pas : le métier doit être celui de l'annuaire. */
const sector = (all) => (c) => !!c.section && all.includes(c.section);
const trade = (naf, label) => (c) => (c.naf ? naf.test(c.naf) || label.test(`${c.name} ${c.legal ?? ''}`) : label.test(`${c.activity} ${c.name}`)); // des pompes funèbres sont aussi ambulanciers ou maçons
const BEDS = /h[ôo]tel|motel|hostal|auberge|albergue|h[ée]berg|chambre|vacances|camping|g[îi]te/i;
const CASTILE = 'https://datosabiertos.jcyl.es/web/jcyl/risp/es/turismo/';

/** Annuaires sans lieu précis : SIRET, téléphone, ou nom et code postal. Voir directories.mjs. */
export const LISTS = [
  {
    // Entreprises de pompes funèbres habilitées (ministère de l'Intérieur).
    ...french, name: 'funeraire', url: csv('9623ff50-c6cb-44dc-a960-d5ef1c0a7b09'), sections: 'SGFN', fit: trade(/^(96\.03|96\.30|23\.70)/, /fun[ée]r|fun[èe]br|obs[èe]que|marbr/i),
    row: (r) => ({ siret: '', postcode: r['Code postal *'], person: '', names: [r['Raison sociale']], address: r['Adresse *'], phones: [r["Téléphone de l'établissement"], r.Mobile], email: r["Courriel de l'établissement"] }),
  },
  {
    // Auto-écoles partenaires de la Région Île-de-France, licence ouverte.
    ...french, name: 'auto-ecoles-idf', url: csv('b90fc73e-3a20-4130-bfa0-9cdc52ab3ac2'), sections: 'P', fit: trade(/^85\.53/, /auto.?[ée]cole|conduite/i), where: (p) => near(p, /^(75|77|78|9[1-5])\d{3}$/),
    row: (r) => ({ siret: r['Numsiret partenaire'], postcode: r['Code Postal'], person: '', names: [r['Nom partenaire']], phones: [r['Téléphone']], email: r.Email }),
  },
  {
    // Garages du réseau Delko, publiés par l'enseigne, licence ouverte.
    ...french, name: 'delko', url: csv('9ca00641-092f-4801-9506-a5e82080425c'), sections: 'G', fit: trade(/^(45\.|95\.3)/, /garage|auto|pneu/i),
    row: (r) => ({ siret: r.SIRET, postcode: r['Code Postal'].padStart(5, '0'), person: '', names: [r['Raison Sociale']], phones: [r['Téléphone']], email: r.Email }),
  },
  {
    // Éditeurs, librairies et bibliothèques des Pays de la Loire (Mobilis), CC0. Les auteurs n'y sont pas repris.
    ...french, name: 'livre-loire', url: csv('7b1f0a17-5894-417e-bf7d-ba862f7c28d6'), sections: 'GJRS', fit: sector('GJRS'), where: (p) => near(p, /^(44|49|53|72|85)\d{3}$/),
    row: (r) => ({ siret: '', postcode: r['Code postal'], person: '', names: [r.Nom], address: r.Adresse, phones: [r['Téléphone']], email: /auteur|atelier d/i.test(r.Type) ? '' : several(r.Courriels)[0] }),
  },
  {
    // Entreprises sociales et solidaires, puis aide à domicile (Métropole de Lyon), licence ouverte.
    ...french, name: 'lyon-ess', url: csv('bf7aa992-764f-4a6e-90e9-890c8146dd7b'), sections: 'ACEFGHIJKLMNPQRS', fit: () => true, where: (p) => near(p, /^69\d{3}$/),
    row: (r) => ({ siret: r.siret, postcode: r.codepostal, person: '', names: [r.nom], phones: [], email: r.email }),
  },
  {
    ...french, name: 'lyon-domicile', url: csv('3f97c410-a15f-4d0e-843e-f13ab407a1ff'), sections: 'QNS', fit: sector('QNS'), where: (p) => near(p, /^69\d{3}$/),
    row: (r) => ({ siret: r.siret, postcode: r.code_postal, person: '', names: [r.nom], phones: [r.telephone], email: r.email }),
  },
  {
    // Associations de Nantes et de ses voisines, licence ouverte. Les fiches laissées à l'abandon sont écartées.
    ...french, name: 'associations-nantes', url: csv('75bc87c0-446a-42e6-92b7-734b780ebbd5'), sections: 'PQRS', fit: sector('PQRS'), where: (p) => near(p, /^44\d{3}$/),
    row: (r) => ({ siret: r.SIRET, postcode: r['Adresse du siège social : Code CEDEX'], person: '', names: [r["Nom de l'association"]], phones: [], email: /20(2[2-9]|[3-9]\d)/.test(r['Date de la dernière mise à jour']) ? kept(r["Nom de l'association"], r["Email de l'association"]) : '' }),
  },
  {
    // Associations d'Orléans, d'Angers et de Lorient, licence ouverte (Angers : ODbL).
    ...french, name: 'associations-orleans', url: csv('35e2d447-9d79-46fc-aede-74ecb9d188a2'), sections: 'PQRS', fit: sector('PQRS'), where: (p) => near(p, /^45\d{3}$/),
    row: (r) => ({ siret: '', postcode: r.siege_social_adress.match(/\b45\d{3}\b/)?.[0] ?? '45000', person: '', names: [r.Nom, r.sigle], phones: [r.siege_social_tel], email: kept(`${r.Nom} ${r.sigle}`, r.siege_social_email) }),
  },
  {
    ...french, name: 'associations-angers', url: csv('d98089be-1906-46a5-8ba9-d265896b85bd'), sections: 'PQRS', fit: sector('PQRS'), where: (p) => near(p, /^49\d{3}$/),
    row: (r) => ({ siret: '', postcode: r['Code postal'], person: '', names: [r['Nom long'], r['Nom court']], phones: [], email: kept(`${r['Nom long']} ${r['Nom court']}`, r.Mail) }),
  },
  {
    ...french, name: 'associations-lorient', url: csv('4bb8b0ae-0730-4024-ab75-06682769ebfc'), sections: 'PQRS', fit: sector('PQRS'), where: (p) => near(p, /^56\d{3}$/),
    row: (r) => ({ siret: r.num_siret, postcode: '56100', person: '', names: [r.nom, r.sigle], phones: [r.num_telephone], email: /yopmail/i.test(r.adresse_mail) ? '' : kept(`${r.nom} ${r.sigle}`, r.adresse_mail) }),
  },
  {
    // Clubs sportifs d'Occitanie (Région), licence ouverte.
    ...french, name: 'clubs-occitanie', url: csv('2dee27bb-38de-4806-897a-d97d0c9d9bd5'), sections: 'RS', fit: sector('RS'), where: (p) => near(p, /^(09|11|12|30|31|32|34|46|48|65|66|81|82)\d{3}$/),
    row: (r) => ({ siret: '', postcode: r.club_adresse.match(/\b\d{5}\b/)?.[0] ?? '', person: '', names: [r.nom], phones: [r.club_telephone], email: kept(r.nom, r.club_email) }),
  },
  // Bars, restaurants, hôtels et agences de Castille-et-León (Junta de Castilla y León), CC BY 4.0.
  ...[
    ['bares', '1284211832884'], ['restaurantes', '1284211839594'], ['cafeterias', '1284211834052'], ['alojamientos_hoteleros', '1284211831639'], ['turismo_rural', '1284211842462'], ['albergues_turisticos', '1284211830763'], ['campings', '1284211835498'],
    ['agencias_viajes', '1284211705232'], ['turismo_activo', '1284211841482'], ['salones-banquetes', '1284793935411'],
  ].map(([kind, id]) => ({
    name: `castille-${kind.replace(/_/g, '-')}`, country: 'ES', url: `${CASTILE}${kind}/${id}.csv`, turn: STEP, separator: ';', encoding: 'windows-1252', quoted: true, sections: 'INR', fit: /viajes/.test(kind) ? sector('N') : /activo/.test(kind) ? sector('NR') : /banquetes/.test(kind) ? (c) => (c.section === 'I' ? !BEDS.test(c.activity) : /[ée]v[ée]nement/i.test(c.activity)) : (c) => c.section === 'I' && BEDS.test(c.activity) === /alojam|rural|albergue|camping/.test(kind), where: (p) => near(p, /^(05|09|24|34|37|40|42|47|49)\d{3}$/),
    row: (r) => ({ siret: '', postcode: r['C.Postal'], person: '', names: [r.Nombre], address: r['Dirección'], phones: [r['Teléfono 1'], r['Teléfono 2']], email: r.Email }),
  })),
  // Organismes de formation et agences d'emploi de Lombardie (Regione Lombardia), IODL 2.0.
  ...['rtgr-i646', 'p7m4-6qsb'].map((id) => ({
    name: `lombardie-${id}`, country: 'IT', url: `https://www.dati.lombardia.it/resource/${id}.csv?$limit=20000`, turn: LOMBARDY, separator: ',', encoding: 'utf-8', quoted: true, sections: 'NP', fit: sector('NP'), where: (p) => near(p, /^(2[0-7]|46)\d{3}$/),
    row: (r) => ({ siret: '', postcode: r.cap, person: '', names: [r.denominazioneop], address: r.indunitorg, phones: [r.telefono], email: r.email }),
  })),
];
