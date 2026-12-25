# Agent Guide: Toppreise Workflows

Procedural detail behind `AGENTS.md`. Two branches: test runs → §Testing; code changes → §Patterns, §Header, §Gates.

## Gates

```bash
node toppreise/tools/build.js          # rebuild bundle after src/ edits, before test/commit
node toppreise/tools/build.js --check  # drift gate, run pre/post src/ edit
npm run check                          # bundle drift gate + dev-server self-test
npm run dev:check                      # dev-server self-test only
npm run build:beta                     # manual side-by-side beta build (toppreise/toppreise.beta.user.js)
npm run fixtures:check                 # live DOM drift gate, audits live Toppreise selectors + vendored CSS without modifying files
npm run fixtures:update                # refresh live snapshots (neue, list, box, expert, detail) + assets/*.css + mock_toppreise.html
```

Commits run `bump_version_precommit.py` (rebuild, `--check`, unit tests, `@version` patch-bump, adjacent README version sync); a failing gate aborts. When deleting files, clear the gate: `rg '<deleted-name>' bump_version_precommit.py <script>/tools/ AGENTS.md`. `git status` first; stage only intended files.

## Graph

- Project `home-tazztone-_coding-userscripts`, indexed `moderate` (re-index after moves/renames).
- Bare symbol names collide between `src/` and built `toppreise.user.js`; trace with qualified names.
- Zero-degree hits are candidates only — verify with `rg`/LSP (graph misses callback refs, listener args, Proxy traps, Tampermonkey wiring, and pytest entries).

## Testing

```bash
npm run test:smoke                                                          # fast smoke (<4s): all Node unit tests + core lifecycle test
npm run worker:test                                                         # toppreise/worker unit tests
node --test toppreise/tests/unit/*.test.js                                  # fast layer (<100ms); single file: tests/unit/<name>.test.js
node --test --test-name-pattern="<name>" toppreise/tests/unit/<f>.test.js   # one case
venv/bin/pytest toppreise/tests/test_ui_modal.py                            # single Playwright suite
venv/bin/pytest toppreise/tests/test_site_drift.py                          # selector contract vs offline live snapshots
venv/bin/pytest toppreise/tests/test_layout_matrix.py toppreise/tests/test_site_drift.py  # real-CSS geometry + contract matrix across all 5 layouts
venv/bin/pytest                                                             # all (auto-parallelized across 4 workers)
venv/bin/pytest toppreise/tests/test_catalog_layout.py::test_name           # one case
node --test huggingface/tests/test_logic.js                                 # HF gate
bash toppreise/tools/refresh-screenshot.sh                                  # full gallery into docs/shots/*.webp + index.html
bash toppreise/tools/refresh-screenshot.sh toolbar                          # single scene (<4s)
bash toppreise/tools/refresh-screenshot.sh --check                          # dry-run selector gate (no image writes)
```

Local `.playwright-browsers` is auto-discovered by `conftest.py`. Fixture: `page.evaluate(bundle)` on `file://mock_*.html` (see `toppreise/tests/conftest.py`); mocks hand-rolled (`page.route`, stub objects). Suites stay placeholder-free; exploration goes in `scratch/`. Parallel `-n 4` and `--import-mode=importlib` configured in `pytest.ini`. Fail-fast defaults in `conftest.py`: 2.5s locator/page timeout (override via `timeout=...` if needed), instant fail on unhandled `pageerror`, expect timeout at 2s, CSS transitions disabled.

Note: `toppreise/tests/test_catalog_layout.py` contains exact duplicate assertion pairs — include surrounding context lines in edits to avoid multi-match duplication.

## Patterns

- DOM queries through `page/selectors.js`; `domain/` stays pure and Node-tested.
- Use shared `createMockNode` in `toppreise/tests/unit/helpers.js` for unit-test DOM mocks (traversal, comma selectors, `classList.toggle`, child ops) instead of hand-rolling per-file stubs.
- Use `queryFirst(root, selectors)` (`toppreise/src/page/product-offers.js`) for prioritized fallback queries; comma-separated `querySelector('a, b')` returns the first DOM-order match (e.g. `.image` link before `.product-name`).
- `fetch()` URLs carry an origin fallback so `file://` mocks resolve:
  ```javascript
  const baseUrl = (location.origin && location.origin.startsWith('http')) ? location.origin : 'https://www.toppreise.ch';
  ```
- Mocked routes fulfill with `headers={'access-control-allow-origin': '*'}`.
- Switches: assert `is_checked()`, click `.tp-slider`; null-check dual range+number inputs before binding.

## Live Browser Loop

Canonical runbook (launchers, runtime resolution, Dev Profile, Violentmonkey XPI provisioning, SSE reload, MCP inspection snippets): [`.agents/skills/userscript-development/SKILL.md`](../.agents/skills/userscript-development/SKILL.md). Always use `userscript-bridge_` prefixed MCP tools — never unadorned `firefox-devtools`.

## Header

Header source of truth is `toppreise/src/app.js`. Side-by-side branch beta: run `npm run build:beta` (or `node toppreise/tools/build.js --beta [--branch=<ref>]`) to emit `toppreise/toppreise.beta.user.js` with `[Beta]` `@name`, `<version>-beta` (synced runtime fallback), and branch raw `@updateURL`/`@downloadURL`. Pre-commit ignores `*.beta.user.js` (manual rebuilds). Remove `toppreise/toppreise.beta.user.js` (`git rm`) before merging to `main`.

## UI Invariants

Single-page settings modal; no filter-bar controls duplicated in the modal; continuous heat scale around parity; UI strings per `toppreise/GLOSSARY.md`, code identifiers and storage keys stable. Graduating a feature sweeps `README.md`, UI strings, comments, `_beta_` test names.
