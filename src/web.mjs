// Visite les sites des entreprises pour y lire les coordonnées affichées.
// Les adresses viennent de bases ouvertes à tous : jamais de connexion vers une adresse privée.
import dns from 'node:dns';
import { constants as tls } from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';
import vm from 'node:vm';
import { brotliDecompressSync, constants, gunzipSync, inflateSync } from 'node:zlib';
import { email, link, phone, platform } from './contact.mjs';
import { FORMS, PLAIN, bears, clues, company, cores, explained, flat, kin, proper, townOf, trade } from './names.mjs';
import { sleep } from './net.mjs';
import { places, quoted, reveal, scripts, strip, tame, wordpress, wordpressPages } from './reveal.mjs';

const MAX = 1_500_000;
export const DEEP = 7; // à augmenter quand la lecture progresse : les sites restés sans e-mail sont alors relus
const BUDGET = 30_000; // ms par site
const SEARCH = 20_000; // ms pour trouver le site d'une entreprise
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

const resolver = new dns.promises.Resolver({ timeout: 3000, tries: 2 });

/**
 * Adresses d'un site. Le résolveur du système ne traite que quatre demandes à la fois : quelques sites morts
 * suffiraient à bloquer tous les autres. Il ne sert donc que de secours.
 */
async function addresses(host) {
  let error;
  for (const [ask, family] of [['resolve4', 4], ['resolve6', 6]]) {
    try {
      return (await resolver[ask](host)).map((address) => ({ address, family }));
    } catch (e) {
      error ??= e;
      if (e.code === 'ENOTFOUND') throw e;
      if (e.code !== 'ENODATA') return dns.promises.lookup(host, { all: true });
    }
  }
  throw Object.assign(error, { code: 'ENOTFOUND' });
}

// Des milliers de boutiques partagent les mêmes serveurs, qui refusent les demandes trop rapprochées : chacun son tour.
const TURN = 200;
const turns = new Map();
function turn(ip) {
  const now = Date.now();
  if (turns.size > 5000) for (const [k, at] of turns) if (at < now) turns.delete(k);
  const at = Math.max(now, turns.get(ip) ?? 0);
  turns.set(ip, at + TURN);
  return at - now;
}

function lookup(host, options, done) {
  addresses(host).then((list) => [null, list], (e) => [e]).then(([err, list]) => {
    if (err) return done(err);
    const ok = list.filter((a) => isPublic(a.address));
    if (!ok.length) return done(Object.assign(new Error('adresse privée'), { code: 'EPRIVATE' }));
    const go = () => (options.all ? done(null, ok) : done(null, ok[0].address, ok[0].family));
    const wait = turn(ok[0].address);
    return wait ? void setTimeout(go, wait) : go();
  });
}

/** Lit une page. Rend { url, status, type, text }. */
export async function read(address, { agent, signal, resolve = lookup, limit = 9000, any = false, types = /html|text\/plain/i, lax = false }) {
  const stop = AbortSignal.any([signal, AbortSignal.timeout(limit)].filter(Boolean));
  let url = address;
  for (let hop = 0; hop < 5; hop++) {
    const u = new URL(url);
    if (!any && u.port && !['80', '443'].includes(u.port)) throw new Error('port refusé');
    if (isIP(u.hostname.replace(/^\[|\]$/g, '')) && !any) throw new Error('adresse refusée');
    const r = await one(u, agent, stop, resolve, types, lax);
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

function one(u, agent, signal, resolve, types, lax) {
  return new Promise((ok, no) => {
    const req = (u.protocol === 'https:' ? https : http).get(u, {
      lookup: resolve, signal, agent: false, rejectUnauthorized: !lax,
      ...(lax === 'old' && { minVersion: 'TLSv1', ciphers: 'DEFAULT@SECLEVEL=0', secureOptions: tls.SSL_OP_LEGACY_SERVER_CONNECT }),
      headers: { 'User-Agent': agent, Accept: 'text/html,application/xhtml+xml,text/plain;q=0.8', 'Accept-Language': 'fr,en;q=0.7', 'Accept-Encoding': 'gzip, br, deflate' },
    }, (res) => {
      const type = String(res.headers['content-type'] ?? '');
      const out = { status: res.statusCode, location: res.headers.location, after: Number(res.headers['retry-after']) || 0, type, text: '' };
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
          end();
        }
      });
      const end = () => {
        try {
          let b = Buffer.concat(parts);
          const o = { maxOutputLength: 6 * MAX, ...(n > MAX && { finishFlush: constants.Z_SYNC_FLUSH }) };
          const e = res.headers['content-encoding'];
          if (e === 'gzip') b = gunzipSync(b, o);
          else if (e === 'br') b = brotliDecompressSync(b, { ...o, ...(n > MAX && { finishFlush: constants.BROTLI_OPERATION_FLUSH }) });
          else if (e === 'deflate') b = inflateSync(b, o);
          const latin = /charset=["']?(iso-8859|windows-125)/i.test(type + b.toString('latin1', 0, 2000));
          const text = tame(b.toString(latin ? 'latin1' : 'utf8'));
          ok({ ...out, text: text.slice(0, 4 * MAX) });
        } catch (err) {
          no(err);
        }
      };
      res.on('error', (e) => (n > MAX ? undefined : no(e)));
      res.on('end', end);
      return undefined;
    });
    req.on('error', no);
    req.on('close', () => no(new Error('connexion coupée'))); // sans effet si la page a été lue ; sinon rien ne doit attendre pour toujours
  });
}

const CERT = /CERT|SELF_SIGNED|UNABLE_TO|ALTNAME/;

/** Première écriture de l'adresse qui répond : beaucoup de vieux sites n'ont que http, que www, ou un certificat périmé. */
async function reach(address, ask, signal) {
  const u = new URL(address);
  const change = (key, value) => Object.assign(new URL(address), { [key]: value }).href;
  const www = change('hostname', u.hostname.startsWith('www.') ? u.hostname.slice(4) : `www.${u.hostname}`);
  const list = [[address, false]];
  let first;
  for (let i = 0; i < list.length && i < 4; i++) {
    try {
      return { url: list[i][0], page: await ask(...list[i]) };
    } catch (e) {
      signal?.throwIfAborted();
      first ??= e;
      if (i || e.code === 'EPRIVATE' || u.port) continue;
      // Rien n'est envoyé à ces sites, on y lit une page publique : un certificat périmé ne met personne en danger.
      if (CERT.test(e.code)) list.push([address, true]);
      else if (/EPROTO|ERR_SSL/.test(e.code) && u.protocol === 'https:') list.push([address, 'old'], [change('protocol', 'http:'), false], [www, false]); // chiffrement d'un vieux serveur
      else if (e.code === 'ENOTFOUND') list.push([www, false]);
      else list.push([change('protocol', u.protocol === 'https:' ? 'http:' : 'https:'), false], [www, false]);
    }
  }
  throw first;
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

const ENTITY = { shy: '\u00ad', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', commat: '@', period: '.' };
// Lettres invisibles : elles coupent une adresse en deux, ou la séparent du mot voisin.
const HIDDEN = /[\u00ad\u200b-\u200d\u2060\ufeff]+/;
const TITLE = /^[A-ZÉÈ]|^(e-?mails?|courriels?|adresse|contact|mel|m[ée]l|t[ée]l|tel)$/;
/** Recolle les adresses coupées par ces lettres, sans y coller les mots voisins. */
const joined = (text) => text.replace(/[^\s<>]{0,120}[\u00ad\u200b-\u200d\u2060\ufeff][^\s<>]{0,120}/g, (token) => {
  const parts = token.split(HIDDEN);
  const at = parts.findIndex((p) => p.includes('@'));
  if (at < 0) return token;
  let mail = parts[at];
  let end = at + 1;
  for (let i = end; i < parts.length && /^[a-z0-9.-]+$/i.test(parts[i]); i++) {
    const longer = parts.slice(at, i + 1).join('').toLowerCase();
    if (/@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(longer) && TLD.test(longer) && real(longer)) [mail, end] = [parts.slice(at, i + 1).join(''), i + 1];
  }
  let from = at;
  while (from && /^[a-z0-9._+-]+$/i.test(parts[from - 1]) && (mail.startsWith('@') || !TITLE.test(parts[from - 1]))) mail = parts[--from] + mail;
  return [...parts.slice(0, from), mail, ...parts.slice(end)].join(' ');
});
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

export const FREE = /@(gmail|googlemail|orange|wanadoo|free|sfr|laposte|hotmail|outlook|live|msn|yahoo|ymail|icloud|me|mac|bbox|neuf|numericable|aol|gmx|bluewin|sunrise|videotron|bell|sympatico|protonmail|proton|skynet|telenet|web|t-online|libero|btinternet)\./;
// Adresses réservées aux demandes juridiques ou techniques : inutiles pour joindre l'entreprise.
export const ROLE = /^[^@]*[._-]rp@|^(data|legal|infolegale|abuse|rss?i|security|dpd|tech|technique|webmaster|hostmaster|postmaster|lopd|dsar|cpo)@|^[^@]*(^dpo|\bdpo\b|_dpo|accessibilite|rgpd|gdpr|privacy|donnees[-_.]?perso|data[-_.]?protection|protection[-_.]?(des[-_.]?)?donnees|whistle|compliance|ethic|ethique|no-?reply|ne-?pas-?repondre|exercice|migration|marketplace|retractation|informatique-et-libertes|domain-?(expired|abuse))[^@]*@|@(.*\.)?(cm2c|apst|cnil|bloctel|[a-z-]*mediat[a-z-]*|ovh|ovhcloud|ionos|1and1|gandi|o2switch|hostinger|infomaniak|planethoster|lws|amen|wix|squarespace|webflow|shopify|wordpress|jimdo|webnode|e-monsite|simplebo|linkeo|solocal|almapay|nicsell|sedo|hotelmania|booksy|planity|treatwell|kiute|doctolib|thefork|lafourchette|zenchef)\./;
// Une fin inconnue trahit une adresse collée au mot suivant dans le texte.
// Hébergeur, agence web, médiateur… : leur adresse figure souvent sur les sites de leurs clients.
const OTHERS = /h[ée]berg|r[ée]alis|conception|cr[ée]ation|cr[ée]é|webmaster|agence web|d[ée]velopp|(?<!\b(?:de|en|vos|des)\s)cr[ée]dits\b|cr[ée]dit\s*(?:photo|:|du site)|propuls|m[ée]diat|cnil|d[ée]l[ée]gu|donn[ée]es perso|r[ée]tract|template|th[eè]me/i;
const OWNER = /[ée]diteur|[ée]dit[ée]|propri[ée]taire|publication|responsable|si[eè]ge|raison sociale|siret|rcs/i;
const TLD = /\.([a-z]{2}|com|net|org|info|biz|pro|bzh|paris|alsace|corsica|immo|shop|store|online|site|studio|agency|cafe|bio|app|dev|cloud|digital|design|events|fitness|restaurant|coop|travel|xyz|club|group|global|solutions|services|consulting|media|photo|photography|boutique|fashion|beauty|clinic|dental|legal|tech|architecte|notaires|avocat|wine|vin|hotel|london|swiss|quebec|test)$/;
const REGION = new Intl.DisplayNames(['en'], { type: 'region' });
/** Fin d'adresse qui existe : sinon c'est du texte mal déchiffré. */
const real = (e) => {
  const end = e.slice(e.lastIndexOf('.') + 1).toUpperCase();
  return end.length !== 2 || ['UK', 'EU'].includes(end) || REGION.of(end) !== end;
};
const MORE = /contact|joindre|confidential|privacy|donn[eé]es|cgv|conditions|propos|about|qui[-_ ]sommes|[eé]quipe|infos?[-_ ]?prat|\binfos?\b|plan[-_ ]?d?.?[-_ ]?acc[eè]s|\bacc[eè]s\b|nous[-_ ]trouver|devis|reserv|r[eé]serv/i;
const FR_PHONE = /(?<![\d.,/-])(?:(?:\+|00)33[\s.\u00a0]?(?:\(0\)[\s.\u00a0]?)?|0)[1-9](?:[\s.\u00a0-]?\d{2}){4}(?![\d])/g;
const NOT_PROFILE = /\/(sharer|share|intent|plugins|dialog|tr|policies|legal|privacy|help|hashtag|embed|watch|login|home)\b|sharer\.php|[?&](text|u|url)=http|^https?:\/\/[^/]+\/?$/i;
const SOCIAL = new Set(['Facebook', 'Instagram', 'LinkedIn', 'WhatsApp', 'Messenger', 'X', 'TikTok', 'YouTube', 'Linktree', 'Doctolib', 'Planity', 'Treatwell', 'TheFork']);

/** Adresses citées par un plan de site. */
export const links = (xml) => [...xml.matchAll(/<loc>\s*(?:<!\[CDATA\[)?\s*([^<\]\s]+)/gi)].map((m) => decode(m[1])).filter((u) => link(u) === u || link(u));

/** Tout ce qu'une page d'annuaire montre : e-mails, téléphones et liens, sans juger à qui ils sont. */
export function shown(html) {
  const visible = tame(decode(strip(html, 'script|style|noscript|template|svg|nav|footer')));
  const text = visible.replace(/<[^>]*>/g, ' ');
  const mails = [...visible.matchAll(/mailto:([^"'\s<>?]{5,120})/gi)].map((m) => unescape(m[1])).concat([...text.matchAll(/[a-z0-9][a-z0-9._%+-]*@(?:[a-z0-9-]+\.)+[a-z]{2,24}/gi)].map((m) => m[0]), reveal(html, decode).map((e) => unescape(e).replace(/^mailto:/i, '')));
  const hrefs = [...visible.matchAll(/<a\b[^>]*?\bhref\s*=\s*["']([^"']+)/gi)].map((m) => m[1].trim());
  return {
    emails: [...new Set(mails.map(email).filter((e) => e && TLD.test(e) && real(e) && !ROLE.test(e)))],
    phones: [...new Set([...hrefs.filter((h) => /^tel:/i.test(h)).map((h) => unescape(h.slice(4)).split(/[;?]/)[0]), ...[...text.matchAll(FR_PHONE)].map((m) => m[0])])],
    sites: [...new Set(hrefs.filter((h) => /^https?:/i.test(h)).map(link).filter((u) => u && !platform(u)))],
  };
}

const ADDRESS = /[a-z0-9][a-z0-9._%+-]{0,63}@(?:[a-z0-9-]+\.)+[a-z]{2,24}/gi;
const DATE = /\d{4}-\d\d-\d\d/;

/** Coordonnées d'un texte copié par l'utilisateur sur une page qu'il regarde. Le texte n'est pas gardé.
 * Une page de résultats cite aussi les voisins : « sure » dit quelles adresses portent le nom du commerce « c », et les met en tête. */
export function pasted(text, country = '', c = null) {
  const s = String(text ?? '').slice(0, 200_000).replace(/[<>]/g, ' ').replace(/&/g, '&amp;');
  return limited(() => {
    const lines = s.split(/[\r\n\t]+/).map((l) => l.trim()).filter((l) => l && l.length < 200);
    const x = shown(s);
    // Un numéro étranger se reconnaît à son indicatif, ou au fait d'être seul sur sa ligne.
    const calls = [...x.phones, ...[...s.matchAll(/(?<![\d+])\+\d[\d\s().-]{7,20}\d/g)].map((m) => m[0]), ...lines.filter((l) => l.length < 30 && /^[\d\s().+-]{8,}$/.test(l) && !DATE.test(l))];
    const urls = lines.filter((l) => /^(https?:\/\/)?([a-z0-9-]+\.)+[a-z]{2,24}(\/\S*)?$/i.test(l)).map((l) => link(l.replace(/&amp;/g, '&'))).filter((u) => u && (platform(u) ? SOCIAL.has(platform(u)) && !NOT_PROFILE.test(u) : TLD.test(new URL(u).hostname) && real(new URL(u).hostname)));
    const sure = c ? x.emails.filter((e) => bears(c, e)) : [];
    const emails = [...new Set([...sure, ...x.emails])].slice(0, 12);
    return { emails, ...(c && { sure: sure.slice(0, 12) }), phones: [...new Set(calls.map((p) => phone(p, country)).filter(Boolean))].slice(0, 12), urls: [...new Set(urls)].slice(0, 6) };
  });
}

/** Coordonnées visibles dans une page. */
export function extract(html, address, { legal = false, names = [], town = '', close = false } = {}) {
  const base = new URL(address);
  const labels = base.hostname.split('.');
  const own = labels.at(-2).length <= 3 && labels.length > 2 && labels.at(-3) !== 'www' ? labels.at(-3) : labels.at(-2); // cafe.co.uk -> cafe
  const visible = tame(decode(strip(html)));
  const hrefs = [];
  for (const m of visible.matchAll(/<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>(?=([\s\S]{0,2000}))/gi)) hrefs.push([(m[1] ?? m[2] ?? m[3]).trim(), m[4].split(/<\/a|<a\b/i)[0].replace(/<[^>]*>?/g, ' ').replace(/\s+/g, ' ').slice(0, 300)]);
  const data = [...html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]).join('\n');
  const text = joined(visible.replace(/<[^>]*>/g, ' '));

  const emails = new Set();
  const maybe = new Set(); // adresses d'un autre domaine, gardées seulement si rien d'autre n'est trouvé
  const short = own.replace(/-/g, '');
  const refs = [base.hostname.replace(/^www\./, '').replace(/\.[a-z]+$/, ''), ...names];
  // Les mentions légales citent aussi l'hébergeur et l'agence web : on n'y garde que les adresses de l'entreprise.
  const same = (e) => e.split('@')[1].includes(own) || (short.length > 2 && e.split('@')[1].replace(/-/g, '').includes(short));
  const mail = (raw, trusted, before = '') => {
    const e = email(raw);
    if (!e || ROLE.test(e) || !real(e) || !(trusted || TLD.test(e) || e.endsWith(`.${labels.at(-1)}`))) return;
    if (FREE.test(e) || same(e) || kin(refs, e, town) || (trusted && !legal)) emails.add(e);
    else if (!OTHERS.test(before.slice(-220)) && (legal ? OWNER.test(before) : close)) maybe.add(e);
  };
  for (const [h] of hrefs) if (/^mailto:/i.test(h)) for (const m of unescape(h.slice(0, 2000)).split('?')[0].matchAll(ADDRESS)) mail(m[0], true);
  // Lien mal écrit par le créateur du site : « http://nom@gmail.com », « nom@gmail.com ».
  for (const [h] of hrefs) mail(unescape(h).match(/^(?:https?:\/\/|\/+)?([a-z0-9][\w.+-]*@[a-z0-9.-]+\.[a-z]{2,24})\/?$/i)?.[1] ?? '', false);
  for (const m of data.matchAll(/"email"\s*:\s*"([^"]+)"/gi)) mail(m[1], true);
  for (const m of text.matchAll(/[a-z0-9][a-z0-9._%+-]*\s?@\s?(?:[a-z0-9-]+\.)+[a-z]{2,24}/gi)) mail(m[0].replace(/\s/g, ''), false, text.slice(Math.max(0, m.index - 700), m.index));
  // Lien écrit dans un commentaire mal fermé : le visiteur ne le voit pas toujours, mais il est du site.
  for (const [, hidden] of html.matchAll(/<!--([\s\S]*?)(?:-->|$)/g)) {
    for (const m of hidden.includes('mailto:') ? hidden.matchAll(/mailto:([^"'\s<>?]{5,120})/gi) : []) {
      const e = email(unescape(m[1]));
      if (e && !ROLE.test(e) && (FREE.test(e) || kin(refs, e, town))) maybe.add(e);
    }
  }

  // « contact at exemple.fr », sans crochets : seulement au nom du site lui-même et pour une boîte courante, car « at » est aussi un mot anglais.
  const here = base.hostname.replace(/^www\./, '');
  for (const m of text.matchAll(/(?<![\w.@-]|\b(?:our|the|for|more|your|an?)\s)(contact|infos?|hello|bonjour|accueil|kontakt|mail|office)(?:\s+at\s+|\s?\\@\\?\s?)((?:[a-z0-9-]+\.)+[a-z]{2,24})(?!\s+port\s+\d)/gi)) {
    if (m[2].toLowerCase() === here) mail(`${m[1]}@${m[2]}`, false);
  }

  for (const e of reveal(html, decode)) mail(unescape(e).replace(/^mailto:/i, ''), false);

  if (!emails.size) {
    for (const m of visible.matchAll(/<meta\b[^>]{0,200}?\b(?:name|property)\s*=\s*["'](?:og:|twitter:)?description["'][^>]{0,200}?\bcontent\s*=\s*(?:"([^"]{0,1000})"|'([^']{0,1000})')/gi)) {
      for (const [a] of (m[1] ?? m[2]).replace(/([a-zé])(?=[A-Z])/g, '$1 ').matchAll(ADDRESS)) mail(a.replace(/^(e-?mail|courriel)(?=[a-z0-9])/i, ''), false);
    }
  }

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
  const away = new Map(); // autres sites cités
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
    if (!name && away.size < 40 && u.hostname.includes('.') && hostname(u) !== hostname(base) && !EVERY.test(u.hostname)) away.set(hostname(u), u.href);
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
  // L'adresse au nom du site d'abord.
  const mine = (e) => (same(e) || kin(refs, e, town) ? 0 : 1);
  return { emails: [...emails].sort((a, b) => mine(a) - mine(b)).slice(0, 5), maybe: [...maybe], phones: [...phones].slice(0, 5), urls: [...new Set(urls)].slice(0, 10), pages, away: [...away.values()] };
}

/** Refus ou panne qui ne dit rien du contenu du site. */
const passing = (status) => status === 202 || status === 429 || status >= 500;

/**
 * Lit un site : accueil, contact, mentions légales, puis d'autres pages tant qu'aucun e-mail n'est trouvé.
 * « accept(texte, résultat) » sert aux sites devinés : sans preuve que c'est la bonne entreprise, rend null.
 */
export async function visit(address, { agent, signal, country = '', gap = 400, accept = null, names = [], town = '', nested = false, ...options }) {
  const out = { emails: [], phones: [], urls: [], form: '', dead: false, deep: DEEP };
  const maybe = new Set();
  // Un site très lent ne retient pas les autres : passé ce délai, on garde ce qui a été lu.
  const until = Date.now() + BUDGET;
  let hurt = false; // une page n'a pas pu être lue
  let lax = false;
  const get = async (u, more) => {
    const ask = () => read(u, { agent, signal, lax, ...options, ...more, limit: Math.max(1, Math.min(options.limit ?? 9000, until - Date.now())) });
    const r = await ask();
    // Site momentanément chargé : il dit parfois lui-même quand revenir.
    const rest = Math.max(2, r.after || 0) * 1000;
    if (![429, 503].includes(r.status) || options.any || rest > 15_000 || Date.now() + rest + 3000 > until) return r;
    await sleep(rest, signal);
    return ask();
  };
  const door = await reach(address, (u, soft) => {
    lax = soft;
    return get(new URL('/robots.txt', u).href);
  }, signal);
  address = door.url;
  const robots = door.page.status === 200 && /plain/i.test(door.page.type) ? door.page.text.slice(0, 100_000) : '';
  const allowed = (u) => {
    const { pathname, search } = new URL(u);
    return !limited(() => forbidden(robots, pathname + search));
  };
  let text = '';
  const away = new Map(); // sites cités
  let pages = null;
  let start = '';
  let proved = !accept;
  const seen = new Set();
  const take = (html, url, legal) => limited(() => {
    const x = extract(html, url, { legal, names, town, close: url === pages?.contact || (url === start && new URL(url).pathname.length > 12) });
    for (const e of x.maybe) maybe.add(e);
    for (const u of x.away) if (!away.has(hostname(u))) away.set(hostname(u), u);
    for (const k of ['emails', 'phones', 'urls']) out[k] = [...new Set([...out[k], ...x[k]])].slice(0, 8);
    if (!proved) {
      text += ` ${plain(html)}`;
      proved = accept(text, out);
    }
    return x.pages;
  });
  /** Page suivante du même site, après une courte pause. Rend ses liens, null si elle n'existe pas, rien en cas de panne. */
  const next = async (url, legal) => {
    if (Date.now() > until) {
      hurt = true;
      return undefined;
    }
    await sleep(gap, signal);
    seen.add(url);
    const r = await get(url).catch(() => null);
    signal?.throwIfAborted();
    if (!r || passing(r.status)) {
      hurt = true;
      return undefined;
    }
    return r.status === 200 ? take(r.text, r.url, legal) : null;
  };
  const inside = (url) => visit(url, { agent, signal, country, gap, accept, names, town, ...options, nested: true });
  const refused = accept ? null : out;
  const closed = () => (accept ? null : { ...out, closed: true }); // le site ne veut pas de robots : on ne le cherche pas ailleurs
  if (!allowed(address)) return closed();
  const home = await get(address);
  if (home.status === 404 || home.status === 410) {
    // La fiche pointe parfois vers une page disparue d'un site toujours en ligne.
    const root = new URL('/', address).href;
    if (!allowed(root)) return closed();
    // Effacé ? Pas si l'autre écriture du nom, avec ou sans « www », montre toujours le site.
    const elsewhere = async () => {
      if (accept) return null;
      const lost = { ...out, dead: true, lost: true };
      const u = new URL(root);
      const bare = u.hostname.replace(/^www\./, '');
      if (nested || !/^[^.]+\.([a-z]{2,3}\.)?[a-z]+$/.test(bare) || platform(`http://${bare}/`)) return lost; // un sous-domaine est un compte chez un hébergeur
      u.hostname = u.hostname === bare ? `www.${bare}` : bare;
      try {
        const twin = await inside(u.href);
        return twin.dead ? lost : twin;
      } catch (e) {
        signal?.throwIfAborted();
        return e.code === 'ENOTFOUND' ? lost : { ...out, deep: 0 };
      }
    };
    if (root === address) return elsewhere();
    const r = await get(root);
    if (r.status === 404 || r.status === 410) return elsewhere();
    if (r.status !== 200) return refused;
    Object.assign(home, r);
  }
  if (passing(home.status)) throw Object.assign(new Error('site momentanément indisponible'), { code: 'EBUSY' });
  if ([401, 403, 451].includes(home.status)) return closed();
  if (home.status !== 200) return refused;
  if (accept) {
    if (platform(home.url)) return null;
    out.site = new URL('/', home.url).href;
  }
  seen.add(home.url);
  start = home.url;
  pages = take(home.text, home.url, false);
  // Vieux site en cadres : la page n'est qu'une fenêtre sur d'autres. Le contenu suit d'ordinaire le menu.
  const frames = limited(() => [...home.text.matchAll(/<frame\s[^>]{0,300}?src\s*=\s*["']?([^"'\s>]+)/gi)].slice(0, 20).map((m) => decode(m[1]))).filter((u) => URL.canParse(u, home.url)).map((u) => link(new URL(u, home.url).href)).filter(Boolean);
  const mine = frames.filter((u) => new URL(u).hostname === new URL(home.url).hostname).at(-1);
  if (mine && !seen.has(mine) && allowed(mine)) {
    const more = await next(mine, false);
    if (more) {
      for (const k of ['contact', 'legal']) pages[k] ||= more[k];
      pages.more.push(...more.more);
    }
  } else if (!mine && frames.length === 1 && !nested && !platform(frames[0])) {
    // Nom de domaine posé sur un site hébergé ailleurs. Avec plusieurs cadres, l'un d'eux peut être une publicité.
    const r = await inside(frames[0]).catch(() => (signal?.throwIfAborted(), null));
    // Ce peut être la page d'un portail : seulement une adresse au nom de l'entreprise ou de son domaine, ou une messagerie gratuite.
    const host = new URL(home.url).hostname.replace(/^www\./, '');
    const ours = r && !r.dead && !r.closed ? r.emails.filter((e) => FREE.test(e) || e.endsWith(`@${host}`) || kin([host.replace(/\.[a-z]+$/, ''), ...names], e, town)) : [];
    out.emails = [...new Set([...out.emails, ...ours])];
    if (r && accept) proved = true;
  }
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
  // Lecture incomplète sans e-mail : à reprendre, plutôt que de conclure qu'il n'y en a pas.
  if (!out.emails.length && hurt) return { ...out, deep: 0 };
  if (!out.emails.length && maybe.size < 3) out.emails = [...maybe];
  if (!accept && !out.emails.length && away.size) {
    // Parmi les sites cités : le nouveau site, un cabinet, un groupe. Ceux au nom de l'entreprise d'abord.
    const ours = (u) => (kin([hostname(home.url).replace(/\.[a-z]+$/, ''), ...names], `x@${hostname(u)}`, town) ? 0 : 1);
    out.away = [...away.values()].sort((a, b) => ours(a) - ours(b)).slice(0, AWAY);
  }
  return out;
}

const AWAY = 4; // sites cités, essayés au plus
const hostname = (u) => new URL(u).hostname.replace(/^www\./, '');
/** Nom d'un site sans sa fin ni ses tirets : « le-cafe.fr » et « lecafe.com » ont le même. */
export const label = (host) => host.split('.').at(-2)?.replace(/-/g, '') ?? '';
// Sites que tout le monde cite.
const EVERY = /(^|\.)(google[a-z]*|gstatic|goo|bing|apple|microsoft|mozilla|adobe|w3|cnil|legifrance|gouv|europa|service-public|ovh|ovhcloud|ionos|1and1|gandi|o2switch|lws|infomaniak|amen|hostinger|cloudflare|axeptio|tarteaucitron|cookiebot|paypal|stripe|laposte|sncf|ratp|waze|openstreetmap|vimeo|dailymotion|calendly|zenchef|sumup|trustpilot|wikipedia)\.[a-z.]+$|^(www\.)?(opera|wordpress|wix|jimdo[a-z]*|prestashop|shopify|squarespace|webflow|joomla|elementor)\.[a-z]+$/i;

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
  if (api) take(wordpressPages(await raw(url(`${api.replace(/\/$/, '')}/wp/v2/pages?search=%40&per_page=20&_fields=content`))), home.url, true);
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
  const size = done() ? Infinity : limited(() => plain(home.text).replace(/\s+/g, ' ').length);
  if (size < 1500) {
    const bare = size < 400; // une page sans texte affiché range ses mots dans son code
    const files = limited(() => [...home.text.matchAll(/<script[^>]+src\s*=\s*["']([^"']+\.m?js[^"']*)/gi)].map((m) => url(decode(m[1]))).filter((u) => new URL(u).hostname === new URL(home.url).hostname));
    for (const u of files.slice(-3)) {
      const code = await raw(u);
      for (const e of limited(() => [...scripts(code, decode), ...(bare ? quoted(code) : [])])) take(`<p>${e.replace(/[<>]/g, '')}</p>`, home.url, true);
    }
  }
  await visitAll(USUAL.map(url));
}
export const plain = (html) => decode(strip(html, 'script|style|svg').replace(/<[^>]*>/g, ' '));

const ZONES = { GB: ['co.uk', 'com'], US: ['com'], CA: ['ca', 'com'], AU: ['com.au', 'com'], NZ: ['co.nz', 'com'], MA: ['ma', 'com'] };

/** Noms de domaine évidents d'une entreprise. */
export function guesses(c, country, name = (!c.unsure && c.aka) || c.name, short = false) {
  const words = flat(name).split(' ').filter((w) => w && !FORMS.has(w));
  const town = flat(c.city).replace(/ cedex.*| \d+$/, '').split(' ').filter(Boolean);
  if (!words.length) return [];
  const names = [words.join(''), words.join('-')];
  if (short) town.length = 0;
  const bare = words.filter((w, i) => i || !/^(le|la|les|l)$/.test(w));
  if (bare.length < words.length && !short) names.push(bare.join(''), bare.join('-'));
  if (town.length && !words.join(' ').endsWith(town.join(' '))) names.push([...words, ...town].join('-'), [...words, ...town].join(''));
  const zones = ZONES[country] ?? (/^[A-Z]{2}$/.test(country) ? [country.toLowerCase(), 'com'] : ['com']);
  return [...new Set(names)].filter((n) => n.length > 4 && n.length < 50).flatMap((n) => zones.map((z) => `${n}.${z}`));
}

const WAYS = [['rue', 'r'], ['avenue', 'av', 'ave'], ['boulevard', 'bd', 'blvd', 'bld'], ['place', 'pl'], ['quai'], ['chemin', 'ch', 'che'], ['route', 'rte'], ['allee', 'all', 'allees'], ['impasse', 'imp'], ['cours', 'crs'], ['passage', 'pas'], ['square', 'sq']];

/**
 * Le site est-il bien celui de l'entreprise ? Même téléphone, même SIREN, ou même rue et même code postal.
 * « named » : l'adresse du site porte le nom complet ; le code postal suivi de la ville suffit alors, sauf site à plusieurs adresses ou autre SIREN.
 * « strict » : téléphone ou SIREN seulement ; « numéro » : ou bien le numéro, la rue et le code postal ensemble.
 */
export function proves(c, text, phones, country, named = '', strict = false) {
  if (c.phones.some((p) => phones.some((q) => phone(q, country) === p))) return true;
  const siren = /^\d{14}$/.test(c.siret ?? '') && c.siret.slice(0, 9);
  if (siren && new RegExp(`(?<!\\d)${siren.match(/\d{3}/g).join('[\\s.\u00a0]?')}(?!\\d{1,4}(?!\\d))`).test(text)) return true;
  if (strict === true) return false;
  const town = townOf(c);
  let line = flat(c.address).replace(/ \d{5}\b.*$/, '');
  if (town && line.endsWith(` ${town}`) && line.split(' ').length > 3) line = line.slice(0, -town.length - 1); // « 12 rue du Port Annecy »
  const street = line.replace(/^(\d+\s*(bis|ter|quater|[a-d])?\s+)+/, '').replace(/^(rue|r|avenue|av|boulevard|bd|blvd|place|pl|quai|chemin|ch|route|rte|allee|impasse|imp|cours|passage|square|street|road)\s+/, '').replace(/^((de|du|des|la|le|les|l|d)\s+)+/, '');
  const page = ` ${flat(text).replace(/\b(\d{2}) (\d{3})\b/g, '$1$2')} `;
  if (strict) {
    const number = flat(c.address).match(/^\d+/)?.[0];
    if (!number || street.length < 4 || label(named).includes(street.replace(/ /g, ''))) return false; // un nom tiré de la rue ne dit rien
    const kind = (s) => WAYS.find((l) => l.includes(s?.trim()))?.[0];
    const mine = kind(line.replace(/^\d+( (bis|ter|quater|[a-d]))? /, '').split(' ')[0]);
    if (!/^\d{5}$/.test(c.postcode)) return false;
    // « 3 place du Puits » n'est pas « 3 rue du Puits », et le code postal suit la rue.
    return [...page.matchAll(new RegExp(` ${number}(?: (?:bis|ter|quater|[a-d]))?((?: [a-z]+){0,4}) ${street}(?: [a-z0-9]+){0,8}? ${c.postcode} `, 'g'))].some((m) => {
      const words = m[1].trim().split(' ');
      const type = kind(words[0]);
      return type ? !mine || type === mine : words.every((x) => /^(|de|du|des|la|le|les|l|d)$/.test(x)); // sans type, seulement la rue
    });
  }
  if (named && /^\d{5}$/.test(c.postcode) && proper(c, named, page) && page.includes(` ${c.postcode} ${town} `)) {
    const towns = new Set([...page.matchAll(/ (\d{5}) (?=[a-z]{3})/g)].map((m) => m[1]));
    const other = siren && /(?:rcs|siren|siret)[^\d]{0,40}\d{3}[\s.\u00a0]?\d{3}[\s.\u00a0]?\d{3}/i.test(text);
    if (towns.size <= 3 && !other) return true;
  }
  return !!c.postcode && street.length > 3 && !` ${flat(c.city)} `.includes(` ${street} `) && page.includes(` ${flat(c.postcode)} `) && page.includes(` ${street} `);
}

/** Site disparu : le même nom avec une autre fin. Un nom abandonné peut être repris par un autre, d'où la preuve stricte. */
function moved(c) {
  if (!c.oldSite) return [];
  const old = new URL(c.oldSite).hostname.replace(/^www\./, '');
  const [name, zone, more] = old.split('.');
  return more || name.length < 5 ? [] : ['fr', 'com', 'net', 'org', 'eu', 'bzh'].filter((z) => z !== zone).map((z) => `${name}.${z}`);
}

/** Ses autres noms au registre. « SARL Martin » peut être n'importe quel Martin, et un réseau a des adresses partout : preuve stricte, et jamais pour un réseau. */
export function others(c, country) {
  if (!c.siret || c.network) return [];
  const first = new Set(guesses(c, country));
  return [...new Set([c.name, c.legal].filter(Boolean).flatMap((n) => guesses(c, country, n.replace(/\(.*?\)/g, ' '), true)))].filter((h) => !first.has(h));
}

const REGION_END = { 22: 'bzh', 29: 'bzh', 35: 'bzh', 44: 'bzh', 56: 'bzh', 67: 'alsace', 68: 'alsace', 20: 'corsica', 75: 'paris' };
/** Autres noms de site possibles, d'après l'enseigne, un second nom ou le nom de sa page Facebook ou Instagram. Les « .fr » viennent de la liste officielle. */
export function variants(c, country) {
  const town = townOf(c).replace(/ /g, '');
  const known = new Set([...PLAIN, ...townOf(c).split(' '), town].filter(Boolean));
  const names = [...new Set([...clues(c), ...cores(c).keys()])].filter((n) => n.length > 4 && !explained(n, known)).slice(0, 4);
  const zones = country === 'FR' ? ['com', REGION_END[c.postcode?.slice(0, 2)]].filter(Boolean) : ZONES[country] ?? (/^[A-Z]{2}$/.test(country) ? [country.toLowerCase(), 'com'] : ['com']);
  const plus = [town, trade(c)].filter(Boolean);
  const first = new Set([...guesses(c, country), ...others(c, country)]);
  return [...new Set([...names.flatMap((n) => zones.map((z) => `${n}.${z}`)), ...names.flatMap((n) => plus.flatMap((w) => (n.includes(w) ? [] : [`${n}-${w}.com`, `${n}${w}.com`])))])].filter((h) => !first.has(h) && h.length < 60).slice(0, 14);
}

/** Hébergeurs qui ont changé de nom : le même compte vit à la nouvelle adresse, l'ancienne ne répond plus. */
export function renamed(url) {
  const u = new URL(url || 'http://x.invalid/');
  const host = u.hostname.replace(/^www\./, '');
  const [, name, home] = host.match(/^([a-z0-9-]+)\.(jimdo|wix)\.com$/) ?? [];
  const [first, second] = u.pathname.split('/').filter(Boolean);
  if (home === 'jimdo') return `https://${name}.jimdofree.com/`;
  if (home === 'wix' && first) return `https://${name}.wixsite.com/${first}`;
  return host === 'wix.com' && second && /^[a-z0-9-]+$/i.test(first) ? `https://${first.toLowerCase()}.wixsite.com/${second}` : '';
}

const exists = (host) => resolver.resolve4(host).then((ips) => ips.some(isPublic), (e) => (['ENOTFOUND', 'ENODATA'].includes(e.code) ? false : undefined));

/** « except » : son site connu, qui n'a pas d'e-mail ; un autre n'est rendu que s'il en a un.
 * Cherche le site d'une entreprise qui n'en a pas de connu. Rend les contacts et « site », null s'il n'y en a pas, rien si une panne empêche de le dire. */
export async function discover(c, { country = '', hosts = [], pages = [], sure = false, only = false, except = '', known = exists, origin = (h) => [`https://${h}/`, `http://${h}/`], ...options }) {
  let none = null;
  const look = (url, accept, more) => visit(url, { limit: 6000, ...options, country, names: [c.name], town: townOf(c).replace(/ /g, ''), accept, ...more });
  // Une adresse précise, donnée par une autre base ou par un hébergeur qui a changé de nom.
  const exact = async (url, name, strict) => {
    try {
      const signal = AbortSignal.any([options.signal, AbortSignal.timeout(SEARCH)].filter(Boolean));
      return await look(url, (text, out) => proves(c, text, out.phones, country, name, strict), { signal });
    } catch (e) {
      options.signal?.throwIfAborted();
      if (e.code !== 'ENOTFOUND') none = undefined; // en panne : à revoir une autre fois
      return null;
    }
  };
  const same = renamed(c.oldSite);
  const kept = same && (await exact(same, new URL(same).hostname, false));
  if (kept) return { ...kept, site: same };
  if (only) return none;
  const until = Date.now() + SEARCH;
  // Un site trouvé par un second nom ou un pseudo doit montrer le téléphone ou l'adresse complète.
  const names = [...cores(c).keys()];
  const extra = company(c);
  const bears = (l) => names.some((n) => l === n || (l.startsWith(n) && explained(l.slice(n.length), extra)) || (l.endsWith(n) && explained(l.slice(0, -n.length), extra)));
  const named = new Set([...hosts.filter((h) => bears(label(h))), ...guesses(c, country)]);
  const firm = new Set([...moved(c), ...others(c, country)]);
  const proof = (host) => (sure || (firm.has(host) && !named.has(host)) ? true : named.has(host) && !except ? false : 'numéro');
  for (const host of new Set([...named, ...hosts, ...firm, ...variants(c, country)])) {
    if (except && (host === except || (except.split('.').length === 2 && host.split('.')[0] === except.split('.')[0]))) continue; // le site déjà connu, ou le même dans un autre pays
    options.signal?.throwIfAborted();
    if (Date.now() > until) {
      none = undefined;
      break;
    }
    const there = await known(host);
    if (there === undefined) none = undefined;
    if (!there) continue;
    for (const url of origin(host)) {
      try {
        // « sure » : l'hébergeur répond encore pour l'ancien site ; un nom qui ressemble ne suffit pas à dire qu'il a déménagé.
        const found = await look(url, (text, out) => proves(c, text, out.phones, country, host, proof(host)));
        if (found && (!except || found.emails.length)) return found;
        if (found?.deep === 0) none = undefined;
        break; // le site répond, mais ce n'est pas le bon
      } catch {
        options.signal?.throwIfAborted();
        if (url === origin(host).at(-1)) none = undefined;
      }
    }
  }
  for (const url of pages) {
    if (Date.now() > until + SEARCH / 2) return undefined;
    const found = await exact(url, '', true);
    if (found && (!except || found.emails.length)) return { ...found, from: url };
    if (found?.deep === 0) none = undefined;
  }
  return none;
}

/** Page chez un portail (« moncommerce.fr/le-salon ») : ses propres contacts, présents sur toutes les pages, ne sont pas ceux du commerce. */
export function own(c, found) {
  // Une boîte par ville (« rennes@ », « nantes@ ») : celle d'ici.
  const city = townOf(c).replace(/ /g, '');
  const place = (e) => e.split('@')[0].replace(/[._-]/g, '') === city;
  if (city && found.emails?.some(place)) found = { ...found, emails: found.emails.filter((e) => place(e) || /^(contact|info)s?@/.test(e) || FREE.test(e)) };
  if (found.emails?.some((e) => ROLE.test(e))) found = { ...found, emails: found.emails.filter((e) => !ROLE.test(e)) }; // page gardée par une version moins stricte
  const { hostname, pathname } = new URL(c.website || 'http://x.invalid/');
  const host = hostname.replace(/^www\./, '');
  const names = [c.name, c.aka, c.legal].filter(Boolean);
  const town = townOf(c).replace(/ /g, '');
  if (pathname.length < 4 || kin(names, `x@${host}`, town) || !found.emails?.length) return found;
  const twin = (e) => label(host).length > 4 && [host, e.split('@')[1]].every((h) => h.split('.').length === 2) && label(e.split('@')[1]) === label(host); // enseigne.fr et enseigne.com
  const emails = found.emails.filter((e) => FREE.test(e) || host.endsWith(e.split('@')[1]) || twin(e) || kin(names, e, town));
  return emails.length === found.emails.length ? found : { ...found, emails, phones: [], urls: [] };
}

/** Le nom de domaine n'existe-t-il plus ? Vérifie d'abord que la résolution marche ici. */
export async function gone(host) {
  const missing = (h) => dns.promises.lookup(h).then(() => false, (e) => e.code === 'ENOTFOUND');
  return (await missing(host)) && (await missing(host.startsWith('www.') ? host.slice(4) : `www.${host}`)) && !(await missing('www.openstreetmap.org'));
}
