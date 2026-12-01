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
  const dir = await mkdtemp(path.join(os.tmpdir(), 'quarkify-ts-tsx-'));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('TS/TSX parser handles JSX closing tags, memo(function ...), type aliases, enums, #private calls, roles, and strict coverage', async () => {
  await withTempWorkspace(async (workspace) => {
    const srcDir = path.join(workspace, 'src');
    await mkdir(path.join(srcDir, 'app', 'api', 'items'), { recursive: true });
    await mkdir(path.join(srcDir, 'components'), { recursive: true });

    await writeFile(path.join(srcDir, 'types.ts'), [
      'export type ItemId = string;',
      'export enum LoadState { Idle = "idle", Ready = "ready" }',
      'export class ItemCache {',
      '  #normalize(id: ItemId) { return id.trim(); }',
      '  lookup(id: ItemId) { return this.#normalize(id); }',
      '}',
    ].join('\n'));

    await writeFile(path.join(srcDir, 'app', 'api', 'items', 'route.ts'), [
      'import { ItemCache } from "../../../types";',
      'const cache = new ItemCache();',
      'export async function GET(id: string) {',
      '  return cache.lookup(id);',
      '}',
    ].join('\n'));

    await writeFile(path.join(srcDir, 'components', 'panel.tsx'), [
      'import { memo } from "react";',
      '',
      'function formatLabel(name: string) {',
      '  return name.toUpperCase();',
      '}',
      '',
      'export const ItemRow = memo(function ItemRow({ name }: { name: string }) {',
      '  const label = formatLabel(name);',
      '  return <div className="row"><span>{label}</span></div>;',
      '});',
      '',
      'export const QuickBadge = memo(({ text }: { text: string }) => {',
      '  return <span data-regex={/^[a-z]+$/i.test(text) ? "ok" : "no"}>{formatLabel(text)}</span>;',
      '});',
    ].join('\n'));

    const configPath = path.join(workspace, '.quarkify', 'config.json');
    const outDir = path.join(workspace, '.quarkify', 'output');
    await mkdir(path.dirname(configPath), { recursive: true });
    await writeFile(configPath, JSON.stringify({
      srcDir,
      outDir,
      sourceFiles: [
        'types.ts',
        'app/api/items/route.ts',
        'components/panel.tsx',
      ],
    }, null, 2));

    const res = spawnSync(process.execPath, [cliPath, '--strict-coverage', '--full', configPath], {
      cwd: repoRoot,
      encoding: 'utf8',
    });

    assert.equal(res.status, 0, res.stderr || res.stdout);
    assert.match(res.stdout, /100\.0%\)/);

    const tsv = await readFile(path.join(outDir, 'symbols.tsv'), 'utf8');
    assert.match(tsv, /\btype_alias\t-\tItemId\b/);
    assert.match(tsv, /\benum\t-\tLoadState\b/);
    assert.match(tsv, /\bclass\t-\tItemCache\b/);
    assert.match(tsv, /\bfn\tItemCache\t#normalize\b/);
    assert.match(tsv, /\bfn\tItemCache\tlookup\b/);
    assert.match(tsv, /app\/api\/items\/route\.ts\t[^\t]+\tfn\t-\tGET\tweb_endpoint\b/);
    assert.match(tsv, /\bfn\t-\tformatLabel\b/);
    assert.match(tsv, /\bfn\t-\tItemRow\b/);
    assert.match(tsv, /\bfn\t-\tQuickBadge\b/);

    // Verify call graph links across TSX and TS (#private call and JSX body calls)
    const lookupCalls = await readdir(
      path.join(outDir, 'quark', 'file__types.ts', 'class__ItemCache', 'fn__lookup', 'calls'),
    );
    assert.equal(lookupCalls.includes('ItemCache._normalize'), true, `Got: ${lookupCalls}`);

    const itemRowCalls = await readdir(
      path.join(outDir, 'quark', 'file__components_panel.tsx', 'fn__ItemRow', 'calls'),
    );
    assert.equal(itemRowCalls.includes('formatLabel'), true, `Got: ${itemRowCalls}`);
  });
});
