import assert from 'node:assert/strict';
import test from 'node:test';

import {
  computeBlastRadius,
  computeCrossModuleBridges,
  computeFocusSet,
  computeGraphDelta,
  computePageRank,
  findShortestPath,
} from '../src/graph-analytics.mjs';

function makeSym(overrides) {
  const file = overrides.file || 'src/a.ts';
  const name = overrides.name || 'fn';
  const container = overrides.container || '';
  const qualifiedName = container ? `${container}.${name}` : name;
  const startLine = overrides.startLine ?? 1;
  const endLine = overrides.endLine ?? 10;
  return {
    file,
    lines: `L${startLine}-${endLine}`,
    startLine,
    endLine,
    kind: overrides.kind || 'fn',
    container,
    name,
    qualifiedName,
    role: overrides.role || 'general',
    calls: overrides.calls ?? 0,
    calledBy: overrides.calledBy ?? 0,
    quarkPath: overrides.quarkPath || `quark/${file}/${qualifiedName}`,
  };
}

function buildGraph(edges) {
  const outgoing = new Map();
  const incoming = new Map();
  for (const e of edges) {
    if (!outgoing.has(e.from)) outgoing.set(e.from, []);
    outgoing.get(e.from).push({ target: e.to, ambiguous: Boolean(e.ambiguous) });
    if (!incoming.has(e.to)) incoming.set(e.to, []);
    incoming.get(e.to).push({ target: e.from, ambiguous: Boolean(e.ambiguous) });
  }
  return { outgoing, incoming, edges };
}

test('computePageRank ranks central call-flow sink above isolated or leaf callers', () => {
  const api = makeSym({ file: 'src/api/route.ts', name: 'GET', role: 'web_endpoint', calls: 1, calledBy: 0 });
  const svc = makeSym({ file: 'src/service/order.ts', name: 'processOrder', calls: 1, calledBy: 2 });
  const job = makeSym({ file: 'src/jobs/sync.ts', name: 'runJob', role: 'background_job', calls: 1, calledBy: 0 });
  const db = makeSym({ file: 'src/db/repo.ts', name: 'saveOrder', role: 'data_access', calls: 0, calledBy: 1 });
  const util = makeSym({ file: 'src/util/misc.ts', name: 'noop', calls: 0, calledBy: 0 });

  const symbols = [api, svc, job, db, util];
  const graph = buildGraph([
    { from: api.quarkPath, to: svc.quarkPath, ambiguous: false },
    { from: job.quarkPath, to: svc.quarkPath, ambiguous: false },
    { from: svc.quarkPath, to: db.quarkPath, ambiguous: false },
  ]);

  const pr = computePageRank(symbols, graph);
  assert.equal(pr.size, 5);
  assert.ok(pr.get(db.quarkPath) > pr.get(api.quarkPath), 'sink fed by hub should outrank root caller');
  assert.ok(pr.get(svc.quarkPath) > pr.get(util.quarkPath), 'hub should outrank isolated node');
});

test('computeCrossModuleBridges prioritizes two-way cross-directory bridge symbols', () => {
  const api = makeSym({ file: 'src/api/route.ts', name: 'GET', calls: 1, calledBy: 0 });
  const bridge = makeSym({ file: 'src/service/order.ts', name: 'processOrder', calls: 1, calledBy: 1 });
  const db = makeSym({ file: 'src/db/repo.ts', name: 'saveOrder', calls: 0, calledBy: 1 });
  const localHelper = makeSym({ file: 'src/db/helper.ts', name: 'formatRow', calls: 0, calledBy: 1 });

  const symbols = [api, bridge, db, localHelper];
  const graph = buildGraph([
    { from: api.quarkPath, to: bridge.quarkPath, ambiguous: false },
    { from: bridge.quarkPath, to: db.quarkPath, ambiguous: false },
    { from: db.quarkPath, to: localHelper.quarkPath, ambiguous: false },
  ]);

  const bridges = computeCrossModuleBridges(symbols, graph);
  assert.ok(bridges.length >= 1);
  assert.equal(bridges[0].sym.name, 'processOrder');
  assert.equal(bridges[0].twoWay, true);
  assert.deepEqual(bridges[0].inDirs, ['src/api']);
  assert.deepEqual(bridges[0].outDirs, ['src/db']);
});

test('computeBlastRadius traverses N-hop reverse callers and separates entrypoints and tests', () => {
  const db = makeSym({ file: 'src/db/repo.ts', name: 'saveOrder', role: 'data_access' });
  const svc = makeSym({ file: 'src/service/order.ts', name: 'processOrder' });
  const api = makeSym({ file: 'src/api/route.ts', name: 'POST', role: 'web_endpoint' });
  const unitTest = makeSym({ file: 'test/order.test.ts', name: 'testProcessOrder' });

  const symbols = [db, svc, api, unitTest];
  const graph = buildGraph([
    { from: api.quarkPath, to: svc.quarkPath, ambiguous: false },
    { from: unitTest.quarkPath, to: svc.quarkPath, ambiguous: false },
    { from: svc.quarkPath, to: db.quarkPath, ambiguous: false },
  ]);

  const res = computeBlastRadius([db], symbols, graph, { maxDepth: 3, direction: 'reverse' });
  assert.equal(res.totalImpacted, 3);
  assert.equal(res.hops.get(1).length, 1);
  assert.equal(res.hops.get(1)[0].sym.name, 'processOrder');
  assert.equal(res.hops.get(2).length, 2);
  assert.equal(res.impactedEntrypoints.length, 1);
  assert.equal(res.impactedEntrypoints[0].sym.name, 'POST');
  assert.equal(res.impactedTests.length, 1);
  assert.equal(res.impactedTests[0].sym.name, 'testProcessOrder');
});

test('findShortestPath finds directed shortest path and reports reverse path when inverted', () => {
  const a = makeSym({ file: 'src/api/route.ts', name: 'GET' });
  const b = makeSym({ file: 'src/service/order.ts', name: 'processOrder' });
  const c = makeSym({ file: 'src/db/repo.ts', name: 'saveOrder' });
  const symbols = [a, b, c];
  const graph = buildGraph([
    { from: a.quarkPath, to: b.quarkPath, ambiguous: false },
    { from: b.quarkPath, to: c.quarkPath, ambiguous: false },
  ]);

  const forward = findShortestPath([a], [c], symbols, graph);
  assert.equal(forward.found, true);
  assert.deepEqual(forward.path.map((p) => p.sym.name), ['GET', 'processOrder', 'saveOrder']);

  const inverted = findShortestPath([c], [a], symbols, graph);
  assert.equal(inverted.found, false);
  assert.ok(inverted.reversePath);
  assert.deepEqual(inverted.reversePath.map((p) => p.sym.name), ['GET', 'processOrder', 'saveOrder']);

  const undirected = findShortestPath([c], [a], symbols, graph, { undirected: true });
  assert.equal(undirected.found, true);
  assert.equal(undirected.path.length, 3);
});

test('computeFocusSet respects budget and prioritizes seed and nearby high-centrality symbols', () => {
  const seed = makeSym({ file: 'src/service/order.ts', name: 'processOrder', startLine: 10, endLine: 25, calls: 2, calledBy: 1 });
  const api = makeSym({ file: 'src/api/route.ts', name: 'POST', role: 'web_endpoint', startLine: 1, endLine: 15, calls: 1 });
  const db = makeSym({ file: 'src/db/repo.ts', name: 'saveOrder', role: 'data_access', startLine: 1, endLine: 20, calledBy: 1 });
  const helper = makeSym({ file: 'src/util/fmt.ts', name: 'fmt', startLine: 1, endLine: 5, calledBy: 1 });
  const testFn = makeSym({ file: 'test/order.test.ts', name: 'testOrder', startLine: 1, endLine: 10, calls: 1 });

  const symbols = [seed, api, db, helper, testFn];
  const graph = buildGraph([
    { from: api.quarkPath, to: seed.quarkPath, ambiguous: false },
    { from: testFn.quarkPath, to: seed.quarkPath, ambiguous: false },
    { from: seed.quarkPath, to: db.quarkPath, ambiguous: false },
    { from: seed.quarkPath, to: helper.quarkPath, ambiguous: false },
  ]);

  const focus = computeFocusSet([seed], symbols, graph, { budget: 3, maxDepth: 2, includeTests: false });
  assert.equal(focus.selected.length, 3);
  assert.equal(focus.selected[0].sym.name, 'processOrder');
  assert.equal(focus.selected[0].reason, 'seed');
  assert.equal(focus.selected.some((x) => x.sym.name === 'testOrder'), false);
  assert.ok(focus.totalLines > 0);
});

test('computeGraphDelta detects added/removed cross-module edges and coupling changes', () => {
  const apiBefore = makeSym({ file: 'src/api/route.ts', name: 'GET', calls: 1, calledBy: 0 });
  const svcBefore = makeSym({ file: 'src/service/order.ts', name: 'getOrder', calls: 0, calledBy: 1 });
  const dbBefore = makeSym({ file: 'src/db/repo.ts', name: 'queryDb', calls: 0, calledBy: 0 });

  const apiAfter = makeSym({ file: 'src/api/route.ts', name: 'GET', calls: 2, calledBy: 0 });
  const svcAfter = makeSym({ file: 'src/service/order.ts', name: 'getOrder', calls: 1, calledBy: 1 });
  const dbAfter = makeSym({ file: 'src/db/repo.ts', name: 'queryDb', calls: 0, calledBy: 2 });
  const newFn = makeSym({ file: 'src/service/audit.ts', name: 'recordAudit', calls: 0, calledBy: 0 });

  const before = {
    symbols: [apiBefore, svcBefore, dbBefore],
    edges: [{ from: apiBefore.quarkPath, to: svcBefore.quarkPath, ambiguous: false }],
  };
  const after = {
    symbols: [apiAfter, svcAfter, dbAfter, newFn],
    edges: [
      { from: apiAfter.quarkPath, to: svcAfter.quarkPath, ambiguous: false },
      { from: apiAfter.quarkPath, to: dbAfter.quarkPath, ambiguous: false },
      { from: svcAfter.quarkPath, to: dbAfter.quarkPath, ambiguous: false },
    ],
  };

  const delta = computeGraphDelta(before, after);
  assert.equal(delta.hasStructuralChange, true);
  assert.equal(delta.addedEdges.length, 2);
  assert.equal(delta.addedEdges[0].crossModule, true);
  assert.equal(delta.removedEdges.length, 0);
  assert.equal(delta.addedSymbols.length, 1);
  assert.equal(delta.addedSymbols[0].name, 'recordAudit');
  assert.ok(delta.couplingChanges.some((c) => c.sym.name === 'queryDb' && c.dCalledBy === 2));
});
