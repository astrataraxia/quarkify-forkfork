#!/usr/bin/env node
/**
 * Corpus regression & latency verification harness.
 *
 * Usage:
 *   node scripts/verify-corpus.mjs /path/to/repo1 /path/to/repo2
 *   QUARKIFY_CORPUS=/path/to/repo1,/path/to/repo2 npm run verify:corpus
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const binPath = path.join(repoRoot, 'bin', 'quarkify.mjs');

function resolveTargets(argv) {
  if (argv.length > 0) return argv.map((p) => path.resolve(p));
  if (process.env.QUARKIFY_CORPUS) {
    return process.env.QUARKIFY_CORPUS.split(',').map((s) => s.trim()).filter(Boolean).map((p) => path.resolve(p));
  }
  const defaults = ['/home/sykim92/source/raider', '/home/sykim92/source/text_viewer'].filter((p) => fs.existsSync(p));
  return defaults;
}

function gitStatusShort(dir) {
  const res = spawnSync('git', ['-C', dir, 'status', '--short'], { encoding: 'utf8' });
  return res.status === 0 ? res.stdout : null;
}

function checkSymlinks(dir) {
  let total = 0;
  let broken = 0;
  const walk = (cur) => {
    if (!fs.existsSync(cur)) return;
    for (const e of fs.readdirSync(cur, { withFileTypes: true })) {
      const full = path.join(cur, e.name);
      if (e.isSymbolicLink()) {
        total++;
        const target = fs.readlinkSync(full);
        if (!fs.existsSync(path.resolve(cur, target))) broken++;
      } else if (e.isDirectory()) {
        walk(full);
      }
    }
  };
  walk(dir);
  return { total, broken };
}

const targets = resolveTargets(process.argv.slice(2));
if (targets.length === 0) {
  console.error('No corpus repositories provided. Pass paths as arguments or set QUARKIFY_CORPUS.');
  process.exit(1);
}

let failed = false;
const rows = [];

for (const target of targets) {
  const name = path.basename(target);
  const gitBefore = gitStatusShort(target);

  const t0 = performance.now();
  const cold = spawnSync(process.execPath, [binPath, 'sync', '--full', '--strict-coverage', target], {
    cwd: target,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  const coldMs = Math.round(performance.now() - t0);

  const t1 = performance.now();
  const warmMap = spawnSync(process.execPath, [binPath, 'map', '--dir', target], {
    cwd: target,
    encoding: 'utf8',
  });
  const warmMs = Math.round(performance.now() - t1);

  const outDir = path.join(target, '.quarkify', 'output');
  const links = checkSymlinks(outDir);
  const gitAfter = gitStatusShort(target);
  const gitClean = gitBefore === gitAfter;

  const covLine = cold.stdout.split(/\r?\n/).find((l) => l.includes('심볼 커버리지'))?.trim() || '-';
  const symsCount = fs.existsSync(path.join(outDir, 'symbols.tsv'))
    ? fs.readFileSync(path.join(outDir, 'symbols.tsv'), 'utf8').trim().split('\n').length - 1
    : 0;
  const edgesCount = fs.existsSync(path.join(outDir, 'graph.json'))
    ? (JSON.parse(fs.readFileSync(path.join(outDir, 'graph.json'), 'utf8')).edges || []).length
    : 0;

  const ok = cold.status === 0 && warmMap.status === 0 && links.broken === 0 && gitClean;
  if (!ok) {
    failed = true;
    console.error(`\n[FAIL] ${name} (${target})`);
    if (cold.status !== 0) console.error(cold.stderr || cold.stdout);
    if (warmMap.status !== 0) console.error(warmMap.stderr || warmMap.stdout);
    if (links.broken > 0) console.error(`Broken symlinks: ${links.broken}`);
    if (!gitClean) console.error(`Git status changed!\nBefore:\n${gitBefore}\nAfter:\n${gitAfter}`);
  }

  rows.push({
    repo: name,
    ok: ok ? 'PASS' : 'FAIL',
    symbols: symsCount,
    edges: edgesCount,
    coldMs: `${coldMs}ms`,
    warmMapMs: `${warmMs}ms`,
    links: `${links.total} (broken:${links.broken})`,
    gitClean,
    coverage: covLine.replace(/.*심볼 커버리지:\s*/, ''),
  });
}

console.table(rows);
if (failed) process.exit(1);
