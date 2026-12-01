import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cp, mkdtemp, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cliPath = path.join(repoRoot, 'quarkify.mjs');

async function withTempWorkspace(fn) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'quarkify-js-fixes-'));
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

test('JS/TS class methods, modifiers, and arrow fields materialize without fake local fields', async () => {
  await withTempWorkspace(async (workspace) => {
    const srcDir = path.join(workspace, 'src');
    const outDir = path.join(workspace, 'out');
    await mkdir(srcDir, { recursive: true });
    await writeFile(path.join(srcDir, 'Widget.ts'), [
      'export class WidgetController {',
      '  private count: number = 0;',
      '  static readonly maxItems = 10;',
      '',
      '  constructor(initial: number) {',
      '    let temp = initial;',
      '    if (temp < 0) {',
      '      break_here: temp = 0;',
      '    }',
      '    this.count = temp;',
      '  }',
      '',
      '  async fetchItems(',
      '    limit: number,',
      '  ): Promise<number> {',
      '    const localVar = limit;',
      '    for (let i = 0; i < localVar; i++) {',
      '      if (i > 5) break;',
      '    }',
      '    return this.count;',
      '  }',
      '',
      '  static create() {',
      '    return new WidgetController(1);',
      '  }',
      '',
      '  onReady = (ok: boolean) => {',
      '    return ok;',
      '  };',
      '}',
      '',
    ].join('\n'), 'utf8');

    const configPath = path.join(workspace, 'config.json');
    await writeFile(configPath, JSON.stringify({
      name: 'ts-class-methods',
      srcDir,
      outDir,
      sourceFiles: ['Widget.ts'],
      perfData: {},
    }), 'utf8');

    const res = runQuarkify(configPath, ['--strict-coverage']);
    assert.equal(res.status, 0, `${res.stdout}\n${res.stderr}`);

    const entries = await listRelativeEntries(path.join(outDir, 'quark', 'file__Widget.ts', 'class__WidgetController'));
    for (const method of ['constructor', 'fetchItems', 'create', 'onReady']) {
      assert.ok(entries.includes(`fn__${method}`), `missing fn__${method}:\n${entries.join('\n')}`);
    }
    assert.ok(entries.includes('field__count'), entries.join('\n'));
    assert.ok(entries.includes('field__maxItems'), entries.join('\n'));
    for (const bogus of ['field__temp', 'field__localVar', 'field__i', 'field__break', 'field__limit']) {
      assert.ok(!entries.includes(bogus), `unexpected fake field ${bogus}`);
    }
  });
});

test('stmt mode does not emit self-call for function declaration and ignores template literals in coverage', async () => {
  await withTempWorkspace(async (workspace) => {
    const srcDir = path.join(workspace, 'src');
    const outDir = path.join(workspace, 'out');
    await mkdir(srcDir, { recursive: true });
    await writeFile(path.join(srcDir, 'viewer.js'), [
      'export function renderPage(title) {',
      '  const html = `',
      '    <script>',
      '      function fakeInTemplate() { return 1; }',
      '    </script>',
      '  `;',
      '  return escapeHtml(title) + html;',
      '}',
      'function escapeHtml(s) { return s; }',
      '',
    ].join('\n'), 'utf8');

    const configPath = path.join(workspace, 'config.json');
    await writeFile(configPath, JSON.stringify({
      name: 'no-self-call-template',
      srcDir,
      outDir,
      sourceFiles: ['viewer.js'],
      perfData: {},
    }), 'utf8');

    const res = runQuarkify(configPath, ['--depth', 'stmt', '--strict-coverage']);
    assert.equal(res.status, 0, `${res.stdout}\n${res.stderr}`);

    const renderEntries = await listRelativeEntries(path.join(outDir, 'quark', 'file__viewer.js', 'fn__renderPage'));
    assert.ok(!renderEntries.some((e) => e.endsWith('call__renderPage')), renderEntries.join('\n'));
    assert.ok(renderEntries.some((e) => e.endsWith('call__escapeHtml')), renderEntries.join('\n'));
    assert.ok(!renderEntries.some((e) => e.includes('fakeInTemplate')), renderEntries.join('\n'));
  });
});

test('self-analysis of quarkify.mjs and analyze.mjs passes --strict-coverage at 100%', async () => {
  await withTempWorkspace(async (workspace) => {
    const srcDir = path.join(workspace, 'src');
    const outDir = path.join(workspace, 'out');
    await mkdir(path.join(srcDir, 'skills', 'analyze', 'scripts'), { recursive: true });
    await cp(path.join(repoRoot, 'quarkify.mjs'), path.join(srcDir, 'quarkify.mjs'));
    await cp(
      path.join(repoRoot, 'skills', 'analyze', 'scripts', 'analyze.mjs'),
      path.join(srcDir, 'skills', 'analyze', 'scripts', 'analyze.mjs'),
    );

    const configPath = path.join(workspace, 'config.json');
    await writeFile(configPath, JSON.stringify({
      name: 'self-analysis',
      srcDir,
      outDir,
      sourceFiles: ['quarkify.mjs', 'skills/analyze/scripts/analyze.mjs'],
      perfData: {},
    }), 'utf8');

    const res = runQuarkify(configPath, ['--strict-coverage']);
    assert.equal(res.status, 0, `${res.stdout}\n${res.stderr}`);
    assert.match(res.stdout, /\(100\.0%\)/);

    const engineEntries = await listRelativeEntries(path.join(outDir, 'quark', 'file__quarkify.mjs', 'class__QuarkFolderEngine'));
    for (const method of ['planFileFolders', 'auditSymbolCoverage', 'processCStyle', 'buildMirrors', 'buildCallGraph', 'writeHtmlViewer']) {
      assert.ok(engineEntries.includes(`fn__${method}`), `missing QuarkFolderEngine.${method}`);
    }

    const analyzeEntries = await listRelativeEntries(path.join(outDir, 'quark', 'file__skills_analyze_scripts_analyze.mjs'));
    assert.ok(analyzeEntries.includes('fn__discoverSourceFiles/fn__visit'), analyzeEntries.join('\n'));
  });
});
