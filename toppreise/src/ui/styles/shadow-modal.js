/** Shadow-modal part (split from ui/styles.js): isolated Shadow DOM dialog styles. */

import { TP_TOKEN_VARS, TP_DARK_TOKEN_VARS } from './tokens.js';
import { SHADOW_SECTION_STYLES } from './shadow-sections.js';

export const SHADOW_MODAL_STYLES = `
  :host {
    all: initial;
    font-family: var(--tp-font);
    ${TP_TOKEN_VARS}
  }
  :host([data-theme="dark"]) {
    color-scheme: dark;
    ${TP_DARK_TOKEN_VARS}
  }
  #tp-settings-fab {
    position: fixed;
    bottom: 8px;
    right: 8px;
    width: 38px;
    height: 38px;
    border-radius: 50%;
    background: var(--tp-glass);
    backdrop-filter: blur(12px);
    -webkit-backdrop-filter: blur(12px);
    border: 1px solid var(--tp-line-soft);
    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.15);
    cursor: pointer;
    z-index: 99999;
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--tp-txt);
    opacity: 0.6;
    touch-action: manipulation;
    transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1);
  }
  @media (max-width: 600px) {
    #tp-settings-fab {
      bottom: 6px;
      right: 6px;
      width: 38px;
      height: 38px;
    }
  }
  #tp-settings-fab:hover {
    background: rgba(16, 185, 129, 0.95);
    color: #fff;
    transform: scale(1.08);
    opacity: 1;
    box-shadow: 0 8px 24px rgba(16, 185, 129, 0.45);
  }
  #tp-settings-fab:focus-visible {
    opacity: 1;
    outline: 2px solid var(--tp-focus);
    outline-offset: 2px;
  }
  #tp-settings-fab svg { width: 22px; height: 22px; }
  dialog:not([open]) { display: none; }
  dialog#tp-settings-dialog {
    box-sizing: border-box;
    width: 94%;
    max-width: 580px;
    max-height: 86vh;
    background: var(--tp-glass-hi);
    backdrop-filter: blur(20px);
    -webkit-backdrop-filter: blur(20px);
    border: 1px solid var(--tp-line-soft);
    box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.25);
    border-radius: 16px;
    color: var(--tp-txt);
    padding: 18px 20px 16px;
    margin: auto;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  dialog#tp-settings-dialog:not([open]) { display: none; }
  dialog#tp-settings-dialog::backdrop { background: var(--tp-backdrop); backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px); }
  .tp-modal-header { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 10px; flex-shrink: 0; }
  .tp-modal-header-actions { display: flex; align-items: center; gap: 6px; flex-shrink: 0; }
  dialog#tp-settings-dialog h3 { margin: 0; font-size: 17px; font-weight: 700; background: linear-gradient(to right, var(--tp-acc-txt), var(--tp-acc-deep)); -webkit-background-clip: text; -webkit-text-fill-color: transparent; min-width: 0; }
  .tp-modal-close-x {
    background: transparent;
    border: 1px solid transparent;
    color: var(--tp-mut);
    width: 28px;
    height: 28px;
    border-radius: var(--tp-r-sm);
    font-size: 14px;
    line-height: 1;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    transition: background 0.15s ease, color 0.15s ease;
  }
  .tp-modal-close-x:hover { background: var(--tp-tint-hover); color: var(--tp-txt); }
  .tp-modal-close-x:focus-visible { outline: 2px solid var(--tp-focus); outline-offset: 2px; }
  .tp-btn-compact { padding: 4px 10px; min-height: 28px; font-size: var(--tp-fs-sm); white-space: nowrap; }
  .tp-modal-nav {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    padding-bottom: 10px;
    margin-bottom: 10px;
    border-bottom: 1px solid var(--tp-divider);
    flex-shrink: 0;
  }
  .tp-nav-pill {
    background: var(--tp-bg-sub);
    border: 1px solid var(--tp-line-soft);
    color: var(--tp-mut);
    border-radius: 999px;
    padding: 3px 7px;
    font-size: 10.5px;
    font-weight: 600;
    font-family: inherit;
    line-height: 1.4;
    cursor: pointer;
    white-space: nowrap;
    transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease;
  }
  .tp-nav-pill:hover { background: var(--tp-tint-hover); color: var(--tp-txt); }
  .tp-nav-pill.tp-nav-active { background: var(--tp-acc-soft); border-color: var(--tp-acc-line); color: var(--tp-acc-txt); }
  .tp-nav-pill:focus-visible { outline: 2px solid var(--tp-focus); outline-offset: 1px; }
  #tp-settings-sections {
    display: flex;
    flex-direction: column;
    gap: 10px;
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding-right: 4px;
  }
  .tp-settings-group { margin-bottom: 10px; display: flex; flex-direction: column; gap: 5px; }
  .tp-settings-group:last-child { margin-bottom: 0; }
  .tp-settings-group > label, .tp-switch-label > label { font-size: 12.5px; font-weight: 600; color: var(--tp-txt); line-height: 1.3; }
  #tp-section-unified-suite { display: flex; flex-direction: column; gap: 10px; }
  #tp-section-unified-suite label[title], #tp-section-unified-suite button[title] { cursor: help; }
  .tp-glossary-term {
    text-decoration: underline dotted var(--tp-mut) !important;
    text-underline-offset: 3px !important;
    cursor: help !important;
  }
  .tp-section-card { background: var(--tp-card); border: 1px solid var(--tp-line-soft); border-radius: 12px; padding: 10px 14px 12px; display: flex; flex-direction: column; gap: 8px; }
  .tp-section-card.tp-flash { border-color: var(--tp-blue-soft); box-shadow: 0 0 0 2px rgba(96, 165, 250, 0.45); transition: border-color 0.2s ease, box-shadow 0.2s ease; }
  .tp-section-card .tp-settings-group { margin-bottom: 4px; }
  .tp-section-card .tp-settings-group:last-child { margin-bottom: 0; }
  .tp-section-head-bar { display: flex; align-items: center; gap: 6px; margin: -2px -6px; }
  .tp-section-header { background:none; border:none; padding:6px 8px; min-height:32px; flex:1; min-width:0; display:flex; align-items:center; justify-content:space-between; gap:8px; cursor:pointer; font-size:12.5px; font-weight:700; letter-spacing:0.4px; text-transform:uppercase; color:var(--tp-txt); font-family:inherit; border-radius:8px; transition:background 0.15s ease; }
  .tp-section-header:hover { background: var(--tp-tint); }
  .tp-section-header:focus-visible { outline:2px solid var(--tp-focus); outline-offset:2px; border-radius:6px; }
  .tp-section-header .tp-chevron { color: var(--tp-mut); font-size: 14px; }
  .tp-section-header .tp-chevron::after { content:"▾"; display:inline-block; transition:transform .15s ease; }
  section.tp-collapsed .tp-section-header .tp-chevron::after { transform:rotate(-90deg); }
  section.tp-collapsed .tp-section-body { display:none; }
  .tp-section-body { display: flex; flex-direction: column; gap: 10px; padding-top: 10px; border-top: 1px solid var(--tp-divider); }
  .tp-subcard { background: var(--tp-bg-sub); border: 1px solid var(--tp-divider); border-radius: 9px; padding: 10px 12px; display: flex; flex-direction: column; gap: 8px; }
  .tp-subcard-title { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.45px; color: var(--tp-mut); }
  .tp-toggle-list { display: flex; flex-direction: column; background: var(--tp-bg-sub); border: 1px solid var(--tp-divider); border-radius: 9px; padding: 2px 12px; }
  .tp-toggle-list > .tp-switch-container { margin-bottom: 0 !important; padding: 8px 0; border-top: 1px solid var(--tp-divider); }
  .tp-toggle-list > .tp-switch-container:first-child { border-top: none; }
  .tp-field-grid-2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px 14px; }
  .tp-field-grid-2 > .tp-settings-group { margin-bottom: 0 !important; }
  @media (max-width: 460px) { .tp-field-grid-2 { grid-template-columns: 1fr; } }
  .tp-info-callout { font-size: 11.5px; line-height: 1.45; color: var(--tp-mut); background: var(--tp-bg-sub); border-left: 3px solid var(--tp-acc-line); border-radius: 0 7px 7px 0; padding: 7px 10px; }
  details.tp-subsection { background: var(--tp-bg-sub); border: 1px solid var(--tp-line-soft); border-radius: 10px; padding: 0 12px; margin: 0; }
  details.tp-subsection[open] { background: var(--tp-card-open); }
  details.tp-subsection.tp-subsection-danger { border-color: rgba(239, 68, 68, 0.45); background: rgba(239, 68, 68, 0.03); }
  summary.tp-subsection-header { list-style: none; display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 0; min-height: 28px; cursor: pointer; font-size: 12px; font-weight: 700; color: var(--tp-txt); user-select: none; }
  summary.tp-subsection-header::-webkit-details-marker { display: none; }
  summary.tp-subsection-header:hover { color: var(--tp-acc-txt); }
  summary.tp-subsection-header:focus-visible { outline: 2px solid var(--tp-focus); outline-offset: 2px; border-radius: 6px; }
  summary.tp-subsection-header::after { content: "▸"; color: var(--tp-mut); font-size: 13px; flex-shrink: 0; }
  details.tp-subsection[open] > summary.tp-subsection-header::after { content: "▾"; }
  details.tp-subsection[open] > .tp-subsection-body { padding: 10px 0 12px; border-top: 1px solid var(--tp-divider); display: flex; flex-direction: column; gap: 10px; }
  .tp-about-meta { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; padding: 10px 12px; background: var(--tp-bg-sub); border: 1px solid var(--tp-line-soft); border-radius: 10px; }
  .tp-about-title-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .tp-about-name { font-size: 14px; font-weight: 700; color: var(--tp-txt); }
  .tp-about-version-pill { font-size: 11px; font-weight: 700; padding: 2px 8px; border-radius: 9999px; background: rgba(16, 185, 129, 0.14); color: var(--tp-acc-deep, #047857); border: 1px solid rgba(16, 185, 129, 0.3); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  .tp-about-facts { font-size: var(--tp-fs-sm); color: var(--tp-mut); display: flex; flex-wrap: wrap; gap: 6px 12px; }
  .tp-about-links { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
  @media (max-width: 480px) { .tp-about-links { grid-template-columns: 1fr; } }
  .tp-about-link { display: flex; align-items: center; justify-content: space-between; gap: 6px; padding: 8px 10px; border-radius: 8px; border: 1px solid var(--tp-line-soft); background: var(--tp-card); color: var(--tp-txt); text-decoration: none; font-size: var(--tp-fs-md); font-weight: 600; transition: background 0.15s ease, border-color 0.15s ease; }
  .tp-about-link:hover { background: rgba(16, 185, 129, 0.08); border-color: rgba(16, 185, 129, 0.45); }
  .tp-about-link:focus-visible { outline: 2px solid var(--tp-focus); outline-offset: 2px; }
  .tp-about-link-arrow { color: var(--tp-mut); font-size: 12px; }
  .tp-about-diag-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; padding-top: 4px; }
  .tp-danger-zone { border:1px solid rgba(239,68,68,.45); border-radius:10px; padding:10px 12px; }
  .tp-btn-danger { border:1px solid rgba(239,68,68,.6); color:var(--tp-danger-txt); background:rgba(239,68,68,.08); }
  .tp-section-card { border-color: var(--tp-line-soft); }
  .tp-field-dark { width: 100%; background: var(--tp-bg); color: var(--tp-txt); border: 1px solid var(--tp-line-soft); border-radius: var(--tp-r-sm); padding: 6px 10px; font-size: var(--tp-fs-md); margin-top: 4px; box-sizing: border-box; }
  select.tp-field-dark { font-size: var(--tp-fs-lg); }
  .tp-field-hint { display: block; margin-top: 4px; font-size: var(--tp-fs-sm); opacity: 0.85; }
  .tp-btn-row { display: flex; flex-direction: row; gap: 8px; }
  .tp-btn-row .tp-btn { flex: 1; display: flex; align-items: center; justify-content: center; gap: 6px; }
  .tp-discord-channels-list { display: flex; flex-direction: column; gap: 8px; margin-top: 4px; }
  .tp-discord-channel-card { background: var(--tp-bg-sub); border: 1px solid var(--tp-line-soft); border-radius: 8px; padding: 10px; display: flex; flex-direction: column; gap: 6px; }
  .tp-discord-channel-header { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .tp-discord-channel-name { font-weight: 600; font-size: 13px; }
  .tp-discord-extra-collapsed { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .tp-discord-remove-channel-btn { min-width: 32px; min-height: 32px; padding: 4px 8px; display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; }
  #tp-discord-extra-channels { display: flex; flex-direction: column; gap: 8px; }
  #tp-discord-webhook-collapsed,
  #tp-openrouter-api-key-collapsed,
  #tp-tavily-api-key-collapsed { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
  .tp-discord-preset-row { display: flex; align-items: center; justify-content: space-between; gap: 6px; flex-wrap: wrap; }
  .tp-discord-preset-btns { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; }
  .tp-discord-preset-btns .tp-btn { padding: 4px 10px; min-height: 26px; font-size: var(--tp-fs-sm); }
  #tp-discord-layout-chips { display: flex; flex-wrap: wrap; gap: 4px; margin: 2px 0; }
  #tp-discord-layout-chips .tp-btn { padding: 3px 8px; min-height: 24px; font-size: 11px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  #tp-discord-layout-preview { background: #2b2d31; color: #dbdee1; border-radius: 8px; padding: 10px 12px; font-family: inherit; font-size: 12.5px; line-height: 1.4; margin: 4px 0 2px; white-space: pre-wrap !important; overflow-wrap: anywhere !important; word-break: break-word !important; }
  .tp-discord-layout-meta { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
  #tp-discord-layout-preview .tp-md-lg { font-size: 16px !important; font-weight: 800 !important; }
  #tp-discord-layout-preview .tp-md-md { font-size: 14px !important; font-weight: 800 !important; }
  #tp-discord-layout-preview .tp-md-sm { font-size: 12px !important; font-weight: 700 !important; }
  #tp-discord-layout-preview .tp-md-link { font-weight: 700 !important; }
  #tp-discord-layout-preview .tp-md-url { opacity: .65 !important; font-size: 11px !important; }
  #tp-discord-layout-preview .tp-md-quote { display: block; border-left: 3px solid #5865f2 !important; padding-left: 8px !important; margin: 2px 0 !important; opacity: .9 !important; }
  .tp-settings-subhead {
    font-size: 11px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.5px;
    color: var(--tp-mut);
    margin: 16px 0 10px 0;
    padding-bottom: 5px;
    border-bottom: 1px solid var(--tp-line-soft);
  }
  .tp-group-head-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 8px;
    font-size: var(--tp-fs-sm);
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.5px;
    color: var(--tp-mut);
  }
  .tp-btn-group-reset {
    background: var(--tp-bg-sub);
    border: 1px solid var(--tp-line-soft);
    color: var(--tp-mut);
    border-radius: var(--tp-r-sm);
    width: 24px;
    height: 24px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    font-size: 13px;
    line-height: 1;
    padding: 0;
    transition: all 0.15s ease;
  }
  .tp-btn-group-reset:hover {
    background: var(--tp-tint-hover);
    color: var(--tp-txt);
    border-color: var(--tp-line);
  }
  .tp-btn-group-reset:focus-visible {
    outline: 2px solid var(--tp-focus);
    outline-offset: 1px;
  }
  .tp-search-preview-box {
    margin-top: 8px;
    padding: 8px 12px;
    background: var(--tp-bg-sub);
    border: 1px dashed var(--tp-line-soft);
    border-radius: var(--tp-r-sm);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .tp-search-preview-title {
    font-size: 10px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.5px;
    color: var(--tp-mut);
  }
  .tp-search-preview-row {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .tp-search-preview-badge {
    font-size: 10px;
    font-weight: 600;
    color: var(--tp-mut);
  }
  .tp-search-preview-text {
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 11.5px;
    color: var(--tp-txt);
    word-break: break-word;
    line-height: 1.4;
    background: var(--tp-bg-sub);
    padding: 3px 6px;
    border-radius: 4px;
  }
  .tp-search-preview-text.tp-muted {
    color: var(--tp-dim);
    font-size: 11px;
  }
  .tp-heatmap-preview-strip {
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: 6px;
    margin-top: 8px;
  }
  .tp-heatmap-preview-item {
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 8px 4px;
    border-radius: var(--tp-r-sm);
    background: var(--tp-bg-sub);
    border: 1px solid var(--tp-line-soft);
    transition: box-shadow 0.15s ease;
  }
  .tp-heatmap-preview-badge {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 2px 6px;
    border-radius: 5px;
    border: 1px solid transparent;
    font-size: 11px;
    font-weight: 700;
    line-height: 1.25;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .tp-profile-indicator-group { margin-top: -4px; margin-bottom: 4px; }
  .tp-profile-pill {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 11px;
    font-weight: 600;
    color: var(--tp-acc2, #7c3aed);
    background: rgba(99, 102, 241, 0.1);
    border: 1px solid rgba(99, 102, 241, 0.25);
    border-radius: 9999px;
    padding: 2px 8px;
    vertical-align: middle;
  }
  #tp-import-config-file { display: none; }
  .tp-cache-row { display: flex; flex-direction: row; align-items: center; justify-content: space-between; gap: 8px; margin-top: 0; }
  .tp-cache-row #tp-cache-stats-label { font-size: var(--tp-fs-md); opacity: 0.85; }
  .tp-cache-row #tp-cache-clear-btn { padding: 5px 12px; min-height: 28px; font-size: var(--tp-fs-md); }
  .tp-segmented-control {
    position: relative;
    display: flex;
    background: var(--tp-card);
    border-radius: var(--tp-r-md);
    padding: 2px;
    border: 1px solid var(--tp-line-soft);
  }
  .tp-segmented-control label {
    flex: 1;
    text-align: center;
    padding: 7px 10px;
    cursor: pointer;
    font-size: var(--tp-fs-sm);
    font-weight: 600;
    color: var(--tp-mut);
    border-radius: var(--tp-r-sm);
    transition: all 0.2s ease;
  }
  .tp-segmented-control input[type="radio"] { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0; opacity: 0; }
  .tp-segmented-control label:hover { color: var(--tp-txt); }
  .tp-segmented-control input[type="radio"]:checked + label {
    background: var(--tp-acc);
    color: #fff;
  }
  .tp-segmented-control-blue input[type="radio"]:checked + label { background: var(--tp-blue) !important; }
  .tp-range-container { display: flex; align-items: center; gap: 12px; }
  .tp-range-container input[type="range"] { flex: 1; accent-color: var(--tp-acc); min-height: 28px; cursor: pointer; }
  .tp-range-container.tp-blue input[type="range"] { accent-color: var(--tp-blue); }
  .tp-range-container.tp-rose input[type="range"] { accent-color: var(--tp-rose); }
  .tp-range-container input[type="number"] {
    width: 60px;
    padding: 4px 8px;
    background: var(--tp-card);
    border: 1px solid var(--tp-line-soft);
    border-radius: var(--tp-r-sm);
    color: var(--tp-txt);
    font-size: var(--tp-fs-md);
    text-align: center;
  }
  .tp-textarea {
    width: 100%;
    box-sizing: border-box;
    min-height: 70px;
    padding: 8px 10px;
    background: var(--tp-card);
    border: 1px solid var(--tp-line-soft);
    border-radius: var(--tp-r-md);
    color: var(--tp-txt);
    font: inherit;
    font-size: var(--tp-fs-md);
  }
  .tp-switch-container { display: flex; flex-direction: row !important; align-items: center; justify-content: space-between; gap: 14px; }
  .tp-switch-label { display: flex; flex-direction: column; gap: 2px; flex: 1; min-width: 0; }
  .tp-switch-desc { font-size: var(--tp-fs-sm); color: var(--tp-mut); line-height: 1.38; }
  .tp-switch { position: relative; display: inline-block; width: 42px; height: 24px; flex-shrink: 0; }
  .tp-switch input { opacity: 0; width: 0; height: 0; }
  .tp-slider {
    position: absolute;
    cursor: pointer;
    inset: 0;
    background-color: var(--tp-tint-strong);
    border-radius: 24px;
    border: 1px solid var(--tp-line-soft);
    transition: .3s;
  }
  .tp-slider:before {
    position: absolute;
    content: "";
    height: 16px;
    width: 16px;
    left: 3px;
    bottom: 3px;
    background-color: var(--tp-mut);
    border-radius: 50%;
    transition: .3s;
  }
  .tp-switch input:checked + .tp-slider { background-color: var(--tp-acc); }
  .tp-switch.tp-blue input:checked + .tp-slider { background-color: var(--tp-blue); }
  .tp-switch.tp-rose input:checked + .tp-slider { background-color: var(--tp-rose); }
  .tp-switch.tp-purple input:checked + .tp-slider { background-color: var(--tp-acc2); }
  .tp-switch input:checked + .tp-slider:before { transform: translateX(18px); background-color: #fff; }
  .tp-modal-actions {
    display: flex;
    justify-content: flex-end;
    align-items: center;
    gap: 8px;
    margin-top: 14px;
    padding-top: 12px;
    border-top: 1px solid var(--tp-divider);
    flex-shrink: 0;
  }
  #tp-btn-reset-defaults {
    margin-right: auto;
  }
  .tp-btn {
    padding: 8px 16px;
    min-height: 32px;
    border-radius: var(--tp-r-md);
    font-size: var(--tp-fs-lg);
    font-weight: 600;
    cursor: pointer;
    border: none;
    touch-action: manipulation;
  }
  .tp-btn-secondary { background: var(--tp-tint); color: var(--tp-mut); }
  .tp-btn-secondary:hover { background: var(--tp-tint-hover); color: var(--tp-txt); }
  .tp-btn-primary {
    background: var(--tp-grad-acc);
    color: #fff;
    box-shadow: 0 4px 12px rgba(16,185,129,0.3);
  }
  #tp-diag-dialog {
    box-sizing: border-box;
    max-width: 680px;
    width: 94%;
    max-height: 85vh;
    border: 1px solid var(--tp-line-soft);
    border-radius: 12px;
    background: var(--tp-bg);
    color: var(--tp-txt);
    padding: 14px;
    font-family: inherit;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  #tp-diag-dialog:not([open]) { display: none; }
  #tp-diag-dialog::backdrop { background: var(--tp-backdrop); }
  .tp-diag-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 10px; flex-shrink: 0; }
  .tp-diag-tabs { display: flex; gap: 6px; margin-top: 10px; flex-shrink: 0; }
  .tp-diag-tab.tp-diag-tab-active { background: var(--tp-btn-primary, #047857); color: #fff; border-color: var(--tp-btn-primary, #047857); }
  .tp-diag-toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin: 10px 0; font-size: 12px; flex-shrink: 0; }
  #tp-diag-snapshot { flex-shrink: 0; }
  #tp-diag-snapshot, #tp-diag-log-pre {
    margin: 0;
    padding: 10px;
    border-radius: 8px;
    border: 1px solid var(--tp-line-soft);
    background: var(--tp-tint);
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11px;
    line-height: 1.45;
    white-space: pre-wrap;
    word-break: break-word;
  }
  #tp-diag-log-pre { flex: 1 1 auto; min-height: 0; overflow: auto; overscroll-behavior: contain; }
  #tp-toast-container {
    position: fixed;
    bottom: 50px;
    right: 8px;
    z-index: 100000;
    display: flex;
    flex-direction: column-reverse;
    gap: 8px;
    pointer-events: none;
  }
  @media (max-width: 600px) {
    #tp-toast-container {
      bottom: 46px;
      right: 6px;
      max-width: calc(100vw - 12px);
    }
    .tp-toast {
      max-width: calc(100vw - 16px);
      flex-wrap: wrap;
    }
  }
  .tp-toast {
    background: var(--tp-glass-hi);
    pointer-events: none;
    border: 1px solid rgba(56,189,248,0.3);
    color: var(--tp-txt);
    padding: 9px 14px;
    border-radius: var(--tp-r-md);
    font-size: var(--tp-fs-md);
    font-weight: 600;
    box-shadow: 0 6px 20px rgba(0,0,0,0.15);
    display: flex;
    align-items: center;
    gap: 10px;
    transition: opacity 0.3s ease, transform 0.3s ease;
  }
  .tp-toast.fade-out { opacity: 0; transform: translateY(6px); }
  .tp-toast.tp-toast-interactive { pointer-events: auto; }
  .tp-toast-action {
    flex: 0 0 auto;
    padding: 3px 9px;
    border-radius: 6px;
    border: 1px solid var(--tp-line-soft);
    background: var(--tp-tint);
    color: var(--tp-acc-txt);
    font: 700 11.5px/1.2 var(--tp-font, system-ui, sans-serif);
    cursor: pointer;
    white-space: nowrap;
    transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease;
  }
  .tp-toast-action:hover {
    background: var(--tp-acc, #10b981);
    border-color: transparent;
    color: #fff;
  }
  .tp-toast-action:focus-visible {
    outline: 2px solid var(--tp-focus);
    outline-offset: 2px;
  }

  ${SHADOW_SECTION_STYLES}

  .tp-btn:focus-visible, .tp-field-dark:focus-visible,
  .tp-switch input:focus-visible + .tp-slider,
  .tp-segmented-control input:focus-visible + label { outline: 2px solid var(--tp-focus) !important; outline-offset: 2px !important; }
  .tp-ai-provider-block { transition: opacity 0.15s ease; }
  .tp-ai-provider-block.tp-provider-dimmed { opacity: 0.55; }
  @media (prefers-reduced-motion: reduce) {
    #tp-settings-fab, .tp-switch .tp-slider, .tp-switch .tp-slider:before, .tp-segmented-control label, .tp-toast { transition: none !important; }
  }
  @media (hover: none), (pointer: coarse) {
    #tp-settings-fab { width: 42px; height: 42px; }
    #tp-toast-container { bottom: 56px; }
    .tp-btn, .tp-btn-compact, .tp-share-channel-btn { min-height: 36px; touch-action: manipulation; }
    .tp-btn-group-reset { min-width: 32px; min-height: 32px; font-size: 15px; }
    .tp-section-header { min-height: 38px; }
    summary.tp-subsection-header { min-height: 36px; }
    .tp-share-preview-close, .tp-discord-remove-channel-btn { min-width: 36px; min-height: 36px; }
    .tp-range-container input[type="range"] { min-height: 34px; }
    .tp-range-container input[type="range"]::-webkit-slider-thumb { width: 22px; height: 22px; }
    .tp-range-container input[type="range"]::-moz-range-thumb { width: 22px; height: 22px; }
  }
  @media (prefers-contrast: more) {
    .tp-switch-desc, .tp-section-header, .tp-cache-row #tp-cache-stats-label { opacity: 1 !important; }
    .tp-field-dark { border-width: 2px !important; }
  }
`;

