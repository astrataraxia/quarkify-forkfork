import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { lstat, mkdtemp, mkdir, readdir, readlink, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cliPath = path.join(repoRoot, 'quarkify.mjs');

async function withTempWorkspace(fn) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'quarkify-callgraph-'));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function runQuarkify(configPath, extraArgs = []) {
  return spawnSync(process.execPath, [cliPath, ...extraArgs, configPath], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
}

async function symlinksSupported(dir) {
  const target = path.join(dir, 'sym-target');
  const link = path.join(dir, 'sym-link');
  await mkdir(target, { recursive: true });
  try {
    await symlink('sym-target', link, 'dir');
    return { supported: true, relative: true };
  } catch (err) {
    if (err.code === 'EPERM' || err.code === 'EACCES') {
      if (process.platform === 'win32') {
        try {
          await symlink('sym-target', link, 'junction');
          return { supported: true, relative: false };
        } catch (junctionErr) {
          if (junctionErr.code === 'EPERM' || junctionErr.code === 'EACCES') return { supported: false, relative: false };
          throw junctionErr;
        }
      }
      return { supported: false, relative: false };
    }
    throw err;
  }
}

test('mirrors are real relative symlinks and calls/called_by + _axon build call graph', async (t) => {
  await withTempWorkspace(async (workspace) => {
    const symlinkCap = await symlinksSupported(workspace);
    if (!symlinkCap.supported) {
      t.skip('symlink creation is unavailable in this environment');
      return;
    }

    const srcDir = path.join(workspace, 'src');
    const outDir = path.join(workspace, 'out');
    await mkdir(srcDir, { recursive: true });

    await writeFile(path.join(srcDir, 'app.js'), [
      'class AlphaService {',
      '  run() {',
      '    return this.helper();',
      '  }',
      '  helper() {',
      '    return 1;',
      '  }',
      '}',
      'class BetaService {',
      '  helper() {',
      '    return 2;',
      '  }',
      '  dup() {',
      '    return 3;',
      '  }',
      '}',
      'class GammaService {',
      '  dup() {',
      '    return 4;',
      '  }',
      '}',
      'function entryController() {',
      '  const a = new AlphaService();',
      '  a.run();',
      '  dup();',
      '}',
      '',
    ].join('\n'), 'utf8');

    const configPath = path.join(workspace, 'config.json');
    await writeFile(configPath, JSON.stringify({
      name: 'callgraph-test',
      srcDir,
      outDir,
      sourceFiles: ['app.js'],
      perfData: {},
    }), 'utf8');

    const res = runQuarkify(configPath);
    assert.equal(res.status, 0, res.stderr || res.stdout);

    // 1. _mirror entries are real relative symlinks resolving to quark folders
    const roleDir = path.join(outDir, '_mirror', 'by_role', 'web_endpoint');
    const roleEntries = await readdir(roleDir);
    assert.ok(roleEntries.includes('file__app.js_fn__entryController'), roleEntries.join('\n'));
    const mirrorLink = path.join(roleDir, 'file__app.js_fn__entryController');
    assert.equal((await lstat(mirrorLink)).isSymbolicLink(), true);
    const mirrorRawTarget = await readlink(mirrorLink);
    if (symlinkCap.relative) {
      assert.equal(path.isAbsolute(mirrorRawTarget), false);
    }
    assert.equal(
      await realpath(mirrorLink),
      await realpath(path.join(outDir, 'quark', 'file__app.js', 'fn__entryController')),
    );

    // 2. this.helper() inside AlphaService resolves only to AlphaService.helper
    const alphaRunCalls = path.join(outDir, 'quark', 'file__app.js', 'class__AlphaService', 'fn__run', 'calls');
    const alphaCallLinks = await readdir(alphaRunCalls);
    assert.deepEqual(alphaCallLinks, ['AlphaService.helper']);
    assert.equal((await lstat(path.join(alphaRunCalls, 'AlphaService.helper'))).isSymbolicLink(), true);
    assert.equal(
      await realpath(path.join(alphaRunCalls, 'AlphaService.helper')),
      await realpath(path.join(outDir, 'quark', 'file__app.js', 'class__AlphaService', 'fn__helper')),
    );

    // BetaService.helper must not be called by AlphaService.run
    const betaHelperCalledByPath = path.join(outDir, 'quark', 'file__app.js', 'class__BetaService', 'fn__helper', 'called_by');
    await assert.rejects(() => lstat(betaHelperCalledByPath), /ENOENT/);

    // 3. entryController -> ambiguous dup() links carry ambiguous__ prefix
    const entryCalls = await readdir(path.join(outDir, 'quark', 'file__app.js', 'fn__entryController', 'calls'));
    assert.ok(entryCalls.some((name) => name.startsWith('ambiguous__dup__BetaService')), entryCalls.join('\n'));
    assert.ok(entryCalls.some((name) => name.startsWith('ambiguous__dup__GammaService')), entryCalls.join('\n'));

    // 4. Reverse called_by/ on AlphaService.helper points back to AlphaService.run
    const alphaHelperCalledBy = await readdir(path.join(outDir, 'quark', 'file__app.js', 'class__AlphaService', 'fn__helper', 'called_by'));
    assert.deepEqual(alphaHelperCalledBy, ['AlphaService.run']);

    // 5. _axon/calls and _axon/called_by contain real symlinks
    const axonCalledByEntries = await readdir(path.join(outDir, '_axon', 'called_by'));
    assert.ok(axonCalledByEntries.length > 0);
    const helperAxonDir = path.join(outDir, '_axon', 'called_by', 'file__app.js_class__AlphaService_fn__helper');
    const helperAxonLinks = await readdir(helperAxonDir);
    assert.deepEqual(helperAxonLinks, ['AlphaService.run']);
    assert.equal((await lstat(path.join(helperAxonDir, 'AlphaService.run'))).isSymbolicLink(), true);
  });
});
