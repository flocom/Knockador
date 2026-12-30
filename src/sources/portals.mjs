// Portails locaux : offices de tourisme et mairies ont souvent une page par commerce ou association, avec son e-mail.
import { email, link } from '../contact.mjs';
import { distance } from '../geo.mjs';
import { postal } from '../lands.mjs';
import { words } from '../merge.mjs';
import { bears, kin, plainWords, towns } from '../names.mjs';
import { sleep } from '../net.mjs';
import { FREE, cards, forbidden, limited, links, plain, proves, read, shown } from '../web.mjs';

const NEAR = 25_000; // mètres autour du lieu cherché
const SITES = 8;
const MAPS = 60; // fichiers de plan lus par site
const PAGES = 30_000;
const PATIENCE = 60_000; // ms de lecture des fiches par site
const LIFE = 30 * 24 * 3600_000;
// Mots d'une fiche entre le téléphone et l'e-mail. D'autres mots annoncent peut-être déjà la fiche suivante.
const FIELD = /^(?:t[ée]l.*|phone|mobile?|port(?:able)?|gsm|handy|fixe|fax|telecopie|appeler|call|e|mails?|e?mails?|courriels?|adresses?|electronique|contact(?:er|ez)?|ecrire|envoyer|kontakt|site|internet|web|website|webseite|homepage|www|https?|voir|visiter|lien|facebook|instagram|en|ou|or|oder|par|nous|horaires|correo|sito|sitio|pagina|localiser|un|messagerie|mel|france|grand|est|cedex|\d.*)$/;
const GROUP = /\b(?:apel|amicale|asso\w*|comit[ée]|cse|syndic\w*|club|parents|copropri\w*|fondation|verein|f[öo]rderverein|stiftung|friends|trust|vereniging|amici)\b/i; // vit chez un autre
const PUBLIC = /(?<= )(?:mairie\w*|commune|(?<!centre )ville|municipalite|agglo\w*|communaute|officedetourisme|tourisme\w*|webmaster|webmestre|gemeinde|rathaus|stadt|council|comune|ayuntamiento|gemeente)(?= )/; // mairie, office ou webmestre
const STREET = /(?<= )(\d{1,4}) (?:bis |ter )?(?:rue|avenue|av|boulevard|bd|place|chemin|route|impasse|allee|quai|cours|square)(?= )/g;
const CLOSE = 2500; // mètres : l'annuaire d'une mairie plus lointaine ne parle pas des commerces d'ici
const PAGED = /[?&/](?:(?:p|page|pg|start|offset|seite)[=/_-]?\d{1,4}|(?:lettre|letter)[=/_-]?\w)(?:\.html?)?\/?$/i; // la suite d'une liste
const LISTS = 60; // pages lues par site pour ses annuaires
const BROWSE = 90_000; // ms pour les trouver et les lire
// Pages qui rangent des entreprises : « annuaire des commerçants », « Mitglieder », « our members »…
const LIST = /annuaire|repertoire|commer[cç]|artisan|associations?\b|adh[ée]rents|entreprises|professionnels|producteurs|boutiques|magasins|gewerbe|mitglied|h[äa]ndler|gesch[äa]fte|vereine|firmen|directory|members|businesses|\bshops\b|traders|winkels|handelaars|ondernemers|\bleden\b|negozi|associazioni|elenco|\blojas\b|com[ée]rcio|associa[cç][oõ]es|empresas|comercios|directorio/i;
// Rubriques où ces annuaires se cachent quand l'accueil n'y mène pas.
const AREA = /[ée]conomi|\bvie\b|vivre|quotidien|pratique|loisir|d[ée]couvr|touris|sortir|\bville\b|commune\b|village|wirtschaft|leben|freizeit|gemeinde|economy|living|visit|community|leven|wonen|vivere|vivir|viver/i;
const OTHER = /recrut|emploi|\/tag\/|\/20\d\d\/|actualit|agenda|[ée]v[ée]nement|event|news|presse|login|panier|cart\b|creation|cr[ée]er|aides?\b|subvention|d[ée]marche|mentions|cookies|contact|\.(?:pdf|jpe?g|png|docx?|xlsx?|zip|ics)$|\/(?:en|de|es|it|nl|br|pt|ru|ja|zh)\//i;

export class Portals {
  constructor({ osm, agent, gap = 250, log = console, open = read } = {}) {
    Object.assign(this, { osm, agent, gap, log, open });
  }

  /** Sites officiels des environs, le plus proche d'abord. */
  async sites({ lat, lon, radius, signal }) {
    const r = Math.min(NEAR, radius + 15_000);
    const at = `around:${Math.ceil(r)},${lat.toFixed(6)},${lon.toFixed(6)}`;
    const near = `around:${Math.ceil(radius + 4000)},${lat.toFixed(6)},${lon.toFixed(6)}`;
    const list = await this.osm.ask(`[out:json][timeout:60];(nwr(${at})[tourism=information][information=office][~"^(contact:)?website$"~"."];nwr(${near})[amenity=townhall][~"^(contact:)?website$"~"."];);out center tags 200;`, signal);
    const out = new Map();
    for (const el of list.map((e) => ({ ...e, d: distance(lat, lon, e.lat ?? e.center?.lat, e.lon ?? e.center?.lon) })).sort((a, b) => a.d - b.d)) {
      try {
        const u = new URL(el.tags.website ?? el.tags['contact:website']);
        if (/^https?:$/.test(u.protocol) && !out.has(u.hostname)) out.set(u.hostname, { url: u.origin, close: el.tags.amenity !== 'townhall' || el.d <= radius + CLOSE });
      } catch {
        // adresse mal écrite
      }
    }
    return [...out.values()].slice(0, SITES);
  }

  /** Toutes les pages annoncées par le plan du site. */
  async pages(origin, signal) {
    const get = (u) => this.open(u, { agent: this.agent, signal, limit: 12_000, types: /./ }).catch(() => (signal?.throwIfAborted(), null));
    const robots = await get(`${origin}/robots.txt`);
    const rules = robots?.status === 200 && /plain/i.test(robots.type) ? robots.text.slice(0, 100_000) : '';
    const queue = [...rules.matchAll(/^[ \t]*sitemap[ \t]*:[ \t]*(\S+)/gim)].map((m) => m[1]);
    if (!queue.length) queue.push(`${origin}/sitemap.xml`, `${origin}/sitemap_index.xml`, `${origin}/wp-sitemap.xml`);
    const seen = new Set();
    const pages = new Set();
    const until = Date.now() + 40_000;
    while (queue.length && seen.size < MAPS && pages.size < PAGES && Date.now() < until) {
      const u = queue.shift();
      if (seen.has(u)) continue;
      seen.add(u);
      const r = await get(u);
      if (r?.status !== 200) continue;
      for (const loc of limited(() => links(r.text))) /\.xml\/?($|\?)/i.test(loc) ? queue.push(loc) : pages.add(loc);
      await sleep(this.gap, signal);
    }
    return { rules, pages: [...pages].slice(0, PAGES) };
  }

  /** Le fichier robots.txt permet-il cette page ? Celui d'un autre hôte est lu à la première de ses pages. */
  async allowed(address, robots, signal) {
    const u = new URL(address);
    const host = bare(address);
    if (!robots.has(host)) {
      const r = await this.open(`${u.origin}/robots.txt`, { agent: this.agent, signal, limit: 9000, types: /./ }).catch(() => (signal?.throwIfAborted(), null));
      robots.set(host, r?.status === 200 && /plain/i.test(r.type) ? r.text.slice(0, 100_000) : [403, 429].includes(r?.status) ? 'User-agent: *\nDisallow: /' : '');
    }
    return !limited(() => forbidden(robots.get(host), u.pathname + u.search));
  }

  /** Annuaires du site qui montrent beaucoup d'entreprises sur une page : leurs e-mails avec les mots qui les entourent, et les liens vers des fiches. Rien si le site ne répond pas. */
  async lists(origin, { rules, pages }, country, signal, robots = new Map([[bare(origin), rules]])) {
    const until = Date.now() + BROWSE;
    const queue = new Map(); // adresse -> rang : le plus petit d'abord
    const seen = new Set();
    const out = new Map();
    const pointed = new Map(); // fiche -> texte du lien
    let areas = 0;
    const put = (raw, label, base, rank) => {
      const u = URL.parse(raw, base);
      if (!u || !/^https?:$/.test(u.protocol) || bare(u) !== bare(base)) return;
      u.hash = '';
      const path = decode(u.pathname);
      const text = `${path.split('/').filter(Boolean).at(-1) ?? ''} ${u.search} ${label}`;
      if (OTHER.test(path) || path === '/' || (!LIST.test(text) && (rank || areas > 11 || queue.has(u.href) || !AREA.test(text) || !++areas))) return;
      queue.set(u.href, Math.min(queue.get(u.href) ?? 99, (LIST.test(text) ? rank : 5) + path.split('/').length / 10));
    };
    const scan = (r, rank, only = '', stale = false) => {
      for (const m of r.text.matchAll(/<a\b[^>]*?\bhref\s*=\s*["']([^"']+)["'][^>]*>([\s\S]{0,300}?)<\/a/gi)) {
        const href = m[1].replace(/&amp;/g, '&');
        const label = m[2].replace(/<[^>]*>?/g, ' ').trim();
        const u = !only && LIST.test(decode(r.url)) && URL.parse(href, r.url);
        if (u && label.length > 4 && pointed.size < 5000 && bare(u) === bare(r.url)) pointed.set(u.href, label);
        if (only || stale ? PAGED.test(href) !== stale : true) put(href, only || label, r.url, rank);
      }
    };
    for (const u of pages) {
      const last = decode(u.split(/[?#]/)[0]).split('/').filter(Boolean).at(-1) ?? '';
      if (last.split(/[-_]/).length < 6) put(u, '', u, 1);
    }
    let shut = false;
    let open = false;
    let refused = 0; // une page réservée ne ferme pas le site, deux refus oui
    let failed = false;
    const get = async (u) => {
      if (shut || !(await this.allowed(u, robots, signal))) return null;
      const r = await this.open(u, { agent: this.agent, signal, limit: 12_000 }).catch(() => (signal?.throwIfAborted(), null));
      open ||= r?.status === 200;
      shut ||= r?.status === 429 || (r?.status === 403 && (!open || ++refused > 1));
      failed ||= !r || r.status >= 500;
      await sleep(this.gap, signal);
      return r?.status === 200 && (bare(r.url) === bare(u) || (await this.allowed(r.url, robots, signal))) ? r : null;
    };
    const home = await get(`${origin}/`);
    const calm = (job) => {
      try {
        return limited(job);
      } catch {
        return []; // page piégée
      }
    };
    if (home) calm(() => scan(home, 0));
    while (seen.size < LISTS && !shut && Date.now() < until) {
      const [u] = [...queue].filter(([x]) => !seen.has(x)).sort((a, b) => a[1] - b[1])[0] ?? [];
      if (!u) break;
      seen.add(u);
      const r = await get(u);
      if (!r) continue;
      const got = calm(() => cards(r.text, country));
      const known = out.size;
      for (const c of got) {
        const k = `${c.mail} ${c.before.slice(-60)}`;
        if (c.mail.split('@')[1] !== bare(r.url) && !out.has(k)) out.set(k, { ...c, page: u });
      }
      const long = new Set(got.map((c) => c.mail)).size > 4;
      const stale = long && out.size === known; // page déjà vue sous un autre numéro : sa suite tournerait en rond
      if (long && !stale) calm(() => scan(r, -1, 'annuaire')); // la suite de la liste
      calm(() => scan(r, 1, '', stale));
    }
    // « whole » : à garder en mémoire. Un refus ou une panne ne vaut pas un annuaire vide.
    return { cards: [...out.values()].slice(0, 3000), pointed: [...pointed], shut, whole: !shut && Boolean(home || pages.length) && (out.size > 0 || !failed) };
  }

  /** Cherche ces entreprises dans les portails. Appelle « found(entreprise, contacts) » à chaque fiche prouvée. */
  async contacts({ companies, everyone = companies, country, store, signal, found, halls = [], ...where }) {
    if (!companies.length) return;
    const names = companies.map((c) => [c, [...new Set([c.name, !c.unsure && c.aka].filter(Boolean).map((n) => words(n).join(' ')).filter((n) => n.length >= 5))]]);
    const near = await this.sites({ ...where, signal }).catch((e) => {
      signal?.throwIfAborted();
      this.log.error(`Portails locaux : ${e.message}`);
      return [];
    });
    const origins = new Map();
    for (const { url, close } of [...halls.slice(0, 4).map((url) => ({ url, close: true })), ...near]) {
      const o = link(url) && new URL(link(url));
      const key = o && o.hostname.replace(/^www\./, '');
      if (o) origins.set(key, [origins.get(key)?.[0] ?? o.origin, origins.get(key)?.[1] || close]);
    }
    await Promise.all([...origins.values()].slice(0, SITES).map(async ([origin, close]) => {
      const saved = store.get(`#${origin}`, LIFE);
      const map = saved ?? (await this.pages(origin, signal));
      if (!saved && map.pages.length) store.put(`#${origin}`, map);
      const robots = new Map([[bare(origin), map.rules]]);
      const kept = close ? store.get(`#=${origin}`, LIFE) : null;
      const listed = kept ?? (close ? await this.lists(origin, map, country, signal, robots) : null);
      if (!kept && listed?.whole) store.put(`#=${origin}`, listed);
      for (const [c, mail] of owners(listed?.cards ?? [], everyone, country, origin)) if (!c.emails.length && !c.optout) found(c, { emails: [mail], urls: [] });
      if (listed?.shut) return; // le site refuse : plus aucune demande
      const slugs = [];
      for (const [i, u] of map.pages.entries()) {
        if (i % 1000 === 999) await new Promise(setImmediate); // des milliers de pages : le serveur répond entre-temps
        slugs.push([u, ` ${words(decode(u.split(/[?#]/)[0]).split('/').filter(Boolean).at(-1)?.slice(0, 200)).join(' ')} `]);
      }
      for (const [u, label] of listed?.pointed ?? []) slugs.push([u, ` ${words(label).join(' ')} `]);
      const times = new Map(); // une adresse vue sur plusieurs fiches est celle du portail
      const hits = [];
      const until = Date.now() + PATIENCE;
      const queue = [];
      let refused = 0;
      for (const [i, [c, list]] of names.entries()) {
        if (i % 20 === 19) await new Promise(setImmediate);
        if (c.emails.length) continue;
        // La page au nom le plus court d'abord : c'est la plus précise.
        const urls = slugs.filter(([, w]) => list.some((n) => w.includes(` ${n} `))).sort((x, y) => x[1].length - y[1].length).map((x) => x[0]).filter((u, i, all) => all.indexOf(u) === i).slice(0, 2);
        if (urls.length) queue.push([c, urls]);
      }
      const work = async () => {
        for (let job; Date.now() < until && (job = queue.shift()); ) {
          const [c, urls] = job;
          const echo = words(c.name).every((w) => words(c.address).includes(w)); // nom tiré de la rue : elle ne prouve rien
          for (const u of urls) {
            if (!(await this.allowed(u, robots, signal))) continue;
            await sleep(this.gap, signal);
            const r = await this.open(u, { agent: this.agent, signal, limit: 9000 }).catch(() => (signal?.throwIfAborted(), null));
            if (r?.status === 429 || (r?.status === 403 && ++refused > 1)) return void (queue.length = 0); // refus : le site n'est plus demandé
            if (r?.status !== 200) continue;
            const x = limited(() => shown(r.text));
            for (const e of x.emails) times.set(e, (times.get(e) ?? 0) + 1);
            if (limited(() => !proves(c, plain(r.text), x.phones, country, '', echo))) continue;
            const town = towns(c);
            // La page cite aussi l'éditeur ou le concepteur du portail : l'adresse doit ressembler au commerce, ou venir d'une messagerie courante.
            const site = c.website ? new URL(c.website).hostname : '';
            const fits = (e) => FREE.test(e) || kin([c.name, c.aka ?? ''], e, town, country) || `.${site}`.endsWith(`.${e.split('@')[1]}`);
            hits.push([c, x.emails.filter((e) => !origin.includes(e.split('@')[1]) && fits(e)), x.sites.filter((s) => !s.startsWith(origin) && kin([c.name, c.aka ?? ''], `x@${new URL(s).hostname}`, town, country)).slice(0, 1)]);
            break;
          }
        }
      };
      await Promise.all([work(), work(), work()]);
      for (const [c, emails, urls] of hits) {
        const own = emails.map(email).filter((e) => e && times.get(e) < 3);
        // Plus de deux adresses : la page en cite d'autres que celle du commerce.
        found(c, { emails: own.length <= 2 ? own : [], urls });
      }
    }));
  }
}

/**
 * À quelle entreprise est chaque e-mail d'un annuaire ? Son nom est écrit avant l'adresse, sans autre fiche entre les deux,
 * avec une preuve : son téléphone, ou son numéro et sa rue.
 */
export function owners(list, companies, country, origin = '') {
  const byName = new Map();
  const byPhone = new Map();
  const put = (map, k, c) => map.set(k, [...(map.get(k) ?? []), c]);
  for (const c of companies) {
    for (const n of new Set([c.name, !c.unsure && c.aka].filter(Boolean).map((x) => words(x).join('')))) if (n.length >= 4) put(byName, n, c);
    for (const p of c.phones) put(byPhone, p, c);
  }
  const usual = new Set(plainWords(country));
  const zip = postal(country || 'FR') || '\\d{4,5}';
  const code = new RegExp(`(?<= )(?:${zip})(?= )`, 'g');
  const maker = (s) => PUBLIC.exec(` ${s} `)?.[0].trim();
  // L'adresse reprend-elle un mot de ce texte ?
  const local = new Set(companies.flatMap((c) => words(c.city)));
  const says = (list, mail) => list.some((w) => w.length > 4 && !/^\+?\d|\./.test(w) && !FIELD.test(w) && !usual.has(w) && !local.has(w) && (FREE.test(mail) ? mail.split('@')[0] : mail).replace(/[^a-z0-9]/g, '').includes(w));
  // Les mots qui suivent l'e-mail dans son bloc, jusqu'à ce signe.
  const head = (s, stop) => {
    const all = s.split(' ');
    const n = all.findIndex((w) => w === '›' || stop.test(w));
    return all.slice(0, n < 0 ? 8 : n).filter((w) => w !== '‹');
  };
  const named = (line, i, found) => {
    for (let j = i, n = ''; j < i + 8 && j < line.length && !/^\+\d/.test(line[j]); j++) for (const c of byName.get(n += line[j].replace(/\./g, '')) ?? []) found(c, j + 1);
  };
  const knows = (line) => {
    const all = [];
    for (const i of line.keys()) named(line, i, (c) => all.push(c));
    return all;
  };
  const street = (c) => {
    const road = words(c.address).join(' ').replace(new RegExp(`(?:^| )(?:${zip})(?: .*|$)`), '');
    return /^\d+ .*[a-z]{4}/.test(road) && road;
  };
  // Fiches où l'e-mail est écrit avant le nom : le nom qui précède est celui d'une autre entreprise. La page est laissée.
  const pages = Map.groupBy(list.filter((x) => !origin.includes(x.mail.split('@')[1])), (x) => x.page);
  const turned = new Set();
  // L'e-mail seul dans son bloc, sous celui du nom ; « nous contacter » : trois fois sur la page, c'est sa présentation.
  const [apart, ours] = [new Set(), new Set()];
  const only = (list) => list.every((w) => !w || FIELD.test(w) || /^\+\d|\./.test(w));
  for (const [page, all] of pages) {
    const alone = all.filter((x) => /‹[^‹›]*$/.test(x.before) && only(x.before.split('‹').at(-1).split(' ')) && x.after.includes('›') && only(head(x.after, /^›$/)));
    if (alone.length > 2) for (const x of alone) apart.add(x);
    if (all.filter((x) => / nous /.test(` ${x.before} `)).length > 2) ours.add(page);
    const votes = all.map(({ mail, before, after }) => says(head(after.replace(/^(?:(?:\+\d+|appeler|tel\w*|‹) )+/, ''), /^\+?\d/), mail) - says(unfold(before).line.slice(-25), mail)).reduce((a, b) => a + b, 0);
    const { line } = unfold(all[0].before);
    const last = head(all.at(-1).after, /^›$/);
    const call = last.findIndex((w) => /^\+\d/.test(w));
    const after = () => last.slice(0, Math.max(0, call)).some((w) => w && !FIELD.test(w));
    const first = () => /\+\d/.test(all[0].before) || knows(line).some((c) => street(c) && ` ${line.join(' ')} `.includes(` ${street(c)} `));
    if (votes > 0 || all.some((x) => x.inner && knows(x.inner.split(' ')).some((c) => !knows(unfold(x.before).line).includes(c))) || (votes === 0 && after() && !first())) turned.add(page);
  }
  const city = new RegExp(`^(?:${zip})$`); // le mot qui suit un code postal est la ville
  const tie = new Map(); // e-mail -> entreprises
  const places = new Map(); // e-mail -> fiches différentes : au-delà de deux, c'est celui d'un organisme
  for (const x of list) {
    const { mail, before, after, page } = x;
    const { line, end: shut, open } = unfold(before);
    places.set(mail, (places.get(mail) ?? new Set()).add(line.slice(-12).join(' ')));
    if (turned.has(page)) continue;
    const at = new Map(); // entreprise -> [début, fin] de son nom, au plus près de l'e-mail
    for (const i of line.keys()) named(line, i, (c, end) => at.set(c, [i, end]));
    const near = (s) => s.split(' ').filter((w) => /^\+\d/.test(w));
    for (const p of [...near(before), ...near(after)]) {
      for (const c of byPhone.get(p) ?? []) {
        if (at.has(c)) continue;
        const town = towns(c);
        const own = words(c.name).filter((w) => w.length > 4 && !usual.has(w) && !town.includes(w));
        const from = Math.max(0, (line.lastIndexOf(p) < 0 ? line.length : line.lastIndexOf(p)) - 12);
        const i = line.findLastIndex((w, n) => n >= from && own.includes(w));
        // Un mot commun, avec une adresse e-mail au nom de l'entreprise. Mais l'école et son association de parents ont le même téléphone.
        if (i >= 0 && (own.every((w) => line.indexOf(w, from) >= 0) || (!GROUP.test(c.name) && bears(c, mail, country)))) at.set(c, [i, i + 1]);
      }
    }
    let best = -1;
    let mine = [];
    for (const [c, [i, end]] of at) {
      const rest = line.slice(end);
      const text = ` ${rest.join(' ')} `;
      const phones = near(text);
      if ((text.match(code)?.length ?? 0) > 1 || phones.length > 3 || rest.length > 60) continue;
      const room = bears(c, mail, country) ? 12 : 0;
      const here = towns(c).join(' ');
      const alien = (list) => list.filter((w, n) => w && !city.test(list[n - 1] ?? '') && !/^\+\d/.test(w) && !FIELD.test(w) && !here.includes(w)).length;
      const call = rest.findIndex((w) => c.phones.includes(w));
      const late = phones.length ? [] : unfold(after).line;
      const next = late.findIndex((w) => /^\+\d/.test(w));
      const called = call >= 0 ? alien(rest.slice(call)) <= room : c.phones.includes(late[next]) && !alien(late.slice(0, next));
      const road = street(c);
      const [, past] = road ? text.split(` ${road} `) : [];
      if (!called && (past === undefined || alien(past.split(' ')) > room)) continue;
      // Le bloc du nom est fermé avant l'e-mail : la fiche ne continue que si sa preuve vient après.
      const more = shut[i] === undefined ? null : line.slice(shut[i]);
      if (more && !apart.has(x) && !more.some((w) => c.phones.includes(w)) && !(road && ` ${more.join(' ')} `.includes(` ${road} `)) && !(call < 0 && called)) continue;
      if (room && says(rest.filter((w) => !` ${words(`${c.name} ${c.aka ?? ''}`).join(' ')} `.includes(` ${w} `)), mail)) continue; // un autre nom, et c'est lui que dit l'adresse
      if (!room && !open.has(i) && !ours.has(page) && rest.includes('nous')) continue; // « nous contacter » : celui qui tient la page
      // Des mots inconnus puis un autre téléphone, ou une autre rue : une nouvelle fiche a commencé.
      const tail = call >= 0 ? rest.slice(call + 1) : past === undefined ? [] : past.split(' ');
      const other = tail.findIndex((w) => /^\+\d/.test(w) && !c.phones.includes(w));
      if (other >= 0 && alien(tail.slice(0, other))) continue;
      if (c.address && [...` ${tail.join(' ')} `.matchAll(STREET)].some((m) => !` ${words(c.address).join(' ')} `.includes(` ${m[1]} `))) continue;
      if (maker(mail.replace(/[^a-z0-9]+/g, ' ')) && !maker(words(c.name).join(' '))) continue;
      if (i > best) [best, mine] = [i, []];
      if (i === best) mine.push(c);
    }
    for (const c of mine) tie.set(mail, (tie.get(mail) ?? new Set()).add(c));
  }
  return [...tie].flatMap(([mail, own]) => (own.size > 2 || places.get(mail).size > 2 || origin.includes(mail.split('@')[1]) ? [] : [...own].map((c) => [c, mail])));
}

/** Les mots sans les marques. « end » : où se ferme le bloc de chaque mot ; « open » : les mots dont le bloc continue. */
const unfold = (s) => {
  const line = [];
  const end = [];
  const blocks = [];
  const loose = [];
  for (const w of s.split(' ')) {
    if (w === '‹') blocks.push([]);
    else if (w === '›') for (const k of blocks.pop() ?? loose.splice(0)) end[k] = line.length;
    else (blocks.at(-1) ?? loose).push(line.push(w) - 1);
  }
  return { line, end, open: new Set(blocks.flat()) };
};

const bare = (u) => new URL(u).hostname.replace(/^www\./, '');

const decode = (s) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};
