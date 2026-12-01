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
  const dir = await mkdtemp(path.join(os.tmpdir(), 'quarkify-go-'));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('Go parser handles structs, interfaces, receiver methods, raw backtick strings, call graph, and strict coverage', async () => {
  await withTempWorkspace(async (workspace) => {
    const srcDir = path.join(workspace, 'src');
    const outDir = path.join(workspace, '.quarkify', 'output');
    await mkdir(srcDir, { recursive: true });

    await writeFile(path.join(srcDir, 'service.go'), [
      'package app',
      '',
      'import "strings"',
      '',
      'type UserStore struct {',
      '    Endpoint string',
      '    Retries  int',
      '}',
      '',
      'type Fetcher interface {',
      '    Fetch(id string) string',
      '}',
      '',
      'func (s *UserStore) Fetch(id string) string {',
      '    raw := `func FakeInsideBacktick() {}`',
      '    _ = raw',
      '    return normalizeId(id)',
      '}',
      '',
      'func normalizeId(id string) string {',
      '    return strings.TrimSpace(id)',
      '}',
      '',
      'func main() {',
      '    s := UserStore{Endpoint: "https://example.com"}',
      '    _ = s.Fetch(" 42 ")',
      '}',
    ].join('\n'));

    const configPath = path.join(workspace, '.quarkify', 'config.json');
    await mkdir(path.dirname(configPath), { recursive: true });
    await writeFile(configPath, JSON.stringify({
      srcDir,
      outDir,
      sourceFiles: ['service.go'],
    }, null, 2));

    const res = spawnSync(process.execPath, [cliPath, '--strict-coverage', '--full', configPath], {
      cwd: repoRoot,
      encoding: 'utf8',
    });

    assert.equal(res.status, 0, res.stderr || res.stdout);
    assert.match(res.stdout, /100\.0%\)/);

    const tsv = await readFile(path.join(outDir, 'symbols.tsv'), 'utf8');
    assert.match(tsv, /\bstruct\t-\tUserStore\b/);
    assert.match(tsv, /\binterface\t-\tFetcher\b/);
    assert.match(tsv, /\bfn\tUserStore\tFetch\b/);
    assert.match(tsv, /\bfn\t-\tnormalizeId\b/);
    assert.match(tsv, /\bfn\t-\tmain\b/);
    assert.doesNotMatch(tsv, /FakeInsideBacktick/);

    const structEntries = await readdir(path.join(outDir, 'quark', 'file__service.go', 'struct__UserStore'));
    assert.equal(structEntries.includes('field__Endpoint'), true, `Got: ${structEntries}`);
    assert.equal(structEntries.includes('field__Retries'), true, `Got: ${structEntries}`);

    const graph = JSON.parse(await readFile(path.join(outDir, 'graph.json'), 'utf8'));
    assert.equal(
      graph.edges.some((e) => e.from.includes('fn__Fetch') && e.to.includes('fn__normalizeId')),
      true,
    );
  });
});
