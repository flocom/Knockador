// Fabrique les fichiers d'une version : dist/knockador.json.gz et dist/version.json.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

export function bundle(root, out, version) {
  const files = {};
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  if (version) pkg.version = version;
  files['package.json'] = Buffer.from(JSON.stringify(pkg)).toString('base64');
  for (const dir of ['launcher', 'src', 'public']) {
    for (const f of fs.readdirSync(path.join(root, dir), { recursive: true, withFileTypes: true })) {
      if (!f.isFile() || f.name.startsWith('.')) continue;
      const full = path.join(f.parentPath, f.name);
      files[path.relative(root, full).split(path.sep).join('/')] = fs.readFileSync(full).toString('base64');
    }
  }
  const raw = gzipSync(JSON.stringify({ files }), { level: 9 });
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'knockador.json.gz'), raw);
  const info = { version: pkg.version, sha256: createHash('sha256').update(raw).digest('hex'), node: 22 };
  fs.writeFileSync(path.join(out, 'version.json'), JSON.stringify(info));
  return info;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  console.log(bundle(root, path.join(root, 'dist')).version);
}
