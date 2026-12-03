/**
 * Self-contained, zero-dependency Progressive Radial HTML viewer generator.
 * Renders a single offline `index.html` with:
 * - Production / Tests / All scope separation + dedicated Related Tests panel
 * - Budgeted Drill-Down radial sectors (subtree-weighted angles, hub sizing, +N badges)
 * - Call-Hop ego-centric concentric rings (Center -> 1-hop -> 2-hop) for tracing large codebases
 */

export function renderHtmlViewer(graphData, { projectName, version, escapeHtml }) {
  const escapedProjectName = escapeHtml(projectName);
  const serializedGraphData = JSON.stringify(graphData).replaceAll('<', '\\u003c');

  return `<!DOCTYPE html>
<html lang="ko">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Quarkify v${escapeHtml(version)} Explorer - ${escapedProjectName}</title>
    <style>
        * { box-sizing: border-box; }
        :root { color-scheme: dark; font-family: Inter, ui-sans-serif, system-ui, sans-serif; }
        body { background: #080c14; color: #e5e7eb; height: 100vh; margin: 0; overflow: hidden; }
        button, input, select { background: #111827; border: 1px solid #334155; border-radius: .5rem; color: inherit; font: inherit; padding: .45rem .65rem; }
        button { cursor: pointer; font-size: .8rem; transition: border-color .15s, background .15s; }
        button:hover:not(:disabled), button:focus-visible, input:focus-visible, select:focus-visible { border-color: #818cf8; outline: none; }
        button:disabled { opacity: .45; cursor: not-allowed; }
        button.active { background: #4f46e5; border-color: #818cf8; color: #fff; }
        .app { display: grid; grid-template-columns: 20.5rem 1fr; height: 100%; }
        .sidebar { background: #0f172a; border-right: 1px solid #1e293b; display: flex; flex-direction: column; gap: .75rem; overflow: auto; padding: 1rem 1.1rem; }
        .title { color: #c084fc; font-size: 1.15rem; margin: 0; }
        .subtitle, .muted { color: #94a3b8; font-size: .76rem; }
        .subtitle { margin: .15rem 0 0; }
        .stats { display: grid; gap: .45rem; grid-template-columns: 1fr 1fr; }
        .stat, .panel { background: #111827; border: 1px solid #1e293b; border-radius: .6rem; padding: .65rem .75rem; }
        .stat strong { display: block; font-size: 1rem; color: #f8fafc; }
        .stat span { color: #94a3b8; font-size: .7rem; }
        .seg { display: grid; grid-template-columns: repeat(3, 1fr); gap: .3rem; background: #0b1120; padding: .25rem; border-radius: .55rem; border: 1px solid #1e293b; }
        .seg button { border: 0; background: transparent; padding: .35rem .4rem; font-size: .75rem; border-radius: .4rem; }
        .seg button.active { background: #4f46e5; color: #fff; }
        .controls { display: grid; gap: .45rem; }
        .controls input, .controls select { width: 100%; font-size: .8rem; }
        .legend { display: flex; flex-wrap: wrap; gap: .45rem; }
        .legend span { color: #94a3b8; font-size: .68rem; display: inline-flex; align-items: center; }
        .dot { border-radius: 50%; display: inline-block; height: .5rem; margin-right: .25rem; width: .5rem; }
        .panel { overflow-wrap: anywhere; }
        .panel strong.hdr { display: block; font-size: .82rem; color: #f1f5f9; margin: .2rem 0; }
        .test-list { display: flex; flex-direction: column; gap: .3rem; margin-top: .4rem; max-height: 9.5rem; overflow: auto; }
        .test-item { background: #0b1120; border: 1px solid #1e293b; border-radius: .4rem; padding: .35rem .5rem; font-size: .72rem; color: #cbd5e1; text-align: left; display: flex; justify-content: space-between; align-items: center; gap: .4rem; }
        .test-item:hover { border-color: #2dd4bf; color: #fff; }
        .badge { background: #1e293b; color: #94a3b8; border-radius: 999px; padding: .08rem .4rem; font-size: .65rem; flex-shrink: 0; }
        .help { background: #111827; border: 1px solid #1e293b; border-radius: .6rem; color: #94a3b8; font-size: .7rem; line-height: 1.45; padding: .65rem .75rem; margin-top: auto; }
        .help strong { color: #e2e8f0; display: block; margin-bottom: .25rem; }
        .workspace { display: grid; grid-template-rows: auto 1fr; min-width: 0; }
        .toolbar { align-items: center; border-bottom: 1px solid #1e293b; display: flex; flex-wrap: wrap; gap: .5rem; min-height: 3.25rem; padding: .55rem .9rem; background: #0b1120; }
        #breadcrumb { color: #cbd5e1; font-size: .82rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 28rem; }
        #graph-container { min-height: 0; position: relative; background: radial-gradient(circle at 50% 50%, #0f172a 0%, #080c14 75%); }
        canvas { cursor: grab; display: block; height: 100%; width: 100%; }
        canvas.dragging { cursor: grabbing; }
        #status { margin-left: auto; white-space: nowrap; font-size: .75rem; color: #94a3b8; }
        @media (max-width: 780px) { .app { grid-template-columns: 1fr; grid-template-rows: auto 1fr; } .sidebar { border-bottom: 1px solid #1e293b; border-right: 0; max-height: 16rem; } }
    </style>
</head>
<body>
  <main class="app">
    <aside class="sidebar">
      <header>
        <h1 class="title">Quarkify v${escapeHtml(version)} ⚛️</h1>
        <p class="subtitle">${escapedProjectName}</p>
      </header>
      <div class="stats">
        <div class="stat"><strong id="stat-nodes">0</strong><span>Nodes (Prod / Test)</span></div>
        <div class="stat"><strong id="stat-edges">0</strong><span>Call Edges</span></div>
      </div>
      <div class="seg" role="group" aria-label="Scope filter">
        <button id="scope-prod" class="active" type="button">Production</button>
        <button id="scope-tests" type="button">Tests</button>
        <button id="scope-all" type="button">All</button>
      </div>
      <label class="muted" style="display:none"><input id="hide-tests" type="checkbox" checked> Hide test files</label>
      <div class="controls">
        <input id="search" type="search" placeholder="Search symbol or file (/)…" autocomplete="off">
        <select id="type-filter"><option value="">All symbol types</option></select>
      </div>
      <div class="legend" id="legend"></div>
      <div class="panel">
        <span class="muted">Selected node</span>
        <strong class="hdr" id="node-name">None</strong>
        <span class="muted" id="node-type">Click a node to inspect.</span>
        <div style="display:flex;gap:.4rem;margin-top:.45rem">
          <button id="btn-drill-selected" type="button" style="display:none;flex:1;font-size:.73rem">Drill Into</button>
          <button id="btn-hop-selected" type="button" style="display:none;flex:1;font-size: .73rem">Call-Hop</button>
        </div>
        <button id="copy-cmd" type="button" style="display:none;margin-top:.4rem;width:100%;font-size:.73rem">Copy quarkify read</button>
      </div>
      <div class="panel" id="related-tests">
        <span class="muted">Related Tests</span>
        <strong class="hdr" id="related-tests-title">Select a symbol or file</strong>
        <div class="test-list" id="related-tests-list"><span class="muted">Test callers appear here separately from the production graph.</span></div>
      </div>
      <div class="help">
        <strong>How to read</strong>
        <b>Drill-Down</b>: 중앙(현재 초점)에서 부채꼴로 핵심 모듈·파일·허브(최대 48개)만 전개합니다.<br>
        <b>Call-Hop</b>: 선택 심볼을 중앙에 두고 1-hop(좌: 호출자 / 우: 피호출자) · 2-hop 동심원으로 타고 들어갑니다.<br>
        호버: 정보 미리보기 · 클릭: 즉시 펼쳐보기(드릴다운/Call-Hop 이동) · 중앙 클릭: 뒤로 · 휠: 줌
      </div>
    </aside>
    <section class="workspace">
      <div class="toolbar">
        <button id="mode-drill" class="active" type="button">Drill-Down</button>
        <button id="mode-hop" type="button">Call-Hop</button>
        <button id="back" type="button" disabled>← Back</button>
        <button id="zoom-out" type="button" aria-label="Zoom out">−</button>
        <button id="zoom-reset" type="button">100%</button>
        <button id="zoom-in" type="button" aria-label="Zoom in">+</button>
        <span id="breadcrumb">Root</span>
        <span id="status" aria-live="polite"></span>
      </div>
      <div id="graph-container"><canvas id="graph" tabindex="0" role="img" aria-label="Code topology graph"></canvas></div>
    </section>
  </main>

    <script>
        const data = ${serializedGraphData};
        const colors = { project: '#f8fafc', directory: '#38bdf8', file: '#60a5fa', class: '#c084fc', interface: '#a78bfa', struct: '#e879f9', record: '#d946ef', trait: '#818cf8', enum: '#fbbf24', module: '#38bdf8', namespace: '#38bdf8', type: '#a78bfa', function: '#34d399', method: '#34d399', web_endpoint: '#fb7185', field: '#94a3b8', test: '#2dd4bf' };
        const MAX_RING_NODES = 48;
        const nodes = data.nodes || [];
        const edges = data.edges || [];
        const children = Array.from({ length: nodes.length }, () => []);
        const outgoing = Array.from({ length: nodes.length }, () => []);
        const incoming = Array.from({ length: nodes.length }, () => []);
        const roots = [];
        nodes.forEach((n, i) => n.parent < 0 ? roots.push(i) : children[n.parent].push(i));
        edges.forEach(([u, v]) => {
          if (u >= 0 && v >= 0 && u < nodes.length && v < nodes.length) {
            outgoing[u].push(v);
            incoming[v].push(u);
          }
        });

        // Subtree weight for proportional radial sector allocation
        const subtreeWeight = new Uint32Array(nodes.length);
        for (let i = nodes.length - 1; i >= 0; i--) {
          let w = 1;
          for (const c of children[i]) w += subtreeWeight[c];
          subtreeWeight[i] = w;
        }
        const hubScore = (i) => {
          const n = nodes[i];
          return (n.calledByCount || incoming[i].length) * 3 + (n.callsCount || outgoing[i].length) + (n.type === 'directory' || n.type === 'file' ? 2 : 0);
        };

        const prodCount = nodes.filter((n) => !n.test && n.type !== 'project').length;
        const testCount = nodes.filter((n) => n.test).length;
        document.getElementById('stat-nodes').textContent = prodCount + ' / ' + testCount;
        document.getElementById('stat-edges').textContent = String(edges.length);

        const canvas = document.getElementById('graph');
        const ctx = canvas.getContext('2d');
        const search = document.getElementById('search');
        const typeFilter = document.getElementById('type-filter');
        const hideTests = document.getElementById('hide-tests');
        const copyCmdBtn = document.getElementById('copy-cmd');
        const btnDrillSel = document.getElementById('btn-drill-selected');
        const btnHopSel = document.getElementById('btn-hop-selected');
        const backBtn = document.getElementById('back');
        const modeDrillBtn = document.getElementById('mode-drill');
        const modeHopBtn = document.getElementById('mode-hop');
        const scopeProdBtn = document.getElementById('scope-prod');
        const scopeTestsBtn = document.getElementById('scope-tests');
        const scopeAllBtn = document.getElementById('scope-all');
        const breadcrumb = document.getElementById('breadcrumb');
        const status = document.getElementById('status');
        const zoomReset = document.getElementById('zoom-reset');

        let mode = 'drill'; // 'drill' | 'hop'
        let scope = prodCount > 0 ? 'prod' : 'all'; // 'prod' | 'tests' | 'all'
        let focus = roots[0] ?? 0;
        let hopCenter = -1;
        let selected = focus;
        const navHistory = [];
        let hits = [];
        let scale = 1, offsetX = 0, offsetY = 0, dragStart = null, dragged = false, renderFrame = 0;

        [...new Set(nodes.map((n) => n.type))].filter((t) => t !== 'project').sort().forEach((t) => typeFilter.add(new Option(t.replaceAll('_', ' '), t)));
        document.getElementById('legend').innerHTML = ['directory', 'file', 'class', 'function', 'web_endpoint', 'test'].map((t) => '<span><i class="dot" style="background:' + colors[t] + '"></i>' + t.replaceAll('_', ' ') + '</span>').join('');

        function matchesScope(n) {
          if (n.type === 'project') return true;
          if (scope === 'prod') return !n.test;
          if (scope === 'tests') return !!n.test;
          return true;
        }

        function nodeColor(n) {
          if (n.test && n.type !== 'project') return colors.test;
          return colors[n.type] || '#94a3b8';
        }

        function prepareCanvas() {
          const rect = canvas.getBoundingClientRect(), ratio = devicePixelRatio || 1;
          canvas.width = Math.max(1, Math.round(rect.width * ratio));
          canvas.height = Math.max(1, Math.round(rect.height * ratio));
          ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
          ctx.clearRect(0, 0, rect.width, rect.height);
          hits = [];
          ctx.setTransform(ratio * scale, 0, 0, ratio * scale, ratio * offsetX, ratio * offsetY);
          return rect;
        }

        function drawCurve(x1, y1, x2, y2, cx, cy, color, width, arrow) {
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.quadraticCurveTo(cx, cy, x2, y2);
          ctx.strokeStyle = color;
          ctx.lineWidth = width;
          ctx.stroke();
          if (arrow) {
            const ang = Math.atan2(y2 - cy, x2 - cx);
            ctx.beginPath();
            ctx.moveTo(x2, y2);
            ctx.lineTo(x2 - 6 * Math.cos(ang - 0.35), y2 - 6 * Math.sin(ang - 0.35));
            ctx.lineTo(x2 - 6 * Math.cos(ang + 0.35), y2 - 6 * Math.sin(ang + 0.35));
            ctx.closePath();
            ctx.fillStyle = color;
            ctx.fill();
          }
        }

        function drawNode(idx, x, y, r, labelText, alignRight, dimmed) {
          const n = nodes[idx];
          const isSel = idx === selected;
          const col = nodeColor(n);
          ctx.save();
          if (dimmed) ctx.globalAlpha = 0.25;
          ctx.beginPath();
          ctx.arc(x, y, r, 0, Math.PI * 2);
          ctx.fillStyle = col;
          ctx.fill();
          if (isSel) {
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 2.5;
            ctx.stroke();
          } else if ((n.calledByCount || incoming[idx].length) >= 3) {
            ctx.strokeStyle = 'rgba(255,255,255,0.45)';
            ctx.lineWidth = 1.2;
            ctx.stroke();
          }
          ctx.fillStyle = isSel ? '#ffffff' : '#cbd5e1';
          ctx.font = (isSel || idx === focus || idx === hopCenter ? '600 ' : '') + '11px system-ui';
          ctx.textAlign = alignRight === null ? 'center' : (alignRight ? 'right' : 'left');
          const short = labelText.length > 26 ? labelText.slice(0, 25) + '…' : labelText;
          const lx = alignRight === null ? x : (alignRight ? x - r - 6 : x + r + 6);
          const ly = alignRight === null ? y + r + 13 : y + 4;
          ctx.fillText(short, lx, ly);
          ctx.restore();
          hits.push({ index: idx, x, y, radius: Math.max(12, r + 5) });
        }

        function renderDrillDown() {
          const rect = prepareCanvas();
          const cx = rect.width / 2, cy = rect.height / 2;
          const baseR = Math.max(110, Math.min(rect.width, rect.height) * 0.36);
          const query = search.value.trim().toLowerCase();
          const tFilter = typeFilter.value;
          const isFiltering = Boolean(query || tFilter);

          let candidates = [];
          if (isFiltering) {
            for (let i = 0; i < nodes.length; i++) {
              const n = nodes[i];
              if (n.type === 'project' || !matchesScope(n)) continue;
              if ((!query || n.label.toLowerCase().includes(query) || n.id.toLowerCase().includes(query)) && (!tFilter || n.type === tFilter)) {
                candidates.push(i);
              }
            }
          } else {
            candidates = children[focus].filter((i) => matchesScope(nodes[i]));
          }

          candidates.sort((a, b) => hubScore(b) - hubScore(a) || subtreeWeight[b] - subtreeWeight[a]);
          const totalCandidates = candidates.length;
          const ring1 = candidates.slice(0, MAX_RING_NODES);
          const overflow = totalCandidates - ring1.length;

          // Subtle concentric guides
          ctx.strokeStyle = 'rgba(148,163,184,0.12)';
          ctx.lineWidth = 1;
          for (const rr of [baseR * 0.58, baseR]) {
            ctx.beginPath(); ctx.arc(cx, cy, rr, 0, Math.PI * 2); ctx.stroke();
          }

          const pos = new Map();
          pos.set(focus, { x: cx, y: cy });

          // Sector angle allocation weighted by subtree size
          const weights = ring1.map((i) => Math.max(1, Math.min(20, Math.sqrt(subtreeWeight[i]))));
          const totalW = weights.reduce((s, w) => s + w, 0) || 1;
          let angle = -Math.PI / 2;
          const ring2Nodes = [];

          ring1.forEach((idx, k) => {
            const span = (Math.PI * 2 * weights[k]) / totalW;
            const mid = angle + span / 2;
            const r1 = baseR * 0.58;
            const x1 = cx + Math.cos(mid) * r1;
            const y1 = cy + Math.sin(mid) * r1;
            pos.set(idx, { x: x1, y: y1, angle: mid });

            // Top 2 child hubs on outer ring when not searching
            if (!isFiltering && ring1.length <= 24) {
              const sub = children[idx].filter((c) => matchesScope(nodes[c])).sort((a, b) => hubScore(b) - hubScore(a)).slice(0, 2);
              sub.forEach((cIdx, sPos) => {
                const subAng = mid + (sub.length === 1 ? 0 : (sPos === 0 ? -0.18 : 0.18) * Math.min(1, span * 1.6));
                const x2 = cx + Math.cos(subAng) * baseR;
                const y2 = cy + Math.sin(subAng) * baseR;
                pos.set(cIdx, { x: x2, y: y2, angle: subAng });
                ring2Nodes.push({ idx: cIdx, parentIdx: idx, x: x2, y: y2, angle: subAng });
              });
            }
            angle += span;
          });

          // Parent-child radial spokes
          ctx.strokeStyle = 'rgba(148,163,184,0.22)';
          ctx.lineWidth = 1;
          for (const idx of ring1) {
            const p = pos.get(idx);
            ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(p.x, p.y); ctx.stroke();
          }
          for (const item of ring2Nodes) {
            const pp = pos.get(item.parentIdx);
            ctx.beginPath(); ctx.moveTo(pp.x, pp.y); ctx.lineTo(item.x, item.y); ctx.stroke();
          }

          // Call edges among visible nodes
          for (const [u, v] of edges) {
            const pu = pos.get(u), pv = pos.get(v);
            if (!pu || !pv) continue;
            const highlight = u === selected || v === selected;
            drawCurve(pu.x, pu.y, pv.x, pv.y, cx, cy, highlight ? 'rgba(56,189,248,0.8)' : 'rgba(129,140,248,0.16)', highlight ? 1.8 : 0.8, highlight);
          }

          const hasSelHighlight = pos.has(selected) && selected !== focus && (outgoing[selected].length || incoming[selected].length);
          const connected = new Set([selected, ...outgoing[selected], ...incoming[selected]]);

          // Draw center focus node
          if (nodes[focus]) drawNode(focus, cx, cy, 13, nodes[focus].label, null, false);

          // Draw ring 1 & ring 2
          for (const idx of ring1) {
            const p = pos.get(idx);
            const r = Math.min(13, 6 + Math.sqrt(hubScore(idx)) * 1.1);
            const childCount = children[idx].filter((c) => matchesScope(nodes[c])).length;
            const lbl = childCount > 0 ? nodes[idx].label + ' (+' + childCount + ')' : nodes[idx].label;
            drawNode(idx, p.x, p.y, r, lbl, Math.cos(p.angle) < -0.1, hasSelHighlight && !connected.has(idx));
          }
          for (const item of ring2Nodes) {
            drawNode(item.idx, item.x, item.y, 5.5, nodes[item.idx].label, Math.cos(item.angle) < -0.1, hasSelHighlight && !connected.has(item.idx));
          }

          backBtn.disabled = navHistory.length === 0 && (focus < 0 || nodes[focus].parent < 0);
          breadcrumb.textContent = isFiltering ? 'Search results' : (nodes[focus]?.id.replace(/^(?:quark|directory|project)::/, '').replaceAll('/', ' › ') || 'Root');
          status.textContent = overflow > 0 ? 'Top ' + ring1.length + ' of ' + totalCandidates + ' (+' + overflow + ' hidden — search or drill)' : ring1.length + ' nodes · ' + scope.toUpperCase();
        }

        function renderCallHop() {
          const rect = prepareCanvas();
          const cx = rect.width / 2, cy = rect.height / 2;
          const r1 = Math.max(95, Math.min(rect.width, rect.height) * 0.24);
          const r2 = Math.max(165, Math.min(rect.width, rect.height) * 0.41);

          if (hopCenter < 0 || !nodes[hopCenter]) {
            hopCenter = selected >= 0 && nodes[selected]?.type !== 'project' ? selected : nodes.findIndex((n) => (n.calledByCount || 0) > 0 && matchesScope(n));
            if (hopCenter < 0) hopCenter = nodes.findIndex((n) => n.type === 'function' || n.type === 'file');
          }
          if (hopCenter < 0) return;

          ctx.strokeStyle = 'rgba(148,163,184,0.14)';
          ctx.lineWidth = 1;
          for (const rr of [r1, r2]) { ctx.beginPath(); ctx.arc(cx, cy, rr, 0, Math.PI * 2); ctx.stroke(); }

          const callers = incoming[hopCenter].filter((i) => matchesScope(nodes[i])).sort((a, b) => hubScore(b) - hubScore(a)).slice(0, 18);
          const callees = outgoing[hopCenter].filter((i) => matchesScope(nodes[i])).sort((a, b) => hubScore(b) - hubScore(a)).slice(0, 18);

          const pos = new Map();
          pos.set(hopCenter, { x: cx, y: cy });

          // Left half for callers, right half for callees
          callers.forEach((idx, i) => {
            const ang = Math.PI * 0.62 + (Math.PI * 0.76 * (i + 0.5)) / Math.max(1, callers.length);
            pos.set(idx, { x: cx + Math.cos(ang) * r1, y: cy + Math.sin(ang) * r1, angle: ang });
          });
          callees.forEach((idx, i) => {
            const ang = -Math.PI * 0.38 + (Math.PI * 0.76 * (i + 0.5)) / Math.max(1, callees.length);
            pos.set(idx, { x: cx + Math.cos(ang) * r1, y: cy + Math.sin(ang) * r1, angle: ang });
          });

          // 2-hop outer ring
          const hop2 = [];
          const seen = new Set([hopCenter, ...callers, ...callees]);
          for (const cIdx of [...callers.slice(0, 6), ...callees.slice(0, 6)]) {
            const neighbors = [...incoming[cIdx], ...outgoing[cIdx]].filter((n) => !seen.has(n) && matchesScope(nodes[n])).slice(0, 2);
            for (const nIdx of neighbors) {
              seen.add(nIdx);
              const baseAng = pos.get(cIdx).angle + (hop2.length % 2 === 0 ? -0.09 : 0.09);
              const x2 = cx + Math.cos(baseAng) * r2, y2 = cy + Math.sin(baseAng) * r2;
              pos.set(nIdx, { x: x2, y: y2, angle: baseAng });
              hop2.push({ idx: nIdx, via: cIdx, isCaller: incoming[cIdx].includes(nIdx) });
            }
          }

          for (const cIdx of callers) {
            const p = pos.get(cIdx);
            drawCurve(p.x, p.y, cx, cy, (p.x + cx) / 2, (p.y + cy) / 2 - 15, 'rgba(251,191,36,0.65)', 1.5, true);
          }
          for (const cIdx of callees) {
            const p = pos.get(cIdx);
            drawCurve(cx, cy, p.x, p.y, (p.x + cx) / 2, (p.y + cy) / 2 + 15, 'rgba(52,211,153,0.7)', 1.5, true);
          }
          for (const h of hop2) {
            const p1 = pos.get(h.via), p2 = pos.get(h.idx);
            drawCurve(p2.x, p2.y, p1.x, p1.y, (p1.x + p2.x) / 2, (p1.y + p2.y) / 2, 'rgba(148,163,184,0.28)', 1, false);
          }

          drawNode(hopCenter, cx, cy, 13, nodes[hopCenter].label, null, false);
          for (const idx of [...callers, ...callees]) {
            const p = pos.get(idx);
            drawNode(idx, p.x, p.y, 7.5, nodes[idx].label, Math.cos(p.angle) < -0.05, false);
          }
          for (const h of hop2) {
            const p = pos.get(h.idx);
            drawNode(h.idx, p.x, p.y, 5, nodes[h.idx].label, Math.cos(p.angle) < -0.05, false);
          }

          backBtn.disabled = navHistory.length === 0;
          breadcrumb.textContent = 'Call-Hop › ' + nodes[hopCenter].label;
          status.textContent = 'Called by ' + callers.length + ' · Calls ' + callees.length + ' · 2-hop ' + hop2.length;
        }

        function updateRelatedTests(idx) {
          const titleEl = document.getElementById('related-tests-title');
          const listEl = document.getElementById('related-tests-list');
          if (idx < 0 || !nodes[idx]) {
            titleEl.textContent = 'Select a symbol or file';
            listEl.innerHTML = '<span class="muted">No selection</span>';
            return;
          }
          // Collect direct & 2-hop test callers + descendant symbols' test callers
          const targets = [idx, ...children[idx].slice(0, 60)];
          const testCallers = new Map();
          for (const t of targets) {
            for (const c1 of incoming[t]) {
              if (nodes[c1].test) testCallers.set(c1, 1);
              for (const c2 of incoming[c1]) {
                if (nodes[c2].test && !testCallers.has(c2)) testCallers.set(c2, 2);
              }
            }
          }
          titleEl.textContent = nodes[idx].label + ' (' + testCallers.size + ' tests)';
          if (testCallers.size === 0) {
            listEl.innerHTML = '<span class="muted">No test callers found for this node.</span>';
            return;
          }
          listEl.innerHTML = '';
          [...testCallers.entries()].slice(0, 15).forEach(([tIdx, hop]) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'test-item';
            btn.innerHTML = '<span>' + nodes[tIdx].label + '</span><span class="badge">' + hop + '-hop</span>';
            btn.addEventListener('click', () => {
              setScope('all');
              hopCenter = tIdx;
              selected = tIdx;
              mode = 'hop';
              showDetails(tIdx);
              render();
            });
            listEl.appendChild(btn);
          });
        }

        function showDetails(idx) {
          selected = idx;
          const n = nodes[idx];
          if (!n) return;
          document.getElementById('node-name').textContent = n.label;
          const parts = [n.type.replaceAll('_', ' ')];
          if (n.test) parts.push('TEST');
          if (n.loc) parts.push(n.loc);
          parts.push('calls ' + (n.callsCount || outgoing[idx].length));
          parts.push('called_by ' + (n.calledByCount || incoming[idx].length));
          document.getElementById('node-type').textContent = parts.join(' · ');

          btnDrillSel.style.display = children[idx].length > 0 ? 'block' : 'none';
          btnHopSel.style.display = n.type !== 'project' && n.type !== 'directory' ? 'block' : 'none';
          if (['function', 'method', 'class', 'record', 'struct', 'trait', 'interface'].includes(n.type)) {
            copyCmdBtn.style.display = 'block';
            copyCmdBtn.dataset.cmd = 'quarkify read ' + n.label;
            copyCmdBtn.textContent = 'Copy: quarkify read ' + n.label;
          } else {
            copyCmdBtn.style.display = 'none';
          }
          updateRelatedTests(idx);
        }

        function setScope(nextScope) {
          scope = nextScope;
          hideTests.checked = scope === 'prod';
          scopeProdBtn.classList.toggle('active', scope === 'prod');
          scopeTestsBtn.classList.toggle('active', scope === 'tests');
          scopeAllBtn.classList.toggle('active', scope === 'all');
        }

        function render() {
          modeDrillBtn.classList.toggle('active', mode === 'drill');
          modeHopBtn.classList.toggle('active', mode === 'hop');
          setScope(scope);
          zoomReset.textContent = Math.round(scale * 100) + '%';
          mode === 'drill' ? renderDrillDown() : renderCallHop();
        }

        function scheduleRender() { if (!renderFrame) renderFrame = requestAnimationFrame(() => { renderFrame = 0; render(); }); }
        function screenPoint(e) { const r = canvas.getBoundingClientRect(); return { x: (e.clientX - r.left - offsetX) / scale, y: (e.clientY - r.top - offsetY) / scale, sx: e.clientX - r.left, sy: e.clientY - r.top }; }
        function zoomTo(next, x = canvas.clientWidth / 2, y = canvas.clientHeight / 2) {
          next = Math.min(6, Math.max(0.3, next));
          const wx = (x - offsetX) / scale, wy = (y - offsetY) / scale;
          offsetX = x - wx * next; offsetY = y - wy * next; scale = next; scheduleRender();
        }
        function resetView() { scale = 1; offsetX = 0; offsetY = 0; render(); }

        function findHit(x, y) {
          let hit = null, best = Infinity;
          for (const h of hits) { const d = Math.hypot(h.x - x, h.y - y); if (d <= h.radius && d < best) { best = d; hit = h; } }
          return hit;
        }

        function goBack() {
          const prev = navHistory.pop();
          if (prev) { mode = prev.mode; focus = prev.focus; hopCenter = prev.hopCenter; }
          else if (focus >= 0 && nodes[focus].parent >= 0) { focus = nodes[focus].parent; }
          showDetails(mode === 'hop' ? hopCenter : focus);
          resetView();
        }

        function activateNode(idx) {
          if (idx < 0 || !nodes[idx]) return;
          if ((mode === 'drill' && idx === focus) || (mode === 'hop' && idx === hopCenter)) {
            if (navHistory.length > 0 || (mode === 'drill' && nodes[focus]?.parent >= 0)) goBack();
            return;
          }
          navHistory.push({ mode, focus, hopCenter });
          if (mode === 'hop') {
            hopCenter = idx;
          } else if (children[idx].some((c) => matchesScope(nodes[c]))) {
            focus = idx; search.value = ''; typeFilter.value = '';
          } else {
            hopCenter = idx; mode = 'hop';
          }
          showDetails(idx);
          resetView();
        }

        let lastHover = -1;
        canvas.addEventListener('click', (e) => {
          if (dragged) return;
          const p = screenPoint(e), hit = findHit(p.x, p.y);
          if (hit) activateNode(hit.index);
        });
        canvas.addEventListener('mousemove', (e) => {
          if (dragStart) return;
          const p = screenPoint(e), hit = findHit(p.x, p.y);
          const nextHover = hit ? hit.index : -1;
          canvas.style.cursor = hit ? 'pointer' : 'grab';
          if (nextHover !== lastHover) {
            lastHover = nextHover;
            if (nextHover >= 0) { showDetails(nextHover); scheduleRender(); }
          }
        });

        canvas.addEventListener('wheel', (e) => { e.preventDefault(); const p = screenPoint(e); zoomTo(scale * (e.deltaY < 0 ? 1.18 : 1 / 1.18), p.sx, p.sy); }, { passive: false });
        canvas.addEventListener('mousedown', (e) => { dragStart = { x: e.clientX - offsetX, y: e.clientY - offsetY }; dragged = false; canvas.classList.add('dragging'); });
        window.addEventListener('mousemove', (e) => { if (!dragStart) return; const nx = e.clientX - dragStart.x, ny = e.clientY - dragStart.y; if (Math.hypot(nx - offsetX, ny - offsetY) > 3) dragged = true; offsetX = nx; offsetY = ny; scheduleRender(); });
        window.addEventListener('mouseup', () => { dragStart = null; canvas.classList.remove('dragging'); setTimeout(() => { dragged = false; }, 0); });
        window.addEventListener('keydown', (e) => { if (e.key === '/' && document.activeElement !== search) { e.preventDefault(); search.focus(); } });

        backBtn.addEventListener('click', goBack);
        modeDrillBtn.addEventListener('click', () => { mode = 'drill'; render(); });
        modeHopBtn.addEventListener('click', () => { mode = 'hop'; if (selected >= 0 && nodes[selected]?.type !== 'project') hopCenter = selected; render(); });
        btnDrillSel.addEventListener('click', () => { if (selected >= 0 && children[selected].length) { navHistory.push({ mode, focus, hopCenter }); focus = selected; mode = 'drill'; search.value = ''; resetView(); } });
        btnHopSel.addEventListener('click', () => { if (selected >= 0) { navHistory.push({ mode, focus, hopCenter }); hopCenter = selected; mode = 'hop'; resetView(); } });
        scopeProdBtn.addEventListener('click', () => { setScope('prod'); render(); });
        scopeTestsBtn.addEventListener('click', () => { setScope('tests'); render(); });
        scopeAllBtn.addEventListener('click', () => { setScope('all'); render(); });
        hideTests.addEventListener('change', () => { setScope(hideTests.checked ? 'prod' : 'all'); render(); });
        copyCmdBtn.addEventListener('click', () => { const c = copyCmdBtn.dataset.cmd || ''; if (navigator.clipboard && c) navigator.clipboard.writeText(c).then(() => { copyCmdBtn.textContent = 'Copied!'; }); });
        document.getElementById('zoom-in').addEventListener('click', () => zoomTo(scale * 1.25));
        document.getElementById('zoom-out').addEventListener('click', () => zoomTo(scale / 1.25));
        zoomReset.addEventListener('click', resetView);
        search.addEventListener('input', () => { mode = 'drill'; render(); });
        typeFilter.addEventListener('change', () => { mode = 'drill'; render(); });
        new ResizeObserver(render).observe(canvas.parentElement);
        showDetails(focus);
        render();
    </script>
</body>
</html>`;
}
