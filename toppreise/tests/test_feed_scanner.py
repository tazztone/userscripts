import re
from pathlib import Path

from playwright.sync_api import Page, expect

from conftest import seed_verified_deal, mock_pricechart, drop_store_filter, open_filter_popover, open_settings



def test_competing_reference_price_resolves_to_verified_low(page: Page):
    """
    Validates that the userscript extracts the canonical price (CHF 37.95) correctly
    and ignores competing reference prices (CHF 47.82), resolving to a verified
    'Allzeit-Tiefstpreis' state instead of a markup 'Aufschlag' state.
    (Single color language: color = badge-% heat, text = kind.)
    """
    drop_store_filter(page)
    # Wait for initial render
    page.wait_for_selector('.badge-dif')

    card = page.locator('#card-competing-reference')
    badge = card.locator('.badge-dif')

    # It starts as unchecked
    assert badge.is_visible()

    mock_pricechart(page, {'1003795': (37.95, 55.00)})

    # Click to verify
    badge.click()

    # Wait for the emerald halo to be applied
    page.wait_for_selector("#card-competing-reference .tp-deal-alltime-low")

    # Should not have the not-low class
    assert "tp-deal-not-low" not in badge.get_attribute("class")

    # No blend (no median/series): ribbon keeps the preserved site-% with provenance label
    title = badge.get_attribute("title") or ""
    assert "Tiefstpreis bestätigt" in title
    assert "[Klicken: erneut prüfen]" in title




def test_exact_cent_boundary_badge_states(page: Page):
    """
    Validates that the userscript accurately distinguishes between new-low, at-low, and above-low
    based strictly on integer cents, not floating point tolerances.
    """

    # We will test this by evaluating the renderCardEffects logic or directly checking DOM after mocking
    # Mode stays OFF (default) so the card stays in the DOM and we can inspect its badge properties

    cases = [
        # currentPrice, title hint string, expected_class, not_expected_class
        (37.94, '[Klicken: erneut prüfen]', 'tp-deal-alltime-low', 'tp-deal-not-low'), # new low
        (37.95, '[Klicken: erneut prüfen]', 'tp-deal-alltime-low', 'tp-deal-not-low'), # at low
        (37.96, '⚠️ Kein Tiefstpreis (+0% Aufschlag)', 'tp-deal-not-low', 'tp-deal-alltime-low'), # above low
        (38.00, '⚠️ Kein Tiefstpreis (+0% Aufschlag)', 'tp-deal-not-low', 'tp-deal-alltime-low'), # above low
        (37.9500001, '[Klicken: erneut prüfen]', 'tp-deal-alltime-low', 'tp-deal-not-low'), # at low normalized
    ]

    for (curr_price, title_match, expected_class, unexpected_class) in cases:
        page.evaluate("""(price) => {
            const card = document.getElementById('card-competing-reference');
            // Overwrite price container
            const pEl = card.querySelector('.Plugin_PriceInformation .Plugin_Price');
            pEl.textContent = price;
        }""", curr_price)
        # Seed a cached history where tiefstpreis = 37.95 (Python-side `<`, not `<=`: 37.95 is at-low, not new-low)
        seed_verified_deal(page, '1003795', {'tiefstpreis': 37.95, 'hoechstpreis': 55.00, 'medianPrice': 45.00, 'previousLow': 47.82, 'isNewAllTimeLow': curr_price < 37.95, 'dataPointCount': 10})

        # Wait for badge render
        page.wait_for_selector('#card-competing-reference .badge-dif', state='attached', timeout=5000)
        badge = page.locator('#card-competing-reference .badge-dif')

        # Verify classes
        badge_class = badge.get_attribute("class") or ""
        assert expected_class in badge_class, f"Expected {expected_class} but got {badge_class} for price {curr_price}"
        assert unexpected_class not in badge_class, f"Did not expect {unexpected_class} but got it for price {curr_price}"

        # Verify title string logic
        title = badge.get_attribute("title") or ""
        assert title_match in title, f"Expected {title_match} in {title} for price {curr_price}"



def test_price_alarm_automation(page: Page):
    # Auto-submit is opt-in (default false): enable it, reset the load-time
    # fill pass, then drive the modal deterministically.
    page.evaluate("() => { window.ToppreiseSuite.updateConfig('ALARM_ENABLED', true); window.ToppreiseSuite.updateConfig('ALARM_AUTO_SUBMIT', true); }")
    page.evaluate("""() => {
      delete document.querySelector('.Plugin_NewInfoMailForm').dataset.tpAlarmProcessed;
      delete document.querySelector('.Plugin_NewInfoMailForm').dataset.tpAlarmState;
      document.querySelector('#mock-alarm-dialog').style.display = 'block';
      window.ToppreiseSuite?.processPriceAlarmModal?.();
    }""")
    page.wait_for_function("() => document.querySelector('#f_NewInfoMailForm_priceFrom')?.value === '600.00'")

    price_val = page.locator('#f_NewInfoMailForm_priceFrom').input_value()
    # 60% of CHF 1000.00 = 600.00
    assert price_val == '600.00'

    # Submit timer (300ms) ticks the terms box then clicks submit
    page.wait_for_function("() => document.querySelector('#mock-alarm-dialog')?.getAttribute('data-submitted') === 'true'")
    assert page.locator('#im_nimf_prtrm').is_checked()
    assert page.locator('#mock-alarm-dialog').get_attribute('data-submitted') == 'true'

    # Grace period before closing (800ms after submit)
    page.wait_for_function("() => document.querySelector('#mock-alarm-dialog')?.getAttribute('data-dialog-closed') === 'true'")
    assert page.locator('#mock-alarm-dialog').get_attribute('data-dialog-closed') == 'true'
    assert not page.locator('#mock-alarm-dialog').is_visible()
    assert page.evaluate("() => window.ToppreiseSuite.lastToast()") == "🔔 Preisalarm gesetzt: CHF 600.00 (2 Jahre)"


def test_alarm_bell_three_states_and_cog(page: Page):
    bells = page.locator('.Plugin_NewInfoMailButton a.f_showNewInfoMailFormDialog')
    assert bells.count() == 2
    bell = page.locator('#mock-alarm-bell')
    # Default config (enabled + fill-only): fill state, live numbers in title
    for i in range(2):
        assert bells.nth(i).get_attribute('data-tp-alarm-state') == 'fill'
    assert 'tp-alarm-fill' in (bell.get_attribute('class') or '')
    assert '60%' in (bell.get_attribute('title') or '')
    cogs = page.locator('.Plugin_NewInfoMailButton .tp-alarm-cog')
    assert cogs.count() == 2

    # Cog opens settings scrolled to the Preisalarm section
    cogs.first.click()
    page.wait_for_selector('#tp-root >> #tp-settings-dialog', state='visible')
    assert page.locator('#tp-root >> #tp-section-alarm').is_visible()

    # Auto, fill-only and off states repaint live via updateConfig (no reload)
    page.evaluate("() => window.ToppreiseSuite.updateConfig('ALARM_AUTO_SUBMIT', true)")
    for i in range(2):
        assert bells.nth(i).get_attribute('data-tp-alarm-state') == 'auto'
    page.evaluate("() => window.ToppreiseSuite.updateConfig('ALARM_AUTO_SUBMIT', false)")
    for i in range(2):
        assert bells.nth(i).get_attribute('data-tp-alarm-state') == 'fill'
    page.evaluate("() => window.ToppreiseSuite.updateConfig('ALARM_ENABLED', false)")
    for i in range(2):
        assert bells.nth(i).get_attribute('data-tp-alarm-state') == 'off'
    page.evaluate("() => { window.ToppreiseSuite.updateConfig('ALARM_ENABLED', true); window.ToppreiseSuite.updateConfig('ALARM_AUTO_SUBMIT', false); }")
    for i in range(2):
        assert bells.nth(i).get_attribute('data-tp-alarm-state') == 'fill'

def test_alarm_bell_ajax_injected(page: Page):
    # Bell injected after load (offer tabs / AJAX content) is painted via the
    # main observer within one debounce window; body-level insertion mirrors
    # the fixture containers. Fixture already provides 2 bells + 2 cogs.
    # Auto-submit is opt-in (default fill): enable it so the injected bell paints auto.
    page.evaluate("() => window.ToppreiseSuite.updateConfig('ALARM_AUTO_SUBMIT', true)")
    page.evaluate("""() => {
        document.body.insertAdjacentHTML('beforeend',
            '<div data-context-hash="mock3" data-ajax-url="/plugins/infomails/NewInfoMailButton" data-prod-id="797573" data-templ="btn" class="Plugin_NewInfoMailButton hoverBox">' +
            '<a href="/neue-infomail?im_nimf_pid=797573" rel="nofollow noindex" class="f_showNewInfoMailFormDialog d-inline-block" title="Preisalarm"><i class="TPIcons-alarm">🔔</i></a></div>');
    }""")
    page.wait_for_function("() => document.querySelectorAll('.Plugin_NewInfoMailButton a.f_showNewInfoMailFormDialog')[2]?.getAttribute('data-tp-alarm-state') === 'auto'")
    bells = page.locator('.Plugin_NewInfoMailButton a.f_showNewInfoMailFormDialog')
    assert bells.count() == 3
    assert bells.nth(2).get_attribute('data-tp-alarm-state') == 'auto'
    assert page.locator('.Plugin_NewInfoMailButton .tp-alarm-cog').count() == 3

def test_alarm_cog_stays_single_when_site_inserts_nodes(page: Page):
    # Site re-render wedging a node between bell and cog (plus a stray
    # duplicate) must not stack a second cog: one per bell, parked
    # directly after it.
    page.evaluate("""() => {
      const bell = document.querySelector('#mock-alarm-bell');
      bell.insertAdjacentHTML('afterend', '<span id="tp-test-intruder">🔍</span><button type="button" class="tp-alarm-cog">⚙</button>');
      window.ToppreiseSuite.updateConfig('ALARM_AUTO_SUBMIT', false);
      window.ToppreiseSuite.updateConfig('ALARM_AUTO_SUBMIT', true);
    }""")
    container = page.locator('#Plugin_NewInfoMailButton_mock')
    assert container.locator('.tp-alarm-cog').count() == 1
    assert page.evaluate("() => document.querySelector('#mock-alarm-bell').nextElementSibling.classList.contains('tp-alarm-cog')")
    assert page.locator('#tp-test-intruder').count() == 1

def test_card_alarm_bell_rendering_and_interaction(page: Page):
    # Cards without a native bell (like feed cards) should render .tp-card-alarm-btn
    card_btn = page.locator('#card-cheapest .tp-card-alarm-btn')
    assert card_btn.count() == 1
    assert '🔔' in card_btn.inner_text()
    assert card_btn.get_attribute('data-tp-alarm-state') in ['fill', 'auto', 'off']

    # Hover over card makes the button interactive (opacity > 0, pointer-events: auto)
    page.hover('#card-cheapest')
    assert card_btn.is_visible()

    # Positioned inline to the right of price digits (saves vertical space)
    pos = page.evaluate("""() => {
        const bell = document.querySelector('#card-cheapest .tp-card-alarm-btn');
        const price = document.querySelector('#card-cheapest .Plugin_Price');
        return { bellLeft: bell.getBoundingClientRect().left, priceRight: price.getBoundingClientRect().right };
    }""")
    assert pos['bellLeft'] >= pos['priceRight'] - 4

    # Card bell group includes settings cog next to the bell
    cog_btn = page.locator('#card-cheapest .tp-card-alarm-group .tp-alarm-cog')
    assert cog_btn.count() == 1
    assert '⚙' in cog_btn.inner_text()

    # Clicking it triggers openPriceAlarmForProduct and opens the dialog
    card_btn.click()
    page.wait_for_selector('#mock-alarm-dialog', state='visible')
    assert page.locator('#mock-alarm-dialog').is_visible()


def test_card_alarm_fetches_fallback_dialog_and_sanitizes(page: Page):
    """Without a native bell/dialog, the card bell fetches button + form,
    imports them inertly, and fills the target price through the modal pass."""
    fixtures = Path(__file__).resolve().parent / 'fixtures'
    button_html = (fixtures / 'mock_new_info_mail_button.html').read_text(encoding='utf-8')
    form_html = (fixtures / 'mock_new_info_mail_form.html').read_text(encoding='utf-8')
    initial_bells = page.locator('.Plugin_NewInfoMailButton').count()

    page.evaluate("() => document.querySelector('#mock-alarm-dialog')?.remove()")
    page.evaluate("""({ buttonHtml, formHtml }) => {
        window.__alarmRequests = [];
        const origFetch = window.fetch;
        window.fetch = async (url, opts) => {
            const target = String(url);
            window.__alarmRequests.push(target);
            if (target.includes('/plugins/infomails/NewInfoMailButton')) {
                return { ok: true, status: 200, text: async () => buttonHtml };
            }
            if (target.includes('/plugins/infomails/NewInfoMailForm')) {
                return { ok: true, status: 200, text: async () => formHtml };
            }
            return origFetch(url, opts);
        };
    }""", {'buttonHtml': button_html, 'formHtml': form_html})

    # DOM click: this test targets handler wiring, not pointer geometry.
    page.evaluate("() => document.querySelector('#card-cheapest .tp-card-alarm-btn').click()")

    dialog = page.locator('.AbstractDialog_NewInfoMailFormDialog:not(#mock-alarm-dialog)')
    # The shell is an out-of-flow container (zero own box); the fixed modal
    # child is what becomes visible.
    dialog.locator('.modal-content').wait_for(state='visible')

    # The modal pass filled the fetched form (60% of CHF 1000.00).
    page.wait_for_function("() => document.querySelector('#f_NewInfoMailForm_priceFrom')?.value === '600.00'")
    assert dialog.locator('#f_NewInfoMailForm_priceFrom').input_value() == '600.00'
    assert dialog.locator('input[name="im_nimf_du"]').input_value() == '730'

    # Form request: expected endpoint, dialog context hash + language.
    form_requests = [u for u in page.evaluate("() => window.__alarmRequests") if '/NewInfoMailForm' in u]
    assert form_requests
    assert all('im_nimf_ch=123456' in u for u in form_requests)
    assert all('lang=de' in u for u in form_requests)
    assert all('im_nimf_pid=797571' in u for u in form_requests)

    # No executable or unsafe imported content survived (scripts inside
    # <template> content included).
    leaks = page.evaluate("""() => {
        const dialog = document.querySelector('.AbstractDialog_NewInfoMailFormDialog:not(#mock-alarm-dialog)');
        const attrs = [...dialog.querySelectorAll('*')].flatMap(el => [...el.attributes]);
        const templateContent = [...dialog.querySelectorAll('template')]
            .flatMap(t => [...t.content.querySelectorAll('*')]);
        const templateAttrs = templateContent.flatMap(el => [...el.attributes]);
        const unsafe = /^(javascript|vbscript|data):/i;
        return {
            scripts: dialog.querySelectorAll('script').length,
            templateScripts: templateContent.filter(el => el.tagName === 'SCRIPT').length,
            handlers: attrs.filter(a => a.name.toLowerCase().startsWith('on')).length,
            templateHandlers: templateAttrs.filter(a => a.name.toLowerCase().startsWith('on')).length,
            unsafeUrls: attrs.filter(a => unsafe.test(String(a.value).replace(/[\\u0000-\\u001F\\u007F\\s]/g, ''))).length,
            templateUnsafeUrls: templateAttrs.filter(a => unsafe.test(String(a.value).trim())).length
        };
    }""")
    assert leaks == {
        'scripts': 0, 'templateScripts': 0,
        'handlers': 0, 'templateHandlers': 0,
        'unsafeUrls': 0, 'templateUnsafeUrls': 0
    }
    assert page.evaluate("() => window.__tpSanitizeLeak") is None
    assert page.evaluate("() => window.__tpFormScriptRan") is None
    assert page.evaluate("() => window.__tpOnError") is None
    assert page.evaluate("() => window.__tpTemplateScriptRan") is None
    assert page.evaluate("() => window.__tpTemplateOnError") is None

    # Close button dismisses the materialized dialog, and no synthetic
    # trigger wrapper was left in the page.
    page.evaluate("() => document.querySelector('.AbstractDialog_NewInfoMailFormDialog:not(#mock-alarm-dialog) .AbstractDialog_CloseButton').click()")
    dialog.wait_for(state='detached')
    assert page.locator('.Plugin_NewInfoMailButton').count() == initial_bells


def test_alarm_fill_clamps_corrupt_config(page: Page):
    # Fill-only mode: no auto-submit timers, deterministic asserts
    page.evaluate("() => window.ToppreiseSuite.updateConfig('ALARM_AUTO_SUBMIT', false)")

    # Fill-only leaves the terms checkbox for manual review
    page.evaluate("""() => {
      const form = document.querySelector('#mock-alarm-dialog .Plugin_NewInfoMailForm');
      delete form.dataset.tpAlarmProcessed;
      delete form.dataset.tpAlarmState;
      form.querySelector('#im_nimf_prtrm').checked = false;
      window.ToppreiseSuite.processPriceAlarmModal();
    }""")
    assert not page.locator('#im_nimf_prtrm').is_checked()

    # NaN percent falls back to 60%: 60% of CHF 1000 = 600.00
    page.evaluate("""() => {
      window.ToppreiseSuite.updateConfig('ALARM_TARGET_PERCENT', NaN);
      const form = document.querySelector('#mock-alarm-dialog .Plugin_NewInfoMailForm');
      delete form.dataset.tpAlarmProcessed;
      delete form.dataset.tpAlarmState;
      form.querySelector('#f_NewInfoMailForm_priceFrom').value = '';
      window.ToppreiseSuite.processPriceAlarmModal();
    }""")
    assert page.locator('#f_NewInfoMailForm_priceFrom').input_value() == '600.00'

    # 500% clamps to 99% (990.00); unknown duration falls back to 730
    page.evaluate("""() => {
      window.ToppreiseSuite.updateConfig('ALARM_TARGET_PERCENT', 5.0);
      window.ToppreiseSuite.updateConfig('ALARM_DURATION_DAYS', '999');
      const form = document.querySelector('#mock-alarm-dialog .Plugin_NewInfoMailForm');
      delete form.dataset.tpAlarmProcessed;
      delete form.dataset.tpAlarmState;
      window.ToppreiseSuite.processPriceAlarmModal();
    }""")
    assert page.locator('#f_NewInfoMailForm_priceFrom').input_value() == '990.00'
    assert page.locator('#mock-alarm-dialog input[name="im_nimf_du"]').input_value() == '730'


def test_alarm_missing_price_retries(page: Page):
    page.evaluate("""() => {
      const form = document.querySelector('#mock-alarm-dialog .Plugin_NewInfoMailForm');
      delete form.dataset.tpAlarmProcessed;
      delete form.dataset.tpAlarmState;
      form.querySelector('.shippingPrice .Plugin_Price').textContent = '';
      form.querySelector('#f_NewInfoMailForm_priceFrom').value = '';
      document.querySelector('#mock-alarm-dialog').style.display = 'block';
      window.ToppreiseSuite.processPriceAlarmModal();
    }""")
    form = page.locator('#mock-alarm-dialog .Plugin_NewInfoMailForm')
    assert form.get_attribute('data-tp-alarm-processed') is None
    assert page.locator('#f_NewInfoMailForm_priceFrom').input_value() == ''

    page.evaluate("""() => {
      const form = document.querySelector('#mock-alarm-dialog .Plugin_NewInfoMailForm');
      delete form.dataset.tpAlarmState;
      form.querySelector('.shippingPrice .Plugin_Price').textContent = '1000.00';
      window.ToppreiseSuite.processPriceAlarmModal();
    }""")
    assert page.locator('#f_NewInfoMailForm_priceFrom').input_value() == '600.00'
    assert form.get_attribute('data-tp-alarm-processed') == 'true'



def test_real_deal_on_demand_check_and_badges(page: Page):
    mock_pricechart(page, {'797571': (1800, 2400), '797573': (10, 25)})

    # 1. On Card 1 (RTX 4090, 1800.00 CHF): click on-demand Differenz badge
    page.wait_for_selector('#card-cheapest .badge-dif.tp-deal-badge-interactive')
    page.click('#card-cheapest .badge-dif')

    # Verify badge transforms into Allzeit-Tiefstpreis with halo and a number:
    # Vortief-Abstand when known, else the preserved site-% (never a glyph)
    page.wait_for_selector('#card-cheapest .badge-dif.tp-deal-alltime-low')
    badge1 = page.locator('#card-cheapest .badge-dif.tp-deal-alltime-low')
    assert 'Tiefstpreis' in (badge1.text_content() or '')
    assert '-67%' in (badge1.text_content() or '')
    assert 'Tiefstpreis bestätigt' in (badge1.get_attribute('title') or '')
    assert not page.locator('#card-cheapest .tp-card-historical-price').is_visible()

    # 2. On Card 3 (Silikon Case, 15.00 CHF): click on-demand Differenz badge
    page.wait_for_selector('#card-negative .badge-dif.tp-deal-badge-interactive')
    page.click('#card-negative .badge-dif')

    # Verify badge transforms into a neutral Non-Tiefstpreis state with markup % and struck-through fake discount
    page.wait_for_selector('#card-negative .badge-dif.tp-deal-not-low')
    badge3 = page.locator('#card-negative .badge-dif.tp-deal-not-low')
    assert '+50%' in (badge3.text_content() or '')
    assert '-35%' in (badge3.text_content() or '')

    # Verify separated Tiefstpreis subtitle below current price
    page.wait_for_selector('#card-negative .tp-card-historical-price')
    hist_price3 = page.locator('#card-negative .tp-card-historical-price')
    assert 'Tiefstpreis: CHF 10.00' in (hist_price3.text_content() or '')



def test_mode_sorts_deals_first_markups_stay_visible(page: Page):
    """💎 sorts only: enabling it sorts qualifying Tiefstpreise first while
    verified markups stay visible last with a truthful Aufschlag badge —
    zero display:none on them, no separate strictness toggle needed."""
    # Seed stats directly: card 1 (797571) qualifies with full stats,
    # card 3 (797573) has minimal above-low stats (tiefstpreis 10 < price 15).
    page.evaluate("""() => {
        const full = {
            tiefstpreis: 1800, hoechstpreis: 2600, medianPrice: 2400,
            previousLow: 2200, isNewAllTimeLow: true, realDiscountVsPrevLow: 18,
            dataPointCount: 10, time: Date.now()
        };
        localStorage.setItem('tp_hist_v1_797571', JSON.stringify(full));
        if (window.ToppreiseSuite?.memoryCache) window.ToppreiseSuite.memoryCache.set(window.ToppreiseSuite.statsKey('797571'), full);
        const minimal = { tiefstpreis: 10, time: Date.now() };
        localStorage.setItem('tp_hist_v1_797573', JSON.stringify(minimal));
        if (window.ToppreiseSuite?.memoryCache) window.ToppreiseSuite.memoryCache.set(window.ToppreiseSuite.statsKey('797573'), minimal);
        window.ToppreiseSuite.processListings();
    }""")

    # Outside the mode both cards stay visible with truthful badges
    assert page.locator('#card-cheapest').is_visible()
    assert page.locator('#card-negative').is_visible()

    # Enable Tiefstpreise mode: deals sort first, verified markups stay visible last.
    page.evaluate("""() => {
        window.ToppreiseSuite.saveConfigKey('BESTPREISE_MODE_ACTIVE', true);
        window.ToppreiseSuite.processListings();
    }""")

    # Card 1 (qualifying Tiefstpreis) sorts first with record badge + heat
    # (single color language: color = badge-% heat, text = kind).
    assert page.locator('#card-cheapest').is_visible()
    page.wait_for_selector('#card-cheapest .badge-dif.tp-deal-new-record')
    assert 'tp-heat-blend' in (page.locator('#card-cheapest').get_attribute('class') or '')
    first_id = page.evaluate("() => Array.from(document.querySelectorAll('.Plugin_Product')).filter(c => c.offsetParent !== null)[0].id")
    assert first_id == 'card-cheapest'

    # Card 3 (verified markup) stays visible last with truthful Aufschlag badge, never display:none.
    badge3 = page.locator('#card-negative .badge-dif.tp-deal-not-low')
    assert '+50%' in (badge3.text_content() or '')
    assert 'Aufschlag' in (badge3.text_content() or '')
    assert page.locator('#card-negative').is_visible()
    assert page.evaluate("() => window.getComputedStyle(document.querySelector('#card-negative')).display") != 'none'

    # Peek covers real removals: a negative term hides the card, the 3-click cycle previews each state.
    page.evaluate("() => { window.ToppreiseSuite.updateConfig('FILTER_NEG_ENABLED', true); window.ToppreiseSuite.updateConfig('FILTER_NEG_MODE', 'hide'); window.ToppreiseSuite.updateConfig('NEGATIVE_TERMS', 'Silikon'); }")
    page.wait_for_selector('#card-negative.tp-negative-filtered', state='attached')
    assert not page.locator('#card-negative').is_visible()
    page.click('#tp-bar-filter-btn')
    mode_btn = page.locator('select[data-mode-key="FILTER_NEG_MODE"]')
    assert mode_btn.count() == 1
    assert mode_btn.input_value() == 'hide'
    mode_btn.select_option('highlight')
    assert mode_btn.input_value() == 'highlight'
    page.wait_for_selector('#card-negative.tp-highlighted', state='attached')
    assert page.locator('#card-negative').is_visible()
    mode_btn.select_option('off')
    assert mode_btn.input_value() == 'off'
    page.wait_for_selector('#card-negative:not(.tp-negative-filtered)', state='visible')
    assert page.locator('#card-negative').is_visible()
    mode_btn.select_option('dim')
    assert mode_btn.input_value() == 'dim'
    page.wait_for_selector('#card-negative.tp-dimmed', state='attached')
    assert page.locator('#card-negative').is_visible()
    assert page.evaluate("() => window.ToppreiseSuite.isCardFilteredOut(document.querySelector('#card-negative'), null, { forScan: true })") is False
    mode_btn.select_option('hide')
    assert mode_btn.input_value() == 'hide'
    page.wait_for_selector('#card-negative.tp-negative-filtered', state='attached')
    assert not page.locator('#card-negative').is_visible()
    page.evaluate("() => { window.ToppreiseSuite.updateConfig('NEGATIVE_TERMS', ''); window.ToppreiseSuite.updateConfig('FILTER_NEG_MODE', 'hide'); }")


def test_mode_sorts_excluded_fallbacks_by_badge_pct(page: Page):
    """Dimmed fallback-tiefs keep badge-% rank: the -63% card sorts before
    the -23% card with Fallback-Tiefs filtering on (dim verdict, paint only)."""
    drop_store_filter(page)
    # Two thin-history fallbacks (no blend: dataPointCount 3 < minPoints):
    # card-expensive (CHF 1250) drops ~63% vs previous low 3378,
    # card-negative (CHF 15) drops ~23% vs previous low 19.5.
    seed_verified_deal(page, '797572', {'tiefstpreis': 1300, 'previousLow': 3378, 'dataPointCount': 3})
    seed_verified_deal(page, '797573', {'tiefstpreis': 20, 'previousLow': 19.5, 'dataPointCount': 3}, clear=False)
    page.evaluate("""() => {
        window.ToppreiseSuite.saveConfigKey('BESTPREISE_MODE_ACTIVE', true);
        window.ToppreiseSuite.saveConfigKey('BESTPREISE_INCLUDE_VORTIEF', false);
        window.ToppreiseSuite.processListings();
    }""")
    first_id = page.evaluate("() => Array.from(document.querySelectorAll('.Plugin_Product')).filter(c => c.offsetParent !== null)[0].id")
    assert first_id == 'card-expensive'



def test_real_deal_not_low_tooltip_is_trimmed(page: Page):
    mock_pricechart(page, {'797571': (1800, 2400), '797573': (10, 25)})

    # Check Card 1
    page.wait_for_selector('#card-cheapest .badge-dif')
    page.click('#card-cheapest .badge-dif')
    page.wait_for_selector('#card-cheapest .badge-dif.tp-deal-alltime-low')

    badge1 = page.locator('#card-cheapest .badge-dif.tp-deal-alltime-low')
    title1 = badge1.get_attribute('title') or ''
    assert 'Tiefstpreis bestätigt' in title1
    assert '[Klicken: erneut prüfen]' in title1

    # Check Card 3
    page.wait_for_selector('#card-negative .badge-dif')
    page.click('#card-negative .badge-dif')
    page.wait_for_selector('#card-negative .badge-dif.tp-deal-not-low')

    badge3 = page.locator('#card-negative .badge-dif.tp-deal-not-low')
    title3 = badge3.get_attribute('title') or ''
    # Trimmed tooltip: status + hint only (markup on badge, historic low on pill)
    assert '⚠️ Kein Tiefstpreis (+50% Aufschlag)' in title3
    assert '[Klicken zum Aktualisieren]' in title3



def test_real_deal_dom_memoization_and_cache_pruning(page: Page):
    # Test cache pruning in localStorage
    page.evaluate('''() => {
        const now = Date.now();
        const staleTime = now - (15 * 24 * 3600 * 1000); // 15 days ago (expired)
        const freshTime = now - (1 * 3600 * 1000);       // 1 hour ago (fresh)
        localStorage.setItem('tp_hist_v1_stale999', JSON.stringify({ tiefstpreis: 50, hoechstpreis: 100, time: staleTime }));
            if(window.ToppreiseSuite?.memoryCache) window.ToppreiseSuite.memoryCache.set(window.ToppreiseSuite.statsKey('stale999'), JSON.parse(localStorage.getItem('tp_hist_v1_stale999')));
        localStorage.setItem('tp_hist_v1_fresh999', JSON.stringify({ tiefstpreis: 80, hoechstpreis: 120, time: freshTime }));
            if(window.ToppreiseSuite?.memoryCache) window.ToppreiseSuite.memoryCache.set(window.ToppreiseSuite.statsKey('fresh999'), JSON.parse(localStorage.getItem('tp_hist_v1_fresh999')));
    }''')

    mock_pricechart(page, {'797571': 1800})

    page.wait_for_selector('#card-cheapest .badge-dif')
    page.click('#card-cheapest .badge-dif')
    page.wait_for_selector('#card-cheapest .badge-dif.tp-deal-alltime-low')

    # Stale item should be pruned, fresh item preserved
    stale_exists = page.evaluate("() => localStorage.getItem('tp_hist_v1_stale999') !== null")
    fresh_exists = page.evaluate("() => localStorage.getItem('tp_hist_v1_fresh999') !== null")
    assert not stale_exists
    assert fresh_exists



def test_real_deal_neutral_heatmap_on_markup(page: Page):
    # Blind heatmap: unchecked cards heat by site-% (same inset wash as
    # verified %). Card 1 (-67%) and card 3 (-35%).
    card1 = page.locator('#card-cheapest')
    card3 = page.locator('#card-negative')
    assert 'tp-heat-blend' in (card1.get_attribute('class') or '')
    assert 'tp-heat-blend' in (card3.get_attribute('class') or '')
    assert 'tp-is-unverified' not in (card1.get_attribute('class') or '')
    assert 'tp-is-unverified' not in (card3.get_attribute('class') or '')
    assert 'tp-is-unverified' in (card1.locator('.badge-dif').get_attribute('class') or '')
    assert 'tp-is-unverified' in (card3.locator('.badge-dif').get_attribute('class') or '')

    mock_pricechart(page, {'797571': 1800, '797573': 10})

    # Check card 1 (verified all-time low, no median) -> heats by the badge %
    # (-67% Differenz): dumb heatmap paints whatever the badge % says.
    page.click('#card-cheapest .badge-dif')
    page.wait_for_selector('#card-cheapest .badge-dif.tp-deal-alltime-low')
    assert 'tp-heat-blend' in (card1.get_attribute('class') or '')
    assert 'tp-is-verified' in (card1.get_attribute('class') or '')
    assert 'tp-is-verified' in (card1.locator('.badge-dif').get_attribute('class') or '')

    # Check card 3 (non-bestpreis, 15 CHF vs 10 CHF low, no median) -> NO heatmap:
    # a verified +50% markup stays neutral gray (no deal, no color); the +50%
    # badge text carries the markup signal instead.
    page.click('#card-negative .badge-dif')
    page.wait_for_selector('#card-negative .badge-dif.tp-deal-not-low')
    assert 'tp-heat-blend' not in (card3.get_attribute('class') or '')
    assert card3.locator('.badge-dif').evaluate('el => el.style.getPropertyValue("background")') == ''
    assert 'tp-is-verified' in (card3.get_attribute('class') or '')
    assert 'tp-is-verified' in (card3.locator('.badge-dif').get_attribute('class') or '')



def test_real_deal_batch_check_button_counter_and_run(page: Page):
    cta = page.locator('#tp-floating-check-cta')
    cta_main = page.locator('#tp-floating-check-main')
    assert cta.is_visible()

    # In mock_toppreise.html, 3 cards have >= 30% discount (-67%, -35%, -50%)
    assert '💰 3 verifizieren' in (cta_main.text_content() or '')

    # Mock routes (every mock card at 500.00: helper 404s unlisted pids, old mock fulfilled all)
    mock_pricechart(page, {'797571': 500, '797572': 500, '797573': 500, '797574': 500, '797575': 500, '1003795': 500})

    # 1. Checking one card individually reduces the batch count from (3) to (2)
    page.click('#card-cheapest .badge-dif')
    page.wait_for_selector('#card-cheapest .badge-dif.tp-deal-not-low')
    assert '💰 2 verifizieren' in (cta_main.text_content() or '')

    # 2. Clicking the floating CTA runs the batch check for remaining cards
    page.click('#tp-floating-check-btn')
    page.wait_for_selector('#card-negative .badge-dif.tp-deal-alltime-low')
    page.wait_for_selector('#card-iphone .badge-dif.tp-deal-not-low')

    # Once finished, nothing is left to check and the CTA stays visible dimmed (never hides)
    page.wait_for_selector('#tp-floating-check-cta.tp-empty')
    assert cta.is_visible()
    assert '💰 0 verifizieren' in (cta_main.text_content() or '')



def test_check_deals_skips_ignored_invisible_products(page: Page):
    cta = page.locator('#tp-floating-check-cta')
    cta_main = page.locator('#tp-floating-check-main')
    # Hide-pin: CTA counts below assume Verbergen removal, not Dimmen
    page.evaluate("() => { window.ToppreiseSuite.updateConfig('FILTER_NEG_ENABLED', true); window.ToppreiseSuite.updateConfig('FILTER_NEG_MODE', 'hide'); }")
    assert cta.is_visible()

    # In mock_toppreise.html without filters, 3 cards qualify (-67%, -35%, -50%)
    # card-competing-reference has Aufschlag +26%, so it is not counted
    assert '💰 3 verifizieren' in (cta_main.text_content() or '')

    # 1. Filter out card-negative (-35%) using negative keyword (input lives in the popover)
    open_filter_popover(page)
    page.fill('#tp-inline-negative-input', 'Silikon')
    page.wait_for_selector('#card-negative.tp-negative-filtered', state='attached')

    # Count should immediately drop from 3 to 2 because card-negative is now an ignored invisible product
    assert '💰 2 verifizieren' in (cta_main.text_content() or '')

    # 2. Filter out card-iphone (-50%) with a second negative keyword
    page.fill('#tp-inline-negative-input', 'Silikon, iPhone')
    page.dispatch_event('#tp-inline-negative-input', 'input')
    page.wait_for_selector('#card-iphone.tp-negative-filtered', state='attached')

    # Count drops to 1 (only card-cheapest -67% remains visible)
    assert '💰 1 verifizieren' in (cta_main.text_content() or '')

    # Track network requests for pricechart
    requested_pids = []
    def handle_pricechart(route):
        post_data = route.request.post_data or ''
        import json as _json
        import time as _time
        import urllib.parse
        parsed = urllib.parse.parse_qs(post_data)
        pid = parsed.get('pcspagdpi', [''])[0]
        requested_pids.append(pid)
        # Live shape: POST returns the JSON series pair (verifies in either
        # price basis), GET the HTML modal fallback. Flat at 500: the
        # 1800-CHF card stays a +260% severe markup (tp-deal-not-low).
        if route.request.method == 'POST':
            _now = int(_time.time() * 1000)
            _series = [[_now - (9 - i) * 86400 * 1000, 500.00] for i in range(10)]
            route.fulfill(status=200, headers={'access-control-allow-origin': '*'}, content_type='application/json', body=_json.dumps([_series, _series]))
        else:
            route.fulfill(
                status=200,
                headers={'access-control-allow-origin': '*'},
                content_type='text/html',
                body='<div class="PriceChartLegend"><div class="title">Tiefstpreis</div><div class="Plugin_Price">500.00</div></div>'
            )
    page.route('**/plugins/product/pricechart*', handle_pricechart)

    # 3. Click floating CTA -> should only scan card-cheapest (pid 797571), NOT the ignored cards
    page.click('#tp-floating-check-btn')
    page.wait_for_selector('#card-cheapest .badge-dif.tp-deal-not-low')
    page.wait_for_selector('#tp-floating-check-cta.tp-empty')

    # Verify only card-cheapest (797571) was requested
    assert '797571' in requested_pids
    assert '797573' not in requested_pids  # card-negative (Silikon) must NOT be checked
    assert '797574' not in requested_pids  # card-iphone (iPhone) must NOT be checked

    # Now unchecked deals is 0, so the CTA stays visible dimmed (never hides)
    assert cta.is_visible()
    assert '💰 0 verifizieren' in (cta_main.text_content() or '')

    # 4. Triggering a check with 0 visible deals left must toast and terminate cleanly (no hang)
    page.evaluate("() => window.ToppreiseSuite.startBatchCheck()")
    page.wait_for_function("() => Boolean(window.ToppreiseSuite.lastToast())")
    assert cta.is_visible()

    # 5. The 3-click cycle previews the ignored products: Normal shows them plain,
    # Dimmen shows them as dimmed scan targets (counted again -> CTA back to 2),
    # Verbergen removes them again.
    page.evaluate("() => window.ToppreiseSuite.updateConfig('FILTER_NEG_MODE', 'hide')")
    page.click('#tp-bar-filter-btn')
    mode_btn = page.locator('select[data-mode-key="FILTER_NEG_MODE"]')
    assert mode_btn.count() == 1
    assert mode_btn.input_value() == 'hide'
    mode_btn.select_option('highlight')
    assert mode_btn.input_value() == 'highlight'
    page.wait_for_selector('#card-negative.tp-highlighted', state='attached')
    assert page.locator('#card-negative').is_visible()
    assert page.locator('#card-iphone').is_visible()
    mode_btn.select_option('off')
    assert mode_btn.input_value() == 'off'
    page.wait_for_selector('#card-negative:not(.tp-negative-filtered)', state='visible')
    assert page.locator('#card-negative').is_visible()
    assert page.locator('#card-iphone').is_visible()
    mode_btn.select_option('dim')
    assert mode_btn.input_value() == 'dim'
    page.wait_for_selector('#card-negative.tp-dimmed', state='attached')
    assert page.locator('#card-negative').is_visible()
    assert page.locator('#card-iphone').is_visible()
    assert page.evaluate("() => window.ToppreiseSuite.isCardFilteredOut(document.querySelector('#card-negative'), null, { forScan: true })") is False
    assert cta.is_visible()
    assert '💰 2 verifizieren' in (cta_main.text_content() or '')
    mode_btn.select_option('hide')
    assert mode_btn.input_value() == 'hide'
    page.wait_for_selector('#card-negative.tp-negative-filtered', state='attached')
    assert not page.locator('#card-negative').is_visible()



def test_product_detail_page_deal_badge(page: Page):
    # Live shape: the detail flow POSTs (pid in body, not URL) then GETs.
    # POST history declines 700 -> 350.90 so the analysis carries the peak
    # context (title 'CHF 700.00'); GET is the HTML modal fallback.
    import json as _json
    import time as _time
    _now = int(_time.time() * 1000)
    _day = 86400 * 1000
    _hist = [[_now - (9 - i) * _day, 700.00] for i in range(9)] + [[_now, 350.90]]
    def _handle_detail(route):
        if route.request.method == 'POST':
            route.fulfill(status=200, headers={'access-control-allow-origin': '*'}, content_type='application/json', body=_json.dumps([_hist, _hist]))
        else:
            route.fulfill(status=200, headers={'access-control-allow-origin': '*'}, content_type='text/html', body='<div class="PriceChartLegend"><div class="col-4"><div class="title">Tiefstpreis</div><div class="Plugin_Price">350.90</div></div><div class="col-4"><div class="title">Höchstpreis</div><div class="Plugin_Price">700.00</div></div></div>')
    page.route('**/plugins/product/pricechart*', _handle_detail)

    # Setup detail page DOM structure
    page.evaluate('''() => {
        document.body.innerHTML = `
          <div class="Plugin_ProductHeading">
            <h1>SHARP 55HR7265E <a href="/plugins/product/pricechart?p_pc_pid=840582">Preischart</a></h1>
          </div>
          <div class="shippingPrice"><div class="Plugin_Price">350.90</div></div>
          <div class="productPrice"><div class="Plugin_Price">350.90</div></div>
        `;
        window.ToppreiseSuite?.processProductDetailPage?.();
    }''')

    page.wait_for_selector('#tp-detail-subline.tp-is-record-low')
    subline = page.locator('#tp-detail-subline')
    assert 'Vor-Tief' in (subline.text_content() or '')
    assert '700.00' in (subline.text_content() or '')
    assert page.locator('#tp-detail-deal-badge').count() == 0




def test_product_detail_page_negative_cache_no_recursion(page: Page):
    # Mock route to return an error/empty response representing no data
    page.route('**/plugins/product/pricechart*', lambda route: route.fulfill(
        status=200,
        headers={'access-control-allow-origin': '*'},
        content_type='text/html',
        body='<div class="empty-chart">Keine Daten</div>'
    ))

    # Setup detail page DOM structure
    page.evaluate('''() => {
        document.body.innerHTML = `
          <div class="Plugin_ProductHeading">
            <h1>SHARP 55HR7265E <a href="/plugins/product/pricechart?p_pc_pid=840582">Preischart</a></h1>
          </div>
          <div class="shippingPrice"><div class="Plugin_Price">350.90</div></div>
          <div class="productPrice"><div class="Plugin_Price">350.90</div></div>
        `;
        // Inject a spy onto the recursive function to ensure it doesn't infinite loop
        window.processDetailCalls = 0;
        const originalProcess = window.ToppreiseSuite.processProductDetailPage;
        window.ToppreiseSuite.processProductDetailPage = async function() {
            window.processDetailCalls++;
            return await originalProcess.apply(this, arguments);
        };

        // Let's call it. It should fetch data, set negative cache, and NOT recurse again.
        window.ToppreiseSuite.processProductDetailPage();
    }''')

    # Wait for active fetch to set negative cache (memoryCache/IDB or localStorage)
    page.wait_for_function(
        """() => {
            const k = window.ToppreiseSuite.statsKey('840582');
            const mem = window.ToppreiseSuite.memoryCache?.get(k);
            if (mem && mem.unavailable) return true;
            return (localStorage.getItem(k) || '').includes('unavailable');
        }""",
        timeout=15000
    )

    # Check cache and recursion count
    calls = page.evaluate('window.processDetailCalls')
    assert calls == 1, f"Expected 1 call, but got {calls} indicating recursion"

    is_neg_cached = page.evaluate("""() => {
        const k = window.ToppreiseSuite.statsKey('840582');
        const mem = window.ToppreiseSuite.memoryCache?.get(k);
        if (mem && mem.unavailable) return true;
        return (localStorage.getItem(k) || '').includes('unavailable');
    }""")
    assert is_neg_cached

    # Assert no deal badge was added
    assert page.locator('#tp-detail-deal-badge').count() == 0



def test_real_world_toppreise_pricechart_html_parsing(page: Page):
    # Real HTML layout directly from Toppreise.ch pricechart endpoint
    real_toppreise_html = '''
    <div id="Plugin_PriceChart_121918" data-product-id="845299" class="Plugin_PriceChart Plugin_PriceChart_Fullview">
      <div class="PriceChartLegend d-block col-12 text-center">
        <div class="row align-items-center">
          <div class="col-4 col-md-3">
            <div class="row p-2">
              <div class="title col-12">aktueller Toppreis</div>
              <div class="col-12 pt-2">
                <div class="row">
                  <span class="chartProductPrice col-12 col-lg p-0">
                    <div id="Plugin_PriceInformation_216829" class="Plugin_PriceInformation">
                      <div class="priceContainer unrelatedprice">
                        <div class="Plugin_Price "> 79.45 </div>
                      </div>
                    </div>
                  </span>
                </div>
              </div>
            </div>
          </div>
          <div class="col-4 col-md-3">
            <div class="row p-2">
              <div class="title col-12">Tiefstpreis</div>
              <div class="col-12 pt-2">
                <div class="row">
                  <div class="chartProductPrice col-12 col-lg p-0">
                    <div id="Plugin_PriceInformation_216829" class="Plugin_PriceInformation">
                      <div class="priceContainer unrelatedprice">
                        <div class="Plugin_Price "> 79.45 </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
          <div class="col-4 col-md-3">
            <div class="row p-2">
              <div class="title col-12">Höchstpreis</div>
              <div class="col-12 pt-2">
                <div class="row">
                  <div class="chartProductPrice col-12 col-lg p-0">
                    <div id="Plugin_PriceInformation_216829" class="Plugin_PriceInformation">
                      <div class="priceContainer unrelatedprice">
                        <div class="Plugin_Price "> 172.00 </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
    '''
    page.route('**/plugins/product/pricechart*', lambda route: route.fulfill(
        status=200,
        headers={'access-control-allow-origin': '*'},
        content_type='text/html',
        body=real_toppreise_html
    ))
    # HTML carries no price basis: the shipping slot refuses it, so verify in
    # product mode (POST HTML never parses as JSON; GET fallback parses this layout).
    page.evaluate("() => { document.body.classList.remove('showshippingprice'); document.body.classList.add('showproductprice'); }")
    # Click Differenz badge on card-cheapest (price 1800 CHF vs Tiefstpreis 79.45 CHF -> +2166% markup)
    page.click('#card-cheapest .badge-dif')

    # Expect badge to be created with markup badge, NOT 'Nicht verfügbar'
    page.wait_for_selector('#card-cheapest .badge-dif.tp-deal-not-low', timeout=3000)
    badge = page.locator('#card-cheapest .badge-dif.tp-deal-not-low')
    assert '+2166%' in (badge.text_content() or '')

    # card-negative has product id 797573, price 15 CHF -> let's make mock match 15.00
    real_negative_html = real_toppreise_html.replace('79.45', '15.00')
    def handle_pricechart(route):
        post_data = route.request.post_data or ''
        if '797573' in post_data or 'p_pc_pid=797573' in route.request.url:
            route.fulfill(status=200, headers={'access-control-allow-origin': '*'}, content_type='text/html', body=real_negative_html)
        else:
            route.fulfill(status=200, headers={'access-control-allow-origin': '*'}, content_type='text/html', body=real_toppreise_html)
    page.route('**/plugins/product/pricechart*', handle_pricechart)
    page.click('#card-negative .badge-dif')
    page.wait_for_selector('#card-negative .badge-dif.tp-deal-alltime-low', timeout=3000)
    neg_badge = page.locator('#card-negative .badge-dif.tp-deal-alltime-low')
    # Verified badge prints the number (Vortief-Abstand, else preserved site-%); tooltip carries provenance
    assert 'Tiefstpreis' in (neg_badge.text_content() or '')
    assert '-35%' in (neg_badge.text_content() or '')
    assert 'Tiefstpreis bestätigt' in (neg_badge.get_attribute('title') or '')



def test_category_page_single_card_on_demand_check_renders_percentage_and_halo(page: Page):
    # Mock price chart series for product 797571
    # Card price is 1800.00. Set historical prices with median 2400.00, previous low 2100.00
    page.evaluate('''() => {
        // Bare product-shape series only verifies in the product slot: the
        // shipping slot refuses it (basis guard), so check in product mode.
        document.body.className = 'color_bg Page_Browsing showproductprice';
        document.body.setAttribute('data-current_url', '/produktsuche/TV-Video/TV-Geraete-Zubehoer/TV-Geraete-c986');
        document.querySelectorAll('.badge-dif').forEach(b => b.remove());

        // Mock window.fetch to return a new record low price chart for product 797571
        const origFetch = window.fetch;
        window.fetch = async function(url, opts) {
            if (typeof url === 'string' && url.includes('pricechart')) {
                const now = Date.now();
                const day = 86400 * 1000;
                // Historical points well above 1800
                const points = [
                    [now - 300 * day, 2600.00],
                    [now - 200 * day, 2500.00],
                    [now - 150 * day, 2400.00],
                    [now - 100 * day, 2300.00],
                    [now - 50 * day, 2100.00],
                    [now - 5 * day, 1800.00]
                ];
                return {
                    ok: true,
                    status: 200,
                    headers: new Headers({ 'content-type': 'application/json' }),
                    json: async () => points,
                    text: async () => JSON.stringify(points)
                };
            }
            return origFetch.apply(this, arguments);
        };

        window.ToppreiseSuite?.processListings?.();
    }''')
    page.wait_for_selector('#card-cheapest .badge-dif.tp-deal-badge-interactive', state='visible', timeout=5000)

    card = page.locator('#card-cheapest')
    badge = card.locator('.badge-dif.tp-deal-badge-interactive')
    assert badge.is_visible()

    # Click badge to trigger on-demand check
    badge.click()
    page.wait_for_selector('#card-cheapest .badge-dif.tp-deal-new-record, #card-cheapest .badge-dif.tp-deal-alltime-low', state='attached', timeout=5000)

    # Badge transforms to Real Deal percentage with halo ring
    assert badge.locator('.tp-deal-new-record, .tp-deal-alltime-low').count() > 0 or 'tp-deal-new-record' in (badge.get_attribute('class') or '') or 'tp-deal-alltime-low' in (badge.get_attribute('class') or '')
    badge_text = badge.inner_text()
    assert '%' in badge_text or 'Tiefstpreis' in badge_text

    # Historical subline is rendered
    hist = card.locator('.tp-card-historical-price')
    assert hist.is_visible()



def test_category_page_batch_check_scans_visible_cards(page: Page):
    # Setup mock for all products
    page.evaluate('''() => {
        // Bare product-shape series only verifies in the product slot (see above).
        document.body.className = 'color_bg Page_Browsing showproductprice';
        document.body.setAttribute('data-current_url', '/produktsuche/TV-Video/TV-Geraete-Zubehoer/TV-Geraete-c986');
        window.localStorage.clear();
        document.querySelectorAll('.badge-dif').forEach(b => b.remove());

        const now = Date.now();
        const day = 86400 * 1000;
        window.fetch = async function(url, opts) {
            if (typeof url === 'string' && url.includes('pricechart')) {
                const points = [
                    [now - 200 * day, 500.00],
                    [now - 150 * day, 480.00],
                    [now - 100 * day, 450.00],
                    [now - 50 * day, 400.00],
                    [now - 2 * day, 350.00]
                ];
                return {
                    ok: true,
                    status: 200,
                    headers: new Headers({ 'content-type': 'application/json' }),
                    json: async () => points,
                    text: async () => JSON.stringify(points)
                };
            }
            return { ok: false, status: 404, headers: new Headers(), json: async () => null, text: async () => '', clone() { return this; } };
        };

        window.ToppreiseSuite?.processListings?.();
    }''')
    page.wait_for_selector('#tp-floating-check-cta', state='visible', timeout=5000)

    cta = page.locator('#tp-floating-check-cta')
    assert cta.is_visible()
    initial_text = page.locator('#tp-floating-check-main').inner_text()
    assert 'verifizieren' in initial_text

    # Click floating CTA check button
    page.click('#tp-floating-check-btn')
    page.locator('.badge-dif.tp-deal-alltime-low, .badge-dif.tp-deal-new-record, .badge-dif.tp-deal-not-low').first.wait_for(state='visible')



def test_batch_check_cleans_up_loading_badge_on_fetch_failure(page: Page):
    # Setup mock where fetch fails with 404 for pricechart
    page.evaluate('''() => {
        document.body.className = 'color_bg Page_Browsing showproductprice';
        document.body.setAttribute('data-current_url', '/produktsuche/TV-Video/TV-Geraete-Zubehoer/TV-Geraete-c986');
        window.localStorage.clear();
        document.querySelectorAll('.badge-dif').forEach(b => b.remove());

        window.fetch = async function(url, opts) {
            return { ok: false, status: 404, headers: new Headers(), json: async () => null, text: async () => '', clone() { return this; } };
        };

        window.ToppreiseSuite?.processListings?.();
    }''')
    page.wait_for_selector('#tp-floating-check-cta', state='visible', timeout=5000)

    # Click floating CTA check button
    page.click('#tp-floating-check-btn')

    # Wait for scanner to finish (CTA loses .tp-scanning)
    page.wait_for_selector('#tp-floating-check-cta:not(.tp-scanning)', state='attached', timeout=5000)
    # Verify no cards remain stuck in tp-deal-loading
    assert page.locator('.badge-dif.tp-deal-loading').count() == 0



def test_sparkline_renders_with_cached_timeseries(page: Page):
    # Enable sparklines for testing
    page.evaluate("""() => {
        window.ToppreiseSuite.CONFIG.ENABLE_SPARKLINES = true;
    }""")
    # Inject cached price stats with timeSeries into localStorage
    seed_verified_deal(page, '797571', {'tiefstpreis': 1800.0, 'hoechstpreis': 2200.0, 'aktuellerToppreis': 1800.0, 'timeSeries': [[1672531199, 2200.0], [1675209599, 2000.0], [1677628799, 1800.0]]})

    # Verify sparkline SVG is rendered on card-cheapest
    sparkline = page.locator('#card-cheapest .tp-sparkline')
    assert sparkline.is_visible()

    polyline = page.locator('#card-cheapest .tp-sparkline polyline')
    assert polyline.count() == 1
    # Single neutral color regardless of direction (#3b82f6)
    stroke = polyline.get_attribute('stroke')
    assert stroke == '#3b82f6'



def test_sparkline_not_rendered_without_timeseries(page: Page):
    page.evaluate("""() => {
        localStorage.removeItem('tp_hist_v1_797572');
        window.ToppreiseSuite?.processListings?.();
    }""")
    assert page.locator('#card-expensive .tp-sparkline').count() == 0



def test_sparkline_trending_up_renders_single_color(page: Page):
    page.evaluate("() => { window.ToppreiseSuite.CONFIG.ENABLE_SPARKLINES = true; }")
    drop_store_filter(page)
    seed_verified_deal(page, '797572', {'tiefstpreis': 900.0, 'hoechstpreis': 1200.0, 'aktuellerToppreis': 1100.0, 'timeSeries': [[1672531199, 900.0], [1675209599, 1000.0], [1677628799, 1100.0]]})

    sparkline = page.locator('#card-expensive .tp-sparkline')
    assert sparkline.is_visible()

    polyline = page.locator('#card-expensive .tp-sparkline polyline')
    stroke = polyline.get_attribute('stroke')
    # Same single color when price rises (#3b82f6)
    assert stroke == '#3b82f6'



def test_sparkline_handles_edge_cases(page: Page):
    # Enable sparklines for testing
    page.evaluate("""() => {
        window.ToppreiseSuite.CONFIG.ENABLE_SPARKLINES = true;
    }""")

    # 1 data point only -> not enough for a trend line, no sparkline rendered
    page.evaluate("""() => {
        const stats = {
            tiefstpreis: 1800.0,
            hoechstpreis: 2200.0,
            timeSeries: [[1672531199, 1800.0]],
            time: Date.now()
        };
        localStorage.setItem('tp_hist_v1_797571', JSON.stringify(stats)); if(window.ToppreiseSuite?.memoryCache) window.ToppreiseSuite.memoryCache.set(window.ToppreiseSuite.statsKey('797571'), stats);
        window.ToppreiseSuite?.processListings?.();
    }""")
    assert page.locator('#card-cheapest .tp-sparkline').count() == 0

    # Flat price trend (equal start and end) -> same single color
    page.evaluate("""() => {
        const stats = {
            tiefstpreis: 1800.0,
            hoechstpreis: 1800.0,
            timeSeries: [[1672531199, 1800.0], [1675209599, 1800.0]],
            time: Date.now()
        };
        localStorage.setItem('tp_hist_v1_797571', JSON.stringify(stats)); if(window.ToppreiseSuite?.memoryCache) window.ToppreiseSuite.memoryCache.set(window.ToppreiseSuite.statsKey('797571'), stats);
        window.ToppreiseSuite?.processListings?.();
    }""")
    sparkline = page.locator('#card-cheapest .tp-sparkline')
    assert sparkline.is_visible()
    polyline = page.locator('#card-cheapest .tp-sparkline polyline')
    assert polyline.get_attribute('stroke') == '#3b82f6'

    # Disabled by default -> sparklines not rendered even if data exists
    page.evaluate("""() => {
        window.ToppreiseSuite.CONFIG.ENABLE_SPARKLINES = false;
        window.ToppreiseSuite?.processListings?.();
    }""")
    assert page.locator('#card-cheapest .tp-sparkline').count() == 0


def test_sparkline_click_opens_discord_style_chart(page: Page):
    page.evaluate("""() => {
        window.ToppreiseSuite.CONFIG.ENABLE_SPARKLINES = true;
        const stats = {
            tiefstpreis: 1800.0,
            hoechstpreis: 2200.0,
            aktuellerToppreis: 1800.0,
            timeSeries: [[1672531199, 2200.0], [1675209599, 2000.0], [1677628799, 1800.0]],
            time: Date.now()
        };
        localStorage.setItem('tp_hist_v1_797571', JSON.stringify(stats)); if(window.ToppreiseSuite?.memoryCache) window.ToppreiseSuite.memoryCache.set(window.ToppreiseSuite.statsKey('797571'), stats);
        window.ToppreiseSuite?.processListings?.();
    }""")
    page.locator('#card-cheapest .tp-sparkline-container').click()
    popout = page.locator('#tp-sparkline-popout')
    assert popout.is_visible()
    # Discord-identical chart: light card, axes grid, endpoint dot
    assert popout.locator('svg rect').get_attribute('fill') == '#f1f5f9'
    assert popout.locator('svg line').count() >= 2
    assert popout.locator('svg circle').count() == 1
    page.keyboard.press('Escape')
    assert popout.count() == 0



def test_negative_caching_and_manual_click_override(page: Page):
    # Set negative cache for card-cheapest (product 797571)
    page.evaluate("""() => {
        localStorage.setItem('tp_hist_v1_797571', JSON.stringify({ unavailable: true, time: Date.now() }));
            if(window.ToppreiseSuite?.memoryCache) window.ToppreiseSuite.memoryCache.set(window.ToppreiseSuite.statsKey('797571'), JSON.parse(localStorage.getItem('tp_hist_v1_797571')));
    }""")

    # Batch check ignores negatively cached card
    cached = page.evaluate("() => window.ToppreiseSuite?.CONFIG ? localStorage.getItem('tp_hist_v1_797571') : null")
    assert 'unavailable' in (cached or '')

    # Manual click bypasses negative cache and fetches fresh stats. Live shape:
    # POST returns the JSON series pair, GET the HTML modal fallback.
    import json as _json
    import time as _time
    _now = int(_time.time() * 1000)
    _series = [[_now - (9 - i) * 86400 * 1000, 1800.00] for i in range(10)]
    def _handle_neg(route):
        if route.request.method == 'POST':
            route.fulfill(status=200, headers={'access-control-allow-origin': '*'}, content_type='application/json', body=_json.dumps([_series, _series]))
        else:
            route.fulfill(status=200, headers={'access-control-allow-origin': '*'}, content_type='text/html', body='<div class="PriceChartLegend"><div class="title">Tiefstpreis</div><div class="Plugin_Price">1800.00</div></div>')
    # POST carries the pid in the body, not the URL: match broadly (only this card is checked).
    page.route('**/plugins/product/pricechart*', _handle_neg)
    page.click('#card-cheapest .badge-dif')
    page.wait_for_selector('#card-cheapest .badge-dif.tp-deal-alltime-low')
    badge = page.locator('#card-cheapest .badge-dif.tp-deal-alltime-low')
    # Verified badge prints the number (Vortief-Abstand, else preserved site-%); tooltip carries provenance
    assert 'Tiefstpreis' in (badge.text_content() or '')
    assert '-67%' in (badge.text_content() or '')
    assert 'Tiefstpreis bestätigt' in (badge.get_attribute('title') or '')



def test_real_deal_record_low_with_previous_low_subline(page: Page):
    # Enable sparklines
    page.evaluate("""() => {
        window.ToppreiseSuite.CONFIG.ENABLE_SPARKLINES = true;
    }""")

    # Product 797571 (current price 1800.00 CHF) had a previous low of 2200.00 CHF before dropping to 1800.00 CHF
    def handle_pricechart_post(route):
        if route.request.method == 'POST':
            # Return 2-series JSON with historical points: 2500 -> 2200 -> 1800 (current)
            series_data = [
                [[1672531199000, 2500.0], [1675209599000, 2200.0], [1677628799000, 1800.0]],
                [[1672531199000, 2500.0], [1675209599000, 2200.0], [1677628799000, 1800.0]]
            ]
            route.fulfill(
                status=200,
                headers={'access-control-allow-origin': '*'},
                content_type='application/json',
                body=json.dumps(series_data)
            )
        else:
            route.fallback()

    import json
    page.route('**/plugins/product/pricechart*', handle_pricechart_post)

    # Click Differenz badge on card-cheapest (1800.00 CHF)
    page.click('#card-cheapest .badge-dif')

    # Wait for all-time low badge
    page.wait_for_selector('#card-cheapest .badge-dif.tp-deal-alltime-low')
    badge = page.locator('#card-cheapest .badge-dif.tp-deal-alltime-low')
    title = badge.get_attribute('title') or ''
    # Vortief-Abstand on the ribbon (3 points: no blend); provenance in the title
    assert 'Tiefstpreis bestätigt' in title
    assert '-18% vs. vorheriges Tief (CHF 2200.00)' in title

    # Verify record-low subline is displayed
    page.wait_for_selector('#card-cheapest .tp-card-historical-price.tp-is-record-low')
    subline = page.locator('#card-cheapest .tp-card-historical-price.tp-is-record-low')
    assert '📉 CHF 2200.00 (-18%)' in (subline.text_content() or '')

    # Verify sparkline is rendered immediately from POST response
    sparkline = page.locator('#card-cheapest .tp-sparkline')
    assert sparkline.is_visible()



def test_gewichtete_differenz_computation_and_weights(page: Page):
    # Test 1: New Record Low (50/50 default weight)
    # dMedian = 40%, dRecord = 20% -> blend = 0.5*40 + 0.5*20 = 30%
    score_res = page.evaluate("""() => {
        const stats = {
            tiefstpreis: 1500,
            hoechstpreis: 2500,
            medianPrice: 2500,
            previousLow: 1875,
            isNewAllTimeLow: true,
            realDiscountVsPrevLow: 20,
            dataPointCount: 10
        };
        window.ToppreiseSuite.CONFIG.BESTPREISE_WEIGHT_RECORD = 0.50;
        return window.ToppreiseSuite.computeDealScore(stats, 1500);
    }""")
    assert score_res['weightedDiff'] == 30
    assert score_res['dMedian'] == 40
    assert score_res['dRecord'] == 20
    assert score_res['isNewRecord'] is True

    # Test 2: Matching All-Time Low (dRecord = 0%)
    # dMedian = 30%, dRecord = 0% -> blend = 0.5*30 + 0 = 15%
    match_res = page.evaluate("""() => {
        const stats = {
            tiefstpreis: 1000,
            hoechstpreis: 1600,
            medianPrice: 1428,
            isNewAllTimeLow: false,
            dataPointCount: 8
        };
        window.ToppreiseSuite.CONFIG.BESTPREISE_WEIGHT_RECORD = 0.50;
        return window.ToppreiseSuite.computeDealScore(stats, 1000);
    }""")
    assert match_res['weightedDiff'] == 15
    assert match_res['dMedian'] == 30
    assert match_res['dRecord'] == 0
    assert match_res['isNewRecord'] is False

    # Test 3: Weight Slider Effect (100% Record Weight vs 100% Median Weight)
    weight_res = page.evaluate("""() => {
        const stats = {
            tiefstpreis: 1000,
            hoechstpreis: 2000,
            medianPrice: 2000,
            previousLow: 1250,
            isNewAllTimeLow: true,
            dataPointCount: 10
        };
        // dMedian = 50%, dRecord = 20%
        window.ToppreiseSuite.CONFIG.BESTPREISE_WEIGHT_RECORD = 1.0;
        const pureRecord = window.ToppreiseSuite.computeDealScore(stats, 1000).weightedDiff;

        window.ToppreiseSuite.CONFIG.BESTPREISE_WEIGHT_RECORD = 0.0;
        const pureMedian = window.ToppreiseSuite.computeDealScore(stats, 1000).weightedDiff;

        return { pureRecord, pureMedian };
    }""")
    assert weight_res['pureRecord'] == 20
    assert weight_res['pureMedian'] == 50

    # Test 4: Exclusion: Non-bestpreis
    tier3_nonbest = page.evaluate("""() => {
        const stats = {
            tiefstpreis: 1000,
            hoechstpreis: 1600,
            medianPrice: 1400,
            isNewAllTimeLow: false,
            dataPointCount: 8
        };
        return window.ToppreiseSuite.computeDealScore(stats, 1200); // 1200 > 1000 * 1.01
    }""")
    assert tier3_nonbest is None

    # Test 5: Exclusion: Flat price (< 2% variance)
    tier3_flat = page.evaluate("""() => {
        const stats = {
            tiefstpreis: 1000,
            hoechstpreis: 1010,
            isNewAllTimeLow: false,
            dataPointCount: 12
        };
        return window.ToppreiseSuite.computeDealScore(stats, 1000);
    }""")
    assert tier3_flat is None

    # Test 6: Neutral 0% deal (price matches low and median, zero savings, qualified neutral deal)
    zero_score = page.evaluate("""() => {
        const stats = {
            tiefstpreis: 1000,
            hoechstpreis: 1500,
            medianPrice: 1000,
            isNewAllTimeLow: false,
            dataPointCount: 10
        };
        return window.ToppreiseSuite.computeDealScore(stats, 1000);
    }""")
    assert zero_score is not None
    assert zero_score['weightedDiff'] == 0
    assert zero_score['isZeroMargin'] is True



def test_parse_price_normalization(page: Page):
    """
    Validates that the parsePrice function correctly handles varied European and
    international grouping and decimal separator conventions based on the
    digits after the final separator.
    """
    page.evaluate("""() => {
        window.parsePrice = window.ToppreiseSuite.parsePrice;
    }""")

    test_cases = [
        ("1.385.90", 1385.90),
        ("1,385.90", 1385.90),
        ("1.385,90", 1385.90),
        ("1,385,900", 1385900),
        ("1.385.900", 1385900),
        ("1,385", 1385),
        ("1'385.90", 1385.90),
        ("CHF 1'433.00", 1433),
        ("12.-", 12),
        ("Gratis", 0)
    ]

    for input_str, expected in test_cases:
        safe_input = input_str.replace("'", "\\'")
        result = page.evaluate(f"() => window.parsePrice('{safe_input}')")
        assert result == expected, f"Expected parsePrice('{input_str}') to be {expected}, but got {result}"


def test_outlier_spike_rejection(page: Page):
    # Product: Smartphone normal price ~CHF 1200
    # Vendor glitch: 1-day CHF 15 spike on Day 3
    # Genuine new all-time low drop: CHF 999 on Day 10
    analysis = page.evaluate("""() => {
        const now = Date.now();
        const dayMs = 86400 * 1000;
        const series = [
            [now - 10 * dayMs, 1300],
            [now - 9 * dayMs, 1250],
            [now - 7 * dayMs, 1200],
            [now - 6 * dayMs, 15],   // 1-day glitch anomaly
            [now - 5 * dayMs, 1200],
            [now - 4 * dayMs, 1180],
            [now - 3 * dayMs, 1150],
            [now - 2 * dayMs, 1100],
            [now - 1 * dayMs, 1050],
            [now, 999]              // Current authentic record low
        ];
        return window.ToppreiseSuite.analyzePriceTimeSeries(series, 999);
    }""")

    # Outlier CHF 15 should have been sanitized
    assert analysis is not None
    assert len(analysis['filteredOutliers']) == 1
    assert analysis['filteredOutliers'][0]['price'] == 15
    assert analysis['tiefstpreis'] == 999
    assert analysis['previousLow'] == 1050
    assert analysis['isNewAllTimeLow'] is True



def test_rolling_median_time_horizon(page: Page):
    # Product: GPU launched 2 years ago at CHF 2000, sold for ~CHF 800 in last 6 months
    res = page.evaluate("""() => {
        const now = Date.now();
        const dayMs = 86400 * 1000;
        const series = [
            [now - 700 * dayMs, 2200],
            [now - 650 * dayMs, 2100],
            [now - 600 * dayMs, 2000],
            [now - 550 * dayMs, 1900],
            [now - 500 * dayMs, 1800],
            [now - 450 * dayMs, 1700],
            [now - 400 * dayMs, 1600],
            [now - 350 * dayMs, 1500],
            [now - 120 * dayMs, 850],
            [now - 90 * dayMs, 800],
            [now - 60 * dayMs, 780],
            [now - 30 * dayMs, 750],
            [now, 699]
        ];

        window.ToppreiseSuite.CONFIG.BESTPREISE_MEDIAN_HORIZON_DAYS = 180;
        const stats180d = window.ToppreiseSuite.analyzePriceTimeSeries(series, 699);
        window.ToppreiseSuite.CONFIG.BESTPREISE_MEDIAN_HORIZON_DAYS = 0;
        const statsLifetime = window.ToppreiseSuite.analyzePriceTimeSeries(series, 699);

        return { stats180d, statsLifetime };
    }""")

    # 180d window should only consider points in the last 180 days (around ~780 median)
    assert res['stats180d']['medianPrice'] <= 850
    # Lifetime window includes early launch prices (median = 1600)
    assert res['statsLifetime']['medianPrice'] >= 1500



def test_check_deals_active_in_bestpreise_mode(page: Page):
    # Activate Bestpreise mode
    page.evaluate("""() => {
        window.ToppreiseSuite.CONFIG.BESTPREISE_MODE_ACTIVE = true;
        window.ToppreiseSuite.processListings();
    }""")

    # Floating check CTA should be visible (replaces the old toolbar button)
    cta = page.locator('#tp-floating-check-cta')
    assert cta.is_visible()

    # Threshold input should be visible and interactive on the deal feed
    thresh_input = page.locator('#tp-floating-threshold-input')
    assert thresh_input.is_visible()



def test_unscanned_cards_no_stuck_loading_badge(page: Page):
    # In Bestpreise mode with plain visible cards (no reveal-all class)
    page.evaluate("""() => {
        window.ToppreiseSuite.CONFIG.BESTPREISE_MODE_ACTIVE = true;
        window.ToppreiseSuite.processListings();
    }""")

    # Unscanned card badge must NOT have tp-deal-loading and should show original discount with loupe
    uncached_badge = page.locator('#card-low-offers .badge-dif')
    assert 'tp-deal-loading' not in (uncached_badge.get_attribute('class') or '')
    assert '🔍' in (uncached_badge.text_content() or '')
    # Single check control: badge is focusable, no standalone loupe button
    assert page.locator('#card-low-offers button.tp-loupe').count() == 0
    assert uncached_badge.get_attribute('role') == 'button'
    assert uncached_badge.get_attribute('tabindex') == '0'



def test_scanner_cancellation_during_batch_check(page: Page):
    # Verify cancelBatchDealCheck immediately stops
    res = page.evaluate("""async () => {
        let statusCalls = [];
        const p = window.ToppreiseSuite.runBatchDealCheck(10, null, null, s => statusCalls.push(s));
        // Immediately request cancellation
        window.ToppreiseSuite.cancelBatchDealCheck();
        await p;
        return {
            finished: true
        };
    }""")
    assert res['finished'] is True



def test_batch_check_button_click_when_deals_populated_after_initial_bar_render(page: Page):
    # Regression test for stale closure bug where initial bar creation with 0 deals
    # prevented subsequent batch clicks from running even after deals were discovered.
    cta = page.locator('#tp-floating-check-cta')
    assert cta.is_visible()

    res = page.evaluate("""() => {
        // 1. Force bar recreation with 0 unchecked deals to emulate initial render state
        const oldBar = document.getElementById('tp-suite-filter-bar');
        if (oldBar) oldBar.remove();

        // 2. Clear stats cache for the cards so they are unchecked deals
        window.ToppreiseSuite.clearCardCache();

        // 3. Process listings -> renders bar and populates count
        window.ToppreiseSuite.processListings();

        const main = document.querySelector('#tp-floating-check-main');
        return {
            mainText: main ? main.textContent : ''
        };
    }""")

    assert '💰 3 verifizieren' in res['mainText']

    # Clicking the CTA should immediately start the scan (tp-scanning), NOT bail out
    page.click('#tp-floating-check-btn')
    page.wait_for_function("() => document.querySelector('#tp-floating-check-cta').classList.contains('tp-scanning')")
    
    # Cleanly cancel scan to finish test
    page.evaluate("() => window.ToppreiseSuite.cancelBatchDealCheck()")
    page.wait_for_function("() => !document.querySelector('#tp-floating-check-cta').classList.contains('tp-scanning')")




def test_batch_check_offerless_feed_with_min_offers(page: Page):
    """
    Production /neue-toppreise cards carry NO dealer rows or offer counts
    (extractOfferCount -> 0, pageHasOffers == False), but users can still set
    Min-Angebote >= 1 via the stepper. The batch counter (real pageHasOffers)
    and the scanner predicate (hardcoded pageHasOffers=True in the no-arg
    isCardFilteredOut recompute) must agree, otherwise the button shows
    "N Tiefstpreise prüfen" while the click scans 0 targets and toasts
    "Keine ungeprüften Deals vorhanden".
    """
    # Fresh state: no cached stats, no negative terms, Min=2 like the bug report
    # Min-Angebote row exists and is visible while offer signals are intact
    assert page.evaluate("() => getComputedStyle(document.querySelector('[data-filter-row=\"min\"]')).display") != 'none'
    page.evaluate("""() => {
        Object.keys(localStorage).filter(k => k.startsWith('tp_hist_v1_')).forEach(k => localStorage.removeItem(k));
        window.ToppreiseSuite.memoryCache.clear();
        // Simulate production feed: strip dealer rows + offer count text
        document.querySelectorAll('.Plugin_DealerRelProdPriceInfo, .offersCount').forEach(el => el.remove());
        document.querySelectorAll('a.Plugin_Product, .Plugin_Product').forEach(card => {
            window.ToppreiseSuite.clearCardCache(card);
        });
        window.ToppreiseSuite.updateConfig('NEGATIVE_TERMS', '');
        window.ToppreiseSuite.updateConfig('MIN_OFFERS', 2);
    }""")

    cta_main = page.locator('#tp-floating-check-main')
    # Counter sees 3 unchecked deals (-67%, -35%, -50%) despite Min=2:
    # offer-less feed => pageHasOffers False => no low-offers filtering
    page.wait_for_function("() => document.querySelector('#tp-floating-check-main').textContent.includes('💰 3 verifizieren')")
    # Offer signals stripped above => pageHasOffers False => row stays visible but greys out as inactive
    assert 'tp-row-inactive' in (page.locator('[data-filter-row="min"]').get_attribute('class') or '')
    assert page.locator('[data-filter-row="min"] [data-min-note]').inner_text() == 'inaktiv – keine Angebote auf Seite'

    # The exact predicate the scanner uses (no-arg recompute) must agree
    assert page.evaluate("() => window.ToppreiseSuite.isCardFilteredOut(document.querySelector('#card-cheapest'))") is False

    requested_pids = []
    def handle_pricechart(route):
        post_data = route.request.post_data or ''
        import urllib.parse
        parsed = urllib.parse.parse_qs(post_data)
        pid = parsed.get('pcspagdpi', [''])[0] or route.request.url
        requested_pids.append(pid)
        route.fulfill(
            status=200,
            headers={'access-control-allow-origin': '*'},
            content_type='text/html',
            body='<div class="PriceChartLegend"><div class="title">Tiefstpreis</div><div class="Plugin_Price">500.00</div></div>'
        )
    page.route('**/plugins/product/pricechart*', handle_pricechart)

    page.click('#tp-floating-check-btn')
    page.wait_for_function("() => !document.querySelector('#tp-floating-check-cta').classList.contains('tp-scanning')", timeout=30000)

    # Scanner must have checked the 3 deals, not toasted "Keine ungeprüften"
    assert '797571' in requested_pids
    assert '797573' in requested_pids
    assert '797574' in requested_pids

    page.evaluate("() => window.ToppreiseSuite.updateConfig('MIN_OFFERS', 0)")


def test_weight_switch_moves_blend_ribbon_and_heat(page: Page):
    """The ribbon carries the Gewichtete Differenz (⚖️ + blend): dragging the
    weight slider reprints the ribbon number (heat follows it, so number and
    color agree) while the CHF-anchored subline legs stay put. No kind words, no pill."""
    # Record card with divergent numbers: Rekord -18% vs Ø -25%
    # Blends: 50/50 -> -22%, 100% Ø -> -25%, 100% Rek -> -18%
    page.evaluate("""() => {
        const full = {
            tiefstpreis: 1800, hoechstpreis: 2600, medianPrice: 2400,
            previousLow: 2200, isNewAllTimeLow: true, realDiscountVsPrevLow: 18,
            dataPointCount: 10, time: Date.now()
        };
        localStorage.setItem('tp_hist_v1_797571', JSON.stringify(full));
        if (window.ToppreiseSuite?.memoryCache) window.ToppreiseSuite.memoryCache.set(window.ToppreiseSuite.statsKey('797571'), full);
        window.ToppreiseSuite.saveConfigKey('BESTPREISE_MODE_ACTIVE', true);
        window.ToppreiseSuite.processListings();
    }""")

    badge = page.locator('#card-cheapest .badge-dif')
    subline = page.locator('#card-cheapest .tp-card-historical-price')

    # Default 50/50: blend ribbon (⚖️ -22%) with record heat applied
    page.wait_for_selector('#card-cheapest .badge-dif.tp-deal-new-record')
    assert '-22%' in (badge.text_content() or '')
    assert '⚖️' in (badge.text_content() or '')
    assert 'Rekord' not in (badge.text_content() or '')
    # Subline carries the CHF-anchored split with per-leg %
    assert '📉 CHF 2200.00 (-18%)' in (subline.text_content() or '')
    assert 'CHF 2400.00 (-25%)' in (subline.text_content() or '')

    # Switch to 100% Ø: ribbon moves to the Ø leg, CHF legs stay put
    page.click('#tp-bar-calc-btn')
    page.evaluate("""() => {
        const r = document.querySelector('#tp-bar-weight-range');
        r.value = '0';
        r.dispatchEvent(new Event('input', {bubbles: true}));
        r.dispatchEvent(new Event('change', {bubbles: true}));
    }""")
    page.wait_for_function("() => document.querySelector('#card-cheapest .badge-dif')?.textContent?.includes('-25%')")
    assert '📉 CHF 2200.00 (-18%)' in (subline.text_content() or '')
    # Heat recolor is applied (ribbon carries an inline heat background)
    assert page.evaluate("() => document.querySelector('#card-cheapest .badge-dif').style.background !== ''")

    # Back to 100% Rekord: ribbon returns to the record leg
    page.evaluate("""() => {
        const r = document.querySelector('#tp-bar-weight-range');
        r.value = '100';
        r.dispatchEvent(new Event('input', {bubbles: true}));
        r.dispatchEvent(new Event('change', {bubbles: true}));
    }""")
    page.wait_for_function("() => document.querySelector('#card-cheapest .badge-dif')?.textContent?.includes('-18%')")
    assert 'CHF 2400.00 (-25%)' in (subline.text_content() or '')


def test_dealer_name_on_demand_button_on_feed_card(page: Page):
    """Feed cards carry no dealer rows: a verified card shows a 🏬 button that
    fetches the product page once per pid:mode, then paints 🏬 {dealer} as a
    product-page link. Production hrefs resolve to https; the file:// mock
    needs an absolute href to simulate that."""
    page.evaluate("""() => {
        // Simulate production feed: strip dealer rows + offer count text
        document.querySelectorAll('.Plugin_DealerRelProdPriceInfo, .offersCount').forEach(el => el.remove());
        const card = document.querySelector('#card-cheapest');
        card.setAttribute('href', 'https://www.toppreise.ch/preisvergleich/Grafikkarten/Nvidia-RTX-4090-p797571');
        window.ToppreiseSuite.clearCardCache(card);
    }""")
    mock_pricechart(page, {'797571': 1800})
    product_hits = []
    def handle_product(route):
        product_hits.append(route.request.url)
        route.fulfill(
            status=200,
            headers={'access-control-allow-origin': '*'},
            content_type='text/html',
            body='<div class="Plugin_DealerRelProdPriceInfo"><span class="title">Galaxus</span><div class="shippingPrice"><div class="Plugin_Price">CHF 1800.00</div></div></div>'
        )
    page.route('**/preisvergleich/**', handle_product)

    page.wait_for_selector('#card-cheapest .badge-dif')
    page.click('#card-cheapest .badge-dif')
    page.wait_for_selector('#card-cheapest .badge-dif.tp-deal-alltime-low')

    btn = page.locator('#card-cheapest .tp-dealer-btn')
    assert btn.is_visible()
    assert btn.text_content() == '🏬'
    assert page.locator('#card-cheapest a.tp-dealer-name').count() == 0

    btn.click()
    page.wait_for_selector('#card-cheapest a.tp-dealer-name')
    name = page.locator('#card-cheapest a.tp-dealer-name')
    assert 'Galaxus' in (name.text_content() or '')
    assert '/preisvergleich/' in (name.get_attribute('href') or '')
    # Left of the whole price row: first element inside its container
    assert name.evaluate("el => el.parentElement.firstElementChild === el")

    # A second render pass must not refetch (memory cache per pid:mode)
    page.evaluate("() => window.ToppreiseSuite.processListings()")
    page.evaluate("() => new Promise(r => setTimeout(r, 50))")
    assert len(product_hits) == 1


def test_dealer_name_links_directly_to_shop_offer(page: Page):
    """With .Plugin_Offer blocks on the product page, the dealer name links
    straight to the cheapest shop offer (/ext_de redirect, new tab) instead
    of the product page."""
    page.evaluate("""() => {
        document.querySelectorAll('.Plugin_DealerRelProdPriceInfo, .offersCount').forEach(el => el.remove());
        const card = document.querySelector('#card-cheapest');
        card.setAttribute('href', 'https://www.toppreise.ch/preisvergleich/Grafikkarten/Nvidia-RTX-4090-p797571');
        window.ToppreiseSuite.clearCardCache(card);
    }""")
    mock_pricechart(page, {'797571': 1800})
    page.route('**/preisvergleich/**', lambda route: route.fulfill(
        status=200,
        headers={'access-control-allow-origin': '*'},
        content_type='text/html',
        body='<div class="Plugin_Offer">'
             '<div class="Plugin_ShopLogo"><img alt="Galaxus" title="Galaxus"></div>'
             '<div class="priceContainer shippingPrice"><div class="Plugin_Price">CHF 1800.00</div></div>'
             '<div class="priceContainer productPrice"><div class="Plugin_Price">CHF 1800.00</div></div>'
             '<a href="/ext_de?pid=797571&amp;did=680&amp;oid=542705207">Zum Shop</a>'
             '</div>'
    ))

    page.wait_for_selector('#card-cheapest .badge-dif')
    page.click('#card-cheapest .badge-dif')
    page.wait_for_selector('#card-cheapest .badge-dif.tp-deal-alltime-low')

    page.click('#card-cheapest .tp-dealer-btn')
    page.wait_for_selector('#card-cheapest a.tp-dealer-name')
    name = page.locator('#card-cheapest a.tp-dealer-name')
    assert 'Galaxus' in (name.text_content() or '')
    assert 'ext_de' in (name.get_attribute('href') or '')
    assert name.get_attribute('target') == '_blank'


def test_dealer_autofetch_loads_without_click(page: Page):
    """With DEALER_AUTOFETCH enabled, a verified feed card fetches the dealer
    on render — no 🏬 click needed, exactly one product-page request."""
    product_hits = []
    page.on('request', lambda req: product_hits.append(req.url) if 'preisvergleich' in req.url else None)
    page.evaluate("""() => {
        document.querySelectorAll('.Plugin_DealerRelProdPriceInfo, .offersCount').forEach(el => el.remove());
        const card = document.querySelector('#card-cheapest');
        card.setAttribute('href', 'https://www.toppreise.ch/preisvergleich/Grafikkarten/Nvidia-RTX-4090-p797571');
        window.ToppreiseSuite.clearCardCache(card);
        window.ToppreiseSuite.updateConfig('DEALER_AUTOFETCH', true);
    }""")
    mock_pricechart(page, {'797571': 1800})
    page.route('**/preisvergleich/**', lambda route: route.fulfill(
        status=200,
        headers={'access-control-allow-origin': '*'},
        content_type='text/html',
        body='<div class="Plugin_Offer">'
             '<div class="Plugin_ShopLogo"><img alt="Galaxus" title="Galaxus"></div>'
             '<div class="priceContainer shippingPrice"><div class="Plugin_Price">CHF 1800.00</div></div>'
             '<div class="priceContainer productPrice"><div class="Plugin_Price">CHF 1800.00</div></div>'
             '<a href="/ext_de?pid=797571&amp;did=680&amp;oid=542705207">Zum Shop</a>'
             '</div>'
    ))

    page.wait_for_selector('#card-cheapest .badge-dif')
    page.click('#card-cheapest .badge-dif')
    page.wait_for_selector('#card-cheapest a.tp-dealer-name')
    name = page.locator('#card-cheapest a.tp-dealer-name')
    assert 'Galaxus' in (name.text_content() or '')
    assert 'ext_de' in (name.get_attribute('href') or '')
    assert len(product_hits) == 1


def test_dealer_autofetch_skips_mediocre_deal_and_keeps_button(page: Page):
    """When a verified card's score is below REAL_DEAL_MIN_DISCOUNT, DEALER_AUTOFETCH
    does not auto-request the product page, but the manual 🏬 button remains clickable."""
    product_hits = []
    page.on('request', lambda req: product_hits.append(req.url) if 'preisvergleich' in req.url else None)
    page.evaluate("""() => {
        document.querySelectorAll('.Plugin_DealerRelProdPriceInfo, .offersCount').forEach(el => el.remove());
        const card = document.querySelector('#card-cheapest');
        card.setAttribute('href', 'https://www.toppreise.ch/preisvergleich/Grafikkarten/Nvidia-RTX-4090-p797571');
        const badgeP = card.querySelector('.badge-dif p');
        if (badgeP) badgeP.textContent = '-10%';
        window.ToppreiseSuite.clearCardCache(card);
        window.ToppreiseSuite.updateConfig('DEALER_AUTOFETCH', true);
        window.ToppreiseSuite.updateConfig('REAL_DEAL_MIN_DISCOUNT', 30);
    }""")
    mock_pricechart(page, {'797571': 1800})
    page.route('**/preisvergleich/**', lambda route: route.fulfill(
        status=200,
        headers={'access-control-allow-origin': '*'},
        content_type='text/html',
        body='<div class="Plugin_Offer">'
             '<div class="Plugin_ShopLogo"><img alt="Galaxus" title="Galaxus"></div>'
             '<div class="priceContainer shippingPrice"><div class="Plugin_Price">CHF 1800.00</div></div>'
             '<div class="priceContainer productPrice"><div class="Plugin_Price">CHF 1800.00</div></div>'
             '<a href="/ext_de?pid=797571&amp;did=680&amp;oid=542705207">Zum Shop</a>'
             '</div>'
    ))

    page.wait_for_selector('#card-cheapest .badge-dif')
    page.click('#card-cheapest .badge-dif')
    page.wait_for_selector('#card-cheapest .badge-dif.tp-deal-alltime-low')
    page.wait_for_timeout(300)

    # Below threshold: autofetch skipped
    assert len(product_hits) == 0
    btn = page.locator('#card-cheapest .tp-dealer-btn')
    assert btn.is_visible()
    assert page.locator('#card-cheapest a.tp-dealer-name').count() == 0

    # Manual click still triggers load
    btn.click()
    page.wait_for_selector('#card-cheapest a.tp-dealer-name')
    assert len(product_hits) == 1
    name = page.locator('#card-cheapest a.tp-dealer-name')
    assert 'Galaxus' in (name.text_content() or '')


def test_dealer_name_survives_reload_without_refetch(page: Page, userscript_content):
    """The 🏬 result persists in localStorage: after reload the dealer name
    renders immediately with the shop link — no button, no product refetch."""
    page.evaluate("""() => {
        document.querySelectorAll('.Plugin_DealerRelProdPriceInfo, .offersCount').forEach(el => el.remove());
        const card = document.querySelector('#card-cheapest');
        card.setAttribute('href', 'https://www.toppreise.ch/preisvergleich/Grafikkarten/Nvidia-RTX-4090-p797571');
        window.ToppreiseSuite.clearCardCache(card);
    }""")
    mock_pricechart(page, {'797571': 1800})
    product_hits = []
    def handle_product(route):
        product_hits.append(route.request.url)
        route.fulfill(
            status=200,
            headers={'access-control-allow-origin': '*'},
            content_type='text/html',
            body='<div class="Plugin_Offer">'
                 '<div class="Plugin_ShopLogo"><img alt="Galaxus" title="Galaxus"></div>'
                 '<div class="priceContainer shippingPrice"><div class="Plugin_Price">CHF 1800.00</div></div>'
                 '<div class="priceContainer productPrice"><div class="Plugin_Price">CHF 1800.00</div></div>'
                 '<a href="/ext_de?pid=797571&amp;did=680&amp;oid=542705207">Zum Shop</a>'
                 '</div>'
        )
    page.route('**/preisvergleich/**', handle_product)

    page.wait_for_selector('#card-cheapest .badge-dif')
    page.click('#card-cheapest .badge-dif')
    page.wait_for_selector('#card-cheapest .badge-dif.tp-deal-alltime-low')

    page.click('#card-cheapest .tp-dealer-btn')
    page.wait_for_selector('#card-cheapest a.tp-dealer-name')
    assert len(product_hits) == 1

    page.reload()
    # The fixture injects the bundle via evaluate: reload wipes the suite, so
    # re-inject it. The mock DOM is pristine again (dealer rows are back).
    page.evaluate(userscript_content)
    page.wait_for_selector('#tp-root >> #tp-settings-fab')
    page.evaluate("""() => {
        document.querySelectorAll('.Plugin_DealerRelProdPriceInfo, .offersCount').forEach(el => el.remove());
        const card = document.querySelector('#card-cheapest');
        card.setAttribute('href', 'https://www.toppreise.ch/preisvergleich/Grafikkarten/Nvidia-RTX-4090-p797571');
        // In-card mutations don't trip the observer: re-render explicitly.
        window.ToppreiseSuite.clearCardCache(card);
        window.ToppreiseSuite.processListings();
    }""")
    page.wait_for_selector('#card-cheapest a.tp-dealer-name')
    name = page.locator('#card-cheapest a.tp-dealer-name')
    assert 'Galaxus' in (name.text_content() or '')
    assert 'ext_de' in (name.get_attribute('href') or '')
    assert len(product_hits) == 1


def test_dealer_name_gets_full_row_width(page: Page):
    """No arbitrary width cap on the dealer name: inside the price row it is a
    flex item with max-width:none, so ellipsis only kicks in on real overflow
    (the old 40% cap truncated names despite free space next to the price)."""
    page.evaluate("""() => {
        document.querySelectorAll('.Plugin_DealerRelProdPriceInfo, .offersCount').forEach(el => el.remove());
        const card = document.querySelector('#card-cheapest');
        card.setAttribute('href', 'https://www.toppreise.ch/preisvergleich/Grafikkarten/Nvidia-RTX-4090-p797571');
        window.ToppreiseSuite.clearCardCache(card);
    }""")
    mock_pricechart(page, {'797571': 1800})
    page.route('**/preisvergleich/**', lambda route: route.fulfill(
        status=200,
        headers={'access-control-allow-origin': '*'},
        content_type='text/html',
        body='<div class="Plugin_Offer">'
             '<div class="Plugin_ShopLogo"><img alt="Galaxus" title="Galaxus"></div>'
             '<div class="priceContainer shippingPrice"><div class="Plugin_Price">CHF 1800.00</div></div>'
             '<div class="priceContainer productPrice"><div class="Plugin_Price">CHF 1800.00</div></div>'
             '<a href="/ext_de?pid=797571&amp;did=680&amp;oid=542705207">Zum Shop</a>'
             '</div>'
    ))

    page.wait_for_selector('#card-cheapest .badge-dif')
    page.click('#card-cheapest .badge-dif')
    page.wait_for_selector('#card-cheapest .badge-dif.tp-deal-alltime-low')

    page.click('#card-cheapest .tp-dealer-btn')
    page.wait_for_selector('#card-cheapest a.tp-dealer-name')
    name = page.locator('#card-cheapest a.tp-dealer-name')
    assert 'Galaxus' in (name.text_content() or '')
    assert name.evaluate('el => el.scrollWidth <= el.clientWidth + 1')
    style = name.evaluate("""el => {
        const cs = getComputedStyle(el);
        return { maxWidth: cs.maxWidth, flexGrow: cs.flexGrow, anchorDisplay: getComputedStyle(el.parentElement).display };
    }""")
    assert style == {'maxWidth': 'none', 'flexGrow': '1', 'anchorDisplay': 'flex'}


def test_dealer_button_retry_on_product_page_error(page: Page):
    """A failing product-page fetch keeps the 🏬 button (retry affordance),
    shows no dealer name, and throws nothing."""
    page.evaluate("""() => {
        document.querySelectorAll('.Plugin_DealerRelProdPriceInfo, .offersCount').forEach(el => el.remove());
        const card = document.querySelector('#card-cheapest');
        card.setAttribute('href', 'https://www.toppreise.ch/preisvergleich/Grafikkarten/Nvidia-RTX-4090-p797571');
        window.ToppreiseSuite.clearCardCache(card);
    }""")
    mock_pricechart(page, {'797571': 1800})
    page.route('**/preisvergleich/**', lambda route: route.fulfill(
        status=404, headers={'access-control-allow-origin': '*'}, body='Not Found'
    ))

    page.wait_for_selector('#card-cheapest .badge-dif')
    page.click('#card-cheapest .badge-dif')
    page.wait_for_selector('#card-cheapest .badge-dif.tp-deal-alltime-low')

    page.click('#card-cheapest .tp-dealer-btn')
    page.wait_for_function(
        "() => { const b = document.querySelector('#card-cheapest .tp-dealer-btn'); return b && !b.disabled; }"
    )
    assert page.locator('#card-cheapest .tp-dealer-btn').is_visible()
    assert page.locator('#card-cheapest a.tp-dealer-name').count() == 0


def test_dealer_ignores_cheaper_used_occasion_offers(page: Page):
    """Product pages with cheaper used offers in #used / .Plugin_OccasionList
    must still resolve the cheapest new retail offer, not the occasion dealer."""
    page.evaluate("""() => {
        document.querySelectorAll('.Plugin_DealerRelProdPriceInfo, .offersCount').forEach(el => el.remove());
        const card = document.querySelector('#card-cheapest');
        card.dataset.entityId = '794895';
        card.setAttribute('href', 'https://www.toppreise.ch/preisvergleich/Smartphones/SAMSUNG-Galaxy-S25-p794895');
        window.ToppreiseSuite.clearCardCache(card);
    }""")
    mock_pricechart(page, {'794895': 1800})
    page.route('**/preisvergleich/**', lambda route: route.fulfill(
        status=200,
        headers={'access-control-allow-origin': '*'},
        content_type='text/html',
        body=(
            '<div class="Plugin_PriceComparisonOfferList">'
            '  <div class="Plugin_Offer productDetailsOfferList">'
            '    <div class="Plugin_ShopLogo"><img alt="Amazon.de" title="Amazon.de"></div>'
            '    <div class="priceContainer shippingPrice"><div class="Plugin_Price">CHF 444.61</div></div>'
            '    <div class="priceContainer productPrice"><div class="Plugin_Price">CHF 444.61</div></div>'
            '    <a href="/ext_de?pid=794895&amp;did=1&amp;oid=111">Zum Shop</a>'
            '  </div>'
            '</div>'
            '<div id="used" class="anchor f_anchorOccasion">'
            '  <div class="Plugin_OccasionOverview">'
            '    <div class="Plugin_OccasionList">'
            '      <div class="Plugin_Offer mixedBrowsingList mixedList">'
            '        <div class="Plugin_ShopLogo"><img alt="verkaufen.ch" title="verkaufen.ch"></div>'
            '        <div class="priceContainer shippingPrice"><div class="Plugin_Price">CHF 427.00</div></div>'
            '        <div class="priceContainer productPrice"><div class="Plugin_Price">CHF 418.00</div></div>'
            '        <a href="/ext_de?pid=794895&amp;did=1672&amp;oid=222">Zum Shop</a>'
            '      </div>'
            '    </div>'
            '  </div>'
            '</div>'
        )
    ))

    page.wait_for_selector('#card-cheapest .badge-dif')
    page.click('#card-cheapest .badge-dif')
    page.wait_for_selector('#card-cheapest .badge-dif.tp-deal-alltime-low')

    page.click('#card-cheapest .tp-dealer-btn')
    page.wait_for_selector('#card-cheapest a.tp-dealer-name')
    name = page.locator('#card-cheapest a.tp-dealer-name')
    assert 'Amazon.de' in (name.text_content() or '')
    assert 'verkaufen.ch' not in (name.text_content() or '')
    assert 'oid=111' in (name.get_attribute('href') or '')


def test_filter_button_shows_hidden_count(page: Page):
    """Filter-Button zeigt die Zahl verborgener Karten in #tp-filter-count."""
    page.evaluate("() => { window.ToppreiseSuite.updateConfig('FILTER_NEG_ENABLED', true); window.ToppreiseSuite.updateConfig('FILTER_NEG_MODE', 'hide'); window.ToppreiseSuite.updateConfig('NEGATIVE_TERMS', 'Silikon'); }")
    page.wait_for_selector('#card-negative.tp-negative-filtered', state='attached')
    count = page.locator('#tp-filter-count')
    assert int((count.text_content() or '').strip()) >= 1
    assert count.is_visible()
    page.evaluate("() => window.ToppreiseSuite.updateConfig('NEGATIVE_TERMS', '')")


def test_bestpreise_button_readable_on_light_background(page: Page):
    """Aktiver Tiefstpreise-Button ist opak mit weisser Schrift — lesbar in der dunklen Bar."""
    page.evaluate("() => window.ToppreiseSuite.updateConfig('BESTPREISE_MODE_ACTIVE', true)")
    page.wait_for_selector('#tp-bar-bestpreise-btn.tp-bestpreise-active', state='attached', timeout=5000)
    # Active restyle transitions color over 0.15s; assert only once settled white.
    page.wait_for_function("() => window.getComputedStyle(document.querySelector('#tp-bar-bestpreise-btn')).color === 'rgb(255, 255, 255)'", timeout=5000)
    btn = page.locator('#tp-bar-bestpreise-btn')
    assert 'tp-bestpreise-active' in (btn.get_attribute('class') or '')
    assert btn.evaluate("el => window.getComputedStyle(el).color") == 'rgb(255, 255, 255)'
    assert 'gradient' in btn.evaluate("el => window.getComputedStyle(el).backgroundImage")
    assert '(' not in (page.locator('#tp-bar-bestpreise-count').text_content() or '')



def test_share_aborts_after_card_reuse(page: Page):
    """Share-after-card-reuse aborts: repid mid-flight → no Discord post + stale toast."""
    import time as _time
    _now = int(_time.time() * 1000)
    _day = 86400 * 1000
    _series = [[_now - (9 - i) * _day, 1800] for i in range(10)]
    seed_verified_deal(page, '797571', {'tiefstpreis': 1800, 'hoechstpreis': 2400,
                                        'medianPrice': 1800, 'timeSeries': _series})
    page.wait_for_selector('#card-cheapest > .tp-share-btn')
    # Webhook through the real settings save path (page JS can only write it).
    open_settings(page)
    page.click('#tp-root >> #tp-discord-webhook-reveal')
    page.fill('#tp-root >> #tp-discord-webhook-input', 'https://discord.com/api/webhooks/123/abc')
    page.click('#tp-root >> #tp-btn-save')
    page.wait_for_selector('#tp-root >> #tp-settings-dialog', state='hidden')
    # Discord recorder: must stay silent.
    posts = []
    page.route('**/discord.com/**', lambda route: (posts.append(route.request.url),
                                                   route.fulfill(status=200, body='{}')))
    # Slow every fetch so the card reuse lands while share awaits resolve.
    page.evaluate("() => { const o = window.fetch; window.fetch = (...a) => new Promise((res, rej) => setTimeout(() => o(...a).then(res, rej), 1500)); }")
    # Atomic click+reuse in one task: the handler posts within ~50ms (no pre-post
    # fetch slows it — data-URI image, non-toppreise URL), so a later CDP task
    # could never land the reuse mid-flight. Same-task flip parks every
    # stillFresh check behind the reuse: abort before any post.
    page.evaluate("() => { document.querySelector('#card-cheapest > .tp-share-btn').click(); document.querySelector('#card-cheapest').dataset.entityId = '797574'; }")
    page.wait_for_function("() => (window.ToppreiseSuite.lastToast() || '').includes('Karte hat sich geändert')")
    assert posts == [], f"stale share posted: {posts}"


def test_sort_disable_restores_original_parents(page: Page):
    """Cross-row sort restore: disable returns every card to its own parent, no synthetic ids."""
    page.evaluate("""() => {
        const full = { tiefstpreis: 1800, hoechstpreis: 2600, medianPrice: 2400,
            previousLow: 2200, isNewAllTimeLow: true, realDiscountVsPrevLow: 18,
            dataPointCount: 10, time: Date.now() };
        localStorage.setItem('tp_hist_v1_797571', JSON.stringify(full));
        if (window.ToppreiseSuite?.memoryCache) window.ToppreiseSuite.memoryCache.set(window.ToppreiseSuite.statsKey('797571'), full);
        const minimal = { tiefstpreis: 10, time: Date.now() };
        localStorage.setItem('tp_hist_v1_797573', JSON.stringify(minimal));
        if (window.ToppreiseSuite?.memoryCache) window.ToppreiseSuite.memoryCache.set(window.ToppreiseSuite.statsKey('797573'), minimal);
        window.ToppreiseSuite.processListings();
    }""")
    orig = page.evaluate("""() => Object.fromEntries(
        [...document.querySelectorAll('.Plugin_Product')].map(c => [c.id, c.parentElement?.id || null]))""")
    before = page.evaluate("() => [...document.querySelectorAll('.Plugin_Product')].filter(c => c.offsetParent !== null).map(c => c.id)")
    page.evaluate("""() => {
        window.ToppreiseSuite.saveConfigKey('BESTPREISE_MODE_ACTIVE', true);
        window.ToppreiseSuite.processListings();
    }""")
    page.wait_for_selector('#card-cheapest .badge-dif.tp-deal-new-record')
    after = page.evaluate("() => [...document.querySelectorAll('.Plugin_Product')].filter(c => c.offsetParent !== null).map(c => c.id)")
    assert after != before, "mode sort did not reorder visible cards"
    # Host-hidden row (no script class) vs script-hidden row: only the latter may unhide.
    page.evaluate("""() => {
        const hostRow = document.querySelector('#product-grid-row-2');
        // Active sort empties row-2 into the primary row and marks it script-hidden;
        // host-hidden means NO script class, so drop the marker to stage that state literally.
        hostRow.classList.remove('tp-empty-product-row-hidden');
        hostRow.style.display = 'none';
        const scriptRow = document.querySelector('#product-grid-row-1');
        scriptRow.classList.add('tp-empty-product-row-hidden');
        scriptRow.style.display = 'none';
    }""")
    page.evaluate("""() => {
        window.ToppreiseSuite.saveConfigKey('BESTPREISE_MODE_ACTIVE', false);
        window.ToppreiseSuite.processListings();
    }""")
    page.wait_for_function("() => !document.querySelector('#product-grid-row-1.tp-empty-product-row-hidden')", timeout=5000)
    restored = page.evaluate("""() => Object.fromEntries(
        [...document.querySelectorAll('.Plugin_Product')].map(c => [c.id, c.parentElement?.id || null]))""")
    assert restored == orig, f"cards not back in original parents: {restored} vs {orig}"
    assert page.evaluate("() => document.querySelectorAll('[data-tp-parent-id]').length") == 0
    assert page.evaluate("() => document.querySelectorAll('[data-tp-orig-parent-id]').length") == 0
    assert page.evaluate("() => window.getComputedStyle(document.querySelector('#product-grid-row-2')).display") == 'none'


def test_detail_route_change_during_fetch_paints_nothing(page: Page):
    """Detail route-change during fetch: pid swap mid-flight → no stale badge."""
    held_routes = []
    page.route('**/plugins/product/pricechart*', lambda route: held_routes.append(route))
    with page.expect_request('**/plugins/product/pricechart*'):
        page.evaluate("""() => {
            document.body.innerHTML = `
              <div class="Plugin_ProductHeading">
                <h1>SHARP 55HR7265E <a href="/plugins/product/pricechart?p_pc_pid=840582">Preischart</a></h1>
              </div>
              <div class="productPrice"><div class="Plugin_Price">350.90</div></div>
              <div class="shippingPrice"><div class="Plugin_Price">350.90</div></div>
            `;
            window.ToppreiseSuite?.processProductDetailPage?.();
        }""")
    page.wait_for_function("() => true")
    assert len(held_routes) == 1
    # Route change before the fetch resolves: new pid, new price, no new run.
    page.evaluate("""() => {
        document.body.innerHTML = `
          <div class="Plugin_ProductHeading">
            <h1>OTHER PRODUCT <a href="/plugins/product/pricechart?p_pc_pid=111111">Preischart</a></h1>
          </div>
          <div class="productPrice"><div class="Plugin_Price">999.99</div></div>
          <div class="shippingPrice"><div class="Plugin_Price">999.99</div></div>
        `;
    }""")
    held_routes[0].fulfill(status=200, headers={'access-control-allow-origin': '*'},
                           content_type='application/json', body='[[0, 0]]')
    page.wait_for_function("() => true")
    assert page.locator('#tp-detail-deal-badge').count() == 0


def test_reset_during_pending_fetch_keeps_cache_empty(page: Page):
    """Reset-during-pending: cache clear mid-fetch voids the write (generation guard)."""
    import time as _time
    import json as _json
    _now = int(_time.time() * 1000)
    _day = 86400 * 1000
    _series = [[_now - (9 - i) * _day, 10] for i in range(10)]
    held_routes = []
    page.route('**/plugins/product/pricechart*', lambda route: held_routes.append(route))

    with page.expect_request('**/plugins/product/pricechart*'):
        page.click('#card-negative .badge-dif')
    page.wait_for_function("() => true")
    assert len(held_routes) == 1

    # Real reset path: bumps the cache generation mid-flight.
    open_settings(page)
    page.locator('#tp-root >> #tp-settings-dialog').wait_for(state='visible')
    page.locator('#tp-root >> details[data-sub="data-cache"] > summary').click()
    page.click('#tp-root >> #tp-cache-clear-btn')
    page.click('#tp-root >> #tp-btn-close')
    held_routes[0].fulfill(status=200, headers={'access-control-allow-origin': '*'},
                           content_type='application/json', body=_json.dumps([_series, _series]))
    page.wait_for_function("() => document.querySelector('#card-negative .badge-dif:not(.tp-deal-loading)') !== null")
    assert page.evaluate("() => window.ToppreiseSuite.memoryCache.size") == 0
    assert page.evaluate("() => Object.keys(localStorage).filter(k => k.startsWith('tp_hist_v1_')).length") == 0


def test_discord_share_preview_modal_multi_channel(page: Page):
    """Share preview modal opens on 📤 click, previews markdown, and sends to selected channel."""
    import time as _time
    _now = int(_time.time() * 1000)
    _day = 86400 * 1000
    _series = [[_now - (9 - i) * _day, 1800] for i in range(10)]
    seed_verified_deal(page, '797571', {'tiefstpreis': 1800, 'hoechstpreis': 2400,
                                        'medianPrice': 1800, 'timeSeries': _series})
    page.wait_for_selector('#card-cheapest > .tp-share-btn')

    # Configure 2 channels in settings: Standard and Gaming
    open_settings(page)
    page.fill('#tp-root >> #tp-discord-primary-name', 'Standard')
    page.click('#tp-root >> #tp-discord-webhook-reveal')
    page.fill('#tp-root >> #tp-discord-webhook-input', 'https://discord.com/api/webhooks/111/standard')
    page.click('#tp-root >> #tp-discord-add-channel-btn')
    page.fill('#tp-root >> .tp-discord-extra-card .tp-discord-channel-name', 'Gaming')
    page.fill('#tp-root >> .tp-discord-extra-card .tp-discord-extra-url', 'https://discord.com/api/webhooks/222/gaming')
    page.click('#tp-root >> #tp-btn-save')
    page.wait_for_selector('#tp-root >> #tp-settings-dialog', state='hidden')

    posts = []
    page.route('**/discord.com/**', lambda route: (posts.append(route.request.url),
                                                   route.fulfill(status=200, body='{}')))

    # Click 📤 share button on card
    page.click('#card-cheapest > .tp-share-btn', force=True)

    # Preview modal opens
    modal = page.locator('#tp-root >> #tp-modal-share-preview')
    expect(modal).to_be_visible()
    expect(page.locator('#tp-root >> #tp-share-preview-title')).to_contain_text('Discord Deal-Share')

    # Both channel buttons exist
    channel_btns = page.locator('#tp-root >> .tp-share-channel-btn')
    expect(channel_btns).to_have_count(2)
    expect(channel_btns.nth(0)).to_contain_text('Standard')
    expect(channel_btns.nth(1)).to_contain_text('Gaming')

    # Wait for background rendering to finish and buttons to become enabled
    page.wait_for_function("() => !document.getElementById('tp-root').shadowRoot.querySelector('.tp-share-channel-btn').disabled")
    expect(page.locator('#tp-root >> #tp-share-preview-content-wrap')).to_be_visible()
    expect(page.locator('#tp-root >> #tp-share-preview-message')).to_contain_text('Nvidia GeForce RTX 4090')

    # Click Gaming channel button
    channel_btns.nth(1).click()

    # Modal closes after send
    expect(modal).to_be_hidden()
    expect(page.locator('#card-cheapest > .tp-share-btn')).to_have_class(re.compile(r'tp-share-done'))

    # Verify posted to Gaming webhook
    assert len(posts) >= 1
    assert any('222/gaming' in url for url in posts)


def test_discord_share_preview_cancel_on_escape(page: Page):
    """Pressing Escape inside share preview modal closes modal without posting."""
    import time as _time
    _now = int(_time.time() * 1000)
    _day = 86400 * 1000
    _series = [[_now - (9 - i) * _day, 1800] for i in range(10)]
    seed_verified_deal(page, '797571', {'tiefstpreis': 1800, 'hoechstpreis': 2400,
                                        'medianPrice': 1800, 'timeSeries': _series})
    page.wait_for_selector('#card-cheapest > .tp-share-btn')

    open_settings(page)
    page.click('#tp-root >> #tp-discord-webhook-reveal')
    page.fill('#tp-root >> #tp-discord-webhook-input', 'https://discord.com/api/webhooks/111/test')
    page.click('#tp-root >> #tp-btn-save')
    page.wait_for_selector('#tp-root >> #tp-settings-dialog', state='hidden')

    posts = []
    page.route('**/discord.com/**', lambda route: (posts.append(route.request.url),
                                                   route.fulfill(status=200, body='{}')))

    page.click('#card-cheapest > .tp-share-btn', force=True)
    modal = page.locator('#tp-root >> #tp-modal-share-preview')
    expect(modal).to_be_visible()

    # Cancel via Escape
    page.keyboard.press('Escape')
    expect(modal).to_be_hidden()
    assert posts == []


def test_discord_share_preview_modal_amazon_keepa(page: Page):
    """Amazon deals resolve ASIN and load Keepa chart in share preview modal."""
    import time as _time
    _now = int(_time.time() * 1000)
    _day = 86400 * 1000
    _series = [[_now - (9 - i) * _day, 1800] for i in range(10)]
    seed_verified_deal(page, '797571', {'tiefstpreis': 1800, 'hoechstpreis': 2400,
                                        'medianPrice': 1800, 'timeSeries': _series})
    page.wait_for_selector('#card-cheapest > .tp-share-btn')

    # Configure dealer as Amazon.de with direct ASIN link
    page.evaluate("""() => {
        const card = document.getElementById('card-cheapest');
        const info = card.querySelector('.Plugin_DealerRelProdPriceInfo');
        if (info) {
            info.innerHTML = '<a href="https://www.amazon.de/dp/B08N5WRWNW" class="title">Amazon.de</a><div class="productPrice"><div class="Plugin_Price">CHF 1800.00</div></div>';
        }
    }""")

    # Configure webhook in settings
    open_settings(page)
    page.fill('#tp-root >> #tp-discord-primary-name', 'Deals')
    page.click('#tp-root >> #tp-discord-webhook-reveal')
    page.fill('#tp-root >> #tp-discord-webhook-input', 'https://discord.com/api/webhooks/999/amazon-deal')
    page.click('#tp-root >> #tp-btn-save')
    page.wait_for_selector('#tp-root >> #tp-settings-dialog', state='hidden')

    keepa_requested = []
    page.route(re.compile(r'keepa\.com'), lambda route: (keepa_requested.append(route.request.url),
                                                         route.fulfill(status=200, headers={'access-control-allow-origin': '*'},
                                                                       content_type='image/png', body=b'dummy-keepa-image')))
    page.route('**/discord.com/**', lambda route: route.fulfill(status=200, headers={'access-control-allow-origin': '*'}, body='{}'))

    page.click('#card-cheapest > .tp-share-btn', force=True)

    modal = page.locator('#tp-root >> #tp-modal-share-preview')
    expect(modal).to_be_visible()

    # Wait for background preparation to finish (channels enabled)
    page.wait_for_function("() => !document.getElementById('tp-root').shadowRoot.querySelector('.tp-share-channel-btn').disabled")

    assert len(keepa_requested) >= 1
    # Verify Keepa preview image is present
    expect(page.locator('#tp-root >> .tp-share-preview-keepa-img')).to_be_visible()
    assert 'B08N5WRWNW' in keepa_requested[0]

    discord_posts = []
    page.route('**/discord.com/**', lambda route: (discord_posts.append(route.request.post_data_buffer),
                                                   route.fulfill(status=200, headers={'access-control-allow-origin': '*'}, body='{}')))

    # Click Deals channel button to send
    page.locator('#tp-root >> .tp-share-channel-btn').click()
    expect(modal).to_be_hidden()
    assert len(discord_posts) >= 1
    assert b'keepa.png' in discord_posts[0]


def test_discord_share_preview_modal_comment_field(page: Page):
    """User can write or paste a comment into the share modal and have it live-preview and post."""
    import time as _time
    _now = int(_time.time() * 1000)
    _day = 86400 * 1000
    _series = [[_now - (9 - i) * _day, 1800] for i in range(10)]
    seed_verified_deal(page, '797571', {'tiefstpreis': 1800, 'hoechstpreis': 2400,
                                        'medianPrice': 1800, 'timeSeries': _series})
    page.wait_for_selector('#card-cheapest > .tp-share-btn')

    open_settings(page)
    page.fill('#tp-root >> #tp-discord-primary-name', 'Deals')
    page.click('#tp-root >> #tp-discord-webhook-reveal')
    page.fill('#tp-root >> #tp-discord-webhook-input', 'https://discord.com/api/webhooks/999/comment-deal')
    page.click('#tp-root >> #tp-btn-save')
    page.wait_for_selector('#tp-root >> #tp-settings-dialog', state='hidden')

    discord_posts = []
    page.route('**/discord.com/**', lambda route: (discord_posts.append(route.request.post_data_buffer),
                                                   route.fulfill(status=200, headers={'access-control-allow-origin': '*'}, body='{}')))

    page.click('#card-cheapest > .tp-share-btn', force=True)

    modal = page.locator('#tp-root >> #tp-modal-share-preview')
    expect(modal).to_be_visible()

    comment_input = page.locator('#tp-root >> #tp-share-comment-input')
    expect(comment_input).to_be_visible()
    comment_input.fill('Gutscheincode: SALE20 (-20 CHF)')

    preview_message = page.locator('#tp-root >> #tp-share-preview-message')
    expect(preview_message).to_contain_text('Gutscheincode: SALE20 (-20 CHF)')
    expect(page.locator('#tp-root >> #tp-share-comment-count')).to_contain_text('31 / 2000')

    page.wait_for_function("() => !document.getElementById('tp-root').shadowRoot.querySelector('.tp-share-channel-btn').disabled")

    # Send deal
    page.locator('#tp-root >> .tp-share-channel-btn').click()
    expect(modal).to_be_hidden()

    assert len(discord_posts) >= 1
    assert b'Gutscheincode: SALE20 (-20 CHF)' in discord_posts[0]


def test_discord_share_comment_overflow_sends_followup(page: Page):
    """Long comment (>2000 total chars) strips comment from main post, shows overflow indicator, and sends follow-up."""
    import time as _time
    _now = int(_time.time() * 1000)
    _day = 86400 * 1000
    _series = [[_now - (9 - i) * _day, 1800] for i in range(10)]
    seed_verified_deal(page, '797571', {'tiefstpreis': 1800, 'hoechstpreis': 2400,
                                        'medianPrice': 1800, 'timeSeries': _series})
    page.wait_for_selector('#card-cheapest > .tp-share-btn')

    open_settings(page)
    page.fill('#tp-root >> #tp-discord-primary-name', 'Deals')
    page.click('#tp-root >> #tp-discord-webhook-reveal')
    page.fill('#tp-root >> #tp-discord-webhook-input', 'https://discord.com/api/webhooks/999/overflow-deal')
    page.click('#tp-root >> #tp-btn-save')
    page.wait_for_selector('#tp-root >> #tp-settings-dialog', state='hidden')

    discord_posts = []
    page.route('**/discord.com/**', lambda route: (
        discord_posts.append(route.request.post_data_buffer),
        route.fulfill(status=200, headers={'access-control-allow-origin': '*'}, body='{"id":"msg-1","channel_id":"chan-1"}')
    ))

    page.click('#card-cheapest > .tp-share-btn', force=True)

    modal = page.locator('#tp-root >> #tp-modal-share-preview')
    expect(modal).to_be_visible()

    long_comment = 'A' * 1950
    comment_input = page.locator('#tp-root >> #tp-share-comment-input')
    comment_input.fill(long_comment)

    overflow_el = page.locator('#tp-root >> #tp-share-comment-overflow')
    expect(overflow_el).to_be_visible()

    preview_message = page.locator('#tp-root >> #tp-share-preview-message')
    expect(preview_message).not_to_contain_text('AAAA')

    page.wait_for_function("() => !document.getElementById('tp-root').shadowRoot.querySelector('.tp-share-channel-btn').disabled")
    page.locator('#tp-root >> .tp-share-channel-btn').first.click()
    expect(modal).to_be_hidden()

    assert len(discord_posts) == 2
    main_body = discord_posts[0].decode('utf-8', errors='replace')
    followup_body = discord_posts[1].decode('utf-8', errors='replace')
    assert 'AAAA' not in main_body
    assert 'AAAA' in followup_body


def test_discord_share_comment_links_masked_and_cleaned(page: Page):
    """Comment with [1] (url?srsltid=...) and bare url?offertype=retail&utm_medium=... renders masked links and posts cleaned links without duplicate 💬."""
    import time as _time
    _now = int(_time.time() * 1000)
    _day = 86400 * 1000
    _series = [[_now - (9 - i) * _day, 1800] for i in range(10)]
    seed_verified_deal(page, '797571', {'tiefstpreis': 1800, 'hoechstpreis': 2400,
                                        'medianPrice': 1800, 'timeSeries': _series})
    page.wait_for_selector('#card-cheapest > .tp-share-btn')

    open_settings(page)
    page.fill('#tp-root >> #tp-discord-primary-name', 'Deals')
    page.click('#tp-root >> #tp-discord-webhook-reveal')
    page.fill('#tp-root >> #tp-discord-webhook-input', 'https://discord.com/api/webhooks/999/links-deal')
    page.click('#tp-root >> #tp-btn-save')
    page.wait_for_selector('#tp-root >> #tp-settings-dialog', state='hidden')

    discord_posts = []
    page.route('**/discord.com/**', lambda route: (
        discord_posts.append(route.request.post_data_buffer),
        route.fulfill(status=200, headers={'access-control-allow-origin': '*'}, body='{"id":"msg-1","channel_id":"chan-1"}')
    ))

    page.click('#card-cheapest > .tp-share-btn', force=True)
    modal = page.locator('#tp-root >> #tp-modal-share-preview')
    expect(modal).to_be_visible()

    comment = '💬 Siehe [1] (https://www.conforama.ch/de/p/1?srsltid=abc) und https://www.galaxus.ch/de/p/2?offertype=retail&utm_medium=organic'
    page.locator('#tp-root >> #tp-share-comment-input').fill(comment)

    preview_message = page.locator('#tp-root >> #tp-share-preview-message')
    expect(preview_message).to_contain_text('Siehe 1')
    expect(preview_message).to_contain_text('galaxus.ch')

    page.wait_for_function("() => !document.getElementById('tp-root').shadowRoot.querySelector('.tp-share-channel-btn').disabled")
    page.locator('#tp-root >> .tp-share-channel-btn').first.click()
    expect(modal).to_be_hidden()

    assert len(discord_posts) == 1
    body = discord_posts[0].decode('utf-8', errors='replace')
    assert '[1](<https://www.conforama.ch/de/p/1>)' in body
    assert '[galaxus.ch](<https://www.galaxus.ch/de/p/2?offertype=retail>)' in body
    assert '💬 💬' not in body


def test_discord_share_long_comment_multi_reply_split(page: Page):
    """Long >2000-char comment with citations is not truncated, updates reply preview/counter, and sends sequential follow-ups."""
    import time as _time
    _now = int(_time.time() * 1000)
    _day = 86400 * 1000
    _series = [[_now - (9 - i) * _day, 1800] for i in range(10)]
    seed_verified_deal(page, '797571', {'tiefstpreis': 1800, 'hoechstpreis': 2400,
                                        'medianPrice': 1800, 'timeSeries': _series})
    page.wait_for_selector('#card-cheapest > .tp-share-btn')

    open_settings(page)
    page.fill('#tp-root >> #tp-discord-primary-name', 'Deals')
    page.click('#tp-root >> #tp-discord-webhook-reveal')
    page.fill('#tp-root >> #tp-discord-webhook-input', 'https://discord.com/api/webhooks/999/multi-reply')
    page.click('#tp-root >> #tp-btn-save')
    page.wait_for_selector('#tp-root >> #tp-settings-dialog', state='hidden')

    discord_posts = []
    page.route('**/discord.com/**', lambda route: (
        discord_posts.append(route.request.post_data_buffer),
        route.fulfill(status=200, headers={'access-control-allow-origin': '*'}, body='{"id":"msg-1","channel_id":"chan-1"}')
    ))

    page.click('#card-cheapest > .tp-share-btn', force=True)
    modal = page.locator('#tp-root >> #tp-modal-share-preview')
    expect(modal).to_be_visible()

    para1 = 'Erster Absatz. ' + 'A' * 1400 + ' [1] (https://www.conforama.ch/de/p/1?srsltid=xyz)'
    para2 = 'Zweiter Absatz. ' + 'B' * 1400 + ' [2] (https://www.galaxus.ch/de/p/2?utm_source=ai)'
    long_comment = para1 + '\n\n' + para2
    comment_input = page.locator('#tp-root >> #tp-share-comment-input')
    comment_input.fill(long_comment)
    assert len(comment_input.input_value()) == len(long_comment)

    expect(page.locator('#tp-root >> #tp-share-comment-count')).to_contain_text('2 Antworten')
    expect(page.locator('#tp-root >> #tp-share-comment-overflow')).to_contain_text('2 Antworten')
    reply_preview = page.locator('#tp-root >> #tp-share-reply-preview')
    expect(reply_preview).to_be_visible()
    expect(reply_preview).to_contain_text('Erster Absatz.')

    page.wait_for_function("() => !document.getElementById('tp-root').shadowRoot.querySelector('.tp-share-channel-btn').disabled")
    page.locator('#tp-root >> .tp-share-channel-btn').first.click()
    expect(modal).to_be_hidden()

    assert len(discord_posts) == 3
    followup1 = discord_posts[1].decode('utf-8', errors='replace')
    followup2 = discord_posts[2].decode('utf-8', errors='replace')
    assert '[1](<https://www.conforama.ch/de/p/1>)' in followup1
    assert '[2](<https://www.galaxus.ch/de/p/2>)' in followup2


def test_discord_share_preview_non_cheapest_amazon_keepa_reference(page: Page):
    """Non-Amazon cheapest deals still load Keepa chart in Discord share preview with reference label and embed footer."""
    import time as _time
    _now = int(_time.time() * 1000)
    _day = 86400 * 1000
    _series = [[_now - (9 - i) * _day, 1800] for i in range(10)]
    seed_verified_deal(page, '797571', {'tiefstpreis': 1800, 'hoechstpreis': 2400,
                                        'medianPrice': 1800, 'timeSeries': _series})
    page.wait_for_selector('#card-cheapest > .tp-share-btn')

    # Product page has Digitec cheapest (CHF 1800) and Amazon.de higher (CHF 1990)
    product_html = """<!doctype html><html><body>
      <div class="Plugin_Offer">
        <div class="Plugin_ShopLogo"><img alt="Digitec" /></div>
        <div class="productPrice"><div class="Plugin_Price">CHF 1800.00</div></div>
        <a href="/ext_de?pid=797571&amp;did=1">Zum Shop</a>
      </div>
      <div class="Plugin_Offer">
        <div class="Plugin_ShopLogo"><img alt="Amazon.de" /></div>
        <div class="productPrice"><div class="Plugin_Price">CHF 1990.00</div></div>
        <a href="https://www.amazon.de/dp/B0SHARERE1">Zum Shop</a>
      </div>
    </body></html>"""
    page.route("**/preisvergleich/*-p797571*", lambda route: route.fulfill(
        status=200, headers={'access-control-allow-origin': '*'}, content_type="text/html; charset=utf-8", body=product_html
    ))

    open_settings(page)
    page.fill('#tp-root >> #tp-discord-primary-name', 'Deals')
    page.click('#tp-root >> #tp-discord-webhook-reveal')
    page.fill('#tp-root >> #tp-discord-webhook-input', 'https://discord.com/api/webhooks/999/ref-keepa-deal')
    page.click('#tp-root >> #tp-btn-save')
    page.wait_for_selector('#tp-root >> #tp-settings-dialog', state='hidden')

    keepa_requested = []
    page.route(re.compile(r'keepa\.com'), lambda route: (
        keepa_requested.append(route.request.url),
        route.fulfill(status=200, headers={'access-control-allow-origin': '*'},
                      content_type='image/png', body=b'dummy-keepa-ref-image')
    ))
    discord_posts = []
    page.route('**/discord.com/**', lambda route: (
        discord_posts.append(route.request.post_data_buffer),
        route.fulfill(status=200, headers={'access-control-allow-origin': '*'}, body='{}')
    ))

    page.click('#card-cheapest > .tp-share-btn', force=True)
    modal = page.locator('#tp-root >> #tp-modal-share-preview')
    expect(modal).to_be_visible()

    page.wait_for_function("() => !document.getElementById('tp-root').shadowRoot.querySelector('.tp-share-channel-btn').disabled")

    assert any('B0SHARERE1' in u for u in keepa_requested)
    expect(page.locator('#tp-root >> .tp-share-preview-keepa-img')).to_be_visible()
    ref_caption = page.locator('#tp-root >> .tp-share-preview-ref-caption')
    expect(ref_caption).to_be_visible()
    expect(ref_caption).to_contain_text('Nur zur Referenz')
    expect(ref_caption).to_contain_text('CHF 1990.00')

    page.locator('#tp-root >> .tp-share-channel-btn').first.click()
    expect(modal).to_be_hidden()

    assert len(discord_posts) >= 1
    body_text = discord_posts[0].decode('utf-8', errors='replace')
    assert 'keepa.png' in body_text
    assert 'nur zur Referenz' in body_text
    assert 'Digitec' in body_text





