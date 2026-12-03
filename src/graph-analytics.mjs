/**
 * Pure-JS, zero-dependency graph analytics for Quarkify.
 *
 * Operates directly on loaded `symbols` (from symbols.tsv) and `graph`
 * (`{ outgoing: Map<quarkPath, Array<{ target, ambiguous }>>, incoming: Map<...> }`).
 */

import path from 'node:path';

export function isTestFile(relPath) {
  return /(?:^|\/)(?:tests?|__tests__|specs?)(?:\/|$)|\.(?:test|spec)\.[^/]+$|Tests?\.cs$|_test\.(?:go|rs)$/i.test(relPath);
}

export function isEntrypointFile(relPath) {
  const base = path.posix.basename(relPath.replace(/\\/g, '/')).toLowerCase();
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

export function getModuleDir(relPath) {
  const norm = relPath.replace(/\\/g, '/');
  const dir = path.posix.dirname(norm);
  return dir === '.' ? '(root)' : dir;
}

export function symbolIdentityKey(sym) {
  return `${sym.file}::${sym.qualifiedName}::${sym.kind}`;
}

function getFilteredNeighbors(adjMap, nodeId, includeAmbiguous = true) {
  const list = adjMap?.get(nodeId) || [];
  if (includeAmbiguous) return list;
  const nonAmbiguous = list.filter((e) => !e.ambiguous);
  return nonAmbiguous;
}

/**
 * Computes iterative PageRank over the directed call graph (from -> to).
 * Higher score indicates symbols that are central destinations of important call flows.
 */
export function computePageRank(
  symbols,
  graph,
  { damping = 0.85, iterations = 25, includeTests = false, includeAmbiguous = true } = {},
) {
  const scoped = includeTests ? symbols : symbols.filter((s) => !isTestFile(s.file));
  const nodeIds = scoped.map((s) => s.quarkPath).sort();
  const nodeSet = new Set(nodeIds);
  const n = nodeIds.length;
  const scores = new Map();
  if (n === 0) return scores;

  const outgoingMap = new Map();
  const incomingMap = new Map();
  for (const id of nodeIds) {
    outgoingMap.set(id, []);
    incomingMap.set(id, []);
  }

  for (const id of nodeIds) {
    const rawOut = getFilteredNeighbors(graph?.outgoing, id, includeAmbiguous);
    const seen = new Set();
    for (const edge of rawOut) {
      if (edge.target === id || !nodeSet.has(edge.target) || seen.has(edge.target)) continue;
      seen.add(edge.target);
      outgoingMap.get(id).push(edge.target);
      incomingMap.get(edge.target).push(id);
    }
  }

  const init = 1 / n;
  for (const id of nodeIds) scores.set(id, init);

  for (let iter = 0; iter < iterations; iter++) {
    let danglingSum = 0;
    for (const id of nodeIds) {
      if (outgoingMap.get(id).length === 0) danglingSum += scores.get(id);
    }

    const next = new Map();
    let maxDiff = 0;
    const base = (1 - damping) / n + (damping * danglingSum) / n;

    for (const id of nodeIds) {
      let sum = 0;
      for (const callerId of incomingMap.get(id)) {
        const outDeg = outgoingMap.get(callerId).length;
        if (outDeg > 0) sum += scores.get(callerId) / outDeg;
      }
      const val = base + damping * sum;
      next.set(id, val);
      const diff = Math.abs(val - scores.get(id));
      if (diff > maxDiff) maxDiff = diff;
    }

    for (const [id, val] of next) scores.set(id, val);
    if (maxDiff < 1e-7) break;
  }

  return scores;
}

/**
 * Identifies cross-module bridge symbols that connect distinct directories/modules.
 */
export function computeCrossModuleBridges(
  symbols,
  graph,
  { includeTests = false, includeAmbiguous = true } = {},
) {
  const scoped = includeTests ? symbols : symbols.filter((s) => !isTestFile(s.file));
  const byPath = new Map(scoped.map((s) => [s.quarkPath, s]));
  const results = [];

  for (const sym of scoped) {
    const ownDir = getModuleDir(sym.file);
    const inDirs = new Set();
    const outDirs = new Set();

    for (const edge of getFilteredNeighbors(graph?.incoming, sym.quarkPath, includeAmbiguous)) {
      const other = byPath.get(edge.target);
      if (!other) continue;
      const d = getModuleDir(other.file);
      if (d !== ownDir) inDirs.add(d);
    }
    for (const edge of getFilteredNeighbors(graph?.outgoing, sym.quarkPath, includeAmbiguous)) {
      const other = byPath.get(edge.target);
      if (!other) continue;
      const d = getModuleDir(other.file);
      if (d !== ownDir) outDirs.add(d);
    }

    const crossModules = new Set([...inDirs, ...outDirs]).size;
    if (crossModules === 0) continue;

    // Prioritize true two-way bridges (called from external module AND calling another external module)
    const twoWayBonus = inDirs.size > 0 && outDirs.size > 0 ? 3 : 0;
    const score = twoWayBonus + inDirs.size * 1.5 + outDirs.size * 1.2 + Math.min(sym.calledBy, 10) * 0.1;

    results.push({
      sym,
      ownDir,
      inDirs: [...inDirs].sort(),
      outDirs: [...outDirs].sort(),
      crossModules,
      twoWay: inDirs.size > 0 && outDirs.size > 0,
      score,
    });
  }

  return results.sort(
    (a, b) =>
      b.score - a.score ||
      b.crossModules - a.crossModules ||
      b.sym.calledBy - a.sym.calledBy ||
      a.sym.qualifiedName.localeCompare(b.sym.qualifiedName),
  );
}

/**
 * Computes N-hop blast radius from one or more seed symbols via BFS.
 * - direction 'reverse' (default): follows incoming (called_by) edges to see what breaks if seed changes.
 * - direction 'forward': follows outgoing (calls) edges to see what seed depends on.
 * - direction 'both': follows both directions.
 */
export function computeBlastRadius(
  seeds,
  symbols,
  graph,
  { maxDepth = 3, direction = 'reverse', includeAmbiguous = true } = {},
) {
  const byPath = new Map(symbols.map((s) => [s.quarkPath, s]));
  const visited = new Map(); // quarkPath -> { sym, hop, via, dir }
  const queue = [];

  for (const seed of seeds) {
    if (!visited.has(seed.quarkPath)) {
      visited.set(seed.quarkPath, { sym: seed, hop: 0, via: null, dir: 'seed' });
      queue.push({ id: seed.quarkPath, hop: 0 });
    }
  }

  let head = 0;
  while (head < queue.length) {
    const { id, hop } = queue[head++];
    if (hop >= maxDepth) continue;

    const neighbors = [];
    if (direction === 'reverse' || direction === 'both') {
      for (const edge of getFilteredNeighbors(graph?.incoming, id, includeAmbiguous)) {
        neighbors.push({ target: edge.target, dir: 'caller', ambiguous: edge.ambiguous });
      }
    }
    if (direction === 'forward' || direction === 'both') {
      for (const edge of getFilteredNeighbors(graph?.outgoing, id, includeAmbiguous)) {
        neighbors.push({ target: edge.target, dir: 'callee', ambiguous: edge.ambiguous });
      }
    }

    neighbors.sort((a, b) => a.target.localeCompare(b.target));
    for (const nb of neighbors) {
      if (visited.has(nb.target)) continue;
      const targetSym = byPath.get(nb.target);
      if (!targetSym) continue;
      const parentSym = byPath.get(id) || null;
      visited.set(nb.target, {
        sym: targetSym,
        hop: hop + 1,
        via: parentSym ? parentSym.qualifiedName : id,
        dir: nb.dir,
        ambiguous: nb.ambiguous,
      });
      queue.push({ id: nb.target, hop: hop + 1 });
    }
  }

  const hops = new Map();
  const impactedTests = [];
  const impactedEntrypoints = [];
  const impactedFiles = new Set();

  for (const entry of visited.values()) {
    if (entry.hop === 0) continue;
    if (!hops.has(entry.hop)) hops.set(entry.hop, []);
    hops.get(entry.hop).push(entry);
    impactedFiles.add(entry.sym.file);
    if (isTestFile(entry.sym.file)) {
      impactedTests.push(entry);
    } else if (
      isEntrypointFile(entry.sym.file) ||
      entry.sym.role === 'web_endpoint' ||
      entry.sym.role === 'background_job'
    ) {
      impactedEntrypoints.push(entry);
    }
  }

  for (const list of hops.values()) {
    list.sort((a, b) => a.sym.file.localeCompare(b.sym.file) || (a.sym.startLine || 0) - (b.sym.startLine || 0));
  }
  impactedTests.sort((a, b) => a.hop - b.hop || a.sym.file.localeCompare(b.sym.file));
  impactedEntrypoints.sort((a, b) => a.hop - b.hop || a.sym.file.localeCompare(b.sym.file));

  return {
    seeds,
    maxDepth,
    direction,
    totalImpacted: visited.size - seeds.length,
    hops,
    impactedEntrypoints,
    impactedTests,
    impactedFiles: [...impactedFiles].sort(),
  };
}

function bfsPath(startIds, targetSet, adjFn, maxDepth) {
  const visited = new Map(); // id -> { prev, dir, ambiguous }
  const queue = [];
  for (const id of startIds) {
    if (targetSet.has(id)) {
      return [{ id, dir: null, ambiguous: false }];
    }
    visited.set(id, { prev: null, dir: null, ambiguous: false, depth: 0 });
    queue.push({ id, depth: 0 });
  }

  let head = 0;
  while (head < queue.length) {
    const { id, depth } = queue[head++];
    if (depth >= maxDepth) continue;

    const edges = adjFn(id).sort((a, b) => Number(a.ambiguous) - Number(b.ambiguous) || a.target.localeCompare(b.target));
    for (const edge of edges) {
      if (visited.has(edge.target)) continue;
      visited.set(edge.target, { prev: id, dir: edge.dir, ambiguous: edge.ambiguous, depth: depth + 1 });
      if (targetSet.has(edge.target)) {
        const chain = [];
        let cur = edge.target;
        while (cur !== null) {
          const meta = visited.get(cur);
          chain.push({ id: cur, dir: meta.dir, ambiguous: meta.ambiguous });
          cur = meta.prev;
        }
        return chain.reverse();
      }
      queue.push({ id: edge.target, depth: depth + 1 });
    }
  }
  return null;
}

/**
 * Finds the shortest call path between fromSeeds and toSeeds.
 * If no directed path exists (and undirected=false), checks reverse direction to give a helpful hint.
 */
export function findShortestPath(
  fromSeeds,
  toSeeds,
  symbols,
  graph,
  { maxDepth = 8, undirected = false, includeAmbiguous = true } = {},
) {
  const byPath = new Map(symbols.map((s) => [s.quarkPath, s]));
  const fromIds = [...new Set(fromSeeds.map((s) => s.quarkPath))];
  const toIds = [...new Set(toSeeds.map((s) => s.quarkPath))];
  const toSet = new Set(toIds);
  const fromSet = new Set(fromIds);

  const forwardAdj = (id) =>
    getFilteredNeighbors(graph?.outgoing, id, includeAmbiguous).map((e) => ({
      target: e.target,
      dir: '->',
      ambiguous: e.ambiguous,
    }));

  const undirectedAdj = (id) => [
    ...getFilteredNeighbors(graph?.outgoing, id, includeAmbiguous).map((e) => ({
      target: e.target,
      dir: '->',
      ambiguous: e.ambiguous,
    })),
    ...getFilteredNeighbors(graph?.incoming, id, includeAmbiguous).map((e) => ({
      target: e.target,
      dir: '<-',
      ambiguous: e.ambiguous,
    })),
  ];

  const hydrate = (chain) =>
    chain
      ? chain.map((step) => ({
          ...step,
          sym: byPath.get(step.id) || null,
        }))
      : null;

  if (undirected) {
    const chain = bfsPath(fromIds, toSet, undirectedAdj, maxDepth);
    return {
      found: Boolean(chain),
      mode: 'undirected',
      path: hydrate(chain),
      reversePath: null,
    };
  }

  const direct = bfsPath(fromIds, toSet, forwardAdj, maxDepth);
  if (direct) {
    return {
      found: true,
      mode: 'directed',
      path: hydrate(direct),
      reversePath: null,
    };
  }

  const reverse = bfsPath(toIds, fromSet, forwardAdj, maxDepth);
  return {
    found: false,
    mode: 'directed',
    path: null,
    reversePath: hydrate(reverse),
  };
}

/**
 * Computes a prioritized Minimal Read Set around seed symbols.
 * Combines hop proximity, PageRank centrality, cross-module bridge weight, and architectural role.
 */
export function computeFocusSet(
  seeds,
  symbols,
  graph,
  { budget = 8, maxDepth = 2, includeTests = false, includeAmbiguous = true } = {},
) {
  const byPath = new Map(symbols.map((s) => [s.quarkPath, s]));
  const pageRank = computePageRank(symbols, graph, { includeTests, includeAmbiguous });
  const bridges = computeCrossModuleBridges(symbols, graph, { includeTests, includeAmbiguous });
  const bridgeScoreMap = new Map(bridges.map((b) => [b.sym.quarkPath, b.score]));

  let maxPr = 0;
  for (const val of pageRank.values()) {
    if (val > maxPr) maxPr = val;
  }

  const candidates = new Map(); // quarkPath -> { sym, hop, reason, score }
  const queue = [];

  for (const seed of seeds) {
    if (!candidates.has(seed.quarkPath)) {
      candidates.set(seed.quarkPath, { sym: seed, hop: 0, reason: 'seed' });
      queue.push({ id: seed.quarkPath, hop: 0 });
    }
  }

  let head = 0;
  while (head < queue.length) {
    const { id, hop } = queue[head++];
    if (hop >= maxDepth) continue;

    for (const edge of getFilteredNeighbors(graph?.incoming, id, includeAmbiguous)) {
      const sym = byPath.get(edge.target);
      if (!sym) continue;
      if (!includeTests && isTestFile(sym.file)) continue;
      if (!candidates.has(edge.target)) {
        const tag = isTestFile(sym.file) ? `test@${hop + 1}` : `caller@${hop + 1}`;
        candidates.set(edge.target, { sym, hop: hop + 1, reason: tag });
        queue.push({ id: edge.target, hop: hop + 1 });
      }
    }

    for (const edge of getFilteredNeighbors(graph?.outgoing, id, includeAmbiguous)) {
      const sym = byPath.get(edge.target);
      if (!sym) continue;
      if (!includeTests && isTestFile(sym.file)) continue;
      if (!candidates.has(edge.target)) {
        const tag = isTestFile(sym.file) ? `test@${hop + 1}` : `callee@${hop + 1}`;
        candidates.set(edge.target, { sym, hop: hop + 1, reason: tag });
        queue.push({ id: edge.target, hop: hop + 1 });
      }
    }
  }

  const roleBonus = {
    web_endpoint: 0.45,
    data_access: 0.35,
    background_job: 0.3,
    external_io: 0.25,
  };

  const scored = [];
  for (const entry of candidates.values()) {
    const { sym, hop, reason } = entry;
    const prNorm = maxPr > 0 ? (pageRank.get(sym.quarkPath) || 0) / maxPr : 0;
    const brNorm = Math.min((bridgeScoreMap.get(sym.quarkPath) || 0) / 8, 1);
    const seedBonus = hop === 0 ? 10 : 0;
    const proximity = hop === 0 ? 0 : hop === 1 ? 4.0 : 1.5 / hop;
    const roleWeight = roleBonus[sym.role] || 0;
    const entryWeight = isEntrypointFile(sym.file) ? 0.25 : 0;
    const score = seedBonus + proximity + prNorm * 1.2 + brNorm * 0.6 + roleWeight + entryWeight;
    const lineCount = sym.startLine && sym.endLine ? Math.max(1, sym.endLine - sym.startLine + 1) : 1;
    scored.push({ ...entry, score, pr: pageRank.get(sym.quarkPath) || 0, lineCount });
  }

  scored.sort(
    (a, b) =>
      b.score - a.score ||
      a.hop - b.hop ||
      a.sym.file.localeCompare(b.sym.file) ||
      (a.sym.startLine || 0) - (b.sym.startLine || 0),
  );

  const selected = scored.slice(0, budget);
  const totalLines = selected.reduce((acc, item) => acc + item.lineCount, 0);
  const uniqueFiles = new Set(selected.map((item) => item.sym.file)).size;

  return {
    seeds,
    budget,
    maxDepth,
    totalCandidates: scored.length,
    selected,
    totalLines,
    uniqueFiles,
  };
}

/**
 * Computes structural connection delta between a baseline snapshot and current state.
 * Both `before` and `after` have `{ symbols: Array, edges: Array<{ from, to, ambiguous }> }`.
 */
export function computeGraphDelta(before, after, { includeAmbiguous = false } = {}) {
  const indexSnapshot = (snap) => {
    const byPath = new Map();
    const byKey = new Map();
    for (const s of snap.symbols || []) {
      const key = symbolIdentityKey(s);
      byPath.set(s.quarkPath, { sym: s, key });
      byKey.set(key, s);
    }

    const edgeSet = new Map(); // "fromKey -> toKey" => { fromKey, toKey, fromSym, toSym, crossModule }
    for (const e of snap.edges || []) {
      if (!includeAmbiguous && e.ambiguous) continue;
      const fromInfo = byPath.get(e.from);
      const toInfo = byPath.get(e.to);
      if (!fromInfo || !toInfo) continue;
      const ek = `${fromInfo.key} -> ${toInfo.key}`;
      if (!edgeSet.has(ek)) {
        edgeSet.set(ek, {
          edgeKey: ek,
          fromKey: fromInfo.key,
          toKey: toInfo.key,
          fromSym: fromInfo.sym,
          toSym: toInfo.sym,
          crossModule: getModuleDir(fromInfo.sym.file) !== getModuleDir(toInfo.sym.file),
        });
      }
    }
    return { byKey, edgeSet };
  };

  const b = indexSnapshot(before);
  const a = indexSnapshot(after);

  const addedSymbols = [];
  const removedSymbols = [];
  const couplingChanges = [];

  for (const [key, sym] of a.byKey) {
    if (!b.byKey.has(key)) {
      addedSymbols.push(sym);
    } else {
      const prev = b.byKey.get(key);
      const dCalls = (sym.calls || 0) - (prev.calls || 0);
      const dCalledBy = (sym.calledBy || 0) - (prev.calledBy || 0);
      if (dCalls !== 0 || dCalledBy !== 0) {
        couplingChanges.push({
          sym,
          prevCalls: prev.calls || 0,
          nextCalls: sym.calls || 0,
          dCalls,
          prevCalledBy: prev.calledBy || 0,
          nextCalledBy: sym.calledBy || 0,
          dCalledBy,
          magnitude: Math.abs(dCalls) + Math.abs(dCalledBy),
        });
      }
    }
  }

  for (const [key, sym] of b.byKey) {
    if (!a.byKey.has(key)) removedSymbols.push(sym);
  }

  const addedEdges = [];
  const removedEdges = [];
  for (const [ek, edge] of a.edgeSet) {
    if (!b.edgeSet.has(ek)) addedEdges.push(edge);
  }
  for (const [ek, edge] of b.edgeSet) {
    if (!a.edgeSet.has(ek)) removedEdges.push(edge);
  }

  addedSymbols.sort((x, y) => x.file.localeCompare(y.file) || x.qualifiedName.localeCompare(y.qualifiedName));
  removedSymbols.sort((x, y) => x.file.localeCompare(y.file) || x.qualifiedName.localeCompare(y.qualifiedName));
  addedEdges.sort((x, y) => Number(y.crossModule) - Number(x.crossModule) || x.edgeKey.localeCompare(y.edgeKey));
  removedEdges.sort((x, y) => Number(y.crossModule) - Number(x.crossModule) || x.edgeKey.localeCompare(y.edgeKey));
  couplingChanges.sort((x, y) => y.magnitude - x.magnitude || x.sym.qualifiedName.localeCompare(y.sym.qualifiedName));

  return {
    addedSymbols,
    removedSymbols,
    addedEdges,
    removedEdges,
    couplingChanges,
    hasStructuralChange:
      addedSymbols.length > 0 ||
      removedSymbols.length > 0 ||
      addedEdges.length > 0 ||
      removedEdges.length > 0 ||
      couplingChanges.length > 0,
  };
}
