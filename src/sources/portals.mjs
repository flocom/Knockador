// Portails locaux : offices de tourisme et mairies ont souvent une page par commerce ou association, avec son e-mail.
import { email, link } from '../contact.mjs';
import { distance } from '../geo.mjs';
import { words } from '../merge.mjs';
import { kin, townOf } from '../names.mjs';
import { sleep } from '../net.mjs';
import { FREE, forbidden, limited, links, plain, proves, read, shown } from '../web.mjs';

const NEAR = 25_000; // mètres autour du lieu cherché
const SITES = 8;
const MAPS = 60; // fichiers de plan lus par site
const PAGES = 30_000;
const PATIENCE = 60_000; // ms de lecture des fiches par site
const LIFE = 30 * 24 * 3600_000;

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
        if (/^https?:$/.test(u.protocol) && !out.has(u.hostname)) out.set(u.hostname, u.origin);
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

  /** Cherche ces entreprises dans les portails. Appelle « found(entreprise, contacts) » à chaque fiche prouvée. */
  async contacts({ companies, country, store, signal, found, halls = [], ...where }) {
    if (!companies.length) return;
    const names = companies.map((c) => [c, [...new Set([c.name, !c.unsure && c.aka].filter(Boolean).map((n) => words(n).join(' ')).filter((n) => n.length >= 5))]]);
    const near = await this.sites({ ...where, signal }).catch((e) => {
      signal?.throwIfAborted();
      this.log.error(`Portails locaux : ${e.message}`);
      return [];
    });
    const origins = new Map();
    for (const url of [...halls.slice(0, 4), ...near]) {
      const o = link(url) && new URL(link(url));
      if (o) origins.set(o.hostname.replace(/^www\./, ''), origins.get(o.hostname.replace(/^www\./, '')) ?? o.origin);
    }
    await Promise.all([...origins.values()].slice(0, SITES).map(async (origin) => {
      const saved = store.get(`#${origin}`, LIFE);
      const map = saved ?? (await this.pages(origin, signal));
      if (!saved && map.pages.length) store.put(`#${origin}`, map);
      const slugs = [];
      for (const [i, u] of map.pages.entries()) {
        if (i % 1000 === 999) await new Promise(setImmediate); // des milliers de pages : le serveur répond entre-temps
        slugs.push([u, ` ${words(decode(u.split(/[?#]/)[0]).split('/').filter(Boolean).at(-1)?.slice(0, 200)).join(' ')} `]);
      }
      const times = new Map(); // une adresse vue sur plusieurs fiches est celle du portail
      const hits = [];
      const until = Date.now() + PATIENCE;
      const queue = [];
      for (const [i, [c, list]] of names.entries()) {
        if (i % 20 === 19) await new Promise(setImmediate);
        // La page au nom le plus court d'abord : c'est la plus précise.
        const urls = slugs.filter(([, w]) => list.some((n) => w.includes(` ${n} `))).sort((x, y) => x[1].length - y[1].length).slice(0, 2).map((x) => x[0]);
        if (urls.length) queue.push([c, urls]);
      }
      const work = async () => {
        for (let job; Date.now() < until && (job = queue.shift()); ) {
          const [c, urls] = job;
          for (const u of urls) {
            if (limited(() => forbidden(map.rules, new URL(u).pathname))) continue;
            await sleep(this.gap, signal);
            const r = await this.open(u, { agent: this.agent, signal, limit: 9000 }).catch(() => (signal?.throwIfAborted(), null));
            if (r?.status !== 200) continue;
            const x = limited(() => shown(r.text));
            for (const e of x.emails) times.set(e, (times.get(e) ?? 0) + 1);
            if (limited(() => !proves(c, plain(r.text), x.phones, country))) continue;
            const town = townOf(c).replace(/ /g, '');
            // La page cite aussi l'éditeur ou le concepteur du portail : l'adresse doit ressembler au commerce, ou venir d'une messagerie courante.
            const site = c.website ? new URL(c.website).hostname : '';
            const fits = (e) => FREE.test(e) || kin([c.name, c.aka ?? ''], e, town) || `.${site}`.endsWith(`.${e.split('@')[1]}`);
            hits.push([c, x.emails.filter((e) => !origin.includes(e.split('@')[1]) && fits(e)), x.sites.filter((s) => !s.startsWith(origin) && kin([c.name, c.aka ?? ''], `x@${new URL(s).hostname}`, town)).slice(0, 1)]);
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

const decode = (s) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};
