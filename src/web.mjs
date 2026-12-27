// Visite les sites des entreprises pour y lire les coordonnées affichées.
// Les adresses viennent de bases ouvertes à tous : jamais de connexion vers une adresse privée.
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';
import { brotliDecompressSync, gunzipSync, inflateSync } from 'node:zlib';
import { email, link, phone, platform } from './contact.mjs';
import { sleep } from './net.mjs';

const MAX = 1_500_000;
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
export async function read(address, { agent, signal, resolve = lookup, limit = 9000, any = false }) {
  const stop = AbortSignal.any([signal, AbortSignal.timeout(limit)].filter(Boolean));
  let url = address;
  for (let hop = 0; hop < 5; hop++) {
    const u = new URL(url);
    if (!any && u.port && !['80', '443'].includes(u.port)) throw new Error('port refusé');
    if (isIP(u.hostname.replace(/^\[|\]$/g, '')) && !any) throw new Error('adresse refusée');
    const r = await one(u, agent, stop, resolve);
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

function one(u, agent, signal, resolve) {
  return new Promise((ok, no) => {
    const req = (u.protocol === 'https:' ? https : http).get(u, {
      lookup: resolve, signal, agent: false,
      headers: { 'User-Agent': agent, Accept: 'text/html,application/xhtml+xml,text/plain;q=0.8', 'Accept-Language': 'fr,en;q=0.7', 'Accept-Encoding': 'gzip, br, deflate' },
    }, (res) => {
      const type = String(res.headers['content-type'] ?? '');
      const out = { status: res.statusCode, location: res.headers.location, type, text: '' };
      if ((out.status >= 300 && out.status < 400) || (type && !/html|text\/plain/i.test(type))) {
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
    if (e && (FREE.test(e) || e.split('@')[1].includes(own) || (trusted && !legal))) emails.add(e);
  };
  for (const [h] of hrefs) if (/^mailto:/i.test(h)) mail(unescape(h), true);
  for (const m of data.matchAll(/"email"\s*:\s*"([^"]+)"/gi)) mail(m[1], true);
  for (const m of text.matchAll(/[a-z0-9][a-z0-9._%+-]*\s?@\s?(?:[a-z0-9-]+\.)+[a-z]{2,24}/gi)) mail(m[0].replace(/\s/g, ''), false);

  const phones = new Set();
  if (!legal) {
    for (const [h] of hrefs) if (/^tel:/i.test(h)) phones.add(unescape(h.slice(4)).split(/[;?]/)[0]);
    for (const m of data.matchAll(/"telephone"\s*:\s*"([^"]+)"/gi)) phones.add(m[1]);
    if (!phones.size) for (const m of text.matchAll(FR_PHONE)) phones.add(m[0]);
  }

  const urls = [];
  const pages = { contact: '', legal: '' };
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
    }
  }
  return { emails: [...emails].slice(0, 5), phones: [...phones].slice(0, 5), urls: [...new Set(urls)].slice(0, 10), pages };
}

/** Coordonnées trouvées sur un site : accueil, page de contact, puis mentions légales si besoin. */
export async function visit(address, { agent, signal, country = '', gap = 400, ...options }) {
  const out = { emails: [], phones: [], urls: [], form: '', dead: false };
  const get = (u) => read(u, { agent, signal, ...options });
  const robots = await get(new URL('/robots.txt', address).href).then((r) => (r.status === 200 && /plain/i.test(r.type) ? r.text.slice(0, 100_000) : ''), (e) => {
    if (['ENOTFOUND', 'EPRIVATE'].includes(e.code)) throw e;
    return '';
  });
  const allowed = (u) => {
    const { pathname, search } = new URL(u);
    return !forbidden(robots, pathname + search);
  };
  const take = (html, url, legal) => {
    const x = extract(html, url, { legal });
    for (const k of ['emails', 'phones', 'urls']) out[k] = [...new Set([...out[k], ...x[k]])].slice(0, 8);
    return x.pages;
  };
  if (!allowed(address)) return out;
  const home = await get(address);
  if (home.status === 404 || home.status === 410) {
    // La fiche pointe parfois vers une page disparue d'un site toujours en ligne.
    const root = new URL('/', address).href;
    if (root === address || !allowed(root)) return out;
    const r = await get(root);
    if (r.status !== 200) return out;
    Object.assign(home, r);
  }
  if (home.status !== 200) return out;
  const pages = take(home.text, home.url, false);
  if (pages.contact && pages.contact !== home.url && allowed(pages.contact)) {
    out.form = pages.contact;
    if (!out.emails.length || !out.phones.some((p) => phone(p, country))) {
      await sleep(gap, signal);
      const r = await get(pages.contact).catch(() => null);
      if (r?.status === 200) {
        const more = take(r.text, r.url, false);
        pages.legal ||= more.legal;
      } else if (r) out.form = '';
    }
  }
  if (!out.emails.length && pages.legal && allowed(pages.legal)) {
    await sleep(gap, signal);
    const r = await get(pages.legal).catch(() => null);
    if (r?.status === 200) take(r.text, r.url, true);
  }
  return out;
}

/** Le nom de domaine n'existe-t-il plus ? Vérifie d'abord que la résolution marche ici. */
export async function gone(host) {
  const missing = (h) => dns.promises.lookup(h).then(() => false, (e) => e.code === 'ENOTFOUND');
  return (await missing(host)) && (await missing(host.startsWith('www.') ? host.slice(4) : `www.${host}`)) && !(await missing('www.openstreetmap.org'));
}
