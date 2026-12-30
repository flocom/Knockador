// Chaque recherche a deux temps : la liste (bases ouvertes), puis les contacts (visite des sites).
// Deux files, une recherche à la fois dans chacune : une nouvelle liste n'attend pas la lecture des sites de la précédente.
import { add, email, link, modern, phone, platform } from './contact.mjs';
import { getSetting, setSetting, tx } from './db.mjs';
import { mark, merge } from './importer.mjs';
import { distance } from './geo.mjs';
import { addressKey, bySiret, dedupe, join, lenders, oppose, pairs, sameName, words } from './merge.mjs';
import { NEARBY } from './lands.mjs';
import { delivers } from './mail.mjs';
import { flat, kin, nick, plainWords, townOf, towns } from './names.mjs';
import { sleep } from './net.mjs';
import { options, setOptions } from './settings.mjs';
import { alone, trade } from './sources/archive.mjs';
import { matcher } from './sources/directories.mjs';
import { entry } from './sources/regions.mjs';
import { DEEP, FREE, boxOf, discover, gone, guesses, own, proves, renamed, ROLE, tries, visit } from './web.mjs';

// Territoires couverts par le registre français.
const FRANCE = new Set(['FR', 'GP', 'MQ', 'GF', 'RE', 'YT', 'BL', 'MF', 'PM']);
const MAX_LIST = 60_000;
const MAX_SITES = 4000;
const VISITS = 40; // sites lus en même temps, jamais deux pages d'un même site
const MAX_GUESS = 3000; // entreprises sans site connu dont on cherche le site
const GUESSES = 40;
const DIGS = 3; // sites cherchés en même temps dans les archives
const DIG_TIME = 5 * 60_000; // la suite se fait à l'actualisation suivante
const SITE_LIFE = 30 * 24 * 3600_000;
const SHARED = 5; // au-delà, le site est celui d'une enseigne nationale : ses contacts ne sont pas ceux du lieu
const LONE = 40; // pages de magasins lues au plus chez une même enseigne, l'une après l'autre
const DRY = 5; // sans une seule adresse sur ces premières pages, l'enseigne n'en publie pas
const READING = 55_000; // ms pour une lecture demandée d'un clic : au-delà, un proxy couperait la réponse
const SPOT = 60; // mètres, pour une fiche d'une édition passée
const NEAR_REFUSAL = 400; // mètres
const EDGE = 60; // mètres : d'une base à l'autre, le même commerce n'est pas posé au même point ; au bord du cercle, une seule le voit
const STEPS = [100, 200, 300, 500, 750, 1000, 1500, 2000, 3000, 4000, 5000, 7500, 10_000, 15_000, 20_000]; // rayons d'un objectif, en mètres
const CHECKS = 16; // domaines vérifiés en même temps
const CHECK_TIME = 30_000;
const SURE = 0.5; // confiance minimale d'Overture pour un lieu qu'aucune autre source ne connaît

// La même entreprise est cherchée une fois, quel que soit le chemin qui y mène ; avec un nouvel indice, elle l'est encore.
const PROVEN = 5; // avant cette version, un nom trop courant pouvait faire accepter le site d'un confrère
const seekKey = (c, country, hosts, pages = []) => [`?${DEEP}|${guesses(c, country)[0] ?? hosts?.[0] ?? c.key}|${c.postcode}|${c.address}`, renamed(c.oldSite), ...pages].filter(Boolean).join('|');
const hostOf = (url) => new URL(url).hostname.replace(/^www\./, '');
/** Le tri des adresses dépend de l'entreprise : deux commerces sur le même site ont chacun leur entrée. */
const pastKey = (c, address) => `#past|${address}|${flat(c.name)}|${flat(c.aka)}|${townOf(c)}|${alone(c) ? 1 : 0}`;
/** Une page de magasin a sa propre entrée : celle d'une ville ne sert pas pour le magasin d'une autre. */
const pageOf = (url) => hostOf(url) + new URL(url).pathname.replace(/\/$/, '') + new URL(url).search;
const deep = (url) => new URL(url).pathname.length > 4;
/** Adresses rendues pour les magasins de plusieurs pages, ou écrites sur la plupart : celles de l'enseigne, de son groupe ou de la mairie, pas d'un magasin. */
const common = (pages) => {
  // « ?utm_source= » : la même page, notée deux fois.
  const all = [...Map.groupBy(pages.filter(([, x]) => x?.mine || x?.emails?.length), ([page]) => page.replace(/[?&]utm_[^&]*/g, '')).values()].map((l) => [new Set(l.flatMap(([, x]) => Object.values(x.mine ?? {}))), new Set(l.flatMap(([, x]) => [...(x.emails ?? []), ...(x.rest ?? [])]))]);
  return [...new Set(all.flatMap(([mine]) => [...mine]))].filter((e) => all.filter(([mine]) => mine.has(e)).length > 1 || (all.length > 1 && all.filter(([mine, seen]) => mine.has(e) || seen.has(e)).length * 2 > all.length));
};
/** Moins de deux pages de l'enseigne montrent quelque chose : rien à comparer. Une page disparue ou vide ne compte pas. */
const sole = (pages) => new Set(pages.filter(([, x]) => x?.mine || [x?.emails, x?.phones, x?.urls].some((l) => l?.length)).map(([page]) => page.replace(/[?&]utm_[^&]*/g, ''))).size < 2;
/** Plusieurs commerces ont chacun leur page sur ce site. */
const many = (all) => new Set(all.filter((c) => c.website || c.oldSite).map((c) => pageOf(c.website || c.oldSite))).size > 1;

/** Une fiche sans ville emprunte celle de la plus proche qui en a une. */
function around(c, placed) {
  let best;
  let far = Infinity;
  for (const o of placed) {
    const d = (o.lat - c.lat) ** 2 + (o.lon - c.lon) ** 2;
    if (d < far) [best, far] = [o, d];
  }
  return best && distance(c.lat, c.lon, best.lat, best.lon) < 500 ? { postcode: c.postcode || best.postcode, city: c.city || best.city } : {};
}

/** Rayon suivant pour approcher un objectif, 0 s'il n'y en a plus. Le nombre d'entreprises suit la surface ; jamais plus du double d'un coup, pour ne pas chercher bien trop large. */
export function wider(radius, have, goal) {
  const want = radius * Math.min(2, Math.max(1.2, Math.sqrt(goal / Math.max(1, have))));
  return STEPS.findLast((r) => r > radius && r <= want) ?? STEPS.find((r) => r > radius) ?? 0;
}

export class Searches {
  #queue = [];
  #visits = []; // { id, notes }
  #running = null; // { id, stop, count, ratio }
  #visiting = null;
  #wide = new Map(); // élargissements en cours : recherche -> rayon demandé
  #reads = new Map(); // lectures demandées d'un clic
  #retries = new Map(); // nouveaux essais automatiques : recherche -> { n, timer }
  #halt = new AbortController();

  constructor({ db, registry, osm, overture, labels = [], directories = null, services = null, hotels = null, access = null, regions = null, tourism = null, registers = null, areas = null, domains = null, portals = null, foursquare = null, archive = null, banco = null, undeliverable = null, agent, pause = 1000, waits = [10, 30, 60], log = console, web = { visit, gone, discover } }) {
    Object.assign(this, { db, registry, osm, overture, labels, directories, services, hotels, access, regions, tourism, registers, areas, domains, portals, foursquare, archive, banco, undeliverable, agent, pause, waits, log, web });
    db.prepare("UPDATE searches SET status='fini', message='La recherche de contacts a été interrompue par un redémarrage. Actualisez pour la terminer.' WHERE status='contacts'").run();
    db.prepare("UPDATE searches SET status='erreur', message='Recherche interrompue par un redémarrage. Relancez-la.' WHERE status IN ('attente','encours')").run();
    db.prepare("DELETE FROM sites WHERE host LIKE '#archive|%' AND at<?").run(Date.now() - SITE_LIFE);
    this.#tidy();
  }

  /** Les listes faites avant la version 1.7 sont débarrassées de leurs doublons, une seule fois. */
  #tidy() {
    if (getSetting(this.db, 'doublons') === '1') return;
    for (const { id } of this.db.prepare('SELECT id FROM searches').all()) this.#merge(id);
    setSetting(this.db, 'doublons', '1');
  }

  /** Réunit les fiches en double d'une liste enregistrée. */
  #merge(id) {
    const list = this.companies(id);
    const kept = dedupe(list);
    if (kept.length === list.length) return;
    tx(this.db, () => {
      this.#save(id, kept);
      this.db.prepare('UPDATE searches SET total=? WHERE id=?').run(kept.length, id);
    });
  }

  get idle() {
    return !this.#running && !this.#queue.length && !this.#visiting && !this.#visits.length && !this.#reads.size;
  }

  get reading() {
    return this.#reads.size;
  }

  create({ label, lat, lon, country, radius, sections, goal = 0 }) {
    const { lastInsertRowid } = this.db.prepare("INSERT INTO searches(label,lat,lon,country,radius,sections,goal,status,created_at) VALUES(?,?,?,?,?,?,?,'attente',?)")
      .run(label, lat, lon, country.toUpperCase(), radius, sections.join(''), goal, Date.now());
    this.#push(Number(lastInsertRowid));
    return this.get(Number(lastInsertRowid));
  }

  /** Relance une recherche. L'ancienne liste reste lisible jusqu'à l'arrivée de la nouvelle. */
  again(id) {
    if (this.busy(id)) return this.get(id);
    this.#calmly(id);
    this.db.prepare("UPDATE searches SET status='attente', message='' WHERE id=?").run(id);
    this.#push(id);
    return this.get(id);
  }

  /** Une base n'a pas répondu : la recherche repart toute seule un peu plus tard, trois fois au plus. Rend le délai en minutes, 0 s'il n'y a plus d'essai. */
  #retry(id) {
    const n = this.#retries.get(id)?.n ?? 0;
    this.#calmly(id);
    if (n >= this.waits.length || this.#halt.signal.aborted) return 0;
    const timer = setTimeout(() => {
      if (!this.get(id)) return this.#retries.delete(id);
      if (this.busy(id)) return undefined;
      this.again(id);
      this.#retries.set(id, { n: n + 1 });
      return undefined;
    }, this.waits[n] * 60_000);
    timer.unref();
    this.#retries.set(id, { n, timer });
    return this.waits[n];
  }

  /** Programme l'essai suivant et rend la phrase qui l'annonce. */
  #sequel(id) {
    const n = this.#retry(id);
    return n ? ['Nouvel essai automatique dans {n} minutes.', { n }] : ['Actualisez plus tard.'];
  }

  /** Oublie l'essai prévu : la recherche repart déjà, ou n'en a plus besoin. */
  #calmly(id) {
    clearTimeout(this.#retries.get(id)?.timer);
    this.#retries.delete(id);
  }

  /** Change l'objectif d'e-mails ; 0 arrête l'élargissement et garde la liste du dernier rayon terminé. */
  aim(id, goal) {
    this.db.prepare('UPDATE searches SET goal=? WHERE id=?').run(goal, id);
    if (!goal && this.#wide.has(id)) {
      if (this.#running?.id === id) this.#running.stop.abort(new Error('élargissement arrêté'));
      this.#queue = this.#queue.filter((x) => x !== id);
      this.#settle(id, []);
    }
    return this.get(id);
  }

  /** L'élargissement s'arrête là : la liste et le rayon d'avant restent. */
  #settle(id, notes) {
    this.#wide.delete(id);
    const { goal } = this.get(id);
    const have = this.#reached(id);
    notes.push(goal ? ['Objectif non atteint : {n} entreprises avec e-mail sur {goal}. Le rayon n’a pas été élargi davantage.', { n: have, goal }] : ['Élargissement arrêté : {n} entreprises avec e-mail.', { n: have }]);
    this.db.prepare("UPDATE searches SET status='fini', message=? WHERE id=?").run(JSON.stringify(notes), id);
  }

  #reached(id) {
    return this.companies(id).filter((c) => c.emails.length && !c.optout).length;
  }

  busy(id) {
    return ['attente', 'encours', 'contacts'].includes(this.get(id)?.status);
  }

  /** Complète la liste avec les lignes d'un fichier, puis cherche les contacts des nouveaux sites. */
  import(id, rows) {
    const s = this.get(id);
    const { list, completed, added, ignored } = merge(this.companies(id), rows, s);
    if (FRANCE.has(s.country)) oppose(list);
    const data = JSON.stringify(rows);
    const notes = [['Import : {a} complétées, {b} ajoutées, {c} sans correspondance dans cette zone.', { a: completed, b: added, c: ignored }]];
    tx(this.db, () => {
      if (completed + added && !this.db.prepare('SELECT 1 FROM imports WHERE search_id=? AND data=?').get(id, data)) this.db.prepare('INSERT INTO imports(search_id,data) VALUES(?,?)').run(id, data);
      this.#save(id, list);
      this.db.prepare("UPDATE searches SET status='contacts', message=?, total=? WHERE id=?").run(JSON.stringify(notes), list.length, id);
    });
    this.#visit(id, notes, null); // un import ne relance pas la recherche plus loin
    return { completed, added, ignored };
  }

  /** Pendant la recherche des contacts, la liste en cours fait foi : elle serait réécrite par-dessus la base. */
  #list(id) {
    return (this.#visiting?.id === id && this.#visiting.list) || this.companies(id);
  }

  #write(id, c) {
    const { names, ...data } = c;
    this.db.prepare('UPDATE companies SET data=? WHERE search_id=? AND key=?').run(JSON.stringify(data), id, c.key);
  }

  /** Ajoute des contacts vus par l'utilisateur. Ils reviennent à chaque actualisation. Rend la fiche, ou rien si elle n'existe plus. */
  complete(id, key, { emails = [], phones = [], urls = [] }) {
    const { country } = this.get(id);
    const c = this.#list(id).find((x) => x.key === key);
    if (!c) return undefined;
    const x = { emails: emails.map(email).filter(Boolean), phones: phones.map((p) => phone(p, country)).filter(Boolean), urls: urls.map(link).filter(Boolean) };
    if (!x.emails.length && !x.phones.length && !x.urls.length) return null;
    if (x.emails.length) this.#giveBack(c);
    add(c, x, country);
    mark(c, [...x.emails, ...x.phones, ...x.urls]);
    c.sources = [...new Set([...c.sources, 'main'])];
    const row = {
      source: 'main', key, name: c.name, siret: c.siret ?? '', phones: x.phones, emails: x.emails, website: x.urls.find((u) => !platform(u)) ?? '', links: x.urls.filter(platform), address: c.address ?? '', postcode: c.postcode ?? '', city: c.city ?? '', lat: String(c.lat), lon: String(c.lon), activity: c.activity ?? '',
    };
    tx(this.db, () => {
      this.db.prepare('INSERT INTO imports(search_id,data) VALUES(?,?)').run(id, JSON.stringify([row]));
      this.#write(id, c);
    });
    return c;
  }

  /** Retire un contact ajouté à la main. */
  withdraw(id, key, value) {
    const c = this.#list(id).find((x) => x.key === key);
    if (!c) return undefined;
    if (!c.mine?.includes(value)) return c;
    const not = (x) => x !== value;
    Object.assign(c, { emails: c.emails.filter(not), phones: c.phones.filter(not), links: c.links.filter((l) => l.url !== value), website: c.website === value ? '' : c.website, mine: c.mine.filter(not) });
    if (!c.mine.length) c.sources = c.sources.filter((s) => s !== 'main');
    tx(this.db, () => {
      const rows = this.db.prepare("SELECT id, data FROM imports WHERE search_id=? AND data LIKE '[{\"source\":\"main\"%'").all(id).map(({ id: n, data }) => ({ n, r: JSON.parse(data)[0] }))
        .filter(({ r }) => [...r.phones, ...r.emails, ...r.links, r.website].some((v) => v === value || email(v) === value || link(v) === value));
      const is = (r, x) => r.key === x.key || r.name === x.name;
      let own = rows.filter(({ r }) => is(r, c));
      // Un élargissement peut avoir réuni la fiche à une autre : son nom et sa clé changent, pas l'endroit. L'ajout fait à une voisine reste.
      if (!own.length) {
        const far = ({ r }) => distance(c.lat, c.lon, Number(r.lat), Number(r.lon));
        own = rows.filter((x) => far(x) <= 150 && !this.#list(id).some((o) => o.key !== key && is(x.r, o))).sort((a, b) => far(a) - far(b)).slice(0, 1);
      }
      for (const { n, r } of own) {
        for (const k of ['phones', 'emails', 'links']) r[k] = r[k].filter(not);
        if (r.website === value) r.website = '';
        if (r.website || r.phones.length + r.emails.length + r.links.length) this.db.prepare('UPDATE imports SET data=? WHERE id=?').run(JSON.stringify([r]), n);
        else this.db.prepare('DELETE FROM imports WHERE id=?').run(n);
      }
      this.#write(id, c);
    });
    return c;
  }

  /** L'adresse empruntée à une voisine ne sert plus. */
  #giveBack(c) {
    if (!c.via) return;
    c.emails = c.emails.filter((e) => !c.via.emails.includes(e));
    delete c.via;
  }

  /** Lit tout de suite ce qui est public sur une seule entreprise. Rend { company, found, notes }, ou rien si elle n'existe plus. */
  read(id, key) {
    const name = `${id}|${key}`;
    if (!this.#reads.has(name)) this.#reads.set(name, this.#read(id, key).finally(() => this.#reads.delete(name)));
    return this.#reads.get(name);
  }

  async #read(id, key) {
    const { country } = this.get(id);
    const list = this.#list(id);
    const live = list.find((x) => x.key === key);
    if (!live || live.optout) return undefined;
    // La lecture dure : elle travaille sur une copie, reportée à la fin sur la fiche du moment.
    const c = structuredClone(live);
    this.#giveBack(c);
    const limit = AbortSignal.timeout(READING);
    const signal = AbortSignal.any([limit, this.#halt.signal]);
    const notes = [];
    try {
      await this.#dig(c, list, country, signal, notes);
    } catch (e) {
      this.#halt.signal.throwIfAborted();
      if (!limit.aborted) throw e;
      notes.push(['La lecture prend trop de temps : elle s’est arrêtée avant la fin.']);
    }
    for (const e of this.undeliverable ? c.emails : []) if (!live.emails.includes(e) && (await this.undeliverable(e))) c.emails = c.emails.filter((x) => x !== e);
    if (!this.get(id)) return undefined;
    const now = this.#list(id).find((x) => x.key === key);
    if (!now) return undefined;
    if (c.emails.length) this.#giveBack(now);
    const values = (x) => [...x.emails, ...x.phones, x.website, x.form, ...x.links.map((l) => l.url)].filter(Boolean);
    const before = new Set(values(now));
    if (c.oldSite && now.website === c.oldSite) Object.assign(now, { oldSite: c.oldSite, website: '', lost: c.lost });
    if (renamed(now.website) && c.website && c.website !== now.website) now.website = ''; // le même site, à sa nouvelle adresse
    add(now, { emails: c.emails, phones: c.phones, urls: [c.website, ...c.links.map((l) => l.url)], form: c.form }, country);
    if (now.website && now.website !== now.oldSite) {
      delete now.oldSite;
      delete now.lost;
    }
    this.#write(id, now);
    return { company: now, found: values(now).filter((v) => !before.has(v)), notes };
  }

  /** Adresses que ce site montrait les années passées, sans celles de personnes. */
  #past(c, address, country, signal) {
    return this.archive.emails(address, { names: [c.name, c.aka].filter(Boolean), town: towns(c), country, keep: (l) => trade(c, l), signal }).then((l) => trade(c, l));
  }

  /** Le site connu, sinon celui qui se cherche, puis les archives. */
  async #dig(c, list, country, signal, notes) {
    const keep = (key, value) => this.db.prepare('INSERT OR REPLACE INTO sites VALUES(?,?,?)').run(key, Date.now(), JSON.stringify(value));
    let late = false;
    /** Noms de site qui ressemblent au sien. */
    const names = async () => {
      if (!this.domains || !FRANCE.has(country)) return [];
      const wait = AbortSignal.any([signal, AbortSignal.timeout(20_000)]);
      const hosts = await this.domains.match([c], wait).then((r) => ((late = r.late || wait.aborted), r.found.get(c) ?? []), () => ((late = true), []));
      signal.throwIfAborted();
      return hosts;
    };
    let shut = false;
    if (c.website) {
      const host = hostOf(c.website);
      const same = list.filter((x) => x.website && hostOf(x.website) === host);
      const lone = same.length > SHARED;
      if (lone && !(deep(c.website) && same.filter((x) => pageOf(x.website) === pageOf(c.website)).length <= SHARED)) {
        shut = true;
        notes.push(['Son site est celui d’une enseigne nationale : ses contacts ne sont pas ceux de ce lieu.']);
      } else {
        const found = await this.#site(c, country, signal, true, list.filter((x) => x.website && pageOf(x.website) === pageOf(c.website)), lone); // l'entrée gardée sert à toutes les fiches de la page
        signal.throwIfAborted();
        if (lone) shut = true;
        if (found) keep(pageOf(c.website), found);
        if (lone && found) {
          const old = this.db.prepare('SELECT data FROM sites WHERE host=? AND at>?');
          const pages = [...new Set(same.map((x) => pageOf(x.website)))].map((p) => [p, JSON.parse(old.get(p, Date.now() - SITE_LIFE)?.data ?? 'null')]);
          Object.assign(found, { common: common(pages), sole: sole(pages) });
        }
        if (!found) notes.push(['Son site ne répond pas pour l’instant.']);
        else if (found.dead) {
          Object.assign(c, { oldSite: c.website, website: '', lost: !!found.lost });
          notes.push(['Son site n’existe plus.']);
        } else if (found.closed) {
          shut = true;
          notes.push(['Son site refuse la lecture automatique : ouvrez-le et copiez son texte ci-dessous.']);
        } else {
          if (found.moved && (!found.only || found.only.keys.includes(c.key))) Object.assign(c, { website: found.moved });
          add(c, own(c, { ...found, many: many(same) }, country), country);
          notes.push([c.emails.length ? 'Son site a été relu.' : 'Son site a été relu : il n’affiche aucun e-mail.']);
        }
      }
    }
    if (!c.website) {
      const hosts = await names();
      const found = await this.web.discover(c.postcode && c.city ? c : { ...c, ...around(c, list.filter((x) => x.postcode && x.city)) }, { agent: this.agent, signal, country, hosts, sure: !!c.lost });
      signal.throwIfAborted();
      if (found !== undefined) keep(seekKey(c, country, hosts), found);
      if (found) {
        add(c, own({ ...c, website: found.site }, { ...found, urls: [found.site, ...found.urls] }, country), country);
        notes.push(['Son site a été trouvé.']);
      } else notes.push(['Aucun site à son nom n’a été trouvé.']);
    }
    if (c.website && !c.emails.length && !shut && !c.network) await this.#beyond(c, country, signal, { hosts: await names(), placed: list.filter((x) => x.postcode && x.city), late });
    const address = c.website || c.oldSite;
    if (c.emails.length || !address || shut || !this.archive || this.archive.resting) return;
    const emails = await this.#past(c, address, country, signal).catch((e) => {
      signal.throwIfAborted();
      this.log.error(`Archives du web : ${e.message}`);
      return null;
    });
    if (!emails) return;
    keep(pastKey(c, address), emails);
    const alive = [];
    for (const e of own({ ...c, website: address }, { emails }, country).emails) if (await delivers(e)) alive.push(e);
    notes.push([add(c, { emails: alive.slice(0, 3) }, country) ? 'Son e-mail vient des archives du web : il peut être ancien.' : 'Rien non plus dans les archives du web.']);
  }

  #save(id, list) {
    this.db.prepare('DELETE FROM companies WHERE search_id=?').run(id);
    const put = this.db.prepare('INSERT OR REPLACE INTO companies VALUES(?,?,?,?)');
    for (const { names, ...c } of list) put.run(id, c.key, c.distance, JSON.stringify(c));
  }

  remove(id) {
    this.#calmly(id);
    this.#queue = this.#queue.filter((x) => x !== id);
    this.#visits = this.#visits.filter((v) => v.id !== id);
    this.#wide.delete(id);
    for (const run of [this.#running, this.#visiting]) if (run?.id === id) run.stop.abort(new Error('supprimée'));
    this.db.prepare('DELETE FROM searches WHERE id=?').run(id);
  }

  list() {
    return this.db.prepare('SELECT * FROM searches ORDER BY id DESC LIMIT 200').all().map((r) => this.#view(r));
  }

  get(id) {
    const r = this.db.prepare('SELECT * FROM searches WHERE id=?').get(id);
    return r && this.#view(r);
  }

  companies(id) {
    return this.db.prepare('SELECT data FROM companies WHERE search_id=? ORDER BY distance, key').all(id).map((r) => modern(JSON.parse(r.data)));
  }

  get settings() {
    return { options: options(this.db), sites: this.db.prepare("SELECT count(*) n FROM sites WHERE host NOT LIKE '?%' AND host NOT LIKE '#%' AND host NOT LIKE '>%'").get().n };
  }

  configure(values) {
    setOptions(this.db, values);
    return this.settings;
  }

  /** Oublie les sites déjà lus : la prochaine actualisation les relit. */
  forget() {
    this.db.exec('DELETE FROM sites');
    return this.settings;
  }

  stop() {
    for (const id of [...this.#retries.keys()]) this.#calmly(id);
    this.#queue = [];
    this.#visits = [];
    this.#halt.abort(new Error('arrêt'));
    for (const run of [this.#running, this.#visiting]) run?.stop.abort(new Error('arrêt'));
  }

  #view(r) {
    const live = [this.#running, this.#visiting].find((x) => x?.id === r.id);
    return {
      id: r.id, label: r.label, lat: r.lat, lon: r.lon, country: r.country, radius: r.radius, sections: [...r.sections], goal: r.goal, status: r.status,
      message: r.message.startsWith('[') ? JSON.parse(r.message) : r.message, total: r.total, createdAt: r.created_at, finishedAt: r.finished_at, later: !!this.#retries.get(r.id)?.timer, found: live?.count ?? 0, ratio: live?.ratio ?? 0, sites: live?.total ?? 0,
    };
  }

  #push(id) {
    this.#queue.push(id);
    if (!this.#running) this.#next();
  }

  /** « full » : la zone est déjà trop grande, ou une base manque ; l'élargir n'apporterait rien. null : pas d'objectif à suivre. */
  #visit(id, notes, full, had = 0, before = null, hurt = false, down = false) { // down : une base de cartes ou le registre n'a pas répondu
    this.#visits.push({ id, notes, full, had, before, hurt, down });
    if (!this.#visiting) this.#nextVisit();
  }

  #failed(id, run, e) {
    if (run.stop.signal.aborted) return;
    this.log.error(`Recherche ${id} : ${e.message}`);
    this.db.prepare("UPDATE searches SET status='erreur', message=? WHERE id=?").run(JSON.stringify([['La recherche a échoué : {e}.', { e: e.message }], this.#sequel(id)]), id);
  }

  async #next() {
    const id = this.#queue.shift();
    if (id === undefined) return;
    const run = (this.#running = { id, stop: new AbortController(), count: 0, ratio: 0 });
    const wide = this.#wide.get(id);
    try {
      this.db.prepare("UPDATE searches SET status='encours' WHERE id=?").run(id);
      const s = this.get(id);
      const radius = wide ?? s.radius;
      const { list, notes, full, down, silent } = await this.#collect({ ...s, radius }, run);
      run.stop.signal.throwIfAborted();
      // Un tour plus large ne remplace la liste que s'il est complet. Les deux ne se mélangent pas : une fiche absorbée par une autre,
      // ou qui refuse la prospection, reviendrait.
      if (wide && down.length) return this.#settle(id, [['La recherche plus large n’a pas abouti, sans réponse de : {sources}.', { sources: down }], ...(silent ? [this.#sequel(id)] : [])]);
      if (wide && full) return this.#settle(id, [['Plus loin, la zone est trop dense pour être lue en entier.']]);
      const had = wide ? this.#reached(id) : 0;
      const before = new Map(this.companies(id).filter((c) => c.emails.length && !c.via).map((c) => [c.key, c]));
      tx(this.db, () => {
        this.#save(id, list);
        this.db.prepare("UPDATE searches SET status='contacts', radius=?, message=?, total=?, finished_at=? WHERE id=?").run(radius, JSON.stringify(notes), list.length, Date.now(), id);
      });
      this.#wide.delete(id);
      this.#visit(id, notes, full, had, before, down.length > 0, silent);
    } catch (e) {
      if (!wide || run.stop.signal.aborted) this.#failed(id, run, e);
      else {
        this.log.error(`Recherche ${id}, à ${wide} m : ${e.message}`);
        this.#settle(id, [['La recherche plus large a échoué : {e}.', { e: e.message }]]);
      }
    } finally {
      this.#running = null;
      this.#next();
    }
  }

  async #nextVisit() {
    if (!this.#visits.length) return;
    // La plus petite liste d'abord : elle n'attend pas des centaines de sites.
    const size = (v) => this.get(v.id)?.total ?? 0;
    const job = this.#visits.reduce((a, b) => (size(b) < size(a) ? b : a));
    this.#visits.splice(this.#visits.indexOf(job), 1);
    const { id, notes, full, had, before, hurt, down } = job;
    const run = (this.#visiting = { id, stop: new AbortController(), count: 0, ratio: 0 });
    try {
      run.list = this.companies(id);
      const { missed, unsought, late } = await this.#contacts(id, run.list, run, before, hurt);
      this.#merge(id); // les contacts lus sur les sites révèlent d'autres doublons
      if (late) notes.push(['Des annuaires se téléchargent encore : ils donneront plus d’e-mails.']);
      if (unsought) notes.push(['Le site de {n} entreprises plus éloignées n’a pas été cherché : réduisez le rayon pour l’avoir.', { n: unsought }]);
      if (missed) notes.push(['{n} sites plus éloignés n’ont pas été visités : réduisez le rayon pour les lire.', { n: missed }]);
      if (full !== null && this.#widen(id, notes, full || late || missed > 0, had)) return;
      if (full !== null) {
        if (late || down) notes.push(this.#sequel(id));
        else this.#calmly(id);
      }
      this.db.prepare("UPDATE searches SET status='fini', message=?, finished_at=? WHERE id=?").run(JSON.stringify(notes), Date.now(), id);
    } catch (e) {
      this.#failed(id, run, e);
    } finally {
      this.#visiting = null;
      this.#nextVisit();
    }
  }

  /** Objectif d'e-mails : relance la recherche plus loin s'il n'est pas atteint. « had » : ce qu'avait trouvé le tour précédent. Rend vrai si elle repart. */
  #widen(id, notes, full, had) {
    const { goal, radius } = this.get(id);
    if (!goal) return false;
    const have = this.#reached(id);
    // Moins d'e-mails en cherchant plus large : une base n'a pas répondu. Aller plus loin ne ferait qu'empirer.
    if (have < goal && have < had) notes.push(['La recherche plus large a trouvé moins d’e-mails ({n} au lieu de {had}) : une base n’a sans doute pas répondu. Actualisez plus tard.', { n: have, had }]);
    const next = have < goal && have >= had && !full && wider(radius, have, goal);
    if (!next) {
      notes.push(have < goal ? ['Objectif non atteint : {n} entreprises avec e-mail sur {goal}. Le rayon n’a pas été élargi davantage.', { n: have, goal }] : ['Objectif atteint : {n} entreprises avec e-mail.', { n: have }]);
      return false;
    }
    const note = ['Objectif : {n} entreprises avec e-mail sur {goal}. Le rayon passe à {km} km.', { n: have, goal, km: next / 1000 }];
    this.db.prepare("UPDATE searches SET status='attente', message=? WHERE id=?").run(JSON.stringify([note]), id);
    this.#wide.set(id, next);
    this.#push(id);
    return true;
  }

  async #collect(s, run) {
    const { signal } = run.stop;
    const ask = { lat: s.lat, lon: s.lon, radius: s.radius, sections: s.sections, country: s.country, signal };
    const wide = { ...ask, margin: EDGE };
    const inside = (o) => !(o.distance > s.radius);
    const use = options(this.db);
    const france = FRANCE.has(s.country);
    const notes = [];
    const safe = (promise, name) => promise.then((value) => value, (e) => {
      signal.throwIfAborted();
      this.log.error(`${name} : ${e.message}`);
      return { error: e };
    });
    const [registry, osm, overture, regions, areas, ...labels] = await Promise.all([
      france && use.registre ? safe(this.registry.search({ ...ask, radius: s.radius + EDGE, onProgress: (n, ratio) => Object.assign(run, { count: n, ratio }) }), 'Registre français') : null,
      use.osm ? safe(this.osm.search(wide), 'OpenStreetMap') : null,
      use.overture ? safe(this.overture.search(wide), 'Overture Maps') : null,
      this.regions && france && use.annuaires ? safe(this.regions.search(ask), 'Données régionales') : null,
      this.areas && use.annuaires ? safe(this.areas.search({ ...ask, country: france ? 'FR' : s.country }), 'Listes officielles') : null,
      ...(france && use.annuaires ? this.labels.map((l) => safe(l.contacts(ask), l.constructor.name)) : []),
    ]);
    signal.throwIfAborted();
    const down = [[registry, 'registre français'], [osm, 'OpenStreetMap'], [overture, 'Overture Maps']].filter(([r]) => r?.error).map(([, n]) => n);
    const asked = [registry, osm, overture].filter(Boolean);
    if (!asked.length) notes.push(['Aucune base n’est activée pour ce lieu : voyez les réglages.']);
    else if (asked.every((r) => r.error)) throw asked[0].error;
    const quiet = [regions, ...labels].some((r) => r?.error);
    if (down.length) notes.push(['Sans réponse : {sources}. La liste est moins complète.', { sources: down }]);
    const partial = [registry, osm, overture].some((r) => r?.partial);
    if (partial) notes.push(['Zone trop dense : la liste est incomplète. Réduisez le rayon ou choisissez une activité.']);

    // Juste après le bord du cercle, le registre ne sert qu'à connaître les oppositions : ailleurs, le même commerce est peut-être posé en deçà.
    const beyond = (registry?.companies ?? []).filter((c) => c.optout && !inside(c));
    // Registre en panne : les oppositions connues la fois d'avant valent toujours, et une ligne jamais vue ne peut pas être vérifiée.
    const blind = !!registry?.error;
    const last = blind ? this.companies(s.id) : [];
    beyond.push(...last.filter((c) => c.optout));
    const seen = new Set(last.filter((c) => !c.optout).map((c) => c.key));
    let list = (registry?.companies ?? []).filter(inside);
    for (const l of labels) if (Array.isArray(l)) bySiret(list, l);
    list = join(list, osm?.companies ?? [], inside);
    list = dedupe(join(list, overture?.companies ?? [], (o) => o.sure >= SURE && inside(o)));
    // Une liste en panne ou encore en route : ce qu'elle avait ajouté la fois d'avant repasse par les mêmes contrôles que ses lignes.
    const missing = [regions, areas].some((r) => r?.error || r?.broken || r?.late);
    const past = missing ? this.companies(s.id).filter((c) => c.key.startsWith('reg-')).map((c) => ({ ...c, emails: c.via ? [] : c.emails.filter((e) => !c.mine?.includes(e)), phones: c.phones.filter((p) => !c.mine?.includes(p)), website: c.mine?.includes(c.website) ? '' : c.website, country: france ? 'FR' : s.country })) : [];
    const local = [regions, areas, past].filter(Array.isArray).flat();
    if (local.length) {
      const against = [...list.filter((c) => c.optout), ...beyond];
      const known = new Set([...pairs(list, Array.isArray(regions) ? regions : [], false, true), ...pairs(list, local, true, true), ...pairs(against, local, false, true)].map(([, r]) => r));
      // Autre nom, mais le téléphone ou l'adresse d'une entreprise qui refuse la prospection : peut-être son enseigne.
      const spot = (o) => addressKey({ ...o, address: o.address.replace(/[\s,]+\d{5}\b.*$/s, '') }); // sans code postal ni ville
      const refused = (o) => against.some((c) => distance(c.lat, c.lon, o.lat, o.lon) <= NEAR_REFUSAL && (c.phones.some((p) => o.phones.includes(p)) || (spot(o) && spot(o) === spot(c))));
      const fresh = local.filter((r) => !known.has(r) && r.section && (!s.sections.length || s.sections.includes(r.section)) && (r.phones.length || r.emails.length || r.website)).map((r) => entry(r, s)).filter((o) => o.distance <= s.radius && !refused(o) && (!blind || seen.has(o.key)));
      list = dedupe([...list, ...fresh]); // une adresse ou un téléphone en commun ne suffit pas pour donner l'e-mail d'une ligne à un voisin
    }
    for (const r of this.db.prepare('SELECT data FROM imports WHERE search_id=? ORDER BY id').all(s.id)) list = merge(list, JSON.parse(r.data), s).list;
    list.sort((a, b) => a.distance - b.distance);
    const full = partial || !asked.length || down.length > 0 || list.length > MAX_LIST;
    if (list.length > MAX_LIST) {
      list.length = MAX_LIST;
      notes.push(['Seules les {n} plus proches sont gardées.', { n: MAX_LIST }]);
    }
    if (france) oppose([...list, ...beyond]);
    for (const c of list) delete c.sure;
    return { list, notes, full, silent: down.length > 0, down: down.length || !quiet ? down : ['annuaires'] };
  }

  /** Visite les sites connus, puis cherche celui des entreprises qui n'en ont pas. Rend ce qui a été laissé de côté. */
  async #contacts(id, list, run, before = null, hurt = false) { // hurt : une base n'a pas répondu
    const silent = new Set(); // entreprises dont le site n'a pas répondu
    const { signal } = run.stop;
    const use = options(this.db);
    const { country, sections, lat, lon, radius } = this.get(id);
    const france = FRANCE.has(country);
    const lacking = (c) => !c.emails.length;
    const postcodes = new Set(list.map((c) => c.postcode).filter(Boolean));
    const calm = (promise, name, empty) => Promise.resolve(promise).catch((e) => {
      signal.throwIfAborted();
      this.log.error(`${name} : ${e.message}`);
      hurt = true;
      return empty;
    });
    const write = (c) => this.#write(id, c);
    // Les adresses empruntées à une voisine se recalculent à la fin.
    for (const c of list) {
      if (!c.via) continue;
      this.#giveBack(c);
      write(c);
    }
    // Ce que l'utilisateur a ajouté ou importé n'est jamais retiré.
    const given = new Set(this.db.prepare('SELECT data FROM imports WHERE search_id=?').all(id).flatMap((r) => JSON.parse(r.data)).flatMap((r) => r.emails.map(email)));
    /** Retire les adresses où plus rien n'arrive : l'entreprise peut alors en recevoir une bonne. */
    const sweep = async () => {
      if (!this.undeliverable) return;
      const queue = list.filter((c) => c.emails.some((e) => !given.has(e)));
      const until = Date.now() + CHECK_TIME;
      await Promise.all(Array.from({ length: CHECKS }, async () => {
        for (let c; Date.now() < until && (c = queue.shift()); ) {
          const lost = new Set();
          for (const e of c.emails) if (!given.has(e) && (await this.undeliverable(e))) lost.add(e);
          signal.throwIfAborted();
          for (const e of c.mine ?? []) lost.delete(e); // ajoutée à la main pendant la lecture
          if (!lost.size) continue;
          c.emails = c.emails.filter((e) => !lost.has(e));
          write(c);
        }
      }));
    };
    await sweep();
    if (this.hotels && france && use.annuaires && (!sections.length || sections.includes('I'))) {
      const beds = list.filter((c) => !c.website && (c.section === 'I' || /^55/.test(c.naf)));
      for (const h of beds.length ? await calm(this.hotels.contacts({ postcodes, signal }), 'Hôtels classés', []) : []) {
        const same = beds.filter((c) => c.postcode === h.postcode && [c.name, c.legal, c.aka].some((n) => n && sameName(words(n), words(h.name))));
        if (same.length === 1 && add(same[0], { urls: [h.url] }, country)) write(same[0]);
      }
    }
    if (this.access && france && use.annuaires) {
      for (const [c, o] of pairs(list, await calm(this.access.search({ lat, lon, radius, signal }), 'Acceslibre', []))) if (!c.website && add(c, { urls: [o.website] }, country)) write(c);
    }
    const complete = async (found, source) => {
      const good = new Set();
      await Promise.all(found.flatMap(([c, o]) => (lacking(c) ? o.emails : [])).map(async (e) => !ROLE.test(e) && (await delivers(e)) && good.add(e)));
      signal.throwIfAborted();
      for (const [c, o] of found) {
        if (!add(c, { emails: lacking(c) ? o.emails.filter((e) => good.has(e)) : [], phones: c.phones.length ? [] : o.phones, urls: [o.website, ...o.links.map((l) => l.url)] }, country)) continue;
        c.sources = [...new Set([...c.sources, source])];
        write(c);
      }
    };
    if (this.regions && france && use.annuaires) await complete(pairs(list, await calm(this.regions.search({ lat, lon, radius, signal }), 'Données régionales', [])), 'region');
    let slow = false; // des listes officielles se téléchargent encore
    const official = async () => {
      if (!this.areas || !use.annuaires) return;
      const rows = await calm(this.areas.search({ lat, lon, radius, country: france ? 'FR' : country, signal }), 'Listes officielles', []);
      if (rows.broken) hurt = true;
      if (rows.late) slow = true;
      await complete(pairs(list, rows, true), 'region');
    };
    await official();
    if (this.overture.before && use.overture) {
      // Une fiche retirée depuis ne complète que le commerce qu'elle décrivait : même nom au même endroit, ou même téléphone et noms qui se recoupent (la ville ne compte pas).
      const usual = new Set(plainWords('XX'));
      const same = ([c, o]) => {
        const [his, town] = [words(o.name), new Set(townOf(c).split(' '))];
        const all = [c.name, c.aka].filter(Boolean).map((n) => words(n));
        const bare = (l) => l.filter((w) => !town.has(w)).join(' ');
        if (distance(c.lat, c.lon, o.lat, o.lon) <= SPOT && all.some((n) => n.join(' ') === his.join(' ') || (bare(n) === bare(his) && bare(n).split(' ').some((w) => w && !usual.has(w))))) return true;
        return c.phones.some((p) => o.phones.includes(p)) && all.some((n) => sameName(n, his) && bare(n) && bare(his));
      };
      await complete(pairs(list, await calm(this.overture.before({ lat, lon, radius, margin: EDGE, signal }), 'Overture, édition précédente', [])).filter(same), 'overture');
    }
    if (this.foursquare && use.foursquare) await complete(pairs(list, await calm(this.foursquare.search({ lat, lon, radius, signal }), 'Foursquare', [])), 'foursquare');
    const pages = new Map();
    if (this.banco && france && use.annuaires) {
      const want = list.filter((c) => lacking(c) && !c.optout && c.sources.join() !== 'registre');
      const siren = (c) => (/^\d{14}$/.test(c.siret) ? c.siret.slice(0, 9) : '');
      const { sirens, phones } = await calm(this.banco.search({ sirens: [...new Set(want.map(siren).filter(Boolean))], phones: want.flatMap((c) => c.phones), signal }), 'Base des commerces', { sirens: new Map(), phones: new Map() });
      const taken = new Set(list.filter((c) => c.website).map((c) => hostOf(c.website)));
      const here = (c) => (r) => flat(r.town) === townOf(c);
      for (const c of want) {
        // Dans la même ville seulement : ailleurs, ce sont les contacts d'un autre établissement. Une adresse avec un chemin est souvent la page d'un portail.
        const near = [...(sirens.get(siren(c)) ?? []), ...c.phones.flatMap((p) => phones.get(p) ?? [])].filter(here(c));
        for (const { siret, email: e } of near) if (lacking(c) && e && siren(c) && siret.startsWith(siren(c)) && !ROLE.test(e) && (await delivers(e)) && add(c, { emails: [e] }, country)) write(c);
        const urls = near.map((r) => link(r.website)).filter((u) => u && new URL(u).pathname === '/' && !platform(u) && !taken.has(hostOf(u)));
        if (urls.length) pages.set(c, [...new Set(urls)].slice(0, 2));
      }
      signal.throwIfAborted();
    }
    const hosts = new Map();
    for (const c of list) {
      if (!c.website) continue;
      const host = new URL(c.website).hostname.replace(/^www\./, '');
      if (!hosts.has(host)) hosts.set(host, []);
      hosts.get(host).push(c);
    }
    const todo = (use.sites ? [...hosts] : []).filter(([, all]) => all.length <= SHARED && all.some((c) => !c.emails.length || !c.phones.length));
    // Plusieurs commerces chez le même hébergeur de pages : chacun a la sienne.
    for (const [i, [, all]] of [...todo.entries()].reverse()) todo.splice(i, 1, ...Map.groupBy(all, (c) => pageOf(c.website)));
    // Une enseigne nationale : seulement la page de chaque magasin, pour l'adresse écrite à côté de son téléphone ou au nom de sa ville.
    const chains = (use.sites ? [...hosts.values()] : []).filter((all) => all.length > SHARED).map((all) => {
      const each = [...Map.groupBy(all.filter((c) => deep(c.website)), (c) => pageOf(c.website))].filter(([, same]) => same.length <= SHARED);
      const pages = each.filter(([, same]) => same.some((c) => lacking(c) && !c.optout)).slice(0, LONE);
      if (pages.length === 1) pages.push(...each.filter((x) => x !== pages[0]).slice(0, 1)); // une seconde page montre ce qui est commun à toute l'enseigne
      return { all, pages };
    }).filter((l) => l.pages.length);
    const missed = Math.max(0, todo.length - MAX_SITES);
    todo.length = Math.min(todo.length, MAX_SITES);
    const blank = () => list.filter((c) => use.trouver && !c.website && !c.emails.length && !c.optout);
    // Un site connu mais sans e-mail : souvent celui d'une marque, un nom revendu, ou l'ancien site.
    const mute = (c) => use.trouver && use.sites && c.website && lacking(c) && !c.optout && !c.network && !(hosts.get(hostOf(c.website))?.length > SHARED);
    // Au registre seul, la plupart sont des sociétés sans activité publique : on ne cherche que celles qui ont une enseigne, des salariés ou un nom de domaine à leur nom.
    const lively = (c) => pages.has(c) || (c.sources.join() !== 'registre' || c.aka || (c.headcount && c.headcount !== 'Aucun salarié')) && guesses(c, country).length;
    // La liste des noms de domaine se lit, ou se télécharge, pendant que les sites connus sont visités.
    const none = { found: new Map(), late: false };
    const matching = this.domains && france ? calm(this.domains.match([...blank(), ...list.filter(mute)], signal, new Set([...blank(), ...list.filter(mute)].flatMap((c) => tries(c, country)).filter((h) => h.endsWith('.fr')))), 'Noms de domaine', none) : Promise.resolve(none);
    matching.catch(() => {});
    let domains = none.found;
    let seek = blank().filter(lively);
    let total = todo.length + chains.flatMap((l) => l.pages).length + Math.min(seek.length, MAX_GUESS);
    let done = 0;
    const known = this.db.prepare('SELECT data FROM sites WHERE host=? AND at>?');
    const keep = this.db.prepare('INSERT OR REPLACE INTO sites VALUES(?,?,?)');
    const step = () => {
      done++;
      Object.assign(run, { count: done, total, ratio: done / total });
    };
    const placed = list.filter((c) => c.postcode && c.city);
    const again = []; // sites en panne passagère : un second essai à la fin
    /** Une fiche ou un site imprévu n'arrête pas toute la recherche. */
    const careful = async (name, job) => {
      try {
        await job();
      } catch (e) {
        signal.throwIfAborted();
        if (!(e instanceof TypeError || e instanceof RangeError)) throw e;
        this.log.error(`${name} : ${e.stack}`);
      }
    };
    const read = async (queue, last) => {
      for (let job; (job = queue.shift()); last || step()) await careful(job[0], () => readOne(job, last));
    };
    const readOne = async (job, last) => {
      const [host, all] = job;
      const old = JSON.parse(known.get(host, Date.now() - SITE_LIFE)?.data ?? 'null');
      const fresh = old && !old.lone && (old.deep >= DEEP || old.dead || (old.emails.length && !old.spare)) && !(old.only && all.some((c) => lacking(c) && !old.only.keys.includes(c.key))) && !(old.chain && all.some((c) => old.chain.some((e) => boxOf(e, [...towns(c), ...nick(c)]) && !old.emails.includes(e)))); // les versions d'avant lisaient moins bien
      const found = fresh ? old : await this.#site(all[0], country, signal, last, all.map((c) => (c.city ? c : { ...c, ...around(c, placed) })));
      signal.throwIfAborted();
      if (!last && (!found || (found.deep === 0 && !found.emails.length))) again.push(job);
      if (found && all[0].website && pageOf(all[0].website) !== host) found.moved = all[0].website; // second essai, déjà à la nouvelle adresse
      if (last && (!found || (found.deep === 0 && !found.emails.length))) for (const c of all) silent.add(c);
      if (!fresh && found) keep.run(host, Date.now(), JSON.stringify(found));
      const beside = !!all[0].website && many(hosts.get(hostOf(all[0].website)) ?? all);
      for (const c of found ? all : []) {
        if (found.dead) {
          Object.assign(c, { oldSite: c.website, website: '', lost: !!found.lost });
        } else {
          if (found.moved && (!found.only || found.only.keys.includes(c.key))) c.website = found.moved;
          if (!add(c, own(c.city ? c : { ...c, ...around(c, placed) }, { ...found, many: beside }, country), country) && !found.moved) continue;
        }
        write(c);
      }
    };
    /** Les pages d'une même enseigne, l'une après l'autre ; au premier refus, ou si les premières ne montrent aucune adresse, les suivantes ne sont pas demandées. */
    const branches = async () => {
      for (let chain; (chain = chains.shift()); ) {
        const { all: shops, pages } = chain;
        // Ce qui a déjà été lu compte aussi : un refus ou des pages vides ne s'oublient pas d'une actualisation à l'autre.
        const read = new Map();
        for (const page of new Set(shops.filter((c) => c.website).map((c) => pageOf(c.website)))) {
          const old = JSON.parse(known.get(page, Date.now() - SITE_LIFE)?.data ?? 'null');
          if (old?.deep >= DEEP) read.set(page, old);
        }
        let shut = [...read.values()].some((x) => x.closed);
        let down = false; // le site ne répond pas
        const got = [];
        const theirs = () => {
          const seen = [...read];
          const about = { lone: true, common: common(seen), sole: sole(seen) };
          return got.flatMap(([found, all]) => all.map((c) => [c, own(c, { ...found, ...about }, country).emails])).filter(([, l]) => l.length);
        };
        for (const [page, all] of pages) {
          let found = read.get(page);
          if (!found && !shut) {
            found = await this.#site(all[0], country, signal, false, all, true);
            signal.throwIfAborted();
            if (found) {
              keep.run(page, Date.now(), JSON.stringify(found));
              read.set(page, found);
            } else down = true;
            shut = !found || !!found.closed;
            await sleep(this.pause, signal);
          }
          if (found && !found.dead) got.push([found, all]);
          if (!found && down) for (const c of all) silent.add(c);
          if (got.length >= DRY && !theirs().length) shut = true;
          step();
        }
        // À la fin seulement : une adresse commune à plusieurs magasins ne se voit qu'après avoir lu leurs pages.
        for (const [c, emails] of theirs()) if (lacking(c) && add(c, { emails }, country)) write(c);
      }
    };
    const find = async () => {
      for (let c; (c = seek.shift()); step()) {
        if (c.emails.length || c.website) continue;
        const clues = pages.get(c);
        const key = seekKey(c, country, domains.get(c), clues);
        // Un site déjà trouvé, avec son e-mail, le reste quand la lecture progresse.
        let old = known.get(key, Date.now() - SITE_LIFE);
        for (let v = DEEP - 1; !old && v >= PROVEN; v--) {
          const past = known.get(key.replace(/^\?\d+/, `?${v}`), Date.now() - SITE_LIFE);
          if (JSON.parse(past?.data ?? 'null')?.emails.length) old = past;
        }
        const found = old ? JSON.parse(old.data) : await this.web.discover(c.postcode && c.city ? c : { ...c, ...around(c, placed) }, { agent: this.agent, signal, country, hosts: domains.get(c) ?? [], pages: clues ?? [], sure: !!c.lost, absent });
        signal.throwIfAborted();
        if (found === undefined) silent.add(c);
        if (!old && found !== undefined) keep.run(key, Date.now(), JSON.stringify(found));
        if (!found || c.website || !add(c, own({ ...c, website: found.site }, { ...found, urls: [found.site, ...found.urls] }, country), country)) continue;
        delete c.oldSite; // il a changé d'adresse
        delete c.lost;
        write(c);
      }
    };
    const store = {
      get: (key, life) => JSON.parse(known.get(key, Date.now() - life)?.data ?? 'null'),
      put: (key, value) => keep.run(key, Date.now(), JSON.stringify(value)),
    };
    // Registre national du pays : les adresses que les entreprises y ont déclarées.
    const national = this.registers?.[country] && use.annuaires ? calm(this.registers[country].contacts({ postcodes, signal }), 'Registre national', []) : Promise.resolve([]);
    national.catch(() => {});
    const labels = this.tourism && use.annuaires && france ? calm(this.tourism.contacts({ postcodes, signal }), 'Labels du tourisme', []) : Promise.resolve([]);
    labels.catch(() => {});
    const annals = this.directories && use.annuaires
      ? this.directories.contacts({ country: france ? 'FR' : country, postcodes: new Set(list.filter(lacking).map((c) => c.postcode)), sections, signal }).catch((e) => {
        signal.throwIfAborted();
        this.log.error(`Annuaires : ${e.message}`);
        hurt = true;
        return { rows: [], late: false };
      })
      : Promise.resolve({ rows: [], late: false });
    annals.catch(() => {}); // une recherche supprimée s'arrête d'abord ici
    const civil = this.services && use.annuaires && france ? calm(this.services.contacts({ postcodes, signal }), 'Annuaire de l’administration', []) : Promise.resolve([]);
    civil.catch(() => {});
    await Promise.all([...Array.from({ length: VISITS }, () => read(todo)), ...Array.from({ length: DIGS }, branches)]);
    const { rows, late } = await annals;
    rows.push(...(await civil), ...(await labels), ...(await national));
    const match = matcher(rows);
    for (const c of rows.length ? list.filter(lacking) : []) if (add(c, { emails: match(c) }, country)) write(c);
    const { found, late: loading, absent } = await matching;
    domains = found;
    seek = blank().filter((c) => domains.has(c) || lively(c));
    const unsought = Math.max(0, seek.length - MAX_GUESS);
    seek.length = Math.min(seek.length, MAX_GUESS);
    total = done + seek.length + 1; // les portails locaux comptent pour un
    const local = async () => {
      if (!this.portals || !use.annuaires || !NEARBY.has(country)) return;
      const extra = new Map();
      const wanted = list.filter((c) => lacking(c) && !c.optout && (c.sources.join() !== 'registre' || c.aka));
      // Un siège social ailleurs ne fait pas lire le site de sa mairie : seulement les codes postaux courants ici.
      const codes = new Map();
      for (const c of list.slice(0, 2000)) if (c.postcode) codes.set(c.postcode, (codes.get(c.postcode) ?? 0) + 1);
      const usual = [...codes].filter(([, n]) => n > Math.min(list.length, 2000) / 50).sort((a, b) => b[1] - a[1]).map(([p]) => p);
      const halls = france && this.services?.halls ? await calm(this.services.halls({ postcodes: new Set(usual), signal }), 'Sites des mairies', []) : [];
      await calm(this.portals.contacts({
        halls, companies: wanted, everyone: list, country, store, lat, lon, radius, signal,
        found: (c, x) => {
          if (!add(c, x, country)) return;
          write(c);
          if (c.website && lacking(c) && !hosts.has(hostOf(c.website))) extra.set(pageOf(c.website), [c]);
        },
      }), 'Portails locaux');
      if (use.sites) again.push(...extra);
    };
    await Promise.all([local().then(step), ...Array.from({ length: GUESSES }, find)]);
    await Promise.all(Array.from({ length: VISITS }, () => read(again, true)));
    const rest = list.filter(mute).slice(0, MAX_GUESS);
    total += rest.length;
    await Promise.all(Array.from({ length: GUESSES }, async () => {
      for (let c; (c = rest.shift()); step()) if (await this.#beyond(c, country, signal, { hosts: domains.get(c) ?? [], placed, late: loading, absent })) write(c);
    }));
    if (slow) await official(); // arrivées pendant la lecture des sites
    // Toujours pas d'adresse, ou un site disparu : celle qu'il montrait les années passées.
    const old = this.archive && use.archives ? list.filter((c) => lacking(c) && !c.optout && (c.website || c.oldSite)) : [];
    const surt = (c) => new URL(c.website || c.oldSite).hostname.split('.').reverse().join('.');
    old.sort((a, b) => (surt(a) < surt(b) ? -1 : 1)); // des sites voisins dans l'index se cherchent ensemble
    total += old.length;
    const until = Date.now() + DIG_TIME;
    const dig = async () => {
      for (let c; old.length; step()) {
        c = old.shift();
        const address = c.website || c.oldSite;
        const host = hostOf(address);
        const shut = [host, pageOf(address)].some((k) => JSON.parse(known.get(k, 0)?.data ?? 'null')?.closed);
        if (hosts.get(host)?.length > SHARED || shut) continue;
        const key = pastKey(c, address);
        let emails = store.get(key, SITE_LIFE);
        if (!emails) {
          const all = store.get(`#archive|${address}`, SITE_LIFE); // gardées par une version d'avant
          const good = trade(c, all ?? []);
          if (all && (good.length || !all.length)) emails = good;
        }
        if (!emails) {
          if (this.archive.resting || Date.now() > until) continue; // en pause, les adresses déjà trouvées servent encore
          emails = await calm(this.#past(c, address, country, signal), 'Archives du web', null);
          if (!emails) continue;
          store.put(key, emails);
        }
        const alive = [];
        for (const e of own({ ...c, website: address }, { emails }, country).emails) if (await delivers(e)) alive.push(e);
        if (add(c, { emails: alive.slice(0, 3) }, country)) write(c);
      }
    };
    await Promise.all(Array.from({ length: DIGS }, dig));
    // Une panne n'efface pas l'adresse trouvée la fois d'avant.
    for (const c of before && list.length ? list : []) {
      const old = lacking(c) && !c.optout && (hurt || silent.has(c)) && before.get(c.key);
      if (!old || old.name !== c.name || old.optout) continue;
      // Pas celles que l'utilisateur avait ajoutées (il a pu les retirer), ni celles d'un site qui n'est plus le sien.
      const was = old.website && hostOf(old.website);
      const left = was && ((c.lost && c.oldSite && hostOf(c.oldSite) === was) || (c.website && !silent.has(c) && hostOf(c.website) !== was));
      const emails = old.emails.filter((e) => !old.mine?.includes(e) && !ROLE.test(e) && !(left && (e.endsWith(`@${was}`) || was.endsWith(`.${e.split('@')[1]}`))));
      if (add(c, { emails }, country)) write(c);
    }
    await sweep(); // celles lues sur les sites
    for (const [c, o] of lenders(list)) {
      const emails = o.emails.slice(0, 2);
      Object.assign(c, { emails, via: { name: o.name, emails } });
      write(c);
    }
    return { missed, unsought, late: late || loading || slow };
  }

  /** Son site ne donne aucun e-mail : cherche parmi les sites qu'il cite, puis à son nom, celui qui montre son téléphone, son SIREN ou son adresse complète. */
  async #beyond(c, country, signal, { hosts = [], placed = [], late = false, absent } = {}) {
    const old = this.db.prepare('SELECT data FROM sites WHERE host=? AND at>?');
    const read = (key) => JSON.parse(old.get(key, Date.now() - SITE_LIFE)?.data ?? 'null');
    const site = read(pageOf(c.website));
    if (!site || site.closed || (site.emails?.length && own(c, site, country).emails.length)) return false;
    const key = `>${DEEP}|${[pageOf(c.website), c.siret || c.key, c.name, c.postcode, c.city, c.address, c.phones, hosts, site.away ?? [], c.links.map((l) => l.url)].join('|')}`;
    let past = read(key);
    if (!past) {
      const found = await this.web.discover(c.postcode && c.city ? c : { ...c, ...around(c, placed) }, { agent: this.agent, signal, country, hosts, pages: site.away ?? [], except: hostOf(c.website), absent });
      signal.throwIfAborted();
      if (found === undefined) return false;
      past = { found };
      // Lecture incomplète, ou liste des noms encore en téléchargement : à refaire une autre fois.
      if (found || (site.deep !== 0 && !late)) this.db.prepare('INSERT OR REPLACE INTO sites VALUES(?,?,?)').run(key, Date.now(), JSON.stringify(past));
    }
    if (!past.found) return false;
    const names = [c.name, c.aka].filter(Boolean);
    const town = towns(c);
    const host = hostOf(past.found.site);
    // Page d'un portail qui parle de l'entreprise : seulement une adresse à son nom. Les autres sont celles du portail ou de voisins.
    const portal = past.found.from && new URL(past.found.from).pathname.length > 1 && !kin(names, `x@${host}`, town, country);
    const emails = own({ ...c, website: past.found.site }, past.found, country).emails.filter((e) => kin(names, e, town, country) || (!portal && (FREE.test(e) || host.endsWith(e.split('@')[1]) || kin([host.replace(/\.[a-z]+$/, '')], e, town, country))));
    if (!add(c, { emails }, country)) return false;
    // Le vrai site remplace celui d'une marque.
    if (!c.mine?.includes(c.website) && kin(names, `x@${host}`, town, country) && !kin(names, `x@${hostOf(c.website)}`, town, country)) c.website = past.found.site;
    return true;
  }

  /** null : site injoignable pour l'instant, à retenter une autre fois. */
  async #site(c, country, signal, last, all = [c], lone = false) {
    // L'hébergeur a changé de nom : le même compte est à sa nouvelle adresse, si la page est bien celle de l'entreprise.
    if (renamed(c.website)) {
      const found = await this.web.discover({ ...c, oldSite: c.website, website: '' }, { agent: this.agent, signal, country, only: true });
      if (found) return { ...found, moved: found.site };
    }
    try {
      const found = await this.web.visit(c.website, { agent: this.agent, signal, country, names: [c.name, c.aka].filter(Boolean), town: [...new Set(all.flatMap(towns))], here: (text, phones) => all.filter((x) => proves(x, text, phones, country, '', 'numéro')).map((x) => x.key), boxes: [...new Set(all.flatMap(nick))], shops: all, lone, ...(last && { limit: 15_000 }) }); // au second essai, plus de patience
      // Toujours pas lu en entier : l'adresse vue en route vaut mieux que rien.
      return last && found?.spare && !found.emails.length ? { ...found, emails: found.spare } : found;
    } catch (e) {
      signal.throwIfAborted();
      return e.code === 'ENOTFOUND' && (await this.web.gone(hostOf(c.website))) ? { dead: true } : null;
    }
  }
}
