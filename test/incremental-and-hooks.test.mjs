import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cliPath = path.join(repoRoot, 'quarkify.mjs');

async function withTempWorkspace(fn) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'quarkify-inc-hooks-'));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function runQuarkify(args) {
  return spawnSync(process.execPath, [cliPath, ...args], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
}

test('incremental manifest caches unchanged files, rebuilds modified files, cleans deleted files, and respects --full', async () => {
  await withTempWorkspace(async (workspace) => {
    const srcDir = path.join(workspace, 'src');
    const outDir = path.join(workspace, 'out');
    await mkdir(srcDir, { recursive: true });

    await writeFile(path.join(srcDir, 'a.js'), 'export function alpha() { return beta(); }\n', 'utf8');
    await writeFile(path.join(srcDir, 'b.js'), 'export function beta() { return 1; }\n', 'utf8');

    const configPath = path.join(workspace, 'config.json');
    await writeFile(configPath, JSON.stringify({
      name: 'incremental-test',
      srcDir,
      outDir,
      sourceFiles: ['**/*.js'],
      perfData: {},
    }), 'utf8');

    // Run 1: full build
    const r1 = runQuarkify([configPath]);
    assert.equal(r1.status, 0, r1.stderr || r1.stdout);
    assert.ok(existsSync(path.join(outDir, '.quarkify-manifest.json')));
    assert.match(r1.stdout, /\[\+\] 분해 중: a\.js/);
    assert.match(r1.stdout, /\[\+\] 분해 중: b\.js/);

    // Run 2: unchanged -> 0 rebuilt, 2 cached
    const r2 = runQuarkify([configPath]);
    assert.equal(r2.status, 0, r2.stderr || r2.stdout);
    assert.match(r2.stdout, /0개 재빌드 \/ 2개 캐시 \/ 0개 삭제/);
    assert.doesNotMatch(r2.stdout, /\[\+\] 분해 중:/);

    // Run 3: modify only b.js (add gamma, keep beta) -> 1 rebuilt, 1 cached
    await writeFile(
      path.join(srcDir, 'b.js'),
      'export function beta() { return gamma(); }\nexport function gamma() { return 2; }\n',
      'utf8',
    );
    const r3 = runQuarkify([configPath]);
    assert.equal(r3.status, 0, r3.stderr || r3.stdout);
    assert.match(r3.stdout, /1개 재빌드 \/ 1개 캐시 \/ 0개 삭제/);
    assert.match(r3.stdout, /\[\+\] 분해 중: b\.js/);
    assert.doesNotMatch(r3.stdout, /\[\+\] 분해 중: a\.js/);

    const tsvAfterEdit = await readFile(path.join(outDir, 'symbols.tsv'), 'utf8');
    assert.match(tsvAfterEdit, /\tgamma\t/);

    // Run 4: delete a.js -> 0 rebuilt, 1 cached, 1 deleted, stale folder & called_by cleaned
    await rm(path.join(srcDir, 'a.js'));
    const r4 = runQuarkify([configPath]);
    assert.equal(r4.status, 0, r4.stderr || r4.stdout);
    assert.match(r4.stdout, /0개 재빌드 \/ 1개 캐시 \/ 1개 삭제/);
    assert.ok(!existsSync(path.join(outDir, 'quark', 'file__a.js')));
    assert.ok(!existsSync(path.join(outDir, 'quark', 'file__b.js', 'fn__beta', 'called_by')));

    // Run 5: --full forces rebuild without incremental reuse
    const r5 = runQuarkify(['--full', configPath]);
    assert.equal(r5.status, 0, r5.stderr || r5.stdout);
    assert.doesNotMatch(r5.stdout, /증분 갱신:/);
    assert.match(r5.stdout, /\[\+\] 분해 중: b\.js/);

    // Run 6: switching --depth triggers full rebuild
    const r6 = runQuarkify(['--depth', 'stmt', configPath]);
    assert.equal(r6.status, 0, r6.stderr || r6.stdout);
    assert.doesNotMatch(r6.stdout, /증분 갱신:/);
    const betaEntries = await readdir(path.join(outDir, 'quark', 'file__b.js', 'fn__beta'));
    assert.ok(betaEntries.includes('return'), betaEntries.join('\n'));
  });
});

test('--install-hooks and --uninstall-hooks manage git hooks without clobbering existing content', async () => {
  await withTempWorkspace(async (workspace) => {
    const init = spawnSync('git', ['init', workspace], { encoding: 'utf8' });
    assert.equal(init.status, 0, init.stderr);

    const hooksDir = path.join(workspace, '.git', 'hooks');
    const postCommitPath = path.join(hooksDir, 'post-commit');
    const postCheckoutPath = path.join(hooksDir, 'post-checkout');
    await writeFile(postCommitPath, '#!/bin/sh\necho "existing-user-hook"\n', 'utf8');

    const installRes = runQuarkify(['--install-hooks', workspace]);
    assert.equal(installRes.status, 0, installRes.stderr || installRes.stdout);

    const commitHook = await readFile(postCommitPath, 'utf8');
    const checkoutHook = await readFile(postCheckoutPath, 'utf8');
    assert.match(commitHook, /echo "existing-user-hook"/);
    assert.match(commitHook, /# >>> quarkify-hook >>>/);
    assert.match(commitHook, /analyze\.mjs/);
    assert.match(checkoutHook, /# >>> quarkify-hook >>>/);

    // Installing twice is idempotent
    const reinstallRes = runQuarkify(['--install-hooks', workspace]);
    assert.equal(reinstallRes.status, 0, reinstallRes.stderr || reinstallRes.stdout);
    const commitHookAgain = await readFile(postCommitPath, 'utf8');
    assert.equal(commitHookAgain.split('# >>> quarkify-hook >>>').length - 1, 1);

    // Uninstall removes only managed block, keeping pre-existing hook and removing created-from-scratch hook
    const uninstallRes = runQuarkify(['--uninstall-hooks', workspace]);
    assert.equal(uninstallRes.status, 0, uninstallRes.stderr || uninstallRes.stdout);
    const commitHookAfter = await readFile(postCommitPath, 'utf8');
    assert.match(commitHookAfter, /echo "existing-user-hook"/);
    assert.doesNotMatch(commitHookAfter, /quarkify-hook/);
    assert.equal(existsSync(postCheckoutPath), false);
  });
});
