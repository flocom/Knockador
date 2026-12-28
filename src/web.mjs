// Visite les sites des entreprises pour y lire les coordonnées affichées.
// Les adresses viennent de bases ouvertes à tous : jamais de connexion vers une adresse privée.
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';
import vm from 'node:vm';
import { brotliDecompressSync, gunzipSync, inflateSync } from 'node:zlib';
import { email, link, phone, platform } from './contact.mjs';
import { sleep } from './net.mjs';
import { places, reveal, scripts, wordpress, wordpressPages } from './reveal.mjs';

const MAX = 1_500_000;
const BUDGET = 30_000; // ms par site
const SEARCH = 15_000; // ms pour trouver le site d'une entreprise
const PATIENCE = 800; // ms de calcul par page : au-delà, la page est piégée ou illisible

/** Lance un calcul sur un texte venu d'ailleurs, arrêté de force s'il dure trop : il ne doit jamais bloquer le serveur. */
const guard = new vm.Script('job()');
export function limited(job, timeout = PATIENCE) {
  let out;
  guard.runInNewContext({ job: () => void (out = job()) }, { timeout });
  return out;
}

const PRIVATE = new BlockList();
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3]]) PRIVATE.addSubnet(net, bits, 'ipv4');
const GLOBAL6 = new BlockList(); // seul 2000::/3 est public
GLOBAL6.addSubnet('2000::', 3, 'ipv6');
for (const [net, bits] of [['2001:db8::', 32], ['2002::', 16], ['2001::', 32]]) PRIVATE.addSubnet(net, bits, 'ipv6');

export function isPublic(ip) {
  const v = isIP(ip);
  if (v === 4) return !PRIVATE.check(ip, 'ipv4');
  return v === 6 && GLOBAL6.check(ip, 'ipv6') && !PRIVATE.check(ip, 'ipv6');
}

function lookup(host, options, done) {
  dns.lookup(host, { all: true, family: options.family }, (err, list) => {
    if (err) return done(err);
    const ok = list.filter((a) => isPublic(a.address));
    if (!ok.length) return done(Object.assign(new Error('adresse privée'), { code: 'EPRIVATE' }));
    return options.all ? done(null, ok) : done(null, ok[0].address, ok[0].family);
  });
}

/** Lit une page. Rend { url, status, type, text }. */
export async function read(address, { agent, signal, resolve = lookup, limit = 9000, any = false, types = /html|text\/plain/i }) {
  const stop = AbortSignal.any([signal, AbortSignal.timeout(limit)].filter(Boolean));
  let url = address;
  for (let hop = 0; hop < 5; hop++) {
    const u = new URL(url);
    if (!any && u.port && !['80', '443'].includes(u.port)) throw new Error('port refusé');
    if (isIP(u.hostname.replace(/^\[|\]$/g, '')) && !any) throw new Error('adresse refusée');
    const r = await one(u, agent, stop, resolve, types);
    if (r.status >= 300 && r.status < 400 && r.location) {
      const next = new URL(r.location, u).href;
      url = any ? next : link(next);
      if (!url) throw new Error('redirection refusée');
      continue;
    }
    return { ...r, url };
  }
  throw new Error('trop de redirections');
}

function one(u, agent, signal, resolve, types) {
  return new Promise((ok, no) => {
    const req = (u.protocol === 'https:' ? https : http).get(u, {
      lookup: resolve, signal, agent: false,
      headers: { 'User-Agent': agent, Accept: 'text/html,application/xhtml+xml,text/plain;q=0.8', 'Accept-Language': 'fr,en;q=0.7', 'Accept-Encoding': 'gzip, br, deflate' },
    }, (res) => {
      const type = String(res.headers['content-type'] ?? '');
      const out = { status: res.statusCode, location: res.headers.location, type, text: '' };
      if ((out.status >= 300 && out.status < 400) || (type && !types.test(type))) {
        res.destroy();
        return ok(out);
      }
      const parts = [];
      let n = 0;
      res.on('data', (p) => {
        n += p.length;
        parts.push(p);
        if (n > MAX) {
          res.destroy();
          no(new Error('page trop lourde'));
        }
      });
      res.on('error', no);
      res.on('end', () => {
        try {
          let b = Buffer.concat(parts);
          const o = { maxOutputLength: 4 * MAX };
          const e = res.headers['content-encoding'];
          if (e === 'gzip') b = gunzipSync(b, o);
          else if (e === 'br') b = brotliDecompressSync(b, o);
          else if (e === 'deflate') b = inflateSync(b, o);
          const latin = /charset=["']?(iso-8859|windows-125)/i.test(type + b.toString('latin1', 0, 2000));
          ok({ ...out, text: b.toString(latin ? 'latin1' : 'utf8') });
        } catch (err) {
          no(err);
        }
      });
      return undefined;
    });
    req.on('error', no);
  });
}

/** robots.txt : ce chemin est-il interdit à tous les robots ? */
export function forbidden(robots, pathname) {
  let mine = false;
  let inRules = true;
  let best = { size: -1, no: false };
  for (const line of robots.split(/\r?\n/)) {
    const m = line.replace(/#.*/, '').match(/^\s*([a-z-]+)\s*:\s*(.*?)\s*$/i);
    if (!m) continue;
    const key = m[1].toLowerCase();
    if (key === 'user-agent') {
      if (inRules) mine = false;
      inRules = false;
      if (m[2] === '*' || /^knockador/i.test(m[2])) mine = true;
    } else if (key === 'allow' || key === 'disallow') {
      inRules = true;
      if (!mine || !m[2]) continue;
      const re = new RegExp('^' + m[2].slice(0, 200).replace(/[.+?^{}()|[\]\\]/g, '\\$&').replace(/\*+/g, '.*').replace(/\$(?!$)/g, '\\$'));
      if (re.test(pathname) && (m[2].length > best.size || (m[2].length === best.size && key === 'allow'))) best = { size: m[2].length, no: key === 'disallow' };
    }
  }
  return best.no;
}

const ENTITY = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', commat: '@', period: '.' };
const decode = (s) => s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (all, e) => {
  if (e[0] !== '#') return ENTITY[e.toLowerCase()] ?? all;
  const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1));
  return n > 31 && n < 0x110000 ? String.fromCodePoint(n) : ' ';
});
const unescape = (s) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

const FREE = /@(gmail|googlemail|orange|wanadoo|free|sfr|laposte|hotmail|outlook|live|msn|yahoo|ymail|icloud|me|mac|bbox|neuf|numericable|aol|gmx|bluewin|sunrise|videotron|bell|sympatico|protonmail|proton|skynet|telenet|web|t-online|libero|btinternet)\./;
// Adresses réservées aux demandes juridiques ou techniques : inutiles pour joindre l'entreprise.
const ROLE = /^(data|legal|abuse|webmaster|hostmaster|postmaster|lopd|dsar)@|^[^@]*(\bdpo\b|dpo_|_dpo|rgpd|gdpr|privacy|donnees[-_.]?perso|data[-_.]?protection|protection[-_.]?(des[-_.]?)?donnees|whistle|compliance|ethic|ethique|no-?reply|ne-?pas-?repondre)[^@]*@/;
// Une fin inconnue trahit une adresse collée au mot suivant dans le texte.
const TLD = /\.([a-z]{2}|com|net|org|info|biz|pro|bzh|paris|alsace|corsica|immo|shop|store|online|site|studio|agency|cafe|bio|app|dev|cloud|digital|design|events|fitness|restaurant|coop|travel|xyz|club|group|global|solutions|services|consulting|media|photo|photography|boutique|fashion|beauty|clinic|dental|legal|tech|architecte|notaires|avocat|wine|vin|hotel|london|swiss|quebec|test)$/;
const MORE = /contact|joindre|confidential|privacy|donn[eé]es|cgv|conditions|propos|about|qui[-_ ]sommes|[eé]quipe|infos?[-_ ]?prat|devis|reserv|r[eé]serv/i;
const FR_PHONE = /(?<![\d.,/-])(?:(?:\+|00)33[\s.\u00a0]?(?:\(0\)[\s.\u00a0]?)?|0)[1-9](?:[\s.\u00a0-]?\d{2}){4}(?![\d])/g;
const NOT_PROFILE = /\/(sharer|share|intent|plugins|dialog|tr|policies|legal|privacy|help|hashtag|embed|watch|login|home)\b|sharer\.php|[?&](text|u|url)=http|^https?:\/\/[^/]+\/?$/i;
const SOCIAL = new Set(['Facebook', 'Instagram', 'LinkedIn', 'WhatsApp', 'Messenger', 'X', 'TikTok', 'YouTube', 'Linktree', 'Doctolib', 'Planity', 'Treatwell', 'TheFork']);

/** Coordonnées visibles dans une page. */
export function extract(html, address, { legal = false } = {}) {
  const base = new URL(address);
  const labels = base.hostname.split('.');
  const own = labels.at(-2).length <= 3 && labels.length > 2 && labels.at(-3) !== 'www' ? labels.at(-3) : labels.at(-2); // cafe.co.uk -> cafe
  const visible = decode(html.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(script|style|noscript|template|svg)\b[\s\S]*?<\/\1\s*>/gi, ' '));
  const hrefs = [];
  for (const m of visible.matchAll(/<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]{0,300}?)(?=<\/a|<a\b|$)/gi)) hrefs.push([(m[1] ?? m[2] ?? m[3]).trim(), m[4].replace(/<[^>]*>/g, ' ')]);
  const data = [...html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]).join('\n');
  const text = visible.replace(/<[^>]*>/g, ' ');

  const emails = new Set();
  // Les mentions légales citent aussi l'hébergeur et l'agence web : on n'y garde que les adresses de l'entreprise.
  const mail = (raw, trusted) => {
    const e = email(raw);
    if (e && !ROLE.test(e) && (trusted || TLD.test(e) || e.endsWith(`.${labels.at(-1)}`)) && (FREE.test(e) || e.split('@')[1].includes(own) || (trusted && !legal))) emails.add(e);
  };
  for (const [h] of hrefs) if (/^mailto:/i.test(h)) mail(unescape(h), true);
  for (const m of data.matchAll(/"email"\s*:\s*"([^"]+)"/gi)) mail(m[1], true);
  for (const m of text.matchAll(/[a-z0-9][a-z0-9._%+-]*\s?@\s?(?:[a-z0-9-]+\.)+[a-z]{2,24}/gi)) mail(m[0].replace(/\s/g, ''), false);

  for (const e of reveal(html, decode)) mail(unescape(e).replace(/^mailto:/i, ''), false);

  // Beaucoup d'adresses personnelles sur une page : ce sont celles d'autres franchisés ou annonceurs.
  const free = [...emails].filter((e) => FREE.test(e));
  if (free.length > 2) for (const e of free) emails.delete(e);

  const phones = new Set();
  if (!legal) {
    for (const [h] of hrefs) if (/^tel:/i.test(h)) phones.add(unescape(h.slice(4)).split(/[;?]/)[0]);
    for (const m of data.matchAll(/"telephone"\s*:\s*"([^"]+)"/gi)) phones.add(m[1]);
    if (!phones.size) for (const m of text.matchAll(FR_PHONE)) phones.add(m[0]);
  }

  const urls = [];
  const pages = { contact: '', legal: '', more: [] };
  for (const [h, label] of hrefs) {
    let u;
    try {
      u = new URL(h, base);
    } catch {
      continue;
    }
    if (!/^https?:$/.test(u.protocol)) continue;
    const name = platform(u.href);
    if (name) {
      if (SOCIAL.has(name) && !NOT_PROFILE.test(u.href)) urls.push(u.href);
    } else if (u.hostname.replace(/^www\./, '') === base.hostname.replace(/^www\./, '')) {
      const where = `${u.pathname} ${label}`;
      u.hash = '';
      if (!pages.contact && /contact|kontakt|nous[- ]?(joindre|ecrire|écrire)/i.test(where)) pages.contact = u.href;
      if (!pages.legal && /mentions?[-_ ]?l[eé]gales|legal|imprint|impressum/i.test(where)) pages.legal = u.href;
      else if (pages.more.length < 8 && u.href !== pages.contact && MORE.test(where) && !/rejoin|recrut|career|login|panier|cart/i.test(where) && !pages.more.includes(u.href)) pages.more.push(u.href);
    }
  }
  return { emails: [...emails].slice(0, 5), phones: [...phones].slice(0, 5), urls: [...new Set(urls)].slice(0, 10), pages };
}

/** Coordonnées trouvées sur un site : accueil, page de contact, puis mentions légales si besoin. */
/**
 * Lit un site : accueil, contact, mentions légales, puis d'autres pages tant qu'aucun e-mail n'est trouvé.
 * « accept(texte, résultat) » sert aux sites devinés : sans preuve que c'est la bonne entreprise, rend null.
 */
export async function visit(address, { agent, signal, country = '', gap = 400, accept = null, ...options }) {
  const out = { emails: [], phones: [], urls: [], form: '', dead: false, deep: 1 };
  // Un site très lent ne retient pas les autres : passé ce délai, on garde ce qui a été lu.
  const until = Date.now() + BUDGET;
  const get = (u, more) => read(u, { agent, signal, ...options, ...more, limit: Math.max(1, Math.min(options.limit ?? 9000, until - Date.now())) });
  const robots = await get(new URL('/robots.txt', address).href).then((r) => (r.status === 200 && /plain/i.test(r.type) ? r.text.slice(0, 100_000) : ''), (e) => {
    if (['ENOTFOUND', 'EPRIVATE'].includes(e.code)) throw e;
    return '';
  });
  const allowed = (u) => {
    const { pathname, search } = new URL(u);
    return !limited(() => forbidden(robots, pathname + search));
  };
  let text = '';
  let proved = !accept;
  const seen = new Set();
  const take = (html, url, legal) => limited(() => {
    const x = extract(html, url, { legal });
    for (const k of ['emails', 'phones', 'urls']) out[k] = [...new Set([...out[k], ...x[k]])].slice(0, 8);
    if (!proved) {
      text += ` ${plain(html)}`;
      proved = accept(text, out);
    }
    return x.pages;
  });
  /** Page suivante du même site, après une courte pause. Rend ses liens, null si elle n'existe pas, rien en cas de panne. */
  const next = async (url, legal) => {
    if (Date.now() > until) return undefined;
    await sleep(gap, signal);
    seen.add(url);
    const r = await get(url).catch(() => null);
    signal?.throwIfAborted();
    if (!r) return undefined;
    return r.status === 200 ? take(r.text, r.url, legal) : null;
  };
  const refused = accept ? null : out;
  if (!allowed(address)) return refused;
  const home = await get(address);
  if (home.status === 404 || home.status === 410) {
    // La fiche pointe parfois vers une page disparue d'un site toujours en ligne.
    const root = new URL('/', address).href;
    if (root === address || !allowed(root)) return refused;
    const r = await get(root);
    if (r.status !== 200) return refused;
    Object.assign(home, r);
  }
  if (home.status !== 200) return refused;
  if (accept) {
    if (platform(home.url)) return null;
    out.site = new URL('/', home.url).href;
  }
  seen.add(home.url);
  const pages = take(home.text, home.url, false);
  if (pages.contact && !seen.has(pages.contact) && allowed(pages.contact)) {
    out.form = pages.contact;
    if (!proved || !out.emails.length || !out.phones.some((p) => phone(p, country))) {
      const more = await next(pages.contact, false);
      if (more) {
        pages.legal ||= more.legal;
        pages.more.push(...more.more);
      } else if (more === null) out.form = '';
    }
  }
  if ((!proved || !out.emails.length) && pages.legal && !seen.has(pages.legal) && allowed(pages.legal)) await next(pages.legal, true);
  if (!proved) return null;
  if (!out.emails.length) await search(out, { home, pages, seen, allowed, next, take, get: (u) => get(u, { types: DATA }), late: () => Date.now() > until, robots, gap, signal });
  return out;
}

// Pages où une adresse figure souvent, même sans lien visible.
const USUAL = ['/contact', '/mentions-legales', '/politique-de-confidentialite', '/conditions-generales-de-vente', '/a-propos'];
const DATA = /html|text\/|json|xml|javascript|vcard/i;
const PAGES = 14; // au plus, par site

/** Aucun e-mail sur les pages habituelles : cherche partout où la technologie du site peut l'avoir rangé. */
async function search(out, { home, pages, seen, allowed, next, take, get, late, robots, gap, signal }) {
  const done = () => out.emails.length || late() || seen.size >= PAGES;
  const url = (p) => new URL(p, home.url).href;
  const raw = async (u) => {
    if (done() || seen.has(u) || !allowed(u)) return '';
    seen.add(u);
    await sleep(gap, signal);
    const r = await get(u).catch(() => null);
    signal?.throwIfAborted();
    return r?.status === 200 ? r.text : '';
  };
  const visitAll = async (list) => {
    for (const u of new Set(list)) {
      if (done()) return;
      if (!seen.has(u) && allowed(u)) await next(u, !/contact|kontakt/i.test(u));
    }
  };
  const api = limited(() => wordpress(home.text));
  if (api) take(wordpressPages(await raw(url(`${api.replace(/\/$/, '')}/wp/v2/pages?search=mailto&per_page=10&_fields=content`))), home.url, true);
  await visitAll([...pages.more.slice(0, 4), ...limited(() => places(home.text)).map(url).slice(0, 4)]);
  // Plan du site : il cite aussi les pages sans lien.
  if (!done()) {
    const map = limited(() => robots.match(/^[ \t]*sitemap[ \t]*:[ \t]*(\S+)/im)?.[1]);
    const here = (u) => {
      try {
        return new URL(u).hostname.replace(/^www\./, '') === new URL(home.url).hostname.replace(/^www\./, '');
      } catch {
        return false;
      }
    };
    const locs = (xml) => limited(() => [...xml.matchAll(/<loc>\s*(?:<!\[CDATA\[)?\s*([^<\]\s]+)/gi)].map((m) => decode(m[1])).filter(here));
    let list = locs(await raw(map && here(map) ? map : url('/sitemap.xml')));
    const sub = list.find((u) => /\.xml/i.test(u) && /page/i.test(u));
    if (sub) list = locs(await raw(sub));
    await visitAll(list.filter((u) => /contact|kontakt|mentions|legal|imprint|impressum|propos|about/i.test(new URL(u).pathname)).slice(0, 3));
  }
  // Site construit en JavaScript : la page est vide, le texte est dans son programme.
  if (!done() && limited(() => plain(home.text).replace(/\s+/g, ' ').length) < 1500) {
    const files = limited(() => [...home.text.matchAll(/<script[^>]+src\s*=\s*["']([^"']+\.m?js[^"']*)/gi)].map((m) => url(decode(m[1]))).filter((u) => new URL(u).hostname === new URL(home.url).hostname));
    for (const u of files.slice(-3)) {
      const code = await raw(u);
      for (const e of limited(() => scripts(code, decode))) take(`<p>${e.replace(/[<>]/g, '')}</p>`, home.url, true);
    }
  }
  await visitAll(USUAL.map(url));
}
const flat = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/&/g, ' et ').replace(/[^a-z0-9]+/g, ' ').trim();
const plain = (html) => decode(html.replace(/<(script|style|svg)\b[\s\S]*?<\/\1\s*>/gi, ' ').replace(/<[^>]*>/g, ' '));

const FORMS = new Set(['sarl', 'sas', 'sasu', 'eurl', 'sa', 'sci', 'snc', 'selarl', 'inc', 'ltd', 'llc', 'ltee', 'gmbh', 'ag', 'srl', 'bv']);
const ZONES = { GB: ['co.uk', 'com'], US: ['com'], CA: ['ca', 'com'], AU: ['com.au', 'com'], NZ: ['co.nz', 'com'], MA: ['ma', 'com'] };

/** Noms de domaine évidents d'une entreprise. */
export function guesses(c, country) {
  const words = flat((!c.unsure && c.aka) || c.name).split(' ').filter((w) => w && !FORMS.has(w));
  const town = flat(c.city).replace(/ cedex.*| \d+$/, '').split(' ').filter(Boolean);
  if (!words.length) return [];
  const names = [words.join(''), words.join('-')];
  if (town.length && !words.join(' ').endsWith(town.join(' '))) names.push([...words, ...town].join('-'), [...words, ...town].join(''));
  const zones = ZONES[country] ?? (/^[A-Z]{2}$/.test(country) ? [country.toLowerCase(), 'com'] : ['com']);
  return [...new Set(names)].filter((n) => n.length > 4 && n.length < 50).flatMap((n) => zones.map((z) => `${n}.${z}`));
}

/** Le site est-il bien celui de l'entreprise ? Même téléphone, même SIREN, ou même rue et même code postal. */
export function proves(c, text, phones, country) {
  if (c.phones.some((p) => phones.some((q) => phone(q, country) === p))) return true;
  const siren = /^\d{14}$/.test(c.siret ?? '') && c.siret.slice(0, 9);
  if (siren && new RegExp(`(?<!\\d)${siren.match(/\d{3}/g).join('[\\s.\u00a0]?')}(?!\\d{1,4}(?!\\d))`).test(text)) return true;
  const street = flat(c.address).replace(/^(\d+\s*(bis|ter|quater|[a-d])?\s+)+/, '').replace(/^(rue|r|avenue|av|boulevard|bd|blvd|place|pl|quai|chemin|ch|route|rte|allee|impasse|imp|cours|passage|square|street|road)\s+/, '').replace(/^((de|du|des|la|le|les|l|d)\s+)+/, '');
  const page = ` ${flat(text)} `;
  return !!c.postcode && street.length > 3 && !` ${flat(c.city)} `.includes(` ${street} `) && page.includes(` ${flat(c.postcode)} `) && page.includes(` ${street} `);
}

const exists = (host) => Promise.race([dns.promises.resolve4(host).then((ips) => ips.some(isPublic), () => false), sleep(3000).then(() => false)]);

/** Cherche le site d'une entreprise qui n'en a pas de connu. Rend les contacts et « site », ou null. */
export async function discover(c, { country = '', known = exists, origin = (h) => [`https://${h}/`, `http://${h}/`], ...options }) {
  const until = Date.now() + SEARCH;
  for (const host of guesses(c, country)) {
    options.signal?.throwIfAborted();
    if (Date.now() > until) return null;
    if (!(await known(host))) continue;
    for (const url of origin(host)) {
      try {
        const found = await visit(url, { limit: 6000, ...options, country, accept: (text, out) => proves(c, text, out.phones, country) });
        if (found) return found;
        break; // le site répond, mais ce n'est pas le bon
      } catch {
        options.signal?.throwIfAborted();
      }
    }
  }
  return null;
}

/** Le nom de domaine n'existe-t-il plus ? Vérifie d'abord que la résolution marche ici. */
export async function gone(host) {
  const missing = (h) => dns.promises.lookup(h).then(() => false, (e) => e.code === 'ENOTFOUND');
  return (await missing(host)) && (await missing(host.startsWith('www.') ? host.slice(4) : `www.${host}`)) && !(await missing('www.openstreetmap.org'));
}
