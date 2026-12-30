// Téléphones, e-mails, sites et réseaux : mise au propre et mise en commun.
import { dial as phone } from './lands.mjs';

export { phone };

const EMAIL = /^[a-z0-9][a-z0-9._%+-]{0,63}@([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/;
const FAKE = /^no-?spam@|@(.*\.)?(domaine?|ex|example|exemple|email|mail|mysite|monsite|votre-?(site|domaine)|yourdomain|sentry|wixpress|sentry-next|company|test|site|adresse|mondomaine|xxx+)\.[a-z]+$|^(utilisateur|user|username|votre[-._]?(nom|e-?mail|adresse)|your-?(name|email)|nom|prenom|name|email|exemple|example|eksempel|beispiel|esempio|ejemplo|exempel|exemplo|voorbeeld|przyklad|priklad|john\.?doe|jane\.?doe|j(ean)?\.?dupont|f\.?dupont|(nom\.?prenom|prenom\.?nom)|(mon|ton|votre)-?(e?mail|adresse)|you|vous|xxx+)@|@(sentry\.io|.*\.wixpress\.com)$|\.(png|jpe?g|webp|svg|gif|avif|css|m?js|woff2?)$|^[0-9a-f]{24,}@/;

const GLUED = /(@(?:gmail\.com|icloud\.com|(?:orange|wanadoo|free|sfr|laposte|hotmail|yahoo|outlook|live)\.fr))\.[a-z]+$/; // « nom@orange.fr.Un devis ? »
const STUCK = /(@(?:[a-z0-9-]+\.)+(?:fr|com|net|org|eu|be|ch|lu))\.(?!(?:com|net|org)$)[a-z]{3,}$/; // « contact@exemple.fr.Plus d'infos »

export function email(raw) {
  const s = String(raw ?? '').trim().toLowerCase().replace(/^mailto:/, '').replace(/\?.*$/, '').replace(/^[.\-_]+|[.\-_]+$/g, '').replace(GLUED, '$1').replace(STUCK, '$1');
  return EMAIL.test(s) && !FAKE.test(s) ? s : '';
}

// Pages chez un tiers : utiles pour contacter, mais ce n'est pas le site de l'entreprise.
const PLATFORMS = [
  ['Facebook', /(^|\.)(facebook|fb)\.(com|me)$/], ['Instagram', /(^|\.)instagram\.com$/], ['LinkedIn', /(^|\.)linkedin\.com$/], ['WhatsApp', /(^|\.)(wa\.me|whatsapp\.com)$/],
  ['Messenger', /(^|\.)m\.me$/], ['X', /(^|\.)(twitter|x)\.com$/], ['TikTok', /(^|\.)tiktok\.com$/], ['YouTube', /(^|\.)(youtube\.com|youtu\.be)$/], ['Pinterest', /(^|\.)pinterest\.[a-z.]+$/],
  ['Linktree', /(^|\.)linktr\.ee$/], ['Doctolib', /(^|\.)doctolib\.[a-z]+$/], ['Planity', /(^|\.)planity\.com$/], ['Treatwell', /(^|\.)treatwell\.[a-z.]+$/],
  ['TheFork', /(^|\.)(thefork|lafourchette)\.[a-z.]+$/], ['Booking', /(^|\.)booking\.com$/], ['Airbnb', /(^|\.)airbnb\.[a-z.]+$/], ['Tripadvisor', /(^|\.)tripadvisor\.[a-z.]+$/],
  ['PagesJaunes', /(^|\.)pagesjaunes\.fr$/], ['Google', /(^|\.)(google\.[a-z.]+|goo\.gl|g\.page|g\.co)$/], ['Uber Eats', /(^|\.)ubereats\.com$/], ['Deliveroo', /(^|\.)deliveroo\.[a-z.]+$/],
  ['Just Eat', /(^|\.)just-eat\.[a-z.]+$/], ['Abritel', /(^|\.)abritel\.fr$/], ['Gîtes de France', /(^|\.)gites-de-france\.com$/], ['Leboncoin', /(^|\.)leboncoin\.fr$/],
];

export function platform(url) {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return PLATFORMS.find(([, re]) => re.test(host))?.[0] ?? '';
  } catch {
    return '';
  }
}

/** Adresse web complète et sûre à afficher, ou ''. */
export function link(raw) {
  const s = String(raw ?? '').trim();
  if (!s || /\s/.test(s) || (/^[a-z][a-z0-9+.-]*:/i.test(s) && !/^https?:\/\//i.test(s) && !/^[^/]+\.[a-z]+:\d/i.test(s))) return '';
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s.replace(/^\/+/, '')}`);
    if (!/^[a-z0-9.-]+\.[a-z0-9-]{2,}$/i.test(u.hostname) || u.username || /\.\d+$/.test(u.hostname)) return '';
    for (const k of [...u.searchParams.keys()]) if (/^(utm_|fbclid|gclid)/i.test(k)) u.searchParams.delete(k);
    return u.href;
  } catch {
    return '';
  }
}

export const NONE = { phones: [], emails: [], website: '', links: [], form: '' };
const MAX = 6;

/** Ajoute des coordonnées sans doublon. Rend vrai si quelque chose est nouveau. */
export function add(c, { phones = [], emails = [], urls = [], form = '' }, country = '') {
  let fresh = false;
  const put = (key, value, same = (x) => x === value) => {
    if (!value || c[key].some(same) || c[key].length >= MAX) return;
    c[key] = [...c[key], value];
    fresh = true;
  };
  for (const p of phones) put('phones', phone(p, country));
  for (const e of emails) put('emails', email(e));
  for (const raw of urls) {
    const url = link(raw);
    if (!url) continue;
    const name = platform(url);
    if (name) put('links', { name, url }, (x) => x.name === name);
    else if (!c.website) {
      c.website = url;
      fresh = true;
    }
  }
  if (form && !c.form) {
    c.form = form;
    fresh = true;
  }
  return fresh;
}

/** Fiche lue en base : celles de la version 1.0 n'avaient qu'un contact de chaque sorte. */
export function modern(c) {
  if (c.phones) return c;
  const { phone: p, email: e, website: w, source = '', ...rest } = c;
  const out = { ...rest, ...NONE, sources: source.split('+') };
  add(out, { phones: [p], emails: [e], urls: [w] }, c.siret ? 'FR' : '');
  if (p && !out.phones.length) out.phones = [p];
  return out;
}
