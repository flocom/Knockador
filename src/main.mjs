import fs from 'node:fs';
import path from 'node:path';
import { DB_FILE, RESTART } from '../launcher/versions.mjs';

const { version } = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
if (process.argv[2] === 'version') {
  console.log(version);
  process.exit(0);
}

// node:sqlite prévient qu'il est récent : sans intérêt dans les journaux.
process.removeAllListeners('warning');
process.on('warning', (w) => w.name === 'ExperimentalWarning' || console.error(w.message));

const { openDb } = await import('./db.mjs');
const { Auth } = await import('./auth.mjs');
const env = process.env;
const data = env.DATA_DIR || path.resolve('data');
fs.mkdirSync(data, { recursive: true, mode: 0o700 });
const db = openDb(path.join(data, DB_FILE));
const auth = new Auth(db);

if (['nouveau-code', 'new-code'].includes(process.argv[2])) {
  const code = auth.reset();
  console.log(`Password cleared. Setup code: ${code}\nMot de passe effacé. Code d’installation : ${code}`);
  process.exit(0);
}

const { createServer } = await import('./server.mjs');
const { Searches } = await import('./search.mjs');
const { Registry } = await import('./sources/registry.mjs');
const { Osm } = await import('./sources/osm.mjs');
const { Overture } = await import('./sources/overture.mjs');
const { Access, Bio, Hotels, Rge, Schools, Services, Tourism } = await import('./sources/labels.mjs');
const { Foursquare } = await import('./sources/foursquare.mjs');
const { Regions } = await import('./sources/regions.mjs');
const { Areas } = await import('./sources/areas.mjs');
const { Norway } = await import('./sources/registers.mjs');
const { Banco } = await import('./sources/banco.mjs');
const { Archive } = await import('./sources/archive.mjs');
const { Directories } = await import('./sources/directories.mjs');
const { Domains } = await import('./sources/domains.mjs');
const { Portals } = await import('./sources/portals.mjs');
const { Places } = await import('./places.mjs');
const { undeliverable } = await import('./mail.mjs');
const { Updater } = await import('./update.mjs');

// Les services libres demandent à chaque logiciel de se nommer.
const agent = env.KNOCKADOR_AGENT || `Knockador/${version} (+https://github.com/flocom/Knockador)`;
const osm = new Osm({ agent });
const searches = new Searches({
  db, agent, undeliverable, registry: new Registry({ agent }), osm, services: new Services({ agent }), hotels: new Hotels({ agent }), access: new Access({ agent }), tourism: new Tourism({ agent }), registers: { NO: new Norway({ agent }) }, areas: new Areas({ agent, cache: path.join(data, 'cache') }), regions: new Regions({ agent }), portals: new Portals({ osm, agent }),
  domains: new Domains({ agent, cache: path.join(data, 'cache') }),
  overture: new Overture({ agent, cache: path.join(data, 'cache') }), labels: [new Rge({ agent }), new Bio({ agent }), new Schools({ agent })],
  archive: new Archive({ agent, cache: path.join(data, 'cache') }),
  banco: new Banco({ agent }),
  foursquare: new Foursquare({ agent, cache: path.join(data, 'cache') }),
  directories: new Directories({ agent, cache: path.join(data, 'cache') }),
});
const server = createServer({ auth, searches, places: new Places({ agent }), version });

let closing;
function close(code, before) {
  closing ??= (async () => {
    updater?.stop();
    searches.stop();
    server.closeIdleConnections();
    setTimeout(() => server.closeAllConnections(), 5000).unref();
    await new Promise((r) => server.close(r));
    try {
      before?.();
    } catch (e) {
      console.error(`Mise à jour abandonnée : ${e.message}`);
      code = 1;
    }
    db.close();
    process.exit(code);
  })();
  return closing;
}

// Sans le lanceur (en développement), rien ne se met à jour tout seul.
const updater = env.KNOCKADOR_SUPERVISED && env.KNOCKADOR_UPDATE_URL !== ''
  ? new Updater({
      base: env.KNOCKADOR_UPDATE_URL || 'https://github.com/flocom/Knockador/releases/latest/download',
      data, version, agent, idle: () => searches.idle,
      ...(env.KNOCKADOR_UPDATE_MS && { every: Number(env.KNOCKADOR_UPDATE_MS), first: Number(env.KNOCKADOR_UPDATE_MS) }),
      // La base est copiée au repos : une version ratée rend ainsi les données intactes.
      restart: (v, versions) => close(RESTART, () => {
        fs.rmSync(versions.copy, { force: true });
        db.prepare('VACUUM INTO ?').run(versions.copy);
        fs.chmodSync(versions.copy, 0o600);
        versions.prepare(v);
      }),
    })
  : null;

process.on('SIGTERM', () => close(0));
process.on('SIGINT', () => close(0));

server.on('error', (e) => {
  console.error(`Démarrage impossible : ${e.message}`);
  process.exit(1);
});
server.listen(Number(env.PORT) || 8790, env.HOST || '127.0.0.1', () => {
  console.log(`Knockador ${version} est prêt.`);
  if (!auth.configured) console.log(`\n  Open Knockador in your browser and enter this setup code: ${auth.code()}\n  Ouvrez Knockador dans votre navigateur et saisissez ce code d’installation : ${auth.code()}\n`);
  process.send?.('ready');
  updater?.start();
});
