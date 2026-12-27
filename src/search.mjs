// File des recherches : une à la fois, pour ménager les services gratuits.
import { tx } from './db.mjs';
import { merge } from './merge.mjs';

// Territoires couverts par le registre français.
const FRANCE = new Set(['FR', 'GP', 'MQ', 'GF', 'RE', 'YT', 'BL', 'MF', 'PM']);

export class Searches {
  #queue = [];
  #running = null; // { id, stop, count, ratio }

  constructor({ db, registry, osm, log = console }) {
    Object.assign(this, { db, registry, osm, log });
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
    if (['attente', 'encours'].includes(this.get(id)?.status)) return this.get(id);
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
    return this.db.prepare('SELECT data FROM companies WHERE search_id=? ORDER BY distance, key').all(id).map((r) => JSON.parse(r.data));
  }

  stop() {
    this.#queue = [];
    this.#running?.stop.abort(new Error('arrêt'));
  }

  #view(r) {
    const live = this.#running?.id === r.id ? this.#running : null;
    return {
      id: r.id, label: r.label, lat: r.lat, lon: r.lon, country: r.country, radius: r.radius, sections: [...r.sections], status: r.status,
      message: r.message, total: r.total, createdAt: r.created_at, finishedAt: r.finished_at, found: live?.count ?? 0, ratio: live?.ratio ?? 0,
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
        this.db.prepare("UPDATE searches SET status='fini', message=?, total=?, finished_at=? WHERE id=?").run(notes.join(' '), list.length, Date.now(), id);
      });
    } catch (e) {
      if (!run.stop.signal.aborted) {
        this.log.error(`Recherche ${id} : ${e.message}`);
        this.db.prepare("UPDATE searches SET status='erreur', message=? WHERE id=?").run(`La recherche a échoué : ${e.message}. Relancez-la dans quelques minutes.`, id);
      }
    } finally {
      this.#running = null;
      this.#next();
    }
  }

  async #collect(s, run) {
    const ask = { lat: s.lat, lon: s.lon, radius: s.radius, sections: s.sections, signal: run.stop.signal };
    const notes = [];
    const osm = this.osm.search(ask).then((value) => ({ value }), (error) => ({ error }));
    let registry = null;
    if (FRANCE.has(s.country)) {
      try {
        registry = await this.registry.search({ ...ask, onProgress: (n, ratio) => Object.assign(run, { count: n, ratio }) });
      } catch (e) {
        run.stop.signal.throwIfAborted();
        this.log.error(`Registre français : ${e.message}`);
        notes.push('Le registre français n’a pas répondu : la liste vient seulement d’OpenStreetMap.');
      }
    }
    const o = await osm;
    run.stop.signal.throwIfAborted();
    if (o.error) {
      if (!registry) throw o.error;
      this.log.error(`OpenStreetMap : ${o.error.message}`);
      notes.push('OpenStreetMap n’a pas répondu : les téléphones et les sites manquent.');
    }
    if (registry?.partial || o.value?.partial) notes.push('Zone trop dense : la liste est incomplète. Réduisez le rayon ou choisissez une activité.');
    return { list: merge(registry?.companies ?? [], o.value?.companies ?? []), notes };
  }
}
