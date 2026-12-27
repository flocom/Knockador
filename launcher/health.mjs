// Contrôle de santé du conteneur.
const port = process.env.PORT || 8790;
fetch(`http://127.0.0.1:${port}/sante`, { signal: AbortSignal.timeout(4000) })
  .then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1));
