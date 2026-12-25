# Repository Guidelines

## Project Overview

Violentmonkey/Tampermonkey userscripts, one directory per script. `toppreise/` is flagship (Toppreise.ch deals, plus `toppreise/worker/` headless Discord scanner and `toppreise/site/` docs site); `huggingface/` and `perplexity/` are single-file scripts; `fastlog-watcher/` is research-only. User docs: `toppreise/README.md` (`README.de.md`).

## Architecture & Data Flow

Card-centric pipeline in `toppreise/src/app.js` (`processListings()`): extract → price/score → verify history → decorate. Only modular script: `toppreise/src/` → `tools/build.js` → committed bundle `toppreise/toppreise.user.js` (edit `src/`, never the bundle). Settings in `state/config.js`, session in `state/store.js`, chrome on `#tp-root` Shadow host. `toppreise/worker/` reuses `src/domain`, `src/page`, and `src/features` directly via Node (`>=22`) + `linkedom`.

## Key Directories

```text
toppreise/src/{app.js,state,page,domain,scanner,ui,features}/  # source; header in app.js
toppreise/tests/{unit/,test_*.py,mock_toppreise.html}          # Node unit + Playwright suite
toppreise/worker/                                              # standalone deal scanner CLI + Web UI
toppreise/site/                                                # GitHub Pages landing + demo
docs/agent-guide.md                                            # gates, testing, patterns, graph
toppreise/docs/adr/README.md, toppreise/GLOSSARY.md            # decisions, binding UI vocabulary
.agents/skills/userscript-development/SKILL.md                 # live browser & MCP runbook
scratch/                                                       # exploration (gitignored)
```

## Development Commands

Build-then-test; full matrix: `docs/agent-guide.md` (§Gates, §Testing).

```bash
npm run dev:firefox:tp                 # sync daemon + Firefox on target site (:chrome also available)
npm run check                          # bundle drift gate + dev-server self-test
npm run test:smoke                     # all Node unit tests + core lifecycle Playwright test
npm run worker:test                    # toppreise/worker unit tests
node toppreise/tools/build.js --check  # drift gate, run pre/post src/ edit
venv/bin/pytest toppreise/tests/test_ui_modal.py
```

Stage only intended files.

## Live Browser & MCP Loop

Use the `userscript-bridge_` prefixed MCP tools (`userscript-bridge_firefox-devtools` / `userscript-bridge_chrome-devtools`) — never unadorned `firefox-devtools` (lacks `--connect-existing` and spawns a redundant window). Read `#tp-root` `data-tp-diag` via `evaluate_script` and verify visuals with `take_snapshot` / `screenshot_page` directly instead of asking the user. Full setup, runtime detection, BiDi ports, and reload loop: `.agents/skills/userscript-development/SKILL.md`.

## Code Conventions & Common Patterns

DOM via `page/selectors.js`; `domain/` pure and Node-tested; async bounded (`scanner/cache.js`). Snippets, graph guidance, and mock rules: `docs/agent-guide.md` (§Patterns, §Graph).

## Runtime/Tooling Preferences

Stock `node` for build/unit (`>=20`, `>=22` for `worker/`), `venv/bin/pytest` for browser tests; versions in `tests/requirements.txt`. Both conftest files auto-configure local `.playwright-browsers`; importlib mode and `-n 4` parallelization are configured in `pytest.ini`.

## Testing & QA

Targeted-first: narrowest `unit/<name>.test.js` or `test_<name>.py`. Full workflow: `docs/agent-guide.md` (§Testing).
