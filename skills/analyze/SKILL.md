---
name: analyze
description: Map and query any local source repository with Quarkify (`quarkify map`, `find`, `refs`, `role`, `read`, `open`). Use before reading whole files or broad grepping when exploring architecture, locating symbols, tracing callers/callees, or generating an offline HTML topology viewer.
---

# Quarkify — AI Codebase Navigation

Use `quarkify` directly in the target repository root. All query commands auto-sync `.quarkify/` incrementally (typically <0.5s) and keep every artifact inside `<repo>/.quarkify/` (auto-gitignored). Never edit or commit `.quarkify/`.

## Primary Workflow (Token-Minimal)

1. **Orient first**:
   ```bash
   quarkify map
   ```
   Returns file/extension counts, role breakdown, top referenced hubs (`calledBy`), top orchestrators (`calls`), and key endpoints/data access symbols.
2. **Locate symbols or roles**:
   ```bash
   quarkify find <pattern> [--kind fn|class|record|type_alias] [--role <role>]
   quarkify role [web_endpoint|data_access|background_job|...]
   ```
3. **Trace impact before editing**:
   ```bash
   quarkify refs <Container.Symbol|Symbol>
   ```
   Prints outgoing `calls` and incoming `called_by` with exact `file:Lstart-end` locations.
4. **Read only the symbol's lines** (never read whole files unnecessarily):
   ```bash
   quarkify read <Container.Symbol|file:Lstart-end> [--context 5]
   ```
5. **Interactive HTML viewer** (only when the user asks to view visually):
   ```bash
   quarkify open          # opens .quarkify/output/index.html in browser
   quarkify open --print  # prints file path & file:// URL without launching browser
   ```

## Fallback & Advanced Flags

- If `quarkify` is not on `$PATH`, run:
  `node <skill-directory>/scripts/analyze.mjs "<repository-root>"`
  and inspect `.quarkify/output/symbols.tsv` and `.quarkify/output/ai_context_guide.txt`.
- Force full rebuild or statement-level trees only when needed:
  `quarkify sync --full` / `quarkify sync --depth stmt` / `quarkify sync --strict-coverage`
- Skip auto-sync when reading an already-fresh index repeatedly: pass `--no-sync`.
- Keep everything local. Never execute target-repo config files, upload source code, or launch a server.
