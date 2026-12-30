// Un nom de domaine existe-t-il ? Beaucoup de réseaux refusent les questions trop rapprochées : le rythme s'adapte aux réponses.
import dns from 'node:dns';

const LIFE = 3600_000;
const [SLOW, FAST] = [10, 150]; // questions par seconde
const TRIES = 6;
const MANY = 0.15; // part de refus au-delà de laquelle c'est le réseau qui refuse, et non un domaine mal réglé
const PAUSE = 10_000; // ms sans question refusée : le réseau est de nouveau essayé normalement
const DEAD = 60; // refus de suite, sans une seule réponse : le service est en panne

export function lookups({ resolver = new dns.promises.Resolver({ timeout: 3000, tries: 1 }), rate = 40, rest = 1000, down = DEAD } = {}) {
  const known = new Map(); // nom -> { at, answer }
  const queue = []; // { host, signal, tries, done, fail }
  let next = 0;
  let calm = 0; // pas de second ralentissement pour les refus d'une même rafale
  let bad = 0; // part récente de refus
  let row = 0; // refus de suite
  let fell = 0; // heure du dernier refus
  let timer = null;
  const settle = (good) => {
    bad += ((good ? 0 : 1) - bad) * 0.02;
    row = good ? 0 : row + 1;
    if (!good) fell = Date.now();
    if (good) rate = Math.min(FAST, rate + 0.1);
    else if (bad > MANY && Date.now() > calm) {
      rate = Math.max(SLOW, rate * 0.6);
      calm = Date.now() + rest;
      next = Math.max(next, calm);
    }
  };
  const one = (job) => resolver.resolve4(job.host).then((ips) => (settle(true), job.done(ips)), (e) => {
    const none = ['ENOTFOUND', 'ENODATA'].includes(e.code);
    settle(none);
    if (none) return job.done([]);
    // Un domaine mal réglé échoue toujours : trois essais suffisent quand les autres noms répondent.
    if (++job.tries >= (bad > MANY ? TRIES : 3)) return job.done(undefined);
    queue.push(job);
    return pump();
  });
  const pump = () => {
    if (timer || !queue.length) return;
    timer = setTimeout(() => {
      timer = null;
      let job;
      while ((job = queue.shift())?.signal?.aborted) job.fail(job.signal.reason);
      if (Date.now() - fell > PAUSE) row = 0; // la panne d'une recherche passée ne dit rien de celle-ci
      // En panne : la première question de chaque pause sert de sonde, les autres n'attendent pas.
      if (row >= down) for (const x of queue.splice(0)) x.done(undefined);
      if (job) {
        next = Math.max(Date.now(), next) + 1000 / rate;
        one(job);
      }
      pump();
    }, Math.max(0, next - Date.now()));
  };
  /** Adresses du nom, [] s'il n'existe pas, undefined si une panne empêche de le dire. */
  return function find(host, signal) {
    if (signal?.aborted) return Promise.reject(signal.reason);
    const old = known.get(host);
    // Partagée avec une recherche qui vient d'être arrêtée : la question est reposée.
    if (old && Date.now() - old.at < LIFE) return old.answer.catch(() => find(host, signal));
    if (known.size > 50_000) known.clear();
    const forget = () => known.get(host)?.answer === answer && known.delete(host);
    const answer = new Promise((done, fail) => queue.push({ host, signal, tries: 0, done, fail })).then((ips) => (ips === undefined && forget(), ips), (e) => {
      forget();
      throw e;
    });
    known.set(host, { at: Date.now(), answer });
    pump();
    return answer;
  };
}
