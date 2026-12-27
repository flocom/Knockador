import http from 'node:http';

/** Petit serveur de test : handler(url, body) rend un objet JSON, un Buffer ou { status }. */
export async function fake(t, handler) {
  const s = http.createServer(async (req, res) => {
    let raw = '';
    for await (const p of req) raw += p;
    const out = await handler(new URL(req.url, 'http://x'), raw);
    if (out?.status) return res.writeHead(out.status).end();
    res.end(Buffer.isBuffer(out) ? out : JSON.stringify(out));
  });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  t.after(() => (s.closeAllConnections(), s.close()));
  return `http://127.0.0.1:${s.address().port}`;
}

export async function until(fn, ms = 15_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 40));
  }
  throw new Error('délai dépassé');
}

export const quiet = { log() {}, error() {} };

export const company = (siret, lat, lon, more = {}, parent = {}) => ({
  siren: siret.slice(0, 9), nom_complet: `SOCIETE ${siret}`, statut_diffusion: 'O', opposition_diffusion_commerciale: false, ...parent,
  matching_etablissements: [{
    siret, latitude: String(lat), longitude: String(lon), etat_administratif: 'A', activite_principale: '56.10A', liste_enseignes: null,
    adresse: '6 RUE DE L’ORME 35400 SAINT-MALO', code_postal: '35400', libelle_commune: 'SAINT-MALO', tranche_effectif_salarie: '03', ...more,
  }],
});
