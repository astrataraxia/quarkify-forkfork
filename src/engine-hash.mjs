import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

function collectMjsFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectMjsFiles(full, out);
    else if (entry.name.endsWith('.mjs')) out.push(full);
  }
  return out;
}

export function computeEngineHash(repoRoot) {
  const hash = createHash('sha256');
  const targets = [
    path.join(repoRoot, 'quarkify.mjs'),
    ...collectMjsFiles(path.join(repoRoot, 'src')),
  ];
  for (const file of targets) {
    if (!fs.existsSync(file)) continue;
    hash.update(path.relative(repoRoot, file));
    hash.update('\0');
    hash.update(fs.readFileSync(file));
    hash.update('\0');
  }
  return hash.digest('hex');
}
