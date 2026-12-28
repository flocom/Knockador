// File des recherches : une à la fois, pour ménager les services gratuits.
// Chaque recherche a deux temps : la liste (bases ouvertes), puis les contacts (visite des sites).
import { add, modern } from './contact.mjs';
import { tx } from './db.mjs';
import { merge } from './importer.mjs';
import { bySiret, join } from './merge.mjs';
import { matcher } from './sources/directories.mjs';
import { discover, gone, guesses, visit } from './web.mjs';

// Territoires couverts par le registre français.
const FRANCE = new Set(['FR', 'GP', 'MQ', 'GF', 'RE', 'YT', 'BL', 'MF', 'PM']);
const MAX_LIST = 60_000;
const MAX_SITES = 4000;
const VISITS = 24; // sites lus en même temps, jamais deux pages d'un même site
const MAX_GUESS = 3000; // entreprises sans site connu dont on cherche le site
const GUESSES = 24;
const SITE_LIFE = 30 * 24 * 3600_000;
const SHARED = 5; // au-delà, le site est celui d'une enseigne nationale : ses contacts ne sont pas ceux du lieu
const SURE = 0.5; // confiance minimale d'Overture pour un lieu qu'aucune autre source ne connaît

export class Searches {
  #queue = [];
  #imported = new Map(); // recherches dont seule la lecture des sites est à refaire, avec leur message
  #running = null; // { id, stop, count, ratio }

  constructor({ db, registry, osm, overture, labels = [], directories = null, agent, log = console, web = { visit, gone, discover } }) {
    Object.assign(this, { db, registry, osm, overture, labels, directories, agent, log, web });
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
    if (this.busy(id)) return this.get(id);
    this.db.prepare("UPDATE searches SET status='attente', message='' WHERE id=?").run(id);
    this.#push(id);
    return this.get(id);
  }

  busy(id) {
    return ['attente', 'encours', 'contacts'].includes(this.get(id)?.status);
  }

  /** Complète la liste avec les lignes d'un fichier, puis cherche les contacts des nouveaux sites. */
  import(id, rows) {
    const s = this.get(id);
    const { list, completed, added, ignored } = merge(this.companies(id), rows, s);
    const data = JSON.stringify(rows);
    const notes = [['Import : {a} complétées, {b} ajoutées, {c} sans correspondance dans cette zone.', { a: completed, b: added, c: ignored }]];
    tx(this.db, () => {
      if (completed + added && !this.db.prepare('SELECT 1 FROM imports WHERE search_id=? AND data=?').get(id, data)) this.db.prepare('INSERT INTO imports(search_id,data) VALUES(?,?)').run(id, data);
      this.#save(id, list);
      this.db.prepare("UPDATE searches SET status='contacts', message=?, total=? WHERE id=?").run(JSON.stringify(notes), list.length, id);
    });
    this.#imported.set(id, notes);
    this.#push(id);
    return { completed, added, ignored };
  }

  #save(id, list) {
    this.db.prepare('DELETE FROM companies WHERE search_id=?').run(id);
    const put = this.db.prepare('INSERT OR REPLACE INTO companies VALUES(?,?,?,?)');
    for (const { names, ...c } of list) put.run(id, c.key, c.distance, JSON.stringify(c));
  }

  remove(id) {
    this.#queue = this.#queue.filter((x) => x !== id);
    this.#imported.delete(id);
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
      const after = this.#imported.get(id);
      this.#imported.delete(id);
      if (!after) this.db.prepare("UPDATE searches SET status='encours' WHERE id=?").run(id);
      const { list, notes } = after ? { list: this.companies(id), notes: after } : await this.#collect(this.get(id), run);
      if (!after) tx(this.db, () => {
        this.#save(id, list);
        this.db.prepare("UPDATE searches SET status='contacts', message=?, total=?, finished_at=? WHERE id=?").run(JSON.stringify(notes), list.length, Date.now(), id);
      });
      Object.assign(run, { count: 0, ratio: 0 });
      const { missed, unsought, late } = await this.#contacts(id, list, run);
      if (late) notes.push(['Des annuaires professionnels se téléchargent encore : actualisez dans quelques minutes pour avoir plus d’e-mails.']);
      if (unsought) notes.push(['Le site de {n} entreprises plus éloignées n’a pas été cherché : réduisez le rayon pour l’avoir.', { n: unsought }]);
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
    for (const r of this.db.prepare('SELECT data FROM imports WHERE search_id=? ORDER BY id').all(s.id)) list = merge(list, JSON.parse(r.data), s).list;
    list.sort((a, b) => a.distance - b.distance);
    if (list.length > MAX_LIST) {
      list.length = MAX_LIST;
      notes.push(['Seules les {n} plus proches sont gardées.', { n: MAX_LIST }]);
    }
    for (const c of list) delete c.sure;
    return { list, notes };
  }

  /** Visite les sites connus, puis cherche celui des entreprises qui n'en ont pas. Rend ce qui a été laissé de côté. */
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
    // Au registre seul, la plupart sont des sociétés sans activité publique : on ne cherche que celles qui ont une enseigne ou des salariés.
    const seek = list.filter((c) => !c.website && !c.oldSite && !c.emails.length && !c.optout && (c.sources.join() !== 'registre' || c.aka || (c.headcount && c.headcount !== 'Aucun salarié')) && guesses(c, country).length);
    const unsought = Math.max(0, seek.length - MAX_GUESS);
    seek.length = Math.min(seek.length, MAX_GUESS);
    const total = todo.length + seek.length;
    let done = 0;
    const save = this.db.prepare('UPDATE companies SET data=? WHERE search_id=? AND key=?');
    const known = this.db.prepare('SELECT data FROM sites WHERE host=? AND at>?');
    const keep = this.db.prepare('INSERT OR REPLACE INTO sites VALUES(?,?,?)');
    const write = (c) => {
      const { names, ...data } = c;
      save.run(JSON.stringify(data), id, c.key);
    };
    const step = () => {
      done++;
      Object.assign(run, { count: done, total, ratio: done / total });
    };
    const read = async () => {
      for (let job; (job = todo.shift()); step()) {
        const [host, all] = job;
        const old = JSON.parse(known.get(host, Date.now() - SITE_LIFE)?.data ?? 'null');
        const fresh = old && (old.deep || old.dead || old.emails.length); // avant la 1.4, moins de pages étaient lues
        const found = fresh ? old : await this.#site(all[0].website, host, country, signal);
        signal.throwIfAborted();
        if (!fresh && found) keep.run(host, Date.now(), JSON.stringify(found));
        for (const c of found ? all : []) {
          if (found.dead) Object.assign(c, { oldSite: c.website, website: '' });
          else if (!add(c, found, country)) continue;
          write(c);
        }
      }
    };
    const find = async () => {
      for (let c; (c = seek.shift()); step()) {
        if (c.emails.length) continue;
        const key = `?${guesses(c, country)[0]}|${c.postcode}|${c.address}`;
        const old = known.get(key, Date.now() - SITE_LIFE);
        const found = old ? JSON.parse(old.data) : await this.web.discover(c, { agent: this.agent, signal, country });
        signal.throwIfAborted();
        if (!old) keep.run(key, Date.now(), JSON.stringify(found));
        if (found && add(c, { ...found, urls: [found.site, ...found.urls] }, country)) write(c);
      }
    };
    const { country: land, sections } = this.get(id);
    const lacking = (c) => !c.emails.length;
    const official = this.directories && FRANCE.has(land)
      ? this.directories.contacts({ postcodes: new Set(list.filter(lacking).map((c) => c.postcode)), sections, signal }).catch((e) => {
        signal.throwIfAborted();
        this.log.error(`Annuaires : ${e.message}`);
        return { rows: [], late: false };
      })
      : Promise.resolve({ rows: [], late: false });
    official.catch(() => {}); // une recherche supprimée s'arrête d'abord ici
    await Promise.all(Array.from({ length: VISITS }, read));
    const { rows, late } = await official;
    const match = matcher(rows);
    for (const c of rows.length ? list.filter(lacking) : []) if (add(c, { emails: match(c) }, land)) write(c);
    await Promise.all(Array.from({ length: GUESSES }, find));
    return { missed, unsought, late };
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
