import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { Versions, newer } from '../launcher/versions.mjs';
import { bundle } from '../scripts/bundle.mjs';
import { DatabaseSync } from 'node:sqlite';
import { fake, until } from './help.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const image = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;

function temp(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'knockador-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}

async function freePort() {
  const net = await import('node:net');
  const s = net.createServer();
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const { port } = s.address();
  await new Promise((r) => s.close(r));
  return port;
}

/** Lance le vrai lanceur devant une fausse page de versions GitHub. */
async function run(t, { version, change, tamper }) {
  const data = temp(t);
  const src = temp(t);
  const out = temp(t);
  for (const d of ['launcher', 'src', 'public', 'package.json']) fs.cpSync(path.join(root, d), path.join(src, d), { recursive: true });
  change?.(src);
  const info = bundle(src, out, version);
  if (tamper) info.sha256 = '0'.repeat(64);
  const url = await fake(t, (u) => (u.pathname === '/version.json' ? info : fs.readFileSync(path.join(out, 'knockador.json.gz'))));
  const port = await freePort();
  const p = spawn(process.execPath, [path.join(root, 'launcher', 'launcher.mjs')], {
    env: { ...process.env, DATA_DIR: data, HOST: '127.0.0.1', PORT: String(port), KNOCKADOR_UPDATE_URL: url, KNOCKADOR_UPDATE_MS: '300', KNOCKADOR_TRIAL_MS: '4000' },
  });
  let logs = '';
  p.stdout.on('data', (x) => (logs += x));
  p.stderr.on('data', (x) => (logs += x));
  const ended = new Promise((r) => p.on('close', r));
  t.after(async () => (p.kill('SIGTERM'), await ended));
  const live = () => fetch(`http://127.0.0.1:${port}/api/etat`).then((r) => r.json()).catch(() => null);
  return { data, live, logs: () => logs, p, ended, versions: new Versions(data) };
}

test('comparaison des versions', () => {
  assert.ok(newer('1.10.0', '1.9.9'));
  assert.ok(!newer('1.0.0', '1.0.0'));
  assert.ok(!newer('v2', '1.0.0'));
  assert.ok(!newer('../../x', '1.0.0'));
});

test('une nouvelle version s’installe seule et garde les données', async (t) => {
  const a = await run(t, { version: '900.0.0' });
  await until(async () => (await a.live())?.version === '900.0.0');
  await until(() => a.versions.load().active === '900.0.0');
  assert.deepEqual({ ...a.versions.load() }, { active: '900.0.0', trial: '', starts: 0, bad: [] });
  assert.ok(!fs.existsSync(a.versions.copy));
  // Le code d'installation créé par l'ancienne version est toujours celui de la nouvelle.
  const codes = [...a.logs().matchAll(/code d’installation : (\S+)/g)].map((m) => m[1]);
  assert.ok(codes.length >= 2);
  assert.equal(new Set(codes).size, 1);
  a.p.kill('SIGTERM');
  assert.equal(await a.ended, 0);
});

test('une version qui casse au démarrage est abandonnée et la base est remise en état', async (t) => {
  const a = await run(t, {
    version: '900.0.1',
    change: (src) => {
      const f = path.join(src, 'src', 'main.mjs');
      fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('const auth = new Auth(db);', "db.exec('DELETE FROM settings; PRAGMA user_version=99;'); process.exit(1);"));
    },
  });
  await until(() => a.versions.load().bad.includes('900.0.1'), 20_000);
  assert.equal((await until(a.live)).version, image);
  assert.equal(a.logs().match(/n'a pas démarré/g).length, 3);
  const db = new DatabaseSync(path.join(a.data, 'knockador.db'), { readOnly: true });
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 3);
  assert.equal(db.prepare("SELECT count(*) n FROM settings WHERE key='setup_code'").get().n, 1);
  db.close();
  await new Promise((r) => setTimeout(r, 1000));
  assert.equal(a.versions.load().trial, ''); // jamais reprise
});

test('un fichier modifié en route est refusé', async (t) => {
  const a = await run(t, { version: '900.0.2', tamper: true });
  await until(() => a.logs().includes('ne correspond pas à son empreinte'));
  assert.equal((await a.live()).version, image);
  assert.equal(a.versions.load().trial, '');
});
