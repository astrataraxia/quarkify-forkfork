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
  const dir = await mkdtemp(path.join(os.tmpdir(), 'quarkify-rust-'));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('Rust parser handles structs, traits, impls, lifetimes, raw strings, attributes, call graph, and strict coverage', async () => {
  await withTempWorkspace(async (workspace) => {
    const srcDir = path.join(workspace, 'src');
    const outDir = path.join(workspace, '.quarkify', 'output');
    await mkdir(srcDir, { recursive: true });

    await writeFile(path.join(srcDir, 'lib.rs'), [
      'use std::fmt;',
      '',
      '#[derive(Debug, Clone)]',
      'pub struct UserStore {',
      '    pub base_url: String,',
      '    timeout_ms: u64,',
      '}',
      '',
      'pub enum AuthError {',
      '    Unauthorized,',
      '    Expired,',
      '}',
      '',
      'pub trait Loader {',
      '    fn load_id(&self, id: &str) -> Result<String, AuthError>;',
      '}',
      '',
      'impl UserStore {',
      '    pub fn new(base_url: String) -> Self {',
      '        let raw = r#"fn fake_inside_raw() {}"#;',
      '        let _ = raw;',
      '        Self { base_url, timeout_ms: 500 }',
      '    }',
      '',
      "    pub fn format_label<'a>(&'a self, name: &'a str) -> String {",
      '        normalize_name(name)',
      '    }',
      '}',
      '',
      'impl Loader for UserStore {',
      '    fn load_id(&self, id: &str) -> Result<String, AuthError> {',
      '        Ok(self.format_label(id))',
      '    }',
      '}',
      '',
      '#[get("/users/{id}")]',
      'pub async fn get_user(store: &UserStore, id: &str) -> String {',
      '    store.format_label(id)',
      '}',
      '',
      'fn normalize_name(name: &str) -> String {',
      '    name.trim().to_string()',
      '}',
    ].join('\n'));

    const configPath = path.join(workspace, '.quarkify', 'config.json');
    await mkdir(path.dirname(configPath), { recursive: true });
    await writeFile(configPath, JSON.stringify({
      srcDir,
      outDir,
      sourceFiles: ['lib.rs'],
    }, null, 2));

    const res = spawnSync(process.execPath, [cliPath, '--strict-coverage', '--full', configPath], {
      cwd: repoRoot,
      encoding: 'utf8',
    });

    assert.equal(res.status, 0, res.stderr || res.stdout);
    assert.match(res.stdout, /100\.0%\)/);

    const tsv = await readFile(path.join(outDir, 'symbols.tsv'), 'utf8');
    assert.match(tsv, /\bstruct\t-\tUserStore\b/);
    assert.match(tsv, /\benum\t-\tAuthError\b/);
    assert.match(tsv, /\btrait\t-\tLoader\b/);
    assert.match(tsv, /\bfn\tUserStore\tnew\b/);
    assert.match(tsv, /\bfn\tUserStore\tformat_label\b/);
    assert.match(tsv, /\bfn\tUserStore\tload_id\b/);
    assert.match(tsv, /\bfn\t-\tget_user\tweb_endpoint\b/);
    assert.match(tsv, /\bfn\t-\tnormalize_name\b/);
    assert.doesNotMatch(tsv, /fake_inside_raw/);

    const structEntries = await readdir(path.join(outDir, 'quark', 'file__lib.rs', 'struct__UserStore'));
    assert.equal(structEntries.includes('field__base_url'), true, `Got: ${structEntries}`);
    assert.equal(structEntries.includes('field__timeout_ms'), true, `Got: ${structEntries}`);

    const graph = JSON.parse(await readFile(path.join(outDir, 'graph.json'), 'utf8'));
    assert.equal(
      graph.edges.some((e) => e.from.includes('fn__format_label') && e.to.includes('fn__normalize_name')),
      true,
    );
  });
});
