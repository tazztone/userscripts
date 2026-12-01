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
  html.tp-custom-feed-active .Plugin_CategoryMainSelectionLeft {
    display: none !important;
  }
  html.tp-custom-feed-active .f_browsingListContainer {
    flex: 0 0 100% !important;
    max-width: 100% !important;
  }

  /* ─── NAVBAR ENTRY PILL ─── */
  #tp-nav-custom-feed {
    display: inline-flex !important;
    align-items: center !important;
    align-self: center !important;
    height: auto !important;
    gap: 5px !important;
    padding: 5px 11px !important;
    margin: 0 6px !important;
    border-radius: var(--tp-r-pill, 999px) !important;
    background: linear-gradient(135deg, #0ea5e9, #10b981) !important;
    color: #fff !important;
    font: 700 12px/1.2 var(--tp-font, system-ui, sans-serif) !important;
    text-decoration: none !important;
    white-space: nowrap !important;
    cursor: pointer !important;
    box-shadow: 0 2px 8px rgba(16, 185, 129, 0.3) !important;
    transition: transform 0.15s ease, box-shadow 0.15s ease !important;
    z-index: 10 !important;
  }
  #tp-nav-custom-feed:hover {
    transform: translateY(-1px) !important;
    box-shadow: 0 4px 12px rgba(16, 185, 129, 0.45) !important;
    color: #fff !important;
  }
  #tp-nav-custom-feed.tp-nav-active {
    outline: 2px solid #fff !important;
    outline-offset: 1px !important;
  }

  /* ─── WORKSPACE HEADER ─── */
  #tp-custom-feed-header {
    background: var(--tp-bg-glass, rgba(15, 23, 42, 0.94)) !important;
    border: 1px solid var(--tp-line, rgba(148, 163, 184, 0.25)) !important;
    border-radius: 12px !important;
    padding: 12px 14px !important;
    margin: 8px 0 10px 0 !important;
    color: var(--tp-txt, #f8fafc) !important;
    font-family: var(--tp-font, system-ui, sans-serif) !important;
    display: flex !important;
    flex-direction: column !important;
    gap: 10px !important;
  }
  .tp-cf-row {
    display: flex !important;
    flex-wrap: wrap !important;
    align-items: center !important;
    justify-content: space-between !important;
    gap: 8px !important;
  }
  .tp-cf-tabs {
    display: flex !important;
    flex-wrap: wrap !important;
    align-items: center !important;
    gap: 6px !important;
  }
  .tp-cf-tab {
    padding: 5px 11px !important;
    border-radius: 8px !important;
    border: 1px solid rgba(148, 163, 184, 0.3) !important;
    background: rgba(30, 41, 59, 0.7) !important;
    color: #e2e8f0 !important;
    font: 600 12px/1.2 var(--tp-font, system-ui, sans-serif) !important;
    cursor: pointer !important;
  }
  .tp-cf-tab.tp-cf-tab-active {
    background: linear-gradient(135deg, #0ea5e9, #10b981) !important;
    border-color: transparent !important;
    color: #fff !important;
  }
  .tp-cf-actions {
    display: flex !important;
    flex-wrap: wrap !important;
    align-items: center !important;
    gap: 6px !important;
  }
  .tp-cf-btn {
    padding: 5px 10px !important;
    border-radius: 8px !important;
    border: 1px solid rgba(148, 163, 184, 0.35) !important;
    background: rgba(30, 41, 59, 0.85) !important;
    color: #f1f5f9 !important;
    font: 600 12px/1.2 var(--tp-font, system-ui, sans-serif) !important;
    cursor: pointer !important;
  }
  .tp-cf-btn:hover {
    border-color: #38bdf8 !important;
    background: rgba(51, 65, 85, 0.95) !important;
  }
  .tp-cf-btn-primary {
    background: linear-gradient(135deg, #10b981, #059669) !important;
    border-color: transparent !important;
    color: #fff !important;
  }
  .tp-cf-status {
    display: flex !important;
    flex-wrap: wrap !important;
    align-items: center !important;
    gap: 8px !important;
    font-size: 12px !important;
    color: #cbd5e1 !important;
  }
  .tp-cf-pill {
    display: inline-flex !important;
    align-items: center !important;
    gap: 4px !important;
    padding: 2px 8px !important;
    border-radius: 999px !important;
    font-weight: 600 !important;
    font-size: 11px !important;
    background: rgba(51, 65, 85, 0.8) !important;
    color: #e2e8f0 !important;
  }
  .tp-cf-pill-new { background: rgba(16, 185, 129, 0.2) !important; color: #6ee7b7 !important; }
  .tp-cf-pill-drop { background: rgba(245, 158, 11, 0.2) !important; color: #fcd34d !important; }
  .tp-cf-pill-seen { background: rgba(148, 163, 184, 0.18) !important; color: #cbd5e1 !important; }

  /* ─── SECTION SEPARATOR & SIGHTING CARD BADGES ─── */
  .tp-custom-feed-sep {
    flex: 0 0 100% !important;
    width: 100% !important;
    margin: 14px 0 8px 0 !important;
    padding: 8px 12px !important;
    border-radius: 8px !important;
    background: rgba(30, 41, 59, 0.75) !important;
    border: 1px dashed rgba(148, 163, 184, 0.35) !important;
    color: #cbd5e1 !important;
    font: 600 12px/1.3 var(--tp-font, system-ui, sans-serif) !important;
    display: flex !important;
    align-items: center !important;
    justify-content: space-between !important;
  }
  .tp-sighting-badge-wrap {
    flex: 0 0 100% !important;
    width: 100% !important;
    order: -1 !important;
    display: flex !important;
    flex-wrap: wrap !important;
    align-items: center !important;
    gap: 4px !important;
    margin: 0 0 4px 0 !important;
  }
  .tp-sighting-badge {
    display: inline-flex !important;
    align-items: center !important;
    gap: 5px !important;
    margin: 2px 6px 2px 0 !important;
    padding: 2px 7px !important;
    border-radius: 999px !important;
    font: 700 10.5px/1.3 var(--tp-font, system-ui, sans-serif) !important;
    vertical-align: middle !important;
  }
  .tp-sighting-new { background: rgba(16, 185, 129, 0.18) !important; color: #10b981 !important; border: 1px solid rgba(16, 185, 129, 0.45) !important; }
  .tp-sighting-dropped { background: rgba(245, 158, 11, 0.2) !important; color: #f59e0b !important; border: 1px solid rgba(245, 158, 11, 0.5) !important; }
  .tp-sighting-seen { background: rgba(148, 163, 184, 0.15) !important; color: #94a3b8 !important; border: 1px solid rgba(148, 163, 184, 0.3) !important; }
  .tp-sighting-double { background: rgba(14, 165, 233, 0.2) !important; color: #38bdf8 !important; border: 1px solid rgba(14, 165, 233, 0.5) !important; }
  .tp-sighting-mark-btn {
    display: inline-flex !important;
    align-items: center !important;
    justify-content: center !important;
    margin: 2px 6px 2px 0 !important;
    padding: 1px 6px !important;
    border-radius: 999px !important;
    border: 1px solid rgba(148, 163, 184, 0.4) !important;
    background: rgba(30, 41, 59, 0.75) !important;
    color: #cbd5e1 !important;
    font: 700 10.5px/1.3 var(--tp-font, system-ui, sans-serif) !important;
    cursor: pointer !important;
    vertical-align: middle !important;
    transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease !important;
  }
  .tp-sighting-mark-btn:hover {
    background: rgba(16, 185, 129, 0.25) !important;
    border-color: #10b981 !important;
    color: #6ee7b7 !important;
  }

  /* ─── CONFIGURATOR DIALOG ─── */
  #tp-custom-feed-config-dialog {
    padding: 0 !important;
    border: 1px solid rgba(148, 163, 184, 0.35) !important;
    border-radius: 14px !important;
    background: #0f172a !important;
    color: #f8fafc !important;
    max-width: 580px !important;
    width: calc(100vw - 24px) !important;
    max-height: 88vh !important;
    overflow: hidden !important;
    box-shadow: 0 20px 60px rgba(0, 0, 0, 0.65) !important;
    font-family: var(--tp-font, system-ui, sans-serif) !important;
  }
  #tp-custom-feed-config-dialog::backdrop {
    background: rgba(2, 6, 23, 0.72) !important;
    backdrop-filter: blur(3px) !important;
  }
  .tp-cfc-head {
    display: flex !important;
    justify-content: space-between !important;
    align-items: center !important;
    padding: 12px 16px !important;
    border-bottom: 1px solid rgba(148, 163, 184, 0.2) !important;
    font-weight: 700 !important;
    font-size: 14px !important;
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
    color: #cbd5e1 !important;
  }
  .tp-cfc-input, .tp-cfc-select {
    padding: 6px 9px !important;
    border-radius: 8px !important;
    border: 1px solid rgba(148, 163, 184, 0.35) !important;
    background: #1e293b !important;
    color: #f8fafc !important;
    font-size: 12.5px !important;
  }
  .tp-cfc-grid2 {
    display: grid !important;
    grid-template-columns: 1fr 1fr !important;
    gap: 10px !important;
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
    border-radius: 8px !important;
    background: #1e293b !important;
    border: 1px solid rgba(148, 163, 184, 0.3) !important;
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
    border-radius: 8px !important;
    background: rgba(15, 23, 42, 0.7) !important;
    border: 1px solid rgba(148, 163, 184, 0.2) !important;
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
    border-radius: 8px !important;
    background: #1e293b !important;
    border: 1px solid rgba(56, 189, 248, 0.45) !important;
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
    border-bottom: 1px solid rgba(148, 163, 184, 0.15) !important;
    background: transparent !important;
    color: #f1f5f9 !important;
    font: 500 12px/1.3 var(--tp-font, system-ui, sans-serif) !important;
    cursor: pointer !important;
  }
  .tp-cfc-cat-result-item:hover {
    background: rgba(14, 165, 233, 0.22) !important;
  }
  .tp-cfc-cat-empty {
    padding: 6px 9px !important;
    color: #94a3b8 !important;
    font-size: 11.5px !important;
  }
  .tp-cfc-subcat-chip {
    display: inline-flex !important;
    align-items: center !important;
    gap: 5px !important;
    padding: 3px 8px !important;
    border-radius: 999px !important;
    background: rgba(14, 165, 233, 0.22) !important;
    border: 1px solid rgba(56, 189, 248, 0.5) !important;
    color: #e0f2fe !important;
    font-size: 11.5px !important;
    font-weight: 600 !important;
  }
  .tp-cfc-subcat-rm {
    border: 0 !important;
    background: transparent !important;
    color: #bae6fd !important;
    font-weight: 700 !important;
    cursor: pointer !important;
    padding: 0 2px !important;
    line-height: 1 !important;
  }
  .tp-cfc-subcat-rm:hover {
    color: #fff !important;
  }
  .tp-cfc-foot {
    display: flex !important;
    justify-content: space-between !important;
    align-items: center !important;
    padding: 10px 16px !important;
    border-top: 1px solid rgba(148, 163, 184, 0.2) !important;
    gap: 8px !important;
  }
  .tp-cf-empty {
    padding: 28px 16px !important;
    text-align: center !important;
    color: #cbd5e1 !important;
    background: rgba(15, 23, 42, 0.6) !important;
    border: 1px dashed rgba(148, 163, 184, 0.3) !important;
    border-radius: 12px !important;
    margin: 12px 0 !important;
    width: 100% !important;
  }
`;
