import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cliPath = path.join(repoRoot, 'quarkify.mjs');

async function withTempWorkspace(fn) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'quarkify-depth-loc-'));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function listRelativeEntries(dir, root = dir) {
  const entries = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    entries.push(path.relative(root, fullPath).split(path.sep).join('/'));
    if (entry.isDirectory()) {
      entries.push(...await listRelativeEntries(fullPath, root));
    }
  }
  return entries;
}

function runQuarkify(configPath, extraArgs = []) {
  return spawnSync(process.execPath, [cliPath, ...extraArgs, configPath], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
}

test('default --depth symbol omits statement folders while --depth stmt includes them', async () => {
  await withTempWorkspace(async (workspace) => {
    const srcDir = path.join(workspace, 'src');
    const outSymbol = path.join(workspace, 'out-symbol');
    const outStmt = path.join(workspace, 'out-stmt');
    await mkdir(srcDir, { recursive: true });
    await writeFile(path.join(srcDir, 'Service.java'), [
      '@RestController',
      'public class UserController {',
      '  private String role = "admin";',
      '  public int compute(int x) {',
      '    if (x > 0) {',
      '      return x + 1;',
      '    }',
      '    return 0;',
      '  }',
      '}',
      '',
    ].join('\n'), 'utf8');

    const cfgSym = path.join(workspace, 'cfg-sym.json');
    const cfgStmt = path.join(workspace, 'cfg-stmt.json');
    await writeFile(cfgSym, JSON.stringify({
      name: 'depth-symbol',
      srcDir,
      outDir: outSymbol,
      sourceFiles: ['Service.java'],
      perfData: {},
    }), 'utf8');
    await writeFile(cfgStmt, JSON.stringify({
      name: 'depth-stmt',
      srcDir,
      outDir: outStmt,
      sourceFiles: ['Service.java'],
      perfData: {},
    }), 'utf8');

    const symRes = runQuarkify(cfgSym);
    assert.equal(symRes.status, 0, symRes.stderr || symRes.stdout);
    const symEntries = await listRelativeEntries(path.join(outSymbol, 'quark'));
    assert.ok(symEntries.some((e) => e.endsWith('class__UserController/loc__L2-10')), symEntries.join('\n'));
    assert.ok(symEntries.some((e) => e.endsWith('class__UserController/annotation__RestController')), symEntries.join('\n'));
    assert.ok(symEntries.some((e) => e.endsWith('class__UserController/field__role')), symEntries.join('\n'));
    assert.ok(symEntries.some((e) => e.endsWith('class__UserController/fn__compute/loc__L4-9')), symEntries.join('\n'));
    assert.ok(!symEntries.some((e) => /(?:^|\/)stmt_\d+/.test(e)), symEntries.join('\n'));

    const stmtRes = runQuarkify(cfgStmt, ['--depth', 'stmt']);
    assert.equal(stmtRes.status, 0, stmtRes.stderr || stmtRes.stdout);
    const stmtEntries = await listRelativeEntries(path.join(outStmt, 'quark'));
    assert.ok(stmtEntries.some((e) => /(?:^|\/)stmt_0__if$/.test(e)), stmtEntries.join('\n'));
    assert.ok(stmtEntries.length > symEntries.length);
  });
});

test('invalid --depth value exits with error', async () => {
  await withTempWorkspace(async (workspace) => {
    const configPath = path.join(workspace, 'config.json');
    await writeFile(configPath, '{}', 'utf8');
    const res = runQuarkify(configPath, ['--depth', 'bogus']);
    assert.notEqual(res.status, 0);
    assert.match(res.stderr || res.stdout, /--depth/);
  });
});

test('loc__L<start>-<end> is accurate across JS, Python, Ruby, and Java', async () => {
  await withTempWorkspace(async (workspace) => {
    const srcDir = path.join(workspace, 'src');
    const outDir = path.join(workspace, 'out');
    await mkdir(srcDir, { recursive: true });

    await writeFile(path.join(srcDir, 'app.js'), [
      '// header',
      'function greet(name) {',
      '  return name;',
      '}',
      '',
    ].join('\n'), 'utf8');

    await writeFile(path.join(srcDir, 'worker.py'), [
      'class Worker:',
      '    def run(self):',
      '        x = 1',
      '        return x',
      '',
    ].join('\n'), 'utf8');

    await writeFile(path.join(srcDir, 'job.rb'), [
      'class SyncJob',
      '  def perform',
      '    work',
      '  end',
      'end',
      '',
    ].join('\n'), 'utf8');

    await writeFile(path.join(srcDir, 'Helper.java'), [
      'class Helper {',
      '  int doubleIt(int n) {',
      '    return n * 2;',
      '  }',
      '}',
      '',
    ].join('\n'), 'utf8');

    const configPath = path.join(workspace, 'config.json');
    await writeFile(configPath, JSON.stringify({
      name: 'loc-multi-lang',
      srcDir,
      outDir,
      sourceFiles: ['app.js', 'worker.py', 'job.rb', 'Helper.java'],
      perfData: {},
    }), 'utf8');

    const res = runQuarkify(configPath);
    assert.equal(res.status, 0, res.stderr || res.stdout);
    const entries = await listRelativeEntries(path.join(outDir, 'quark'));

    assert.ok(entries.includes('file__app.js/fn__greet/loc__L2-4'), entries.join('\n'));
    assert.ok(entries.includes('file__worker.py/class__Worker/loc__L1-4'), entries.join('\n'));
    assert.ok(entries.includes('file__worker.py/class__Worker/fn__run/loc__L2-4'), entries.join('\n'));
    assert.ok(entries.includes('file__job.rb/class__SyncJob/loc__L1-5'), entries.join('\n'));
    assert.ok(entries.includes('file__job.rb/class__SyncJob/fn__perform/loc__L2-4'), entries.join('\n'));
    assert.ok(entries.includes('file__Helper.java/class__Helper/loc__L1-5'), entries.join('\n'));
    assert.ok(entries.includes('file__Helper.java/class__Helper/fn__doubleIt/loc__L2-4'), entries.join('\n'));
  });
});

test('symbols.tsv lists accurate metadata and never leaks secret literals', async () => {
  await withTempWorkspace(async (workspace) => {
    const srcDir = path.join(workspace, 'src');
    const outDir = path.join(workspace, 'out');
    await mkdir(srcDir, { recursive: true });
    const secret = 'superSecretTokenValue987654321';

    await writeFile(path.join(srcDir, 'AuthService.java'), [
      `@Credential(token = "${secret}")`,
      'public class AuthService {',
      `  String apiKey = "${secret}";`,
      '  public boolean verify() {',
      '    return helper();',
      '  }',
      '  private boolean helper() {',
      '    return true;',
      '  }',
      '}',
      '',
    ].join('\n'), 'utf8');

    const configPath = path.join(workspace, 'config.json');
    await writeFile(configPath, JSON.stringify({
      name: 'symbols-tsv-test',
      srcDir,
      outDir,
      sourceFiles: ['AuthService.java'],
      perfData: {},
    }), 'utf8');

    const res = runQuarkify(configPath);
    assert.equal(res.status, 0, res.stderr || res.stdout);

    const tsv = await readFile(path.join(outDir, 'symbols.tsv'), 'utf8');
    const manifest = await readFile(path.join(outDir, '.quarkify-manifest.json'), 'utf8');
    assert.ok(!tsv.includes(secret), 'symbols.tsv must not contain secret literals');
    assert.ok(!manifest.includes(secret), 'manifest must not contain secret literals');

    const lines = tsv.trim().split('\n');
    assert.equal(lines[0], 'file\tlines\tkind\tcontainer\tname\trole\tcalls\tcalled_by\tquark_path');
    assert.ok(lines.some((l) => l === 'AuthService.java\tL4-6\tfn\tAuthService\tverify\tbusiness_logic\t1\t0\tquark/file__AuthService.java/class__AuthService/fn__verify'), tsv);
    assert.ok(lines.some((l) => l === 'AuthService.java\tL7-9\tfn\tAuthService\thelper\tutility\t0\t1\tquark/file__AuthService.java/class__AuthService/fn__helper'), tsv);
  });
});
