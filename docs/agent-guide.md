# Agent Guide: Toppreise Workflows

Procedural detail behind `AGENTS.md`. Two branches: test runs → §Testing; code changes → §Patterns, §Header, §Gates.

## Gates

```bash
node toppreise/tools/build.js          # rebuild bundle after src/ edits, before test/commit
node toppreise/tools/build.js --check  # drift gate, run pre/post src/ edit
npm run build:beta                     # manual side-by-side beta build (toppreise/toppreise.beta.user.js)
npm run fixtures:check                 # live DOM drift gate, audits live Toppreise selectors + vendored CSS without modifying files
npm run fixtures:update                # refresh live snapshots (neue, list, box, expert, detail) + assets/*.css + mock_toppreise.html
```

Commits run `bump_version_precommit.py` (rebuild, `--check`, unit tests, `@version` patch-bump); a failing gate aborts. When deleting files, clear the gate: `rg '<deleted-name>' bump_version_precommit.py <script>/tools/ AGENTS.md`. `git status` first; stage only intended files.

## Graph

Project `home-tazztone-_coding-userscripts`, indexed `moderate` (filtered+semantic; `full` would pull gitignored `.playwright-browsers`/`venv`). Structural questions first: `search_graph` to find, `trace_path` for callers/callees, `get_code_snippet` to read. Bare names are ambiguous (src + built bundle `toppreise.user.js`); trace with the qualified name. Re-index via `index_repository(mode="moderate")` after moves/renames.
Zero-degree hits are candidates only: re-check with `rg`/LSP before deleting. The graph misses callback references (`forEach(scheduleApproval)`), listener args (`addEventListener('abort', onAbort)`), Proxy traps (`get:`), Tampermonkey wiring, and pytest entries — all falsified live in Oct 2026; only `batchSignal` was truly dead.

## Testing

```bash
npm run test:smoke  # fast iteration smoke (<4s): all node unit tests + core lifecycle browser test
node --test toppreise/tests/unit/*.test.js  # fast layer (<100ms); single file: tests/unit/<name>.test.js
node --test --test-name-pattern="<name>" toppreise/tests/unit/<f>.test.js  # one case
venv/bin/pytest toppreise/tests/test_ui_modal.py
venv/bin/pytest toppreise/tests/test_site_drift.py  # verify userscript selectors against offline live snapshots
venv/bin/pytest toppreise/tests/test_layout_matrix.py toppreise/tests/test_site_drift.py  # real-CSS geometry + contract matrix across all 5 layouts
venv/bin/pytest  # all (auto-parallelized across 4 workers)
venv/bin/pytest toppreise/tests/test_catalog_layout.py::test_name  # one case
node --test huggingface/tests/test_logic.js  # HF gate
bash toppreise/tools/refresh-screenshot.sh          # full gallery into docs/shots/*.webp + index.html
bash toppreise/tools/refresh-screenshot.sh toolbar  # single scene (<4s)
bash toppreise/tools/refresh-screenshot.sh --check  # dry-run selector gate (no image writes)
```

Local `.playwright-browsers` is auto-discovered by `conftest.py`. Fixture: `page.evaluate(bundle)` on `file://mock_*.html` (see `toppreise/tests/conftest.py`); mocks hand-rolled (`page.route`, stub objects). Suites stay placeholder-free; exploration goes in `scratch/`. Parallel `-n 4` and `--import-mode=importlib` configured in `pytest.ini`. Fail-fast defaults in `conftest.py`: 2.5s locator/page timeout (override via `timeout=...` if needed), instant fail on unhandled `pageerror`, expect timeout at 2s, CSS transitions disabled.

## Patterns

- DOM queries through `page/selectors.js`; `domain/` stays pure and Node-tested.
- Use `queryFirst(root, selectors)` (`toppreise/src/page/product-offers.js`) for prioritized fallback queries; comma-separated `querySelector('a, b')` returns the first DOM-order match (e.g. `.image` link before `.product-name`).
- `fetch()` URLs carry an origin fallback so `file://` mocks resolve:
  ```javascript
  const baseUrl = (location.origin && location.origin.startsWith('http')) ? location.origin : 'https://www.toppreise.ch';
  ```
- Mocked routes fulfill with `headers={'access-control-allow-origin': '*'}`.
- Switches: assert `is_checked()`, click `.tp-slider`; null-check dual range+number inputs before binding.

## Live Browser Loop

Agentic workflow pairing an active browser session with CLI agent via DevTools MCP (`.agents/skills/userscript-development/SKILL.md`):

```bash
npm run dev:firefox:tp                 # 1-line: sync daemon + Firefox on target site
npm run dev:chrome:tp                  # 1-line: sync daemon + Chrome on target site
npm run dev:firefox:tp:install         # one-time: opens Dev Loader stub install tab in Firefox
npm run dev:chrome:tp:install          # one-time: opens Dev Loader stub install tab in Chrome
npm run dev:firefox:clean              # reset isolated Firefox Dev Profile
# Single-script targets: :hf (HuggingFace) or :px (Perplexity)
```

1. **One-time stub setup**: Run `npm run dev:firefox:tp:install`. Firefox auto-provisions Violentmonkey XPI and routes to `/setup/<script>` for 1-click `[DEV]` stub installation. Never needs manual reinstallation.
2. **Standard launch & runtime resolution**: Run `npm run dev:firefox:tp`. Detects runtime (Native → Flatpak `org.mozilla.firefox` → Snap) and launches with persistent **Dev Profile**, debug invariants in `user.js`, and `--die-with-parent`. Opens target site directly with remote debugging enabled (port 2828 Marionette + 9222 BiDi). Running instances attach tabs automatically without restart or lock contention. Set `FIREFOX_BIDI_PORT=9223` if 9222 collides with Chrome CDP.
3. **Zero-touch reload**: Edit `src/` modules — dev server auto-rebuilds and broadcasts an SSE event on `/events` that reloads connected tabs in <50ms (with CSP-safe `/version/<script>` fallback polling).
4. **Agent verification via MCP** (`userscript-bridge_firefox-devtools` / `userscript-bridge_chrome-devtools`):
   - Always call the `userscript-bridge_` prefixed tools to connect to Marionette port 2828 / BiDi port 9222. Do NOT use unadorned `firefox-devtools` as it lacks `--connect-existing` and spawns a separate browser window.
   - `evaluate_script`: Query `#tp-root` `data-tp-diag` (version, cards, counts, `lastError`) and computed element styles.
   - `take_snapshot`: Get DOM hierarchy and stable UIDs without asking the user.
   - `screenshot_page` / `screenshot_by_uid`: Capture screenshots directly to verify layouts.
   - `navigate_page`: Navigate active tab on demand.
5. **Quality gates**: Run offline gates (`npm run test:smoke`) before committing.

## Header

Header source of truth is `toppreise/src/app.js`. Side-by-side branch beta: run `npm run build:beta` (or `node toppreise/tools/build.js --beta [--branch=<ref>]`) to emit `toppreise/toppreise.beta.user.js` with `[Beta]` `@name`, `<version>-beta` (synced runtime fallback), and branch raw `@updateURL`/`@downloadURL`. Pre-commit ignores `*.beta.user.js` (manual rebuilds). Remove `toppreise/toppreise.beta.user.js` (`git rm`) before merging to `main`.

## UI Invariants

Single-page settings modal; no filter-bar controls duplicated in the modal; continuous heat scale around parity; UI strings per `toppreise/GLOSSARY.md`, code identifiers and storage keys stable. Graduating a feature sweeps `README.md`, UI strings, comments, `_beta_` test names.
