// Common Crawl : archives publiques du web, une photographie par an. Beaucoup de sites ont montré leur adresse avant
// de la remplacer par un formulaire, ou ne répondent plus. Les fichiers bruts sont lus directement, par petits morceaux.
// Ce service gratuit bloque les demandes trop nombreuses : quatre par seconde au plus, et une journée de pause au premier refus.
import fs from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { TABLES } from '../data/archives.mjs';
import { company, cores, explained, flat, PLAIN } from '../names.mjs';
import { getBytes, sleep } from '../net.mjs';
import { tame } from '../reveal.mjs';
import { extract, limited } from '../web.mjs';

const CHUNK = 131_072; // taille des tranches de la table des matières
const CHUNKS = 60; // morceaux d'index gardés en mémoire : tous les .fr d'une année tiennent dans une trentaine
const PACE = 250; // ms entre deux demandes
const REST = 24 * 3600_000; // pause après un refus
const PAGES = 2; // lues par année
const MAX = 3 << 20;

const DESK = /^(contact|infos?|accueil|bonjour|bienvenue|hello|commercial|commandes?|reservations?|resa|secretariat|administration|boutique|magasin|agence|bureau|cabinet|direction|devis|sav|services?|clients?|communication|reception|hotel|camping|gite|restaurant|bistrot|brasserie|bar|cafe|pizzeria|creperie|traiteur|boulangerie|patisserie|boucherie|epicerie|cave|fleuriste|coiffure|institut|mairie|courrier|office|sales|booking|ventes?|etude|pharmacie|clinique|librairie|galerie|atelier|garage|salon|studio|ecole|centre|association)(?:[._-]([a-z0-9._-]*)|\d+)?@/;
const DUTIES = 'tattoo tatouage shop telecom client clients clientele commercial commande commandes vente ventes accueil info infos service reservation reservations web internet general generale magasin boutique'.split(' ');

/** Une personne ou une profession libérale : l'adresse à son nom est la sienne. */
export const alone = (c) => !!c.person || (['Q', 'M'].includes(c.section) && !/\b(clinique|ehpad|residence|laboratoire|centre|agence|atelier|studio|groupe|pharmacie|ambulances?)\b/.test(flat(c.name)));

/**
 * Les conditions de Common Crawl interdisent d'y récolter des informations personnelles : on n'en garde que l'adresse d'un service
 * ou faite des seuls mots du nom du commerce (« atelierbleu@ », pas « jeanne.bleu@ »).
 */
export function trade(c, emails) {
  const own = !alone(c);
  const names = [c.name, !c.unsure && c.aka].filter(Boolean);
  const given = names.flatMap((n) => flat(n).split(' '));
  const site = flat((c.website || c.oldSite || '').replace(/^https?:\/\/(www\.)?|\.[a-z]+([/:?].*)?$/g, '')).split(' ');
  // Une lettre seule est l'initiale d'une personne, sauf dans le nom du commerce.
  const words = new Set([...company(c), ...PLAIN, ...DUTIES, ...(own ? [...given, ...site, site.join('')] : [])].filter((w) => w.length > 1 || given.includes(w)));
  for (const w of [...words]) if (w.length > 3) words.add(`${w}s`);
  const whole = own ? [...cores({ name: names.join(' | '), city: c.city }).keys()] : [];
  return emails.filter((e) => {
    const bare = (x) => flat(x).replace(/ /g, '').replace(/\d+$/, '');
    const [user, after] = [bare(e.split('@')[0]), e.match(DESK)];
    return (after && explained(bare(after[2]), words)) || whole.includes(user) || explained(user, words);
  });
}

const surt = (host) => host.toLowerCase().split('.').reverse().join(',');
/** Pages où figure le plus souvent une adresse. */
const worth = (url) => {
  const { pathname } = new URL(url);
  if (/contact|joindre/i.test(pathname)) return 0;
  if (/mention|legal|cgv|condition|confident/i.test(pathname)) return 1;
  if (pathname === '/') return 2;
  return /propos|info|equipe|cabinet|qui-sommes|acces/i.test(pathname) ? 3 : 9;
};

export class Archive {
  #chunks = new Map();
  #next = 0;

  constructor({ base = 'https://data.commoncrawl.org/', tables = TABLES, cache, agent, pace = PACE } = {}) {
    Object.assign(this, { base, tables, cache, agent, pace });
  }

  /** Le service nous a-t-il demandé d'arrêter ? */
  get resting() {
    return !!safe(() => Date.now() - Number(fs.readFileSync(path.join(this.cache, 'archives-pause'), 'utf8')) < REST);
  }

  /**
   * Adresses e-mail que ce site a montrées, de l'année la plus récente à la plus ancienne.
   * « keep » choisit celles qui peuvent servir. Pour une page de magasin (« enseigne.fr/vannes »), seules les archives de cette page comptent.
   */
  async emails(address, { names = [], town = '', country = '', keep = (list) => list, signal } = {}) {
    const { hostname, pathname } = new URL(address);
    const host = hostname.replace(/^www\./, '');
    const own = pathname.length > 3 ? (safe(() => decodeURI(pathname)) ?? pathname).replace(/\/$/, '').toLowerCase() : '';
    for (const crawl of Object.keys(this.tables)) {
      const pages = (await this.#pages(crawl, host, signal))
        .filter((p) => p.status === '200' && /html/.test(p.mime ?? '') && Number(p.length) < MAX && (own ? safe(() => decodeURI(new URL(p.url).pathname).toLowerCase().startsWith(own)) : worth(p.url) < 9))
        .sort((a, b) => worth(a.url) - worth(b.url) || a.url.length - b.url.length);
      const seen = new Set();
      for (const p of pages) {
        const path = new URL(p.url).pathname;
        if (seen.has(path)) continue;
        seen.add(path);
        if (seen.size > PAGES || (path === '/' && seen.size > 1 && !own)) break; // l'accueil ne sert qu'à défaut d'une page de contact
        const html = page(await this.#get(p.filename, Number(p.offset), Number(p.offset) + Number(p.length) - 1, signal));
        const x = safe(() => limited(() => extract(tame(html), p.url, { names, town, country, legal: worth(p.url) === 1, close: worth(p.url) === 0 })));
        const emails = keep(x?.emails ?? []); // sinon la page ou l'année suivante
        if (emails.length) return emails;
      }
    }
    return [];
  }

  async #turn(signal) {
    if (this.resting) throw new Error('archives en pause');
    const at = Math.max(Date.now(), this.#next);
    this.#next = at + this.pace;
    if (at > Date.now()) await sleep(at - Date.now(), signal);
    if (this.resting) throw new Error('archives en pause');
  }

  #refused(e) {
    if (/HTTP (403|429|503)/.test(e.message)) {
      safe(() => {
        fs.mkdirSync(this.cache, { recursive: true, mode: 0o700 });
        fs.writeFileSync(path.join(this.cache, 'archives-pause'), String(Date.now()));
      });
    }
    throw e;
  }

  async #get(file, from, to, signal) {
    await this.#turn(signal);
    return getBytes(this.base + file, { range: `${from}-${to}`, signal, tries: 1, timeout: 20_000, headers: { 'User-Agent': this.agent } }).catch((e) => this.#refused(e));
  }

  /** Pages archivées d'un site. L'index est trié, et sa table des matières est livrée avec Knockador : une tranche suffit. */
  async #pages(crawl, host, signal) {
    const home = `cc-index/collections/${crawl}/indexes/`;
    const file = `${home}cluster.idx`;
    const { size, keys } = this.tables[crawl];
    const start = `${surt(host)})/`;
    const stop = `${surt(host)})0`;
    const lo = Math.max(0, keys.findLastIndex((k) => `${k})/` < start));
    const id = `${crawl}@${lo}`;
    const text = this.#chunks.get(id) ?? (await this.#get(file, lo * CHUNK, Math.min(size, (lo + 1) * CHUNK + 4000) - 1, signal)).toString('latin1');
    this.#chunks.delete(id);
    this.#chunks.set(id, text); // le plus récent en dernier
    if (this.#chunks.size > CHUNKS) this.#chunks.delete(this.#chunks.keys().next().value);
    const lines = text.slice(lo ? text.indexOf('\n') + 1 : 0).split('\n').map((l) => l.split('\t')).filter((l) => l.length > 3);
    const first = Math.max(0, lines.findLastIndex(([k]) => k.split(' ')[0] < start));
    const out = [];
    for (const [k, name, from, length] of lines.slice(first, first + 2)) {
      if (k.split(' ')[0] >= stop || !/^cdx-\d+\.gz$/.test(name)) break;
      const block = gunzipSync(await this.#get(home + name, Number(from), Number(from) + Number(length) - 1, signal), { maxOutputLength: 32 << 20 }).toString();
      for (const line of block.split('\n')) if (line.startsWith(start)) out.push(safe(() => JSON.parse(line.slice(line.indexOf(' {"') + 1))));
      await sleep(0, signal);
    }
    return out.filter((p) => p && safe(() => new URL(p.url)));
  }
}

function safe(job) {
  try {
    return job();
  } catch {
    return null;
  }
}

/** Page contenue dans un enregistrement : en-tête de l'archive, en-tête du site, puis le texte. */
function page(record) {
  const b = safe(() => gunzipSync(record, { maxOutputLength: 4 * MAX }));
  if (!b) return '';
  const at = b.indexOf('\r\n\r\n', b.indexOf('\r\n\r\n') + 4) + 4;
  const latin = /charset=["']?(iso-8859|windows-125)/i.test(b.toString('latin1', 0, at + 2000));
  return b.toString(latin ? 'latin1' : 'utf8', at);
}
