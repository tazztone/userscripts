# Toppreise Persistent Deal Scanner Worker

Standalone one-shot Node CLI (`>=22`, zero userscript bundle impact) that scans a configured Toppreise *Mein Feed*, verifies candidates against `/plugins/product/pricechart`, deduplicates with an atomic JSON ledger (`data/state.json`), and posts qualified deals to Discord.

Reuses repo modules directly:
- `../src/domain/custom-feed.js` (URL builder & fetch plan)
- `../src/page/cards.js` & `../src/page/product-offers.js` (via `linkedom`, zero duplicated selectors)
- `../src/domain/price.js` & `../src/domain/deal-score.js` (price-series glitch filter & weighted scoring)
- `../src/features/discord-recipe.js` & `../src/features/share-discord.js` (formatting & webhook delivery)

## 1. Local test & setup

Root shortcuts (from repo root):

```bash
npm run worker:probe   # reachability & runtime check
npm run worker:dry     # preview top verified deals (no posts, no state write)
npm run worker:seed    # silence current deals into data/state.json (0 posts)
npm run worker:run     # live run (posts up to maxPostsPerRun)
npm run worker:ui      # localhost Web UI at http://127.0.0.1:8787
npm run worker:test    # unit tests
```

First-time setup:

```bash
# 1) Install single dependency (linkedom) inside worker/ only
npm --prefix toppreise/worker install

# 2) Create local config & secrets (both gitignored)
cp toppreise/worker/config.example.json toppreise/worker/config.json
cp toppreise/worker/.env.example toppreise/worker/.env
# Edit config.json and set DISCORD_WEBHOOK_URL (+ optional DISCORD_ADMIN_WEBHOOK_URL)

# 3) Dry-run, then optional single live test post
npm run worker:dry
node toppreise/worker/cli.mjs --limit 1

# 4) Seed remaining current deals silently before enabling timer
npm run worker:seed
```

## 2. Config notes

- **`feed.includeCatIds`**: defaults to `["c200"]` (*Computer & Zubehör*) for a focused out-of-the-box dry-run. Set `[]` with `"categoryMode": "custom"` to scan all categories.
- **`feed.q`**: optional keyword query (e.g. `"zigbee"`), appended as `q=...` to generated `/produktsuche` URLs without re-encoding `%2b` in `sfh=`. **Live caveat (Dec 2026):** Toppreise returns a `Kurze Prüfung` challenge page on direct HTTP `q=` search URLs (worker fails loudly with `wafBlocked` and does not bypass it). Use `feed.includeCatIds` (`cpsids=`) + `sfh=` feeds for headless scanning instead.
- **`feed.urls`**: optional array of raw `https://www.toppreise.ch/...` URLs (e.g. `["https://www.toppreise.ch/produktsuche?cpsids=c200&sfh=pr%7E2"]`). When non-empty, overrides `buildFetchPlan` and `feed.q`; URLs are fetched verbatim and deduplicated by `pid`. (Raw URLs containing `q=` currently hit the same `Kurze Prüfung` gate.)
- **`filters.shippingBasis`**: `"product"` or `"shipping"`. Ledger keys include the basis (`<pid>:<basis>`) so price comparisons never mix bases.
- **`scoring.weightRecord`**: defaults to `0.75` (75% previous low / record margin, 25% rolling median), matching the userscript default.
- **`posting.cooldownHours` / `realertDropPct`**: `pricechart` is skipped for already-posted deals during cooldown unless the card price drops by at least `realertDropPct`.
- **`http.rejectCacheHours`**: defaults to `24`. Non-qualified `pricechart` results are cached in `state.priceCache` for that TTL while card price and scoring signature (`priceCacheSig`) match; any scoring change invalidates the cache automatically.
- **Default Discord layout**: when `posting.recipe` is empty and a `/produktsuche` card omits dealer name, the worker uses `DEFAULT_WORKER_LAYOUT` (`# {price} +{offers}`) so offer count stays on the price line instead of creating an orphan `+N` line.
- **Transient retries**: feed `GET` and `pricechart` `POST` retry once on `429`/`5xx`; `403` and `Kurze Prüfung` never retry.
- **Empty feed vs selector drift**: a `0`-card page with Toppreise's browsing shell and `data-state-hits="0"` is recorded as a clean `ok` run (`empty-feed`); `0` cards on a non-empty or unexpected page still throws and alerts `DISCORD_ADMIN_WEBHOOK_URL` (with automatic `thread_name` fallback for Forum admin webhooks).
- **WAF findings**: `GET /produktsuche` must not send `X-Requested-With`; `POST /plugins/product/pricechart` requires session cookies from the feed response + `Referer` + browser `User-Agent` (bare POST returns `403`).

## 2b. Local Web UI

```bash
npm run worker:ui
# Open http://127.0.0.1:8787
```

Edits/validates `config.json` with plain-English controls (category chips, labeled ratings/availability/sort from `custom-feed.js`, Feed Builder vs Raw URLs toggle, Deal Rules strictness presets `Relaxed` / `Balanced` / `Strict` / `Banger Only`, collapsed Advanced section, sticky save bar with Save & Dry-Run prompt), live config summary + clickable fetch URL preview, live sample Discord message preview, run history (`cacheHits` + human-readable rejection reasons), posted/seeded deals, webhook status (booleans only — never exposes `.env` secrets), clears `priceCache`, and triggers confirmed **Seed Feed**, **Run Dry-Run** (last result & expanded log persist in `data/last-dry-run.json`), and **Run Live** actions. On Proxmox, forward localhost instead of exposing port `8787`:

```bash
ssh -L 8787:127.0.0.1:8787 <user>@192.168.1.111
```

## 3. Automated tests

```bash
npm --prefix toppreise/worker test
```

## 4. Deploy to Proxmox LXC/VM (`192.168.1.111`)

Run the probe from the target LXC/VM first to verify IP reputation:

```bash
node /opt/toppreise-worker/toppreise/worker/probe.mjs
```

Install dependencies, configure `config.json` and `.env`, run `--seed-only` once, then install the `systemd` units from `/opt/toppreise-worker` (`Type=oneshot` prevents overlapping runs automatically):

```bash
sudo cp toppreise/worker/deploy/toppreise-worker.service toppreise/worker/deploy/toppreise-worker.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now toppreise-worker.timer
systemctl list-timers toppreise-worker.timer
journalctl -u toppreise-worker.service -n 50
```

Optional always-on localhost Web UI (access via `ssh -L 8787:127.0.0.1:8787 <user>@192.168.1.111`):

```bash
sudo cp toppreise/worker/deploy/toppreise-worker-ui.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now toppreise-worker-ui.service
```

Timer schedule uses `OnCalendar=*-*-* 00/4:00:00` (every 4 hours with up to 10m random jitter). Edit that line to adjust frequency.
