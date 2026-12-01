# Quarkify — AI Agent Guide

Quarkify is a zero-dependency, local-first static topology engine designed primarily for AI coding agents to orient, search, trace call graphs, and read exact symbol line ranges with minimal token usage.

## One-Time Machine Setup (Zero Target-Repo Footprint)

```bash
npm link          # installs global `quarkify` CLI linked to this repo
quarkify setup    # symlinks skills/analyze into global agent skill dirs (agy/claude/codex)
```

Because both `npm link` and `quarkify setup` use symlinks, any `git pull` or edit in this repository immediately updates `quarkify` across all projects. `.quarkify-manifest.json` includes `engineHash` (SHA-256 of `quarkify.mjs`), so parser updates automatically invalidate stale caches on the next run.

## AI Usage in Any Target Repository

- `quarkify map` — compact architecture overview (roles, top hubs, key entrypoints)
- `quarkify find <query> [--kind k] [--role r]` — locate symbols with `file:Lstart-end`
- `quarkify refs <Container.Name|Name>` — outgoing `calls` and incoming `called_by`
- `quarkify role [roleName]` — list roles or symbols in a specific role
- `quarkify read <Container.Name|file:Lstart-end> [--context N]` — print only the symbol's line slice
- `quarkify open [--print]` — open or print `<repo>/.quarkify/output/index.html`
- `quarkify sync [--full] [--depth symbol|stmt] [--strict-coverage]` — explicit rebuild
- `quarkify hook <install|uninstall>` — optional git hook auto-sync

All generated artifacts stay strictly inside `<targetRepo>/.quarkify/` with an internal `.quarkify/.gitignore` (`*`), leaving the target repository's `git status` clean.

## Developing & Testing Quarkify

- Engine: `quarkify.mjs` (Node.js >= 22.12.0, ESM, zero npm runtime dependencies)
- Discovery & runner: `skills/analyze/scripts/analyze.mjs`
- Global CLI: `bin/quarkify.mjs`
- Run tests: `npm test`
- Strict coverage check on any repo: `quarkify sync --full --strict-coverage <repo>`
