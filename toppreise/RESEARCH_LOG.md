# Toppreise.ch Suite — Research & Selector Reference

> Code is truth for selectors (`src/page/selectors.js`, `src/page/cards.js`, `src/page/sort.js`, `tests/mock_toppreise.html`) and decisions (`docs/adr/README.md`). This reference keeps only what code doesn't say: live DOM contracts, WAF rules, formulas, and integration gotchas.

## 1. Live DOM Contracts

### Feed Skeleton (`/neue-toppreise` & `/neue-toppreise/<path>-c<id>`)

```html
<body class="Page_ListTopPriceReductionProducts" data-current_url="/neue-toppreise">
<div id="FrameContent">                          <!-- suite bar anchors HERE, before page wrapper -->
  <div id="Page_ListTopPriceReductionProducts">
    <div class="row">                            <!-- 2-col layout: sidebar + main; never touch -->
      <div class="filterBoxContainer">…#Plugin_CategoryMainSelectionLeft_*…</div>
      <div class="contentBox">
        <div id="Plugin_IgnoredCategories_*">…native chips…</div>
        <div class="tabbedContainer"><div class="contentBox"><div class="f_tab selected"><div class="tabContent">
          <div id="Plugin_TimePeriod_*">…radio.f_timePeriod…</div>
          <div id="Plugin_TopPriceReductionProductListFull_*" class="standardListWithoutBorder">
            <p class="relevanceHint">Ohne Kategorie zeigen wir nur gefragte Produkte…</p>
            <div class="standardList container"><div class="row">
              <a class="Plugin_Product medium-box col-12 col-sm-6 col-lg-4 col-xxxl-3"
                 data-entity-id="PID" href="/preisvergleich/<CategorySlug>/<Title>-p<PID>">…card…</a>
              <div class="col-12 fillUpSeparator">Weitere Preissenkungen</div>
              <a class="Plugin_Product medium-box …">…remaining cards…</a>
            </div></div>
```

- `isNeueToppreisePage()` checks `data-current_url` **and** `data-current-url`, `location.href` (`neue-toppreise|new-best-prices|nouveaux-meilleurs-prix`), and `body.Page_ListTopPriceReductionProducts`; excludes `Page_Browsing` / `Page_ProductSearch` and `produktsuche|katalog|search|suche` URLs.
- **Subcategory feeds:** `/neue-toppreise/<Category-Path>-c<CatID>` shares the same body class and layout (~50–300 cards/branch). `.relevanceHint` and `.fillUpSeparator` appear only on the uncategorized root feed.
- **Direct `<a>` cards:** Feed cards carry grid classes on the anchor itself; `card.closest('a[href]')` + `tagName` check is required (`card.querySelectorAll('a')` returns `0`). Every `href` exposes the subcategory slug (`/preisvergleich/<CategorySlug>/<Title>-p<PID>`) with zero network overhead.
- **Card interior:** `.product-image` inside `.col-auto` (constrain `.product-image img, .image_container img` to `≤75px`, `object-fit: contain`), `.product-name`, `.product-rating`, `.product-price` (`.shippingPrice` + `.productPrice` → `.Plugin_Price`). Feed cards have **no** offer counts or dealer sublines (`extractOfferCount → 0`, `pageHasOffers → false`).
- **Discount badge:** `.badge.badge-dif(.m_1_25|.m_26_50|.m_51_100)` (`m_51_100` consolidates ≥51%). Inner: `<div class="text">Differenz</div><p>-XX%</p>`.
- **Detail pages:** PID from `data-entity-id` or `/-p(\d+)/`; price from `.productPrice .Plugin_Price` → fallback `.Plugin_Price` (ordered single queries, never one grouped selector).

### Catalog / List Differences

- Cards: `.Plugin_Product.mixedBrowsingList, .mixedBrowsingListProduct`; dealer rows `.Plugin_DealerRelProdPriceInfo`; offer counts present.
- Variant families group under `.Plugin_ProductCollItem > .Plugin_ProductCollectionRelProductsList > .Plugin_Product.f_collection` (indivisible sort unit — never split subcards out).
- No native `.badge-dif` → suite injects `.badge.badge-dif.tp-injected-badge` (50px circle on feeds) or compact inline `.tp-deal-pill` (`flex-direction: row !important`; subcards attach beside `.bold` variant title). List view requires `.mixedBrowsingListProduct { padding-right: 68px }`.

### Native Ignored-Category & Sidebar Surfaces

- Chip bar `#Plugin_IgnoredCategories_*` (`data-context-hash`, `data-ajax-url="/plugins/filter/IgnoredCategories"`, `data-ignored-count`, `data-active`): `.ignoreCategoryHint`, chips `.ignoredCategory.f_IgnoredCategories_Show[data-vcat-id][data-ident]`, `.moreChipsToggle`, `.resetAll.f_IgnoredCategories_Reset` (`.AbstractDialog_IgnoredCategoriesResetDialog`), `.emptyBecauseIgnored`.
- Sidebar `#Plugin_CategoryMainSelectionLeft_*[data-trgt="TopPriceReductionProductListFull"]`: `li.category_level_0` + `span.ignoreCategory.f_IgnoredCategories_Hide[data-vcat-id]`, toggles `.f_showMoreCatDetails` / `.f_hideMoreCatDetails`.
- Per-card trigger `.hideCategoryTrigger.f_IgnoredCategories_MenuTrigger` occupies `top: 0; right: 0; z-index: 3` (keep suite badges clear at `top: 10px; right: 10px`). Hover loads `.IgnoredCategoriesMenu .entry.f_IgnoredCategories_MenuEntry[data-vcat-id]` via `POST /plugins/filter/IgnoredCategories`.

### Price Alarm Selectors & Timing

`.Plugin_NewInfoMailForm` inside `.AbstractDialog_NewInfoMailFormDialog`: current price `.shippingPrice .Plugin_Price` → `.productPrice .Plugin_Price`; target `input#f_NewInfoMailForm_priceFrom | input[name="im_nimf_pvf"]`; duration `input[name="im_nimf_du"]` + `li[data-value="730"]`; GDPR `input#im_nimf_prtrm`; submit `input.f_submitbtn`; close `.AbstractDialog_CloseButton`.
**Lifecycle:** 300ms pre-submit settle + 800ms post-submit grace before close — closing synchronously aborts the `/plugins/infomails/NewInfoMailForm` POST and races validator binding.

## 2. Suite Architecture Contracts

- **Shadow DOM:** `<div id="tp-root">` (open shadow) on `document.body`; settings `<dialog id="tp-settings-dialog">` opens via `showModal()` (Top Layer). Popovers inside an open Top-Layer dialog must mount inside the dialog (`mountContainer`), not `document.body`, or they render behind the backdrop. Toasts live in `#tp-toast-container` (shadow).
- **2-layer config storage:** `GM_setValue` + domain `localStorage['tp_suite_v2_' + key]` mirror (reads prefer GM → backup → default; corrupt JSON never throws). Secrets (`DISCORD_WEBHOOK_URL`, `TAVILY_API_KEY`, `OPENROUTER_API_KEY`) stay strictly in `GM_setValue`.
- **Config dispatcher:** All mutations go through `updateConfig(key, val)` / `updateConfigs(entries)` → `syncUiControl` + body classes + `processListings()`. Weight `0` is valid — use `isNaN(raw) ? 75 : raw`, never `parseInt(...) || 75`.

## 3. Deal Engine

### Endpoints & WAF Rules

1. **JSON series (primary, ~50ms):** `POST /plugins/product/pricechart` (`application/x-www-form-urlencoded`, `X-Requested-With: XMLHttpRequest`): `pcspagdpi={pid}&pcspagdfdt=0000-00-00&pcspagdtd=&p_pc_ch=&lang=de` → `[[[ts, price_product]…], [[ts, price_shipping]…]]`. Origin fallback required for `file://` mocks: `location.origin.startsWith('http') ? location.origin : 'https://www.toppreise.ch'`.
2. **HTML dialog (fallback):** `GET /plugins/product/pricechart?p_pc_pid={pid}` (same XHR header). Read aggregates after `<div class="title">Tiefstpreis|aktueller Toppreis|Höchstpreis</div>` via `nextElementSibling?.querySelector('.Plugin_Price')` or `closest('.col-4,.col-md-3,.col-md,[class*="col-"]:not(.title)')` + regex fallback — never bare `closest('.col-12')` (matches `.title` itself). Labels resolve DE/FR/IT/EN.
3. **WAF / bot gates:** Bare `curl` / default headless UA → `403`. Full HTML `GET` requests (`/produktsuche/...`, `/neue-toppreise/...`) must **omit** `X-Requested-With: XMLHttpRequest` (`403` otherwise). `POST /plugins/product/pricechart` requires browser `User-Agent`, `Referer`, and session cookies from the feed response.

### Validation Formulas (integer cents via `priceToCents`)

- At low: `cents(P_curr) == cents(Tiefstpreis)`. New low: `cents(P_curr) < cents(Tiefstpreis)` or equal cents with analyzed-series `isNewAllTimeLow`. Trailing-plateau walk is strict-cent (no tolerance band).
- Record breakthrough: `D_record = (P_prev_low − P_curr) / P_prev_low × 100` (raw decides ≥2% gate; rounded displays).
- Markup: `(P_curr − Tiefstpreis) / Tiefstpreis × 100`.
- Subline keeps `Bisher: CHF XX.XX` whenever known and ≥1¢ below current, combined with the Ø segment when available.

### Outlier Sanitizing & Rolling Median (`src/domain/price.js`)

- `sanitizeTimeSeries`: localized rolling median (`±15` points / 31-point span) via `rollingMedians()`. Hardcoded silent guard: `band = 0.50`, `maxGlitchHours = 48` (UI knobs removed in `b4ca89d`). Dip candidate `< (1 - band) * M_local` (spike mirrored) with clean recovery, anchored against verified live price (`isLiveAnchored`). Exposed as `filteredOutliers`.
- `BESTPREISE_MEDIAN_HORIZON_DAYS`: default `365`, range `30–730` + `0` = Lifetime (toolbar `760` = Lifetime sentinel). Falls back to lifetime median if window has `<3` points (`medianFallback` + `medianHorizonLabel` shows `Lifetime` honestly). Live sampling is daily & uniform (607–3,825 pts/product, max gap 1.0d).

### Gewichtete Differenz (`src/domain/deal-score.js`, ADR-0005)

```text
Blend     = isZeroMargin ? 0 : max(1, round((1 − W) · D_median + W · D_record))
D_median  = (P_median − P_curr) / P_median × 100
D_record  = (P_prev_low − P_curr) / P_prev_low × 100  (0 if matching record)
W         = BESTPREISE_WEIGHT_RECORD (default 0.75; slider 0–100 step 5, debounced)
```

- Qualification gate: at/below low, ≥2% lifetime variance, ≥`BESTPREISE_MIN_POINTS` (default `5`), non-negative savings (`isZeroMargin` covers exact 0% deals).
- Single metric everywhere (ADR-0005): the blend prints on the badge, drives card heat via `getHeatInput()`, and drives feed sort ↓. Rek/Ø remain as the consolidated subline split.
- `HEAT_NEUTRAL_DEADBAND_PCT = 1`: raw blend `< 1%` prints on badge text but stays neutral gray on the card.
- No-blend fallback (`Fallback-Tief`): `Vortief-Abstand` on badge + inset edge glow only, never full wash; sorted in the same unified deal tier (`Tier 2`) by badge % (ADR-0007).

## 4. Caching & Scanner Pacing (`src/scanner/cache.js`)

- **Hybrid RAM + IndexedDB (`tp_suite_idb_v1`):** Async startup hydration fills synchronous `memoryCache` in recency order. Defaults: `CACHE_MEMORY_LIMIT = 2000`, `CACHE_DISK_LIMIT = 2000` (configurable `100–5000`), with `localStorage` fallback and `BroadcastChannel` cross-tab sync for history, dealer, shared-deal, and ASIN caches, plus `sightings` ledger (ADR-0008).
- **TTLs:** Valid entries `REAL_DEAL_CACHE_HOURS` (default `48`); negative `{ unavailable: true }` entries `NEGATIVE_CACHE_HOURS` (default `2`).
- **Batch pacing:** `runBatchDealCheck` uses fixed `interruptibleSleep(250)` between targets and `Retry-After`-aware backoff on `429`/`503` (100ms cancellable slices). Spinner (`⏳ Prüfe…`) renders only while that PID is in-flight (`currentlyScanningPid`).

## 5. Rendering & CSS Contracts

### Heatmap (`getInsetHeatStyle` / `getBadgeHeatStyle` in `src/page/cards.js`)

Single-hue amber (`-1%`) → coral/vermilion (`-40%`) → ruby (`-100%`); neutral gray for markups (`+XX%`), `0%` deals, and values inside `±HEAT_NEUTRAL_DEADBAND_PCT` (`±1%`). Card heat and badge color read from the **same** `getHeatInput()` result (blend when qualified, `Vortief-Abstand` for fallback lows, provisional unverified site-% when heatmap mode includes all offers). Badge resyncs on every render. No infinite pulse keyframes, `scale()`, or `brightness()` on hover.

### Grid-Safe Sorting & Card CSS Contract

- `getCardSortableUnit(card)`: `<a>` itself if it carries `col-*`, else nearest wrapper `div.col-*` / `.Plugin_ProductCollItem` (never climb past `.product-grid` / `.row` / `.contentBox` / `#FrameContent`). Sort within `cards[0].parentElement` via CSS flex `order` (`-N..-1`; `.fillUpSeparator` defaults to `0`, trailing anchor includes `.Plugin_ProductOfferSeparator, .Plugin_Offer, .fillUpSeparator`). Record `data-tp-initial-order` for 1:1 restore.
- Filter classes (`.tp-filtered`, `.tp-dimmed`, `.tp-highlighted`) follow ADR-0006: `Filtern` removes (`display:none`), `Ansicht` only paints. Hide card **and** wrapper via `:has(...)`.
- Memoize `card._tpDealerRows / _tpTextLower / _tpPriceInfo` (skip dealer dimming when `dealerRows.length === 0`); scanner shares `applyCardFilters` / `isCardFilteredOut` with real `pageHasOffers`.

```css
.Plugin_Product > .row { flex-wrap: nowrap !important; }          /* image|details never stack */
.Plugin_Product .col-auto, .product-image { flex-shrink: 0 !important; max-width: 75px; }
.Plugin_Product > .row > .col { min-width: 0 !important; flex: 1 1 auto !important; overflow: hidden; }
.Plugin_Product .col > .row { flex-direction: column !important; flex-wrap: nowrap !important; height: 100% !important; }
.product-name { display: -webkit-box; -webkit-line-clamp: 2; padding-right: 52px; overflow-wrap: break-word; }
.Plugin_PriceInformation { margin-top: auto !important; }
.tp-card-historical-price, .tp-card-subline-row { max-width: 100%; overflow: hidden; text-overflow: ellipsis; }
.price-availability a.col { min-width: 0 !important; }            /* subline+sparkline must not burst col */
```

## 6. Integration, Performance & Test Contracts

- **Toolbar anchor:** `#tp-suite-filter-bar` as direct child of `#FrameContent` before `#Page_ListTopPriceReductionProducts` (or `#Page_Browsing` / `.f_browsingListContainer` / `#Plugin_MixedBrowsingList`). Never inside `.f_filter_plugin` / `.filters` / header (AJAX wipes + backdrop traps).
- **Observer:** Watch added/removed `.Plugin_Product`, list containers, alarm modal, and detail headers. Ignore `document.head` and in-card mutations. Guard with `dataset.processed`; debounce ~200ms.
- **Idempotent writes:** `setHtmlIfChanged` / `setTextIfChanged` / `setTitleIfChanged`, `card.dataset.tpAppliedHeat` key, and order-check before DOM moves (prevents observer self-trigger loops).
- **Perf:** `textContent` (never `innerText`), single delegated document click listeners, null-check dual range+number inputs, card buttons call `preventDefault + stopPropagation + stopImmediatePropagation`.
- **Fixtures & drift guard:** `toppreise/tools/update-fixtures.js` (`npm run fixtures:check` / `fixtures:update`) maintains `toppreise/tests/fixtures/live_*.html` verified offline by `test_site_drift.py`. Playwright `file://` route mocks must return `headers={'access-control-allow-origin': '*'}`.

## 7. Category Exclusion & Native Sidebar Tree

- **Pure server-side authority:** Suite client-side category engine (`src/domain/category.js`, deleted 2026-09-30) and taxonomy tools are gone; `Plugin_IgnoredCategories` is authoritative. Stale `EXCLUDED_CATEGORIES` / `FILTER_CAT_ENABLED` keys are ignored on import.
- **Root omission contract:** Toppreise omits excluded `li.category_level_0` nodes from `#Plugin_CategoryMainSelectionLeft` (23 roots total; `.f_showMoreCatDetails` disappears below ~10 items). Excluded categories live only in `#Plugin_IgnoredCategories`. Suite performs **no synthetic root injection** to avoid fighting jQuery animations / AJAX reloads.
- **Symmetric toggle payload:** Both exclude (`✕`) and restore (`+`) send `POST /plugins/filter/IgnoredCategories` with `{ lang, aicat: ident, aicatvc: vcatId, fp_ic_ch: contextHash }` (`X-Requested-With: XMLHttpRequest`). Reset uses dynamic `data-ident` from `.f_IgnoredCategories_ResetConfirm` / `.f_IgnoredCategories_Reset` as `aicatrs` (hardcoded `'all'` fails HMAC). Update `fp_ic_ch` from every HTML response.
- **Deep-leaf token pipeline:** Capture-phase click interception on suite tree/search (`2,593` categories from `c_cm_data_de`, DOM API rendering with strict URL scheme validation). Resolves `aicat` via: live DOM triggers → `localStorage['tp_vcat_ident_v1']` (evicted on failure) → sibling feed pages → catalog PID + `POST aicatpr=<PID>`.
- **Isolation constraint:** Server exclusion is strictly subtractive (no native multi-branch whitelist on `/neue-toppreise`). Use `/neue-toppreise/.../<subcat>-c<id>` for single-branch feeds, or `Mein Feed` (`cpsids=`) for multi-branch whitelists (§9).

## 8. Product-Page Offers Pipeline

- Product pages (`/preisvergleich/<Kat>/<Name>-p<PID>`) contain **zero** `.Plugin_DealerRelProdPriceInfo` rows; sellers live in static `.Plugin_Offer` blocks (`.Plugin_ShopLogo img[alt]`, `.priceContainer.productPrice` / `.shippingPrice .Plugin_Price`, direct shop link `a[href*="ext_de"]`). Parsed by `parseProductOffers` + `pickCheapestOffer` (`src/features/share-discord.js`); JSON-LD `AggregateOffer` is last-resort count fallback.
- Dealer + URL persist in `tp_dealer_v1_<PID>` (separate `p`/`s` basis slots, same TTL as price history).
- `POST /plugins/product/AuctionsOverview` is stateful and returns `410 Gone` on naive replay — intentionally unused since `.Plugin_Offer` + stateless `pricechart` cover everything.

## 9. Server-Side `Preiseinschätzung` & `cpsids` + `sfh` Grammar

- **Endpoint:** `/produktsuche?cpsids=<cats>&sfh=<serialized>`
- **`cpsids=`:** Dot-separated root/subcategory IDs (`c200.c654.c1346`; tested 17+ roots). Inverts `/neue-toppreise` ignored roots server-side.
- **`sfh=` tokens (literal `%2b` delimiter — never double-encode `%252b`):**
  - `pr~1` (*niedrig*), `pr~2` (*sehr niedrig*), `pr~3` (*Tiefstpreis 12 Mt.*), `pr~4` (*bisher tiefster*) — single-select per request.
  - `ip~<rappen>` / `xp~<rappen>` — min/max price in Rappen (`ip~4000` = CHF 40.00).
  - `a~1` (*ab Lager*), `a~3` (≤1 Wo), `a~4` (≤2 Wo), `a~5` (≤4 Wo).
  - `iy~<year>` / `xy~<year>` (`CreationYear`), `d~<dealerId>`.
  - `s~rd` (*Beliebteste*), `s~od` (*Meiste Angebote*), `s~td` (*Neueste*), `s~va` (*Lieferbare zuerst*).
  - `o~<offset>` — pagination offset (`?p=N` is ignored whenever `sfh=` is present).
- **Direct HTTP `q=` caveat (Dec 2026):** Headless `GET /produktsuche?...&q=...` returns a `Kurze Prüfung` challenge page; worker fails loudly without bypassing.
- **Native card badges:** `.priceBadges` contains `.topDealBadge`, `.lowestPriceBadge`, `.hotBadge`.

## 10. EU Amazon Cross-Border Comparison Feasibility (2026-11-30)

- **Decision:** Inline Top-5 EU scraping **not pursued**. Shipped zero-fetch alternative in `src/ui/sparkline.js`: Keepa EU domain chips (`DE/FR/IT/ES/UK` via `graph.keepa.com/pricehistory.png?domain=...`) + `EU-Vergleich (Hagglezon) ↗` ASIN link inside `.tp-keepa-links`.
- **Why aggregators & direct fetches were rejected:**
  - `maxspar.de`: rejects ASINs/Amazon URLs completely (free-text only), truncates `%2F`, `tdm-reservation: 1`, Cloudflare.
  - `hagglezon.com`: valid DE deep-link (`/de/s/{ASIN}`, 8 EU stores), but GraphQL backend is Cloudflare + client-attestation gated.
  - `keepa.com`: PNG chart is free; JSON API (`api.keepa.com`) requires paid key (~€19/mo). `comparezon.eu` 404s; `heidoc.net` returns no structured rows.
  - Direct Amazon EU `/dp/{ASIN}`: 1.5–2.2 MB/store (~10–15 MB total), bot/CAPTCHA gates (`it`/`co.uk` ~2.2 KB), empty gated AOD AJAX, EU VAT vs 8.1% CH export VAT skew, FX conversion, extra `@connect` grants.

### Distilled Live Gotchas

1. Anchor feed cards → `closest('a[href]')`, never descendant-`a` queries.
2. Toolbar at `#FrameContent`, never `.f_filter_plugin`/header (AJAX wipe).
3. Dual-write storage; no per-card I/O — batch via IDB / `flushDynamicMap()`.
4. Observer relevance-gate + idempotent setters, or self-trigger loop.
5. `textContent` not `innerText`; dedupe document listeners.
6. Native `top:0;right:0` corner is reserved — keep badges offset.
7. Pricechart HTML fallback: never `closest('.col-12')` on `.title.col-12`.
8. Feed has no offer counts — pass explicit `pageHasOffers`; `0` weight is valid (`isNaN`, not `||`).
