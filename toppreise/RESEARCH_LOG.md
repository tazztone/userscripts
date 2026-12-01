# Toppreise.ch Suite — Research & Selector Reference

> **Status (2026-09-30):** Native `Plugin_IgnoredCategories` is authoritative for
> category exclusion. The suite ships **no** category engine (§6 is a tombstone,
> §23 records the removal). Code is truth for selectors — see
> `src/page/selectors.js`, `src/page/cards.js`, `src/page/sort.js`,
> `mock_toppreise.html`. This log keeps only what code doesn't say: live DOM
> contracts, formulas, and placement/observer rules.
>
> **Update (2026-10-04):** median honesty (true even-n median, `medianFallback`
> + honest horizon labels, raw 2%/5% thresholds), toolbar weight slider
> replaces the preset popover, legacy `FILTER_BESTPREIS_ENABLED` removed.
>
> **Update (2026-10-27):** Verified live category routing & card metadata contracts:
> Toppreise supports hierarchical server-filtered feeds via `/neue-toppreise/<path>-c<id>`
> (1-to-1 parity with catalog hierarchy, 50–300 cards/branch). Card `href` embeds
> immediate subcategory slug `/preisvergleich/<CategorySlug>/<Title>-p<PID>` with
> zero-network overhead. Native category management remains strictly subtractive
> (`Plugin_IgnoredCategories` blacklist) with no native multi-branch whitelist.
>
> **Update (2026-11-07):** Live feed structural partition, automated drift audit, and sidebar contract:
> - Uncategorized feed (`/neue-toppreise`) now renders a two-section layout:
>   `<p class="relevanceHint">` ("Ohne Kategorie zeigen wir nur gefragte Produkte..."),
>   followed by popular/in-demand cards, followed by `<div class="col-12 fillUpSeparator">Weitere Preissenkungen</div>`,
>   and remaining price drops.
> - Feed cards are direct `<a>` elements (`Plugin_Product col-12 ...`) lacking dealer sublines
>   and offer count badges; suite decorates all cards across both sections seamlessly.
> - Automated fixture sync and drift guardrails: `update-fixtures.js` (`npm run fixtures:check` /
>   `fixtures:update`) and `test_site_drift.py` enforce contract integrity against live DOM snapshots.
> - Native sidebar tree contract verified (§26): Toppreise server omits excluded root categories
>   from `#Plugin_CategoryMainSelectionLeft` by design. Suite avoids synthetic root injection to
>   prevent layout desync with native jQuery animations and AJAX filter reloads.
>
> **Update (2026-11-30):** EU Amazon cross-border price comparison evaluated (§27):
> inline scraping **not pursued** (`maxspar.de` rejects ASINs/Amazon URLs + `tdm-reservation: 1`, `hagglezon.com`
> gates GraphQL behind Cloudflare/client attestation, `keepa.com` JSON API is paid, direct Amazon EU `/dp/{ASIN}`
> is ~1.5–2.2 MB/store with bot/CAPTCHA gates and CH VAT/shipping skew). Shipped zero-fetch Keepa EU domain chips
> (`DE/FR/IT/ES/UK`) + `EU-Vergleich (Hagglezon) ↗` ASIN link in `src/ui/sparkline.js`.

## 1. Live DOM reference

### Feed skeleton (`/neue-toppreise`)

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
            <p class="relevanceHint">Ohne Kategorie zeigen wir nur gefragte Produkte. Alle Preissenkungen sehen Sie, wenn Sie eine Kategorie wählen.</p>
            <div class="standardList container"><div class="row">
              <a class="Plugin_Product medium-box col-12 col-sm-6 col-lg-4 col-xxxl-3"
                 data-entity-id="PID" href="/preisvergleich/<CategorySlug>/<Title>-p<PID>">…card…</a>
              … (popular cards) …
              <div class="col-12 fillUpSeparator">Weitere Preissenkungen</div>
              <a class="Plugin_Product medium-box col-12 col-sm-6 col-lg-4 col-xxxl-3"
                 data-entity-id="PID" href="/preisvergleich/<CategorySlug>/<Title>-p<PID>">…card…</a>
              … (remaining cards) …
            </div></div>
```

- `isNeueToppreisePage()` checks `data-current_url` **and** `data-current-url`,
  plus `location.href` (`neue-toppreise|new-best-prices|nouveaux-meilleurs-prix`)
  and `body.Page_ListTopPriceReductionProducts`. Excludes `Page_Browsing` /
  `Page_ProductSearch` and `produktsuche|katalog|search|suche` URLs.
- **Hierarchical subcategory feeds:** Any category path supports the feed route
  `/neue-toppreise/<Category-Path>-c<CatID>` (e.g. `/neue-toppreise/Computer-Zubehoer-c200`,
  `/neue-toppreise/Computer-Zubehoer/PC-Komponenten-c9`,
  `/neue-toppreise/Computer-Zubehoer/Komplettsysteme/Komplettsysteme-c2847`).
  Body class remains `Page_ListTopPriceReductionProducts`, `data-current_url` reflects
  the subcategory path. Server delivers only deals inside that category branch
  (~50–300 cards). Suite bar anchors and executes identically on all levels.
- **Card category slug extraction:** Feed cards lack offer counts or category tags in
  inner text, but every card `href` exposes the immediate subcategory slug:
  `/preisvergleich/<CategorySlug>/<Title>-p<PID>`. Can be read synchronously via
  `card.getAttribute('href')` with zero network overhead for fast client-side filtering.
- **Feed section partition:** On root `/neue-toppreise`, Toppreise splits the feed into
  two sections separated by `.col-12.fillUpSeparator` ("Weitere Preissenkungen"), preceded by
  `<p class="relevanceHint">` ("Ohne Kategorie zeigen wir nur gefragte Produkte..."). The suite's
  card queries match all cards in both sections seamlessly, and DOM sort anchoring accounts for
  `.fillUpSeparator` as a trailing boundary.
- Cards are direct `<a>` anchors with grid classes on the anchor itself; on some
  catalog views the card sits inside a wrapper `div.col-*` instead — see §4
  (`getCardSortableUnit`). `card.closest('a[href]')` + tagName check required;
  `card.querySelectorAll('a')` returns 0 on feed cards.
- Image wrapper is `.product-image` inside `.col-auto` (not only
  `.image_container`): constrain `.product-image img, .image_container img`
  to ≤75px, `object-fit: contain`. Card interior: `.product-name`,
  `.product-rating` (stars), `.product-price` (`.shippingPrice` +
  `.productPrice` → `.Plugin_Price`). Feed cards have **no** offer counts or
  dealer sublines (`extractOfferCount → 0`, `pageHasOffers → false` hides the
  min-offers stepper).
- Discount badge: `.badge.badge-dif(.m_1_25|.m_26_50|.m_51_100)` —
  `m_51_100` is the consolidated ≥51% bracket (replaces `m_51_75`/`m_76_100`).
  Inner: `<div class="text">Differenz</div><p>-XX%</p>`.
- Detail pages: product id from `data-entity-id` or `/-p(\d+)/`; price from
  `.productPrice .Plugin_Price` → fallback `.Plugin_Price` (ordered single
  queries, never one grouped selector).

### Catalog / list differences

- Cards: `.Plugin_Product.mixedBrowsingList, .mixedBrowsingListProduct`;
  dealer rows `.Plugin_DealerRelProdPriceInfo`; offer counts present.
- Variant families group under `.Plugin_ProductCollItem >
  .Plugin_ProductCollectionRelProductsList > .Plugin_Product.f_collection`
  (indivisible sort unit — never split subcards out).
- No native `.badge-dif` → suite injects `.badge.badge-dif.tp-injected-badge`
  (feed: 50px circle) or compact inline `.tp-deal-pill`
  (`flex-direction: row !important`, icon + text on one line; subcards attach
  beside `.bold` variant title). List view needs
  `.mixedBrowsingListProduct { padding-right: 68px }`.

### Native surfaces (coexist, don't collide)

- Chip bar `#Plugin_IgnoredCategories_*` (`data-context-hash`,
  `data-ajax-url="/plugins/filter/IgnoredCategories"`, `data-ignored-count`,
  `data-active`): hint `.ignoreCategoryHint` when empty; chips
  `.ignoredCategory.f_IgnoredCategories_Show[data-vcat-id][data-ident]`,
  overflow `.moreChipsToggle`, reset `.resetAll.f_IgnoredCategories_Reset`
  (+ confirm dialog `.AbstractDialog_IgnoredCategoriesResetDialog`).
  Full-exclusion empty state `.emptyBecauseIgnored`.
- Sidebar `#Plugin_CategoryMainSelectionLeft_*[data-trgt="TopPriceReductionProductListFull"]`:
  `li.category_level_0` + `span.ignoreCategory.f_IgnoredCategories_Hide[data-vcat-id]`
  (excluded → `li.ignoredCategoryEntry`); toggles
  `.f_showMoreCatDetails.showClosedOnly` / `.f_hideMoreCatDetails.showExpandedOnly`.
  Suite injects client-side accordion tree `.tp-cat-sublist` and instant search `.tp-cat-search-box`;
  subcategories and search results sync with `#Plugin_IgnoredCategories` chips to display red strikethrough
  and direct 1-click `✕` exclusion / `+` restore (`f_IgnoredCategories_Show`/`Hide`). Clicks are intercepted
  in capture phase (`{ capture: true }`) to preempt native jQuery bubbling collisions.
  Subcategory exclusion applies an inline pending state (`.tp-cat-loading`) while resolving `aicat` ident tokens
  via multi-tier lookup (cached storage -> in-page card PID -> catalog product PID via `POST aicatpr` supporting JSON/HTML),
  submits server exclusions (`aicat` + `aicatvc` + `fp_ic_ch`), updates `#Plugin_IgnoredCategories` strictly from
  authentic server HTML, collapses excluded branches, hides matching cards, and refreshes the feed with `cache: 'no-cache'`.
  On failure or missing token, the pending state clears and an error toast is surfaced without leaving ghost chips.
  Category search and breadcrumb rendering construct nodes via DOM APIs with strict URL scheme validation (`https?:` / `/`), eliminating DOM XSS.
- Per-card trigger `.hideCategoryTrigger.f_IgnoredCategories_MenuTrigger`
  at `top: 0; right: 0; z-index: 3` (card gets `.hasHideTrigger`); hover loads
  `.IgnoredCategoriesMenu .entry.f_IgnoredCategories_MenuEntry[data-vcat-id]`
  via `POST /plugins/filter/IgnoredCategories`
  (`aicat|aicatvc|aicatpr|aicatrs + fp_ic_ch + lang`, `X-Requested-With`).
- Suite keeps clear: bar at `#FrameContent`, badges at `top: 10px; right: 10px`,
  no quick-block overlap. Native AJAX grid reloads are observed passively —
  just re-run `processListings()`.

### Price alarm selectors

`.Plugin_NewInfoMailForm` in `.AbstractDialog_NewInfoMailFormDialog`:
present price `.shippingPrice .Plugin_Price` → fallback
`.productPrice .Plugin_Price`; target `input#f_NewInfoMailForm_priceFrom |
input[name="im_nimf_pvf"]`; duration hidden `input[name="im_nimf_du"]` +
`li[data-value="730"]`; GDPR `input#im_nimf_prtrm`; submit
`input.f_submitbtn`; close `.AbstractDialog_CloseButton`.
**Lifecycle:** 300ms pre-submit settle + 800ms post-submit grace before close —
closing synchronously aborts the `/plugins/infomails/NewInfoMailForm` POST
("unerwarteter Fehler") and races validator binding.

## 2. Suite architecture

- **Shadow DOM:** `<div id="tp-root">` (open shadow) on body; settings
  `<dialog id="tp-settings-dialog">` via `showModal()` (Top Layer, immune to
  site stacking). Host styles in a host `<style>`; dialog/FAB styles only in
  shadow (`SHADOW_MODAL_STYLES`); toasts in `#tp-toast-container` (shadow).
  Popovers inside an open Top-Layer dialog must mount **inside** the dialog
  (`mountContainer`), not `document.body`, or they land behind the backdrop.
- **Storage (2-layer, reinstall-proof):** `GM_setValue` + domain
  `localStorage['tp_suite_v2_'+key]` mirror; reads prefer GM → backup →
  default; corrupt JSON never throws. Survives script uninstall/reinstall.
- **Config dispatcher:** all mutations via `updateConfig(key, val)` /
  `updateConfigs(entries)` → `syncUiControl` (shadow modal + toolbar) + body
  classes + `processListings()`. Per-filter toggles `FILTER_NEG_ENABLED / FILTER_MIN_ENABLED` (`toolbar.js`;
  legacy `FILTER_BESTPREIS_ENABLED` removed 2026-10-04 — strictness lives in
  `BESTPREISE_MODE_ACTIVE`); `⚡ Filter AN/AUS` bypasses non-destructively (blacklists
  preserved; clearing lives only in drawer *"Alle freigeben"* + 5s Undo toast).
  `👁️ N` is the unified filtered-count preview. Weight `0` is valid —
  use `isNaN(raw) ? 50 : raw`, never `parseInt(…) || 50`.

## 3. Deal engine

### Endpoints (fast route first, fallback second)

1. `POST /plugins/product/pricechart`
   (`application/x-www-form-urlencoded`, `X-Requested-With: XMLHttpRequest`):
   `pcspagdpi={pid}&pcspagdfdt=0000-00-00&pcspagdtd=&p_pc_ch=&lang=de` →
   `[[[ts, price_product]…], [[ts, price_shipping]…]]`. One ~50ms call yields
   series + all aggregates. Live 2026-10-04: bare curl → 403 (bot protection);
   browser UA (`Firefox/132.0`) + `Origin`/`Referer` → 200. Origin fallback required for `file://` tests:
   `location.origin.startsWith('http') ? location.origin : 'https://www.toppreise.ch'`.
2. `GET /plugins/product/pricechart?p_pc_pid={pid}` (same XHR header) →
   pre-rendered dialog HTML; read aggregates after
   `<div class="title">Tiefstpreis|aktueller Toppreis|Höchstpreis</div>` →
   `.Plugin_Price`. Traverse via `nextElementSibling?.querySelector('.Plugin_Price')`
   or `closest('.col-4,.col-md-3,.col-md,[class*="col-"]:not(.title)')` + regex
   fallback — never bare `closest('.col-12')` (matches the title div itself).
   Labels resolved DE/FR/IT/EN.

### Validation formulas (all comparisons in integer cents via `priceToCents`)

- At low: `cents(P_curr) == cents(Tiefstpreis)`. New low:
  `cents(P_curr) < cents(Tiefstpreis)` — or equal cents with the analyzed-series
  `isNewAllTimeLow` flag (series include the current price). Trailing-plateau
  walk is strict-cent too (no tolerance band — a 1% band used to swallow
  sub-1% dips and overstate micro-records). Record breakthrough:
  `D_record = (P_prev_low − P_curr)/P_prev_low × 100` (raw decides the ≥2%
  gate, rounded % displays). Subline always shows `Bisher: CHF XX.XX` when
  known & ≥1¢ below current, combined with the Ø part when available.
  Markup: `(Curr − Tiefst)/Tiefst × 100`.
- Real discount vs high: `(Höchst − Curr)/Höchst × 100`;
  inflation gap vs low: `(Curr − Tiefst)/Tiefst × 100`.
- Feed `-XX%` is only the immediate drop vs previous/baseline — frequently a
  fake deal above the historical low. Trust pricechart only.

### Sanitizing + median horizon (`price.js`)

- `sanitizeTimeSeries`: uses localized rolling medians (default window `±15` points / 31-point span) via `rollingMedians()`; dip candidate `< (1 - OUTLIER_DEVIATION_BAND) * M_local` (default deviation band `0.50`, spike mirrored at `> (1 + OUTLIER_DEVIATION_BAND) * M_local`); glitch if duration `< OUTLIER_MAX_GLITCH_HOURS` (default 48h) with clean baseline recovery. Points are anchored against verified live price (`isLiveAnchored`). Stats derive from clean points only; count exposed as `filteredOutliers` (`ℹ️ N Ausreisser ignoriert`).
- Median horizon `BESTPREISE_MEDIAN_HORIZON_DAYS`: `365` default, freier Bereich `30–730` + `0` = Lifetime (Slider `30–760` Schritt 30, Zahl `0–730` frei; `>730` → Lifetime, Toolbar `760` = Lifetime-Sentinel); fallback to lifetime median if window has <3 points, flagged via `medianFallback`. True median (no upper bias). Labels via `medianHorizonLabel`: window label only when the median really comes from that window, else `Lifetime` (legacy cache without the flag keeps the old label until refresh). Sampling is strictly daily & uniform (live-verified 2026-10-04: 607–3825 pts/product, max gap 1.0d) — equal-weight == time-weighted, no duration weighting. Subline combines: `Bisher: CHF … · Ø-Preis (1J): CHF 460.00` (fallback reads `Lifetime`).

### Gewichtete Differenz (`deal-score.js`, ADR-0005)

```
Blend = isZeroMargin ? 0 : max(1, round((1−W)·D_median + W·D_record))
D_median  = (P_median − P_curr)/P_median × 100      (everyday savings)
D_record  = (P_prev_low − P_curr)/P_prev_low × 100  (0 if matching record)
W         = BESTPREISE_WEIGHT_RECORD (default 0.50; toolbar slider 0–100 step 5
            with rast ticks at the old presets, labels via `weightText` /
            `horizonText`; drag debounced 1000ms, flush + toast on release;
            modal control two-way synced, skipped mid-drag)
```

Gate: at/below low, ≥2% lifetime variance, ≥5 points (`BESTPREISE_MIN_POINTS`), non-negative savings (`isZeroMargin` supported for 0% exact-match deals) — else `null` (hidden via `.tp-bestpreise-hidden`). One metric everywhere: the blend prints on the badge (`⚖️ −X%`), drives card heat via `getHeatInput()` and feed sort ↓. Rek/Ø survive only as a consolidated split in the subline (`📉 CHF curr (−X%) · Ø (1J) CHF med (−Y%)`); the percent-less star fallback and `Rekord`/`Ø-Preis` ribbon kind words are gone.
±1% deadband (`HEAT_NEUTRAL_DEADBAND_PCT = 1`): tiny raw blend (`rawBlend < 1%`) prints on badge text (`-1%`) but stays gray (`value: null`) on the card. No-blend fallback (thin history, no median): `Vortief-Abstand` on the badge + outer edge glow only, never full wash. Toggle `💎 Neue Tiefstpreise` is instant client-side (0 network); `🔍 Tiefstpreise prüfen` / `≥30%` stay active to stream-threshold-scan into it.

### Cache + scanner pacing

- `localStorage tp_hist_v1_{pid}`: valid TTL `REAL_DEAL_CACHE_HOURS` (default
  48; 24/72/7d/14d), negative `{unavailable:true}` TTL `NEGATIVE_CACHE_HOURS`
  (default 2; 1/6/12/24). In-memory LRU 500 (`MAX_MEMORY_CACHE_ITEMS`);
  localStorage trims >300 oldest down to 250 on write, prune+setItem in
  try/catch (no flush-on-quota path). 1-click `🗑️ Cache leeren` in modal.
- Batch `runBatchDealCheck`: fixed `interruptibleSleep(250)` between targets,
  `Retry-After`-aware backoff on 429/503 with live `⏳ Rate-Limit (Pause Ns)…
  ✕` + `interruptibleSleep` (100ms slices, cancellable). No jitter, no
  200/350ms split; `runScan` sorts by discount only when NOT batch
  (`sortByDiscount: !isBatch`). Spinner (`⏳ Prüfe…`) only while that
  pid's fetch is in-flight (`currentlyScanningPid`) — never blanket-hide
  unscanned cards. Sparkline: inline SVG 60×18, single neutral `#3b82f6` —
  no trend coloring by design.

## 4. Rendering rules

### Heatmap (`getInsetHeatStyle` / `getBadgeHeatStyle` in `page/cards.js`)

Single-hue warm amber (`-1%`) → vibrant coral/vermilion (`-40%`) → blazing ruby/red (`-100%`) (no cold side; markups clamp to neutral slate). Card receives `.tp-heat-blend` with glow-only inset box-shadow (`--tp-heat-glow` / `--tp-heat-color`), keeping card interiors transparent while badges mirror the exact border and fill colors. Markups (+XX%) and 0% deals remain clean without heat coloring.

| t / discount | feel | base → accent |
|---|---|---|
| 0.00 / 0% (or any markup) | neutral slate | `[24,32,44]` → `[45,58,76]` |
| 0.50 / −50% | flame orange | `[75,42,12]` → `[215,85,18]` |
| 1.00 / −100% | volcanic ruby | `[98,14,32]` → `[238,25,65]` |

Feed heat comes from `getHeatInput()` = the headlined badge % (`deal-score.js`):
the Rekord headline (−D_record) at ≥50% Rekord weight, the Ø headline
(−D_median) below it or at-low — always the number the ribbon prints
(ADR-0002/ADR-0004). Verified markups, unqualified histories (plain-star
badges) and anything with a raw value inside the ±5% deadband → neutral gray
(the ribbon still prints the rounded %). The badge reuses
the ramp via `getBadgeHeatStyle()` (solid swatch, intensity-scaled like the
card), so badge color always matches card heat; it resyncs on every render,
not only on heat-key change. Unverified site discounts render at 0.55×
intensity so provisional heat reads provisional. Hover: stable shadow only —
no infinite
pulse keyframes, no `scale()`, no `brightness()` (all caused jitter/reflow).

### Badge / subline states

- Unchecked: native `-XX%` + `🔍` loupe, hover-scale only.
- Loading: in-place `⏳` pulse.
- Verified low: badge shows the real event (`Real Deal · Rekord −X%` /
  `Real Deal · Ø-Preis −Y%`, site-% evicted to tooltip) + emerald halo; the
  subline always carries `Bisher: CHF XX.XX` when previousLow is known &
  distinct (record and matched low alike), plus the Ø part when available —
  record line is bold + emerald pill (`tp-is-record-low`), matched-low with
  Bisher adds `tp-with-prev`. Markup cards show `Tiefstpreis: CHF XX.XX`.
- Fake deal: amber gradient `+XX%` + struck `<s>-YY%</s>` +
  `Tiefstpreis: CHF XX.XX` under price.

### Sorting + filtering (grid-safe)

- `getCardSortableUnit(card)`: `<a>` itself if it carries `col-*`, else nearest
  wrapper `div.col-*` / `.Plugin_ProductCollItem` — never climb past
  `.product-grid/.row/.contentBox/#FrameContent`. Sort **within**
  `cards[0].parentElement` (lowest common grid) via `insertBefore` only when
  order actually differs; record `data-tp-initial-order` for 1:1 restore.
  Never query page-level `.row` or `display:none` layout rows (kills sidebar).
- Filter classes `.tp-bestpreise-hidden, .tp-negative-filtered,
  .tp-min-offers-filtered, .tp-non-bestpreis-filtered` hide card **and**
  wrapper via CSS `:has(> .tp-*)`. Count `bestpreiseHidden` only if not already
  neg/category-filtered; empty state exits if `bestpreiseDeals > 0`.
- Store filter: cards cached as `card._tpDealerRows / _tpTextLower / _tpPriceInfo`
  (cleared on recycle); skip dimming when `dealerRows.length === 0` (catalog
  cards omit rows). `applyCardFilters/isCardFilteredOut` live in `page/cards.js`
  shared by UI + scanner (scanner passes real `pageHasOffers` — never assume
  `true`, feed has no counts).

### Card CSS contract (one rule-set, §15/20/21/25 merged)

```css
.Plugin_Product > .row { flex-wrap: nowrap !important; }          /* outer: image|details never stack */
.Plugin_Product .col-auto, .product-image { flex-shrink: 0 !important; max-width: 75px; }
.Plugin_Product > .row > .col { min-width: 0 !important; flex: 1 1 auto !important; overflow: hidden; }
.Plugin_Product .col > .row { flex-direction: column !important; flex-wrap: nowrap !important; height: 100% !important; }
.product-name { display: -webkit-box; -webkit-line-clamp: 2; padding-right: 52px; overflow-wrap: break-word; }
.Plugin_PriceInformation { margin-top: auto !important; }
.tp-card-historical-price, .tp-card-subline-row { max-width: 100%; overflow: hidden; text-overflow: ellipsis; }
.price-availability a.col { min-width: 0 !important; }            /* subline+sparkline must not burst col */
```

Why: `min-width:auto` + long titles/sublines wrapped `.col` under the image,
and `align-items:stretch` then burst the whole row (90px → 300px+ voids).
Inner row must stay `column` or prices clip off-screen via card
`overflow:hidden`.

## 5. Integration contracts

- **Anchor:** `#tp-suite-filter-bar` as direct child of `#FrameContent`
  before `#Page_ListTopPriceReductionProducts` (or `#Page_Browsing` /
  `.f_browsingListContainer` / `#Plugin_MixedBrowsingList`). Never inside
  `.f_filter_plugin/.filters`/header (native `standard.js` AJAX wipes +
  backdrop traps). Immune to TimePeriod AJAX; observer re-processes new cards.
- **Observer:** scope to added/removed `.Plugin_Product`,
  `.Plugin_TopPriceReductionProductListFull/.standardList/.f_browsingListContainer/#product-list`,
  alarm modal, detail headers. Ignore `document.head` (DarkReader/fonts/ads)
  and in-card mutations (lazy images, badges). Guard with id checks /
  `dataset.processed`; debounce ~200ms.
- **Idempotent writes:** `setHtmlIfChanged/setTextIfChanged/setTitleIfChanged`,
  heat-key cache `card.dataset.tpAppliedHeat`, order-check before
  `append/insertBefore` — unconditional re-appends replay transitions, re-decode
  images, and loop the observer (the old ~200ms flicker).
- **Perf:** `textContent`, never `innerText` (forced reflow ×96 cards);
  memoize dealer rows/text/price per card; single `document.click` listener
  (floating CTA's `window._tpFloatingCtaDocBound` — the toolbar popover one
  died with the popover); null-check dual inputs before binding
  (range+number); flexbox inline labels, never absolute emoji icons in inputs;
  fixed overlays get `pointer-events:none` + `auto` only on controls; card
  buttons need `preventDefault+stopPropagation+stopImmediatePropagation`
  (anchors navigate otherwise); threshold counts via `dataset`, not stale
  closures.
- **Tests:** `mock_toppreise.html` mirrors production (2-col layout, tabs,
  TimePeriod radios, nested `.tabContent`, `.product-image`, `m_51_100`,
  both `data-current_url/-url`). Playwright needs
  `headers={'access-control-allow-origin':'*'}` on `file://` mocks;
  `input[type=checkbox]` inside `.tp-slider` asserts via `is_checked()`.

## 6. Native category engine + suite removal

Native exclusion is server-side (3 surfaces in §1, AJAX in §1); suite filtering
was client-side DOM hiding. Native breadcrumb segments each carry their own
`data-vcat-id` (per-level granularity) — the old "suite is more granular"
claim was wrong. No native-chip adapter: `👁️ N` counts suite filters only,
native bar shows its own count.

> **Exclusion vs. Routing Note (2026-10-27):** While native exclusion
> (`Plugin_IgnoredCategories`) operates as a subtractive blacklist (whack-a-mole
> exclusion on `/neue-toppreise`), native Toppreise supports positive category
> routing via dedicated feed URLs (`/neue-toppreise/<path>-c<id>`). Native navigation
> lacks multi-branch whitelisting (combining unrelated categories into one feed).

> **Removal (2026-09-30, kept verbatim):** Deleted the suite's client-side
> category engine (`src/domain/category.js`: `ROOT_SLUG_MAP`, `GROUP_EMOJIS`,
> `BRAND_RULES`, `resolveCategoryGroup`, `isPathExcluded`), the per-card
> quick-block button, the blocked-category chip drawer, and both taxonomy tools
> (`generate_category_map.py` — already dead code, its `CATEGORY_LOOKUP`
> injection target existed nowhere — and `verify_category_map.py`). Server-side
> native exclusion supersedes the client-side duplicate. Deliberately not built:
> no native-chip adapter feeding `👁️ N`. Stale storage `EXCLUDED_CATEGORIES` /
> `FILTER_CAT_ENABLED` lingers inert (JSON import whitelist auto-ignores).
> Follow-up: `applyCardFilters`/`isCardFilteredOut` moved to `src/page/cards.js`
> as shared imports; scanner builds explicit filters with real `pageHasOffers`.

## 7. Live gotchas (distilled)

1. Anchor cards → `closest('a[href]')`, never descendant-`a` queries.
2. Bar at `#FrameContent`, never `.f_filter_plugin`/header (AJAX wipe).
3. Dual-write storage (`GM_*` + `tp_suite_v2_*`); never per-card I/O —
   buffer + `flushDynamicMap()`.
4. Observer relevance-gate + idempotent setters, or self-trigger loop.
5. `textContent` not `innerText`; throttle prune; dedupe doc listeners.
6. Native `top:0;right:0` corner is taken — suite badges/buttons keep clear.
7. Pricechart: `nextElementSibling`/scoped-parent + regex, never
   `closest('.col-12')` on `.title.col-12`.
8. Feed has no offer counts — scanner needs explicit `pageHasOffers`;
   `0` weight is valid (`isNaN`, not `||`).

## 8. Product-page offers pipeline (live-probed 2026-10-08)

Product URL pattern `/preisvergleich/<Kat>/<Name>-p<PID>` (PID = `pcspagdpi`,
e.g. BELKIN SoundForm Mini 2 `p869380`). Static HTML (~294 KB) contains:

- **Zero** `.Plugin_DealerRelProdPriceInfo` rows — the dealer list renders via
  AJAX. The `<noscript>` inside `.Plugin_AuctionsOverview` is a 92-char
  placeholder, no data.
- JSON-LD, exactly 2 blocks: `BreadcrumbList` + `Product` with a single
  `AggregateOffer` (verbatim shape):

```json
{"@context":"https://schema.org","@type":"Product","brand":"Belkin","description":"…","gtin13":"…","image":"…","mpn":"…","name":"…","offers":{"@type":"AggregateOffer","highPrice":"82.00","lowPrice":"16.95","offerCount":6,"priceCurrency":"CHF"}}
```

  Correction 2026-10-09: per-offer sellers ARE in static HTML — the 10-08 probe
  searched catalog markup (`.Plugin_DealerRelProdPriceInfo`) and missed the
  product-page shape: `.Plugin_Offer` blocks (price-ascending, page 1) carrying
  `.Plugin_ShopLogo img[alt]` (= dealer) plus `.priceContainer.productPrice` /
  `.shippingPrice .Plugin_Price` per offer (verified live on 2 products, cheapest
  == JSON-LD `lowPrice`). Parsed by `parseProductOffers` + `pickCheapestOffer`
  (`src/features/share-discord.js`), cheapest on the card's price basis
  (min-selection, order-independent). `parseJsonLdOffer` stays last-resort count.
  Each block also links the shop directly: `a[href*="ext_de"]`
  (`/ext_de?pid=…&did=…&oid=…`, title + buy button; logo links `/shops/…` instead
  — not the offer). The dealer label uses it as its href (new tab, product-page
  fallback). Dealer + URL persist in `localStorage` (`tp_dealer_v1_<PID>`,
  p/s-slots per price basis, same TTL as price history, same janitor), so the
  label survives reloads; "Cache leeren" wipes them too.
- Offers endpoint (page JS, nothing inline): `POST
  /plugins/product/AuctionsOverview`, container `<div
  id="Plugin_AuctionsOverview_<instance>" data-context-hash="<hash>"
  data-ajax-url="/plugins/product/AuctionsOverview">`. Observed body carries
  timestamp-prefixed filter state (`<ts>_fi_opp_opp`, `data-ser-plgn-data` JSON
  in hidden inputs). Naive replay (all hidden inputs + ser-data, no session
  wiring) → `410 Gone`. Related: `POST /plugins/auction/AuctionTotalItems`
  (`…_fi_pidh_pid=<PID>&au_ati_ch=…&lang=de`), `POST
  /plugins/product/pricechart` (`pcspagdpi=<PID>&…&p_pc_ch=…&lang=de` — the
  suite's scanner route).
- Bot protection: default fetch/Chromium UA → `403` error page (~14 KB); real
  Chrome UA (`Chrome/126 …`) → `200`.
- Probes (scratch, not suite): `scratch/discord_live_check.py` +
  `scratch/share_probe.html` (real module import via local http,
  `--disable-web-security`), XHR capture `scratch/offers_xhr_sniff.py`.

Consequence: catalog cards → dealer name from DOM (`extractDealer`); feed
cards → dealer + count from the fetched product page (offer blocks, card price
basis), JSON-LD count only when blocks are absent. Fixture mirror of the live
`AggregateOffer` lives in `tests/mock_toppreise.html` `<head>`.

### Why history replays but offers don't need to

`pricechart` is a stateless data dump: PID (`pcspagdpi`, from the URL) + one
stable token → time series, no sellers by design. The suite's scanner replays
it freely. Sellers ride along in the static product HTML (`.Plugin_Offer`), so
feed shares parse them from the same fetch that already fetched the count —
no `AuctionsOverview` session replay, no standing maintenance item. (`AuctionsOverview`
itself stays a stateful UI plugin: naive replays answer `410 Gone`; still
deliberately not pursued — nothing needs it.)

## 24. Category Exclusion & Subcategory Tree Integration (2026-10-29)

- **Pure Server-Side Authority:**
  - Category exclusion state is strictly authoritative on the server via `POST /plugins/filter/IgnoredCategories`.
  - Legacy client-side persistence (`localStorage['tp_cat_ignored_subcategories']`) has been retired and is purged on load to eliminate state desynchronization against PHP session state.
  - Active exclusion chips are queried directly from `.Plugin_IgnoredCategories .ignoredCategory[data-vcat-id]`.
- **Symmetric Exclusion & Restore Payloads:**
  - Live probe of `standard.js` (`IgnoredCategories_toggle`) confirmed that both category exclusion (`✕`) and category restoration (`+`) send the identical symmetric payload:
    `POST /plugins/filter/IgnoredCategories` with `{ lang, aicat: ident, aicatvc: vcatId, fp_ic_ch: contextHash }`.
  - Request headers for the POST endpoint must include:
    `Content-Type: application/x-www-form-urlencoded; charset=UTF-8` and `X-Requested-With: XMLHttpRequest`.
  - Earlier attempts sending `{ aicatvc, aicatrs: '1' }` without `aicat` failed because the server rejected the unauthenticated restore payload.
- **Dynamic Reset Token:**
  - `IgnoredCategories_resetAll` extracts the dynamic token `data-ident` from `.f_IgnoredCategories_ResetConfirm` or `.f_IgnoredCategories_Reset` and posts `{ aicatrs: token, fp_ic_ch: contextHash, lang }`.
  - Hardcoded strings like `'all'` fail HMAC validation on the backend.
- **Context Hash Lifecycle (`fp_ic_ch`):**
  - The server HTML response contains `data-context-hash="<hash>"`.
  - The userscript updates its in-memory/DOM hash reference on every exclusion, restore, or reset response to keep subsequent requests valid.
- **Deep Leaf Token Resolution & HTTP 403 Avoidance:**
  1. *WAF GET Restriction:* Full page HTML GET requests (`/produktsuche/...` and `/neue-toppreise/...`) return `403 Forbidden` if sent with header `X-Requested-With: XMLHttpRequest`. Stripping that header on GET fetches returns `200 OK`.
  2. *Token Discovery Pipeline:* For deep leaves without listed deals on the current feed (e.g. `Controller-c2278` under `Computer & Zubehör > Server & Workstations > Zubehör...`):
     - Check live native DOM triggers first (`.Plugin_IgnoredCategories .ignoredCategory[data-vcat-id]`, native sidebar `li .ignoreCategory[data-vcat-id]`), then local storage cache (`IDENT_STORAGE_KEY = 'tp_vcat_ident_v1'`). If a cached token fails on the backend, it is evicted immediately and re-discovered.
     - Inspect sibling feed pages (`/neue-toppreise/.../<sibling>-c<id>`), which contain pre-baked tokens for all siblings in the sidebar HTML.
     - Extract a product PID from the catalog page (`.Plugin_Product[data-entity-id]` or `href="*-p<PID>"`).
     - Query `POST /plugins/filter/IgnoredCategories` with body `aicatpr=<PID>`, which triggers server generation and returns authentic `data-ident` tokens for all breadcrumb categories in that product's path.
- **Subcategory Isolation / Solo Constraints:**
  - Toppreise filter architecture is strictly negative/additive (exclude category X). It has no whitelist or "include only" server endpoint.
  - Server-side isolation of a single subcategory under a parent branch requires N individual POST exclusion calls (one per sibling), which risks rate-limiting (HTTP 429) and session thrashing.
  - Native 0-overhead isolation is achieved via direct category navigation (`/neue-toppreise/.../<subcat>-c<id>`).

## 25. Feed Partitioning & Automated Fixture Pipeline (2026-11-07)

- **Two-Section Feed Architecture (`/neue-toppreise`):**
  - Live inspection confirmed that the root uncategorized feed is partitioned into two distinct product groups:
    1. *In-demand / Popular group:* Headed by `<p class="relevanceHint">Ohne Kategorie zeigen wir nur gefragte Produkte. Alle Preissenkungen sehen Sie, wenn Sie eine Kategorie wählen.</p>` before the card container.
    2. *Extended price drops:* Separated by `<div class="col-12 fillUpSeparator">Weitere Preissenkungen</div>` directly within `.standardList.container > .row`.
  - Both sections contain standard `.Plugin_Product` cards. When selecting a specific category (e.g. `/neue-toppreise/...-c<id>`), `.relevanceHint` and `.fillUpSeparator` are absent as all reductions for that category are presented directly.
- **Card DOM Contract:**
  - Cards in both feed sections are direct anchor elements (`<a class="Plugin_Product medium-box col-12 col-sm-6 col-lg-4 col-xxxl-3 ...">`), differing from catalog lists where cards may reside within a wrapper `div.col-*`.
  - Feed cards lack `.Plugin_DealerRelProdPriceInfo` and `.offersCount`. The userscript extracts all cards across both sections without modification to query selectors (`.Plugin_Product`).
- **DOM & Flex Sorting Mechanics:**
  - Sorting reorders cards using negative CSS flex `order` (`order: -N` to `-1`) on `.Plugin_Product`.
  - `.fillUpSeparator` defaults to `order: 0`, causing it to sit naturally below all actively sorted cards during custom sort.
  - In `src/page/sort.js`, `trailingAnchor` resolution includes `.fillUpSeparator` (`primaryRow.querySelector?.('.Plugin_ProductOfferSeparator, .Plugin_Offer, .fillUpSeparator')`), ensuring detached or re-inserted elements anchor before trailing markup.
- **Automated Fixture & Drift Verification:**
  - Tooling script `toppreise/tools/update-fixtures.js` provides headless synchronization and validation of live HTML against required selectors (`TARGETS.neue`, `TARGETS.category`, `TARGETS.detail`).
  - Running `npm run fixtures:check` verifies live site markup against contract rules and warns or errors on breaking selector drift.
  - Offline snapshots in `toppreise/tests/fixtures/live_*.html` enable rapid regression assertions in `toppreise/tests/test_site_drift.py` without hitting live servers in CI.

## 26. Excluded Category Visibility & Native Sidebar Tree Contract (2026-11-07)

- **Server Omission of Excluded Root Categories:**
  - On `/neue-toppreise`, Toppreise server completely omits `li.category_level_0` nodes from `#Plugin_CategoryMainSelectionLeft ul` when a root category (e.g. `c900` Videogames) is excluded by the user.
  - Excluded categories exist exclusively within `#Plugin_IgnoredCategories` (`<span class="ignoredCategory" data-vcat-id="900">`) in the top horizontal bar.
  - When no categories are excluded, all 23 root categories render in the server HTML. When $N$ categories are excluded, the server sends only $23 - N$ root items.
- **Toggle Lifecycle (`f_showMoreCatDetails`):**
  - When the rendered root category count in the server HTML drops below the native threshold (~10 items), Toppreise server omits `.f_showMoreCatDetails` ("mehr anzeigen") completely.
- **Architectural Boundary: Zero Synthetic Root Injection:**
  - Synthetic injection of excluded root `<li>` elements into `#Plugin_CategoryMainSelectionLeft ul` was evaluated and rejected:
    1. *Fragility:* Injected nodes fight native jQuery container height animations, `.opened` toggles, and server AJAX filter re-renders.
    2. *Filter Semantics:* The left sidebar represents the *active feed filter*. Excluded categories produce zero items in the feed.
    3. *Existing Recovery Paths:* Excluded categories remain 1-click restorable via top bar chips (`✕`) and "Alle einblenden". Furthermore, the userscript search bar (`Kategorie suchen...`) searches the full 1,500+ taxonomy (`c_cm_data_de`), surfacing excluded categories with a `+` unhide button.
  - The native sidebar DOM is preserved untouched to maintain zero maintenance overhead and 100% native compatibility.

## 27. EU Amazon Cross-Border Price Comparison Feasibility (2026-11-30)

- **Decision:** Inline Top-5 EU price scraping and `maxspar.de` integration **not pursued**. Shipped zero-fetch alternative in `src/ui/sparkline.js`: Keepa EU domain chips (`DE/FR/IT/ES/UK` via `graph.keepa.com/pricehistory.png?domain=...`) + `EU-Vergleich (Hagglezon) ↗` ASIN link in `.tp-keepa-links`.
- **Third-Party Aggregators Probed (2026-11-30):**
  - **`maxspar.de`:** Direct GET search route `https://www.maxspar.de/s/{query}` exists (confirmed via `opensearch.xml`, JSON-LD `SearchAction`, and `POST /s` → `302 Location: /s/{query}`; results load client-side via `POST /ajax.php` with `action=search`). **Rejects ASINs and Amazon URLs completely** — 5 live ASINs (homepage TopDeals `B0000ACOUK` / `B07KQKT82T`, MaxSpar's own search results `B0G4SHPH5K` / `B0DBLP647C`, plus `B0D1XD1ZV3`) and `https://www.amazon.de/dp/B0G4SHPH5K` all returned `"Leider keine Produkte zu … gefunden!"`. Matches free-text product titles only (truncates `%2F` at `/`, e.g. `16GB/512GB` → `16GB`), covers 5 stores (`DE/FR/IT/ES/UK`; no `NL` on `www.maxspar.de`), carries `<meta name="tdm-reservation" content="1">` and Cloudflare protection.
  - **`hagglezon.com`:** Supports direct ASIN deep-link in German (`https://www.hagglezon.com/de/s/{ASIN}`, Next.js route `/[lang]/s/[query]`, auto-detects `CH`, covers 8 EU stores: `DE/FR/IT/ES/UK/BE/SE/IE`). However, its GraphQL `searchProducts` backend is gated behind Cloudflare + client-side browser attestation (`attested: false`), blocking lightweight inline scraping. *(Revisit note: if a zero-fetch external reference link is ever wanted later, `https://www.hagglezon.com/de/s/${encodeURIComponent(asin)}` drops straight into existing `.tp-keepa-links` in `src/ui/sparkline.js` with 0 new CSS and 0 `@connect` changes.)*
  - **`keepa.com`:** Unauthenticated `graph.keepa.com/pricehistory.png` serves PNG images only; structured JSON (`api.keepa.com`) requires a paid API key (~€19/mo).
  - **`comparezon.eu`:** `/en/s/{ASIN}` returned `404 Not Found`.
  - **`heidoc.net` (`amazon_global_check.php?asin=...`):** Does not return structured DE/FR/IT price rows on plain GET.
- **Direct Amazon EU Storefront Fetch (`GM_xmlhttpRequest`) Probed:**
  - Full product pages (`GET https://www.amazon.{de,fr,it,es,nl,co.uk}/dp/B09XS7JWHH`): `de`/`fr`/`es` returned 1.46–2.19 MB HTML (`de` auto-detected CH IP and rendered CHF `.a-offscreen` prices), `nl` ~299 KB, while `it` (~2.2 KB) and `co.uk` (~2.2 KB) returned bot/cookie gates.
  - Lightweight AOD AJAX endpoint (`/gp/product/ajax/...&experienceId=aodAjaxMain`) returned 0.9–2.3 KB empty/gated responses across all 9 EU domains (`de/fr/it/es/nl/co.uk/pl/se/com.be`).
  - Rejected for inline Top-5 display: ~10–15 MB download per multi-store lookup, CAPTCHA/bot-gate risk against user Amazon sessions, inaccurate CH checkout pricing (unauthenticated requests reflect 19–22% EU VAT vs 8.1% CH export VAT and omit CH shipping eligibility/fees), FX conversion needed for `GBP`/`PLN`/`SEK`, and extra `@connect` grants beyond `src/app.js`'s current `amazon.{de,com,fr,it,co.uk}`.
- **Existing Codebase Contract (unchanged):** ASIN extraction/resolution (`isAllowedAmazonUrl`, `parseAmazonAsin`, `resolveAmazonAsin`, persistent `tp_asin_v1_*` cache) lives in `src/page/product-offers.js`; Keepa modal and `.tp-keepa-links` footer live in `src/ui/sparkline.js` (`openSparklinePopout`), gated on Amazon being cheapest merchant + `CONFIG.KEEPA_CHART_ENABLED !== false`.



---

## 26. Server-Side `Preiseinschätzung` & Multi-Category `cpsids` + `sfh` Grammar (2026-12-01)

- **Endpoint:** `/produktsuche?cpsids=<cats>&p=<page>&sfh=<serialized>`
- **Multi-category whitelist (`cpsids=`):** Accepts arbitrary dot-separated root and subcategory IDs (`c200.c654.c1346`, tested with 17+ root IDs in 1 request). Root exclusions from `/neue-toppreise` (`Plugin_IgnoredCategories`) can be inverted server-side into `cpsids=`.
- **`sfh=` filter tokens (delimiter MUST be literal `%2b`, never double-encoded `%252b`):**
  - `pr~1` (*niedrig*), `pr~2` (*sehr niedrig*), `pr~3` (*Tiefstpreis 12 Mt.*), `pr~4` (*bisher tiefster*) — single-select per request.
  - `ip~<rappen>` / `xp~<rappen>` — min/max price in Rappen (`ip~4000` = CHF 40.00).
  - `a~1` (*ab Lager*), `a~3` (≤1 Wo), `a~4` (≤2 Wo), `a~5` (≤4 Wo).
  - `iy~<year>` / `xy~<year>` — catalog listing year (`CreationYear`).
  - `d~<dealerId>` — dealer filter.
  - `s~rd` (*Beliebteste*), `s~od` (*Meiste Angebote*), `s~td` (*Neueste im Katalog*), `s~va` (*Lieferbare zuerst*).
- **Native card badges:** `.priceBadges` carries `.topDealBadge` (*Top Deal*), `.lowestPriceBadge` (*Tiefstpreis*), `.hotBadge` (*Beliebt*).
