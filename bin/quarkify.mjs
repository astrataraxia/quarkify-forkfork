#!/usr/bin/env node
/**
 * Global AI-first CLI for Quarkify.
 *
 * Install once (`npm link` + `quarkify setup`), then run from any repository:
 *   quarkify [sync] [dir] [--full] [--depth symbol|stmt] [--strict-coverage]
 *   quarkify map [--top N] [--include-tests] [--dir <path>] [--no-sync]
 *   quarkify find <query> [--kind <k>] [--role <r>] [--limit N] [--dir <path>] [--no-sync]
 *   quarkify refs <symbol> [--dir <path>] [--no-sync]
 *   quarkify role [roleName] [--limit N] [--dir <path>] [--no-sync]
 *   quarkify read <symbol|file:Lstart-end> [--context N] [--dir <path>] [--no-sync]
 *   quarkify open [dir] [--print] [--no-sync]
 *   quarkify hook <install|uninstall> [dir]
 *   quarkify setup [--targets agy,claude,codex] [--home <dir>] [--uninstall]
 */

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { lstat, mkdir, readdir, readFile, readlink, realpath, rm, stat, symlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { analyze, discoverSourceFiles } from '../skills/analyze/scripts/analyze.mjs';
import { computeEngineHash } from '../src/engine-hash.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const ENGINE_PATH = path.join(REPO_ROOT, 'quarkify.mjs');
const SKILL_SOURCE_DIR = path.join(REPO_ROOT, 'skills', 'analyze');

function printHelp() {
  console.log(`quarkify — AI-first local code topology CLI (zero target-repo footprint)

Usage:
  quarkify [sync] [dir] [--full] [--depth symbol|stmt] [--strict-coverage]
  quarkify map [--top N] [--include-tests] [--dir <path>] [--no-sync]
  quarkify find <query> [--kind <k>] [--role <r>] [--limit N] [--dir <path>] [--no-sync]
  quarkify refs <symbol> [--dir <path>] [--no-sync]
  quarkify role [roleName] [--limit N] [--dir <path>] [--no-sync]
  quarkify read <symbol|file:Lstart-end> [--context N] [--dir <path>] [--no-sync]
  quarkify open [dir] [--print] [--no-sync]
  quarkify hook <install|uninstall> [dir]
  quarkify setup [--targets agy,claude,codex] [--uninstall]
  quarkify help

Notes:
  - Query commands (map/find/refs/role/read/open) auto-sync .quarkify/ incrementally unless --no-sync is passed.
  - All artifacts stay inside <projectRoot>/.quarkify/ (auto-gitignored via .quarkify/.gitignore).`);
}

function parseFlags(argv) {
  const flags = {
    dir: null,
    noSync: false,
    full: false,
    indexOnly: false,
    depth: null,
    strictCoverage: false,
    top: 10,
    limit: 40,
    kind: null,
    role: null,
    context: 0,
    print: false,
    includeTests: false,
    targets: null,
    home: null,
    uninstall: false,
  };
  const positional = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--no-sync') { flags.noSync = true; continue; }
    if (arg === '--full') { flags.full = true; continue; }
    if (arg === '--index-only') { flags.indexOnly = true; continue; }
    if (arg === '--strict-coverage') { flags.strictCoverage = true; continue; }
    if (arg === '--print') { flags.print = true; continue; }
    if (arg === '--include-tests') { flags.includeTests = true; continue; }
    if (arg === '--uninstall') { flags.uninstall = true; continue; }
    if (arg === '--dir' && argv[i + 1]) { flags.dir = argv[++i]; continue; }
    if (arg.startsWith('--dir=')) { flags.dir = arg.slice(6); continue; }
    if (arg === '--depth' && argv[i + 1]) { flags.depth = argv[++i]; continue; }
    if (arg.startsWith('--depth=')) { flags.depth = arg.slice(8); continue; }
    if (arg === '--top' && argv[i + 1]) { flags.top = Math.max(1, Number.parseInt(argv[++i], 10) || 10); continue; }
    if (arg.startsWith('--top=')) { flags.top = Math.max(1, Number.parseInt(arg.slice(6), 10) || 10); continue; }
    if (arg === '--limit' && argv[i + 1]) { flags.limit = Math.max(1, Number.parseInt(argv[++i], 10) || 40); continue; }
    if (arg.startsWith('--limit=')) { flags.limit = Math.max(1, Number.parseInt(arg.slice(8), 10) || 40); continue; }
    if (arg === '--kind' && argv[i + 1]) { flags.kind = argv[++i]; continue; }
    if (arg.startsWith('--kind=')) { flags.kind = arg.slice(7); continue; }
    if (arg === '--role' && argv[i + 1]) { flags.role = argv[++i]; continue; }
    if (arg.startsWith('--role=')) { flags.role = arg.slice(7); continue; }
    if (arg === '--context' && argv[i + 1]) { flags.context = Math.max(0, Number.parseInt(argv[++i], 10) || 0); continue; }
    if (arg.startsWith('--context=')) { flags.context = Math.max(0, Number.parseInt(arg.slice(10), 10) || 0); continue; }
    if (arg === '--targets' && argv[i + 1]) { flags.targets = argv[++i]; continue; }
    if (arg.startsWith('--targets=')) { flags.targets = arg.slice(10); continue; }
    if (arg === '--home' && argv[i + 1]) { flags.home = argv[++i]; continue; }
    if (arg.startsWith('--home=')) { flags.home = arg.slice(7); continue; }
    if (arg.startsWith('--')) {
      throw new Error(`Unknown option: ${arg}`);
    }
    positional.push(arg);
  }
  return { flags, positional };
}

async function resolveProjectRoot(dirArg) {
  return realpath(path.resolve(dirArg || process.cwd()));
}

let cachedEngineHash = null;
async function getEngineHash() {
  if (cachedEngineHash) return cachedEngineHash;
  cachedEngineHash = computeEngineHash(REPO_ROOT);
  return cachedEngineHash;
}

async function isIndexFreshInProcess(projectRoot, outputDir, { requireViewer = false } = {}) {
  const manifestPath = path.join(outputDir, '.quarkify-manifest.json');
  const required = [
    manifestPath,
    path.join(outputDir, 'symbols.tsv'),
    path.join(outputDir, 'graph.json'),
    path.join(outputDir, 'ai_context_guide.txt'),
  ];
  if (requireViewer) required.push(path.join(outputDir, 'index.html'));
  if (!required.every((p) => fs.existsSync(p))) return false;

  let manifest;
  try {
    manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  } catch {
    return false;
  }
  if (!manifest || manifest.manifestVersion !== 1 || !manifest.files || typeof manifest.files !== 'object') {
    return false;
  }

  const engineHash = await getEngineHash();
  if (manifest.engineHash !== engineHash) return false;

  const discovered = await discoverSourceFiles(projectRoot);
  const manifestKeys = Object.keys(manifest.files);
  if (discovered.length !== manifestKeys.length) return false;

  for (const rel of discovered) {
    const entry = manifest.files[rel];
    if (!entry || typeof entry.mtimeMs !== 'number' || typeof entry.size !== 'number') return false;
    try {
      const st = await stat(path.join(projectRoot, rel));
      if (st.mtimeMs !== entry.mtimeMs || st.size !== entry.size) return false;
    } catch {
      return false;
    }
  }
  return true;
}

async function ensureIndex(projectRoot, { noSync = false, full = false, depth = null, strictCoverage = false, indexOnly = false, requireViewer = false, quiet = true } = {}) {
  const outputDir = path.join(projectRoot, '.quarkify', 'output');
  const symbolsPath = path.join(outputDir, 'symbols.tsv');
  const graphPath = path.join(outputDir, 'graph.json');
  const viewerPath = path.join(outputDir, 'index.html');
  const guidePath = path.join(outputDir, 'ai_context_guide.txt');

  if (!full && !depth && !strictCoverage && !indexOnly) {
    if (noSync && fs.existsSync(symbolsPath) && (!requireViewer || fs.existsSync(viewerPath))) {
      return { projectRoot, outputDir, symbols: symbolsPath, graph: graphPath, viewer: viewerPath, guide: guidePath };
    }
    if (!noSync && (await isIndexFreshInProcess(projectRoot, outputDir, { requireViewer }))) {
      return { projectRoot, outputDir, symbols: symbolsPath, graph: graphPath, viewer: viewerPath, guide: guidePath };
    }
  }

  const res = await analyze(projectRoot, { depth, full, strictCoverage, indexOnly, quiet });
  if (!res) {
    throw new Error('Quarkify analysis failed.');
  }
  return { ...res, graph: graphPath };
}

async function loadSymbols(symbolsPath) {
  const raw = await readFile(symbolsPath, 'utf8');
  const lines = raw.split(/\r?\n/).filter(Boolean);
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split('\t');
    if (cols.length < 9) continue;
    const [file, lineSpan, kind, containerRaw, name, role, callsStr, calledByStr, quarkPath] = cols;
    const container = containerRaw === '-' ? '' : containerRaw;
    const m = lineSpan.match(/^L(\d+)-(\d+)$/);
    const startLine = m ? Number.parseInt(m[1], 10) : null;
    const endLine = m ? Number.parseInt(m[2], 10) : null;
    const qualifiedName = container ? `${container}.${name}` : name;
    rows.push({
      file,
      lines: lineSpan,
      startLine,
      endLine,
      kind,
      container,
      name,
      qualifiedName,
      role,
      calls: Number.parseInt(callsStr, 10) || 0,
      calledBy: Number.parseInt(calledByStr, 10) || 0,
      quarkPath,
    });
  }
  return rows;
}

function formatSymbolLine(sym) {
  return `${sym.file}:${sym.lines} | ${sym.kind} | ${sym.qualifiedName} | ${sym.role} | calls:${sym.calls} calledBy:${sym.calledBy}`;
}

function matchSymbols(symbols, query) {
  const exactQualified = symbols.filter((s) => s.qualifiedName === query);
  if (exactQualified.length) return exactQualified;
  const exactName = symbols.filter((s) => s.name === query);
  if (exactName.length) return exactName;
  const qLower = query.toLowerCase();
  const ciQualified = symbols.filter((s) => s.qualifiedName.toLowerCase() === qLower);
  if (ciQualified.length) return ciQualified;
  const ciName = symbols.filter((s) => s.name.toLowerCase() === qLower);
  if (ciName.length) return ciName;
  return symbols.filter(
    (s) => s.qualifiedName.toLowerCase().includes(qLower) || s.file.toLowerCase().includes(qLower),
  );
}

async function cmdSync(positional, flags) {
  const targetDir = flags.dir || positional[0] || process.cwd();
  const root = await resolveProjectRoot(targetDir);
  const res = await analyze(root, {
    depth: flags.depth,
    full: flags.full,
    strictCoverage: flags.strictCoverage,
    indexOnly: flags.indexOnly,
    quiet: false,
  });
  if (res) {
    console.log(`QUARKIFY_RESULT ${JSON.stringify(res)}`);
  }
}

function isTestFile(relPath) {
  return /(?:^|\/)(?:tests?|__tests__|specs?)(?:\/|$)|\.(?:test|spec)\.[^/]+$|Tests?\.cs$|_test\.(?:go|rs)$/i.test(relPath);
}

function isEntrypointFile(relPath) {
  const base = path.basename(relPath).toLowerCase();
  return (
    base === 'program.cs' ||
    base === 'main.go' ||
    base === 'main.rs' ||
    base === 'lib.rs' ||
    base.endsWith('endpoints.cs') ||
    base.endsWith('.cshtml.cs') ||
    /^route\.(?:ts|tsx|js|jsx|mjs)$/.test(base) ||
    /^(?:page|layout|main|app|server)\.(?:ts|tsx|js|jsx|mjs|py|rb|cs|go|rs)$/.test(base)
  );
}

async function cmdMap(positional, flags) {
  const root = await resolveProjectRoot(flags.dir || positional[0]);
  const info = await ensureIndex(root, { noSync: flags.noSync, quiet: true });
  const allSymbols = await loadSymbols(info.symbols);

  const prodSymbols = allSymbols.filter((s) => !isTestFile(s.file));
  const testSymbols = allSymbols.filter((s) => isTestFile(s.file));
  const symbols = flags.includeTests || prodSymbols.length === 0 ? allSymbols : prodSymbols;

  const allFiles = new Set(allSymbols.map((s) => s.file));
  const prodFiles = new Set(prodSymbols.map((s) => s.file));
  const testFiles = new Set(testSymbols.map((s) => s.file));

  const extCounts = {};
  for (const f of allFiles) {
    const ext = path.extname(f) || '(no-ext)';
    extCounts[ext] = (extCounts[ext] || 0) + 1;
  }
  const roleCounts = {};
  const kindCounts = {};
  let totalCalls = 0;
  for (const s of symbols) {
    roleCounts[s.role] = (roleCounts[s.role] || 0) + 1;
    kindCounts[s.kind] = (kindCounts[s.kind] || 0) + 1;
    totalCalls += s.calls;
  }

  const extStr = Object.entries(extCounts)
    .sort((a, b) => b[1] - a[1])
    .map(([e, c]) => `${e}:${c}`)
    .join(', ');
  const roleStr = Object.entries(roleCounts)
    .sort((a, b) => b[1] - a[1])
    .map(([r, c]) => `${r}:${c}`)
    .join(', ');
  const kindStr = Object.entries(kindCounts)
    .sort((a, b) => b[1] - a[1])
    .map(([k, c]) => `${k}:${c}`)
    .join(', ');

  console.log(`# Quarkify Map: ${path.basename(root)}`);
  console.log(`Root: ${root}`);
  const scopeNote = testFiles.size > 0 && !flags.includeTests
    ? ` | Production: ${prodFiles.size} files / ${prodSymbols.length} symbols (Tests: ${testFiles.size} files / ${testSymbols.length} symbols omitted; pass --include-tests to include)`
    : '';
  console.log(`Files: ${allFiles.size} (${extStr})${scopeNote}`);
  console.log(`Symbols (in view): ${symbols.length} (${kindStr}) | Outgoing edges: ${totalCalls}`);
  console.log(`Roles: ${roleStr}`);

  // Module / directory map
  const modules = new Map();
  for (const s of symbols) {
    const dir = path.dirname(s.file) === '.' ? '(root)' : path.dirname(s.file);
    if (!modules.has(dir)) modules.set(dir, { files: new Set(), symbols: [], topTypes: [] });
    const mod = modules.get(dir);
    mod.files.add(s.file);
    mod.symbols.push(s);
    if (!s.container && (s.kind === 'class' || s.kind === 'interface' || s.kind === 'record' || s.kind === 'enum' || s.kind === 'struct')) {
      mod.topTypes.push(s.name);
    }
  }
  const sortedMods = [...modules.entries()]
    .sort((a, b) => b[1].symbols.length - a[1].symbols.length)
    .slice(0, 15);
  if (sortedMods.length) {
    console.log(`\n## Modules (${modules.size} total, showing ${sortedMods.length})`);
    for (const [dir, mod] of sortedMods) {
      const highlights = mod.topTypes.length
        ? mod.topTypes.slice(0, 5)
        : mod.symbols.filter((s) => s.kind === 'fn').slice(0, 5).map((s) => s.qualifiedName);
      const more = (mod.topTypes.length > 5 || (!mod.topTypes.length && mod.symbols.length > 5)) ? ', ...' : '';
      console.log(`- ${dir}/ (${mod.files.size}f, ${mod.symbols.length}s): ${highlights.join(', ')}${more}`);
    }
  }

  // Entrypoints
  const entryMap = new Map();
  for (const s of symbols) {
    if (!isEntrypointFile(s.file)) continue;
    if (!entryMap.has(s.file)) entryMap.set(s.file, []);
    if (s.kind === 'fn' || (!s.container && (s.kind === 'class' || s.kind === 'record'))) {
      entryMap.get(s.file).push(s.qualifiedName);
    }
  }
  const entryList = [...entryMap.entries()].slice(0, 10);
  if (entryList.length) {
    console.log(`\n## Entrypoints (${entryMap.size} files, showing ${entryList.length})`);
    for (const [file, names] of entryList) {
      const uniq = [...new Set(names)].slice(0, 5);
      console.log(`- ${file}: ${uniq.join(', ')}${names.length > 5 ? ', ...' : ''}`);
    }
  }

  const topCalledBy = [...symbols]
    .filter((s) => s.calledBy > 0)
    .sort((a, b) => b.calledBy - a.calledBy || b.calls - a.calls)
    .slice(0, flags.top);
  if (topCalledBy.length) {
    console.log(`\n## Top Referenced Hubs (calledBy)`);
    for (const s of topCalledBy) console.log(`- ${formatSymbolLine(s)}`);
  }

  const topCalls = [...symbols]
    .filter((s) => s.calls > 0)
    .sort((a, b) => b.calls - a.calls || b.calledBy - a.calledBy)
    .slice(0, flags.top);
  if (topCalls.length) {
    console.log(`\n## Top Orchestrators (calls)`);
    for (const s of topCalls) console.log(`- ${formatSymbolLine(s)}`);
  }

  const keyRoles = ['web_endpoint', 'data_access', 'background_job', 'external_io'];
  for (const r of keyRoles) {
    const items = symbols.filter((s) => s.role === r && s.kind === 'fn').slice(0, 6);
    if (items.length) {
      console.log(`\n## Role: ${r} (${roleCounts[r]} total, showing ${items.length})`);
      for (const s of items) console.log(`- ${formatSymbolLine(s)}`);
    }
  }

  console.log(`\nArtifacts:`);
  console.log(`- symbols: ${info.symbols}`);
  console.log(`- viewer:  ${info.viewer}`);
  console.log(`- guide:   ${info.guide}`);
}

async function cmdFind(positional, flags) {
  const query = positional[0];
  if (!query) throw new Error('Usage: quarkify find <query> [--kind <k>] [--role <r>] [--limit N]');
  const root = await resolveProjectRoot(flags.dir);
  const info = await ensureIndex(root, { noSync: flags.noSync, quiet: true });
  const symbols = await loadSymbols(info.symbols);

  let matcher;
  try {
    const re = new RegExp(query, 'i');
    matcher = (s) => re.test(s.qualifiedName) || re.test(s.name) || re.test(s.file);
  } catch {
    const q = query.toLowerCase();
    matcher = (s) =>
      s.qualifiedName.toLowerCase().includes(q) ||
      s.name.toLowerCase().includes(q) ||
      s.file.toLowerCase().includes(q);
  }

  const hits = symbols.filter((s) => {
    if (flags.kind && s.kind !== flags.kind) return false;
    if (flags.role && s.role !== flags.role) return false;
    return matcher(s);
  });

  if (hits.length === 0) {
    console.log(`No symbols matched "${query}".`);
    return;
  }

  const shown = hits.slice(0, flags.limit);
  console.log(`Matched ${hits.length} symbol(s) (showing ${shown.length}):`);
  for (const s of shown) {
    console.log(formatSymbolLine(s));
  }
}

async function resolveEdgeDir(dirPath, outputDir, byQuarkPath) {
  if (!fs.existsSync(dirPath)) return [];
  const entries = await readdir(dirPath, { withFileTypes: true });
  const out = [];
  for (const entry of entries) {
    const full = path.join(dirPath, entry.name);
    let targetSym = null;
    try {
      const linkTarget = await readlink(full);
      const absTarget = path.resolve(dirPath, linkTarget);
      const relQuark = path.relative(outputDir, absTarget).split(path.sep).join('/');
      targetSym = byQuarkPath.get(relQuark) || null;
    } catch {}
    out.push({
      label: entry.name,
      ambiguous: entry.name.startsWith('ambiguous__'),
      sym: targetSym,
    });
  }
  return out.sort((a, b) => a.label.localeCompare(b.label));
}

async function loadGraphEdges(graphPath) {
  if (!graphPath || !fs.existsSync(graphPath)) return null;
  try {
    const parsed = JSON.parse(await readFile(graphPath, 'utf8'));
    if (!parsed || !Array.isArray(parsed.edges)) return null;
    const outgoing = new Map();
    const incoming = new Map();
    for (const edge of parsed.edges) {
      if (!outgoing.has(edge.from)) outgoing.set(edge.from, []);
      outgoing.get(edge.from).push({ target: edge.to, ambiguous: Boolean(edge.ambiguous) });
      if (!incoming.has(edge.to)) incoming.set(edge.to, []);
      incoming.get(edge.to).push({ target: edge.from, ambiguous: Boolean(edge.ambiguous) });
    }
    return { outgoing, incoming };
  } catch {
    return null;
  }
}

async function cmdRefs(positional, flags) {
  const query = positional[0];
  if (!query) throw new Error('Usage: quarkify refs <symbol> [--dir <path>] [--no-sync]');
  const root = await resolveProjectRoot(flags.dir);
  const info = await ensureIndex(root, { noSync: flags.noSync, quiet: true });
  const symbols = await loadSymbols(info.symbols);
  const byQuarkPath = new Map(symbols.map((s) => [s.quarkPath, s]));
  const graph = await loadGraphEdges(info.graph);

  const matches = matchSymbols(symbols, query);
  if (matches.length === 0) {
    console.log(`No symbol matched "${query}".`);
    return;
  }

  const shown = matches.slice(0, 10);
  for (const sym of shown) {
    console.log(`## ${sym.qualifiedName} (${sym.file}:${sym.lines}, ${sym.kind}, ${sym.role})`);
    let calls;
    let calledBy;
    if (graph) {
      const toEdgeList = (list) =>
        (list || [])
          .map((e) => {
            const targetSym = byQuarkPath.get(e.target) || null;
            return {
              label: targetSym ? targetSym.qualifiedName : e.target,
              ambiguous: e.ambiguous,
              sym: targetSym,
            };
          })
          .sort((a, b) => a.label.localeCompare(b.label));
      calls = toEdgeList(graph.outgoing.get(sym.quarkPath));
      calledBy = toEdgeList(graph.incoming.get(sym.quarkPath));
    } else {
      const symDir = path.join(info.outputDir, sym.quarkPath);
      calls = await resolveEdgeDir(path.join(symDir, 'calls'), info.outputDir, byQuarkPath);
      calledBy = await resolveEdgeDir(path.join(symDir, 'called_by'), info.outputDir, byQuarkPath);
    }

    console.log(`calls (${calls.length}):`);
    if (calls.length === 0) console.log('  (none)');
    for (const c of calls) {
      const tag = c.ambiguous ? ' [ambiguous]' : '';
      if (c.sym) console.log(`  -> ${c.sym.qualifiedName} (${c.sym.file}:${c.sym.lines})${tag}`);
      else console.log(`  -> ${c.label}${tag}`);
    }

    console.log(`called_by (${calledBy.length}):`);
    if (calledBy.length === 0) console.log('  (none)');
    for (const c of calledBy) {
      const tag = c.ambiguous ? ' [ambiguous]' : '';
      if (c.sym) console.log(`  <- ${c.sym.qualifiedName} (${c.sym.file}:${c.sym.lines})${tag}`);
      else console.log(`  <- ${c.label}${tag}`);
    }
    console.log('');
  }
  if (matches.length > shown.length) {
    console.log(`(${matches.length - shown.length} more matching symbols omitted; qualify as Container.Name to narrow.)`);
  }
}

async function cmdRole(positional, flags) {
  const roleName = positional[0];
  const root = await resolveProjectRoot(flags.dir);
  const info = await ensureIndex(root, { noSync: flags.noSync, quiet: true });
  const symbols = await loadSymbols(info.symbols);

  if (!roleName) {
    const counts = {};
    for (const s of symbols) counts[s.role] = (counts[s.role] || 0) + 1;
    console.log('Roles:');
    for (const [r, c] of Object.entries(counts).sort((a, b) => b[1] - a[1])) {
      console.log(`  ${r}\t${c}`);
    }
    return;
  }

  const hits = symbols.filter((s) => s.role === roleName);
  if (hits.length === 0) {
    console.log(`No symbols found with role "${roleName}".`);
    return;
  }
  const shown = hits.slice(0, flags.limit);
  console.log(`Role "${roleName}": ${hits.length} symbol(s) (showing ${shown.length}):`);
  for (const s of shown) {
    console.log(formatSymbolLine(s));
  }
}

async function printFileSlice(root, relFile, startLine, endLine, context = 0) {
  const abs = path.resolve(root, relFile);
  if (abs !== root && !abs.startsWith(`${root}${path.sep}`)) {
    throw new Error(`Refusing to read path outside repository: ${relFile}`);
  }
  const text = await readFile(abs, 'utf8');
  const allLines = text.split(/\r?\n/);
  const from = Math.max(1, startLine - context);
  const to = Math.min(allLines.length, endLine + context);
  console.log(`=== ${relFile}:L${from}-${to} ===`);
  for (let ln = from; ln <= to; ln++) {
    console.log(`${String(ln).padStart(4, ' ')} | ${allLines[ln - 1]}`);
  }
}

async function cmdRead(positional, flags) {
  const target = positional[0];
  if (!target) throw new Error('Usage: quarkify read <symbol|file:Lstart-end> [--context N]');
  const root = await resolveProjectRoot(flags.dir);

  const rangeMatch = target.match(/^(.+):L?(\d+)(?:-L?(\d+))?$/);
  if (rangeMatch) {
    const relFile = rangeMatch[1];
    const start = Number.parseInt(rangeMatch[2], 10);
    const end = rangeMatch[3] ? Number.parseInt(rangeMatch[3], 10) : start;
    await printFileSlice(root, relFile, start, Math.max(start, end), flags.context);
    return;
  }

  const info = await ensureIndex(root, { noSync: flags.noSync, quiet: true });
  const symbols = await loadSymbols(info.symbols);
  const matches = matchSymbols(symbols, target);

  if (matches.length === 0) {
    console.log(`No symbol matched "${target}".`);
    return;
  }
  if (matches.length > 1) {
    const exactQ = matches.filter((s) => s.qualifiedName === target);
    const picked = exactQ.length === 1 ? exactQ : null;
    if (!picked) {
      console.log(`Multiple symbols matched "${target}". Specify one of:`);
      for (const s of matches.slice(0, 20)) {
        console.log(`  - ${s.qualifiedName}  (${s.file}:${s.lines}, ${s.kind})`);
      }
      return;
    }
    const sym = picked[0];
    await printFileSlice(root, sym.file, sym.startLine || 1, sym.endLine || 1, flags.context);
    return;
  }

  const sym = matches[0];
  await printFileSlice(root, sym.file, sym.startLine || 1, sym.endLine || 1, flags.context);
}

async function cmdOpen(positional, flags) {
  const root = await resolveProjectRoot(flags.dir || positional[0]);
  const info = await ensureIndex(root, { noSync: flags.noSync, requireViewer: true, quiet: true });
  const viewerUrl = pathToFileURL(info.viewer).href;
  console.log(`Viewer: ${info.viewer}`);
  console.log(`URL:    ${viewerUrl}`);
  if (flags.print) return;

  const opener =
    process.platform === 'darwin'
      ? { cmd: 'open', args: [info.viewer] }
      : process.platform === 'win32'
        ? { cmd: 'cmd', args: ['/c', 'start', '', info.viewer] }
        : { cmd: 'xdg-open', args: [info.viewer] };

  try {
    const child = spawn(opener.cmd, opener.args, { detached: true, stdio: 'ignore' });
    child.on('error', () => {
      console.log(`(Could not launch ${opener.cmd}; open the URL above manually.)`);
    });
    child.unref();
  } catch {
    console.log(`(Could not launch ${opener.cmd}; open the URL above manually.)`);
  }
}

async function cmdHook(positional, flags) {
  const action = positional[0];
  if (action !== 'install' && action !== 'uninstall') {
    throw new Error('Usage: quarkify hook <install|uninstall> [dir]');
  }
  const root = await resolveProjectRoot(flags.dir || positional[1]);
  const flag = action === 'install' ? '--install-hooks' : '--uninstall-hooks';
  const res = spawnSync(process.execPath, [ENGINE_PATH, flag, root], { stdio: 'inherit' });
  if (res.status !== 0) process.exitCode = res.status ?? 1;
}

const AGENT_TARGETS = {
  agy: { label: 'Antigravity', parentRel: path.join('.gemini', 'antigravity'), skillRel: path.join('.gemini', 'antigravity', 'skills', 'quarkify') },
  claude: { label: 'Claude Code', parentRel: '.claude', skillRel: path.join('.claude', 'skills', 'quarkify') },
  codex: { label: 'Codex', parentRel: '.codex', skillRel: path.join('.codex', 'skills', 'quarkify') },
};

async function cmdSetup(flags) {
  const homeDir = path.resolve(flags.home || os.homedir());
  let selectedKeys;
  if (flags.targets) {
    selectedKeys = flags.targets.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    for (const k of selectedKeys) {
      if (!AGENT_TARGETS[k]) {
        throw new Error(`Unknown setup target "${k}". Supported: ${Object.keys(AGENT_TARGETS).join(', ')}`);
      }
    }
  } else {
    selectedKeys = Object.keys(AGENT_TARGETS).filter((k) =>
      fs.existsSync(path.join(homeDir, AGENT_TARGETS[k].parentRel)),
    );
    if (selectedKeys.length === 0) selectedKeys = ['agy'];
  }

  for (const key of selectedKeys) {
    const spec = AGENT_TARGETS[key];
    const dest = path.join(homeDir, spec.skillRel);
    if (flags.uninstall) {
      try {
        const st = await lstat(dest);
        if (st.isSymbolicLink()) {
          await rm(dest, { force: true });
          console.log(`[-] Removed ${spec.label} skill symlink: ${dest}`);
        } else {
          console.log(`[!] Skipped non-symlink path (remove manually if desired): ${dest}`);
        }
      } catch (err) {
        if (err.code === 'ENOENT') {
          console.log(`[=] Not installed for ${spec.label}: ${dest}`);
        } else {
          throw err;
        }
      }
      continue;
    }

    await mkdir(path.dirname(dest), { recursive: true });
    let existing = null;
    try { existing = await lstat(dest); } catch {}
    if (existing) {
      if (existing.isSymbolicLink()) {
        await rm(dest, { force: true });
      } else {
        console.log(`[!] Skipped ${spec.label}: non-symlink directory already exists at ${dest}`);
        continue;
      }
    }
    await symlink(SKILL_SOURCE_DIR, dest, process.platform === 'win32' ? 'junction' : 'dir');
    console.log(`[+] Linked ${spec.label} global skill: ${dest} -> ${SKILL_SOURCE_DIR}`);
  }

  if (!flags.uninstall) {
    console.log('\nUpdates to this Quarkify repository now propagate automatically via symlinks and engineHash cache invalidation.');
  }
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--help') || argv.includes('-h') || argv[0] === 'help') {
    printHelp();
    return;
  }

  const knownCommands = new Set(['sync', 'map', 'find', 'refs', 'role', 'read', 'open', 'hook', 'setup']);
  let command = 'sync';
  let rest = argv;
  if (argv[0] && knownCommands.has(argv[0])) {
    command = argv[0];
    rest = argv.slice(1);
  }

  const { flags, positional } = parseFlags(rest);

  switch (command) {
    case 'sync': await cmdSync(positional, flags); break;
    case 'map': await cmdMap(positional, flags); break;
    case 'find': await cmdFind(positional, flags); break;
    case 'refs': await cmdRefs(positional, flags); break;
    case 'role': await cmdRole(positional, flags); break;
    case 'read': await cmdRead(positional, flags); break;
    case 'open': await cmdOpen(positional, flags); break;
    case 'hook': await cmdHook(positional, flags); break;
    case 'setup': await cmdSetup(flags); break;
    default: printHelp();
  }
}

main().catch((err) => {
  console.error(`❌ quarkify: ${err.message}`);
  process.exit(1);
});
