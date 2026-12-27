// File des recherches : une à la fois, pour ménager les services gratuits.
// Chaque recherche a deux temps : la liste (bases ouvertes), puis les contacts (visite des sites).
import { add, modern } from './contact.mjs';
import { tx } from './db.mjs';
import { bySiret, join } from './merge.mjs';
import { gone, visit } from './web.mjs';

// Territoires couverts par le registre français.
const FRANCE = new Set(['FR', 'GP', 'MQ', 'GF', 'RE', 'YT', 'BL', 'MF', 'PM']);
const MAX_LIST = 60_000;
const MAX_SITES = 4000;
const VISITS = 12; // sites lus en même temps, jamais deux pages d'un même site
const SITE_LIFE = 30 * 24 * 3600_000;
const SHARED = 5; // au-delà, le site est celui d'une enseigne nationale : ses contacts ne sont pas ceux du lieu
const SURE = 0.5; // confiance minimale d'Overture pour un lieu qu'aucune autre source ne connaît

export class Searches {
  #queue = [];
  #running = null; // { id, stop, count, ratio }

  constructor({ db, registry, osm, overture, labels = [], agent, log = console, web = { visit, gone } }) {
    Object.assign(this, { db, registry, osm, overture, labels, agent, log, web });
    db.prepare("UPDATE searches SET status='fini', message='La recherche de contacts a été interrompue par un redémarrage. Actualisez pour la terminer.' WHERE status='contacts'").run();
    db.prepare("UPDATE searches SET status='erreur', message='Recherche interrompue par un redémarrage. Relancez-la.' WHERE status IN ('attente','encours')").run();
  }

  get idle() {
    return !this.#running && !this.#queue.length;
  }

  create({ label, lat, lon, country, radius, sections }) {
    const { lastInsertRowid } = this.db.prepare("INSERT INTO searches(label,lat,lon,country,radius,sections,status,created_at) VALUES(?,?,?,?,?,?,'attente',?)")
      .run(label, lat, lon, country, radius, sections.join(''), Date.now());
    this.#push(Number(lastInsertRowid));
    return this.get(Number(lastInsertRowid));
  }

  /** Relance une recherche. L'ancienne liste reste lisible jusqu'à l'arrivée de la nouvelle. */
  again(id) {
    if (['attente', 'encours', 'contacts'].includes(this.get(id)?.status)) return this.get(id);
    this.db.prepare("UPDATE searches SET status='attente', message='' WHERE id=?").run(id);
    this.#push(id);
    return this.get(id);
  }

  remove(id) {
    this.#queue = this.#queue.filter((x) => x !== id);
    if (this.#running?.id === id) this.#running.stop.abort(new Error('supprimée'));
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

  stop() {
    this.#queue = [];
    this.#running?.stop.abort(new Error('arrêt'));
  }

  #view(r) {
    const live = this.#running?.id === r.id ? this.#running : null;
    return {
      id: r.id, label: r.label, lat: r.lat, lon: r.lon, country: r.country, radius: r.radius, sections: [...r.sections], status: r.status,
      message: r.message.startsWith('[') ? JSON.parse(r.message) : r.message, total: r.total, createdAt: r.created_at, finishedAt: r.finished_at, found: live?.count ?? 0, ratio: live?.ratio ?? 0, sites: live?.total ?? 0,
    };
  }

  #push(id) {
    this.#queue.push(id);
    if (!this.#running) this.#next();
  }

  async #next() {
    const id = this.#queue.shift();
    if (id === undefined) return;
    const run = (this.#running = { id, stop: new AbortController(), count: 0, ratio: 0 });
    try {
      this.db.prepare("UPDATE searches SET status='encours' WHERE id=?").run(id);
      const { list, notes } = await this.#collect(this.get(id), run);
      tx(this.db, () => {
        this.db.prepare('DELETE FROM companies WHERE search_id=?').run(id);
        const put = this.db.prepare('INSERT OR REPLACE INTO companies VALUES(?,?,?,?)');
        for (const { names, ...c } of list) put.run(id, c.key, c.distance, JSON.stringify(c));
        this.db.prepare("UPDATE searches SET status='contacts', message=?, total=?, finished_at=? WHERE id=?").run(JSON.stringify(notes), list.length, Date.now(), id);
      });
      Object.assign(run, { count: 0, ratio: 0 });
      const missed = await this.#contacts(id, list, run);
      if (missed) notes.push(['{n} sites plus éloignés n’ont pas été visités : réduisez le rayon pour les lire.', { n: missed }]);
      this.db.prepare("UPDATE searches SET status='fini', message=?, finished_at=? WHERE id=?").run(JSON.stringify(notes), Date.now(), id);
    } catch (e) {
      if (!run.stop.signal.aborted) {
        this.log.error(`Recherche ${id} : ${e.message}`);
        this.db.prepare("UPDATE searches SET status='erreur', message=? WHERE id=?").run(JSON.stringify([['La recherche a échoué : {e}. Relancez-la dans quelques minutes.', { e: e.message }]]), id);
      }
    } finally {
      this.#running = null;
      this.#next();
    }
  }

  async #collect(s, run) {
    const { signal } = run.stop;
    const ask = { lat: s.lat, lon: s.lon, radius: s.radius, sections: s.sections, country: s.country, signal };
    const france = FRANCE.has(s.country);
    const notes = [];
    const safe = (promise, name) => promise.then((value) => value, (e) => {
      signal.throwIfAborted();
      this.log.error(`${name} : ${e.message}`);
      return { error: e };
    });
    const [registry, osm, overture, ...labels] = await Promise.all([
      france ? safe(this.registry.search({ ...ask, onProgress: (n, ratio) => Object.assign(run, { count: n, ratio }) }), 'Registre français') : null,
      safe(this.osm.search(ask), 'OpenStreetMap'),
      safe(this.overture.search(ask), 'Overture Maps'),
      ...(france ? this.labels.map((l) => safe(l.contacts(ask), l.constructor.name)) : []),
    ]);
    signal.throwIfAborted();
    const down = [[registry, 'registre français'], [osm, 'OpenStreetMap'], [overture, 'Overture Maps']].filter(([r]) => r?.error).map(([, n]) => n);
    if ([registry, osm, overture].every((r) => !r || r.error)) throw osm.error;
    if (down.length) notes.push(['Sans réponse : {sources}. La liste est moins complète, actualisez plus tard.', { sources: down }]);
    if ([registry, osm, overture].some((r) => r?.partial)) notes.push(['Zone trop dense : la liste est incomplète. Réduisez le rayon ou choisissez une activité.']);

    let list = registry?.companies ?? [];
    for (const l of labels) if (Array.isArray(l)) bySiret(list, l);
    list = join(list, osm.companies ?? []);
    list = join(list, overture.companies ?? [], (o) => o.sure >= SURE);
    list.sort((a, b) => a.distance - b.distance);
    if (list.length > MAX_LIST) {
      list.length = MAX_LIST;
      notes.push(['Seules les {n} plus proches sont gardées.', { n: MAX_LIST }]);
    }
    for (const c of list) delete c.sure;
    return { list, notes };
  }

  /** Visite les sites des entreprises sans e-mail ou sans téléphone. Rend le nombre de sites laissés de côté. */
  async #contacts(id, list, run) {
    const { signal } = run.stop;
    const country = this.get(id).country;
    const hosts = new Map();
    for (const c of list) {
      if (!c.website) continue;
      const host = new URL(c.website).hostname.replace(/^www\./, '');
      if (!hosts.has(host)) hosts.set(host, []);
      hosts.get(host).push(c);
    }
    const todo = [...hosts].filter(([, all]) => all.length <= SHARED && all.some((c) => !c.emails.length || !c.phones.length));
    const missed = Math.max(0, todo.length - MAX_SITES);
    todo.length = Math.min(todo.length, MAX_SITES);
    const total = todo.length;
    let done = 0;
    const save = this.db.prepare('UPDATE companies SET data=? WHERE search_id=? AND key=?');
    const known = this.db.prepare('SELECT data FROM sites WHERE host=? AND at>?');
    const keep = this.db.prepare('INSERT OR REPLACE INTO sites VALUES(?,?,?)');
    const work = async () => {
      for (let job; (job = todo.shift()); ) {
        const [host, all] = job;
        const old = known.get(host, Date.now() - SITE_LIFE);
        const found = old ? JSON.parse(old.data) : await this.#site(all[0].website, host, country, signal);
        signal.throwIfAborted();
        if (!old && found) keep.run(host, Date.now(), JSON.stringify(found));
        for (const c of found ? all : []) {
          if (found.dead) Object.assign(c, { oldSite: c.website, website: '' });
          else if (!add(c, found, country)) continue;
          const { names, ...data } = c;
          save.run(JSON.stringify(data), id, c.key);
        }
        done++;
        Object.assign(run, { count: done, total, ratio: done / total });
      }
    };
    await Promise.all(Array.from({ length: VISITS }, work));
    return missed;
  }

  /** null : site injoignable pour l'instant, à retenter une autre fois. */
  async #site(url, host, country, signal) {
    try {
      return await this.web.visit(url, { agent: this.agent, signal, country });
    } catch (e) {
      signal.throwIfAborted();
      return e.code === 'ENOTFOUND' && (await this.web.gone(host)) ? { dead: true } : null;
    }
  }
}
