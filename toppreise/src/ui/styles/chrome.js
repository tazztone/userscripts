/** Chrome part (split from ui/styles.js): bestpreise controls, empty state, detail badge, filter bar. */

export const STYLES_CHROME = `
  .tp-bar-btn.tp-bestpreise-active {
    /* Opak statt transluzent: der Button sitzt in der dunklen Bar. */
    background: linear-gradient(135deg, #6366f1, #4f46e5) !important;
    border-color: #4338ca !important;
    color: #fff !important;
    box-shadow: 0 1px 4px rgba(79, 70, 229, 0.3) !important;
  }
  #tp-bar-bestpreise-count {
    min-width: 18px !important;
    height: 18px !important;
    padding: 0 5px !important;
    border-radius: var(--tp-r-pill) !important;
    font-size: var(--tp-fs-xs) !important;
    font-weight: 700 !important;
    display: inline-flex;
    align-items: center !important;
    justify-content: center !important;
    background: rgba(255, 255, 255, 0.22) !important;
    color: #fff !important;
    font-variant-numeric: tabular-nums !important;
    box-sizing: border-box !important;
  }
  #tp-suite-filter-bar.tp-bestpreise-bar {
    border-color: rgba(99, 102, 241, 0.45) !important;
    box-shadow: 0 3px 10px rgba(0,0,0,0.2), 0 0 0 1px rgba(99, 102, 241, 0.2) !important;
  }
  #tp-bar-horizon-range {
    width: 84px !important;
    accent-color: #6366f1 !important;
    cursor: pointer !important;
    height: 14px !important;
    margin: 0 !important;
    padding: 0 !important;
    vertical-align: middle !important;
    align-self: center !important;
  }
  .tp-threshold-wrapper {
    position: relative !important;
    display: inline-flex !important;
    align-items: center !important;
    justify-content: center !important;
    gap: 6px !important;
    background: var(--tp-bg) !important;
    border: 1px solid var(--tp-ctrl-bdr) !important;
    border-radius: var(--tp-r-md) !important;
    padding: 0 9px !important;
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.04) !important;
    height: 24px !important;
    box-sizing: border-box !important;
    color: var(--tp-txt-dim) !important;
    line-height: 1 !important;
    flex-shrink: 0 !important;
  }
  .tp-weight-label, #tp-bar-horizon-label {
    color: var(--tp-txt-dim) !important;
    font: 600 11px/1 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif !important;
    white-space: nowrap !important;
    cursor: default !important;
    display: inline-flex !important;
    align-items: center !important;
    justify-content: center !important;
    height: 100% !important;
    line-height: 1 !important;
    min-width: 12ch !important;
    text-align: center !important;
    font-variant-numeric: tabular-nums !important;
    vertical-align: middle !important;
  }
  #tp-bar-weight-range {
    width: 56px !important;
    accent-color: #6366f1 !important;
    cursor: pointer !important;
    height: 14px !important;
    margin: 0 !important;
    padding: 0 !important;
    vertical-align: middle !important;
    align-self: center !important;
  }
  .tp-threshold-wrapper .tp-stepper-label {
    font: 600 11px/1 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif !important;
    color: var(--tp-txt-dim) !important;
    display: inline-flex !important;
    align-items: center !important;
    height: 100% !important;
    line-height: 1 !important;
    vertical-align: middle !important;
    margin: 0 !important;
  }
  .tp-threshold-wrapper .tp-mini-switch {
    display: inline-flex !important;
    align-items: center !important;
    min-width: 32px !important;
    min-height: 28px !important;
    padding: 4px 2px !important;
    box-sizing: border-box !important;
    height: 100% !important;
    gap: 4px !important;
    margin: 0 !important;
    vertical-align: middle !important;
  }
  .tp-threshold-wrapper .tp-mini-slider {
    width: 26px !important;
    height: 14px !important;
    display: inline-block !important;
    vertical-align: middle !important;
    align-self: center !important;
    margin: 0 !important;
  }
  .tp-threshold-wrapper .tp-mini-slider:before {
    width: 10px !important;
    height: 10px !important;
    top: 1px !important;
    left: 1px !important;
  }
  .tp-threshold-wrapper .tp-mini-switch input:checked + .tp-mini-slider:before {
    transform: translateX(12px) !important;
  }
  .tp-threshold-wrapper .tp-mini-state {
    font-size: 10px !important;
    font-weight: 700 !important;
    min-width: 34px !important;
    display: inline-flex !important;
    align-items: center !important;
    justify-content: center !important;
    height: 100% !important;
    line-height: 1 !important;
    vertical-align: middle !important;
    margin: 0 0 0 2px !important;
    flex-shrink: 0 !important;
    overflow: visible !important;
    text-align: center !important;
    white-space: nowrap !important;
  }
  #tp-bar-minpoints-range {
    width: 56px !important;
    accent-color: #6366f1 !important;
    cursor: pointer !important;
    height: 14px !important;
    margin: 0 !important;
    padding: 0 !important;
    vertical-align: middle !important;
    align-self: center !important;
  }
  #tp-bar-minpoints-label {
    min-width: 10ch !important;
    text-align: center !important;
    font-variant-numeric: tabular-nums !important;
    white-space: nowrap !important;
    color: var(--tp-txt-dim) !important;
    font: 600 11px/1 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif !important;
    display: inline-flex !important;
    align-items: center !important;
    justify-content: center !important;
    height: 100% !important;
    line-height: 1 !important;
    vertical-align: middle !important;
  }
  .tp-empty-state-notice {
    display: flex !important;
    flex-direction: column !important;
    align-items: center !important;
    justify-content: center !important;
    gap: 12px !important;
    background: var(--tp-glass) !important;
    backdrop-filter: blur(12px) !important;
    border: 1px dashed var(--tp-line-soft) !important;
    border-radius: var(--tp-r-lg) !important;
    padding: 24px 20px !important;
    margin: 16px auto !important;
    width: 100% !important;
    box-sizing: border-box !important;
    color: var(--tp-txt-mid) !important;
    text-align: center !important;
    font: 500 var(--tp-fs-lg) var(--tp-font) !important;
    box-shadow: 0 8px 24px rgba(0,0,0,0.3) !important;
  }
  .tp-empty-state-actions {
    display: flex !important;
    flex-wrap: wrap !important;
    gap: 8px !important;
    justify-content: center !important;
  }
  .tp-empty-state-btn {
    background: var(--tp-bg) !important;
    border: 1px solid var(--tp-line-soft) !important;
    color: var(--tp-txt) !important;
    min-height: 30px !important;
    padding: 6px 12px !important;
    border-radius: var(--tp-r-sm) !important;
    font-size: var(--tp-fs-md) !important;
    font-weight: 600 !important;
    cursor: pointer !important;
    transition: all 0.2s ease !important;
  }
  .tp-empty-state-btn:hover {
    background: #1d4ed8 !important;
    border-color: var(--tp-blue-soft) !important;
    color: #ffffff !important;
  }
  .tp-empty-state-btn:focus-visible {
    outline: 2px solid var(--tp-focus) !important;
    outline-offset: 2px !important;
  }
  #tp-empty-check-deals-btn {
    border-color: var(--tp-blue) !important;
    color: var(--tp-blue-soft) !important;
  }

  #tp-detail-subline,
  .tp-detail-subline {
    margin: 6px auto !important;
    padding: 0 !important;
    font: 600 11px/1.35 var(--tp-font) !important;
    display: flex !important;
    flex-wrap: wrap !important;
    align-items: center !important;
    justify-content: center !important;
    text-align: center !important;
    gap: 6px !important;
    background: transparent !important;
    border: none !important;
    color: var(--tp-txt-mid) !important;
    max-width: 100% !important;
    box-sizing: border-box !important;
  }
  #tp-detail-subline .tp-subline-pill,
  .tp-detail-subline .tp-subline-pill {
    display: inline-flex !important;
    align-items: center !important;
    padding: 3px 8px !important;
    border-radius: var(--tp-r-sm, 6px) !important;
    background: rgba(148, 163, 184, 0.12) !important;
    border: 1px solid rgba(148, 163, 184, 0.25) !important;
    color: inherit !important;
    white-space: nowrap !important;
    box-sizing: border-box !important;
  }
  #tp-detail-subline.tp-is-record-low .tp-subline-pill,
  .tp-detail-subline.tp-is-record-low .tp-subline-pill {
    background: rgba(16, 185, 129, 0.12) !important;
    border-color: rgba(16, 185, 129, 0.35) !important;
    color: var(--tp-acc-txt) !important;
    font-weight: 700 !important;
  }
  #tp-detail-subline.tp-is-markup .tp-subline-pill,
  .tp-detail-subline.tp-is-markup .tp-subline-pill {
    background: rgba(245, 158, 11, 0.12) !important;
    border-color: rgba(245, 158, 11, 0.35) !important;
    color: var(--tp-warn-deep) !important;
  }
  .tp-detail-share-btn {
    position: relative !important;
    display: inline-flex !important;
    align-items: center !important;
    justify-content: center !important;
    width: 28px !important;
    height: 28px !important;
    margin-left: 6px !important;
    font-size: 15px !important;
    line-height: 1 !important;
    background: rgba(88, 101, 242, 0.12) !important;
    border: 1px solid rgba(88, 101, 242, 0.4) !important;
    border-radius: var(--tp-r-sm) !important;
    cursor: pointer !important;
    opacity: 0.85 !important;
    vertical-align: middle !important;
    touch-action: manipulation !important;
    transition: all 0.2s ease !important;
  }
  .tp-detail-share-btn:hover,
  .tp-detail-share-btn:focus-visible {
    opacity: 1 !important;
    background: rgba(88, 101, 242, 0.25) !important;
    border-color: #5865f2 !important;
    transform: scale(1.08) !important;
  }
  .tp-detail-share-btn.tp-share-done {
    opacity: 1 !important;
    border-color: var(--tp-acc-txt) !important;
    background: rgba(16, 185, 129, 0.2) !important;
    box-shadow: 0 0 8px rgba(16, 185, 129, 0.4) !important;
  }
  #tp-detail-sparkline,
  .tp-detail-sparkline {
    position: relative !important;
    display: flex !important;
    align-items: center !important;
    justify-content: center !important;
    margin: 6px auto !important;
    min-height: 30px !important;
    padding: 4px 10px !important;
    width: fit-content !important;
    box-sizing: border-box !important;
    background: rgba(255, 255, 255, 0.05) !important;
    border: 1px solid var(--tp-bdr) !important;
    border-radius: var(--tp-r-sm) !important;
    cursor: pointer !important;
    touch-action: manipulation !important;
    transition: all 0.2s ease !important;
  }
  #tp-detail-sparkline:hover,
  .tp-detail-sparkline:hover {
    border-color: var(--tp-blue-soft) !important;
    background: rgba(59, 130, 246, 0.1) !important;
  }
  #tp-detail-sparkline:focus-visible,
  .tp-detail-sparkline:focus-visible {
    outline: 2px solid var(--tp-focus) !important;
    outline-offset: 2px !important;
  }
  .tp-detail-review-btn,
  h1 .tp-review-search-btn {
    opacity: 0.85 !important;
    pointer-events: auto !important;
    margin-left: 8px !important;
    vertical-align: middle !important;
    display: inline-flex !important;
    align-items: center !important;
    justify-content: center !important;
    min-width: 28px !important;
    min-height: 28px !important;
    font-size: 16px !important;
    border-radius: 6px !important;
    touch-action: manipulation !important;
  }
  .tp-detail-review-btn:focus-visible,
  h1 .tp-review-search-btn:focus-visible {
    opacity: 1 !important;
    outline: 2px solid var(--tp-focus) !important;
    outline-offset: 2px !important;
  }
  .tp-detail-review-btn:hover,
  h1 .tp-review-search-btn:hover {
    opacity: 1 !important;
    transform: scale(1.15) !important;
  }

  #tp-suite-filter-bar {
    margin: 8px auto 12px !important;
    width: 100% !important;
    box-sizing: border-box !important;
    background: var(--tp-glass) !important;
    backdrop-filter: blur(14px) !important;
    -webkit-backdrop-filter: blur(14px) !important;
    border: 1px solid var(--tp-line) !important;
    border-radius: var(--tp-r-lg) !important;
    padding: 6px 8px !important;
    color: var(--tp-txt) !important;
    font-family: var(--tp-font) !important;
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.12) !important;
    display: flex !important;
    flex-direction: row !important;
    align-items: center !important;
    flex-wrap: nowrap !important;
    gap: 6px !important;
    z-index: 30 !important; /* below live header stacking root (z=31, measured 2026-10-13); card chrome ≤5 */
    position: sticky !important;
    top: 8px !important;
  }
  .tp-filter-main-row {
    display: flex !important;
    align-items: center !important;
    gap: 6px !important;
    flex: 1 !important;
    flex-wrap: nowrap !important;
    min-width: 0 !important;
  }
  .tp-group {
    display: inline-flex !important;
    align-items: center !important;
    gap: 6px !important;
    flex-wrap: wrap !important;
    background: transparent !important;
    border: none !important;
    padding: 0 !important;
    min-width: 0 !important;
  }
  .tp-group-filter {
    flex: 1 1 auto !important;
    min-width: 0 !important;
  }
  .tp-group-view, .tp-group-deals {
    flex: 0 1 auto !important;
    max-width: 100% !important;
  }
  .tp-group-deals {
    margin-left: auto !important;
  }
  .tp-divider {
    width: 1px !important;
    height: 20px !important;
    align-self: center !important;
    background: var(--tp-line) !important;
    border-radius: 1px !important;
    flex-shrink: 0 !important;
  }
  .tp-stepper-label {
    font: 600 var(--tp-fs-sm) -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif !important;
    color: var(--tp-mut) !important;
    white-space: nowrap !important;
  }
  .tp-input-wrapper {
    flex: 1 1 200px !important;
    max-width: 340px !important;
    display: flex !important;
    align-items: center !important;
    gap: 6px !important;
    min-width: 0 !important;
  }
  .tp-input-field-box {
    flex: 1 !important;
    min-width: 110px !important;
    position: relative !important;
    display: flex !important;
    align-items: center !important;
  }
  #tp-inline-negative-input {
    width: 100% !important;
    height: 32px !important;
    background: var(--tp-glass) !important;
    border: 1px solid var(--tp-line) !important;
    border-radius: var(--tp-r-md) !important;
    color: var(--tp-txt) !important;
    padding: 6px 30px 6px 10px !important;
    font-size: var(--tp-fs-md) !important;
    outline: none !important;
    box-sizing: border-box !important;
  }
  #tp-inline-negative-input:focus { border-color: var(--tp-acc) !important; }
  #tp-clear-neg-btn {
    position: absolute !important;
    right: 3px !important;
    align-items: center !important;
    justify-content: center !important;
    min-width: 26px !important;
    min-height: 26px !important;
    border-radius: 4px !important;
    background: transparent !important;
    border: none !important;
    color: var(--tp-dim) !important;
    cursor: pointer !important;
    padding: 2px 6px !important;
  }
  #tp-clear-neg-btn:hover { color: var(--tp-rose) !important; }
  #tp-clear-neg-btn:focus-visible { outline: 2px solid var(--tp-focus) !important; outline-offset: 1px !important; }
  .tp-bar-btn {
    background: var(--tp-tint) !important;
    border: 1px solid var(--tp-line) !important;
    color: var(--tp-txt-dim) !important;
    padding: 0 10px !important;
    height: 32px !important;
    border-radius: var(--tp-r-md) !important;
    font-size: var(--tp-fs-sm) !important;
    font-weight: 600 !important;
    cursor: pointer !important;
    display: inline-flex !important;
    align-items: center !important;
    justify-content: center !important;
    line-height: 1 !important;
    gap: 5px !important;
    white-space: nowrap !important;
    flex-shrink: 0 !important;
    transition: all 0.15s ease !important;
    box-sizing: border-box !important;
  }
  .tp-bar-btn:hover { background: var(--tp-tint-hover) !important; color: var(--tp-txt) !important; }
  .tp-bar-btn[aria-expanded="true"] { background: rgba(99,102,241,.12) !important; border-color: rgba(99,102,241,.45) !important; color: var(--tp-indigo-txt) !important; }
  .tp-bar-btn:focus-visible { outline: 2px solid var(--tp-focus) !important; outline-offset: 2px !important; }
  .tp-bar-btn.tp-active {
    background: var(--tp-acc-soft) !important;
    border-color: var(--tp-acc-line) !important;
    color: var(--tp-acc-txt) !important;
    box-shadow: 0 0 10px rgba(16, 185, 129, 0.15) !important;
  }
  .tp-bar-btn.tp-heat-verified {
    border-color: rgba(16, 185, 129, 0.6) !important;
  }
  .tp-mini-switch {
    position: relative !important;
    display: inline-flex !important;
    align-items: center !important;
    min-width: 32px !important;
    min-height: 28px !important;
    padding: 4px 2px !important;
    box-sizing: border-box !important;
    line-height: 1 !important;
    gap: 5px !important;
    cursor: pointer !important;
    flex-shrink: 0 !important;
    user-select: none !important;
  }
  .tp-mini-switch input {
    position: absolute !important;
    opacity: 0 !important;
    width: 0 !important;
    height: 0 !important;
    margin: 0 !important;
  }
  .tp-mini-slider {
    position: relative !important;
    width: 32px !important;
    height: 18px !important;
    border-radius: var(--tp-r-pill) !important;
    background: rgba(100,116,139,0.35) !important;
    border: 1px solid rgba(100,116,139,0.55) !important;
    transition: background 0.2s ease, border-color 0.2s ease !important;
    flex-shrink: 0 !important;
    display: inline-block !important;
    vertical-align: middle !important;
    align-self: center !important;
    margin: 0 !important;
  }
  .tp-mini-slider:before {
    content: "" !important;
    position: absolute !important;
    top: 2px !important;
    left: 2px !important;
    width: 12px !important;
    height: 12px !important;
    border-radius: 50% !important;
    background: var(--tp-mut) !important;
    transition: transform 0.2s ease, background 0.2s ease !important;
  }
  .tp-mini-switch input:checked + .tp-mini-slider {
    background: var(--tp-acc) !important;
    border-color: var(--tp-acc-deep) !important;
  }
  .tp-mini-switch input:checked + .tp-mini-slider:before {
    transform: translateX(14px) !important;
    background: #fff !important;
  }
  .tp-mini-switch input:focus-visible + .tp-mini-slider {
    outline: 2px solid var(--tp-focus) !important;
    outline-offset: 2px !important;
  }
  .tp-count-badge {
    min-width: 18px !important;
    height: 18px !important;
    padding: 0 5px !important;
    border-radius: var(--tp-r-pill) !important;
    font-size: var(--tp-fs-xs) !important;
    font-weight: 700 !important;
    display: inline-flex;
    align-items: center !important;
    justify-content: center !important;
    background: var(--tp-tint-hover) !important;
    color: var(--tp-txt-dim) !important;
    font-variant-numeric: tabular-nums !important;
    box-sizing: border-box !important;
  }
  .tp-bar-btn.tp-active .tp-count-badge {
    background: var(--tp-acc) !important;
    color: #fff !important;
  }
  .tp-count-badge.tp-count-warn {
    background: var(--tp-warn) !important;
    color: #fff !important;
  }
  .tp-pill {
    min-width: 18px !important;
    height: 18px !important;
    padding: 0 5px !important;
    border-radius: var(--tp-r-pill) !important;
    font-size: var(--tp-fs-xs) !important;
    font-weight: 700 !important;
    display: inline-flex;
    align-items: center !important;
    justify-content: center !important;
    font-variant-numeric: tabular-nums !important;
    box-sizing: border-box !important;
    line-height: 1 !important;
    margin: 0 2px !important;
  }
  .tp-bar-btn .tp-pill.tp-pill-hide,
  .tp-pill.tp-pill-hide {
    background: #ea580c !important;
    color: #ffffff !important;
  }
  .tp-bar-btn .tp-pill.tp-pill-dim,
  .tp-pill.tp-pill-dim {
    background: #eab308 !important;
    color: #451a03 !important;
  }
  .tp-bar-btn .tp-pill.tp-pill-hl,
  .tp-pill.tp-pill-hl {
    background: #10b981 !important;
    color: #ffffff !important;
  }
  /* Ad & top empty space suppression */
  html.tp-hide-ads :is(#advertising_mobile, #advertising_leaderboard, #advertising_halfpage, .adsFullsizeContainer, .advertising_leaderboard_container, .adsContainer) {
    display: none !important;
  }
  html.tp-hide-ads body.adsFullsize #tpFrame {
    min-height: 0 !important;
  }

  /* Desktop guard for product detail page layout: prevent right rail wrap and container inflation */
  @media (min-width: 1200px) {
    .Page_Product .f_content > .row,
    .Page_DetailProduct .f_content > .row {
      flex-wrap: nowrap !important;
    }
    .Page_Product .f_content > .row > .col-lg,
    .Page_DetailProduct .f_content > .row > .col-lg {
      min-width: 0 !important;
    }
    .f_productDetailsInfo .f_rightContainer {
      max-width: 280px !important;
      width: 280px !important;
      flex: 0 0 280px !important;
    }
  }
`;
