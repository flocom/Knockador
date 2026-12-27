// Une seule grille d'activités (sections NAF) pour les deux sources.
import { readFileSync } from 'node:fs';
import { activity } from '../public/i18n.js';

const NAF = JSON.parse(readFileSync(new URL('./data/naf.json', import.meta.url), 'utf8'));

export const HEADCOUNT = {
  NN: 'Aucun salarié', '00': 'Aucun salarié', '01': '1 ou 2', '02': '3 à 5', '03': '6 à 9', 11: '10 à 19',
  12: '20 à 49', 21: '50 à 99', 22: '100 à 199', 31: '200 à 249', 32: '250 à 499', 41: '500 à 999',
  42: '1 000 à 1 999', 51: '2 000 à 4 999', 52: '5 000 à 9 999', 53: '10 000 et plus',
};

export const nafLabel = (code) => NAF[code] ?? '';

// Intitulés officiels de la NACE (Eurostat), dont la NAF est la version française.
const NACE = JSON.parse(readFileSync(new URL('./data/nace-en.json', import.meta.url), 'utf8'));

/** Activité d'une fiche dans la langue voulue. */
export const activityIn = (lang, c) => (lang === 'fr' ? c.activity : NACE[c.naf?.slice(0, 5)] ?? activity(lang, c.activity));

/** Section (lettre) d'un code NAF. */
export function nafSection(code) {
  const n = Number(String(code ?? '').slice(0, 2));
  const steps = [[3, 'A'], [9, 'B'], [33, 'C'], [35, 'D'], [39, 'E'], [43, 'F'], [47, 'G'], [53, 'H'], [56, 'I'], [63, 'J'], [66, 'K'], [68, 'L'], [75, 'M'], [82, 'N'], [84, 'O'], [85, 'P'], [88, 'Q'], [93, 'R'], [96, 'S'], [98, 'T'], [99, 'U']];
  return n ? steps.find(([max]) => n <= max)?.[1] ?? '' : '';
}

// Type OpenStreetMap -> [section, libellé].
const OSM = {
  amenity: {
    restaurant: ['I', 'Restaurant'], cafe: ['I', 'Café'], bar: ['I', 'Bar'], pub: ['I', 'Pub'], fast_food: ['I', 'Restauration rapide'],
    ice_cream: ['I', 'Glacier'], biergarten: ['I', 'Bar'], food_court: ['I', 'Restauration'], nightclub: ['R', 'Discothèque'],
    pharmacy: ['G', 'Pharmacie'], bank: ['K', 'Banque'], bureau_de_change: ['K', 'Bureau de change'], money_transfer: ['K', 'Transfert d’argent'],
    clinic: ['Q', 'Clinique'], doctors: ['Q', 'Médecin'], dentist: ['Q', 'Dentiste'], veterinary: ['M', 'Vétérinaire'], childcare: ['Q', 'Garde d’enfants'],
    kindergarten: ['P', 'Crèche ou maternelle'], driving_school: ['P', 'Auto-école'], language_school: ['P', 'École de langues'],
    music_school: ['P', 'École de musique'], dancing_school: ['P', 'École de danse'], car_rental: ['N', 'Location de voitures'],
    car_wash: ['G', 'Lavage auto'], vehicle_inspection: ['M', 'Contrôle technique'], fuel: ['G', 'Station-service'], cinema: ['R', 'Cinéma'],
    theatre: ['R', 'Théâtre'], casino: ['R', 'Casino'], coworking_space: ['N', 'Espace de coworking'], studio: ['J', 'Studio'],
    events_venue: ['N', 'Salle d’événements'], internet_cafe: ['J', 'Cybercafé'],
  },
  tourism: {
    hotel: ['I', 'Hôtel'], motel: ['I', 'Motel'], hostel: ['I', 'Auberge'], guest_house: ['I', 'Chambres d’hôtes'], apartment: ['I', 'Location de vacances'],
    chalet: ['I', 'Location de vacances'], camp_site: ['I', 'Camping'], caravan_site: ['I', 'Aire de camping-car'], gallery: ['R', 'Galerie d’art'],
    museum: ['R', 'Musée'], theme_park: ['R', 'Parc de loisirs'],
  },
  leisure: {
    fitness_centre: ['R', 'Salle de sport'], sports_centre: ['R', 'Centre sportif'], bowling_alley: ['R', 'Bowling'], escape_game: ['R', 'Escape game'],
    amusement_arcade: ['R', 'Salle de jeux'], dance: ['R', 'Danse'], golf_course: ['R', 'Golf'], marina: ['R', 'Port de plaisance'], sauna: ['S', 'Sauna'],
  },
  shop: {
    supermarket: ['G', 'Supermarché'], convenience: ['G', 'Épicerie'], bakery: ['C', 'Boulangerie'], butcher: ['G', 'Boucherie'], clothes: ['G', 'Vêtements'],
    shoes: ['G', 'Chaussures'], florist: ['G', 'Fleuriste'], jewelry: ['G', 'Bijouterie'], optician: ['G', 'Opticien'], books: ['G', 'Librairie'],
    hardware: ['G', 'Quincaillerie'], doityourself: ['G', 'Bricolage'], furniture: ['G', 'Meubles'], electronics: ['G', 'Électronique'],
    computer: ['G', 'Informatique'], mobile_phone: ['G', 'Téléphonie'], car: ['G', 'Concession automobile'], car_repair: ['G', 'Garage'],
    car_parts: ['G', 'Pièces automobiles'], motorcycle: ['G', 'Motos'], bicycle: ['G', 'Vélos'], tyres: ['G', 'Pneus'], alcohol: ['G', 'Vins et spiritueux'],
    wine: ['G', 'Caviste'], greengrocer: ['G', 'Primeur'], deli: ['G', 'Traiteur'], confectionery: ['G', 'Confiserie'], pastry: ['C', 'Pâtisserie'],
    chocolate: ['G', 'Chocolatier'], cheese: ['G', 'Fromagerie'], seafood: ['G', 'Poissonnerie'], gift: ['G', 'Cadeaux'], toys: ['G', 'Jouets'],
    sports: ['G', 'Articles de sport'], stationery: ['G', 'Papeterie'], newsagent: ['G', 'Presse'], tobacco: ['G', 'Tabac'], cosmetics: ['G', 'Cosmétiques'],
    perfumery: ['G', 'Parfumerie'], pet: ['G', 'Animalerie'], garden_centre: ['G', 'Jardinerie'], interior_decoration: ['G', 'Décoration'],
    hairdresser: ['S', 'Coiffeur'], beauty: ['S', 'Institut de beauté'], massage: ['S', 'Massage'], tattoo: ['S', 'Tatoueur'], laundry: ['S', 'Laverie'],
    dry_cleaning: ['S', 'Pressing'], funeral_directors: ['S', 'Pompes funèbres'], pet_grooming: ['S', 'Toilettage'], tailor: ['S', 'Retouches'],
    shoe_repair: ['S', 'Cordonnerie'], travel_agency: ['N', 'Agence de voyages'], rental: ['N', 'Location de matériel'], copyshop: ['N', 'Reprographie'],
    photo: ['M', 'Photographe'], department_store: ['G', 'Grand magasin'], variety_store: ['G', 'Bazar'], second_hand: ['G', 'Occasion'], antiques: ['G', 'Antiquités'],
  },
  office: {
    estate_agent: ['L', 'Agence immobilière'], property_management: ['L', 'Gestion immobilière'], insurance: ['K', 'Assurance'], financial: ['K', 'Services financiers'],
    financial_advisor: ['K', 'Conseil financier'], lawyer: ['M', 'Avocat'], notary: ['M', 'Notaire'], accountant: ['M', 'Comptable'], tax_advisor: ['M', 'Conseil fiscal'],
    architect: ['M', 'Architecte'], engineer: ['M', 'Ingénierie'], surveyor: ['M', 'Géomètre'], advertising_agency: ['M', 'Agence de publicité'], consulting: ['M', 'Conseil'],
    graphic_design: ['M', 'Graphisme'], it: ['J', 'Informatique'], telecommunication: ['J', 'Télécommunications'], newspaper: ['J', 'Presse'], publisher: ['J', 'Édition'],
    employment_agency: ['N', 'Agence d’emploi'], security: ['N', 'Sécurité'], travel_agent: ['N', 'Agence de voyages'], coworking: ['N', 'Espace de coworking'],
    moving_company: ['H', 'Déménagement'], logistics: ['H', 'Logistique'], courier: ['H', 'Coursier'], transport: ['H', 'Transport'], construction_company: ['F', 'Construction'],
    energy_supplier: ['D', 'Énergie'], educational_institution: ['P', 'Enseignement'], association: ['S', 'Association'], company: ['', 'Entreprise'], yes: ['', 'Entreprise'],
  },
  craft: {
    electrician: ['F', 'Électricien'], plumber: ['F', 'Plombier'], carpenter: ['F', 'Menuisier'], joiner: ['F', 'Menuisier'], painter: ['F', 'Peintre en bâtiment'],
    roofer: ['F', 'Couvreur'], hvac: ['F', 'Chauffage et climatisation'], plasterer: ['F', 'Plâtrier'], tiler: ['F', 'Carreleur'], glaziery: ['F', 'Vitrier'],
    builder: ['F', 'Maçon'], stonemason: ['C', 'Tailleur de pierre'], insulation: ['F', 'Isolation'], floorer: ['F', 'Pose de sols'], window_construction: ['F', 'Fenêtres'],
    gardener: ['N', 'Paysagiste'], cleaning: ['N', 'Nettoyage'], photographer: ['M', 'Photographe'], locksmith: ['F', 'Serrurier'], brewery: ['C', 'Brasserie artisanale'],
    winery: ['A', 'Domaine viticole'], caterer: ['I', 'Traiteur'], bakery: ['C', 'Boulangerie'], shoemaker: ['S', 'Cordonnerie'], tailor: ['C', 'Tailleur'],
    dressmaker: ['C', 'Couturier'], electronics_repair: ['S', 'Réparation électronique'],
  },
  healthcare: {},
};
const DEFAULTS = { shop: ['G', 'Commerce'], office: ['', 'Bureau'], craft: ['C', 'Artisan'], healthcare: ['Q', 'Santé'] };
const SKIP = new Set(['vacant', 'no', 'government', 'diplomatic', 'political_party', 'religion', 'hospital', 'administrative']);

/** Activité d'un lieu OpenStreetMap, ou null si ce n'est pas une entreprise. */
export function osmActivity(tags) {
  for (const kind of ['shop', 'craft', 'office', 'amenity', 'tourism', 'leisure', 'healthcare']) {
    const v = tags[kind]?.split(';')[0].trim();
    if (!v || SKIP.has(v)) continue;
    const known = OSM[kind][v] ?? DEFAULTS[kind];
    if (known) return { section: known[0], activity: known[1] };
  }
  return null;
}

export const OSM_FILTERS = [
  '[shop]', '[office]', '[craft]', '[healthcare]',
  ...['amenity', 'tourism', 'leisure'].map((k) => `[${k}~"^(${Object.keys(OSM[k]).join('|')})$"]`),
];
