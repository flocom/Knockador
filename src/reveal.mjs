// Adresses e-mail qu'un visiteur voit à l'écran mais que la page écrit autrement, selon la technologie du site.
const HEX = /^[0-9a-f]+$/i;
const rot13 = (s) => s.replace(/[a-z]/gi, (c) => String.fromCharCode(c.charCodeAt(0) + (c.toLowerCase() < 'n' ? 13 : -13)));

/** Cloudflare : le premier octet masque les suivants. */
function cloudflare(hex) {
  if (!HEX.test(hex) || hex.length < 8 || hex.length > 400 || hex.length % 2) return '';
  const b = Buffer.from(hex, 'hex');
  return Buffer.from(b.subarray(1).map((x) => x ^ b[0])).toString('utf8');
}

/** TYPO3 : lettres décalées d'un nombre fixe, dans trois plages. */
function typo3(s, by) {
  return s.replace(/[\s\S]/g, (c) => {
    const n = c.charCodeAt(0);
    for (const [from, to] of [[0x2b, 0x3a], [0x40, 0x5a], [0x61, 0x7a]]) {
      if (n < from || n > to) continue;
      const size = to - from + 1;
      return String.fromCharCode(from + ((((n - from + by) % size) + size) % size));
    }
    return c;
  });
}

const base64 = (s, least = 5) => {
  const t = Buffer.from(s, 'base64').toString('utf8');
  return /^[\x20-\x7e]{1,300}$/.test(t) && t.length >= least ? t : '';
};

/**
 * Rend une page sûre à analyser. Des milliers de balises ou de blocs jamais refermés, ou un mot d'un million de lettres,
 * rendraient chaque recherche interminable, sans que l'arrêt forcé puisse agir.
 */
export function tame(html) {
  // « mailto:%20nom@… » : l'espace codé ne fait pas partie de l'adresse.
  const parts = html.replace(/(mailto:)?(?:%20){1,9}(?=[a-z0-9._+-]{1,64}@)/gi, (_, m) => m ?? ' ').replace(/[a-z0-9+/=._%-]+/gi, (s) => (s.length < 1000 ? s : '')).split('>');
  const end = parts.length - 1;
  const text = parts.map((p, i) => {
    const first = p.indexOf('<');
    if (first < 0) return p;
    if (i === end) return p.replaceAll('<', ' ');
    if (p.length - first < 1000) return p;
    const last = p.lastIndexOf('<');
    return p.slice(0, last).replaceAll('<', ' ') + p.slice(last);
  }).join('>');
  const closed = { '!--': text.lastIndexOf('-->') };
  for (const m of text.matchAll(/<\/(script|style|noscript|template|svg|nav|footer)\b/gi)) closed[m[1].toLowerCase()] = m.index;
  return text.replace(/<(!--|(?:script|style|noscript|template|svg|nav|footer)\b)/gi, (s, name, at) => ((closed[name.toLowerCase()] ?? -1) > at ? s : ` ${name}`));
}

/** Page sans ses commentaires ni ces blocs. Ce retrait peut laisser des balises ouvertes, d'où les nettoyages. */
export const strip = (html, blocks = 'script|style|noscript|template|svg') => tame(tame(html.replace(/<!--[\s\S]*?-->/g, ' ')).replace(new RegExp(`<(${blocks})\\b[\\s\\S]*?<\\/\\1\\s*>`, 'gi'), ' '));

/** Les adresses cachées d'une page, en clair. « decode » traduit les entités HTML. */
export function reveal(html, decode) {
  const out = [];
  const each = (re, f, from = html) => {
    let n = 0;
    for (const m of from.matchAll(re)) {
      if (++n > 200) break;
      out.push(f(m));
    }
  };
  // Cloudflare
  each(/(?:data-cfemail\s*=\s*["']?|\/cdn-cgi\/l\/email-protection#)([0-9a-f]{8,400})/gi, (m) => cloudflare(m[1]));
  // TYPO3, ancienne et nouvelle écriture
  each(/(?:UnCryptMailto\((?:'|"|%27|&#0?39;|&quot;)|data-mailto-token\s*=\s*["'])([^"'<>\s)]{8,300}?)(?=["')&]|%27)/gi, (m) => {
    const s = decode(m[1]);
    for (let by = -26; by <= 26; by++) if (typo3(s, by).startsWith('mailto:')) return typo3(s, by).slice(7);
    return '';
  });
  // WordPress (Email Encoder, Email Address Encoder…) : ROT13, base64
  each(/data-enc-email\s*=\s*["']([^"']{5,200})["']/gi, (m) => rot13(decode(m[1]).replace(/\[at\]/gi, '@')));
  each(/znvygb:([^"'<>\s?\\]{5,200})/gi, (m) => rot13(decode(m[1])));
  each(/\b(bWFpbHRv[A-Za-z0-9+/]{8,300}={0,2})/g, (m) => base64(m[1]).replace(/^mailto:/i, ''));
  each(/(?:data-[a-z-]*(?:mail|contact)[a-z-]*|data-(?:href|link|encoded))\s*=\s*["']([A-Za-z0-9+/]{12,300}={0,2})["']|\batob\(\s*["']([A-Za-z0-9+/]{12,300}={0,2})["']/gi, (m) => base64(m[1] ?? m[2]));
  // Joomla 4 et 5
  each(/<joomla-hidden-mail\b([^>]{0,2000})>/gi, (m) => {
    const [a, b] = ['first', 'last'].map((k) => base64(m[1].match(new RegExp(`\\b${k}=["']([A-Za-z0-9+/=]{2,300})`))?.[1] ?? '', 1));
    return a && b ? `${a}@${b}` : '';
  });
  // Adresse coupée en deux attributs
  each(/<[a-z][^>]{0,600}?\bdata-(?:user|name|login|local|account|part1|before|u)\s*=\s*["']([\w.+-]{1,64})["'][^>]{0,300}?\bdata-(?:domain|host|website|part2|after|d)\s*=\s*["']@?([a-z0-9.-]+\.[a-z]{2,24})["']/gi, (m) => `${m[1]}@${m[2]}`);

  const bare = strip(html).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').length < 400;
  for (const [, raw] of [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)].slice(0, 80)) out.push(...scripts(raw, decode), ...(bare ? quoted(raw) : []));

  const text = decode(strip(html, 'script|style|svg').replace(/<[^>]*>/g, ' '));
  // « info [at] exemple [point] fr », « info (arobase) exemple.fr »
  each(/(?<![a-z0-9])(?<![\u00c0-\u024f\u0370-\u04ff][a-z0-9._%+-]{0,63})([a-z0-9][\w.+-]{0,63})\s*[[({<]\s*(?:at|[äæ]t|arobase?|arroba|arrobas[ae]?|chiocciola|apenstaartje|snabel-?a|kr[øo]llalfa|zavin[áa][čc]|ma[łl]pa|kukac|παπ[άα]κι|@|chez|a)\s*[\])}>]\s*([a-z0-9-]+(?:\s*(?:\.|[[({<]\s*(?:dot|point|punkt|\.)\s*[\])}>])\s*[a-z0-9-]+){1,3})/gi, (m) => `${m[1]}@${m[2].replace(/\s*[[({<]\s*(?:dot|point|punkt|\.)\s*[\])}>]\s*/gi, '.').replace(/\s/g, '')}`, text);
  // Texte écrit à l'envers et retourné par le style
  if (/bidi-override|direction\s*:\s*rtl/i.test(html)) each(/[a-z]{2,24}\.[a-z0-9.-]+@[a-z0-9._+-]+/gi, (m) => [...m[0]].reverse().join(''), text);
  return out.filter((s) => s.includes('@') || /\[at\]/i.test(s)).map((s) => s.replace(/\s*\[at\]\s*/i, '@').replace(/\s*\[dot\]\s*/gi, '.').trim());
}

/** Adresses d'un script : données d'un site construit en JavaScript, ou morceaux recollés (Joomla…). */
export function scripts(code, decode) {
  const out = [];
  if (!/@|&#(?:64|x40);|\\u0040|\\x40|%40|fromCharCode/i.test(code)) return out;
  const s = decode(code.replace(/\\u0040|\\x40/gi, '@').replace(/\\u002e|\\x2e/gi, '.').replace(/\\(["'/])/g, '$1'))
    .replace(/String\.fromCharCode\(([\d,\s]{1,600})\)/g, (all, n) => `'${String.fromCharCode(...n.split(',').map(Number).filter((x) => x > 31 && x < 127))}'`)
    .replace(/["']\s*\+\s*["']/g, '');
  for (const m of s.matchAll(/["']?[\w-]*e-?mail[\w-]*["']?\s*[:=]\s*["']([^"'\s<>]{5,120}@?[^"'\s<>]*)["']/gi)) out.push(m[1]);
  for (const m of s.matchAll(/mailto:([^"'\s<>?\\]{5,120})/gi)) out.push(m[1]);
  // Joomla : addy = 'info@'; addy = addy + 'exemple.fr';
  for (const m of s.matchAll(/(\w+)\s*=\s*["']([\w.+-]+@)["']\s*;\s*\1\s*=\s*\1\s*\+\s*["']([a-z0-9.-]+)["']/gi)) out.push(m[2] + m[3]);
  return out.slice(0, 60);
}

/** Texte affiché, rangé tel quel dans les données d'un site construit en JavaScript (Canva, Next.js, Nuxt…) : l'adresse est seule entre guillemets. */
export function quoted(code) {
  if (!/@|\\u0040/.test(code)) return [];
  const s = code.replace(/\\u0040/gi, '@').replace(/\\+[nrt]/g, ' ').replace(/\\+(["'/])/g, '$1');
  const lone = [...new Set([...s.matchAll(/[[,:]\s*["']\s*([a-z0-9][\w.+-]{0,63}@(?:[a-z0-9-]+\.)+[a-z]{2,24})\s*["']/gi)].map((m) => m[1]))].slice(0, 20);
  if (lone.length) return lone;
  // À défaut, au milieu d'une phrase affichée ; jamais dans un commentaire, où signent les auteurs du programme.
  let bare = '';
  for (let i = 0; i < s.length;) {
    const from = s.indexOf('/*', i);
    const to = from < 0 ? -1 : s.indexOf('*/', from + 2);
    bare += s.slice(i, from < 0 ? undefined : from);
    i = to < 0 ? s.length : to + 2;
  }
  bare = bare.replace(/(^|[^:"'\\])\/\/[^\n]*/gm, '$1');
  const all = [...new Set([...bare.matchAll(/["'`]([^"`\n]{0,400}?[\s:])([a-z0-9][\w.+-]{0,63}@(?:[a-z0-9-]+\.)+[a-z]{2,24})(?=[\s"'.,;<])/gi)].filter((m) => !/\b(ex|exemple|example|e\.g|invalid\w*|format|report|bugs?|auth?ors?|auteur|maintain\w*|licen[cs]e)\b/i.test(m[1].slice(-80))).map((m) => m[2]))];
  return all.length < 3 ? all : [];
}

/** Pages où chaque technologie range les coordonnées. */
const PLACES = [
  [/cdn\.shopify\.com|shopify\.theme/i, ['/policies/contact-information', '/policies/legal-notice', '/pages/contact', '/policies/privacy-policy', '/policies/refund-policy', '/policies/terms-of-service']],
  [/prestashop/i, ['/nous-contacter', '/contact-us', '/content/2-mentions-legales', '/content/3-conditions-utilisation']],
  [/jimdo/i, ['/about/', '/contact/', '/contact-1/', '/j/privacy']],
  [/\/media\/(system|jui)\/|joomla/i, ['/index.php/contact', '/index.php?option=com_contact&view=categories', '/index.php/mentions-legales']],
  [/drupal/i, ['/contact', '/mentions-legales', '/fr/contact']],
  [/magento|mage\/cookies/i, ['/contact', '/privacy-policy-cookie-restriction-mode']],
  [/typo3/i, ['/contact', '/impressum', '/fr/contact']],
  [/e-monsite/i, ['/contact/', '/pages/mentions-legales.html', '/about/']],
  [/wixstatic|wix\.com|webflow|squarespace|weebly|framer/i, ['/contact', '/contact-us', '/contact-1', '/mentions-legales', '/a-propos', '/about']],
];
export const places = (html) => PLACES.filter(([re]) => re.test(html)).flatMap(([, list]) => list);

/** WordPress : ses pages publiques qui contiennent un lien e-mail, en une seule demande. */
export const wordpress = (html) => (/\/wp-(content|includes|json)\//i.test(html) ? html.match(/<link[^>]+rel=["']https:\/\/api\.w\.org\/["'][^>]+href=["']([^"']+)/i)?.[1] || '/wp-json/' : '');
export const wordpressPages = (json) => {
  try {
    const list = JSON.parse(json);
    return Array.isArray(list) ? list.map((p) => String(p?.content?.rendered ?? '')).join('\n') : '';
  } catch {
    return '';
  }
};
