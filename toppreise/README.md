![Toppreise.ch Suite banner](banner.webp)

# Toppreise.ch Suite: Power Filter & Price Alarm Auto-Filler

**English Version** · **[🇩🇪 Deutsche Version](README.de.md)**

An all-in-one userscript suite for **Toppreise.ch** that verifies authentic all-time low prices (*Tiefstpreise*) against complete historical price series, exposes deceptive markups (*Aufschläge*), applies a continuous discount heatmap, provides multi-mode negative/offer/dealer filtering, and automates price alarms and Discord deal sharing. Category blocking is left to Toppreise's native server-side exclusions (`Plugin_IgnoredCategories`: per-card menu, sidebar, top bar), and the UI theme automatically syncs with Toppreise's native `Darstellung` (Light / Auto / Dark) setting.

![Feed Cards Overview: Toolbar Actions, Deal Heatmap, Markup Exposure, Fallback Low, and 1-Click Share](docs/shots/02-feed-cards.webp)

| # | Signal / Feature | Description |
|---|---|---|
| ① | **Heatmap Toggle** | Tri-state toggle in the sticky toolbar: all deals (including fallbacks/unverified), verified deals only (no fallbacks), or disabled. |
| ② | **Best-Price Sorting** | Sorts listings in-place by authentic weighted deal score (`💎 Tiefstpreis-Sortierung`). |
| ③ | **Single-Hue Deal Heatmap** | Proportional color glow (deep ruby for all-time record lows, warm amber for strong discounts). |
| ④ | **Fallback Low (*Fallback-Tief*)** | Verified low with limited data points (< minPoints): displays breakthrough margin vs. previous record low. |
| ⑤ | **Deceptive Markup Exposure** | Unmasks fake discounts: crosses out unverified site discount and displays true markup (+XX%) above historical low. |
| ⑥ | **1-Click Discord Share** | Hover button to post deal details, interactive chart PNG, and merchant offer directly to your Discord webhook. |
| ⑦ | **Transparent Deal Subline** | Displays previous low margin % and 1-year rolling median with margin %. |
| ⑧ | **Cheapest Dealer (`🏬`)** | Direct link to the cheapest merchant offer. |
| ⑨ | **Mini Trend Sparkline** | Compact 30-day price curve; click to expand interactive full-history chart modal. |
| ⑩ | **1-Click Web & AI Launcher (`🌐`)** | Appears on hover next to product title; opens the unified launcher popover for Google Search / Google AI Mode (`&udm=50`), OpenRouter `openrouter:web_search` with per-launch model picker, or legacy Tavily verdict (`{preis}` token for current price). |

> [!NOTE]
> **Deal score formula (Card 1, Callout ③):** −65% = 50/50 blend of −60% (vs. previous low) and −70% (vs. 1-year median).

---

## 🎬 Video Demos & Interactive Showcase

[![Watch Toppreise Suite Video Demos](docs/shots/poster-explainer.webp)](https://tazztone.github.io/userscripts/)

> 🌐 **Interactive Live Player:** Watch the video demos with instant EN/DE language switching, quick demo loops, and feature walkthroughs on our **[Documentation Site](https://tazztone.github.io/userscripts/)**.

### Direct Video Downloads & Mirrors
| Demo Clip | Duration | Format | Language | Direct Link |
|---|---|---|---|---|
| **Quick Demo** | 1 min | 9:16 Vertical MP4 | 🇬🇧 English | [⬇️ Download `short.mp4`](https://github.com/tazztone/userscripts/releases/download/media-v1/short.mp4) |
| **Kurzübersicht** | 1 min | 9:16 Vertical MP4 | 🇩🇪 Deutsch | [⬇️ Download `short_DE.mp4`](https://github.com/tazztone/userscripts/releases/download/media-v1/short_DE.mp4) |
| **Full Walkthrough** | 7 min | 16:9 HD MP4 | 🇬🇧 English | [⬇️ Download `explainer.mp4`](https://github.com/tazztone/userscripts/releases/download/media-v1/explainer.mp4) |
| **Ausführliche Erklärung** | 7 min | 16:9 HD MP4 | 🇩🇪 Deutsch | [⬇️ Download `explainer_DE.mp4`](https://github.com/tazztone/userscripts/releases/download/media-v1/explainer_DE.mp4) |

---

## 🚀 Quick Install

Requires a userscript manager browser extension:
- [Violentmonkey](https://violentmonkey.github.io/) (recommended: [Firefox](https://addons.mozilla.org/en-US/firefox/addon/violentmonkey/) · [Chrome / Brave](https://chromewebstore.google.com/detail/violentmonkey/jinjaccalgkegednnccohejagnlnfdag))
- [Tampermonkey](https://www.tampermonkey.net/)

### 👉 [**CLICK HERE TO INSTALL USERSCRIPT (v2.18.624)**](https://raw.githubusercontent.com/tazztone/userscripts/main/toppreise/toppreise.user.js)

> [!NOTE]
> The userscript includes embedded `@updateURL` and `@downloadURL` metadata headers. Your userscript manager will automatically check GitHub in the background and keep your installation up to date.

---

## ✨ Key Features

### 🔍 Real Deal Verification & Weighted Deal Score (*Gewichtete Differenz*)

![Calculation Parameters & Glitch Rejection Live Preview](docs/shots/01b-calc-popover.webp)

| # | Parameter / Component | Description |
|---|---|---|
| ① | **Deal Weighting Slider** | Balances scoring between breakthrough record margin and rolling median savings. |
| ② | **Average Time Horizon (*Ø-Zeitraum*)** | Configures rolling median window (30 to 730 days or Lifetime) to prevent obsolete launch MSRP bias. |
| ③ | **Minimum Data Points** | Threshold of historical observations required before qualifying for weighted deal scoring. |
| ④ | **Glitch Filter Switch** | Enables automated price-spike rejection using moving median windows. |
| ⑤ | **Glitch Deviation Band** | Configures tolerance threshold (±1%–50%) around the median before a point is treated as an outlier. |
| ⑥ | **Glitch Window Duration** | Sets maximum anomaly duration (24h–168h) for transient indexing glitches. |
| ⑦ | **Live Glitch Preview Chart** | Real-time SVG preview with dynamic X-axis time grid & live cutoff boundary, showing Ø-price, record floor, glitch band, and detected glitches (red ✕ markers). |

* **On-Demand & Batch Verification:** Click any product's Differenz badge (`🔍`) or use the floating **Batch-Check CTA** (bottom-left) to fetch full historical price series for all visible deals meeting your discount threshold (`≥X%`, configurable via direct text input), with a live progress counter and cancel button.
* **Weighted Deal Score (`⚖️`):** Verified all-time lows are scored using a customizable blend between **discount vs. rolling median (`Ø-Preis`)** and **breakthrough margin vs. the previous all-time low (`Rekord`)**. This produces a single metric that drives the badge percentage, card heat color, and feed ranking.
* **Rolling Median Time Horizon (30–730 Days + Lifetime):** Prevents distorted baseline prices on aging tech (e.g. 2-year-old GPUs or TVs with obsolete launch MSRPs). Adjusting the horizon immediately recomputes all cached mediane locally without network requests.
* **Glitch & Outlier Rejection:** Multi-pass filter automatically sanitizes short-lived mislistings (e.g. a CHF 15 smartphone case mistakenly indexed under a CHF 1'200 flagship) using a rolling ±15-point local median window (configurable band `±1%–50%`, max glitch duration `24h–168h`), with an interactive live SVG preview inside the toolbar's `⚖️` popover.
* **Deceptive Discount Detection:** Products priced above their historical low are flagged with an `Aufschlag (+XX%)` badge and a strikethrough of the unverified site discount (`~~-YY%~~`), showing the true historical low below the price.
* **Detailed Deal Subline & Cheapest Dealer (`🏬`):** Cards display the exact price breakdown (`📉 CHF 2'399.00 (-X%) · Ø (1J) CHF 2'450.00 (-Y%)`) along with the cheapest dealer name and direct offer link, with optional background auto-fetching (`max. 3 parallel`).
* **Shipping-Basis Aware (`inkl. Versand`):** Separately caches and evaluates product-only (`_p`) and shipping-inclusive (`_s`) price histories so comparisons never mix price bases.

### 🔥 Visual Signals, Sparklines & Card Enhancements

![Interactive Sparkline & Amazon Keepa Chart Modal](docs/shots/02b-sparkline-modal.webp)

| # | Feature / Element | Description |
|---|---|---|
| ① | **Interactive Price History Chart** | Full-resolution SVG curve with price and date axes, peak/trough benchmarks, and current price highlight. |
| ② | **Copy Chart Image (`📋 Bild kopieren`)** | 1-click export of the Toppreise SVG price chart directly to the system clipboard as PNG. |
| ③ | **Amazon.de Keepa Section** | Automatic dealer recognition and ASIN extraction for products with Amazon merchant offers. |
| ④ | **Keepa EU Store & Time Range Toggles** | Interactive EU Amazon domain switcher (`DE`, `FR`, `IT`, `ES`, `UK`) and historical range filters (`90T`, `180T`, `365T`, `Alle`). |
| ⑤ | **Copy Keepa Chart (`📋 Bild kopieren`)** | 1-click export of the active Amazon Keepa graph to the clipboard. |
| ⑥ | **Amazon Keepa Price History** | Comprehensive multi-tier price history (Buy Box, Amazon, and New offers). |
| ⑦ | **Direct Keepa & EU Comparison Links** | One-click shortcuts to the active Keepa product page and `EU-Vergleich (Hagglezon) ↗` (8 EU Amazon stores by ASIN). |
| ⑧ | **Direct Amazon Store Link** | One-click shortcut to the active Amazon storefront offer (`Amazon.de`, `.fr`, `.it`, `.es`, `.co.uk`). |

* **Single-Hue Deal Heatmap (Grau→Rot):** Proportional inset color ramp following deal depth (neutral gray for small or zero discounts → warm amber → deep ruby for major discounts). The toolbar toggle supports 3 states: all deals (including fallbacks and unverified cards), verified deals only (qualified Gewichtete Differenz without fallbacks), or off. Unverified cards show a striped-gray badge with provisional card warmth when all deals heat.
* **Fallback Lows (*Fallback-Tiefs*):** Verified lows lacking a qualified median (insufficient data points `< minPoints`, HTML scrape without time series, or flat history `< 2%`). Display the Vortief-Abstand instead of a blend (no `⚖️`) and can be filtered independently (Normal/Dim/Hide). Qualified deals with 0% savings display a neutral-gray 0% badge.
* **Newly Verified Glow (*Neu*-Puls):** Freshly verified deals pulse three times with an emerald outline and `Neu` indicator, then keep the outline until the page is reloaded.
* **Interactive SVG Sparklines:** Renders a compact mini price-trend chart on verified product cards. Clicking the sparkline opens a full-resolution modal chart with price and date axes.
* **1-Click Web & AI Launcher (`🌐`):** Appends a quick-search icon on hover to product titles that opens the unified launcher popover for **Google Search** / **Google AI Mode (`&udm=50`)**, **OpenRouter** (`openrouter:web_search` with per-launch model selection), or legacy **Tavily** direct verdicts. Search prompt is configurable (e.g. `Testbericht`, `Erfahrungen`) and supports the `{preis}` token (current card price, CHF, verified history only).

### 🧹 Sticky Filter Bar

![Sticky Filter Bar](docs/shots/01a-toolbar.webp)

| # | Control | Description |
|---|---|---|
| ① | **Filter Button & Global Toggle** | Opens multi-mode filter controls; button displays color-coded state pills (amber for hidden, yellow for dimmed, green for highlighted). Directly beside it, a compact mini-switch temporarily bypasses all active card filters without clearing configured thresholds. |
| ② | **Negative Keywords (*Begriffe*)** | Instant exclusion by keywords with live word-boundary matching. |
| ③ | **Minimum Offers** | Filters out marketplace offers with fewer than **N** merchants (active only on pages with dealer rows). |
| ④ | **Unverified Offers (*Ungeprüfte*)** | Dim or hide deals lacking verified historical price series. |
| ⑤ | **Fallback Lows Toggle** | Filter or dim verified offers with sparse history. |
| ⑥ | **Minimum Discount (*Min-Rabatt*)** | Filter out verified deals with less than **X%** discount (unverified deals remain visible). |
| ⑦ | **Batch Verification CTA** | One-click batch scanner (`💰 N verifizieren`) to verify all visible offers meeting discount criteria. |

* **Context-Aware Toolbar:** Automatically adapts to deal feeds (`/neue-toppreise`), search listings (`/produktsuche/...`), and detail pages without UI clutter.
* **Per-Page-Type Settings Memory:** Filters, heatmap, and deal sorting are remembered independently for **Neue Toppreise** (`/neue-toppreise`), **Mein Feed** (`/produktsuche#tp-feed`), and **Search & Catalog** (`/produktsuche` / `/katalog`), configurable via modal setting (*Einstellungen pro Seitentyp merken*) with an active context indicator badge.
* **4-State Per-Cause Filtering:** Every filter rule can be independently cycled between **Normal**, **Dimmen** (adjustable opacity), **Verbergen** (hide), and **Hervorheben** (highlight outline):
  * **Negative Keywords:** Exclude unwanted terms (comma/semicolon/newline lists; long terms `>3` chars match as substrings, short terms `≤3` chars enforce word boundaries).
  * **Minimum Offer Count:** Filter out marketplace listings with fewer than **N** merchants (shows inactive notice on pages without offer counts).
  * **Price Range (*Preis CHF*):** Filter out listings outside your budget using Min and Max price bounds (applies universally to all offers).
  * **Minimum Discount (*Min-Rabatt*):** Filter out verified offers below a minimum deal discount percentage (stepped 0%–50% in 5% increments; unverified offers remain visible).
  * **Minimum Savings (*Min-Ersparnis*):** Filter out verified offers saving less than Min CHF (unverified offers remain visible).
  * **Unverified (*Ungeprüfte*):** Dim or hide unverified offers across all pages.
  * **Fallback Lows (*Fallback-Tiefs*):** Control visibility of low-history verified offers across all pages.
  * **Seen (*Gesehen*):** Dim, hide, or highlight already-seen deals in `Mein Feed`.
  * **Selected Dealer Best-Price Check:** Highlights cards with an emerald border and glow when your active dealer filter holds the cheapest offer (within a configurable `0%–50%` price tolerance margin).
* **Live Grid Sorting:** Sort listings in-place by **Weighted Deal Score (`Tiefstpreis-Sortierung`)** (verified deals and fallback lows by badge % > unverified/unavailable > markups), **Chronological Discovery (`🕒 Entdeckt`)** on `Mein Feed`, **% Discount (`% Rabatt ⬇`)**, or **Offer Count (`Meiste ⬇` / `Wenigste ⬆`)**, with clean restoration to natural DOM order when disabled.
* **Empty State Recovery:** If all products are hidden by active filters, an interactive prompt provides instant one-click recovery buttons (`[ ⚡ Filter ausschalten ]`, `[ 💰 Tiefstpreise verifizieren ]`, or `[ Ungeprüfte einblenden ]`).

### 🌳 Expandable Category Sidebar & Instant Search

* **In-Sidebar Navigation:** Expands the native left deal sidebar with accordion toggles (`▸` / `▾`) across all 4 category levels using Toppreise's native category cache (`c_cm_data_de`).
* **Direct Feed Links:** Clicking any subcategory navigates to its dedicated deal feed URL (`/neue-toppreise/...`).
* **Instant Category Search:** Real-time search box above the sidebar filters across all 2,500+ categories with parent path breadcrumbs, direct feed links, and 1-click `✕` exclusion / `+` restore buttons.
* **Native Category Blacklisting (`✕` / `+`):** Preserves and hydrates Toppreise's native server-side category exclusion icons on hover/render across both sidebar branches and search dropdown results.
* **Persistent State:** Expanded sidebar branches are saved in `localStorage` across page reloads.

### 🔔 Price Alarm Auto-Filler

* **Instant Prefill:** Clicking Toppreise's price alarm bell or the card-level `🔔` button on feed listings automatically populates target price (`5%–99%`, default `60%`) and duration (`3`, `6`, `12`, or `24` months), with full support for Swiss currency formats (`CHF 1'299.–`).
* **Feed Cards Bell:** Every product card on `/neue-toppreise` and listing views reveals a `🔔` button on hover/focus to the right of the price, opening the alarm modal directly from the feed without overlapping product titles or websearch icons.
* **Modes:** Supports **Fill-only** (default: inspect and submit manually) and **Auto-Submit** (ticks terms and submits on click, closing the dialog only after server confirmation).

### 💬 1-Click Discord Deal Sharing (`📤`)

* **Interactive Preview, Custom Comment & Multi-Channel Support:** Verified all-time low cards display a `📤` button on hover. Clicking opens a real-time preview modal with rendered Markdown and chart/product images, an optional comment field (for voucher codes, remarks, or AI summaries with live Markdown update, automatic link masking, tracking-param stripping, and `Ctrl+Enter` quick dispatch — if the comment pushes the deal past Discord's 2000-char limit, it is previewed separately and posted as sequential follow-up replies without splitting links), and individual action buttons for each configured channel (e.g., `#deals`, `#gaming`).
* **Multiple Webhook Channels:** Configure and name multiple Discord webhooks in settings (confidential, stored locally in `GM_setValue`, never committed or exported).
* **High-DPI Chart & Product Image Upload:** Rasterizes the price history chart to PNG and attaches it alongside the product image (used as thread preview in Discord forum channels), automatically appending the Amazon Keepa history chart for Amazon deals.
* **Customizable Template Engine (*Baukasten*):** Tailor your Discord message layout with tokens (`{title}`, `{price}`, `{dealer}`, `{offers}`, `{prevlow}`, `{median}`, `{ai}`, `{rating}`, `{comment}`, `{link}`), layout presets (*Kompakt*, *Ausführlich*, *Minimal*), live Markdown preview, and independent link embed suppression toggles.

---

## 🧭 Quick-Reference Usage Guide

| Control / Icon | Location | Action |
| --- | --- | --- |
| **Sticky Filter Bar** | Top of product listings | Filter by negative keywords, minimum offers, and per-cause modes; toggle Heatmap and Tiefstpreis-Sortierung; open the `⚖️` calculation popover. |
| **Category Sidebar (`▸`/`▾`)** | Left sidebar on deal feeds | Expand/collapse subcategories, search across 2,500+ categories, or navigate to sub-feeds. |
| **Custom Deal Feed (`Mein Feed`)** | Top navbar button | Opens/exits the `/produktsuche#tp-feed` custom deal feed workspace (highlighted active state while mounted). |
| **Floating Verify CTA (`💰 N verifizieren`)** | Bottom-left floating pill | One-click batch verification (with `≥X%` threshold & `🔄` in-place refresh on `/neue-toppreise`; `Mein Feed` uses `Feed laden` in its header) + `⚡ N ▴` **Batch Actions** popover (Markdown/TSV/CSV export, AI comparison & search, sequential price alarms, dealer fetch + `Auto` toggle, tabs, Discord batch share, native compare). |
| **Differenz Badge (`🔍` / `⚖️`)** | Top-right of product card | Click to verify or refresh a single product's price history and all-time low status. |
| **Cheapest Dealer (`🏬`)** | Next to price on verified card | Click to jump directly to the merchant offer in a new tab; hover to load dealer on feed cards. |
| **Mini Sparkline** | Bottom of verified card | Click to open the large interactive price history chart modal. |
| **Share Button (`📤`)** | Bottom-left of verified card | Opens preview modal with message and chart PNG, posting to your chosen Discord channel webhook. |
| **Web Search & AI Launcher (`🌐`)** | Next to product title | Opens the unified launcher popover for Google / Google AI Mode (`&udm=50`), OpenRouter `openrouter:web_search` (with per-launch model picker), or legacy Tavily verdict. |
| **Settings FAB (`⚙️`)** | Bottom-right floating button | Opens the encapsulated Shadow DOM settings modal. |

### ⌨️ Keyboard Shortcuts

| Shortcut | Context | Action |
| --- | --- | --- |
| `/` | Anywhere on listing page | Instantly focuses and selects text in the Negative Keyword filter input (ignored during active text input). |
| `Escape` | Modal or active filter | Closes the Settings modal or removes focus from the filter input. |

---

## 📑 Page Contexts & Variant Protection

The userscript dynamically tailors its UI to the current page type:

![Variant Grouping & Inline Deal Pills in Product Search](docs/shots/03-search-cards.webp)

| # | Feature | Description |
|---|---|---|
| ① | **Verified Deal Pill** | Compact inline pill next to product title showing true weighted discount. |
| ② | **Unverified Scan Pill** | Striped-gray badge indicating unverified catalog item; click to fetch price history. |

* **Deal Feeds (`/neue-toppreise`):** Displays the full suite: consolidated filter button (`🧹 Filter (N)`), continuous heatmap toggle, `💎 Tiefstpreis-Sortierung`, floating batch scanner, and calculation popover (`⚖️`).
* **Custom Deal Feed (`Mein Feed` at `/produktsuche#tp-feed`):** Dedicated personal chronological deal feed powered by Toppreise's server-side `Preiseinschätzung` (`sehr niedrig` + `bisher tiefster` + `Tiefstpreis 12 Mt.`) and multi-category `cpsids=` filtering (defaults to syncing ignored categories from `/neue-toppreise`, with custom whitelist + subcategory quick-search and optional dealer-ID `d~` filter). Strictly separates fetching (`Feed laden` in the workspace header) from price verification (Floating CTA), consolidates the active profile label into the config trigger, isolates card price-alarm dialogs cleanly without leaving `#tp-feed`, and supports expanded category group footers (`Weitere Deals in „…“ laden`) with contextual `Rückgängig` and interactive undo toasts. For large feeds (>60 deals), evaluates, filters, sorts, and verifies the full pool in memory while mounting only the top 60 DOM cards (auto-revealed on scroll with inline `+N einblenden` / `Alle` fallback links), promoting newly verified top deals automatically. Tracks sightings (`● Neu`, `📉 Weiter gefallen`, `✓ Geprüft vor X`) with visible-only header counts + `(N gefiltert)`, `🕒 Entdeckt` chronological sort in the filter bar (mutually exclusive with `💎 Tiefstpreis-Sortierung`), unverified double-hit tagging (`💎 Top-Treffer`), and an active navbar exit state (`Mein Feed`).
* **Catalog & Search Listings (`/produktsuche/...`):** Streamlined toolbar with complete protection for grouped product families (`.Plugin_ProductCollItem`). Grouped variants (such as AirPods with or without wireless charging case) remain locked in their native collection containers, preserving Bootstrap grid integrity without splitting cards. Inline deal pills (`.tp-deal-pill`) sit neatly next to product titles. Full support for all catalog view layouts:
  * **Expert view:** Price alarm bell placed inline before the deal pill within card bounds.
  * **List view:** Shipping text wraps cleanly within card horizontal bounds; dealer check shortcut (`🏬`) is placed both at the price container and inside the action row next to the alarm bell.
* **Product Detail Pages (`/preisvergleich/...-p...`):** Hides the top filter bar and embeds full feature parity: transparent Deal Subline (`📉 Vor-Tief` & `Ø Rolling Median` savings) below shipping text, inline 1-click Web Search & AI Review Verdict (`🌐`) next to the H1 title, 1-click Discord Share (`📤`) next to the price alarm bell, and mini Sparkline below the native chart (clicking opens the interactive SVG history modal with Keepa Amazon chart and clipboard export). Coexists seamlessly alongside Toppreise's native 5-tier Price Rating widget (`Plugin_PriceRating`, 3M/12M trimmed baseline), extracting and exposing its level, reference price, and highlights via telemetry and share payloads.

---

## ⚙️ Configuration & Modal Settings

Click the floating **gear icon (`⚙️`)** in the bottom-right corner to open the Shadow DOM settings dialog (`#tp-root`). Elevated via native HTML5 `<dialog>` (`showModal()`) to the browser Top Layer, it avoids z-index collisions with host site elements. Hold `⚙️` (600ms) or `Shift+Click` to open the **Dev-Diagnose-Log** (`#tp-diag-dialog`) with live state, redacted session logs (`Sitzung`), and persistent cross-session warning/error history (`Langzeit (N)`, max 300 coalesced entries). Split into Core and Advanced views for legibility:

### Core Settings (Sections 1–5: Display, Deals & Sorting, Filtering, Web Search, Price Alarm)

![Shadow DOM Settings Dialog: Core Controls](docs/shots/04a-settings-core.webp)

| # | Setting / Action | Description |
|---|---|---|
| ① | **🖥️ Ansicht (*Display*)** | Adjusts filtered card opacity, deal intensity, ad hiding, mini sparklines & Keepa chart toggle. |
| ② | **💎 Deals & Sortieren** | Authentic deal ranking (`💎 Tiefstpreis-Sortierung`), offer/discount sorting & collapsible calculation/verification parameters. |
| ③ | **🧹 Filtern (*Filtering*)** | Per-page-type profile memory (`Neue Toppreise`, `Mein Feed`, Search/Catalog) and preferred merchant price tolerance margin (%). |
| ④ | **🌐 Web-Suche (*Web Search*)** | 1-click Google search (`{preis}` token) plus collapsible Google AI, OpenRouter, Tavily & Batch sub-cards. |
| ⑤ | **🔔 Preisalarm (*Price Alarm*)** | Auto-fills target price percentage (5%–99%), duration (3–24 months) and auto-submit. |

### Advanced Settings (Sections 6–8: Discord Share, Data & Cache, About & Help)

![Shadow DOM Settings Dialog: Advanced Controls](docs/shots/04b-settings-advanced.webp)

| # | Setting / Action | Description |
|---|---|---|
| ① | **💬 Discord Share** | Confidential multi-channel webhooks plus collapsible embed options and tokenized layout builder. |
| ② | **💾 Daten & Cache (*Data & Cache*)** | Collapsible cache/autofetch/TTL limits, JSON backup export/import, and bottom danger-zone reset (`🧨`). |
| ③ | **ℹ️ Über & Hilfe (*About & Help*)** | Live script version & handler, links to repository/docs/issues/script update, and diagnostic log button. |

1. **🖥️ Display (*Ansicht*):** Dimmer opacity for filtered cards, deal intensity / heatmap strength (20%–100%), hide ad placeholders/banners, mini trend sparklines, and Amazon Keepa chart display.
2. **💎 Deals & Sorting (*Deals & Sortieren*):** Authentic deal scoring sort (`💎 Tiefstpreis-Sortierung`), offer/discount sorting (`Standard`, `Meiste ⬇`, `Wenigste ⬆`, `% Rabatt ⬇`), and collapsible **Berechnungsparameter & Prüfung** (weighted deal blend slider, minimum history data points, rolling median horizon, batch check discount threshold, shipping basis `inkl. Versand`).
3. **🧹 Filtering (*Filtern*):** Per-page-type profile memory (`Neue Toppreise`, `Mein Feed`, `Search & Catalog`), active profile indicator, and preferred dealer price tolerance margin (%).
4. **🌐 Web Search & AI Verdict (*Web-Suche*):** Search toggle (`🌐`) on cards and product detail pages opening the **universal AI Launcher Popover** (choose between fast **Google Search** / **Google AI** or detailed **OpenRouter `openrouter:web_search`** with one-time model picker, defaulting to `openrouter/free` plus optional paid model in Settings), customizable single-search prompt (`[Produkt]`, `{preis}`), **KI-Vergleich prompt & per-product payload template** with live preview, and collapsible sub-cards for **Google-Suche**, **OpenRouter**, **Tavily AI**, and **Batch-Aktionen** (`1–100`).
5. **🔔 Price Alarm (*Preisalarm*):** Target price percentage (5%–99%, default 60%), alarm duration (3, 6, 12, 24 months), and Auto-Submit toggle.
6. **💬 Discord Share:** Confidential webhook channels (`GM_setValue` only) plus collapsible **Embed- & Foren-Optionen** and **Nachrichten-Layout (Baukasten)** (`{title}`, `{price}`, `{ai}`, `{comment}`, etc.).
7. **💾 Data & Cache (*Daten & Cache*):** Collapsible **Cache, Abruf & Limits** (IndexedDB cache stats/purge `🗑️`, deal sightings counter/purge `👁️ Sichtungen leeren`, dealer background autoload, TTLs, RAM & disk limits), **Sicherung** (JSON export/import), and **Gefahrenzone** (full reset `🧨`) at the bottom.
8. **ℹ️ About & Help (*Über & Hilfe*):** Live version & userscript handler, author/MIT license, links to GitHub repository, documentation/demos, issue tracker, and userscript update URL, plus `🛠️ Dev-Diagnose-Log öffnen`.

---

## 🔒 Privacy, Storage & Permissions

* **Local-First Caching:** Price series (`tp_hist_v1_*`), chronological deal sightings, and multi-page custom-feed snapshots are backed by **IndexedDB (`tp_suite_idb_v1`)** with synchronous in-memory LRU hydration (read-through for RAM-evicted keys, `BroadcastChannel` cross-tab sync for price history, dealer, shared-deal, and ASIN caches; default: 2'000 RAM / 2'000 disk items, up to 5'000) and `localStorage` fallback, automatically pruned by TTL (48h for valid data, 2h for unavailable charts).
* **Two-Layer Persistence:** Preferences and negative filters use a resilient 2-layer storage architecture (`GM_setValue` / `GM_getValue` with domain `localStorage` auto-healing backup) that survives userscript reinstalls.
* **Secrets Confidentiality:** Your `DISCORD_WEBHOOK_URL`, `TAVILY_API_KEY`, and `OPENROUTER_API_KEY` are saved exclusively in private userscript manager storage (`GM_setValue`). They are **never** mirrored to page-accessible `localStorage` and are automatically stripped from JSON configuration exports.
* **Granted Permissions:**
  * `GM_getValue` / `GM_setValue` / `GM_deleteValue`: Isolated persistent configuration storage and long-term warning/error log (`DIAG_PERSISTENT_LOG`).
  * `GM_xmlhttpRequest` (`@connect toppreise.ch`, `@connect discord.com`, `@connect api.tavily.com`, `@connect openrouter.ai`, `@connect graph.keepa.com`, `@connect keepa.com`): Used to fetch product images for Discord attachments, dispatch deal payloads to Discord webhooks, retrieve Amazon Keepa price history charts, and request OpenRouter/Tavily search summaries.
  * `GM_openInTab`: Opens batch product/dealer/Google-AI tabs in the background without popup-blocker interference.

---

## 🛠️ Architecture & Development

The source code is modularized into 85 ESM modules under `src/`, bundled in strict load-bearing order by `tools/build.js`:

```text
src/
├── domain/       # Pure price parsing, outlier sanitization, deal scoring & custom-feed query engine
├── scanner/      # Bounded LRU/IndexedDB cache & rate-limit-aware batch scanner
├── page/         # DOM selectors, page adapter, card/offer extraction & flex grid sorting
├── state/        # Config schema, migrations, GM/localStorage sync, IndexedDB & sightings ledger
├── ui/           # Styles, Shadow DOM shell, settings modal, toolbar, custom-feed UI, badges & sparklines
├── features/     # Custom-feed fetcher, Discord webhook/recipe engine, price alarm & detail page logic
└── app.js        # Pipeline entry point, mutation observers, lifecycle orchestration
```

### Build Pipeline & Quality Gates

```bash
# Compile modular sources from src/ into toppreise.user.js
node toppreise/tools/build.js

# Verify bundle integrity and detect drift (CI gate)
node toppreise/tools/build.js --check

# Build side-by-side beta userscript (toppreise/toppreise.beta.user.js)
npm run build:beta

# Check module boundaries (size warning only, non-blocking; override via --warn-kb=<KB> or TP_MODULE_WARN_KB)
node toppreise/tools/check-modules.js

# Verify JavaScript syntax of the generated bundle
node --check toppreise/toppreise.user.js
```

### 🧪 Test Execution

```bash
# Fast unit tests (~40ms, zero-browser overhead)
node --test toppreise/tests/unit/*.test.js

# Targeted domain logic tests via pytest
venv/bin/pytest toppreise/tests/test_price_logic.py

# Offline live site contract & selector drift tests
venv/bin/pytest toppreise/tests/test_site_drift.py

# Audit live site selectors for DOM drift (dry run)
npm run fixtures:check

# Refresh live snapshots and rebuild mock_toppreise.html
npm run fixtures:update

# Playwright browser regression test suite (~40s)
venv/bin/pytest toppreise/tests/test_catalog_layout.py
```
