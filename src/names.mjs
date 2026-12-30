// Noms d'entreprises et noms de domaine : lequel peut appartenir à l'autre ?
export const flat = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/œ/g, 'oe').replace(/&/g, ' et ').replace(/[^a-z0-9]+/g, ' ').trim();

const set = (s) => new Set(s.split(' '));
export const FORMS = set('sarl sas sasu eurl sa sci snc selarl selas selasu scp scm earl gaec ei eirl inc ltd llc ltee gmbh ag srl bv');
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

export const townOf = (c) => flat(c.city).replace(/ cedex.*| \d+$/, '');

/** Écritures possibles du nom, sans espace, et le détail en mots. */
export function cores(c) {
  const out = new Map();
  const town = townOf(c).replace(/ /g, '');
  const put = (words) => {
    const s = words.join('');
    if (s.length >= 4 && s.length <= 40 && s !== town && !out.has(s)) out.set(s, words);
  };
  for (const name of [c.name, c.legal, !c.unsure && c.aka].filter(Boolean)) {
    const main = name.replace(/\(.*?\)/g, ' ');
    for (const part of [main, ...(name.match(/\([^)]+\)/g) ?? []), ...main.split(/ [-–] |\||~/)]) {
      const words = flat(part).split(' ').filter((w) => w && !FORMS.has(w) && !STATUS.has(w));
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
/**
 * L'adresse du site porte-t-elle un nom propre à l'entreprise ? « psychologue-ville.fr » peut appartenir à n'importe quel confrère :
 * la page doit alors montrer le nom en toutes lettres.
 */
export function proper(c, host, page) {
  const site = host.replace(/^www\./, '').replace(/\.[a-z]+$/, '').replace(/[^a-z0-9]/g, '');
  const town = townOf(c).split(' ').filter(Boolean);
  const words = new Set([...PLAIN, ...town, town.join('')]);
  return [...cores(c)].some(([n, all]) => n.length >= 6 && !explained(n, words) && (site.includes(n) || (all.length > 1 && all.length < 5 && page.includes(` ${all.join(' ')} `))));
}

/** Une adresse e-mail et un site (ou un nom) ont-ils un mot propre en commun ? */
export function kin(names, mail, town = '') {
  const strip = (s) => {
    const all = flat(s).replace(/ /g, '');
    return (town ? all.replaceAll(town, '') : all).replace(GENERIC, ' ');
  };
  const [user, host] = mail.split('@');
  const target = strip(`${user} ${host.replace(/\.[a-z]+$/, '')}`).split(' ');
  for (const name of names) {
    for (const s of strip(name).split(' ')) {
      for (let i = 0; i + 5 <= s.length; i++) if (target.some((t) => t.includes(s.slice(i, i + 5)))) return true;
    }
  }
  return false;
}

/** Cette adresse porte-t-elle le nom du commerce, ou celui de son site ? */
export function bears(c, mail) {
  const [user, host] = mail.split('@');
  const site = /^https?:\/\/(?:www\.)?([^/:?#]+)/.exec(c.website ?? '')?.[1];
  if (site && (host === site || site.endsWith(`.${host}`))) return true;
  const town = townOf(c).split(' ').filter(Boolean);
  const words = new Set([...PLAIN, ...town, town.join('')]);
  const text = [user, host.replace(/\.[a-z]+$/, '')].map((x) => flat(x).replace(/ /g, ''));
  if ([...cores(c).keys()].some((n) => n.length >= 6 && !explained(n, words) && text.some((x) => x.includes(n)))) return true;
  return kin([c.name, c.legal, !c.unsure && c.aka].filter(Boolean), mail, town.join(''));
}
