/**
 * Duplicate Userscript Instance Guard
 * Detects when two copies of Toppreise Suite (e.g. Stable + Beta) run on the
 * same page, aborts the second instance cleanly before DOM/observer mutation,
 * and watches for a late-arriving unguarded instance overwriting shared DOM.
 */

export const DUP_BANNER_ID = 'tp-duplicate-instance-banner';
export const SUITE_INSTANCE_ATTR = 'data-tp-suite-version';
const STYLE_EL_ID = 'tp-unified-settings-styles';
const ROOT_EL_ID = 'tp-root';

function readDiagVersion(rootEl) {
  if (!rootEl || typeof rootEl.getAttribute !== 'function') return null;
  const raw = rootEl.getAttribute('data-tp-diag');
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return (typeof parsed?.version === 'string' && parsed.version.trim()) ? parsed.version.trim() : null;
  } catch {
    return null;
  }
}

export function detectExistingSuiteInstance(ownVersion, doc = typeof document !== 'undefined' ? document : null) {
  if (!doc) return null;
  const existingAttr = doc.documentElement?.getAttribute?.(SUITE_INSTANCE_ATTR) || null;
  const existingStyle = typeof doc.getElementById === 'function' ? doc.getElementById(STYLE_EL_ID) : null;
  const existingRoot = typeof doc.getElementById === 'function' ? doc.getElementById(ROOT_EL_ID) : null;

  if (existingAttr || existingStyle || existingRoot) {
    const otherVersion = existingAttr || readDiagVersion(existingRoot) || null;
    return { version: otherVersion };
  }

  doc.documentElement?.setAttribute?.(SUITE_INSTANCE_ATTR, String(ownVersion || 'unknown'));
  return null;
}

export function showDuplicateInstanceWarning(
  { ownVersion = 'unknown', otherVersion = null, aborted = true } = {},
  doc = typeof document !== 'undefined' ? document : null
) {
  try {
    console.warn(
      `[Toppreise-Suite] Duplicate instance detected (own=v${ownVersion}, other=${otherVersion ? `v${otherVersion}` : 'unknown'}, aborted=${aborted}). Disable one script in your userscript manager.`
    );
  } catch {}

  if (!doc || typeof doc.createElement !== 'function') return null;
  const existing = typeof doc.getElementById === 'function' ? doc.getElementById(DUP_BANNER_ID) : null;
  if (existing) return existing;

  const mount = doc.body || doc.documentElement;
  if (!mount || typeof mount.appendChild !== 'function') return null;

  const banner = doc.createElement('div');
  banner.id = DUP_BANNER_ID;
  banner.setAttribute('role', 'alert');
  banner.setAttribute('data-tp-duplicate-aborted', aborted ? 'true' : 'false');
  banner.style.cssText = [
    'position: fixed',
    'top: 12px',
    'right: 12px',
    'z-index: 2147483647',
    'max-width: 420px',
    'padding: 12px 14px',
    'border-radius: 10px',
    'background: #451a03',
    'color: #fef3c7',
    'border: 1px solid #f59e0b',
    'box-shadow: 0 10px 28px rgba(0,0,0,0.35)',
    'font: 600 13px/1.4 system-ui, -apple-system, sans-serif',
    'display: flex',
    'align-items: flex-start',
    'gap: 10px'
  ].join('; ');

  const textWrap = doc.createElement('div');
  textWrap.style.cssText = 'flex: 1; min-width: 0;';

  const title = doc.createElement('strong');
  title.textContent = '⚠️ Toppreise Suite läuft doppelt';

  const detail = doc.createElement('div');
  detail.style.cssText = 'font-weight: 400; margin-top: 4px;';
  if (aborted) {
    detail.textContent = otherVersion
      ? `Bereits aktiv: v${otherVersion} · Nicht gestartet: v${ownVersion}. Bitte eine Version im Userscript-Manager deaktivieren und Seite neu laden.`
      : `Bereits eine andere Instanz aktiv · Nicht gestartet: v${ownVersion}. Bitte eine Version im Userscript-Manager deaktivieren und Seite neu laden.`;
  } else {
    detail.textContent = otherVersion
      ? `Konflikt mit zweiter Instanz (v${otherVersion}) während v${ownVersion} läuft. Bitte eine Version im Userscript-Manager deaktivieren und Seite neu laden.`
      : `Zweite Instanz auf dieser Seite erkannt während v${ownVersion} läuft. Bitte eine Version im Userscript-Manager deaktivieren und Seite neu laden.`;
  }

  textWrap.appendChild(title);
  textWrap.appendChild(detail);

  const closeBtn = doc.createElement('button');
  closeBtn.type = 'button';
  closeBtn.setAttribute('aria-label', 'Warnung schliessen');
  closeBtn.textContent = '✕';
  closeBtn.style.cssText = [
    'background: transparent',
    'border: none',
    'color: #fde68a',
    'cursor: pointer',
    'font-size: 14px',
    'line-height: 1',
    'padding: 2px 4px',
    'flex-shrink: 0'
  ].join('; ');
  closeBtn.addEventListener('click', () => {
    try { banner.remove(); } catch {}
  });

  banner.appendChild(textWrap);
  banner.appendChild(closeBtn);
  mount.appendChild(banner);
  return banner;
}

export function watchForLateDuplicateInstance(
  { ownVersion = 'unknown', diagVersion = 'dev', expectedStyles = null } = {},
  doc = typeof document !== 'undefined' ? document : null
) {
  if (!doc || typeof MutationObserver === 'undefined') return () => {};

  let triggered = false;
  const observers = [];

  const disconnectAll = () => {
    for (const obs of observers) {
      try { obs.disconnect(); } catch {}
    }
    observers.length = 0;
  };

  const trigger = otherVersion => {
    if (triggered) return;
    triggered = true;
    disconnectAll();
    showDuplicateInstanceWarning({
      ownVersion,
      otherVersion: otherVersion || null,
      aborted: false
    }, doc);
  };

  const rootEl = typeof doc.getElementById === 'function' ? doc.getElementById(ROOT_EL_ID) : null;
  if (rootEl) {
    const rootObs = new MutationObserver(() => {
      const ver = readDiagVersion(rootEl);
      if (ver && ver !== diagVersion && ver !== ownVersion) {
        trigger(ver);
      }
    });
    rootObs.observe(rootEl, { attributes: true, attributeFilter: ['data-tp-diag'] });
    observers.push(rootObs);
  }

  const styleEl = typeof doc.getElementById === 'function' ? doc.getElementById(STYLE_EL_ID) : null;
  if (styleEl && typeof expectedStyles === 'string') {
    const styleObs = new MutationObserver(() => {
      if (styleEl.textContent !== expectedStyles) {
        const ver = readDiagVersion(doc.getElementById(ROOT_EL_ID));
        trigger(ver && ver !== diagVersion && ver !== ownVersion ? ver : null);
      }
    });
    styleObs.observe(styleEl, { childList: true, characterData: true, subtree: true });
    observers.push(styleObs);
  }

  return disconnectAll;
}
