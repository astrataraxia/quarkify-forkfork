import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cliPath = path.join(repoRoot, 'quarkify.mjs');

async function withTempWorkspace(fn) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'quarkify-py-cg-'));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('Python route decorators classify as web_endpoint and imports resolve call graph cleanly', async () => {
  await withTempWorkspace(async (workspace) => {
    const srcDir = path.join(workspace, 'src');
    const outDir = path.join(workspace, '.quarkify', 'output');
    await mkdir(srcDir, { recursive: true });

    await writeFile(path.join(srcDir, 'store.py'), [
      'def load_item(item_id: str) -> str:',
      '    return item_id.strip()',
    ].join('\n'));

    await writeFile(path.join(srcDir, 'api.py'), [
      'from store import load_item',
      '',
      '@app.get("/items/{item_id}")',
      'async def get_item(item_id: str):',
      '    return load_item(item_id)',
    ].join('\n'));

    const configPath = path.join(workspace, '.quarkify', 'config.json');
    await mkdir(path.dirname(configPath), { recursive: true });
    await writeFile(configPath, JSON.stringify({
      srcDir,
      outDir,
      sourceFiles: ['store.py', 'api.py'],
    }, null, 2));

    const res = spawnSync(process.execPath, [cliPath, '--strict-coverage', '--full', configPath], {
      cwd: repoRoot,
      encoding: 'utf8',
    });

    assert.equal(res.status, 0, res.stderr || res.stdout);
    assert.match(res.stdout, /100\.0%\)/);

    const tsv = await readFile(path.join(outDir, 'symbols.tsv'), 'utf8');
    assert.match(tsv, /api\.py\t[^\t]+\tfn\t-\tget_item\tweb_endpoint\b/);

    const graph = JSON.parse(await readFile(path.join(outDir, 'graph.json'), 'utf8'));
    assert.equal(
      graph.edges.some((e) => e.from.includes('fn__get_item') && e.to.includes('fn__load_item')),
      true,
    );
  });
});
