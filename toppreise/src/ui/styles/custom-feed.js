/** Custom Deal Feed styles (navbar link, workspace header, configurator dialog, sighting badges, section separator). */

export const STYLES_CUSTOM_FEED = `
  /* ─── CUSTOM FEED MODE: HIDE NATIVE SEARCH CHROME & EXPAND LIST ─── */
  html.tp-custom-feed-active .Plugin_MixedBrowsingList,
  html.tp-custom-feed-active .f_browsingFilter,
  html.tp-custom-feed-active .filterBoxContainer,
  html.tp-custom-feed-active .Plugin_Pagination,
  html.tp-custom-feed-active .Plugin_PaginationItemsPerPage,
  html.tp-custom-feed-active .Plugin_SortSelection,
  html.tp-custom-feed-active .Plugin_ActiveFilterContainer,
  html.tp-custom-feed-active .Plugin_ResetAllFilters,
  html.tp-custom-feed-active .Plugin_ListView,
  html.tp-custom-feed-active .Plugin_ProductCollectionDisplaySwitch,
  html.tp-custom-feed-active .f_categoryMainSelectionLeftContainer,
  html.tp-custom-feed-active .Plugin_CategoryMainSelectionLeft,
  html.tp-custom-feed-active .Plugin_Breadcrumbs,
  html.tp-custom-feed-active .Plugin_SearchActions,
  html.tp-custom-feed-active .Plugin_MatchingsCountBrowsing,
  html.tp-custom-feed-active .Plugin_ScrollFooter,
  html.tp-custom-feed-active .Plugin_BrowsingFilterResponsiveButton,
  html.tp-custom-feed-active .Plugin_BrowsingSettingsResponsiveButton,
  html.tp-custom-feed-active .Plugin_BrowsingContentTab .row.d-md-none:has(.Plugin_BrowsingFilterResponsiveButton),
  #tp-custom-feed-list .Plugin_AddToWishlistButtonTooltip,
  #tp-custom-feed-list .Plugin_AddToProductComparisonButton {
    display: none !important;
  }
  html.tp-custom-feed-active .f_browsingListContainer {
    flex: 0 0 100% !important;
    max-width: 100% !important;
  }

  /* ─── NAVBAR ENTRY (NATIVE TOPPREISE HEADER STYLE) ─── */
  #tp-nav-custom-feed {
    display: inline-flex !important;
    align-items: center !important;
    align-self: center !important;
    order: 3 !important;
    height: 30px !important;
    gap: 5px !important;
    padding: 0 10px !important;
    margin: 0 6px !important;
    border-radius: 6px !important;
    background: var(--tp-bg-surface, var(--tp-bg)) !important;
    border: 1px solid var(--tp-border, var(--tp-line)) !important;
    color: var(--tp-link, #004098) !important;
    font: 600 12px/1 var(--tp-font, system-ui, sans-serif) !important;
    text-decoration: none !important;
    white-space: nowrap !important;
    cursor: pointer !important;
    transition: background 0.15s ease, border-color 0.15s ease, color 0.15s ease !important;
    z-index: 10 !important;
  }
  #tp-nav-custom-feed:hover {
    background: var(--tp-bg-muted, var(--tp-tint-hover)) !important;
    border-color: var(--tp-border-blue, #005a8c) !important;
    color: var(--tp-accent-hoverblue, #005a8c) !important;
  }
  #tp-nav-custom-feed.tp-nav-active {
    background: var(--tp-accent-hoverblue, #005a8c) !important;
    border-color: var(--tp-accent-hoverblue, #005a8c) !important;
    color: #fff !important;
  }
  :root[data-theme="dark"] #tp-nav-custom-feed.tp-nav-active {
    background: #1c3d5a !important;
    border-color: var(--tp-border-blue, #6cb8e6) !important;
    color: #fff !important;
  }
  .tp-cf-svg {
    width: 14px !important;
    height: 14px !important;
    flex: 0 0 auto !important;
    display: inline-block !important;
    vertical-align: middle !important;
  }
  @media (max-width: 767.98px) {
    #tp-nav-custom-feed {
      height: 28px !important;
      padding: 0 8px !important;
      margin: 2px 4px !important;
      font-size: 11.5px !important;
    }
  }

  /* ─── WORKSPACE HEADER (FLAT NATIVE SURFACE) ─── */
  #tp-custom-feed-header {
    background: var(--tp-bg-surface, var(--tp-bg)) !important;
    border: 1px solid var(--tp-border, var(--tp-line)) !important;
    border-radius: 6px !important;
    box-shadow: none !important;
    padding: 6px 10px !important;
    margin: 8px 0 8px 0 !important;
    color: var(--tp-text, var(--tp-txt)) !important;
    font-family: var(--tp-font, system-ui, sans-serif) !important;
    display: flex !important;
    flex-direction: row !important;
    flex-wrap: wrap !important;
    align-items: center !important;
    justify-content: space-between !important;
    gap: 8px !important;
  }
  .tp-cf-left,
  .tp-cf-actions {
    display: inline-flex !important;
    flex-wrap: wrap !important;
    align-items: center !important;
    gap: 6px !important;
  }
  .tp-cf-cfg-name {
    max-width: 210px !important;
    overflow: hidden !important;
    text-overflow: ellipsis !important;
    white-space: nowrap !important;
  }
  .tp-cf-cfg-name[hidden] {
    display: none !important;
  }
  .tp-cf-profile-select {
    height: 30px !important;
    padding: 0 8px !important;
    border-radius: var(--tp-r-md, 8px) !important;
    border: 1px solid var(--tp-line, rgba(15, 23, 42, 0.14)) !important;
    background: var(--tp-bg-sub) !important;
    color: var(--tp-txt, #0f172a) !important;
    font: 700 12px/1 var(--tp-font, system-ui, sans-serif) !important;
    cursor: pointer !important;
  }
  .tp-cf-btn {
    display: inline-flex !important;
    align-items: center !important;
    justify-content: center !important;
    gap: 4px !important;
    height: 30px !important;
    padding: 0 10px !important;
    border-radius: var(--tp-r-md, 8px) !important;
    border: 1px solid var(--tp-line) !important;
    background: var(--tp-tint) !important;
    color: var(--tp-txt-dim, #334155) !important;
    font: 600 11.5px/1 var(--tp-font, system-ui, sans-serif) !important;
    cursor: pointer !important;
    white-space: nowrap !important;
    transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease !important;
  }
  .tp-cf-btn[hidden] {
    display: none !important;
  }
  .tp-cf-btn:hover {
    background: var(--tp-tint-hover) !important;
    color: var(--tp-txt, #0f172a) !important;
    border-color: var(--tp-line-soft) !important;
  }
  .tp-cf-btn:disabled {
    opacity: 0.45 !important;
    cursor: default !important;
    pointer-events: none !important;
  }
  .tp-cf-btn-primary {
    background: var(--tp-accent-hoverblue, #005a8c) !important;
    border-color: var(--tp-accent-hoverblue, #005a8c) !important;
    color: #fff !important;
  }
  :root[data-theme="dark"] .tp-cf-btn-primary {
    background: #1c3d5a !important;
    border-color: var(--tp-border-blue, #6cb8e6) !important;
    color: #fff !important;
  }
  .tp-cf-btn-primary:hover {
    filter: brightness(1.08) !important;
    color: #fff !important;
  }
  .tp-cf-btn-danger {
    color: var(--tp-danger-txt) !important;
    border-color: rgba(220, 38, 38, 0.3) !important;
  }
  .tp-cf-btn-danger:hover {
    background: rgba(220, 38, 38, 0.08) !important;
    border-color: #dc2626 !important;
    color: var(--tp-danger-txt) !important;
  }
  .tp-cf-status {
    display: inline-flex !important;
    flex-wrap: wrap !important;
    align-items: center !important;
    gap: 6px !important;
    font: 500 11.5px/1.3 var(--tp-font, system-ui, sans-serif) !important;
    color: var(--tp-mut, #64748b) !important;
  }
  .tp-cf-stat-new {
    color: var(--tp-acc-txt) !important;
    font-weight: 700 !important;
  }
  .tp-cf-stat-drop {
    color: var(--tp-warn-txt) !important;
    font-weight: 700 !important;
  }
  .tp-cf-stat-seen {
    color: var(--tp-mut, #64748b) !important;
  }
  .tp-cf-stat-filtered {
    color: var(--tp-mut, #64748b) !important;
    font-style: italic !important;
  }
  .tp-cf-stat-filtered[hidden] {
    display: none !important;
  }
  .tp-cf-stat-seen-link {
    background: none !important;
    border: 0 !important;
    padding: 0 !important;
    color: inherit !important;
    font: inherit !important;
    cursor: pointer !important;
    text-decoration: underline dotted !important;
  }
  .tp-cf-stat-seen-link:hover {
    color: var(--tp-txt, #0f172a) !important;
  }
  .tp-cf-stat-stale {
    color: var(--tp-warn-txt) !important;
    font-weight: 600 !important;
  }

  /* ─── SIGHTING CARD BADGES ─── */
  .tp-sighting-badge-wrap {
    flex: 0 0 100% !important;
    width: 100% !important;
    display: flex !important;
    flex-wrap: wrap !important;
    align-items: center !important;
    gap: 6px !important;
    margin: 0 0 3px 0 !important;
  }
  .tp-card-meta-footer > .tp-sighting-badge-wrap {
    flex: 0 1 auto !important;
    width: auto !important;
    margin: 0 !important;
  }
  .tp-sighting-badge {
    display: inline-flex !important;
    align-items: center !important;
    gap: 4px !important;
    margin: 0 !important;
    font: 600 10.5px/1.3 var(--tp-font, system-ui, sans-serif) !important;
    vertical-align: middle !important;
  }
  .tp-sighting-new {
    background: transparent !important;
    border: none !important;
    padding: 0 !important;
    color: var(--tp-acc-txt) !important;
    font-weight: 700 !important;
  }
  .tp-sighting-dropped {
    background: rgba(245, 158, 11, 0.16) !important;
    color: var(--tp-warn-deep) !important;
    border: 1px solid rgba(245, 158, 11, 0.45) !important;
    padding: 1px 7px !important;
    border-radius: 999px !important;
    font-weight: 700 !important;
  }
  .tp-sighting-verified {
    background: transparent !important;
    border: none !important;
    padding: 0 !important;
    color: var(--tp-mut, #64748b) !important;
    font-weight: 500 !important;
  }
  .tp-sighting-double {
    background: rgba(3, 105, 161, 0.1) !important;
    color: var(--tp-sky) !important;
    border: 1px solid rgba(3, 105, 161, 0.32) !important;
    padding: 1px 6px !important;
    border-radius: 999px !important;
    font-weight: 600 !important;
  }

  /* ─── CONFIGURATOR DIALOG (LIGHT SUITE LOOK) ─── */
  #tp-custom-feed-config-dialog {
    padding: 0 !important;
    border: 1px solid var(--tp-bdr, rgba(15, 23, 42, 0.16)) !important;
    border-radius: 14px !important;
    background: var(--tp-bg) !important;
    color: var(--tp-txt, #0f172a) !important;
    max-width: 580px !important;
    width: calc(100vw - 24px) !important;
    max-height: 88vh !important;
    overflow: hidden !important;
    box-shadow: 0 20px 50px rgba(15, 23, 42, 0.22) !important;
    font-family: var(--tp-font, system-ui, sans-serif) !important;
  }
  #tp-custom-feed-config-dialog::backdrop {
    background: var(--tp-backdrop) !important;
    backdrop-filter: blur(3px) !important;
  }
  .tp-cfc-head {
    display: flex !important;
    justify-content: space-between !important;
    align-items: center !important;
    padding: 12px 16px !important;
    border-bottom: 1px solid var(--tp-line, rgba(15, 23, 42, 0.12)) !important;
    font-weight: 700 !important;
    font-size: 14px !important;
    color: var(--tp-txt, #0f172a) !important;
  }
  .tp-cfc-body {
    padding: 14px 16px !important;
    overflow-y: auto !important;
    max-height: 68vh !important;
    display: flex !important;
    flex-direction: column !important;
    gap: 12px !important;
    font-size: 12.5px !important;
  }
  .tp-cfc-field {
    display: flex !important;
    flex-direction: column !important;
    gap: 5px !important;
  }
  .tp-cfc-field label {
    font-weight: 600 !important;
    color: var(--tp-txt-dim, #334155) !important;
  }
  .tp-cfc-input, .tp-cfc-select {
    padding: 6px 9px !important;
    border-radius: var(--tp-r-md, 8px) !important;
    border: 1px solid var(--tp-line-soft) !important;
    background: var(--tp-surf-sub) !important;
    color: var(--tp-txt, #0f172a) !important;
    font-size: 12.5px !important;
  }
  .tp-cfc-grid2 {
    display: grid !important;
    grid-template-columns: 1fr 1fr !important;
    gap: 10px !important;
  }
  .tp-cfc-range {
    display: flex !important;
    align-items: center !important;
    gap: 8px !important;
  }
  .tp-cfc-range .tp-cfc-input {
    flex: 1 1 0 !important;
    min-width: 0 !important;
  }
  .tp-cfc-range-sep {
    color: var(--tp-mut, #64748b) !important;
    font-weight: 600 !important;
  }
  .tp-cfc-chips {
    display: flex !important;
    flex-wrap: wrap !important;
    gap: 6px !important;
  }
  .tp-cfc-chip {
    display: inline-flex !important;
    align-items: center !important;
    gap: 5px !important;
    padding: 4px 8px !important;
    border-radius: var(--tp-r-md, 8px) !important;
    background: var(--tp-surf-sub) !important;
    border: 1px solid var(--tp-line-soft) !important;
    color: var(--tp-txt, #0f172a) !important;
    cursor: pointer !important;
    font-size: 12px !important;
  }
  .tp-cfc-cats-grid {
    display: grid !important;
    grid-template-columns: repeat(auto-fill, minmax(165px, 1fr)) !important;
    gap: 5px !important;
    max-height: 180px !important;
    overflow-y: auto !important;
    padding: 6px !important;
    border-radius: var(--tp-r-md, 8px) !important;
    background: var(--tp-surf-sub) !important;
    border: 1px solid var(--tp-line) !important;
  }
  .tp-cfc-search-wrap {
    position: relative !important;
    display: flex !important;
    flex-direction: column !important;
    gap: 4px !important;
  }
  .tp-cfc-cat-results {
    max-height: 150px !important;
    overflow-y: auto !important;
    border-radius: var(--tp-r-md, 8px) !important;
    background: var(--tp-bg) !important;
    border: 1px solid rgba(3, 105, 161, 0.4) !important;
    display: flex !important;
    flex-direction: column !important;
  }
  .tp-cfc-cat-results[hidden] {
    display: none !important;
  }
  .tp-cfc-cat-result-item {
    text-align: left !important;
    padding: 6px 9px !important;
    border: 0 !important;
    border-bottom: 1px solid var(--tp-divider) !important;
    background: transparent !important;
    color: var(--tp-txt, #0f172a) !important;
    font: 500 12px/1.3 var(--tp-font, system-ui, sans-serif) !important;
    cursor: pointer !important;
  }
  .tp-cfc-cat-result-item:hover {
    background: rgba(3, 105, 161, 0.1) !important;
  }
  .tp-cfc-cat-empty {
    padding: 6px 9px !important;
    color: var(--tp-mut, #64748b) !important;
    font-size: 11.5px !important;
  }
  .tp-cfc-dealer-row {
    display: flex !important;
    align-items: center !important;
    gap: 6px !important;
  }
  .tp-cfc-dealer-row .tp-cfc-input {
    flex: 1 1 auto !important;
    min-width: 0 !important;
  }
  .tp-cfc-dealer-results {
    max-height: 280px !important;
    overflow: hidden !important;
    display: flex !important;
    flex-direction: column !important;
  }
  .tp-cfc-dealer-alpha {
    flex: 0 0 auto !important;
    display: flex !important;
    flex-wrap: wrap !important;
    gap: 2px !important;
    padding: 5px 6px !important;
    border-bottom: 1px solid var(--tp-divider) !important;
    background: var(--tp-bg-sub) !important;
  }
  .tp-cfc-dealer-alpha[hidden] {
    display: none !important;
  }
  .tp-cfc-alpha-btn {
    border: 1px solid transparent !important;
    background: transparent !important;
    color: var(--tp-txt-dim, #334155) !important;
    border-radius: 4px !important;
    padding: 1px 5px !important;
    min-width: 20px !important;
    font: 600 10.5px/1.4 var(--tp-font, system-ui, sans-serif) !important;
    cursor: pointer !important;
  }
  .tp-cfc-alpha-btn:hover {
    background: rgba(3, 105, 161, 0.12) !important;
  }
  .tp-cfc-alpha-btn.active {
    background: var(--tp-accent-hoverblue, #005a8c) !important;
    color: #fff !important;
  }
  .tp-cfc-dealer-list {
    flex: 1 1 auto !important;
    min-height: 0 !important;
    overflow-y: auto !important;
    display: flex !important;
    flex-direction: column !important;
  }
  .tp-cfc-dealer-item {
    display: flex !important;
    align-items: center !important;
    justify-content: space-between !important;
    gap: 8px !important;
    min-height: 30px !important;
    line-height: 1.25 !important;
    content-visibility: auto;
    contain-intrinsic-size: auto 30px;
  }
  .tp-cfc-dealer-foot {
    flex: 0 0 auto !important;
    padding: 4px 9px !important;
    border-top: 1px solid var(--tp-divider) !important;
    background: var(--tp-bg-sub) !important;
    color: var(--tp-mut, #64748b) !important;
    font-size: 11px !important;
  }
  .tp-cfc-dealer-foot[hidden] {
    display: none !important;
  }
  .tp-cfc-dealer-fav {
    color: var(--tp-warn-txt, #d97706) !important;
  }
  .tp-cfc-dealer-meta {
    color: var(--tp-mut, #64748b) !important;
    font-size: 11px !important;
    white-space: nowrap !important;
  }
  .tp-cfc-subcat-chip {
    display: inline-flex !important;
    align-items: center !important;
    gap: 5px !important;
    padding: 3px 8px !important;
    border-radius: 999px !important;
    background: rgba(3, 105, 161, 0.1) !important;
    border: 1px solid rgba(3, 105, 161, 0.32) !important;
    color: var(--tp-sky) !important;
    font-size: 11.5px !important;
    font-weight: 600 !important;
  }
  .tp-cfc-subcat-rm {
    border: 0 !important;
    background: transparent !important;
    color: var(--tp-sky) !important;
    font-weight: 700 !important;
    cursor: pointer !important;
    padding: 0 2px !important;
    line-height: 1 !important;
  }
  .tp-cfc-subcat-rm:hover {
    color: var(--tp-txt, #0f172a) !important;
  }
  .tp-cfc-advanced {
    border: 1px solid var(--tp-line) !important;
    border-radius: 10px !important;
    padding: 8px 10px !important;
    background: var(--tp-bg-sub) !important;
  }
  .tp-cfc-advanced > summary {
    cursor: pointer !important;
    font-weight: 600 !important;
    color: var(--tp-txt-dim, #334155) !important;
    list-style: revert !important;
    user-select: none !important;
  }
  .tp-cfc-advanced-body {
    display: flex !important;
    flex-direction: column !important;
    gap: 10px !important;
    margin-top: 10px !important;
  }
  .tp-cfc-hint {
    font-size: 11.5px !important;
    color: var(--tp-warn-txt) !important;
    background: rgba(245, 158, 11, 0.12) !important;
    border: 1px solid rgba(245, 158, 11, 0.3) !important;
    border-radius: var(--tp-r-md, 8px) !important;
    padding: 6px 9px !important;
  }
  .tp-cfc-preview {
    color: var(--tp-mut, #64748b) !important;
    font-size: 11.5px !important;
  }
  .tp-cfc-foot {
    display: flex !important;
    justify-content: space-between !important;
    align-items: center !important;
    padding: 10px 16px !important;
    border-top: 1px solid var(--tp-line, rgba(15, 23, 42, 0.12)) !important;
    gap: 8px !important;
  }
  .tp-cfc-foot-left {
    display: inline-flex !important;
    align-items: center !important;
    flex-wrap: wrap !important;
    gap: 8px !important;
  }
  .tp-cf-empty {
    display: flex !important;
    flex-wrap: wrap !important;
    align-items: center !important;
    justify-content: center !important;
    gap: 10px !important;
    padding: 28px 16px !important;
    text-align: center !important;
    color: var(--tp-txt-mid, #1e293b) !important;
    background: var(--tp-glass) !important;
    border: 1px dashed var(--tp-line-soft) !important;
    border-radius: var(--tp-r-lg, 12px) !important;
    margin: 12px 0 !important;
    width: 100% !important;
  }
  #tp-cf-load-more-bar {
    display: flex !important;
    flex-wrap: wrap !important;
    align-items: center !important;
    justify-content: space-between !important;
    gap: 8px !important;
    padding: 10px 14px !important;
    margin: 12px 0 16px 0 !important;
    border-radius: 6px !important;
    background: var(--tp-bg-surface, var(--tp-bg)) !important;
    border: 1px solid var(--tp-border, var(--tp-line)) !important;
    color: var(--tp-text-muted, var(--tp-mut)) !important;
    font: 500 12px/1.3 var(--tp-font, system-ui, sans-serif) !important;
  }
  .tp-cf-load-more-meta {
    display: flex !important;
    flex-direction: column !important;
    gap: 3px !important;
  }
  .tp-cf-load-more-line {
    display: flex !important;
    flex-wrap: wrap !important;
    align-items: center !important;
    gap: 6px !important;
  }
  .tp-cf-load-more-ipp {
    font-size: 11px !important;
    color: var(--tp-warn-txt) !important;
  }
  .tp-cf-load-more-ipp[hidden] {
    display: none !important;
  }
  .tp-cf-window-actions {
    display: inline-flex !important;
    align-items: center !important;
    gap: 5px !important;
  }
  .tp-cf-window-actions[hidden] {
    display: none !important;
  }
  .tp-cf-link-btn {
    border: 0 !important;
    background: transparent !important;
    padding: 0 2px !important;
    color: var(--tp-acc-txt) !important;
    font: 600 11.5px/1.3 var(--tp-font, system-ui, sans-serif) !important;
    text-decoration: underline dotted !important;
    cursor: pointer !important;
    white-space: nowrap !important;
  }
  .tp-cf-link-btn:hover {
    color: var(--tp-txt, #0f172a) !important;
    text-decoration: underline solid !important;
  }
  .tp-cf-link-sep {
    color: var(--tp-mut, #64748b) !important;
  }
  .tp-cf-bottom-actions {
    display: inline-flex !important;
    flex-wrap: wrap !important;
    align-items: center !important;
    gap: 8px !important;
  }
  .tp-cf-undo-btn {
    color: var(--tp-warn-txt) !important;
    border-color: rgba(245, 158, 11, 0.35) !important;
  }
  .tp-cf-undo-btn:hover:not(:disabled) {
    background: rgba(245, 158, 11, 0.12) !important;
    border-color: rgba(245, 158, 11, 0.6) !important;
    color: var(--tp-warn-txt) !important;
  }
  .tp-cf-pager {
    display: inline-flex !important;
    align-items: center !important;
    gap: 4px !important;
  }
  .tp-cf-pager[hidden] {
    display: none !important;
  }
  .tp-cf-pager-btn {
    padding: 0 9px !important;
    min-width: 30px !important;
    border-radius: 4px !important;
    background: var(--tp-bg-surface, var(--tp-bg)) !important;
    border: 1px solid var(--tp-border, var(--tp-line)) !important;
    color: var(--tp-text, var(--tp-txt)) !important;
  }
  .tp-cf-pager-btn:hover:not(:disabled) {
    background: var(--tp-bg-muted, var(--tp-tint-hover)) !important;
    border-color: var(--tp-border-blue, #005a8c) !important;
  }
  .tp-cf-page-ind {
    font: 600 11.5px/1 var(--tp-font, system-ui, sans-serif) !important;
    color: var(--tp-text, var(--tp-txt-dim)) !important;
    padding: 0 8px !important;
    height: 30px !important;
    display: inline-flex !important;
    align-items: center !important;
    border-radius: 4px !important;
    background: var(--tp-bg-surface-2, var(--tp-tint)) !important;
    border: 1px solid var(--tp-border-light, var(--tp-line)) !important;
    white-space: nowrap !important;
  }
  @media (max-width: 767.98px) {
    #tp-cf-header-pager {
      display: none !important;
    }
  }
  #tp-custom-feed-list .Plugin_Product {
    content-visibility: auto;
    contain-intrinsic-size: auto 185px;
  }
`;
