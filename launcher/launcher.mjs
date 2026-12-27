// Lance la version la plus récente et revient à la précédente si une nouvelle ne démarre pas.
import { fork, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RESTART, Versions, newer } from './versions.mjs';

const home = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const image = JSON.parse(fs.readFileSync(path.join(home, 'package.json'), 'utf8')).version;
const data = process.env.DATA_DIR || '/data';
const patience = Number(process.env.KNOCKADOR_TRIAL_MS) || 60_000;
const versions = new Versions(data);

// Commande ponctuelle (« nouveau-code ») : même version que celle en service, sans toucher aux essais.
if (process.argv[2]) {
  const { active } = versions.load();
  const at = newer(active, image) && fs.existsSync(versions.dir(active)) ? versions.dir(active) : home;
  const { status } = spawnSync(process.execPath, [path.join(at, 'src', 'main.mjs'), ...process.argv.slice(2)], {
    stdio: 'inherit', env: { ...process.env, DATA_DIR: data },
  });
  process.exit(status ?? 1);
}

let child;
let stopping = false;
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => {
    stopping = true;
    child?.kill('SIGTERM');
  });
}

function run({ version, dir, trial }) {
  return new Promise((resolve) => {
    let ready = false;
    child = fork(path.join(dir || home, 'src', 'main.mjs'), [], {
      env: { ...process.env, DATA_DIR: data, KNOCKADOR_SUPERVISED: '1' },
    });
    const timer = trial && setTimeout(() => child.kill('SIGKILL'), patience);
    child.on('message', (m) => {
      if (m !== 'ready' || ready) return;
      ready = true;
      clearTimeout(timer);
      if (trial) {
        versions.confirm(version);
        console.log(`Mise à jour réussie : version ${version}.`);
      }
    });
    child.on('error', (e) => console.error(e.message));
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? 1, ready });
    });
  });
}

while (true) {
  const pick = versions.choose(image);
  const { code, ready } = await run(pick);
  if (stopping) process.exit(0);
  if (code === RESTART) continue;
  if (pick.trial && !ready) {
    console.error(`La version ${pick.version} n'a pas démarré.`);
    await new Promise((r) => setTimeout(r, 500));
    continue;
  }
  process.exit(code || 1); // Docker relance le conteneur
}
