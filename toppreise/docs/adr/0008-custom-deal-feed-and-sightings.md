# Custom Deal Feed (`/produktsuche#tp-feed`), Sightings & IDB-Backed Cache

## Context

`/neue-toppreise` only exposes recent short-term drops (often vs. UVP) with limited filtering. Toppreise's catalog search backend (`/produktsuche`) now supports server-side `Preiseinschätzung` filtering (`sfh=pr~1..4`) combined with multi-category whitelists (`cpsids=c200.c654...`) and full filters (`ip~`, `xp~`, `a~`, `iy~`, `d~`, `s~` joined by literal `%2b`).

## Decisions

1. **Isolated virtual host on `/produktsuche#tp-feed`:** Hide native `.Plugin_MixedBrowsingList` with `.d-none` (automatically excluded by `getProductCards()`) and mount `#tp-custom-feed-list` beside it. Reuses native `.Plugin_Product` list CSS and 100% of the existing suite pipeline (heatmap, `💎`, sparklines, Keepa, Discord share, AI launcher, price alarm, batch actions) with zero duplicated card rendering.
2. **3rd page profile (`custom-feed`):** Extends `PAGE_PROFILES` (`neue`, `search`, `custom-feed`) so Custom Feed keeps independent filter/sort/heatmap defaults without clobbering normal searches.
3. **Sighting-as-Filtergrund + two-section split (ADR-0006/0007 compliant):**
   - `sightings` tracks `{ firstSeen, lastSeen, firstPrice, lastPrice, minPrice, seenAt, seenPrice, priceBasis, lastDropAt, prevPrice, sources }` per `productId` (persisted via single-transaction `idbPutBatch` and synced cross-tab via `BroadcastChannel`). Price drops only resurface when below `min(seenPrice, minPrice, lastPrice)` on the matching shipping basis.
   - Section 1 (`● Neu` & `📉 Weiter gefallen`) renders above `#tp-custom-feed-seen-sep`; Section 2 (`👁️ Bereits gesehen`) renders below. `💎 Tiefstpreis-Sortierung` ranks best deals inside each section; optional `🕒 Entdeckt` (`SORT_BY_OFFERS = 'discovered-desc'`) sorts purely by discovery/drop time.
   - `Gesehen` is a standard 4-state Filtergrund (`Normal / Dimmen / Verbergen / Hervorheben`). Sighting card badges are scoped to Custom Feed pages.
4. **Hybrid RAM + IndexedDB storage (`tp_suite_idb_v1`):** Async startup hydration populates the existing synchronous `memoryCache` in recency order (defaults `2'000` RAM / `2'000` disk, ceiling `5'000`) while draining superseded `localStorage` keys and preserving 100% synchronous render compatibility.
5. **Category sync default:** Passively snapshots `.Plugin_IgnoredCategories` from `/neue-toppreise` (plus on-demand `↻ Sync`), inverting ignored root categories server-side into `cpsids=` and expanding ignored subcategories into non-ignored sibling IDs (capped at 60 IDs, with client-side `data-link` slug fallback).
6. **Strict Fetch vs. Verify split & visible-only header semantics:** `🔄 Feed laden` in `#tp-custom-feed-header` strictly fetches pages (no auto-verification; `CUSTOM_FEED_AUTO_VERIFY` removed), while the Floating CTA strictly verifies prices (`#tp-floating-refresh-btn` hidden on Custom Feed, empty CTA toasts without fetching). Header counts and `✓ Sichtbare gesehen` operate strictly on currently visible (non-`.tp-filtered`) cards, displaying `(N gefiltert)` when filters hide cards.
