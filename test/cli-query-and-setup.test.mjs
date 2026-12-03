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

test('quarkify CLI supports PageRank/Bridge map, blast, path, focus, and git delta with cached baseline', async () => {
  await withTempWorkspace(async (projectRoot) => {
    await mkdir(path.join(projectRoot, 'src', 'api'), { recursive: true });
    await mkdir(path.join(projectRoot, 'src', 'service'), { recursive: true });
    await mkdir(path.join(projectRoot, 'src', 'db'), { recursive: true });
    await mkdir(path.join(projectRoot, 'test'), { recursive: true });

    await writeFile(path.join(projectRoot, 'src', 'db', 'repo.ts'), [
      'export function saveOrder(id: string) {',
      '  return id.trim();',
      '}',
      'export function auditOrder(id: string) {',
      '  return id.toUpperCase();',
      '}',
    ].join('\n'));
    await writeFile(path.join(projectRoot, 'src', 'service', 'order.ts'), [
      'import { saveOrder } from "../db/repo";',
      'export function processOrder(id: string) {',
      '  return saveOrder(id);',
      '}',
    ].join('\n'));
    await writeFile(path.join(projectRoot, 'src', 'api', 'route.ts'), [
      'import { processOrder } from "../service/order";',
      'export function POST(id: string) {',
      '  return processOrder(id);',
      '}',
    ].join('\n'));
    await writeFile(path.join(projectRoot, 'test', 'order.test.ts'), [
      'import { processOrder } from "../src/service/order";',
      'export function testOrderFlow() {',
      '  return processOrder("ord-1");',
      '}',
    ].join('\n'));

    // Initialize a git repository with baseline commit
    const git = (args) =>
      spawnSync('git', args, {
        cwd: projectRoot,
        encoding: 'utf8',
        env: {
          ...process.env,
          GIT_AUTHOR_NAME: 'Test',
          GIT_AUTHOR_EMAIL: 'test@example.com',
          GIT_COMMITTER_NAME: 'Test',
          GIT_COMMITTER_EMAIL: 'test@example.com',
        },
      });
    assert.equal(git(['init']).status, 0);
    assert.equal(git(['add', '.']).status, 0);
    assert.equal(git(['commit', '-m', 'baseline']).status, 0);

    // 1) map includes PageRank Flow Hubs and Cross-Module Bridges
    const mapRes = runBin(['map'], projectRoot);
    assert.equal(mapRes.status, 0, mapRes.stderr || mapRes.stdout);
    assert.match(mapRes.stdout, /## Top Flow Hubs \(PageRank\)/);
    assert.match(mapRes.stdout, /## Cross-Module Bridges/);
    assert.match(mapRes.stdout, /processOrder/);

    // 2) blast traces N-hop reverse callers, entrypoints, and tests
    const blastRes = runBin(['blast', 'saveOrder', '--depth', '3', '--no-sync'], projectRoot);
    assert.equal(blastRes.status, 0, blastRes.stderr || blastRes.stdout);
    assert.match(blastRes.stdout, /# Quarkify Blast: saveOrder/);
    assert.match(blastRes.stdout, /## Impacted Entrypoints/);
    assert.match(blastRes.stdout, /POST/);
    assert.match(blastRes.stdout, /## Impacted Tests/);
    assert.match(blastRes.stdout, /testOrderFlow/);

    // 3) path finds shortest call chain from POST -> saveOrder
    const pathRes = runBin(['path', 'POST', 'saveOrder', '--no-sync'], projectRoot);
    assert.equal(pathRes.status, 0, pathRes.stderr || pathRes.stdout);
    assert.match(pathRes.stdout, /Shortest path \(2 hop\(s\)\)/);
    assert.match(pathRes.stdout, /processOrder/);
    assert.match(pathRes.stdout, /saveOrder/);

    // 4) focus outputs Minimal Read Set within budget
    const focusRes = runBin(['focus', 'processOrder', '--budget', '3', '--no-sync'], projectRoot);
    assert.equal(focusRes.status, 0, focusRes.stderr || focusRes.stdout);
    assert.match(focusRes.stdout, /# Quarkify Focus: processOrder/);
    assert.match(focusRes.stdout, /\[seed\]/);
    assert.match(focusRes.stdout, /## Quick Read Commands/);

    // 5) delta detects new connection, coupling change, and caches HEAD baseline
    await writeFile(path.join(projectRoot, 'src', 'service', 'order.ts'), [
      'import { saveOrder, auditOrder } from "../db/repo";',
      'export function processOrder(id: string) {',
      '  auditOrder(id);',
      '  return saveOrder(id);',
      '}',
    ].join('\n'));

    const deltaRes1 = runBin(['delta'], projectRoot);
    assert.equal(deltaRes1.status, 0, deltaRes1.stderr || deltaRes1.stdout);
    assert.match(deltaRes1.stdout, /# Quarkify Delta: HEAD/);
    assert.match(deltaRes1.stdout, /## Added Connections \(\+1\)/);
    assert.match(deltaRes1.stdout, /processOrder .*-> auditOrder/);
    assert.match(deltaRes1.stdout, /\[cross-module\]/);
    assert.match(deltaRes1.stdout, /## Recommended Tests/);
    assert.match(deltaRes1.stdout, /testOrderFlow/);

    // Second delta run reuses cached HEAD snapshot
    const deltaRes2 = runBin(['delta', '--no-sync'], projectRoot);
    assert.equal(deltaRes2.status, 0, deltaRes2.stderr || deltaRes2.stdout);
    assert.match(deltaRes2.stdout, /\[cached baseline\]/);
  });
});
