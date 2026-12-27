// Appels aux services extérieurs : cadence, délais et nouvelles tentatives.
export const sleep = (ms, signal) =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const stop = () => {
      clearTimeout(t);
      reject(signal.reason);
    };
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', stop);
      resolve();
    }, ms);
    signal?.addEventListener('abort', stop, { once: true });
  });

/** Espace les appels d'au moins `gap` millisecondes. */
export function pace(gap) {
  let next = 0;
  return async (signal) => {
    const now = Date.now();
    const at = Math.max(now, next);
    next = at + gap;
    if (at > now) await sleep(at - now, signal);
  };
}

/** Lit du JSON. Les erreurs passagères (429, 5xx, coupure) sont retentées. */
export async function getJson(url, { signal, timeout = 30_000, tries = 4, wait = 1500, turn, ...init } = {}) {
  for (let i = 1; ; i++) {
    let retry = wait * 2 ** (i - 1);
    let error;
    try {
      await turn?.(signal);
      const limit = AbortSignal.timeout(timeout);
      const res = await fetch(url, { ...init, signal: signal ? AbortSignal.any([signal, limit]) : limit });
      if (res.ok) return await res.json();
      await res.body?.cancel();
      error = Object.assign(new Error(`réponse HTTP ${res.status}`), { http: res.status });
      if (res.status !== 429 && res.status < 500) throw Object.assign(error, { final: true });
      const after = Number(res.headers.get('retry-after'));
      if (after > 0) retry = Math.min(after * 1000, 60_000);
    } catch (e) {
      signal?.throwIfAborted();
      if (e.final) throw e;
      error = e.http ? e : new Error(e.name === 'TimeoutError' ? 'délai dépassé' : 'connexion impossible');
    }
    if (i >= tries) throw error;
    await sleep(retry, signal);
  }
}

/** Lit un morceau de fichier distant (en-tête Range). */
export async function getBytes(url, { range, signal, timeout = 60_000, tries = 3, wait = 1500, headers = {} }) {
  for (let i = 1; ; i++) {
    let error;
    try {
      const limit = AbortSignal.timeout(timeout);
      const res = await fetch(url, { headers: { ...headers, Range: `bytes=${range}` }, signal: signal ? AbortSignal.any([signal, limit]) : limit });
      if (res.status === 206) return Buffer.from(await res.arrayBuffer());
      await res.body?.cancel();
      error = new Error(`réponse HTTP ${res.status}`);
    } catch (e) {
      signal?.throwIfAborted();
      error = new Error(e.name === 'TimeoutError' ? 'délai dépassé' : 'connexion impossible');
    }
    if (i >= tries) throw error;
    await sleep(wait * i, signal);
  }
}
