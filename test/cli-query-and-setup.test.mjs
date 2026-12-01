import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { lstat, mkdir, mkdtemp, readFile, readlink, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const binPath = path.join(repoRoot, 'bin', 'quarkify.mjs');

async function withTempWorkspace(fn) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'quarkify-bin-test-'));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function runBin(args, cwd = repoRoot) {
  return spawnSync(process.execPath, [binPath, ...args], {
    cwd,
    encoding: 'utf8',
  });
}

test('quarkify CLI supports map, find, refs, role, read, open --print, and lazy auto-sync', async () => {
  await withTempWorkspace(async (projectRoot) => {
    await mkdir(path.join(projectRoot, 'src', 'api'), { recursive: true });
    await writeFile(path.join(projectRoot, 'src', 'store.ts'), [
      'export function loadItem(id: string) {',
      '  return id.trim();',
      '}',
    ].join('\n'));
    await writeFile(path.join(projectRoot, 'src', 'api', 'route.ts'), [
      'import { loadItem } from "../store";',
      'export function GET(id: string) {',
      '  return loadItem(id);',
      '}',
    ].join('\n'));

    // map auto-syncs without needing an explicit prior sync
    const mapRes = runBin(['map'], projectRoot);
    assert.equal(mapRes.status, 0, mapRes.stderr || mapRes.stdout);
    assert.match(mapRes.stdout, /# Quarkify Map:/);
    assert.match(mapRes.stdout, /## Modules/);
    assert.match(mapRes.stdout, /## Entrypoints/);
    assert.match(mapRes.stdout, /web_endpoint/);
    assert.match(mapRes.stdout, /loadItem/);

    // Dynamic project snapshot is written into ai_context_guide.txt
    const guide = await readFile(path.join(projectRoot, '.quarkify', 'output', 'ai_context_guide.txt'), 'utf8');
    assert.match(guide, /현재 프로젝트 스냅샷/);
    assert.match(guide, /quarkify map/);

    // find with --no-sync
    const findRes = runBin(['find', 'loadItem', '--no-sync'], projectRoot);
    assert.equal(findRes.status, 0, findRes.stderr || findRes.stdout);
    assert.match(findRes.stdout, /src\/store\.ts:L1-3 \| fn \| loadItem \| data_access \| calls:0 calledBy:1/);

    // refs shows calls and called_by with exact line ranges
    const refsRes = runBin(['refs', 'GET', '--no-sync'], projectRoot);
    assert.equal(refsRes.status, 0, refsRes.stderr || refsRes.stdout);
    assert.match(refsRes.stdout, /-> loadItem \(src\/store\.ts:L1-3\)/);

    const revRefsRes = runBin(['refs', 'loadItem', '--no-sync'], projectRoot);
    assert.equal(revRefsRes.status, 0, revRefsRes.stderr || revRefsRes.stdout);
    assert.match(revRefsRes.stdout, /<- GET \(src\/api\/route\.ts:L2-4\)/);

    // role lists symbols for web_endpoint
    const roleRes = runBin(['role', 'web_endpoint', '--no-sync'], projectRoot);
    assert.equal(roleRes.status, 0, roleRes.stderr || roleRes.stdout);
    assert.match(roleRes.stdout, /src\/api\/route\.ts:L2-4 \| fn \| GET/);

    // read prints only the symbol's slice
    const readRes = runBin(['read', 'loadItem', '--no-sync'], projectRoot);
    assert.equal(readRes.status, 0, readRes.stderr || readRes.stdout);
    assert.match(readRes.stdout, /=== src\/store\.ts:L1-3 ===/);
    assert.match(readRes.stdout, /export function loadItem/);

    // open --print outputs viewer path and file:// URL
    const openRes = runBin(['open', '--print', '--no-sync'], projectRoot);
    assert.equal(openRes.status, 0, openRes.stderr || openRes.stdout);
    assert.match(openRes.stdout, /\.quarkify\/output\/index\.html/);
    assert.match(openRes.stdout, /file:\/\//);

    // Lazy auto-sync picks up newly added function automatically
    await writeFile(path.join(projectRoot, 'src', 'store.ts'), [
      'export function loadItem(id: string) {',
      '  return id.trim();',
      '}',
      'export function saveItem(id: string) {',
      '  return loadItem(id);',
      '}',
    ].join('\n'));

    const newFindRes = runBin(['find', 'saveItem'], projectRoot);
    assert.equal(newFindRes.status, 0, newFindRes.stderr || newFindRes.stdout);
    assert.match(newFindRes.stdout, /src\/store\.ts:L4-6 \| fn \| saveItem/);
  });
});

test('quarkify setup symlinks global skills and cleanly uninstalls them', async () => {
  await withTempWorkspace(async (fakeHome) => {
    await mkdir(path.join(fakeHome, '.gemini', 'antigravity'), { recursive: true });
    await mkdir(path.join(fakeHome, '.claude'), { recursive: true });

    const setupRes = runBin(['setup', '--home', fakeHome]);
    assert.equal(setupRes.status, 0, setupRes.stderr || setupRes.stdout);

    const agyLink = path.join(fakeHome, '.gemini', 'antigravity', 'skills', 'quarkify');
    const claudeLink = path.join(fakeHome, '.claude', 'skills', 'quarkify');
    assert.equal((await lstat(agyLink)).isSymbolicLink(), true);
    assert.equal((await lstat(claudeLink)).isSymbolicLink(), true);
    assert.equal(await readlink(agyLink), path.join(repoRoot, 'skills', 'analyze'));
    assert.equal(await readlink(claudeLink), path.join(repoRoot, 'skills', 'analyze'));

    const uninstallRes = runBin(['setup', '--home', fakeHome, '--uninstall']);
    assert.equal(uninstallRes.status, 0, uninstallRes.stderr || uninstallRes.stdout);
    await assert.rejects(() => lstat(agyLink), { code: 'ENOENT' });
    await assert.rejects(() => lstat(claudeLink), { code: 'ENOENT' });
  });
});

test('quarkify sync --index-only skips HTML/symlinks and quarkify open generates HTML lazily', async () => {
  await withTempWorkspace(async (projectRoot) => {
    await mkdir(path.join(projectRoot, 'src'), { recursive: true });
    await writeFile(path.join(projectRoot, 'src', 'app.ts'), 'export function ping() { return 1; }\n');

    const syncRes = runBin(['sync', '--index-only', projectRoot], projectRoot);
    assert.equal(syncRes.status, 0, syncRes.stderr || syncRes.stdout);
    const outDir = path.join(projectRoot, '.quarkify', 'output');
    assert.equal((await readFile(path.join(outDir, 'symbols.tsv'), 'utf8')).includes('ping'), true);
    assert.equal((await readFile(path.join(outDir, 'graph.json'), 'utf8')).includes('"edges"'), true);
    await assert.rejects(() => lstat(path.join(outDir, 'index.html')), { code: 'ENOENT' });

    const openRes = runBin(['open', '--print'], projectRoot);
    assert.equal(openRes.status, 0, openRes.stderr || openRes.stdout);
    const html = await readFile(path.join(outDir, 'index.html'), 'utf8');
    assert.match(html, /hide-tests/);
    assert.match(html, /copy-cmd/);
  });
});
