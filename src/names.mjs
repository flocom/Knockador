// Noms d'entreprises et noms de domaine : lequel peut appartenir à l'autre ?
import { COMMONPLACE, LOCAL, SHAPES, TAILS, dots } from './lands.mjs';

const LETTERS = { ß: 'ss', ø: 'o', æ: 'ae', œ: 'oe', ł: 'l', đ: 'd', ð: 'd', þ: 'th', ı: 'i' };
const [CYRILLIC, GREEK] = ['а a б b в v г g д d е e ж zh з z и i й y к k л l м m н n о o п p р r с s т t у u ф f х h ц ts ч ch ш sh щ sht ъ a ь  ю yu я ya ы y э e і i ї yi є ye ґ g ј j љ lj њ nj ћ c ђ d џ dz ѓ g ќ k ѕ dz', 'α a β v γ g δ d ε e ζ z η i θ th ι i κ k λ l μ m ν n ξ x ο o π p ρ r σ s ς s τ t υ y φ f χ ch ψ ps ω o'].map((t) => {
  const l = t.split(' ');
  return Object.fromEntries(l.flatMap((x, i) => (/^[\u0370-\u04ff]$/.test(x) ? [[x, /^[a-z]+$/.test(l[i + 1] ?? '') ? l[i + 1] : '']] : [])));
});
const ALL = { ...LETTERS, ...CYRILLIC, ...GREEK };
/** Sans accents, en lettres latines : « Bäckerei Größe » et « Καφέ » se comparent et s'écrivent dans une adresse web. */
export const latin = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\x00-\x7f]/g, (x) => ALL[x] ?? x);
export const flat = (s) => latin(s).replace(/&/g, ' et ').replace(/[^a-z0-9]+/g, ' ').trim();

const set = (s) => new Set(s.split(' '));
export const FORMS = set('sarl sas sasu eurl sa sci snc selarl selas selasu scp scm earl gaec ei eirl inc ltd llc ltee gmbh ag srl bv');
for (const x of SHAPES) FORMS.add(x);
export const STATUS = set('ste societe ets etablissements entreprise monsieur madame mme mr');
const LINKS = set('le la les l un une des du de d et a au aux en');
// Mots qu'un commerce ajoute souvent à son nom, selon son activité.
const TRADES = [
  [/restaur|brasser|pizz|cr[eê]p|d[ée]bit|\bbar\b|caf[ée]|traiteur/i, 'restaurant resto brasserie bar cafe pizzeria pizza creperie bistro bistrot traiteur'], [/h[oô]tel|h[ée]berg|camping|chambre/i, 'hotel hotels gite gites chambres camping residence'],
  [/coiff/i, 'coiffure coiffeur salon barber'], [/beaut|esth/i, 'beaute institut esthetique spa'], [/boulang|p[âa]tis/i, 'boulangerie patisserie'], [/bouch|charcut/i, 'boucherie charcuterie traiteur'],
  [/pharma/i, 'pharmacie'], [/opti|lunet/i, 'optique opticien opticiens'], [/m[ée]dec|sant|dent|kin|infirm|psych|ost/i, 'cabinet docteur dr dentiste osteopathe osteo kine psychologue sante'],
  [/avocat|jurid|notair/i, 'avocat avocats notaire notaires cabinet'], [/archi/i, 'architecte architectes architecture archi'], [/immob/i, 'immobilier immo agence'], [/fleur/i, 'fleurs fleuriste'],
  [/auto|garage|r[ée]par/i, 'garage auto automobile automobiles reparation'], [/b[âa]ti|constr|ma[çc]on|menuis|plomb|[ée]lectri|peint|couver|travaux|chauff|isol/i, 'batiment construction renovation menuiserie plomberie electricite peinture couverture maconnerie chauffage habitat travaux'],
  [/v[êe]te|habill|mode|chauss|bijou|commerce/i, 'boutique shop store mode bijouterie chaussures decoration deco'], [/conseil|gestion|compta|programm|informat/i, 'conseil consulting conseils informatique expertise comptable'],
  [/photo/i, 'photo photographe photographie photos'], [/enseign|form|[ée]cole/i, 'formation ecole cours coaching'], [/\bart|spect|cr[ée]a/i, 'art artiste atelier galerie'],
];
const COMMON = 'france fr officiel web site contact pro sarl sas groupe et le la les de du'.split(' ');
const GENERIC = new RegExp([...new Set([...TRADES.flatMap(([, s]) => s.split(' ')).filter((w) => w.length > 3), 'officiel', 'contact', 'france', 'bonjour', 'hello', 'maison', 'studio', 'design', 'digital', 'webnode', 'wixsite', 'jimdo', 'wordpress', 'business', 'site', 'solocal', 'monsite'])].sort((a, b) => b.length - a.length).join('|'), 'g');

const FRENCH = /^(FR|GP|MQ|GF|RE|YT|BL|MF|PM|)$/;
const VAGUE = new Set([...COMMON, ...LINKS, ...TRADES.flatMap(([, s]) => s.split(' ')), ...COMMONPLACE]);
/** Sans les formes écrites avec des points, sauf si le nom n'est que cela. */
export const undot = (name, country = '') => {
  const s = String(name ?? '').replace(dots(country), ' ');
  return flat(s).length > 1 ? s : String(name ?? '');
};
/** Sans la forme de société qui termine le nom (« Müller Bau KG »), sauf si elle seule le distingue (« Coiffure KG »). */
export const stem = (words, country = '') => {
  const least = FRENCH.test(country) ? 2 : 1; // « Banque CIC » n'est pas toute « Banque »
  const out = [...words];
  const tail = (w) => TAILS.has(w) || !!LOCAL[country]?.split(' ').includes(w);
  while (out.length > least && (FRENCH.test(country) ? /^(inc|kg|mbh|gbr|sro|kft|doo|ood|eood|ehf)$/ : { test: tail }).test(out.at(-1)) && !out.slice(0, -1).every((w) => VAGUE.has(w) || tail(w))) out.pop();
  return out;
};

const EXTRA = 'optik sushi kebab reiseburo reisebuero versicherung fahrschule autoescuela autoscuola rijschool lavanderia lavanderie wascherei waescherei reinigung blomster tannlege tandlaege tandlakare farmakeio estiatorio xenodocheio kafeteria aptek apteka ubezpieczenia assicurazioni verzekeringen seguros insurance bestattungen funeral driving laundry travel viaggi viajes reisen'.split(' ');
const ABROAD = new RegExp([...new Set([...GENERIC.source.split('|'), ...COMMONPLACE, ...EXTRA])].filter((x) => x.length > 4 || GENERIC.source.split('|').includes(x)).sort((a, b) => b.length - a.length).join('|'), 'g');

export const townOf = (c) => flat(c.city).replace(/ cedex.*| \d+$/, '');

const UML = (s) => s.replace(/[äöüÄÖÜ]/g, (x) => ({ ä: 'ae', ö: 'oe', ü: 'ue' })[x.toLowerCase()]);
/** Toutes les écritures de la ville, sans espace. */
export function towns(c) {
  const out = new Set();
  for (const part of [c.city, ...String(c.city ?? '').split(/[/()]| [-–] /)]) for (const s of [part, UML(String(part ?? '').normalize('NFC'))]) {
    const t = townOf({ city: s });
    for (const x of [t, t.replace(/ (am|an der|im|ob der|in der|bei|upon|on|under|aan den|aan de|sur|sul|di|v|nad|pri) .+$/, ''), t.replace(/ [a-zø]{1,2}$/, '')]) if (x.length > (x === t ? 2 : 4)) out.add(x.replace(/ /g, ''));
  }
  return [...out].sort((a, b) => b.length - a.length);
}

/** Petits noms d'un magasin : premier mot de sa ville (« clermont@ »), quartier écrit dans son nom (« Zoupla Bastille »), mais pas un mot de l'enseigne. */
export function nick(c) {
  const [head, ...rest] = townOf(c).split(' ');
  const usual = new Set(plainWords('XX'));
  const site = flat(URL.parse(c.website ?? '')?.hostname).replace(/ /g, '');
  return [rest.length ? head : '', ...flat(`${c.name} ${c.aka ?? ''}`).split(' ').filter((w) => !site.includes(w))].filter((w) => w.length > 4 && !/^(sainte?|villeneuve|villers|villiers|chateau|grande?|petite?|mount|north|south|east|west|great|little|sankt|santa|santo)$/.test(w) && !usual.has(w));
}

/** Écritures possibles du nom, sans espace, et le détail en mots. */
export function cores(c, country = '') {
  const out = new Map();
  const town = townOf(c).replace(/ /g, '');
  const put = (words) => {
    const s = words.join('');
    if (s.length >= 4 && s.length <= 40 && s !== town && !out.has(s)) out.set(s, words);
  };
  for (const name of [c.name, c.legal, !c.unsure && c.aka].filter(Boolean)) {
    const main = undot(name.replace(/\(.*?\)/g, ' '), country);
    for (const part of [main, ...(name.match(/\([^)]+\)/g) ?? []), ...main.split(/ [-–] |\||~/)]) {
      const words = stem(flat(part).split(' ').filter((w) => w && !FORMS.has(w) && !STATUS.has(w)), country);
      if (!words.length) continue;
      put(words);
      const bare = [...words];
      while (bare.length > 1 && LINKS.has(bare[0])) bare.shift();
      put(bare);
      put(words.filter((w) => !LINKS.has(w)));
      if (words.length === 2 && !LINKS.has(words[0])) put([words[1], words[0]]); // « Dupont Marie » et « Marie Dupont »
    }
  }
  return out;
}

/** Le nom réduit à ce qui le distingue : son premier mot (« Rovalin Arkitekter »), sans métier ni ville au bout, ses deux premiers mots, le dernier (un nom de famille). À prendre avec une preuve stricte. */
export function briefs(c, country = '') {
  const out = new Map();
  const town = townOf(c).split(' ').filter(Boolean);
  const usual = new Set([...plainWords(country), ...town, ...towns(c), String(c.postcode ?? '').slice(0, 2)]);
  const put = (words) => words.join('').length > 4 && !explained(words.join(''), usual) && out.set(words.join(''), words);
  for (const name of [c.name, c.aka].filter(Boolean)) {
    for (const part of undot(name.replace(/\(.*?\)/g, ' '), country).split(/ [-–] |\||~|[:,]/)) {
      const words = stem(flat(part).split(' ').filter((w) => w && !FORMS.has(w) && !STATUS.has(w)), country);
      while (words.length > 1 && usual.has(words[0])) words.shift();
      while (words.length > 1 && usual.has(words.at(-1))) words.pop();
      if (!words.length) continue;
      put(words.slice(0, 1));
      put(words);
      if (words.length > 2 && !LINKS.has(words[1])) put(words.slice(0, 2));
      put(words.slice(-1));
    }
  }
  return out;
}

const SOCIALS = /(^|\.)(facebook|fb|instagram|tiktok|twitter|x|youtube)\.com$/;
const NOT_NAME = /^(pages?|people|p|pg|profile\.php|groups|sharer.*|share|events|watch|reels?|stories|explore|channel|c|user|home\.php|public|search|photos?|media|login|hashtag|story\.php|permalink\.php|\d+)$/i;
/** Autres noms de l'entreprise, à prendre avec une preuve : second nom incertain, nom de sa page Facebook ou Instagram (lu dans le lien). */
export function clues(c) {
  const known = cores(c);
  const out = new Set();
  const plain = [c.name, c.legal].filter(Boolean).map((n) => n.replace(/^\s*(association|asso|ma[iî]tre|docteur|dr|cabinet)\s+/i, ''));
  for (const name of [c.unsure && c.aka, ...plain].filter(Boolean)) for (const n of cores({ name, city: c.city }).keys()) out.add(n);
  for (const { url } of c.links ?? []) {
    const u = URL.canParse(url) ? new URL(url) : null;
    if (!u || !SOCIALS.test(u.hostname)) continue;
    const parts = u.pathname.split('/').filter(Boolean);
    const id = (/^(pages|people|p|pg)$/i.test(parts[0] ?? '') ? parts[1] : parts[0]) ?? '';
    if (NOT_NAME.test(id) || id.includes('%')) continue;
    const n = flat(id.replace(/[-_.]?\d{9,}$/, '')).replace(/ /g, '');
    out.add(n);
    out.add(n.replace(/(officiel(le)?|official|france|shop|store|fr)$/, ''));
  }
  return [...out].filter((n) => n.length > 4 && n.length < 41 && !/^\d+$/.test(n) && !known.has(n));
}

/** Mots qui peuvent accompagner le nom dans l'adresse du site : métier, ville, département. */
export function company(c) {
  const town = townOf(c).split(' ').filter(Boolean);
  const words = new Set([...COMMON, ...town, town.join(''), town.join('').replace(/^saint/, 'st'), String(c.postcode ?? '').slice(0, 2), c.postcode].filter(Boolean));
  for (const [re, list] of TRADES) if (re.test(c.activity ?? '')) for (const w of list.split(' ')) words.add(w);
  return words;
}

/** Le mot de métier le plus courant de son activité. */
export const trade = (c) => TRADES.find(([re]) => re.test(c.activity ?? ''))?.[1].split(' ')[0] ?? '';

export function explained(rest, words) {
  const ok = [true];
  for (let i = 0; i < rest.length; i++) if (ok[i]) for (const w of words) if (w && rest.startsWith(w, i)) ok[i + w.length] = true;
  return !!ok[rest.length];
}

export const PLAIN = [...COMMON, ...LINKS, ...TRADES.flatMap(([, s]) => s.split(' ')), ...'psychotherapeute psy therapie therapeute gestalt sophrologue sophrologie hypnose naturopathe kinesitherapeute orthophoniste infirmier medical massage bien etre voyage voyages'.split(' ')];
const EVERYWHERE = [...PLAIN, ...EXTRA, ...COMMONPLACE.filter((x) => x.length > 2), ...'am im zu el il lo di da zum zur bei vom aan bij met con per para tussen'.split(' ')];
/** Mots trop courants, dans ce pays, pour désigner une entreprise. */
export const plainWords = (country = '') => (FRENCH.test(country) ? PLAIN : EVERYWHERE);
/**
 * L'adresse du site porte-t-elle un nom propre à l'entreprise ? « psychologue-ville.fr » peut appartenir à n'importe quel confrère :
 * la page doit alors montrer le nom en toutes lettres.
 */
export function proper(c, host, page, country = '') {
  const site = host.replace(/^www\./, '').replace(/(\.(co|com|org|net))?\.[a-z]+$/, '').replace(/[^a-z0-9]/g, '');
  const town = townOf(c).split(' ').filter(Boolean);
  const words = new Set([...plainWords(country), ...town, town.join('')]);
  return [...cores(c, country)].some(([n, all]) => n.length >= 6 && !explained(n, words) && (site.includes(n) || (all.length > 1 && all.length < 5 && page.includes(` ${all.join(' ')} `))));
}

// Métiers à tréma, sans lui : à ôter seulement de l'écriture « ue », car Bucher et Bader sont aussi des noms de famille.
const UMLAUT = /mobel|mobler|kuchen|kokken|bader|bucher|gebaude|turen|boden|dacher|tomrer/g;
/** Une adresse e-mail et un site (ou un nom) ont-ils un mot propre en commun ? */
export function kin(names, mail, town = '', country = '') {
  const list = [town].flat().filter(Boolean);
  const usual = FRENCH.test(country) ? GENERIC : ABROAD;
  const strip = (s) => {
    const all = flat(s).replace(/ /g, '');
    return list.reduce((x, t) => x.replaceAll(t, ' '), all).replace(usual, ' ');
  };
  const [user, host] = mail.split('@');
  const target = strip(`${user} ${host.replace(/\.[a-z]+$/, '')}`).split(' ');
  // « Büchi » s'écrit « buechi » dans une adresse. La comparaison se fait après avoir ôté métiers et villes.
  const spelled = strip(`${user} ${host.replace(/\.[a-z]+$/, '')}`.replace(/ae|oe|ue|aa/g, (x) => x[0])).replace(UMLAUT, ' ').split(' ');
  for (const name of names) {
    const goals = /[äöüøå]/i.test(name ?? '') ? [...target, ...spelled] : target;
    for (const s of strip(name).split(' ')) {
      for (let i = 0; i + 5 <= s.length; i++) if (goals.some((t) => t.includes(s.slice(i, i + 5)))) return true;
    }
  }
  return false;
}

/** Cette adresse porte-t-elle le nom du commerce, ou celui de son site ? */
export function bears(c, mail, country = '') {
  const [user, host] = mail.split('@');
  const site = /^https?:\/\/(?:www\.)?([^/:?#]+)/.exec(c.website ?? '')?.[1];
  if (site && (host === site || site.endsWith(`.${host}`))) return true;
  const town = townOf(c).split(' ').filter(Boolean);
  const words = new Set([...plainWords(country), ...town, town.join('')]);
  const text = [user, host.replace(/\.[a-z]+$/, '')].map((x) => flat(x).replace(/ /g, ''));
  if ([...cores(c, country).keys()].some((n) => n.length >= 6 && !explained(n, words) && text.some((x) => x.includes(n)))) return true;
  return kin([c.name, c.legal, !c.unsure && c.aka].filter(Boolean), mail, towns(c), country);
}
