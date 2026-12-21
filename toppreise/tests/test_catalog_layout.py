import os
from playwright.sync_api import Page

from conftest import open_settings, seed_verified_deal, mock_pricechart, drop_store_filter, seed_bestpreise_trio
from conftest import open_filter_popover as _open_filter_popover



def test_best_price_highlighting_and_dimming(page: Page):
    # Card 1 is cheapest store price -> highlighted
    page.wait_for_selector('#card-cheapest.tp-is-cheapest')
    assert 'tp-is-cheapest' in (page.locator('#card-cheapest').get_attribute('class') or '')

    # Card 2 is more expensive -> not cheapest
    assert 'tp-not-cheapest' in (page.locator('#card-expensive').get_attribute('class') or '')



def test_negative_keywords_filtering(page: Page):
    _open_filter_popover(page)
    page.evaluate("() => window.ToppreiseSuite.updateConfig('FILTER_NEG_ENABLED', true)")
    page.fill('#tp-inline-negative-input', 'Case, Hülle')

    page.wait_for_selector('#card-negative.tp-negative-filtered', state='attached')
    assert 'tp-negative-filtered' in (page.locator('#card-negative').get_attribute('class') or '')
    assert 'tp-negative-filtered' not in (page.locator('#card-cheapest').get_attribute('class') or '')



def test_min_offers_filter(page: Page):
    # Set min offers to 3 via updateConfig
    page.evaluate("() => window.ToppreiseSuite.updateConfig('FILTER_MIN_ENABLED', true)")
    page.evaluate("() => window.ToppreiseSuite.updateConfig('MIN_OFFERS', 3)")
    page.wait_for_selector('#card-low-offers.tp-min-offers-filtered', state='attached')
    assert 'tp-min-offers-filtered' in (page.locator('#card-low-offers').get_attribute('class') or '')
    assert 'tp-min-offers-filtered' not in (page.locator('#card-cheapest').get_attribute('class') or '')



def test_suite_filter_bar_styles(page: Page):
    # Verify filter bar is injected and styled
    filter_bar = page.locator('#tp-suite-filter-bar')
    page.wait_for_selector('#tp-suite-filter-bar')
    assert filter_bar.is_visible()

    _open_filter_popover(page)
    # Verify inline negative input is present and styled
    neg_input = page.locator('#tp-inline-negative-input')
    assert neg_input.is_visible()
    border_radius = neg_input.evaluate("el => window.getComputedStyle(el).borderRadius")
    assert border_radius == '8px'



def test_sort_by_offers(page: Page):
    # Open settings and enable sort by offers desc
    open_settings(page)
    page.click('#tp-root >> label[for="tp-sort-desc"]')
    page.click('#tp-root >> #tp-btn-save')

    # The card with 20 offers should now be first
    cards = page.locator('#product-list .Plugin_Product')
    first_card_id = cards.first.get_attribute('id')
    assert first_card_id == 'card-iphone'



def test_filter_toggles_preserve_settings(page: Page):
    # Neg/min controls live in the filter popover — open it first
    _open_filter_popover(page)
    # Add negative term and min offers filter
    page.evaluate("() => window.ToppreiseSuite.updateConfig('FILTER_NEG_ENABLED', true)")
    page.evaluate("() => window.ToppreiseSuite.updateConfig('FILTER_MIN_ENABLED', true)")
    page.fill('#tp-inline-negative-input', 'Case')
    page.dispatch_event('#tp-inline-negative-input', 'input')
    page.evaluate("() => window.ToppreiseSuite.updateConfig('MIN_OFFERS', 10)")

    page.wait_for_selector('#card-negative.tp-negative-filtered', state='attached')
    page.wait_for_selector('#card-low-offers.tp-min-offers-filtered', state='attached')

    neg_btn = page.locator('select[data-mode-key="FILTER_NEG_MODE"]')
    min_btn = page.locator('select[data-mode-key="FILTER_MIN_MODE"]')
    assert neg_btn.input_value() == 'dim'
    assert min_btn.input_value() == 'dim'
    assert page.locator('#tp-suite-filter-bar .tp-mini-state').count() == 0
    # Co-located next to respective setting, not far-right cluster
    assert page.evaluate("() => document.querySelector('select[data-mode-key=\"FILTER_NEG_MODE\"]').closest('[data-filter-row=\"neg\"]') !== null")
    assert page.evaluate("() => document.querySelector('select[data-mode-key=\"FILTER_MIN_MODE\"]').closest('[data-filter-row=\"min\"]') !== null")
    # No separate strictness toggle anymore: strictness lives in the Tiefstpreise mode.
    assert page.evaluate("() => document.getElementById('tp-toggle-bestpreis') === null")
    assert page.locator('#tp-suite-filter-bar .tp-filter-toggles-group').count() == 0
    _open_filter_popover(page)
    neg_btn.select_option('hide')
    min_btn.select_option('hide')
    assert neg_btn.input_value() == 'hide'
    assert min_btn.input_value() == 'hide'
    neg_btn.select_option('highlight')
    min_btn.select_option('highlight')
    assert neg_btn.input_value() == 'highlight'
    assert min_btn.input_value() == 'highlight'
    neg_btn.select_option('off')
    min_btn.select_option('off')
    assert neg_btn.input_value() == 'off'
    assert min_btn.input_value() == 'off'
    page.wait_for_function("() => window.ToppreiseSuite.CONFIG.FILTER_NEG_ENABLED === false")

    # OFF dims the corresponding tool gray (cycle buttons themselves stay bright)
    assert 'tp-tool-dim' in (page.locator('.tp-input-field-box').get_attribute('class') or '')
    assert 'tp-tool-dim' in (page.locator('#tp-bar-min-offers-group').get_attribute('class') or '')

    # Verify cards are no longer filtered (all visible)
    page.wait_for_selector('#card-negative:not(.tp-negative-filtered)', state='visible')
    page.wait_for_selector('#card-low-offers:not(.tp-min-offers-filtered)', state='visible')
    assert 'tp-negative-filtered' not in (page.locator('#card-negative').get_attribute('class') or '')
    assert 'tp-min-offers-filtered' not in (page.locator('#card-low-offers').get_attribute('class') or '')

    # Verify settings are 100% PRESERVED in storage
    config = page.evaluate("() => window.ToppreiseSuite.CONFIG")
    assert config['NEGATIVE_TERMS'] == 'Case'
    assert config['MIN_OFFERS'] == 10

    # Single selection re-enables from Aus to Dimmen
    _open_filter_popover(page)
    neg_btn.select_option('dim')
    min_btn.select_option('dim')
    assert neg_btn.input_value() == 'dim'
    assert min_btn.input_value() == 'dim'
    page.wait_for_function("() => window.ToppreiseSuite.CONFIG.FILTER_NEG_ENABLED === true")

    # Re-enabled tools lose the dimming
    assert 'tp-tool-dim' not in (page.locator('.tp-input-field-box').get_attribute('class') or '')
    assert 'tp-tool-dim' not in (page.locator('#tp-bar-min-offers-group').get_attribute('class') or '')

    # Verify cards are filtered again
    page.wait_for_selector('#card-negative.tp-negative-filtered', state='attached')
    page.wait_for_selector('#card-low-offers.tp-min-offers-filtered', state='attached')



def test_filter_bar_mounting_safety_and_interaction(page: Page):
    # Assert filter bar is not mounted inside .f_filter_plugin, .filters, or header
    is_safe_placement = page.evaluate("""() => {
        const bar = document.getElementById('tp-suite-filter-bar');
        if (!bar) return false;
        return !bar.closest('.header, [class*="MainTopHead"], [class*="MainHead"], .f_filter_plugin, .filters, .filterBox');
    }""")
    assert is_safe_placement is True

    # Neg input lives in the filter popover — open it first
    _open_filter_popover(page)
    neg_input = page.locator('#tp-inline-negative-input')
    neg_input.fill('Adapter')
    assert neg_input.input_value() == 'Adapter'



def test_discount_heatmap_rendering(page: Page):
    # Blind heatmap: unchecked cards heat by site-% too (same inset wash as
    # verified %); the striped-gray badge class stays the ungeprüft cue.
    assert 'tp-heat-blend' in (page.locator('#card-cheapest').get_attribute('class') or '')
    assert 'tp-is-unverified' not in (page.locator('#card-cheapest').get_attribute('class') or '')
    assert 'tp-is-unverified' in (page.locator('#card-cheapest .badge-dif').get_attribute('class') or '')

    # Seed verified deals: card 1 deep (-50% vs median), card 2 shallow (-12%)
    seed_verified_deal(page, '797571', clear=True)
    seed_verified_deal(page, '797572', {'tiefstpreis': 1100, 'hoechstpreis': 1800, 'medianPrice': 1250}, clear=False)

    # Card 1 has a verified -50% deal -> hot inset wash (glow only, no border, no fill)
    page.wait_for_selector('#card-cheapest.tp-heat-blend')
    card_hot = page.locator('#card-cheapest')
    assert 'tp-heat-blend' in (card_hot.get_attribute('class') or '')
    assert 'tp-is-verified' in (card_hot.get_attribute('class') or '')
    assert 'tp-is-verified' in (card_hot.locator('.badge-dif').get_attribute('class') or '')

    # Card 2 has a verified -12% deal -> faint warm inset wash (same ramp, low intensity)
    card_cold = page.locator('#card-expensive')
    assert 'tp-heat-blend' in (card_cold.get_attribute('class') or '')

    # Check glow signal values on cards: tinted glow, no border, no fill
    hot_glow = card_hot.evaluate("el => el.style.getPropertyValue('--tp-heat-glow')")
    cold_glow = card_cold.evaluate("el => el.style.getPropertyValue('--tp-heat-glow')")
    assert 'rgba(' in hot_glow
    assert 'rgba(' in cold_glow
    assert hot_glow != cold_glow
    assert 'inset' in card_hot.evaluate('el => getComputedStyle(el).boxShadow')
    assert 'linear-gradient' not in card_hot.evaluate('el => getComputedStyle(el).backgroundImage')

    # Badges reuse the card ramp: deep-deal badge is redder than the -10% badge
    hot_badge_bg = card_hot.locator('.badge-dif').evaluate('el => el.style.getPropertyValue("background")')
    cold_badge_bg = card_cold.locator('.badge-dif').evaluate('el => el.style.getPropertyValue("background")')
    assert 'rgba(' in hot_badge_bg
    assert 'rgba(' in cold_badge_bg
    assert hot_badge_bg != cold_badge_bg



def test_discount_heatmap_toolbar_toggle(page: Page):
    # Seed a verified deal so the card heats deterministically by its blend
    seed_verified_deal(page)
    page.wait_for_selector('#card-cheapest.tp-heat-blend')
    heat_btn = page.locator('#tp-bar-heat-btn')
    assert 'tp-active' in (heat_btn.get_attribute('class') or '')
    assert heat_btn.get_attribute('data-heatmap-state') == 'all'
    # Unverified card also heats in default 'all' state
    assert 'tp-heat-blend' in (page.locator('#card-expensive').get_attribute('class') or '')

    # Click 1: toggle to 'verified' deals only (no fallbacks / unverified)
    heat_btn.click()
    page.wait_for_function("() => document.querySelector('#tp-bar-heat-btn')?.getAttribute('data-heatmap-state') === 'verified'", timeout=5000)
    assert 'tp-active' in (heat_btn.get_attribute('class') or '')
    assert 'tp-heat-verified' in (heat_btn.get_attribute('class') or '')
    assert 'Geprüft' in (heat_btn.inner_text() or '')
    # Verified card still heats
    assert 'tp-heat-blend' in (page.locator('#card-cheapest').get_attribute('class') or '')
    # Unverified card no longer heats
    assert 'tp-heat-blend' not in (page.locator('#card-expensive').get_attribute('class') or '')

    # Click 2: toggle heatmap OFF
    heat_btn.click()
    page.wait_for_function("() => !document.querySelector('#tp-bar-heat-btn')?.classList.contains('tp-active') && !document.querySelector('#card-cheapest')?.classList.contains('tp-heat-blend')", timeout=5000)

    assert 'tp-active' not in (heat_btn.get_attribute('class') or '')
    assert heat_btn.get_attribute('data-heatmap-state') == 'off'
    assert 'tp-heat-blend' not in (page.locator('#card-cheapest').get_attribute('class') or '')
    assert 'tp-heat-blend' not in (page.locator('#card-expensive').get_attribute('class') or '')
    # Verified class survives without heat: state signal is heat-independent
    assert 'tp-is-verified' in (page.locator('#card-cheapest').get_attribute('class') or '')

    # Click 3: toggle heatmap back to 'all'
    heat_btn.click()
    page.wait_for_selector('#card-cheapest.tp-heat-blend', state='attached', timeout=5000)

    assert 'tp-active' in (heat_btn.get_attribute('class') or '')
    assert heat_btn.get_attribute('data-heatmap-state') == 'all'
    assert 'tp-heat-blend' in (page.locator('#card-cheapest').get_attribute('class') or '')
    assert 'tp-heat-blend' in (page.locator('#card-expensive').get_attribute('class') or '')


def test_suite_filter_bar_grouping(page: Page):
    assert page.evaluate("() => document.getElementById('tp-bar-filter-btn').closest('.tp-group').classList.contains('tp-group-filter')")
    assert page.evaluate("() => document.getElementById('tp-bar-heat-btn').closest('.tp-group').classList.contains('tp-group-view')")
    assert page.evaluate("() => document.querySelector('.tp-group-filter').getAttribute('aria-label')") == 'Filter'
    assert page.evaluate("() => document.querySelector('.tp-group-view').getAttribute('aria-label')") == 'Ansicht – entfernt nichts'
    assert page.evaluate("() => document.querySelector('.tp-group-deals').getAttribute('aria-label')") == 'Sortieren'
    assert page.evaluate("() => ['#tp-bar-weight-wrapper', '#tp-bar-horizon-wrapper', '#tp-bar-minpoints-wrapper'].every(s => document.querySelector(s).closest('#tp-bar-calc-popover') !== null)")
    assert page.evaluate("() => document.getElementById('tp-bar-calc-popover').closest('.tp-group-deals') !== null")
    assert page.evaluate("() => document.getElementById('tp-bar-calc-btn').closest('.tp-group-deals') !== null")



def test_discount_heatmap_bar_toggle_controls_heat(page: Page):
    # Seed a verified deal so the card heats deterministically by its blend
    seed_verified_deal(page)
    page.wait_for_selector('#card-cheapest.tp-heat-blend')

    # Step 1: Click once -> 'verified' state (verified deal still heats)
    page.click('#tp-bar-heat-btn')
    page.wait_for_function("() => document.querySelector('#tp-bar-heat-btn')?.getAttribute('data-heatmap-state') === 'verified'", timeout=5000)
    assert 'tp-heat-blend' in (page.locator('#card-cheapest').get_attribute('class') or '')

    # Step 2: Click again -> off (heat removed)
    page.click('#tp-bar-heat-btn')
    page.wait_for_function("() => !document.querySelector('#card-cheapest')?.classList.contains('tp-heat-blend')", timeout=5000)
    assert 'tp-heat-blend' not in (page.locator('#card-cheapest').get_attribute('class') or '')

    # Step 3: Click again -> re-enable (all)
    page.click('#tp-bar-heat-btn')
    page.wait_for_selector('#card-cheapest.tp-heat-blend', state='attached', timeout=5000)
    assert 'tp-heat-blend' in (page.locator('#card-cheapest').get_attribute('class') or '')



def test_sort_by_discount(page: Page):
    open_settings(page)
    page.click('#tp-root >> label[for="tp-sort-discount"]')
    page.click('#tp-root >> #tp-btn-save')

    # Card 1 has 67% discount, Card 4 has 50% discount
    cards = page.locator('#product-list .Plugin_Product')
    first_id = cards.nth(0).get_attribute('id')
    second_id = cards.nth(1).get_attribute('id')
    assert first_id == 'card-cheapest'  # 67%
    assert second_id == 'card-iphone'  # 50%



def test_empty_state_notice_and_actions(page: Page):
    # No notice on an unfiltered page, then empty state once Filtern removes
    # all cards — Ungeprüfte plus Min-Angebote for the one verified card.
    assert not page.locator('#tp-empty-state-notice').is_visible()
    prev_min = page.evaluate("() => window.ToppreiseSuite.CONFIG.MIN_OFFERS")
    prev_min_enabled = page.evaluate("() => window.ToppreiseSuite.CONFIG.FILTER_MIN_ENABLED")
    seed_verified_deal(page, '797571', {'tiefstpreis': 100, 'hoechstpreis': 200})
    page.evaluate("() => { window.ToppreiseSuite.updateConfig('HIDE_UNCHECKED_MODE', 'hide'); window.ToppreiseSuite.updateConfig('FILTER_MIN_MODE', 'hide'); }")
    page.evaluate("() => window.ToppreiseSuite.updateConfig('BESTPREISE_HIDE_UNCHECKED', true)")
    page.evaluate("() => { window.ToppreiseSuite.updateConfig('FILTER_MIN_ENABLED', true); window.ToppreiseSuite.updateConfig('MIN_OFFERS', 99); }")
    # 4 unscanned cards via Ungeprüfte, the verified card via Min-Angebote
    page.wait_for_selector('#tp-empty-state-notice')

    notice = page.locator('#tp-empty-state-notice')
    assert notice.is_visible()
    assert f'Alle {page.locator("#product-list .Plugin_Product").count()} Angebote' in (notice.text_content() or '')

    # Hidden-only empty state (no reveal button): notice stays until filters are toggled off
    assert page.locator('#tp-empty-reveal-btn').count() == 0
    assert 'tp-reveal-all' not in (page.locator('body').get_attribute('class') or '')
    assert notice.is_visible()
    # Clicking "⏸️ Filter pausieren" pauses all filters without erasing rules and restores cards
    page.click('#tp-empty-toggle-filters-btn')
    assert not page.locator('#tp-empty-state-notice').is_visible()
    assert page.locator('#card-cheapest').is_visible()
    assert page.evaluate("() => window.ToppreiseSuite.CONFIG.FILTERS_ENABLED") is False
    assert page.evaluate("() => window.ToppreiseSuite.CONFIG.FILTER_MIN_ENABLED") is True
    assert page.evaluate("() => window.ToppreiseSuite.CONFIG.BESTPREISE_HIDE_UNCHECKED") is True
    page.evaluate(f"() => {{ window.ToppreiseSuite.updateConfig('FILTERS_ENABLED', true); window.ToppreiseSuite.updateConfig('BESTPREISE_HIDE_UNCHECKED', false); window.ToppreiseSuite.updateConfig('MIN_OFFERS', {prev_min}); window.ToppreiseSuite.updateConfig('FILTER_MIN_ENABLED', {str(prev_min_enabled).lower()}); }}")



def test_real_deal_threshold_quick_selector(page: Page):
    thresh_input = page.locator('#tp-floating-threshold-input')
    cta_main = page.locator('#tp-floating-check-main')

    assert thresh_input.is_visible()
    assert thresh_input.input_value() == '≥30%'
    # Initially at 30%, 3 cards qualify (-67%, -35%, -50%)
    assert '💰 3 verifizieren' in (cta_main.text_content() or '')

    # Change to >= 50% via text input
    thresh_input.fill('50')
    thresh_input.press('Enter')
    assert thresh_input.input_value() == '≥50%'

    # At 50%, only 2 cards qualify (-67%, -50%) -> count updates live to (2)
    assert '💰 2 verifizieren' in (cta_main.text_content() or '')



def test_filter_bar_hidden_on_product_detail_page(page: Page):
    # Simulate product detail page
    page.evaluate('''() => {
        document.body.className = 'color_bg Page_Product';
        document.body.setAttribute('data-current_url', '/preisvergleich/TV-Geraete/SHARP-55HR7265E-p840582');
        window.ToppreiseSuite?.processListings?.();
    }''')
    page.wait_for_selector('#tp-suite-filter-bar', state='detached', timeout=5000)

    # Filter bar must be completely absent on product detail page
    filter_bar = page.locator('#tp-suite-filter-bar')
    assert filter_bar.count() == 0

    # Settings FAB is still available
    fab = page.locator('#tp-root >> #tp-settings-fab')
    assert fab.is_visible()



def test_deal_features_enabled_on_category_page(page: Page):
    # Hide-pins: count/title asserts below assume Verbergen removal, not Dimmen
    page.evaluate("() => { window.ToppreiseSuite.updateConfig('FILTER_NEG_MODE', 'hide'); window.ToppreiseSuite.updateConfig('DEALER_MODE', 'hide'); window.ToppreiseSuite.updateConfig('FILTER_NEG_ENABLED', true); }")
    # Simulate standard category/search listing page
    page.evaluate('''() => {
        document.body.className = 'color_bg Page_Browsing';
        document.body.setAttribute('data-current_url', '/produktsuche/TV-Video/TV-Geraete-Zubehoer/TV-Geraete-c986');
        window.ToppreiseSuite?.processListings?.();
    }''')
    page.wait_for_selector('#tp-suite-filter-bar', state='visible', timeout=5000)

    # Filter bar itself is visible on category listings
    filter_bar = page.locator('#tp-suite-filter-bar')
    assert filter_bar.is_visible()

    # Filter controls live in the unified popover — open it first
    _open_filter_popover(page)
    assert page.locator('#tp-bar-filter-btn').is_visible()
    assert page.locator('#tp-bar-filter-btn .tp-btn-label').inner_text() == '🧹 Filter'
    assert page.locator('#tp-filter-count').inner_text() == '2'
    # Zero-count badges are hidden (no empty pills); non-zero badge shows
    assert page.locator('#tp-bar-bestpreise-count').evaluate('el => getComputedStyle(el).display') == 'none'
    assert page.locator('#tp-filter-count').evaluate('el => getComputedStyle(el).display') != 'none'
    assert 'Filter – Verbergen (2)' in (page.locator('#tp-bar-filter-btn').get_attribute('title') or '')
    _open_filter_popover(page)
    assert page.locator('#tp-inline-negative-input').is_visible()
    assert page.locator('select[data-mode-key="FILTER_NEG_MODE"]').input_value() == 'hide'
    assert page.locator('select[data-mode-key="FILTER_NEG_MODE"]').is_visible()
    assert page.locator('#tp-suite-filter-bar .tp-mini-state').count() == 0

    # Category deal check and heatmap features are visible
    assert page.locator('#tp-bar-heat-btn').is_visible()
    # Berechnungsparameter live behind the calc popover (browse heat uses them)
    assert page.locator('#tp-bar-calc-btn').is_visible()
    assert 'Pkt' in (page.locator('#tp-bar-calc-summary').inner_text() or '')
    page.click('#tp-bar-calc-btn')
    assert page.locator('#tp-bar-weight-wrapper').is_visible()
    assert page.locator('#tp-bar-horizon-wrapper').is_visible()
    assert page.locator('#tp-bar-minpoints-wrapper').is_visible()
    assert page.locator('#tp-floating-check-cta').is_visible()

    # Claimed discount threshold dropdown remains hidden; Tiefstpreis-Sortierung is visible on produktsuche
    assert page.locator('#tp-bar-bestpreise-btn').is_visible()
    assert not page.locator('#tp-floating-threshold-input').is_visible()

def test_bar_buttons_distinguish_view_peek_from_unchecked_filter(page: Page):
    # Unified filter popover: the single filter button owns per-cause rows;
    # the unchecked row cycles Normal → Dimmen → Verbergen → Normal.
    _open_filter_popover(page)
    assert page.locator('#tp-suite-filter-bar #tp-bar-filter-btn').count() == 1
    unchecked_btn = page.locator('select[data-mode-key="HIDE_UNCHECKED_MODE"]')
    assert unchecked_btn.input_value() == 'off'
    _open_filter_popover(page)
    unchecked_btn.select_option('dim')
    assert unchecked_btn.input_value() == 'dim'
    assert page.evaluate("() => window.ToppreiseSuite.CONFIG.BESTPREISE_HIDE_UNCHECKED") is True
    unchecked_btn.select_option('hide')
    assert unchecked_btn.input_value() == 'hide'
    assert page.evaluate("() => window.ToppreiseSuite.CONFIG.HIDE_UNCHECKED_MODE") == 'hide'
    assert page.evaluate("() => window.ToppreiseSuite.CONFIG.BESTPREISE_HIDE_UNCHECKED") is True
    unchecked_btn.select_option('highlight')
    assert unchecked_btn.input_value() == 'highlight'
    assert page.evaluate("() => window.ToppreiseSuite.CONFIG.HIDE_UNCHECKED_MODE") == 'highlight'
    assert page.evaluate("() => window.ToppreiseSuite.CONFIG.BESTPREISE_HIDE_UNCHECKED") is True
    unchecked_btn.select_option('off')
    assert unchecked_btn.input_value() == 'off'
    assert page.evaluate("() => window.ToppreiseSuite.CONFIG.BESTPREISE_HIDE_UNCHECKED") is False

def test_unchecked_filter_deterministic_regardless_of_checks(page: Page):
 # Loupe-click regression: enabling Ungeprüfte on a checkless page hides
 # unchecked cards immediately (with the empty-state off-ramp), and adding
 # a check later changes nothing about the others' visibility.
 page.evaluate("() => window.ToppreiseSuite.updateConfig('HIDE_UNCHECKED_MODE', 'hide')")
 page.evaluate("() => window.ToppreiseSuite.updateConfig('BESTPREISE_HIDE_UNCHECKED', true)")
 page.wait_for_selector('#tp-empty-state-notice')
 assert page.locator('#card-cheapest').evaluate("e => getComputedStyle(e).display") == 'none'
 seed_verified_deal(page, '797571', {'tiefstpreis': 100, 'hoechstpreis': 200})
 page.wait_for_selector('#card-cheapest.tp-is-verified')
 assert page.locator('#card-cheapest').is_visible()
 assert page.locator('#card-negative').evaluate("e => getComputedStyle(e).display") == 'none'
 assert not page.locator('#tp-empty-state-notice').is_visible()
 page.evaluate("() => window.ToppreiseSuite.updateConfig('BESTPREISE_HIDE_UNCHECKED', false)")
 assert page.locator('#card-negative').is_visible()


def test_fallback_bar_pill_toggles_vortief_exclusion(page: Page):
    seed_verified_deal(page, '797571', {'tiefstpreis': 1800, 'previousLow': 2000, 'dataPointCount': 3})
    page.evaluate("() => window.ToppreiseSuite.updateConfig('BESTPREISE_INCLUDE_VORTIEF', true)")
    _open_filter_popover(page)
    vortief_btn = page.locator('select[data-mode-key="VORTIEF_MODE"]')
    # Normal: fallback shown, row badge hidden
    assert vortief_btn.input_value() == 'off'
    assert page.locator('#card-cheapest').is_visible()
    assert page.locator('[data-row-count="vortief"]').evaluate('el => getComputedStyle(el).display') == 'none'
    # Normal -> Dimmen: fallback dimmed, row badge + dim counter show
    vortief_btn.select_option('dim')
    assert vortief_btn.input_value() == 'dim'
    assert page.evaluate("() => window.ToppreiseSuite.CONFIG.BESTPREISE_INCLUDE_VORTIEF") is False
    page.wait_for_selector('#card-cheapest.tp-dimmed', state='attached')
    assert page.locator('#card-cheapest').is_visible()
    assert page.locator('[data-row-count="vortief"]').evaluate('el => getComputedStyle(el).display') != 'none'
    assert int(page.locator('#tp-filter-dim-count').inner_text()) >= 1
    # Dimmen -> Verbergen: fallback removed, header count + row badge show
    vortief_btn.select_option('hide')
    assert vortief_btn.input_value() == 'hide'
    page.wait_for_function("() => getComputedStyle(document.querySelector('#card-cheapest')).display === 'none'")
    assert page.locator('[data-row-count="vortief"]').evaluate('el => getComputedStyle(el).display') != 'none'
    assert page.locator('#tp-filter-count').evaluate('el => getComputedStyle(el).display') != 'none'
    # Verbergen -> Hervorheben: card visible, highlighted inner border, badge visible
    vortief_btn.select_option('highlight')
    assert vortief_btn.input_value() == 'highlight'
    page.wait_for_function("() => getComputedStyle(document.querySelector('#card-cheapest')).display !== 'none'")
    page.wait_for_selector('#card-cheapest.tp-highlighted', state='attached')
    assert page.locator('[data-row-count="vortief"]').evaluate('el => getComputedStyle(el).display') != 'none'
    # Hervorheben -> Normal: fallback back, badge hidden
    vortief_btn.select_option('off')
    assert vortief_btn.input_value() == 'off'
    assert page.evaluate("() => window.ToppreiseSuite.CONFIG.BESTPREISE_INCLUDE_VORTIEF") is True
    page.wait_for_function("() => getComputedStyle(document.querySelector('#card-cheapest')).display !== 'none'")
    assert page.locator('[data-row-count="vortief"]').evaluate('el => getComputedStyle(el).display') == 'none'


def test_fallback_row_badge_counts_hidden_and_dimmed(page: Page):
    # Row badge shows the fallback count in both modes; dimmed fallbacks also surface via the dim counter.
    seed_verified_deal(page, '797571', {'tiefstpreis': 1800, 'previousLow': 2000, 'dataPointCount': 3})
    page.evaluate("() => window.ToppreiseSuite.updateConfig('BESTPREISE_INCLUDE_VORTIEF', false)")
    page.evaluate("() => window.ToppreiseSuite.updateConfig('VORTIEF_MODE', 'hide')")
    page.wait_for_function("() => getComputedStyle(document.querySelector('[data-row-count=\"vortief\"]')).display !== 'none'", timeout=5000)
    assert page.locator('[data-row-count="vortief"]').evaluate('el => getComputedStyle(el).display') != 'none'
    assert page.locator('#card-cheapest').evaluate('e => getComputedStyle(e).display') == 'none'
    page.evaluate("() => window.ToppreiseSuite.updateConfig('VORTIEF_MODE', 'dim')")
    page.wait_for_function("() => getComputedStyle(document.querySelector('[data-row-count=\"vortief\"]')).display !== 'none' && document.querySelector('#card-cheapest')?.classList.contains('tp-dimmed')", timeout=5000)
    assert page.locator('[data-row-count="vortief"]').evaluate('el => getComputedStyle(el).display') != 'none'
    assert 'tp-dimmed' in (page.locator('#card-cheapest').get_attribute('class') or '')
    assert page.locator('#card-cheapest').is_visible()
    assert page.locator('#card-cheapest').get_attribute('title') == 'Gedimmt: Fallback-Tief'
    page.evaluate("() => { window.ToppreiseSuite.updateConfig('BESTPREISE_INCLUDE_VORTIEF', true); window.ToppreiseSuite.updateConfig('VORTIEF_MODE', 'dim'); }")
    page.wait_for_function("() => !document.querySelector('#card-cheapest')?.classList.contains('tp-dimmed')", timeout=5000)
    assert page.locator('#card-cheapest').get_attribute('title') is None


def test_filter_popover_dim_mode(page: Page):
    page.evaluate("() => { window.ToppreiseSuite.updateConfig('FILTER_NEG_ENABLED', true); window.ToppreiseSuite.updateConfig('FILTER_NEG_MODE', 'hide'); window.ToppreiseSuite.updateConfig('NEGATIVE_TERMS', ''); }")
    # Neg term matching 1 card hides it; the cycle button walks Verbergen -> Normal -> Dimmen -> Verbergen
    _open_filter_popover(page)
    drop_store_filter(page)
    page.fill('#tp-inline-negative-input', 'Silikon')
    page.dispatch_event('#tp-inline-negative-input', 'input')
    page.wait_for_selector('#card-negative.tp-filtered', state='attached')
    assert 'tp-filtered' in (page.locator('#card-negative').get_attribute('class') or '')
    assert page.locator('#tp-filter-count').inner_text() == '1'
    assert page.locator('#tp-filter-count').is_visible()
    # hide -> Normal: filter off, card back with no removal, count hidden
    _open_filter_popover(page)
    mode_btn = page.locator('select[data-mode-key="FILTER_NEG_MODE"]')
    assert mode_btn.count() == 1
    assert mode_btn.input_value() == 'hide'
    mode_btn.select_option('highlight')
    assert mode_btn.input_value() == 'highlight'
    page.wait_for_selector('#card-negative.tp-highlighted', state='attached')
    assert 'tp-highlighted' in (page.locator('#card-negative').get_attribute('class') or '')
    assert 'tp-filtered' not in (page.locator('#card-negative').get_attribute('class') or '')
    assert page.locator('#card-negative').is_visible()
    mode_btn.select_option('off')
    assert mode_btn.input_value() == 'off'
    page.wait_for_selector('#card-negative:not(.tp-filtered)', state='visible')
    assert 'tp-filtered' not in (page.locator('#card-negative').get_attribute('class') or '')
    assert page.locator('#card-negative').is_visible()
    assert page.locator('#tp-filter-count').evaluate('el => getComputedStyle(el).display') == 'none'
    # Normal -> Dimmen: mode flips, card dims, dim badge shows
    mode_btn.select_option('dim')
    assert mode_btn.input_value() == 'dim'
    page.wait_for_selector('#card-negative.tp-dimmed', state='attached')
    assert 'tp-dimmed' in (page.locator('#card-negative').get_attribute('class') or '')
    assert 'tp-filtered' not in (page.locator('#card-negative').get_attribute('class') or '')
    assert page.locator('#card-negative').is_visible()
    assert page.locator('#tp-filter-count').evaluate('el => getComputedStyle(el).display') == 'none'
    assert page.locator('#tp-filter-dim-count').inner_text() == '1'
    assert page.locator('#tp-filter-dim-count').is_visible()
    assert page.locator('#card-negative').get_attribute('title') == 'Gedimmt: Begriff: „silikon“'
    # Dimmen -> Verbergen: direct switch back on the same row
    mode_btn.select_option('hide')
    assert mode_btn.input_value() == 'hide'
    page.wait_for_selector('#card-negative.tp-filtered', state='attached')
    assert 'tp-filtered' in (page.locator('#card-negative').get_attribute('class') or '')
    assert page.locator('#card-negative').get_attribute('title') is None
    assert page.locator('#tp-filter-count').inner_text() == '1'
    page.evaluate("() => { window.ToppreiseSuite.updateConfig('NEGATIVE_TERMS', ''); window.ToppreiseSuite.updateConfig('FILTER_NEG_MODE', 'hide'); window.ToppreiseSuite.updateConfig('FILTER_NEG_ENABLED', false); }")



def test_category_page_injects_interactive_deal_badges(page: Page):
    # Simulate category page where cards have no difference badge
    page.evaluate('''() => {
        document.body.className = 'color_bg Page_Browsing';
        document.body.setAttribute('data-current_url', '/produktsuche/TV-Video/TV-Geraete-Zubehoer/TV-Geraete-c986');
        // Remove native badge-dif elements from cards to simulate real category catalog
        document.querySelectorAll('.badge-dif').forEach(b => b.remove());
        window.ToppreiseSuite?.processListings?.();
    }''')
    page.wait_for_selector('.badge-dif.tp-deal-badge-interactive', state='attached', timeout=5000)

    # Verify interactive deal badges are injected on cards
    badges = page.locator('.badge-dif.tp-deal-badge-interactive')
    assert badges.count() > 0
    # Unscanned badges display Prüfen loupe
    first_badge = badges.first
    assert '🔍' in first_badge.inner_text() or 'Prüfen' in first_badge.inner_text()


def test_markup_pill_shows_percent_text(page: Page):
    # Screenshot regression: verified-markup pill rendered ⚠️ with a
    # white-on-white +X% (feed-badge white on the white list-view capsule).
    seed_verified_deal(page, '797573', {'tiefstpreis': 14, 'hoechstpreis': 20})
    page.evaluate('''() => {
        document.body.className = 'color_bg Page_Browsing';
        document.body.setAttribute('data-current_url', '/produktsuche/TV-Video/TV-Geraete-Zubehoer/TV-Geraete-c986');
        window.ToppreiseSuite?.processListings?.();
    }''')
    page.wait_for_selector('#card-negative .badge-dif.tp-deal-pill.tp-deal-not-low')
    pill = page.locator('#card-negative .badge-dif')
    assert '+' in (pill.inner_text() or '')
    assert page.evaluate("() => window.getComputedStyle(document.querySelector('#card-negative .tp-markup-val')).color") != 'rgb(255, 255, 255)'



def test_category_page_applies_thermal_heatmap_based_on_score(page: Page):
    # Seed a verified deal: only verified cards receive thermal heatmap
    seed_verified_deal(page)
    page.wait_for_selector('#card-cheapest.tp-heat-blend')
    card = page.locator('#card-cheapest')
    has_heat = card.evaluate("el => el.classList.contains('tp-heat-blend') || el.style.getPropertyValue('--tp-heat-glow') !== ''")
    assert has_heat

def test_hide_unchecked_toggle_filters_unverified(page: Page):
    # Filtern removes unchecked cards (display:none); hide-pin: dim default would only dim.
    # Seed card 1 as a verified deal; the rest stay unchecked
    page.evaluate("() => window.ToppreiseSuite.updateConfig('HIDE_UNCHECKED_MODE', 'hide')")
    seed_verified_deal(page)
    page.wait_for_selector('#card-cheapest.tp-is-verified')
    assert 'tp-is-unverified' not in (page.locator('#card-negative').get_attribute('class') or '')
    assert 'tp-is-unverified' in (page.locator('#card-negative .badge-dif').get_attribute('class') or '')
    # The popover row switch is the toolbar face of this filter (no modal mirror)
    assert page.locator('#tp-hide-unchecked-toggle').count() == 0
    _open_filter_popover(page)

    # Select switches unchecked cards (Normal -> Dimmen -> Verbergen -> Hervorheben -> Normal)
    unchecked_btn = page.locator('select[data-mode-key="HIDE_UNCHECKED_MODE"]')
    assert unchecked_btn.input_value() == 'off'
    unchecked_btn.select_option('dim')
    assert unchecked_btn.input_value() == 'dim'
    unchecked_btn.select_option('hide')
    assert unchecked_btn.input_value() == 'hide'
    page.wait_for_selector('#card-negative.tp-unchecked-hidden', state='attached')
    assert page.evaluate("() => window.ToppreiseSuite.CONFIG.BESTPREISE_HIDE_UNCHECKED") is True
    assert page.evaluate("() => window.getComputedStyle(document.querySelector('#card-negative')).display") == 'none'
    assert 'tp-unchecked-hidden' not in (page.locator('#card-cheapest').get_attribute('class') or '')
    # Removed-but-unchecked cards stay scan targets: forScan ignores the unchecked cause
    assert page.evaluate("() => window.ToppreiseSuite.isCardFilteredOut(document.querySelector('#card-negative'))") is True
    assert page.evaluate("() => window.ToppreiseSuite.isCardFilteredOut(document.querySelector('#card-negative'), null, { forScan: true })") is False
    assert 'verifizieren' in (page.locator('#tp-floating-check-main').text_content() or '').lower()

    # Select Hervorheben
    unchecked_btn.select_option('highlight')
    assert unchecked_btn.input_value() == 'highlight'
    assert page.evaluate("() => window.ToppreiseSuite.CONFIG.BESTPREISE_HIDE_UNCHECKED") is True
    assert page.evaluate("() => window.ToppreiseSuite.CONFIG.HIDE_UNCHECKED_MODE") == 'highlight'
    page.wait_for_selector('#card-negative.tp-highlighted', state='attached')

    # Select Normal brings unchecked cards back
    unchecked_btn.select_option('off')
    assert unchecked_btn.input_value() == 'off'
    page.wait_for_function("() => !document.getElementById('card-negative').classList.contains('tp-unchecked-hidden')")
    assert page.evaluate("() => window.ToppreiseSuite.CONFIG.BESTPREISE_HIDE_UNCHECKED") is False




def test_category_page_grouped_variant_cards_and_inline_deal_pills(page: Page):
    # Switch mock to realistic Category Browsing mode with real headphones markup
    page.evaluate('''() => {
        document.body.className = 'color_bg Page_Browsing';
        document.body.setAttribute('data-current_url', '/produktsuche/HiFi-Audio/Kopfhoerer/Kopfhoerer-c3308');
        const feed = document.getElementById('product-list');
        if (feed) feed.style.display = 'none';
        if (!document.getElementById('Page_Browsing')) {
            const tmpl = document.getElementById('mock-category-browsing-template');
            if (tmpl) document.body.appendChild(tmpl.content.cloneNode(true));
        }
        window.ToppreiseSuite?.processListings?.();
    }''')
    page.wait_for_selector('#Plugin_ProductCollItem_411970', state='visible', timeout=5000)

    # 1. Verify AirPods 5 collection item remains intact as a grouped family
    coll_item = page.locator('#Plugin_ProductCollItem_411970')
    assert coll_item.is_visible()

    # 2. Verify variants remain inside the collection's related products list (NOT flattened into root)
    rel_list = coll_item.locator('.Plugin_ProductCollectionRelProductsList')
    assert rel_list.is_visible()
    variants = rel_list.locator('.Plugin_Product')
    assert variants.count() == 2

    # 3. Verify deal pills are injected as inline pills inside price information (not 50px absolute circles)
    pills = page.locator('#Page_Browsing .badge-dif.tp-deal-pill')
    assert pills.count() >= 3 # AirPods Pro 3 + 2 AirPods 5 variants

    # 4. Verify unscanned pills display clean "Prüfen" with single magnifying glass (no duplicate loupe artifact)
    first_pill = pills.first
    pill_text = first_pill.inner_text()
    assert 'Prüfen' in pill_text
    assert '🔍' in pill_text
    assert first_pill.locator('.tp-badge-loupe-icon').count() == 0

    # 5. Verify price text is completely visible and NOT obscured by the pill
    price_info = page.locator('#Plugin_Product_492326 .Plugin_PriceInformation')
    assert '170.19' in price_info.inner_text()
    assert price_info.locator('.tp-deal-pill').count() == 1
    avail = page.locator('#Plugin_Product_492326 .Plugin_AvailabilityInformation')
    assert avail.is_visible()

    # 6. Verify subcard variant layout: compact height and pill placed next to variant title
    subcard = page.locator('#Plugin_Product_383251')
    assert subcard.is_visible()
    box = subcard.bounding_box()
    assert box is not None
    assert box['height'] <= 100 # Authentic compact subcard height is ~50-60px, well below the bloated 372px

    # Variant pill is adjacent to title, NOT inside PriceInformation
    subcard_pill = subcard.locator('.badge-dif.tp-deal-pill')
    assert subcard_pill.count() == 1
    assert subcard.locator('.bold + .tp-deal-pill').count() == 1
    assert subcard.locator('.Plugin_PriceInformation .tp-deal-pill').count() == 0

    # 7. Verify deal pill displays icon and text on ONE horizontal line (flex-direction: row, not stacked)
    first_pill_dir = page.evaluate("el => window.getComputedStyle(el).flexDirection", first_pill.element_handle())
    assert first_pill_dir == 'row'
    span_box = first_pill.locator('span').bounding_box()
    p_box = first_pill.locator('p').bounding_box()
    assert span_box is not None and p_box is not None
    assert p_box['x'] > span_box['x'] # Horizontally side-by-side
    assert abs(span_box['y'] - p_box['y']) < 5 # On same vertical baseline/line

    # 8. Verify markup badge and availability checkmark clearance (not cut off at card edge)
    page.evaluate('''() => {
        const card = document.getElementById("Plugin_Product_492326");
        const badge = card.querySelector(".badge-dif");
        badge.className = "badge badge-dif tp-injected-badge tp-deal-pill tp-deal-not-low tp-deal-badge-interactive";
        badge.innerHTML = '<span>⚠️</span><p class="tp-markup-val">+10%</p>';
        
        const priceInfo = card.querySelector(".Plugin_PriceInformation");
        let hist = document.createElement("div");
        hist.className = "tp-card-historical-price tp-is-markup";
        hist.textContent = "Tiefstpreis: CHF 107.10";
        let subline = document.createElement("div");
        subline.className = "tp-card-subline-row";
        subline.innerHTML = '<span class="tp-sparkline-container"><svg class="tp-sparkline" width="50" height="14"></svg></span>';
        subline.insertBefore(hist, subline.firstChild);
        priceInfo.appendChild(subline);
    }''')
    page.locator('#Plugin_Product_492326 .tp-card-subline-row').wait_for(state='attached')
    markup_span = page.locator('#Plugin_Product_492326 .badge-dif span').bounding_box()
    markup_p = page.locator('#Plugin_Product_492326 .badge-dif p').bounding_box()
    assert markup_span is not None and markup_p is not None
    assert markup_p['x'] > markup_span['x'] # +10% is horizontally adjacent to warning icon
    assert abs(markup_span['y'] - markup_p['y']) < 5

    # Checkmark is fully contained within the card and not clipped
    card_box = page.locator('#Plugin_Product_492326').bounding_box()
    avail_box = page.locator('#Plugin_Product_492326 .Plugin_AvailabilityInformation').bounding_box()
    assert card_box is not None and avail_box is not None
    assert avail_box['x'] + avail_box['width'] <= card_box['x'] + card_box['width'] # Checkmark not cut off




def test_category_page_cards_not_dimmed_when_store_filter_active(page: Page):
    # On category pages without store dealer rows, cards should not be dimmed as tp-no-store-offer
    page.evaluate('''() => {
        document.body.className = 'color_bg Page_Browsing';
        document.body.setAttribute('data-current_url', '/produktsuche/HiFi-Audio/Kopfhoerer/Kopfhoerer-c3308');
        const feed = document.getElementById('product-list');
        if (feed) feed.style.display = 'none';
        if (!document.getElementById('Page_Browsing')) {
            const tmpl = document.getElementById('mock-category-browsing-template');
            if (tmpl) document.body.appendChild(tmpl.content.cloneNode(true));
        }
        window.ToppreiseSuite?.updateConfig?.('ACTIVE_STORES', ['Digitec']);
        window.ToppreiseSuite?.processListings?.();
    }''')
    page.wait_for_selector('#Page_Browsing .Plugin_Product', state='attached', timeout=5000)

    # Verify category cards do not have tp-no-store-offer class
    cat_cards = page.locator('#Page_Browsing .Plugin_Product')
    for i in range(cat_cards.count()):
        assert not cat_cards.nth(i).evaluate("el => el.classList.contains('tp-no-store-offer')")



def test_grid_card_title_and_best_price_clearance(page: Page):
    # Test on default feed (/neue-toppreise)
    card = page.locator('#product-list .Plugin_Product').first
    assert card.is_visible()

    # Apply cheapest store class
    page.evaluate('''() => {
        const firstCard = document.querySelector('#product-list .Plugin_Product');
        firstCard.classList.add('tp-is-cheapest');
    }''')

    # Card height remains compact (< 210px)
    box = card.bounding_box()
    assert box is not None
    assert box['height'] < 210



def test_filter_bar_stepper_buttons(page: Page):
    # Stepper lives in the filter popover — open it first
    _open_filter_popover(page)
    # Reset min offers
    page.evaluate("""() => {
        window.ToppreiseSuite.CONFIG.MIN_OFFERS = 0;
        window.ToppreiseSuite.processListings();
    }""")

    val_span = page.locator('#tp-bar-min-val')
    plus_btn = page.locator('#tp-bar-min-plus')
    minus_btn = page.locator('#tp-bar-min-minus')

    assert val_span.text_content() == '0'

    plus_btn.click()
    assert val_span.text_content() == '1'
    assert page.evaluate("() => window.ToppreiseSuite?.CONFIG?.MIN_OFFERS") == 1

    plus_btn.click()
    assert val_span.text_content() == '2'
    assert page.evaluate("() => window.ToppreiseSuite?.CONFIG?.MIN_OFFERS") == 2

    minus_btn.click()
    assert val_span.text_content() == '1'
    assert page.evaluate("() => window.ToppreiseSuite?.CONFIG?.MIN_OFFERS") == 1



def test_inline_negative_input_clear_button(page: Page):
    # Neg input lives in the filter popover — open it first
    _open_filter_popover(page)
    inp = page.locator('#tp-inline-negative-input')
    clear_btn = page.locator('#tp-clear-neg-btn')

    inp.fill('QuickClearTest')
    inp.dispatch_event('input')
    page.wait_for_function("() => window.ToppreiseSuite?.CONFIG?.NEGATIVE_TERMS === 'QuickClearTest'")
    assert clear_btn.is_visible()
    assert page.evaluate("() => window.ToppreiseSuite?.CONFIG?.NEGATIVE_TERMS") == 'QuickClearTest'

    clear_btn.click()
    assert inp.input_value() == ''
    assert not clear_btn.is_visible()
    assert page.evaluate("() => window.ToppreiseSuite?.CONFIG?.NEGATIVE_TERMS") == ''



def test_negative_terms_multi_delimiter_support(page: Page):
    # Test combination of newline, semicolon, and comma delimiters
    page.evaluate("""() => {
        window.ToppreiseSuite.CONFIG.FILTER_NEG_ENABLED = true;
        window.ToppreiseSuite.CONFIG.NEGATIVE_TERMS = "GeForce;\\n4080, NonExistentTerm";
        window.ToppreiseSuite.processListings();
    }""")

    # Both card 1 (contains GeForce) and card 2 (contains 4080) should be filtered
    page.wait_for_selector('#card-cheapest.tp-negative-filtered', state='attached')
    page.wait_for_selector('#card-expensive.tp-negative-filtered', state='attached')

    assert 'tp-negative-filtered' in (page.locator('#card-cheapest').get_attribute('class') or '')
    assert 'tp-negative-filtered' in (page.locator('#card-expensive').get_attribute('class') or '')



def test_bestpreise_filter_bar_toggle_and_state(page: Page):
    # Button lives in the bar Sortieren group (no evacuation)
    btn = page.locator('#tp-bar-bestpreise-btn')
    assert btn.is_visible()
    assert btn.evaluate("e => e.closest('.tp-group-deals') !== null")

    # Toggle Tiefstpreise mode ON
    btn.click()

    # Verify bar accent class and active button state
    assert 'tp-bestpreise-bar' in (page.locator('#tp-suite-filter-bar').get_attribute('class') or '')
    assert 'tp-bestpreise-active' in (btn.get_attribute('class') or '')
    assert page.evaluate("() => window.ToppreiseSuite.CONFIG.BESTPREISE_MODE_ACTIVE") is True


    # Floating check CTA remains visible and interactive in Tiefstpreise mode
    cta = page.locator('#tp-floating-check-cta')
    assert cta.is_visible()

    # Toggle Tiefstpreise mode OFF
    btn.click()
    assert 'tp-bestpreise-bar' not in (page.locator('#tp-suite-filter-bar').get_attribute('class') or '')
    assert 'tp-bestpreise-active' not in (btn.get_attribute('class') or '')
    assert page.evaluate("() => window.ToppreiseSuite.CONFIG.BESTPREISE_MODE_ACTIVE") is False



def test_bestpreise_card_heatmap_and_badge(page: Page):
    # Card 1 (797571, price 1800): New record (median 2400 -> dMed 25%, prevLow 2200 -> dRec 18%) -> blend = 22%
    # Card 2 (797572, price 1100): Matching low (median 1500 -> dMed 27%, dRec 0%) -> blend = 14%
    # Card 3 (797573, price 15): Non-Tiefstpreis (tiefstpreis 10) -> Excluded
    seed_verified_deal(page, '797571', {'tiefstpreis': 1800, 'hoechstpreis': 2600, 'medianPrice': 2400, 'previousLow': 2200, 'isNewAllTimeLow': True, 'realDiscountVsPrevLow': 18, 'dataPointCount': 10})
    seed_verified_deal(page, '797572', {'tiefstpreis': 1100, 'hoechstpreis': 1800, 'medianPrice': 1500, 'isNewAllTimeLow': False, 'realDiscountVsMedian': 27, 'dataPointCount': 15}, clear=False)
    seed_verified_deal(page, '797573', {'tiefstpreis': 10, 'hoechstpreis': 25, 'isNewAllTimeLow': False, 'dataPointCount': 10}, clear=False)
    seed_bestpreise_trio(page)

    # Card 1: New Record -> ribbon carries the blend (⚖️ -22%), card burns with it
    card1_badge = page.locator('#card-cheapest .badge-dif')
    assert 'tp-deal-new-record' in (card1_badge.get_attribute('class') or '')
    assert '⚖️' in (card1_badge.text_content() or '')
    assert '-22%' in (card1_badge.text_content() or '')

    card1_subline = page.locator('#card-cheapest .tp-card-historical-price.tp-is-record-low')
    assert '📉 CHF 2200.00 (-18%)' in (card1_subline.text_content() or '')
    assert '📊 (Ø: Lifetime): CHF 2400.00 (-25%)' in (card1_subline.text_content() or '')

    # Card 2: Matching Low -> ribbon carries the blend (⚖️ -14%) with median subline
    card2_badge = page.locator('#card-expensive .badge-dif')
    assert 'tp-deal-alltime-low' in (card2_badge.get_attribute('class') or '')
    assert '⚖️' in (card2_badge.text_content() or '')
    assert '-14%' in (card2_badge.text_content() or '')

    card2_subline = page.locator('#card-expensive .tp-card-historical-price.tp-is-at-low')
    assert 'CHF 1500.00 (-27%)' in (card2_subline.text_content() or '')

    # Card 3: Scanned Non-Tiefstpreis -> stays visible with truthful Aufschlag badge (never removed)
    assert 'tp-filtered' not in (page.locator('#card-negative').get_attribute('class') or '')
    assert page.locator('#card-negative').is_visible()
    assert 'Aufschlag' in (page.locator('#card-negative .badge-dif').text_content() or '')

    # Unscanned card: Stays visible with interactive loupe in Tiefstpreise mode (Streaming UI)
    assert page.locator('#card-low-offers').is_visible()
    uncached_badge = page.locator('#card-low-offers .badge-dif')
    assert 'tp-deal-loading' not in (uncached_badge.get_attribute('class') or '')

    # Toggle Tiefstpreise mode OFF -> verified badges keep truthful event-% (no longer site Differenz)
    page.evaluate("""() => {
        window.ToppreiseSuite.CONFIG.BESTPREISE_MODE_ACTIVE = false;
        window.ToppreiseSuite.processListings();
    }""")
    assert 'tp-vortief-excluded' not in (page.locator('#card-negative').get_attribute('class') or '')
    assert 'tp-unchecked-hidden' not in (page.locator('#card-negative').get_attribute('class') or '')
    assert 'tp-deal-new-record' not in (page.locator('#card-cheapest .badge-dif').get_attribute('class') or '')
    assert '-22%' in (page.locator('#card-cheapest .badge-dif').text_content() or '')



def test_bestpreise_sorting_by_blend(page: Page):
    # Setup 3 products with different blends at 50/50:
    # Card 1 (797571, price 1800): new record, dMed 25% + dRec 18% -> blend 22%
    # Card 2 (797572, price 1100): at-low, no record, dMed 68% -> blend 34%
    # Card 3 (797573, price 15): new record, dMed 50% + dRec 25% -> blend 38%
    # Sort order follows the ribbon number: Card 3 (38) -> Card 2 (34) -> Card 1 (22).
    seed_verified_deal(page, '797571', {'tiefstpreis': 1800, 'hoechstpreis': 2600, 'medianPrice': 2400, 'previousLow': 2200, 'isNewAllTimeLow': True, 'realDiscountVsPrevLow': 18, 'dataPointCount': 10})
    seed_verified_deal(page, '797572', {'tiefstpreis': 1100, 'hoechstpreis': 3500, 'medianPrice': 3437, 'isNewAllTimeLow': False, 'dataPointCount': 15}, clear=False)
    seed_verified_deal(page, '797573', {'tiefstpreis': 15, 'hoechstpreis': 40, 'medianPrice': 30, 'previousLow': 20, 'isNewAllTimeLow': True, 'realDiscountVsPrevLow': 25, 'dataPointCount': 12}, clear=False)
    seed_bestpreise_trio(page)

    card_ids = page.evaluate("""() => {
        const cards = Array.from(document.querySelectorAll('#product-list .Plugin_Product'));
        return cards.map(c => c.id);
    }""")
    # Blends: Card 3 (38) -> Card 2 (34) -> Card 1 (22)
    assert card_ids[0] == 'card-negative'   # blend 38%
    assert card_ids[1] == 'card-expensive'  # blend 34%
    assert card_ids[2] == 'card-cheapest'   # blend 22%

def test_bestpreise_sorting_at_100rek_follows_blend(page: Page):
    # At 100% Rekord the blend is the record leg: non-records collapse to the
    # >= 1 clamp and sort last — intended consequence of a 100% Rekord mix.
    # Card 3 (Rek 25%) -> Card 1 (Rek 18%) -> Card 2 (Ø-only, blend -1%).
    # The ribbon shows the same -1%.
    seed_verified_deal(page, '797571', {'tiefstpreis': 1800, 'hoechstpreis': 2600, 'medianPrice': 2400, 'previousLow': 2200, 'isNewAllTimeLow': True, 'realDiscountVsPrevLow': 18, 'dataPointCount': 10})
    seed_verified_deal(page, '797572', {'tiefstpreis': 1100, 'hoechstpreis': 3500, 'medianPrice': 3437, 'isNewAllTimeLow': False, 'dataPointCount': 15}, clear=False)
    seed_verified_deal(page, '797573', {'tiefstpreis': 15, 'hoechstpreis': 40, 'medianPrice': 30, 'previousLow': 20, 'isNewAllTimeLow': True, 'realDiscountVsPrevLow': 25, 'dataPointCount': 12}, clear=False)
    page.evaluate("""() => {
        window.ToppreiseSuite.CONFIG.BESTPREISE_WEIGHT_RECORD = 1.0;
        window.ToppreiseSuite.CONFIG.BESTPREISE_MODE_ACTIVE = true;
        window.ToppreiseSuite.processListings();
    }""")

    card_ids = page.evaluate("""() => {
        const cards = Array.from(document.querySelectorAll('#product-list .Plugin_Product'));
        return cards.map(c => c.id);
    }""")
    assert card_ids[0] == 'card-negative'   # blend 25%
    assert card_ids[1] == 'card-cheapest'   # blend 18%
    assert card_ids[2] == 'card-expensive'  # blend 1% (Ø-only at 100% Rek)
    assert '-1%' in (page.locator('#card-expensive .badge-dif').text_content() or '')

def test_bestpreise_sorting_nested_wrappers(page: Page):
    # Dynamically wrap each product card in a nested column/cell hierarchy to simulate real site layout:
    # <div id="product-list"><div class="row"><div class="col-md-3 cell-1"><card1>...
    page.evaluate("""() => {
        const list = document.getElementById('product-list');
        const cards = Array.from(list.querySelectorAll('.Plugin_Product'));
        cards.forEach((c, idx) => {
            const col = document.createElement('div');
            col.className = 'col-md-3 custom-col-wrapper';
            col.id = 'col-wrapper-' + idx;
            list.appendChild(col);
            col.appendChild(c);
        });
    }""")
    # Card 1 -> blend 9%, Card 2 -> blend 30%, Card 3 -> blend 52%
    seed_verified_deal(page, '797571', {'tiefstpreis': 1800, 'hoechstpreis': 2400, 'medianPrice': 2200, 'isNewAllTimeLow': False, 'dataPointCount': 10})
    seed_verified_deal(page, '797572', {'tiefstpreis': 1100, 'hoechstpreis': 3000, 'medianPrice': 2750, 'isNewAllTimeLow': False, 'dataPointCount': 10}, clear=False)  # dMed 60%, no record -> blend 30%
    seed_verified_deal(page, '797573', {'tiefstpreis': 15, 'hoechstpreis': 50, 'medianPrice': 40, 'previousLow': 25, 'isNewAllTimeLow': True, 'realDiscountVsPrevLow': 40, 'dataPointCount': 10}, clear=False)  # dMed 63%, dRec 40% -> blend 52%
    seed_bestpreise_trio(page)

    # Verify column wrappers were reordered by blend % (badge = heat = sort):
    # Card 3 (blend 52%) -> Card 2 (blend 30%) -> Card 1 (blend 9%)
    wrapper_ids = page.evaluate("""() => {
        const wrappers = Array.from(document.querySelectorAll('#product-list .custom-col-wrapper'));
        return wrappers.map(w => w.querySelector('.Plugin_Product')?.id);
    }""")
    assert wrapper_ids[0] == 'card-negative'   # Card 3 (blend 52%)
    assert wrapper_ids[1] == 'card-expensive'  # Card 2 (blend 30%)
    assert wrapper_ids[2] == 'card-cheapest'   # Card 1 (blend 9%)


def test_tiefstpreis_sort_visible_on_search_page(page: Page):
    # Search context: Page_Browsing class (shared with katalog) + produktsuche URL (the discriminator)
    page.evaluate('''() => {
        document.body.className = 'color_bg Page_Browsing';
        document.body.setAttribute('data-current_url', '/produktsuche/TV-Video/TV-Geraete-Zubehoer/TV-Geraete-c986');
        window.ToppreiseSuite?.processListings?.();
    }''')
    page.wait_for_selector('#tp-suite-filter-bar', state='visible', timeout=5000)

    # Same blends as test_bestpreise_sorting_by_blend: 797573 (38) > 797572 (34) > 797571 (22)
    seed_verified_deal(page, '797571', {'tiefstpreis': 1800, 'hoechstpreis': 2600, 'medianPrice': 2400, 'previousLow': 2200, 'isNewAllTimeLow': True, 'realDiscountVsPrevLow': 18, 'dataPointCount': 10})
    seed_verified_deal(page, '797572', {'tiefstpreis': 1100, 'hoechstpreis': 3500, 'medianPrice': 3437, 'isNewAllTimeLow': False, 'dataPointCount': 15}, clear=False)
    seed_verified_deal(page, '797573', {'tiefstpreis': 15, 'hoechstpreis': 40, 'medianPrice': 30, 'previousLow': 20, 'isNewAllTimeLow': True, 'realDiscountVsPrevLow': 25, 'dataPointCount': 12}, clear=False)

    natural = page.evaluate("() => Array.from(document.querySelectorAll('#product-list .Plugin_Product')).map(c => c.id)")
    assert natural.index('card-cheapest') < natural.index('card-expensive') < natural.index('card-negative')

    # Sort button visible under action name; filter rows are universal
    btn = page.locator('#tp-bar-bestpreise-btn')
    assert btn.is_visible()
    assert 'Tiefstpreis-Sortierung' in (btn.inner_text() or '')
    assert page.evaluate("() => document.querySelector('[data-filter-row=\"unchecked\"]').style.display") != 'none'
    assert page.evaluate("() => document.querySelector('[data-filter-row=\"vortief\"]').style.display") != 'none'

    # Mode on overrides site order with badge-% order
    page.evaluate("() => window.ToppreiseSuite.updateConfig('BESTPREISE_MODE_ACTIVE', true)")
    ordered = page.evaluate("() => Array.from(document.querySelectorAll('#product-list .Plugin_Product')).map(c => c.id)")
    assert ordered[:3] == ['card-negative', 'card-expensive', 'card-cheapest']

    # Mode off restores natural (site) order
    page.evaluate("() => window.ToppreiseSuite.updateConfig('BESTPREISE_MODE_ACTIVE', false)")
    restored = page.evaluate("() => Array.from(document.querySelectorAll('#product-list .Plugin_Product')).map(c => c.id)")
    assert restored.index('card-cheapest') < restored.index('card-expensive') < restored.index('card-negative')



def test_realistic_page_layout_sidebar_and_tabs_preserved_in_bestpreise_mode(page: Page):
    # Verify sidebar and navigation tabs are present and visible in mock fixture
    assert page.locator('#sidebar-categories').is_visible()
    assert page.locator('#feed-tabs').is_visible()
    assert page.locator('#timeframe-filter').is_visible()
    assert page.locator('#main-content').is_visible()

    # Toggle Tiefstpreise mode ON
    page.click('#tp-bar-bestpreise-btn')

    # Sidebar, tabs, and layout rows MUST remain 100% visible
    assert page.locator('#sidebar-categories').is_visible()
    assert page.locator('#feed-tabs').is_visible()
    assert page.locator('#timeframe-filter').is_visible()
    assert page.locator('#main-content').is_visible()

    # Toggle Tiefstpreise mode OFF
    page.click('#tp-bar-bestpreise-btn')
    assert page.locator('#sidebar-categories').is_visible()
    assert page.locator('#feed-tabs').is_visible()



def test_bestpreise_mode_visible_deal_count_and_no_false_empty_state(page: Page):
    # Setup 15 qualifying deals and 40 negative-filtered products
    page.evaluate("""() => {
        const list = document.getElementById('product-list');
        list.innerHTML = '';

        // Add 15 qualifying deals
        for (let i = 1; i <= 15; i++) {
            const card = document.createElement('a');
            card.href = `/preisvergleich/Deals/Product-${i}-p${1000 + i}`;
            card.id = `deal-card-${i}`;
            card.className = 'Plugin_Product medium-box mixedBrowsingList';
            card.setAttribute('data-entity-id', String(1000 + i));
            card.innerHTML = `<div class="product-name">Deal Product ${i}</div><div class="Plugin_PriceInformation"><div class="priceContainer productPrice"><div class="Plugin_Price">${100 + i}.00</div></div></div><div class="badge badge-dif"><p>-30%</p></div>`;
            list.appendChild(card);

            localStorage.setItem(`tp_hist_v1_${1000 + i}`, JSON.stringify({
                tiefstpreis: 100 + i,
                hoechstpreis: 200 + i,
                medianPrice: 180 + i,
                previousLow: 150 + i,
                isNewAllTimeLow: true,
                realDiscountVsPrevLow: 25,
                dataPointCount: 10,
                time: Date.now()
            }));
        }

        // Add 40 items that match negative keywords AND are not Bestpreise
        for (let i = 1; i <= 40; i++) {
            const card = document.createElement('a');
            card.href = `/preisvergleich/Trash/Trash-Refurbished-Case-${i}-p${2000 + i}`;
            card.id = `trash-card-${i}`;
            card.className = 'Plugin_Product medium-box mixedBrowsingList';
            card.setAttribute('data-entity-id', String(2000 + i));
            card.innerHTML = `<div class="product-name">Refurbished Schutzhülle Case ${i}</div><div class="Plugin_PriceInformation"><div class="priceContainer productPrice"><div class="Plugin_Price">10.00</div></div></div><div class="badge badge-dif"><p>-10%</p></div>`;
            list.appendChild(card);

            localStorage.setItem(`tp_hist_v1_${2000 + i}`, JSON.stringify({
                tiefstpreis: 5,
                hoechstpreis: 15,
                medianPrice: 8,
                isNewAllTimeLow: false,
                dataPointCount: 5,
                time: Date.now()
            }));
        }

        window.ToppreiseSuite.CONFIG.NEGATIVE_TERMS = 'refurbished, hülle, case';
        window.ToppreiseSuite.CONFIG.FILTER_NEG_ENABLED = true;
        window.ToppreiseSuite.CONFIG.BESTPREISE_MODE_ACTIVE = true;
        window.ToppreiseSuite.processListings();
    }""")

    # 1. Exactly 15 qualifying deal cards must be visible
    visible_deals_count = page.evaluate("""() => {
        const cards = Array.from(document.querySelectorAll('#product-list .Plugin_Product'));
        return cards.filter(c => !c.classList.contains('tp-vortief-excluded') && !c.classList.contains('tp-unchecked-hidden') && !c.classList.contains('tp-negative-filtered') && !c.classList.contains('tp-min-offers-filtered')).length;
    }""")
    assert visible_deals_count == 15

    # 2. Empty state notice MUST NOT be rendered since 15 valid deals exist
    empty_notice = page.locator('#tp-empty-state-notice')
    assert not empty_notice.is_visible()



def test_filter_counts_never_double_count(page: Page):
    page.evaluate("""() => {
        const list = document.getElementById('product-list');
        list.innerHTML = '';

        // Add 10 qualifying deals
        for (let i = 1; i <= 10; i++) {
            const card = document.createElement('a');
            card.href = `/preisvergleich/Deals/Product-${i}-p${3000 + i}`;
            card.id = `deal-count-card-${i}`;
            card.className = 'Plugin_Product medium-box mixedBrowsingList';
            card.setAttribute('data-entity-id', String(3000 + i));
            card.innerHTML = `<div class="product-name">Deal Product ${i}</div><div class="Plugin_PriceInformation"><div class="priceContainer productPrice"><div class="Plugin_Price">${100 + i}.00</div></div></div><div class="badge badge-dif"><p>-30%</p></div>`;
            list.appendChild(card);

            localStorage.setItem(`tp_hist_v1_${3000 + i}`, JSON.stringify({
                tiefstpreis: 100 + i,
                hoechstpreis: 200 + i,
                medianPrice: 180 + i,
                previousLow: 150 + i,
                isNewAllTimeLow: true,
                realDiscountVsPrevLow: 25,
                dataPointCount: 10,
                time: Date.now()
            }));
        }

        // Add 20 items matching negative keywords AND are not bestpreise
        for (let i = 1; i <= 20; i++) {
            const card = document.createElement('a');
            card.href = `/preisvergleich/Trash/Trash-Case-${i}-p${4000 + i}`;
            card.id = `trash-count-card-${i}`;
            card.className = 'Plugin_Product medium-box mixedBrowsingList';
            card.setAttribute('data-entity-id', String(4000 + i));
            card.innerHTML = `<div class="product-name">Refurbished Schutzhülle Case ${i}</div><div class="Plugin_PriceInformation"><div class="priceContainer productPrice"><div class="Plugin_Price">10.00</div></div></div><div class="badge badge-dif"><p>-10%</p></div>`;
            list.appendChild(card);

            localStorage.setItem(`tp_hist_v1_${4000 + i}`, JSON.stringify({
                tiefstpreis: 5,
                hoechstpreis: 15,
                medianPrice: 8,
                isNewAllTimeLow: false,
                dataPointCount: 5,
                time: Date.now()
            }));
        }

        window.ToppreiseSuite.CONFIG.NEGATIVE_TERMS = 'refurbished, hülle, case';
        window.ToppreiseSuite.CONFIG.BESTPREISE_MODE_ACTIVE = true;
        window.ToppreiseSuite.processListings();
    }""")


def test_bestpreise_cross_row_sorting_and_natural_order_restoration(page: Page):
    # Setup 3 separate Bootstrap .row containers inside main content area
    page.evaluate("""() => {
        const list = document.getElementById('product-list');
        list.innerHTML = '';

        const row1 = document.createElement('div');
        row1.className = 'row product-row';
        row1.id = 'product-row-1';

        const row2 = document.createElement('div');
        row2.className = 'row product-row';
        row2.id = 'product-row-2';

        const row3 = document.createElement('div');
        row3.className = 'row product-row';
        row3.id = 'product-row-3';

        list.appendChild(row1);
        list.appendChild(row2);
        list.appendChild(row3);

        // Row 1: Card 1 (blend 12%), Card 2 (blend 8%)
        row1.innerHTML = `
            <div class="col-6 col-md-3" id="col-1"><a href="/preisvergleich/P1-p101" id="multi-card-1" class="Plugin_Product"><span class="product-name">HP Envy</span><div class="Plugin_PriceInformation"><div class="priceContainer productPrice"><div class="Plugin_Price">100.00</div></div></div><div class="badge badge-dif"><p>-10%</p></div></a></div>
            <div class="col-6 col-md-3" id="col-2"><a href="/preisvergleich/P2-p102" id="multi-card-2" class="Plugin_Product"><span class="product-name">Kärcher</span><div class="Plugin_PriceInformation"><div class="priceContainer productPrice"><div class="Plugin_Price">200.00</div></div></div><div class="badge badge-dif"><p>-10%</p></div></a></div>
        `;

        // Row 2: Card 3 (blend 42% - Top Deal!), Card 4 (blend 26%)
        row2.innerHTML = `
            <div class="col-6 col-md-3" id="col-3"><a href="/preisvergleich/P3-p103" id="multi-card-3" class="Plugin_Product"><span class="product-name">Villeroy</span><div class="Plugin_PriceInformation"><div class="priceContainer productPrice"><div class="Plugin_Price">300.00</div></div></div><div class="badge badge-dif"><p>-37%</p></div></a></div>
            <div class="col-6 col-md-3" id="col-4"><a href="/preisvergleich/P4-p104" id="multi-card-4" class="Plugin_Product"><span class="product-name">Lego</span><div class="Plugin_PriceInformation"><div class="priceContainer productPrice"><div class="Plugin_Price">400.00</div></div></div><div class="badge badge-dif"><p>-25%</p></div></a></div>
        `;

        // Row 3: Card 5 (blend 19%), Card 6 (blend 4%)
        row3.innerHTML = `
            <div class="col-6 col-md-3" id="col-5"><a href="/preisvergleich/P5-p105" id="multi-card-5" class="Plugin_Product"><span class="product-name">Anker</span><div class="Plugin_PriceInformation"><div class="priceContainer productPrice"><div class="Plugin_Price">500.00</div></div></div><div class="badge badge-dif"><p>-20%</p></div></a></div>
            <div class="col-6 col-md-3" id="col-6"><a href="/preisvergleich/P6-p106" id="multi-card-6" class="Plugin_Product"><span class="product-name">Maxi-Cosi</span><div class="Plugin_PriceInformation"><div class="priceContainer productPrice"><div class="Plugin_Price">600.00</div></div></div><div class="badge badge-dif"><p>-5%</p></div></a></div>
        `;

    }""")
    # Seed price history cache with strictly descending blends:
    # Card 3: 42%, Card 4: 26%, Card 5: 19%, Card 1: 12%, Card 2: 8%, Card 6: 4%
    seed_verified_deal(page, '101', {'tiefstpreis': 100, 'hoechstpreis': 150, 'medianPrice': 130, 'isNewAllTimeLow': False, 'dataPointCount': 10})  # blend 12%
    seed_verified_deal(page, '102', {'tiefstpreis': 200, 'hoechstpreis': 250, 'medianPrice': 235, 'isNewAllTimeLow': False, 'dataPointCount': 10}, clear=False)  # blend 8%
    seed_verified_deal(page, '103', {'tiefstpreis': 300, 'hoechstpreis': 600, 'medianPrice': 550, 'previousLow': 480, 'isNewAllTimeLow': True, 'realDiscountVsPrevLow': 37, 'dataPointCount': 10}, clear=False)  # blend 42%
    seed_verified_deal(page, '104', {'tiefstpreis': 400, 'hoechstpreis': 600, 'medianPrice': 550, 'previousLow': 530, 'isNewAllTimeLow': True, 'realDiscountVsPrevLow': 25, 'dataPointCount': 10}, clear=False)  # blend 26%
    seed_verified_deal(page, '105', {'tiefstpreis': 500, 'hoechstpreis': 800, 'medianPrice': 800, 'isNewAllTimeLow': False, 'dataPointCount': 10}, clear=False)  # blend 19%
    seed_verified_deal(page, '106', {'tiefstpreis': 600, 'hoechstpreis': 660, 'medianPrice': 650, 'isNewAllTimeLow': False, 'dataPointCount': 10}, clear=False)  # blend 4%
    seed_bestpreise_trio(page)

    # 1. Verify blend order across rows in primary row:
    # Card 3 (42%) -> Card 4 (26%) -> Card 5 (19%)
    #   -> Card 1 (12%) -> Card 2 (8%) -> Card 6 (4%)
    sorted_card_ids = page.evaluate("""() => {
        const primaryRow = document.getElementById('product-row-1');
        const cards = Array.from(primaryRow.querySelectorAll('.Plugin_Product'));
        return cards.map(c => c.id);
    }""")
    assert sorted_card_ids == [
        'multi-card-3', # blend 42% (Villeroy from Row 2)
        'multi-card-4', # blend 26% (Lego from Row 2)
        'multi-card-5', # blend 19% (Anker from Row 3)
        'multi-card-1', # blend 12% (HP Envy from Row 1)
        'multi-card-2', # blend 8%  (Kaercher from Row 1)
        'multi-card-6'  # blend 4%  (Maxi-Cosi from Row 3)
    ]

    # 2. Secondary product rows must be hidden
    assert page.evaluate("() => document.getElementById('product-row-2').style.display === 'none'")
    assert page.evaluate("() => document.getElementById('product-row-3').style.display === 'none'")

    # 3. Sidebar, tabs, and layout rows must remain completely untouched and visible
    assert page.locator('#sidebar-categories').is_visible()
    assert page.locator('#feed-tabs').is_visible()

    # 4. Turn off Tiefstpreise mode and verify clean natural order restoration across all 3 rows
    page.evaluate("""() => {
        window.ToppreiseSuite.CONFIG.BESTPREISE_MODE_ACTIVE = false;
        window.ToppreiseSuite.processListings();
    }""")

    # Row 1 restored
    row1_cards = page.evaluate("() => Array.from(document.querySelectorAll('#product-row-1 .Plugin_Product')).map(c => c.id)")
    assert row1_cards == ['multi-card-1', 'multi-card-2']

    # Row 2 restored
    row2_cards = page.evaluate("() => Array.from(document.querySelectorAll('#product-row-2 .Plugin_Product')).map(c => c.id)")
    assert row2_cards == ['multi-card-3', 'multi-card-4']

    # Row 3 restored
    row3_cards = page.evaluate("() => Array.from(document.querySelectorAll('#product-row-3 .Plugin_Product')).map(c => c.id)")
    assert row3_cards == ['multi-card-5', 'multi-card-6']

    # Secondary product rows must be visible again
    assert page.evaluate("() => document.getElementById('product-row-2').style.display !== 'none'")
    assert page.evaluate("() => document.getElementById('product-row-3').style.display !== 'none'")



def test_bestpreise_mode_uncached_cards_streaming_ui_retention(page: Page):
    # Ensure fresh state with no cached price stats
    drop_store_filter(page)
    page.evaluate("""() => {
        localStorage.clear(); if(window.ToppreiseSuite?.memoryCache) window.ToppreiseSuite.memoryCache.clear();
        window.ToppreiseSuite.CONFIG.BESTPREISE_MODE_ACTIVE = true;
        window.ToppreiseSuite.processListings();
    }""")

    # When Tiefstpreise mode is toggled on with uncached items, cards MUST NOT carry removal classes
    hidden_count = page.evaluate("""() => {
        const cards = Array.from(document.querySelectorAll('#product-list .Plugin_Product'));
        return cards.filter(c => c.classList.contains('tp-negative-filtered') || c.classList.contains('tp-min-offers-filtered') || c.classList.contains('tp-vortief-excluded') || c.classList.contains('tp-unchecked-hidden')).length;
    }""")
    assert hidden_count == 0

    # Cards must remain interactive and visible
    assert page.locator('#card-cheapest').is_visible()
    assert page.locator('#card-expensive').is_visible()

    # A verified markup (non-deal) is never removed: it stays visible with a truthful Aufschlag badge
    page.evaluate("""() => {
        // Seed Card 2 as a verified markup (non-deal)
        localStorage.setItem('tp_hist_v1_797572', JSON.stringify({
            tiefstpreis: 500,
            hoechstpreis: 600,
            medianPrice: 550,
            isNewAllTimeLow: false,
            time: Date.now()
        }));
            if(window.ToppreiseSuite?.memoryCache) window.ToppreiseSuite.memoryCache.set(window.ToppreiseSuite.statsKey('797572'), JSON.parse(localStorage.getItem('tp_hist_v1_797572')));
        window.ToppreiseSuite.processListings();
    }""")

    # Card 1 (uncached) remains visible
    assert page.locator('#card-cheapest').is_visible()
    # Card 2 (verified non-deal) stays visible with Aufschlag badge
    assert page.locator('#card-expensive').is_visible()
    assert 'Aufschlag' in (page.locator('#card-expensive .badge-dif').text_content() or '')



def test_bestpreise_mode_all_cards_remain_visible_when_uncached(page: Page):
    """
    Visibility Invariant Test 1:
    When Tiefstpreise mode is enabled with zero cache, 100% of cards on the page
    MUST remain computed-visible (offsetParent !== null, display !== 'none', and no ancestor hidden).
    """
    drop_store_filter(page)
    page.evaluate("""() => {
        localStorage.clear(); if(window.ToppreiseSuite?.memoryCache) window.ToppreiseSuite.memoryCache.clear();
        window.ToppreiseSuite.CONFIG.BESTPREISE_MODE_ACTIVE = true;
        window.ToppreiseSuite.processListings();
    }""")

    # 1. Inspect visibility of all cards on page
    card_visibilities = page.evaluate("""() => {
        const cards = Array.from(document.querySelectorAll('.Plugin_Product'));
        return cards.map(c => {
            let el = c;
            let hiddenAncestor = null;
            while (el && el !== document.body) {
                const style = window.getComputedStyle(el);
                if (style.display === 'none' || style.visibility === 'hidden') {
                    hiddenAncestor = { tag: el.tagName, id: el.id, class: el.className };
                    break;
                }
                el = el.parentElement;
            }
            return {
                id: c.id,
                hasOffsetParent: c.offsetParent !== null,
                computedDisplay: window.getComputedStyle(c).display,
                hasHiddenClass: c.classList.contains('tp-negative-filtered') || c.classList.contains('tp-min-offers-filtered') || c.classList.contains('tp-vortief-excluded') || c.classList.contains('tp-unchecked-hidden'),
                hiddenAncestor
            };
        });
    }""")

    assert len(card_visibilities) == 6
    for cv in card_visibilities:
        assert cv['hasOffsetParent'] is True, f"Card {cv['id']} has null offsetParent (invisible)"
        assert cv['computedDisplay'] != 'none', f"Card {cv['id']} has display: none"
        assert cv['hasHiddenClass'] is False, f"Card {cv['id']} carries a suite hide class"
        assert cv['hiddenAncestor'] is None, f"Card {cv['id']} has hidden ancestor: {cv['hiddenAncestor']}"

    # 2. Assert #product-list container itself is visible
    assert page.locator('#product-list').is_visible()

    # 3. Assert no empty state notice was generated
    assert not page.locator('#tp-empty-state-notice').is_visible()



def test_bestpreise_mode_progressive_reveal(page: Page):
    """
    Visibility Invariant Test 2: Progressive Reveal
    1. Starts uncached: all 5 cards visible.
    2. Seeds 1 verified deal (Card 1, score 67%): Card 1 is top-ranked, visible, and highlighted.
    3. Seeds 1 verified non-deal (Card 2, markup): Card 2 stays visible with Aufschlag badge, all 6 cards visible.
    4. Asserts verified non-deals never remove cards: visible count stays at total cards.
    """
    # 1. Uncached baseline
    drop_store_filter(page)
    page.evaluate("""() => {
        localStorage.clear(); if(window.ToppreiseSuite?.memoryCache) window.ToppreiseSuite.memoryCache.clear();
        window.ToppreiseSuite.CONFIG.BESTPREISE_MODE_ACTIVE = true;
        window.ToppreiseSuite.processListings();
    }""")

    visible_count_1 = page.evaluate("() => Array.from(document.querySelectorAll('.Plugin_Product')).filter(c => c.offsetParent !== null).length")
    assert visible_count_1 == 6

    # 2. Seed Card 1 as verified Deal (score 67%, 1800 CHF vs tiefstpreis 1800, previousLow 2400)
    page.evaluate("""() => {
        localStorage.setItem('tp_hist_v1_797571', JSON.stringify({
            tiefstpreis: 1800,
            hoechstpreis: 2500,
            medianPrice: 2200,
            previousLow: 2400,
            isNewAllTimeLow: true,
            realDiscountVsPrevLow: 25,
            dataPointCount: 10,
            time: Date.now()
        }));
            if(window.ToppreiseSuite?.memoryCache) window.ToppreiseSuite.memoryCache.set(window.ToppreiseSuite.statsKey('797571'), JSON.parse(localStorage.getItem('tp_hist_v1_797571')));
        window.ToppreiseSuite.processListings();
    }""")

    # Card 1 is visible and first in primary row
    assert page.locator('#card-cheapest').is_visible()
    first_card_id = page.evaluate("() => Array.from(document.querySelectorAll('.Plugin_Product')).filter(c => c.offsetParent !== null)[0].id")
    assert first_card_id == 'card-cheapest'

    # All 5 cards still visible (1 deal + 4 unscanned)
    visible_count_2 = page.evaluate("() => Array.from(document.querySelectorAll('.Plugin_Product')).filter(c => c.offsetParent !== null).length")
    assert visible_count_2 == 6

    # 3. Seed Card 2 as verified Non-Deal (1100 CHF vs tiefstpreis 600, not at low)
    page.evaluate("""() => {
        localStorage.setItem('tp_hist_v1_797572', JSON.stringify({
            tiefstpreis: 600,
            hoechstpreis: 1300,
            medianPrice: 850,
            isNewAllTimeLow: false,
            dataPointCount: 10,
            time: Date.now()
        }));
            if(window.ToppreiseSuite?.memoryCache) window.ToppreiseSuite.memoryCache.set(window.ToppreiseSuite.statsKey('797572'), JSON.parse(localStorage.getItem('tp_hist_v1_797572')));
        window.ToppreiseSuite.processListings();
    }""")

    # Card 2 stays visible with truthful Aufschlag badge (verified markups are never removed)
    assert page.locator('#card-expensive').is_visible()
    assert 'Aufschlag' in (page.locator('#card-expensive .badge-dif').text_content() or '')
    # All 6 cards (Card 1 Deal + Card 2 Non-Deal + 4 Unscanned) are visible
    visible_cards = page.evaluate("() => Array.from(document.querySelectorAll('.Plugin_Product')).filter(c => c.offsetParent !== null).map(c => c.id)")
    assert len(visible_cards) == 6
    assert 'card-expensive' in visible_cards

    # 4. Seed Card 3 as another verified Non-Deal
    page.evaluate("""() => {
        localStorage.setItem('tp_hist_v1_797573', JSON.stringify({
            tiefstpreis: 8,
            hoechstpreis: 20,
            medianPrice: 12,
            isNewAllTimeLow: false,
            dataPointCount: 10,
            time: Date.now()
        }));
            if(window.ToppreiseSuite?.memoryCache) window.ToppreiseSuite.memoryCache.set(window.ToppreiseSuite.statsKey('797573'), JSON.parse(localStorage.getItem('tp_hist_v1_797573')));
        window.ToppreiseSuite.processListings();
    }""")

    visible_cards_after = page.evaluate("() => Array.from(document.querySelectorAll('.Plugin_Product')).filter(c => c.offsetParent !== null).map(c => c.id)")
    assert len(visible_cards_after) == 6
    assert 'card-negative' in visible_cards_after



def test_column_wrapper_layout_fidelity_and_hiding(page: Page):
    """
    Visibility Invariant Test 3: Column Wrapper Fidelity
    Verifies that when cards are nested inside <div class="col-*"> wrappers:
    1. getCardSortableUnit() targets the column wrapper.
    2. Removing a card with .tp-filtered (Filtern removes) collapses the parent .col-* container via CSS.
    3. Per-cause Dimmen (.tp-dimmed) keeps both card and column wrapper displayed.
    """
    page.evaluate("""() => {
        const list = document.getElementById('product-list');
        list.innerHTML = `
            <div class="row product-row" id="wrapped-row-1">
                <div class="col-6 col-md-3" id="wrapper-col-1">
                    <a href="/preisvergleich/P1-p88801" id="wrap-card-1" class="Plugin_Product">
                        <span class="product-name">Wrapped Product 1</span>
                        <div class="Plugin_PriceInformation"><div class="priceContainer productPrice"><div class="Plugin_Price">100.00</div></div></div>
                        <div class="badge badge-dif"><p>-50%</p></div>
                    </a>
                </div>
                <div class="col-6 col-md-3" id="wrapper-col-2">
                    <a href="/preisvergleich/P2-p88802" id="wrap-card-2" class="Plugin_Product">
                        <span class="product-name">Wrapped Product 2</span>
                        <div class="Plugin_PriceInformation"><div class="priceContainer productPrice"><div class="Plugin_Price">200.00</div></div></div>
                        <div class="badge badge-dif"><p>-20%</p></div>
                    </a>
                </div>
            </div>
        `;
        localStorage.clear(); if(window.ToppreiseSuite?.memoryCache) window.ToppreiseSuite.memoryCache.clear();
        window.ToppreiseSuite.CONFIG.BESTPREISE_MODE_ACTIVE = true;
    }""")

    # Both wrapped cards are visible initially
    assert page.locator('#wrap-card-1').is_visible()
    assert page.locator('#wrap-card-2').is_visible()
    assert page.locator('#wrapper-col-1').is_visible()
    assert page.locator('#wrapper-col-2').is_visible()

    # Seed Card 2 as a verified non-deal -> stays visible (Aufschlag); removal below uses a negative term
    page.evaluate("""() => {
        localStorage.setItem('tp_hist_v1_88802', JSON.stringify({
            tiefstpreis: 100,
            hoechstpreis: 250,
            medianPrice: 150,
            isNewAllTimeLow: false,
            dataPointCount: 10,
            time: Date.now()
        }));
            if(window.ToppreiseSuite?.memoryCache) window.ToppreiseSuite.memoryCache.set(window.ToppreiseSuite.statsKey('88802'), JSON.parse(localStorage.getItem('tp_hist_v1_88802')));
        window.ToppreiseSuite.processListings();
    }""")

    # Card 1 remains visible
    assert page.locator('#wrap-card-1').is_visible()
    assert page.locator('#wrapper-col-1').is_visible()

    # Verified non-deal stays visible
    assert page.locator('#wrap-card-2').is_visible()
    # A negative term removes Card 2 AND collapses wrapper-col-2 (display: none)
    page.evaluate("() => { window.ToppreiseSuite.updateConfig('FILTER_NEG_ENABLED', true); window.ToppreiseSuite.updateConfig('FILTER_NEG_MODE', 'hide'); window.ToppreiseSuite.updateConfig('NEGATIVE_TERMS', 'Product 2'); }")
    page.wait_for_selector('#wrap-card-2.tp-negative-filtered', state='attached')
    assert page.locator('#wrap-card-2').is_hidden()
    assert page.evaluate("() => window.getComputedStyle(document.getElementById('wrapper-col-2')).display === 'none'")

    # Per-cause Dimmen keeps the card in layout: wrapper-col-2 and wrap-card-2 stay displayed, dimmed
    page.evaluate("() => window.ToppreiseSuite.updateConfig('FILTER_NEG_MODE', 'dim')")

    assert page.evaluate("() => window.getComputedStyle(document.getElementById('wrapper-col-2')).display !== 'none'")
    assert page.locator('#wrap-card-2').is_visible()
    assert 'tp-dimmed' in (page.locator('#wrap-card-2').get_attribute('class') or '')
    # Cleanup leaked negative terms and dim mode for later tests
    page.evaluate("() => { window.ToppreiseSuite.updateConfig('NEGATIVE_TERMS', ''); window.ToppreiseSuite.updateConfig('FILTER_NEG_MODE', 'hide'); window.ToppreiseSuite.updateConfig('FILTER_NEG_ENABLED', false); }")



def test_gewichtete_differenz_weight_slider_in_filter_bar(page: Page):
    """
    Validates that the Gewichtete-Differenz weighting slider sits in the bar Sortieren group
    when Tiefstpreise mode is active, and dragging it updates blend weighting.
    """
    page.evaluate("""() => {
        localStorage.clear(); if(window.ToppreiseSuite?.memoryCache) window.ToppreiseSuite.memoryCache.clear();
        window.ToppreiseSuite.CONFIG.BESTPREISE_MODE_ACTIVE = true;
        window.ToppreiseSuite.processListings();
    }""")

    page.click('#tp-bar-calc-btn')
    weight_wrapper = page.locator('#tp-bar-weight-wrapper')
    assert weight_wrapper.is_visible()
    assert weight_wrapper.evaluate("e => e.closest('#tp-bar-calc-popover') !== null")
    assert page.locator('#tp-bar-calc-popover').evaluate("e => e.closest('.tp-group-deals') !== null")
    # Deals group stays visible (controls live in-bar now, no evacuation).
    assert page.locator('.tp-group-deals').evaluate("e => getComputedStyle(e).display") != "none"

    weight_label = page.locator('#tp-bar-weight-label')
    assert '75% Rek' in weight_label.inner_text()
    # Plain-language inline hint explains the blend
    assert 'Ø-Preis' in weight_wrapper.locator('.tp-calc-hint').inner_text()

    weight_range = page.locator('#tp-bar-weight-range')
    # Continuous slider, tick marks removed (step UI stays at 5)
    assert weight_range.get_attribute('step') == '5'
    assert page.locator('#tp-bar-weight-ticks').count() == 0

    def set_weight(pct):
        page.evaluate(f"""() => {{
            const r = document.querySelector('#tp-bar-weight-range');
            r.value = '{pct}';
            r.dispatchEvent(new Event('input', {{bubbles: true}}));
            r.dispatchEvent(new Event('change', {{bubbles: true}}));
        }}""")

    # Slide to 100% Rekord
    set_weight(100)
    page.wait_for_function("() => window.ToppreiseSuite.CONFIG.BESTPREISE_WEIGHT_RECORD === 1.0")
    assert '100% Rek' in weight_label.inner_text()

    # Slide to 100% Median
    set_weight(0)
    page.wait_for_function("() => window.ToppreiseSuite.CONFIG.BESTPREISE_WEIGHT_RECORD === 0.0")
    assert '100% Med' in weight_label.inner_text()


def test_minpoints_slider_in_filter_bar(page: Page):
    """
    Validates that the Mindestanzahl-Datenpunkte slider sits in the bar Sortieren group
    after horizon when Tiefstpreise mode is active, and moving it updates
    the blend qualification threshold.
    """
    page.evaluate("""() => {
        localStorage.clear(); if(window.ToppreiseSuite?.memoryCache) window.ToppreiseSuite.memoryCache.clear();
        window.ToppreiseSuite.CONFIG.BESTPREISE_MODE_ACTIVE = true;
        window.ToppreiseSuite.processListings();
    }""")

    page.click('#tp-bar-calc-btn')
    page.click('#tp-calc-quality-details > summary')
    minpoints_wrapper = page.locator('#tp-bar-minpoints-wrapper')
    assert minpoints_wrapper.is_visible()
    assert minpoints_wrapper.evaluate("e => e.closest('#tp-calc-quality-details') !== null")

    minpoints_label = page.locator('#tp-bar-minpoints-label')
    assert 'Pkt' in minpoints_label.inner_text()
    assert 'Ø-Vergleich' in minpoints_wrapper.locator('.tp-calc-hint').inner_text()

    minpoints_range = page.locator('#tp-bar-minpoints-range')
    assert minpoints_range.get_attribute('min') == '0'
    assert minpoints_range.get_attribute('max') == '14'
    assert minpoints_range.get_attribute('step') == '1'

    page.evaluate("""() => {
        const r = document.querySelector('#tp-bar-minpoints-range');
        r.value = '7';
        r.dispatchEvent(new Event('input', {bubbles: true}));
        r.dispatchEvent(new Event('change', {bubbles: true}));
    }""")
    page.wait_for_function("() => window.ToppreiseSuite.CONFIG.BESTPREISE_MIN_POINTS === 30")
    assert '30 Pkt' in minpoints_label.inner_text()


def test_horizon_select_in_filter_bar(page: Page):
    """
    Validates that the Ø-Zeitraum slider sits in the bar Sortieren group directly after
    Gewicht when Tiefstpreise mode is active, and dragging it recomputes the
    cached median locally (no eviction, no pricechart request) and relabels
    cards live — both surfaces stay synced.
    """
    import time
    now_ms = int(time.time() * 1000)
    day_ms = 86400 * 1000
    series = [
        [now_ms - 500 * day_ms, 3000],
        [now_ms - 400 * day_ms, 2900],
        [now_ms - 200 * day_ms, 2600],
        [now_ms - 120 * day_ms, 2500],
        [now_ms - 60 * day_ms, 2100],
        [now_ms - 30 * day_ms, 2000],
        [now_ms, 1900],
    ]
    seed_verified_deal(page, '797571', {'tiefstpreis': 1800, 'hoechstpreis': 2600, 'medianPrice': 2100, 'previousLow': 2200, 'isNewAllTimeLow': True, 'realDiscountVsPrevLow': 18, 'dataPointCount': 7, 'horizonDays': 365, 'medianFallback': False, 'timeSeries': series})
    page.evaluate("""() => {
        window.ToppreiseSuite.CONFIG.BESTPREISE_WEIGHT_RECORD = 0.50;
        window.ToppreiseSuite.CONFIG.BESTPREISE_MODE_ACTIVE = true;
        window.ToppreiseSuite.CONFIG.OUTLIER_REJECTION_ENABLED = false;
        window.ToppreiseSuite.processListings();
    }""")

    page.click('#tp-bar-calc-btn')
    horizon_wrapper = page.locator('#tp-bar-horizon-wrapper')
    assert horizon_wrapper.is_visible()
    assert horizon_wrapper.evaluate("e => e.closest('#tp-bar-calc-popover') !== null")
    assert horizon_wrapper.evaluate("e => e.previousElementSibling && e.previousElementSibling.id === 'tp-bar-weight-wrapper'")
    assert 'Median' in horizon_wrapper.locator('.tp-calc-hint').inner_text()

    horizon_range = page.locator('#tp-bar-horizon-range')
    assert horizon_range.get_attribute('min') == '30'
    assert horizon_range.get_attribute('max') == '760'
    assert horizon_range.get_attribute('step') == '5'
    assert horizon_range.input_value() == '365'  # 365 is exact on step=5
    assert page.locator('#tp-bar-horizon-label').inner_text() == '1J'
    assert '(Ø: 1J)' in (page.locator('#card-cheapest .tp-card-historical-price.tp-is-record-low').text_content() or '')

    # Any pricechart request from here on is a live-update violation.
    hits = []
    page.route('**/plugins/product/pricechart*', lambda route: (hits.append(route.request.url), route.abort()))

    # Dragging the bar slider recomputes in place: entry survives with the new
    # window horizon, the card relabels without refetch.
    page.evaluate("""() => {
        const r = document.querySelector('#tp-bar-horizon-range');
        r.value = '120';
        r.dispatchEvent(new Event('input', {bubbles: true}));
        r.dispatchEvent(new Event('change', {bubbles: true}));
    }""")
    page.wait_for_function("() => window.ToppreiseSuite.CONFIG.BESTPREISE_MEDIAN_HORIZON_DAYS === 120")
    entry = page.evaluate("() => window.ToppreiseSuite.memoryCache.get(window.ToppreiseSuite.statsKey('797571')) || JSON.parse(localStorage.getItem(window.ToppreiseSuite.statsKey('797571')) || 'null')")
    assert entry['horizonDays'] == 120
    assert entry['medianFallback'] is False
    assert page.locator('#tp-bar-horizon-label').inner_text() == '120T'
    assert '(Ø: 120T)' in (page.locator('#card-cheapest .tp-card-historical-price.tp-is-record-low').text_content() or '')
    assert hits == []
    page.wait_for_function("() => (window.ToppreiseSuite.lastToast() || '').includes('Ø-Vergleichszeitraum')")

    # Final stop is the Lifetime sentinel: stored 0, labelled Lifetime.
    page.evaluate("""() => {
        const r = document.querySelector('#tp-bar-horizon-range');
        r.value = '760';
        r.dispatchEvent(new Event('input', {bubbles: true}));
        r.dispatchEvent(new Event('change', {bubbles: true}));
    }""")
    page.wait_for_function("() => window.ToppreiseSuite.CONFIG.BESTPREISE_MEDIAN_HORIZON_DAYS === 0")
    assert page.locator('#tp-bar-horizon-label').inner_text() == 'Lifetime'
    assert '(Ø: Lifetime)' in (page.locator('#card-cheapest .tp-card-historical-price.tp-is-record-low').text_content() or '')
    assert hits == []

    # Modal round-trip: modal shows the bar value, saving there updates the bar.
    open_settings(page)
    page.locator('#tp-root >> details[data-sub="deals-weights"] > summary').click()
    assert page.locator('#tp-root >> #tp-bestpreise-horizon-val').input_value() == '0'
    page.fill('#tp-root >> #tp-bestpreise-horizon-val', '180')
    page.click('#tp-root >> #tp-btn-save')
    page.wait_for_selector('#tp-root >> #tp-settings-dialog', state='hidden')
    assert page.evaluate("() => window.ToppreiseSuite.CONFIG.BESTPREISE_MEDIAN_HORIZON_DAYS") == 180
    assert horizon_range.input_value() == '180'
    assert page.evaluate("() => (window.ToppreiseSuite.memoryCache.get(window.ToppreiseSuite.statsKey('797571')) || JSON.parse(localStorage.getItem(window.ToppreiseSuite.statsKey('797571')) || 'null')).horizonDays") == 180
    assert hits == []


def test_merged_blend_subline_rendering(page: Page):
    """
    Validates that a verified deal carries the Gewichtete Differenz on the ribbon
    (⚖️ + blend of Rekord vs Ø at the slider mix, NOT a Rek/Ø headline) with a
    CHF-anchored split in the subline (per-leg % so CHF never truncates away).
    """
    page.set_viewport_size({'width': 1600, 'height': 900})  # desktop card: strip must fit full 2-leg text
    page.evaluate("""() => {
        localStorage.clear(); if(window.ToppreiseSuite?.memoryCache) window.ToppreiseSuite.memoryCache.clear();
        localStorage.setItem('tp_hist_v1_797571', JSON.stringify({
            tiefstpreis: 1800,
            previousLow: 2000,
            hoechstpreis: 2800,
            medianPrice: 2400,
            isNewAllTimeLow: true,
            dataPointCount: 20,
            time: Date.now()
        }));
            if(window.ToppreiseSuite?.memoryCache) window.ToppreiseSuite.memoryCache.set(window.ToppreiseSuite.statsKey('797571'), JSON.parse(localStorage.getItem('tp_hist_v1_797571')));
        window.ToppreiseSuite.CONFIG.BESTPREISE_MODE_ACTIVE = true;
        window.ToppreiseSuite.CONFIG.BESTPREISE_WEIGHT_RECORD = 0.50;
        window.ToppreiseSuite.processListings();
    }""")

    card = page.locator('#card-cheapest')
    assert card.is_visible()

    # Ribbon carries the blend (dMed 25% + dRec 10% at 50/50 -> ⚖️ -18%), no words
    badge = card.locator('.badge-dif')
    assert badge.is_visible()
    assert '⚖️' in badge.inner_text()
    assert '-18%' in badge.inner_text()
    assert 'Rekord' not in badge.inner_text()
    assert 'Ø-Preis' not in badge.inner_text()
    assert '[Klicken: erneut prüfen]' in (badge.get_attribute('title') or '')

    # No separate score pill exists anymore — one merged subline instead
    assert card.locator('.tp-badge-score-breakdown').count() == 0
    subline = card.locator('.tp-card-historical-price')
    text = subline.inner_text()
    assert '📉 CHF 2000.00 (-10%)' in text
    assert '📊 (Ø: Lifetime): CHF 2400.00 (-25%)' in text
    # Truncation-safe order: previous-low leg first, Ø leg last — narrow cards
    # ellipsize from the left, so the Ø leg (the informative one) survives.
    assert text.index('📉') < text.index('Ø')
    # Card-level bottom strip: one line, starting right of the share zone
    row = card.locator('.tp-card-subline-row')
    assert row.count() == 1
    assert row.evaluate('el => el.parentElement === el.closest(".Plugin_Product")')
    assert subline.evaluate('el => getComputedStyle(el).flexDirection === "column"')
    pills = subline.locator('.tp-subline-pill')
    assert pills.count() == 2
    assert pills.first.evaluate('el => getComputedStyle(el).textOverflow === "ellipsis"')
    # Normal-width desktop card (user screenshot ~560px): full text fits
    card.evaluate('el => { el.style.flex = "0 0 auto"; el.style.maxWidth = "none"; el.style.width = "600px"; }')
    page.wait_for_function("el => el.scrollWidth <= el.clientWidth + 1", arg=pills.last.element_handle())
    assert pills.first.evaluate('el => el.scrollWidth <= el.clientWidth + 1')
    assert pills.last.evaluate('el => el.scrollWidth <= el.clientWidth + 1')


def test_vortief_fallback_visible_with_edge_heat_in_mode(page: Page):
    """
    A verified Tiefstpreis WITHOUT a blend (thin history, no median) is a mode
    deal, not a bad deal: the card stays visible with the same blind inset
    wash (.tp-heat-blend) as any other heat and the Vortief-Abstand
    on the ribbon.
    """
    page.set_viewport_size({'width': 1600, 'height': 900})
    page.evaluate("""() => {
        localStorage.clear(); if(window.ToppreiseSuite?.memoryCache) window.ToppreiseSuite.memoryCache.clear();
        localStorage.setItem('tp_hist_v1_797571', JSON.stringify({
            tiefstpreis: 1800,
            previousLow: 2000,
            dataPointCount: 3,
            time: Date.now()
        }));
            if(window.ToppreiseSuite?.memoryCache) window.ToppreiseSuite.memoryCache.set(window.ToppreiseSuite.statsKey('797571'), JSON.parse(localStorage.getItem('tp_hist_v1_797571')));
        window.ToppreiseSuite.CONFIG.BESTPREISE_MODE_ACTIVE = true;
        window.ToppreiseSuite.CONFIG.BESTPREISE_WEIGHT_RECORD = 0.50;
        window.ToppreiseSuite.processListings();
    }""")

    card = page.locator('#card-cheapest')
    assert card.is_visible()
    assert 'tp-vortief-excluded' not in (card.get_attribute('class') or '')
    # Blind heatmap: fallback lows get the regular inset wash, no special class
    assert 'tp-heat-blend' in (card.get_attribute('class') or '')
    assert 'tp-heat-vortief' not in (card.get_attribute('class') or '')
    bg = card.evaluate('el => getComputedStyle(el).backgroundImage')
    assert 'linear-gradient' not in bg
    # Inset wash (never an outer glow) — one shared visual for every heat
    shadow = card.evaluate('el => getComputedStyle(el).boxShadow')
    assert 'inset' in shadow
    # Ribbon prints the shared Vortief-Abstand (-10% vs CHF 2000.00)
    badge = card.locator('.badge-dif')
    assert '-10%' in badge.inner_text()
    assert 'Tiefstpreis' in badge.inner_text()
    title = badge.get_attribute('title') or ''
    assert 'Tiefstpreis bestätigt' in title
    assert '-10% vs. vorheriges Tief (CHF 2000.00)' in title




def test_hover_stability_no_translate_jitter(page: Page):
    """
    Validates that hover styles do not apply transform: translateY, preventing boundary oscillation loops.
    """
    has_translate = page.evaluate("""() => {
        for (const sheet of document.styleSheets) {
            try {
                for (const rule of sheet.cssRules) {
                    if (rule.selectorText && rule.selectorText.includes(':hover') && rule.selectorText.includes('tp-heat-blend')) {
                        if (rule.style.transform && rule.style.transform.includes('translateY')) {
                            return true;
                        }
                    }
                }
            } catch (e) {}
        }
        return false;
    }""")
    assert not has_translate



def test_card_layout_tight_flex_alignment_no_void_stretch(page: Page):
    """
    Validates that product card details columns use flex column with space-between/auto price anchor,
    ensuring price, historical subline, and sparklines are fully visible and not clipped.
    """
    page.evaluate("""() => {
        window.ToppreiseSuite.CONFIG.BESTPREISE_MODE_ACTIVE = true;
        window.ToppreiseSuite.processListings();
    }""")

    details_col_justify = page.evaluate("""() => {
        const col = document.querySelector('#card-cheapest .col.d-flex.flex-column');
        return col ? window.getComputedStyle(col).justifyContent : null;
    }""")

    assert details_col_justify in ('space-between', 'normal')



def test_badge_and_card_no_pulsing_animations_or_scale_transforms(page: Page):
    """
    Validates that verified deal badges and cards do not run infinite pulse keyframes or scale transforms on hover.
    """
    page.evaluate("""() => {
        localStorage.clear(); if(window.ToppreiseSuite?.memoryCache) window.ToppreiseSuite.memoryCache.clear();
        localStorage.setItem('tp_hist_v1_797571', JSON.stringify({
            tiefstpreis: 1800,
            previousLow: 2000,
            hoechstpreis: 2800,
            medianPrice: 2400,
            isNewAllTimeLow: true,
            dataPointCount: 20,
            time: Date.now()
        }));
            if(window.ToppreiseSuite?.memoryCache) window.ToppreiseSuite.memoryCache.set(window.ToppreiseSuite.statsKey('797571'), JSON.parse(localStorage.getItem('tp_hist_v1_797571')));
        window.ToppreiseSuite.CONFIG.BESTPREISE_MODE_ACTIVE = true;
        window.ToppreiseSuite.processListings();
    }""")

    badge_animation = page.evaluate("""() => {
        const badge = document.querySelector('#card-cheapest .badge-dif');
        return badge ? window.getComputedStyle(badge).animationName : 'none';
    }""")

    assert badge_animation in ('none', '', 'initial')

    has_hover_scale = page.evaluate("""() => {
        for (const sheet of document.styleSheets) {
            try {
                for (const rule of sheet.cssRules) {
                    if (rule.selectorText && rule.selectorText.includes(':hover') && (
                        rule.selectorText.includes('tp-deal-badge-interactive') ||
                        rule.selectorText.includes('tp-sparkline')
                    )) {
                        if (rule.style.transform && rule.style.transform.includes('scale')) {
                            return true;
                        }
                    }
                }
            } catch (e) {}
        }
        return false;
    }""")

    assert not has_hover_scale



def test_card_elements_and_sparkline_visibility_unclipped(page: Page):
    """
    Validates that product card components (image, title, price, subline, and sparkline)
    remain completely visible and unclipped without overlapping badges.
    """
    page.evaluate("""() => {
        localStorage.clear(); if(window.ToppreiseSuite?.memoryCache) window.ToppreiseSuite.memoryCache.clear();
        const now = Date.now();
        const d = 86400000;
        localStorage.setItem('tp_hist_v1_797571', JSON.stringify({
            tiefstpreis: 1800,
            previousLow: 2200,
            hoechstpreis: 2500,
            medianPrice: 2300,
            isNewAllTimeLow: true,
            timeSeries: [
                [now - d * 30, 2400],
                [now - d * 20, 2350],
                [now - d * 15, 2300],
                [now - d * 5, 2200],
                [now, 1800]
            ],
            dataPointCount: 15,
            time: now
        }));
            if(window.ToppreiseSuite?.memoryCache) window.ToppreiseSuite.memoryCache.set(window.ToppreiseSuite.statsKey('797571'), JSON.parse(localStorage.getItem('tp_hist_v1_797571')));
        window.ToppreiseSuite.CONFIG.ENABLE_SPARKLINES = true;
        window.ToppreiseSuite.CONFIG.BESTPREISE_MODE_ACTIVE = true;
        window.ToppreiseSuite.processListings();
    }""")

    assert page.locator('#card-cheapest .product-name').is_visible()
    assert page.locator('#card-cheapest .price_information_product').is_visible()
    assert page.locator('#card-cheapest .tp-card-historical-price').is_visible()
    assert page.locator('#card-cheapest .tp-sparkline').is_visible()



def test_shipping_price_mismatch(browser, userscript_content):
    page = browser.new_page()
    test_html_path = os.path.join(os.path.dirname(__file__), 'mock_toppreise.html')
    # Custom navigation (not the conftest page fixture): evaluate bundle directly.
    page.goto(f'file://{test_html_path}')
    # Full ToppreiseSuite harness (CONFIG et al.) exists only with DEBUG,
    # mirroring the shared page fixture in conftest.py.
    page.evaluate("() => localStorage.clear()")
    page.evaluate("() => { localStorage.setItem('tp_suite_v2_DEBUG', 'true'); localStorage.setItem('tp_suite_v2_MIGRATED_DEBUG_OFF', 'true'); }")
    page.evaluate(userscript_content)

    drop_store_filter(page)
    page.evaluate("() => { if(window.ToppreiseSuite) { window.ToppreiseSuite.CONFIG.USE_SHIPPING_PRICE = true; window.ToppreiseSuite.processListings(); } }")

    # Mock network request to return both series
    def handle_pricechart(route):
        if '1003795' in (route.request.post_data or '') or 'p_pc_pid=1003795' in route.request.url:
            # Series 0: Product price (59.98)
            # Series 1: Shipping price (65.98)
            now = page.evaluate("Date.now()")
            route.fulfill(
                status=200,
                headers={'access-control-allow-origin': '*'},
                content_type='application/json',
                body=f'[[[{now - 86400000}, 59.98], [{now}, 59.98]], [[{now - 86400000}, 65.98], [{now}, 65.98]]]'
            )
        else:
            route.continue_()

    page.route("**/plugins/product/pricechart*", handle_pricechart)

    # Set the card DOM to match the issue: Product = 59.98, Shipping = 65.98
    page.evaluate("""() => {
        const card = document.getElementById('card-competing-reference');
        card.dataset.tpProductId = '1003795';

        const priceInfo = card.querySelector('.Plugin_PriceInformation');
        priceInfo.innerHTML = `
            <div class="priceContainer productPrice">ab <span class="currency">CHF </span><div class="Plugin_Price">59.98</div></div>
            <div class="priceContainer shippingPrice">ab <span class="currency">CHF </span><div class="Plugin_Price">65.98</div></div>
        `;

        const badge = card.querySelector('.badge-dif');
        badge.className = 'badge badge-dif tp-deal-badge-interactive';
        badge.dataset.tpOriginalDiscount = '43';
        badge.innerHTML = '<div class="text">Differenz</div><p>-43%</p>';
    }""")

    # Clear memory cache so it fetches fresh
    page.evaluate("() => { if(window.ToppreiseSuite?.memoryCache) window.ToppreiseSuite.memoryCache.clear(); localStorage.clear(); }")

    # Click to verify
    page.locator('#card-competing-reference .badge-dif').click()

    # Wait for the emerald halo to be applied
    page.wait_for_selector("#card-competing-reference .tp-deal-alltime-low")

    # Should not have the not-low class
    badge = page.locator('#card-competing-reference .badge-dif')
    assert "tp-deal-not-low" not in badge.get_attribute("class")

    # No blend from 2 points: Vortief-Abstand with provenance label
    title = badge.get_attribute("title") or ""
    assert "Tiefstpreis bestätigt" in title
    assert "[Klicken: erneut prüfen]" in title
    page.close()



def test_process_listings_is_idempotent_and_does_not_flicker_or_loop(page: Page):
    """
    Validates that:
    1. Calling processListings repeatedly does NOT detach/re-append cards to the DOM (flicker prevention).
    2. Badge innerHTML is not unnecessarily recreated when content is identical.
    3. MutationObserver ignores internal card mutations (like image lazyload) and doesn't trigger loops.
    """
    # 1. Verify card DOM node identity stability across multiple processListings() calls
    is_node_stable = page.evaluate("""() => {
        const card = document.getElementById('card-cheapest');
        card._sentinel = { created: Date.now() };

        // Run processListings multiple times
        window.ToppreiseSuite.processListings();
        window.ToppreiseSuite.processListings();
        window.ToppreiseSuite.processListings();

        // Check if sentinel is still present on the exact same DOM node instance
        const cardAfter = document.getElementById('card-cheapest');
        return cardAfter._sentinel && cardAfter._sentinel === card._sentinel;
    }""")
    assert is_node_stable, "Card element was detached/re-created during processListings calls"

    # 2. Verify badge child node identity stability (no innerHTML thrashing)
    badge_child_stable = page.evaluate("""() => {
        const badge = document.querySelector('#card-cheapest .badge-dif');
        const firstChild = badge.firstElementChild;
        firstChild._sentinel = true;

        window.ToppreiseSuite.processListings();

        return badge.firstElementChild && badge.firstElementChild._sentinel === true;
    }""")
    assert badge_child_stable, "Badge inner DOM elements were destroyed/re-created during processListings"

    # 3. Verify MutationObserver does not loop on card-internal mutations (e.g. image lazyload)
    observer_no_loop = page.evaluate("""() => {
        return new Promise(resolve => {
            let runs = 0;
            const orig = window.ToppreiseSuite.processListings;
            window.ToppreiseSuite.processListings = function() {
                runs++;
                return orig.apply(this, arguments);
            };

            // Simulate image lazyload attribute/child modification inside card
            const imgContainer = document.querySelector('#card-cheapest .image_container');
            const dummy = document.createElement('span');
            dummy.className = 'lazyload-placeholder';
            imgContainer.appendChild(dummy);

            // Wait longer than CONFIG.OBSERVER_DEBOUNCE_MS (200ms)
            setTimeout(() => {
                window.ToppreiseSuite.processListings = orig;
                dummy.remove();
                resolve(runs);
            }, 350);
        });
    }""")
    # The debounce routes through the suite handle, so one scheduled render
    # is observable; what must not happen is a self-perpetuating loop.
    assert observer_no_loop <= 1, "MutationObserver looped processListings on an internal card mutation (lazyload loop)"


def test_observer_processes_mixed_owned_and_host_mutations(page: Page):
    """One childList record mixing own paint with a host node must still invalidate the card."""
    cleared = page.evaluate("""() => {
        return new Promise(resolve => {
            // clearCardCache (observer-only caller) deletes this marker; a
            // skipped record leaves it untouched. Rebuilds never carry it.
            const card = document.getElementById('card-cheapest');
            card._tpPriceInfo = { planted: true };

            // Same-task batch: own badge plus a genuine host node land in one record.
            const badge = document.createElement('div');
            badge.className = 'tp-injected-badge';
            const hostNote = document.createElement('span');
            hostNote.className = 'host-note';
            hostNote.textContent = 'Abholung möglich';
            card.append(badge, hostNote);

            // Wait longer than CONFIG.OBSERVER_DEBOUNCE_MS (200ms)
            setTimeout(() => {
                const gone = card._tpPriceInfo?.planted !== true;
                badge.remove();
                hostNote.remove();
                resolve(gone);
            }, 350);
        });
    }""")
    assert cleared, "MutationObserver dropped a host update batched with own paint"


def test_observer_render_is_observable_via_suite_handle(page: Page):
    """Wrapping the suite handle must observe observer-triggered renders."""
    runs = page.evaluate("""() => {
        return new Promise(resolve => {
            let runs = 0;
            const orig = window.ToppreiseSuite.processListings;
            window.ToppreiseSuite.processListings = function() {
                runs++;
                return orig.apply(this, arguments);
            };

            const card = document.getElementById('card-cheapest');
            const probe = document.createElement('div');
            probe.className = 'host-probe';
            card.appendChild(probe);

            // Wait longer than CONFIG.OBSERVER_DEBOUNCE_MS (200ms)
            setTimeout(() => {
                window.ToppreiseSuite.processListings = orig;
                probe.remove();
                resolve(runs);
            }, 350);
        });
    }""")
    assert runs >= 1, "Observer-triggered render bypassed the suite handle"


def test_card_memoization_caches_dom_queries_and_text(page: Page):
    res = page.evaluate("""() => {
        const card = document.querySelector('#card-cheapest');
        window.ToppreiseSuite.clearCardCache(card);

        // Before caching, _tpDealerRows and _tpTextLower should be undefined
        const beforeDealer = card._tpDealerRows;
        const beforeText = card._tpTextLower;

        // Query dealer rows
        const dealerRows = window.ToppreiseSuite.getCardDealerRows(card);

        // Trigger negative terms check to populate _tpTextLower
        window.ToppreiseSuite.updateConfig('FILTER_NEG_ENABLED', true);
        window.ToppreiseSuite.updateConfig('NEGATIVE_TERMS', 'randomtestterm');

        const afterDealer = card._tpDealerRows;
        const afterText = card._tpTextLower;

        // Clear cache and verify deletion
        window.ToppreiseSuite.clearCardCache(card);
        const resetDealer = card._tpDealerRows;
        const resetText = card._tpTextLower;

        // Reset negative terms
        window.ToppreiseSuite.updateConfig('NEGATIVE_TERMS', '');
        window.ToppreiseSuite.updateConfig('FILTER_NEG_ENABLED', false);

        return {
            beforeDealer: beforeDealer === undefined,
            beforeText: beforeText === undefined,
            hasDealerRows: Array.isArray(dealerRows) && dealerRows.length > 0,
            dealerCached: afterDealer === dealerRows,
            textCached: typeof afterText === 'string' && afterText.length > 0,
            cleared: resetDealer === undefined && resetText === undefined
        };
    }""")

    assert res['beforeDealer'] is True
    assert res['beforeText'] is True
    assert res['hasDealerRows'] is True
    assert res['dealerCached'] is True
    assert res['textCached'] is True
    assert res['cleared'] is True



def test_card_layout_prevents_wrapping_and_irregular_heights(page: Page):
    drop_store_filter(page)
    res = page.evaluate("""() => {
        const card = document.getElementById('card-expensive');
        // Set long product title and subline similar to Samsung TV in screenshot
        card.querySelector('.product-name').textContent = 'SAMSUNG UE55U8070HUXXN (Crystal UHD U8070H, 2026), CH-Modell';
        
        let hist = card.querySelector('.tp-card-historical-price');
        if (!hist) {
            hist = document.createElement('div');
            hist.className = 'tp-card-historical-price tp-is-record-low';
            hist.textContent = 'Bisher: CHF 699.00 (-39%)';
            card.querySelector('.Plugin_PriceInformation').appendChild(hist);
        }

        const innerRow = card.querySelector('.row.h-100');
        const imgCol = innerRow.children[0];
        const textCol = innerRow.children[1];

        const innerRowFlexWrap = window.getComputedStyle(innerRow).flexWrap;
        const textColMinWidth = window.getComputedStyle(textCol).minWidth;
        const imgTop = imgCol.getBoundingClientRect().top;
        const textTop = textCol.getBoundingClientRect().top;
        const imgLeft = imgCol.getBoundingClientRect().left;
        const textLeft = textCol.getBoundingClientRect().left;

        return {
            innerRowFlexWrap,
            textColMinWidth,
            isSideBySide: Math.abs(imgTop - textTop) < 5,
            isTextToRightOfImage: textLeft > imgLeft,
            cardHeight: card.getBoundingClientRect().height
        };
    }""")

    assert res['innerRowFlexWrap'] == 'nowrap'
    assert res['textColMinWidth'] == '0px'
    assert res['isSideBySide'] is True
    assert res['isTextToRightOfImage'] is True
    assert res['cardHeight'] < 215



def test_card_layout_nested_rows_preserves_vertical_stacking_and_prices(page: Page):
    # Regression test for production /neue-toppreise card hierarchy where details column contains
    # an inner <div class="row h-100"> holding .product-name and .product-price.
    # Verifies price and sparklines are vertically stacked below title, never pushed horizontally.
    res = page.evaluate("""() => {
        // Create authentic production /neue-toppreise nested row card
        const card = document.createElement('a');
        card.id = 'test-nested-card';
        card.className = 'Plugin_Product medium-box col-12 col-sm-6 col-lg-4 col-xxxl-3';
        card.href = '/preisvergleich/Audio/JBL-Wave-Flex-2-p12345';
        card.dataset.entityId = '12345';
        card.innerHTML = `
            <div class="row h-100">
                <div class="col-auto">
                    <div class="product-image">
                        <img style="height:80px;width:80px;" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='80' height='80'%3E%3Crect width='80' height='80' fill='%23334155'/%3E%3C/svg%3E">
                    </div>
                </div>
                <div class="col">
                    <div class="row h-100">
                        <div class="product-name col-12">JBL Wave Flex 2, Weiss (JBLWFLEX2WHT)</div>
                        <div class="product-price col-12">
                            <div class="price">
                                <div class="Plugin_PriceInformation price_information_product_small">
                                    <div class="priceContainer shippingPrice">
                                        <span class="currency">CHF </span><div class="Plugin_Price">49.90</div>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
            <div class="badge badge-dif m_26_50"><div class="text">Differenz</div><p>-33%</p></div>
        `;

        const grid = document.querySelector('.standardList') || document.body;
        grid.appendChild(card);

        // Compute layout geometry
        const outerRow = card.children[0];
        const innerRow = card.querySelector('.col > .row');
        const nameEl = card.querySelector('.product-name');
        const priceEl = card.querySelector('.product-price');

        const cardRect = card.getBoundingClientRect();
        const nameRect = nameEl.getBoundingClientRect();
        const priceRect = priceEl.getBoundingClientRect();

        const outerWrap = window.getComputedStyle(outerRow).flexWrap;
        const innerDir = window.getComputedStyle(innerRow).flexDirection;

        // Clean up
        card.remove();

        return {
            outerWrap,
            innerDir,
            priceIsBelowName: priceRect.top >= nameRect.bottom - 2,
            priceIsInsideCard: priceRect.right <= cardRect.right + 2,
            priceIsVisible: priceRect.height > 0 && priceRect.width > 0
        };
    }""")

    assert res['outerWrap'] == 'nowrap'
    assert res['innerDir'] == 'column'
    assert res['priceIsBelowName'] is True
    assert res['priceIsInsideCard'] is True
    assert res['priceIsVisible'] is True




def test_native_category_management_coexistence(page: Page):
    # Verifies that native category management elements (sidebar, Plugin_IgnoredCategories,
    # card .hideCategoryTrigger) coexist with Toppreise Suite controls (the suite no longer
    # injects its own per-card block button; the card corner belongs to the native trigger).
    res = page.evaluate("""() => {
        const sidebar = document.querySelector('.Plugin_CategoryMainSelectionLeft');
        const nativeBar = document.querySelector('.Plugin_IgnoredCategories');
        const suiteBar = document.getElementById('tp-suite-filter-bar');
        const card = document.getElementById('card-cheapest');
        const nativeTrigger = card ? card.querySelector('.hideCategoryTrigger') : null;
        const badge = card ? card.querySelector('.badge-dif') : null;

        return {
            sidebarExists: !!sidebar,
            nativeBarExists: !!nativeBar,
            suiteBarExists: !!suiteBar,
            nativeTriggerExists: !!nativeTrigger,
            suiteBlockAbsent: !card?.querySelector('.tp-card-quick-block'),
            badgeExists: !!badge,
            nativeTriggerTop: nativeTrigger ? window.getComputedStyle(nativeTrigger).top : '',
            nativeTriggerRight: nativeTrigger ? window.getComputedStyle(nativeTrigger).right : ''
        };
    }""")

    assert res['sidebarExists'] is True
    assert res['nativeBarExists'] is True
    assert res['suiteBarExists'] is True
    assert res['nativeTriggerExists'] is True
    assert res['suiteBlockAbsent'] is True
    assert res['badgeExists'] is True
    assert res['nativeTriggerTop'] == '0px'
    assert res['nativeTriggerRight'] == '0px'



def test_native_category_management_interactions(page: Page):
    # Verifies interactive native category controls:
    # 1. Expand/collapse sidebar categories
    # 2. Clicking .f_IgnoredCategories_Hide adds an ignored chip to Plugin_IgnoredCategories
    # 3. Clicking .f_IgnoredCategories_Show removes the chip
    res = page.evaluate("""() => {
        const showMore = document.querySelector('.f_showMoreCatDetails');
        const hideMore = document.querySelector('.f_hideMoreCatDetails');
        const hiddenBefore = Array.from(document.querySelectorAll('.Plugin_CategoryMainSelectionLeft li.showExpandedOnly')).map(el => el.style.display);
        
        // Click show more
        showMore.click();
        const shownAfter = Array.from(document.querySelectorAll('.Plugin_CategoryMainSelectionLeft li.showExpandedOnly')).map(el => el.style.display);

        // Click hide more
        hideMore.click();
        const hiddenAgain = Array.from(document.querySelectorAll('.Plugin_CategoryMainSelectionLeft li.showExpandedOnly')).map(el => el.style.display);

        // Click first hide cross in sidebar (Computer & Zubehör)
        const firstCross = document.querySelector('.Plugin_CategoryMainSelectionLeft .f_IgnoredCategories_Hide');
        firstCross.click();

        const bar = document.querySelector('.Plugin_IgnoredCategories');
        const ignoredCount = bar.getAttribute('data-ignored-count');
        const chip = bar.querySelector('.ignoredCategory');
        const chipText = chip ? chip.textContent.trim() : '';

        // Click chip to remove
        if (chip) chip.click();
        const countAfterRemove = bar.getAttribute('data-ignored-count');

        return {
            hiddenBeforeAllNone: hiddenBefore.every(s => s === 'none'),
            shownAfterAllFlex: shownAfter.every(s => s === 'flex'),
            hiddenAgainAllNone: hiddenAgain.every(s => s === 'none'),
            ignoredCount,
            chipText,
            countAfterRemove
        };
    }""")

    assert res['hiddenBeforeAllNone'] is True
    assert res['shownAfterAllFlex'] is True
    assert res['hiddenAgainAllNone'] is True
    assert res['ignoredCount'] == '1'
    assert 'Computer & Zubehör' in res['chipText']
    assert res['countAfterRemove'] == '0'



def test_expandable_category_sidebar_interactions(page: Page):
    """
    Verifies the in-sidebar expandable category tree on feed pages:
    1. #Plugin_CategoryMainSelectionLeft gains .tp-tree-enhanced
    2. .tp-cat-search-box is mounted with .tp-cat-search-input
    3. Root category LI elements gain .tp-cat-toggle (▸)
    4. Typing into search input filters the tree and shows matching results
    5. Clicking toggle fans out child sublist
    """
    res = page.evaluate("""async () => {
        // Seed category menu cache in page test context
        const menuHash = document.querySelector('.Plugin_CategoryMenu')?.getAttribute('data-hash') || 'a60134';
        localStorage.setItem('c_cm_hash_de', menuHash);
        localStorage.setItem('c_cm_data_de', JSON.stringify([
            {
                id: 'c200',
                title: 'Computer &amp; Zubehör',
                url: '/produktsuche/Computer-Zubehoer-c200',
                parentID: '',
                hasChildren: true,
                children: [
                    {
                        id: 'c8',
                        title: 'Komplettsysteme',
                        url: '/produktsuche/Computer-Zubehoer/Komplettsysteme-c8',
                        parentID: 'c200',
                        hasChildren: false
                    }
                ]
            },
            {
                id: 'c900',
                title: 'Videogames',
                url: '/produktsuche/Videogames-c900',
                parentID: '',
                hasChildren: false
            }
        ]));

        const sidebar = document.querySelector('.Plugin_CategoryMainSelectionLeft');
        const enhanced = sidebar?.classList.contains('tp-tree-enhanced');
        const searchInput = sidebar?.querySelector('.tp-cat-search-input');
        const toggles = sidebar?.querySelectorAll('.tp-cat-toggle');

        // Search interaction
        searchInput.value = 'videogames';
        searchInput.dispatchEvent(new Event('input', { bubbles: true }));
        await new Promise(r => setTimeout(r, 60));

        const resultsBox = sidebar?.querySelector('.tp-cat-search-results');
        const searchVisible = resultsBox && window.getComputedStyle(resultsBox).display !== 'none';
        const hitCount = resultsBox?.querySelectorAll('.tp-cat-result-item').length || 0;

        const firstHit = resultsBox?.querySelector('.tp-cat-result-item');
        const searchHideBtn = firstHit?.querySelector('.ignoreCategory.f_IgnoredCategories_Hide');
        const searchHideBtnExists = !!searchHideBtn;

        // 1-click disable in search results
        if (searchHideBtn) searchHideBtn.click();
        await new Promise(r => setTimeout(r, 60));

        const searchHitIgnoredAfterHide = firstHit?.classList.contains('ignoredCategoryEntry');
        const searchBtnClassAfterHide = firstHit?.querySelector('.ignoreCategory')?.className || '';
        const searchIconClassAfterHide = firstHit?.querySelector('.ignoreCategory i')?.className || '';

        // 1-click restore in search results
        const searchShowBtn = firstHit?.querySelector('.ignoreCategory.f_IgnoredCategories_Show');
        if (searchShowBtn) searchShowBtn.click();
        await new Promise(r => setTimeout(r, 60));

        const searchHitIgnoredAfterRestore = firstHit?.classList.contains('ignoredCategoryEntry');
        const searchBtnClassAfterRestore = firstHit?.querySelector('.ignoreCategory')?.className || '';
        const searchIconClassAfterRestore = firstHit?.querySelector('.ignoreCategory i')?.className || '';

        // Clear search
        const clearBtn = sidebar?.querySelector('.tp-cat-search-clear');
        clearBtn?.click();

        // Expand first category (Computer & Zubehör, c200)
        const firstToggle = toggles && toggles.length > 0 ? toggles[0] : null;
        if (firstToggle) firstToggle.click();
        await new Promise(r => setTimeout(r, 60));

        const sublist = sidebar?.querySelector('.tp-cat-sublist');
        const childCount = sublist?.querySelectorAll('.tp-cat-item').length || 0;

        // Disabling category keeps sublist expandable and toggle enabled for read-only browsing
        const firstLi = firstToggle?.closest('li');
        const hideBtn = firstLi?.querySelector('.f_IgnoredCategories_Hide');
        const hideColor = hideBtn ? window.getComputedStyle(hideBtn).color : null;
        const hideOpacity = hideBtn ? window.getComputedStyle(hideBtn).opacity : null;
        if (hideBtn) hideBtn.click();
        await new Promise(r => setTimeout(r, 60));

        const sublistAfterHide = firstLi?.querySelector('.tp-cat-sublist');
        const toggleDisabledAfterHide = !!firstToggle?.disabled;
        const rowBgAfterHide = firstLi?.querySelector('.tp-cat-row') ? window.getComputedStyle(firstLi.querySelector('.tp-cat-row')).backgroundColor : null;

        // Subcategory mute buttons are suppressed under disabled parent
        const childHideBtnWhileParentDisabled = firstLi?.querySelector('.tp-cat-sublist .ignoreCategory');
        const childHideBtnDisplayAfterHide = childHideBtnWhileParentDisabled ? window.getComputedStyle(childHideBtnWhileParentDisabled).display : null;

        // Can collapse and re-expand while parent is disabled
        if (firstToggle) firstToggle.click();
        await new Promise(r => setTimeout(r, 60));
        const sublistAfterManualCollapse = firstLi?.querySelector('.tp-cat-sublist');

        if (firstToggle) firstToggle.click();
        await new Promise(r => setTimeout(r, 60));
        const sublistAfterManualReexpand = firstLi?.querySelector('.tp-cat-sublist');

        // Searching for child category when parent is disabled returns 0 results
        searchInput.value = 'komplett';
        searchInput.dispatchEvent(new Event('input', { bubbles: true }));
        await new Promise(r => setTimeout(r, 60));
        const childHitsWhenParentIgnored = resultsBox?.querySelectorAll('.tp-cat-result-item').length || 0;
        clearBtn?.click();

        // Re-enabling restores toggle interactivity
        const showBtn = document.querySelector('.Plugin_IgnoredCategories .f_IgnoredCategories_Show') || document.querySelector('.f_IgnoredCategories_Show');
        const showBtnHtml = showBtn ? showBtn.outerHTML : 'none';
        if (showBtn) showBtn.click();
        await new Promise(r => setTimeout(r, 60));
        const toggleDisabledAfterShow = !!firstToggle?.disabled;

        // Ensure sublist is open to test subcategory exclusion sync
        if (!firstLi?.querySelector('.tp-cat-sublist') && firstToggle) {
            firstToggle.click();
            await new Promise(r => setTimeout(r, 60));
        }

        const sublistReopened = firstLi?.querySelector('.tp-cat-sublist');
        const childLi = sublistReopened?.querySelector('.tp-cat-item');
        const childHideBtn = childLi?.querySelector('.f_IgnoredCategories_Hide');
        const childIgnoredBefore = childLi?.classList.contains('ignoredCategoryEntry');

        // Click hide on child category
        if (childHideBtn) childHideBtn.click();
        await new Promise(r => setTimeout(r, 200));

        const childIgnoredAfter = childLi?.classList.contains('ignoredCategoryEntry');
        const childBtnClassAfter = childLi?.querySelector('.ignoreCategory')?.className || '';
        const childIconClassAfter = childLi?.querySelector('.ignoreCategory i')?.className || '';
        const parentIgnoredWhenChildIgnored = firstLi?.classList.contains('ignoredCategoryEntry');
        const parentLinkLineWhenChildIgnored = window.getComputedStyle(firstLi.querySelector('.tp-cat-row > a')).textDecorationLine;
        const parentToggleEl = firstLi?.querySelector('.tp-cat-row > .tp-cat-toggle');
        const parentHasIgnoredExpanded = !!firstLi?.classList.contains('tp-cat-has-ignored');
        const parentToggleColorExpanded = parentToggleEl ? window.getComputedStyle(parentToggleEl).color : '';

        // Collapse parent while child is ignored: ancestor marker & amber color must persist
        if (parentToggleEl) parentToggleEl.click();
        await new Promise(r => setTimeout(r, 200));
        const parentHasIgnoredCollapsed = !!firstLi?.classList.contains('tp-cat-has-ignored');
        const parentToggleColorCollapsed = parentToggleEl ? window.getComputedStyle(parentToggleEl).color : '';

        // Re-expand parent to restore child
        if (parentToggleEl) parentToggleEl.click();
        await new Promise(r => setTimeout(r, 60));
        const childLiRestorable = firstLi?.querySelector('.tp-cat-sublist .tp-cat-item');

        // Click unhide on child category via its '+' button
        const childShowBtn = childLiRestorable?.querySelector('.f_IgnoredCategories_Show');
        if (childShowBtn) childShowBtn.click();
        await new Promise(r => setTimeout(r, 200));

        const childIgnoredRestored = childLiRestorable?.classList.contains('ignoredCategoryEntry');
        const childBtnClassRestored = childLiRestorable?.querySelector('.ignoreCategory')?.className || '';
        const childIconClassRestored = childLiRestorable?.querySelector('.ignoreCategory i')?.className || '';
        const parentHasIgnoredRestored = !!firstLi?.classList.contains('tp-cat-has-ignored');
        const parentToggleColorRestored = parentToggleEl ? window.getComputedStyle(parentToggleEl).color : '';

        // Disabling parent itself (with no disabled child) must NOT set tp-cat-has-ignored
        const parentHideBtn = firstLi?.querySelector(':scope > .tp-cat-row > .f_IgnoredCategories_Hide');
        if (parentHideBtn) parentHideBtn.click();
        await new Promise(r => setTimeout(r, 60));
        const parentHasIgnoredWhenSelfDisabled = !!firstLi?.classList.contains('tp-cat-has-ignored');
        const parentShowBtn = firstLi?.querySelector(':scope > .tp-cat-row > .f_IgnoredCategories_Show');
        if (parentShowBtn) parentShowBtn.click();
        await new Promise(r => setTimeout(r, 60));

        return {
            enhanced: !!enhanced,
            hasSearch: !!searchInput,
            togglesCount: toggles?.length || 0,
            searchVisible,
            hitCount,
            searchHideBtnExists,
            searchHitIgnoredAfterHide: !!searchHitIgnoredAfterHide,
            searchBtnClassAfterHide,
            searchIconClassAfterHide,
            searchHitIgnoredAfterRestore: !!searchHitIgnoredAfterRestore,
            searchBtnClassAfterRestore,
            searchIconClassAfterRestore,
            hasSublist: !!sublist,
            childCount,
            hideColor,
            hideOpacity,
            sublistAfterHide: !!sublistAfterHide,
            toggleDisabledAfterHide,
            childHideBtnDisplayAfterHide,
            sublistAfterManualCollapse: !!sublistAfterManualCollapse,
            sublistAfterManualReexpand: !!sublistAfterManualReexpand,
            rowBgAfterHide,
            childHitsWhenParentIgnored,
            toggleDisabledAfterShow,
            childIgnoredBefore: !!childIgnoredBefore,
            childIgnoredAfter: !!childIgnoredAfter,
            childBtnClassAfter,
            childIconClassAfter,
            parentIgnoredWhenChildIgnored: !!parentIgnoredWhenChildIgnored,
            parentLinkLineWhenChildIgnored,
            childIgnoredRestored: !!childIgnoredRestored,
            childBtnClassRestored,
            childIconClassRestored,
            parentHasIgnoredExpanded,
            parentToggleColorExpanded,
            parentHasIgnoredCollapsed,
            parentToggleColorCollapsed,
            parentHasIgnoredRestored,
            parentToggleColorRestored,
            parentHasIgnoredWhenSelfDisabled
        };
    }""")

    assert res['enhanced'] is True
    assert res['hasSearch'] is True
    assert res['togglesCount'] > 0
    assert res['searchVisible'] is True
    assert res['hitCount'] >= 1
    assert res['searchHideBtnExists'] is True
    assert res['searchHitIgnoredAfterHide'] is True
    assert 'f_IgnoredCategories_Show' in res['searchBtnClassAfterHide']
    assert 'TPIcons-plus' in res['searchIconClassAfterHide']
    assert res['searchHitIgnoredAfterRestore'] is False
    assert 'f_IgnoredCategories_Hide' in res['searchBtnClassAfterRestore']
    assert 'TPIcons-cross' in res['searchIconClassAfterRestore']
    assert res['hasSublist'] is True
    assert res['childCount'] >= 1
    # Vanilla styling: no permanent red color and hidden by default until hover
    assert '239, 68, 68' not in (res['hideColor'] or '')
    assert float(res['hideOpacity'] or '0') <= 0.1
    assert res['sublistAfterHide'] is True
    assert res['toggleDisabledAfterHide'] is False
    assert res['childHideBtnDisplayAfterHide'] == 'none'
    assert res['sublistAfterManualCollapse'] is False
    assert res['sublistAfterManualReexpand'] is True
    # Vanilla styling: no red background tint on ignored row
    assert '239, 68, 68' not in (res['rowBgAfterHide'] or '')
    assert res['childHitsWhenParentIgnored'] == 0
    assert res['toggleDisabledAfterShow'] is False
    assert res['childIgnoredBefore'] is False
    assert res['childIgnoredAfter'] is True
    assert 'f_IgnoredCategories_Show' in res['childBtnClassAfter']
    assert 'TPIcons-plus' in res['childIconClassAfter']
    assert res['parentIgnoredWhenChildIgnored'] is False
    assert 'line-through' not in res['parentLinkLineWhenChildIgnored']
    assert res['childIgnoredRestored'] is False
    assert 'f_IgnoredCategories_Hide' in res['childBtnClassRestored']
    assert 'TPIcons-cross' in res['childIconClassRestored']
    assert res['parentHasIgnoredExpanded'] is True
    assert res['parentToggleColorExpanded'] == 'rgb(245, 158, 11)'
    assert res['parentHasIgnoredCollapsed'] is True
    assert res['parentToggleColorCollapsed'] == 'rgb(245, 158, 11)'
    assert res['parentHasIgnoredRestored'] is False
    assert res['parentToggleColorRestored'] != 'rgb(245, 158, 11)'
    assert res['parentHasIgnoredWhenSelfDisabled'] is False



def test_showproductprice_vs_showshippingprice_consistency(browser, userscript_content):
    """
    Validates that when Toppreise is in 'showproductprice' mode (Produktpreis exkl. Versand):
    1. isShippingPriceActive() returns false.
    2. The visible product price (e.g. 39.95) is extracted, NOT the hidden shipping price (47.90).
    3. The price history series matches the active mode (Series 0 for product price),
       preventing false markup calculations like +21% next to a 39.95 price.
    4. Switching to 'showshippingprice' dynamically selects the shipping price (47.90) and Series 1.
    """
    test_html_path = os.path.join(os.path.dirname(__file__), 'mock_toppreise.html')
    page = browser.new_page()
    page.goto(f'file://{test_html_path}')
    # Full ToppreiseSuite harness (isShippingPriceActive et al.) exists only
    # with DEBUG, mirroring the shared page fixture in conftest.py.
    page.evaluate("() => localStorage.clear()")
    page.evaluate("() => { localStorage.setItem('tp_suite_v2_DEBUG', 'true'); localStorage.setItem('tp_suite_v2_MIGRATED_DEBUG_OFF', 'true'); }")
    page.evaluate(userscript_content)

    # Mock pricechart response with distinct series:
    # Series 0 (Produktpreis): current 39.95, low 39.65 -> +0.75% (+1%)
    # Series 1 (Versandpreis): current 47.90, low 39.65 -> +20.8% (+21%)
    now = page.evaluate("Date.now()")
    def handle_pricechart(route):
        if '787382' in (route.request.post_data or '') or 'p_pc_pid=787382' in route.request.url:
            route.fulfill(
                status=200,
                headers={'access-control-allow-origin': '*'},
                content_type='application/json',
                body=f'[[[{now - 86400000}, 39.65], [{now}, 39.95]], [[{now - 86400000}, 39.65], [{now}, 47.90]]]'
            )
        else:
            route.continue_()

    page.route("**/plugins/product/pricechart*", handle_pricechart)

    # 1. Switch body to showproductprice (native Toppreise 'Produktpreis' setting)
    drop_store_filter(page)
    page.evaluate("""() => {
        document.body.classList.remove('showshippingprice');
        document.body.classList.add('showproductprice');

        const card = document.getElementById('card-competing-reference');
        card.setAttribute('href', '/preisvergleich/Kopfhoerer/JBL-Wave-Flex-2-p787382');
        card.dataset.entityId = '787382';
        card.dataset.tpProductId = '787382';
        card._tpPriceInfo = null;

        const priceInfo = card.querySelector('.Plugin_PriceInformation');
        priceInfo.innerHTML = `
            <div class="priceContainer productPrice">ab <span class="currency">CHF </span><div class="Plugin_Price">39.95</div></div>
            <div class="priceContainer shippingPrice" style="display: none;">ab <span class="currency">CHF </span><div class="Plugin_Price">47.90</div></div>
        `;

        const badge = card.querySelector('.badge-dif');
        badge.className = 'badge badge-dif tp-deal-badge-interactive';
        badge.dataset.tpOriginalDiscount = '33';
        badge.innerHTML = '<div class="text">Differenz</div><p>-33%</p>';

        localStorage.clear();
        if (window.ToppreiseSuite?.memoryCache) window.ToppreiseSuite.memoryCache.clear();
        window.ToppreiseSuite?.processListings?.();
    }""")

    # Verify isShippingPriceActive() is false
    assert page.evaluate("() => window.ToppreiseSuite.isShippingPriceActive()") is False

    # Click badge to trigger price check
    page.locator('#card-competing-reference .badge-dif').click()

    # Wait for check to complete (loading class removed)
    page.wait_for_selector("#card-competing-reference .badge-dif:not(.tp-deal-loading)")

    # The badge markup must NOT be +21% (it should be +1% based on 39.95 vs 39.65)
    badge_html = page.locator('#card-competing-reference .badge-dif').inner_html()
    assert "+21%" not in badge_html, f"Expected no +21% false markup, got {badge_html}"
    assert "+1%" in badge_html or "-33%" in badge_html, f"Expected +1% markup, got {badge_html}"

    # 2. Now switch body to showshippingprice
    page.evaluate("""() => {
        document.body.classList.remove('showproductprice');
        document.body.classList.add('showshippingprice');
        const card = document.getElementById('card-competing-reference');
        card._tpPriceInfo = null;
        const shp = card.querySelector('.priceContainer.shippingPrice');
        if (shp) shp.style.display = '';
        localStorage.clear();
        if (window.ToppreiseSuite?.memoryCache) window.ToppreiseSuite.memoryCache.clear();
    }""")

    assert page.evaluate("() => window.ToppreiseSuite.isShippingPriceActive()") is True

    # Re-click to check with shipping active
    page.locator('#card-competing-reference .badge-dif').click()
    page.wait_for_selector("#card-competing-reference .badge-dif:not(.tp-deal-loading)")

    # Now shipping price (47.90 vs 39.65) yields +21%
    badge_html_shp = page.locator('#card-competing-reference .badge-dif').inner_html()
    assert "+21%" in badge_html_shp, f"Expected +21% markup with shipping active, got {badge_html_shp}"
    page.close()






def test_dealer_name_direct_from_dom_dealer_row(page: Page):
    """Catalog cards carry dealer rows: after verification the dealer name
    renders directly as a product-page link, with zero product-page fetches
    and no click. Production hrefs resolve to https; the file:// mock needs
    an absolute href to simulate that."""
    page.evaluate("""() => {
        const card = document.querySelector('#card-cheapest');
        card.setAttribute('href', 'https://www.toppreise.ch/preisvergleich/Grafikkarten/Nvidia-RTX-4090-p797571');
        window.ToppreiseSuite.clearCardCache(card);
    }""")
    mock_pricechart(page, {'797571': 1800})
    product_hits = []
    def handle_product(route):
        product_hits.append(route.request.url)
        route.fulfill(status=404, headers={'access-control-allow-origin': '*'}, body='Not Found')
    page.route('**/preisvergleich/**', handle_product)

    page.wait_for_selector('#card-cheapest .badge-dif')
    page.click('#card-cheapest .badge-dif')
    page.wait_for_selector('#card-cheapest .badge-dif.tp-deal-alltime-low')

    name = page.locator('#card-cheapest a.tp-dealer-name')
    assert name.is_visible()
    assert 'Digitec' in (name.text_content() or '')
    assert '/preisvergleich/' in (name.get_attribute('href') or '')
    # Inside its own row above the price row
    assert name.evaluate("el => el.parentElement.className") == 'tp-card-dealer-row'
    assert name.evaluate("el => el.parentElement.firstElementChild === el")
    assert page.locator('#card-cheapest .tp-dealer-btn').count() == 0
    assert len(product_hits) == 0


def test_dealer_row_sits_above_price_and_bell_never_wraps(page: Page):
    """The merchant row sits directly above the price line and is right-aligned.
    The price line container does not wrap, keeping the alarm bell on the exact
    same horizontal line alongside the price."""
    page.evaluate("""() => {
        const card = document.querySelector('#card-cheapest');
        card.setAttribute('href', 'https://www.toppreise.ch/preisvergleich/Grafikkarten/Nvidia-RTX-4090-p797571');
        window.ToppreiseSuite.clearCardCache(card);
    }""")
    mock_pricechart(page, {'797571': 1800})
    page.wait_for_selector('#card-cheapest .badge-dif')
    page.click('#card-cheapest .badge-dif')
    page.wait_for_selector('#card-cheapest .badge-dif.tp-deal-alltime-low')
    page.wait_for_selector('#card-cheapest a.tp-dealer-name')

    layout_info = page.evaluate("""() => {
        const card = document.querySelector('#card-cheapest');
        const dealerRow = card.querySelector('.tp-card-dealer-row');
        const priceContainer = card.querySelector('.priceContainer:not([style*="display: none"])');
        const priceEl = card.querySelector('.Plugin_Price');
        const bellGroup = card.querySelector('.tp-card-alarm-group');
        const dealerRect = dealerRow.getBoundingClientRect();
        const priceRect = priceContainer.getBoundingClientRect();
        const priceElRect = priceEl.getBoundingClientRect();
        const bellRect = bellGroup.getBoundingClientRect();
        const priceStyle = window.getComputedStyle(priceContainer);

        return {
            dealerTop: dealerRect.top,
            priceTop: priceRect.top,
            priceElTop: priceElRect.top,
            bellTop: bellRect.top,
            dealerBottom: dealerRect.bottom,
            priceFlexWrap: priceStyle.flexWrap,
            dealerRowJustify: window.getComputedStyle(dealerRow).justifyContent
        };
    }""")

    # Dealer row must be strictly above price container
    assert layout_info['dealerBottom'] <= layout_info['priceTop'] + 2
    # Dealer row is right-aligned
    assert layout_info['dealerRowJustify'] == 'flex-end'
    # Bell and price must be on the same vertical level (not wrapped below)
    assert abs(layout_info['priceElTop'] - layout_info['bellTop']) <= 6
    # Price container does not wrap
    assert layout_info['priceFlexWrap'] == 'nowrap'


def test_dealer_button_visible_in_listenansicht_with_hidden_shipping(page: Page):
    """In Listenansicht, cards have no native dealer rows, and shippingPrice is
    hidden for zzgl. Versandkosten. The dealer check button (🏬) must anchor to
    the visible productPrice container, stay discoverable (opacity > 0.5), and
    not get crushed to 0px width by flex rules."""
    page.evaluate("""() => {
        const card = document.querySelector('#card-cheapest');
        card.className = 'Plugin_Product mixedBrowsingList container mixedList';
        card.setAttribute('href', 'https://www.toppreise.ch/preisvergleich/Grafikkarten/Nvidia-RTX-4090-p797571');
        // Remove native dealer rows (Listenansicht has none)
        card.querySelectorAll('.Plugin_DealerRelProdPriceInfo').forEach(el => el.remove());
        // Setup shippingPrice (hidden) and productPrice (visible)
        const priceInfo = card.querySelector('.Plugin_PriceInformation, .price_information_product') || card;
        priceInfo.innerHTML = `
          <div class="offersContainer"><div class="offers row"><div class="col-12 text-right">19 Angebote ab</div></div></div>
          <div class="priceContainer shippingPrice" style="display: none !important;">
            <span class="currency">CHF</span>
            <div class="Plugin_Price">1810.00</div>
            <div class="shippingText">inkl. Versandkosten</div>
          </div>
          <div class="priceContainer productPrice">
            <span class="currency">CHF</span>
            <div class="Plugin_Price">1800.00</div>
            <div class="shippingText">zzgl. Versandkosten</div>
          </div>
        `;
        window.ToppreiseSuite.clearCardCache(card);
    }""")
    seed_verified_deal(page, '797571', {'tiefstpreis': 1800, 'median': 2200, 'isShippingPrice': False})

    btn = page.locator('#card-cheapest .tp-dealer-btn')
    assert btn.is_visible()
    assert btn.text_content() == '🏬'

    # Must be placed in dedicated dealer row immediately preceding visible productPrice
    assert btn.evaluate("el => el.parentElement.className") == 'tp-card-dealer-row'
    target_class = btn.evaluate("el => el.parentElement.nextElementSibling.className")
    assert 'productPrice' in target_class
    assert 'shippingPrice' not in target_class

    # Must be discoverable (opacity 0.65) and retain non-zero width
    btn_info = btn.evaluate("""el => {
        const cs = window.getComputedStyle(el);
        return {
            opacity: parseFloat(cs.opacity),
            width: parseFloat(cs.width),
            flex: cs.flex
        };
    }""")
    assert btn_info['opacity'] >= 0.6
    assert btn_info['width'] > 10
    assert '0 0 auto' in btn_info['flex']



def test_heat_chrome_keeps_site_colors_and_spark(page: Page):
    """Chrome-only heat keeps the site skin: heated cards carry the same dark
    site text as unheated ones, and the sparkline keeps its blue stroke (no
    heated-card override). The sparkline never bleeds over truncated subline
    text (overflow:visible regression)."""
    page.evaluate("""() => {
        const full = {
            tiefstpreis: 1800, hoechstpreis: 2600, medianPrice: 3600,
            previousLow: 2000, isNewAllTimeLow: true, realDiscountVsPrevLow: 10,
            dataPointCount: 10, time: Date.now()
        };
        localStorage.setItem('tp_hist_v1_797571', JSON.stringify(full));
        if (window.ToppreiseSuite?.memoryCache) window.ToppreiseSuite.memoryCache.set(window.ToppreiseSuite.statsKey('797571'), full);
        const aufschlag = { tiefstpreis: 900, hoechstpreis: 1300, medianPrice: 1000, previousLow: 950, isNewAllTimeLow: false, dataPointCount: 10, time: Date.now() };
        localStorage.setItem('tp_hist_v1_797572', JSON.stringify(aufschlag));
        if (window.ToppreiseSuite?.memoryCache) window.ToppreiseSuite.memoryCache.set(window.ToppreiseSuite.statsKey('797572'), aufschlag);
        window.ToppreiseSuite.saveConfigKey('BESTPREISE_MODE_ACTIVE', true);
        window.ToppreiseSuite.processListings();
    }""")
    page.wait_for_selector('#card-cheapest.tp-heat-blend')
    subline = page.locator('#card-cheapest .tp-card-historical-price')
    assert subline.count() == 1
    # Heated card keeps site price color (mock green #10b981), same as unheated
    assert page.locator('#card-cheapest .priceContainer.productPrice .Plugin_Price').evaluate(
        "el => window.getComputedStyle(el).color") == 'rgb(16, 185, 129)'
    assert 'tp-heat-blend' not in (page.locator('#card-expensive').get_attribute('class') or '')
    assert page.locator('#card-expensive .priceContainer.productPrice .Plugin_Price').evaluate(
        "el => window.getComputedStyle(el).color") == 'rgb(16, 185, 129)'
    stroke = page.locator('#card-cheapest .tp-card-subline-row').evaluate("""row => {
        const pl = row.querySelector('.tp-sparkline polyline');
        return pl ? window.getComputedStyle(pl).stroke : 'no-spark';
    }""")
    assert stroke in ('rgb(59, 130, 246)', 'no-spark'), stroke

    clip = page.locator('#card-cheapest .tp-card-subline-row').evaluate("""row => {
        const svg = row.querySelector('.tp-sparkline');
        if (!svg) return 'no-spark';
        const r = row.getBoundingClientRect(), s = svg.getBoundingClientRect();
        return s.right <= r.right + 1 ? 'clipped' : `bleed:${s.right - r.right}`;
    }""")
    assert clip in ('clipped', 'no-spark'), clip


def test_calc_popover_open_close_and_reset(page: Page):
    page.evaluate("""() => {
        window.ToppreiseSuite.CONFIG.BESTPREISE_MODE_ACTIVE = true;
        window.ToppreiseSuite.processListings();
    }""")
    calc_btn = page.locator('#tp-bar-calc-btn')
    popover = page.locator('#tp-bar-calc-popover')
    assert calc_btn.is_visible()
    assert 'tp-show' not in (popover.get_attribute('class') or '')
    calc_btn.click()
    assert 'tp-show' in (popover.get_attribute('class') or '')
    assert calc_btn.get_attribute('aria-expanded') == 'true'
    page.evaluate("""() => {
        const r = document.querySelector('#tp-bar-weight-range');
        r.value = '100';
        r.dispatchEvent(new Event('input', {bubbles: true}));
        r.dispatchEvent(new Event('change', {bubbles: true}));
    }""")
    page.wait_for_function("() => document.getElementById('tp-bar-calc-summary')?.textContent?.includes('100% Rek')")
    page.keyboard.press('Escape')
    assert 'tp-show' not in (popover.get_attribute('class') or '')
    assert page.evaluate("() => document.activeElement?.id") == 'tp-bar-calc-btn'
    calc_btn.click()
    page.click('#tp-bar-calc-reset')
    page.wait_for_function("() => window.ToppreiseSuite.CONFIG.BESTPREISE_WEIGHT_RECORD === 0.75 && window.ToppreiseSuite.CONFIG.BESTPREISE_MEDIAN_HORIZON_DAYS === 365 && window.ToppreiseSuite.CONFIG.BESTPREISE_MIN_POINTS === 5")
    page.wait_for_function("() => document.getElementById('tp-bar-calc-summary')?.textContent?.includes('75% Rek')")
    assert 'tp-show' in (popover.get_attribute('class') or '')
    page.locator('.breadcrumb').click()
    assert 'tp-show' not in (popover.get_attribute('class') or '')


def test_calc_preview_live_in_calc_popover(page: Page):
    page.evaluate("""() => {
        window.ToppreiseSuite.CONFIG.BESTPREISE_MODE_ACTIVE = true;
        window.ToppreiseSuite.processListings();
    }""")
    page.locator('#tp-bar-calc-btn').click()
    assert 'tp-show' in (page.locator('#tp-bar-calc-popover').get_attribute('class') or '')
    assert page.locator('#tp-bar-outlier-toggle').count() == 0
    assert page.locator('#tp-bar-outlier-band-range').count() == 0
    assert page.locator('#tp-bar-outlier-hours-range').count() == 0
    details = page.locator('#tp-calc-quality-details')
    assert details.get_attribute('open') is None
    assert 'Min. 5 Pkt' in page.locator('#tp-calc-quality-summary').inner_text()
    page.locator('#tp-calc-quality-details > summary').click()
    preview = page.locator('#tp-calc-preview')
    assert preview.is_visible()
    page.wait_for_function("() => document.getElementById('tp-preview-blend')?.textContent?.includes('8%')")
    page.wait_for_function("() => document.getElementById('tp-preview-status')?.textContent?.includes('230 aktiv (min. 5 ✓)')")
    page.select_option('#tp-preview-preset-select', 'r5')
    page.wait_for_function("() => document.getElementById('tp-preview-blend')?.textContent?.includes('17%')")
    page.wait_for_function("() => document.getElementById('tp-preview-blend')?.textContent?.includes('2648')")
    page.select_option('#tp-preview-preset-select', 'ssd990')
    page.wait_for_function("() => document.getElementById('tp-preview-blend')?.textContent?.includes('23%')")
    page.locator('#tp-bar-horizon-wrapper .tp-calc-chip[data-chip-val="760"]').click()
    page.wait_for_function("() => document.getElementById('tp-preview-blend')?.textContent?.includes('155.63')")
    assert page.locator('#tp-bar-horizon-wrapper .tp-calc-chip[data-chip-val="760"]').get_attribute('aria-pressed') == 'true'
    assert page.locator('#tp-preview-legend').count() == 0
    assert 'Aktuell' in page.locator('#tp-preview-key').inner_text()
    page.click('#tp-bar-calc-reset')
    page.wait_for_function("() => document.getElementById('tp-preview-preset-select')?.value === 's26'")
    page.wait_for_function("() => document.getElementById('tp-preview-blend')?.textContent?.includes('8%')")
    opaque = page.evaluate("""() => {
        const cs = getComputedStyle(document.getElementById('tp-bar-calc-popover'));
        return { bg: cs.backgroundColor, borderTop: cs.borderTopWidth };
    }""")
    assert opaque['bg'].startswith('rgb(') and 'rgba' not in opaque['bg']
    assert 1 <= float(opaque['borderTop'].replace('px', '')) <= 2
    assert page.locator('#tp-bar-weight-wrapper .tp-stepper-label').inner_text() == 'Gewichtung'
    assert page.locator('#tp-bar-minpoints-wrapper .tp-stepper-label').inner_text() == 'Mindestpunkte'
    assert 'Verlauf' in page.locator('#tp-preview-key').inner_text()
    page.evaluate("""() => {
        const r = document.querySelector('#tp-bar-minpoints-range');
        r.value = '14';
        r.dispatchEvent(new Event('input', {bubbles: true}));
        r.dispatchEvent(new Event('change', {bubbles: true}));
    }""")
    page.wait_for_function("() => document.getElementById('tp-calc-quality-summary')?.textContent?.includes('Min. 100 Pkt')")
    page.select_option('#tp-preview-preset-select', 's26')
    page.evaluate("""() => {
        const r = document.querySelector('#tp-bar-horizon-range');
        r.value = '30';
        r.dispatchEvent(new Event('input', {bubbles: true}));
        r.dispatchEvent(new Event('change', {bubbles: true}));
    }""")
    page.wait_for_function("() => document.querySelectorAll('#tp-preview-svg polyline').length === 1")
    assert page.evaluate("() => document.querySelector('#tp-preview-svg .tp-pv-main').points.numberOfItems") == 230
    assert page.evaluate("() => document.querySelector('#tp-preview-svg .tp-pv-cut')") is not None
    page.evaluate("""() => {
        const r = document.querySelector('#tp-bar-weight-range');
        r.value = '100';
        r.dispatchEvent(new Event('input', {bubbles: true}));
        r.dispatchEvent(new Event('change', {bubbles: true}));
    }""")
    page.wait_for_function("() => document.querySelector('#tp-preview-svg .tp-pv-rec')?.getAttribute('opacity') === '1'")
    assert page.evaluate("() => document.querySelectorAll('#tp-preview-svg .tp-pv-band').length") == 0
    assert page.evaluate("() => document.querySelectorAll('#tp-preview-svg .tp-pv-x').length") == 0


def test_calc_popover_no_horizontal_clipping_and_chips(page: Page):
    page.evaluate("""() => {
        window.ToppreiseSuite.CONFIG.BESTPREISE_MODE_ACTIVE = true;
        window.ToppreiseSuite.processListings();
    }""")
    page.set_viewport_size({'width': 1280, 'height': 800})
    page.locator('#tp-bar-calc-btn').click()
    page.wait_for_selector('#tp-bar-calc-popover.tp-show')

    # Quick-pick weight chip updates range, active state, and formula card
    page.locator('#tp-bar-weight-wrapper .tp-calc-chip[data-chip-val="75"]').click()
    page.wait_for_function("() => document.getElementById('tp-bar-weight-range')?.value === '75'")
    assert '75%' in page.locator('#tp-preview-blend').inner_text()
    assert 'tp-active' in (page.locator('#tp-bar-weight-wrapper .tp-calc-chip[data-chip-val="75"]').get_attribute('class') or '')

    def assert_no_clip():
        info = page.evaluate("""() => {
            const pop = document.getElementById('tp-bar-calc-popover');
            const pr = pop.getBoundingClientRect();
            const cs = getComputedStyle(pop);
            const bl = parseFloat(cs.borderLeftWidth) || 0;
            const br = parseFloat(cs.borderRightWidth) || 0;
            const children = [...pop.querySelectorAll('.tp-threshold-wrapper, .tp-stepper-label, .tp-weight-label, input[type="range"], .tp-mini-switch, .tp-calc-chip, #tp-preview-key, .tp-pv-formula-card')]
                .filter(el => el.getBoundingClientRect().width > 0);
            const clipped = [];
            for (const el of children) {
                const r = el.getBoundingClientRect();
                if (r.left < pr.left + bl - 1 || r.right > pr.right - br + 1) {
                    clipped.push({ id: el.id || el.className, left: r.left, right: r.right, popLeft: pr.left, popRight: pr.right });
                }
            }
            return {
                scrollW: pop.scrollWidth, clientW: pop.clientWidth,
                popLeft: pr.left, popRight: pr.right, vw: window.innerWidth,
                clipped
            };
        }""")
        assert info['scrollW'] <= info['clientW'] + 1, f"Horizontal overflow: {info}"
        assert info['popLeft'] >= 0 and info['popRight'] <= info['vw'] + 1, f"Popover clipped by viewport: {info}"
        assert not info['clipped'], f"Clipped descendants: {info['clipped']}"

    # Desktop: collapsed & expanded
    assert_no_clip()
    page.locator('#tp-calc-quality-details > summary').click()
    assert_no_clip()

    # Narrow mobile viewport: popover must stay inside viewport & clip-free
    page.set_viewport_size({'width': 320, 'height': 640})
    page.locator('#tp-bar-calc-btn').click()
    page.locator('#tp-bar-calc-btn').click()
    page.wait_for_selector('#tp-bar-calc-popover.tp-show')
    assert_no_clip()

    # Dragging slider (pointerdown + rapid input) paints label immediately without mutating CONFIG until change
    page.evaluate("""() => {
        const r = document.getElementById('tp-bar-weight-range');
        r.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
        for (const v of ['20', '35', '60', '85']) {
            r.value = v;
            r.dispatchEvent(new Event('input', { bubbles: true }));
        }
    }""")
    assert '85% Rek' in page.locator('#tp-bar-weight-label').inner_text()
    page.wait_for_timeout(200)
    assert page.evaluate("() => window.ToppreiseSuite.CONFIG.BESTPREISE_WEIGHT_RECORD") == 0.75
    page.evaluate("""() => {
        const r = document.getElementById('tp-bar-weight-range');
        r.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
        r.dispatchEvent(new Event('change', { bubbles: true }));
    }""")
    page.wait_for_function("() => window.ToppreiseSuite.CONFIG.BESTPREISE_WEIGHT_RECORD === 0.85")


def test_toolbar_single_row_sticky(page: Page):
    page.set_viewport_size({'width': 1280, 'height': 800})
    assert page.evaluate("() => getComputedStyle(document.getElementById('tp-suite-filter-bar')).position") == 'sticky'
    tops = page.evaluate("() => [...document.querySelectorAll('#tp-suite-filter-bar .tp-group')].map(g => g.getBoundingClientRect().top)")
    assert max(tops) - min(tops) < 2
    page.evaluate("() => { document.getElementById('product-list').style.minHeight = '2000px'; }")
    scrolled = page.evaluate("""() => {
        window.scrollTo(0, document.body.scrollHeight);
        return window.scrollY;
    }""")
    page.wait_for_function("() => window.scrollY > 0")
    assert scrolled > 0
    assert page.locator('#tp-suite-filter-bar').bounding_box()['y'] <= 10


def test_filter_popover_rows_do_not_wrap(page: Page):
    _open_filter_popover(page)
    heights = page.evaluate("""() => [...document.querySelectorAll('#tp-bar-filter-popover .tp-filter-row')]
        .filter(el => getComputedStyle(el).display !== 'none')
        .map(el => ({ scroll: el.scrollHeight, client: el.clientHeight }))""")
    assert heights, 'expected at least one visible filter row'
    for h in heights:
        assert h['scroll'] == h['client']


def test_filter_popover_is_opaque_with_visible_border(page: Page):
    _open_filter_popover(page)
    style = page.evaluate("""() => {
        const cs = getComputedStyle(document.getElementById('tp-bar-filter-popover'));
        return { bg: cs.backgroundColor, border: cs.borderColor };
    }""")
    assert style['bg'] == 'rgb(255, 255, 255)'
    alpha = page.evaluate("(c) => parseFloat(c.split(',').pop().replace(')', '').trim())", style['border'])
    assert alpha >= 0.2


def test_dealer_row_inactive_without_store_filter(page: Page):
    _open_filter_popover(page)
    row = page.locator('[data-filter-row="dealer"]')
    assert 'greift bei gewähltem Händler' in (row.text_content() or '')
    drop_store_filter(page)
    _open_filter_popover(page)
    assert 'inaktiv' in (row.text_content() or '')
    assert 'tp-row-inactive' in (row.get_attribute('class') or '')
    assert page.locator('select[data-mode-key="DEALER_MODE"]').is_disabled()
    assert page.locator('select[data-mode-key="DEALER_MODE"]').input_value() == 'off'


def test_toolbar_stacks_below_site_dropdown(page: Page):
    hit = page.evaluate("""() => {
        const bar = document.getElementById('tp-suite-filter-bar');
        bar?.scrollIntoView();
        const r = bar.getBoundingClientRect();
        const dd = document.getElementById('mock-site-dropdown');
        dd.style.display = 'block';
        dd.style.left = (r.left + window.scrollX + 10) + 'px';
        dd.style.top = (r.top + window.scrollY + 4) + 'px';
        const x = r.left + 20, y = r.top + 10;
        const el = document.elementFromPoint(x, y);
        dd.style.display = 'none';
        if (!el) return 'none';
        if (el.closest('#mock-site-dropdown')) return 'dropdown';
        if (el.closest('#tp-suite-filter-bar')) return 'bar';
        return el.id || el.className || el.tagName;
    }""")
    assert hit == 'dropdown'


def test_filter_modes_default_to_dim_on_fresh_install(page: Page):
    # Fresh-install state comes from the page fixture (cleared storage + bundle).
    modes = page.evaluate("() => ['FILTER_NEG_MODE', 'FILTER_MIN_MODE', 'FILTER_DEAL_DISCOUNT_MODE', 'HIDE_UNCHECKED_MODE', 'VORTIEF_MODE', 'FILTER_PRICE_MODE', 'FILTER_SAVINGS_MODE', 'DEALER_MODE'].map(k => window.ToppreiseSuite.CONFIG[k])")
    assert modes == ['dim'] * 8
    _open_filter_popover(page)
    assert [b.input_value() for b in page.locator('select.tp-filter-mode-btn').all()] == ['off'] * 7 + ['dim']


def test_stored_hide_modes_migrate_to_dim_once(page: Page, userscript_content):
    from conftest import MOCK_HTML
    page.evaluate("""() => {
        localStorage.clear();
        // Full-harness markers (mirroring conftest.py): the manually
        // evaluated bundle below only exposes CONFIG with DEBUG set.
        localStorage.setItem('tp_suite_v2_DEBUG', 'true');
        localStorage.setItem('tp_suite_v2_MIGRATED_DEBUG_OFF', 'true');
        localStorage.setItem('tp_suite_v2_FILTER_REMEMBER_PER_PAGE_TYPE', 'false');
        for (const k of ['FILTER_NEG_MODE', 'FILTER_MIN_MODE', 'HIDE_UNCHECKED_MODE', 'VORTIEF_MODE', 'DEALER_MODE'])
            localStorage.setItem('tp_suite_v2_' + k, JSON.stringify('hide'));
    }""")
    page.goto(MOCK_HTML)
    page.evaluate(userscript_content)
    page.wait_for_selector('#tp-root >> #tp-settings-fab')
    assert page.evaluate("() => window.ToppreiseSuite.CONFIG.FILTER_NEG_MODE") == 'dim'
    assert page.evaluate("() => JSON.parse(localStorage.getItem('tp_suite_v2_MIGRATED_DIM_DEFAULT'))") is True
    # Second load is a no-op: an explicit hide choice survives once the flag is set
    page.evaluate("() => localStorage.setItem('tp_suite_v2_FILTER_NEG_MODE', JSON.stringify('hide'))")
    page.goto(MOCK_HTML)
    page.evaluate(userscript_content)
    page.wait_for_selector('#tp-root >> #tp-settings-fab')
    assert page.evaluate("() => window.ToppreiseSuite.CONFIG.FILTER_NEG_MODE") == 'hide'


def test_catalog_cards_precede_unsorted_offer_separator(page: Page):
    page.evaluate("""() => {
        const row = document.querySelector('#product-grid-row-1');
        const sep = document.createElement('div');
        sep.className = 'Plugin_ProductOfferSeparator col-12';
        sep.id = 'test-offer-separator';
        sep.textContent = 'Treffer in unsortierten Angeboten';
        const off = document.createElement('div');
        off.className = 'Plugin_Offer col-12';
        off.id = 'test-offer-item';
        off.textContent = 'Unsorted Offer';
        row.appendChild(sep);
        row.appendChild(off);
    }""")
    page.evaluate("() => window.ToppreiseSuite.updateConfig('BESTPREISE_MODE_ACTIVE', true)")

    card_orders = page.evaluate("() => Array.from(document.querySelectorAll('#product-grid-row-1 .Plugin_Product')).map(el => parseInt(el.style.order || '0', 10))")
    sep_order = page.evaluate("() => parseInt(document.getElementById('test-offer-separator').style.order || '0', 10)")
    off_order = page.evaluate("() => parseInt(document.getElementById('test-offer-item').style.order || '0', 10)")

    assert len(card_orders) > 0
    for order in card_orders:
        assert order < sep_order
        assert order < off_order


def test_universal_filter_rows_and_min_discount_filter(page: Page):
    _open_filter_popover(page)

    # 1. All filter rows are rendered universally
    for row_name in ['neg', 'min', 'unchecked', 'vortief', 'deal-disc', 'dealer']:
        row = page.locator(f'[data-filter-row="{row_name}"]')
        assert row.is_visible(), f'row {row_name} must be visible'

    # 2. Min-Rabatt stepper increments and syncs config
    disc_val = page.locator('#tp-bar-deal-disc-val')
    assert disc_val.inner_text() == '0%'

    page.click('#tp-bar-deal-disc-plus')
    assert disc_val.inner_text() == '5%'
    assert page.evaluate("() => window.ToppreiseSuite.CONFIG.MIN_DEAL_DISCOUNT") == 5
    assert page.evaluate("() => window.ToppreiseSuite.CONFIG.FILTER_DEAL_DISCOUNT_ENABLED") is True

    page.click('#tp-bar-deal-disc-plus')
    assert disc_val.inner_text() == '10%'
    page.click('#tp-bar-deal-disc-minus')
    assert disc_val.inner_text() == '5%'

    # 3. Mode select switches modes directly
    mode_btn = page.locator('[data-mode-key="FILTER_DEAL_DISCOUNT_MODE"]')
    assert mode_btn.input_value() == 'dim'
    mode_btn.select_option('hide')
    assert mode_btn.input_value() == 'hide'
    assert page.evaluate("() => window.ToppreiseSuite.CONFIG.FILTER_DEAL_DISCOUNT_MODE") == 'hide'

    # 4. Reset button restores defaults
    page.click('#tp-filter-reset')
    assert disc_val.inner_text() == '0%'
    assert page.evaluate("() => window.ToppreiseSuite.CONFIG.MIN_DEAL_DISCOUNT") == 0
    assert page.evaluate("() => window.ToppreiseSuite.CONFIG.FILTER_DEAL_DISCOUNT_ENABLED") is False
    assert page.evaluate("() => window.ToppreiseSuite.CONFIG.FILTER_DEAL_DISCOUNT_MODE") == 'dim'
    assert mode_btn.input_value() == 'off'


def test_global_filter_toggle_temporarily_disables_all_filters(page: Page):
    # Global toggle starts ON
    toggle = page.locator('#tp-bar-filters-toggle')
    assert toggle.is_checked()
    assert page.evaluate("() => window.ToppreiseSuite.CONFIG.FILTERS_ENABLED") is True

    # 1. Apply a negative filter in hide mode
    _open_filter_popover(page)
    neg_input = page.locator('#tp-inline-negative-input')
    neg_input.fill('schwarz')
    neg_mode_btn = page.locator('[data-mode-key="FILTER_NEG_MODE"]')
    neg_mode_btn.select_option('hide')
    assert neg_mode_btn.input_value() == 'hide'
    page.wait_for_selector('#card-negative.tp-filtered', state='attached')
    assert page.evaluate("() => window.getComputedStyle(document.querySelector('#card-negative')).display") == 'none'

    # Filter count pill is visible on the filter button
    filter_count = page.locator('#tp-filter-count')
    assert filter_count.is_visible()
    assert filter_count.inner_text() == '1'
    filter_btn = page.locator('#tp-bar-filter-btn')
    assert 'tp-filters-paused' not in (filter_btn.get_attribute('class') or '')

    # 2. Toggle global filter switch OFF
    page.click('#tp-bar-filters-toggle-label')
    page.wait_for_function("() => !window.ToppreiseSuite.CONFIG.FILTERS_ENABLED")
    assert not toggle.is_checked()

    # Card becomes visible and tp-filtered class is removed
    page.wait_for_function("() => window.getComputedStyle(document.querySelector('#card-negative')).display !== 'none'")
    assert 'tp-filtered' not in (page.locator('#card-negative').get_attribute('class') or '')

    # Filter button is marked paused, but count pill stays visible showing what would be filtered
    assert 'tp-filters-paused' in (filter_btn.get_attribute('class') or '')
    assert filter_count.is_visible()
    assert filter_count.inner_text() == '1'

    # 3. Toggle global filter switch back ON
    page.click('#tp-bar-filters-toggle-label')
    page.wait_for_function("() => window.ToppreiseSuite.CONFIG.FILTERS_ENABLED")
    assert toggle.is_checked()
    page.wait_for_selector('#card-negative.tp-filtered', state='attached')
    assert page.evaluate("() => window.getComputedStyle(document.querySelector('#card-negative')).display") == 'none'
    assert 'tp-filters-paused' not in (filter_btn.get_attribute('class') or '')

    # 4. Turn OFF again, then click Reset in popover -> resets FILTERS_ENABLED to True
    page.click('#tp-bar-filters-toggle-label')
    page.wait_for_function("() => !window.ToppreiseSuite.CONFIG.FILTERS_ENABLED")
    _open_filter_popover(page)
    page.click('#tp-filter-reset')
    page.wait_for_function("() => window.ToppreiseSuite.CONFIG.FILTERS_ENABLED === true")
    assert toggle.is_checked()
    assert 'tp-filters-paused' not in (filter_btn.get_attribute('class') or '')


def test_card_alarm_bell_visible_in_listenansicht_and_positioned_right_of_price(page: Page):
    """In Listenansicht or feed cards, .tp-card-alarm-btn must be positioned to the right
    of the price digits so it doesn't overlap title text / websearch icon (🌐),
    and reveal on hovering .Plugin_Product / .mixedBrowsingList."""
    page.evaluate("""() => {
        const card = document.querySelector('#card-cheapest');
        card.className = 'Plugin_Product mixedBrowsingList container mixedList';
        window.ToppreiseSuite.clearCardCache(card);
    }""")
    card = page.locator('#card-cheapest')
    bell = page.locator('#card-cheapest .tp-card-alarm-btn')
    assert bell.count() == 1

    # Hover over card reveals bell
    card.hover()
    assert bell.is_visible()

    # Bounding box check: bell is placed to the right of the price
    boxes = page.evaluate("""() => {
        const bellEl = document.querySelector('#card-cheapest .tp-card-alarm-btn');
        const priceVal = document.querySelector('#card-cheapest .Plugin_Price');
        const b = bellEl.getBoundingClientRect();
        const p = priceVal.getBoundingClientRect();
        return { bellLeft: b.left, priceRight: p.right };
    }""")
    assert boxes['bellLeft'] >= boxes['priceRight'] - 4


def test_galerieansicht_review_button_on_product_title_not_alarm_bell(page: Page):
    """In Galerieansicht (box view), action buttons (native bell, compare) precede
    .product-name in DOM tree order. Review button (🌐) must dock to the product title,
    never hijack the native bell, and no duplicate alarm decor (🌐⚡) should appear."""
    page.evaluate("""() => {
        const card = document.querySelector('#card-cheapest');
        card.className = 'Plugin_Product mixedBrowsingBox container';
        card.innerHTML = `
            <div class="boxContainer">
                <div class="actionOverlay">
                    <div class="Plugin_NewInfoMailButton hoverBox">
                        <a href="/neue-infomail?im_nimf_pid=797571" class="f_showNewInfoMailFormDialog" title="Preisalarm">
                            <i class="TPIcons-alarm"></i>
                        </a>
                    </div>
                    <div class="Plugin_AddToProductComparisonButton">
                        <a title="Produktvergleich"><i class="TPIcons-diff"></i></a>
                    </div>
                </div>
                <div class="product-name">
                    <a href="/preisvergleich/Batterien/PANASONIC-eneloop-p797571" class="bold">PANASONIC eneloop BK-4MCDE/8BE</a>
                </div>
                <div class="Plugin_PriceInformation price_information_product">
                    <div class="priceContainer productPrice"><div class="Plugin_Price">CHF 15.46</div></div>
                </div>
            </div>
        `;
        window.ToppreiseSuite.clearCardCache(card);
        window.ToppreiseSuite.processListings();
    }""")
    card = page.locator('#card-cheapest')

    # Review button must be inside .product-name, not in .Plugin_NewInfoMailButton
    review_btn = card.locator('.product-name .tp-review-search-btn')
    assert review_btn.count() == 1
    assert review_btn.text_content() == '🌐'

    # Review button is adjacent to product name link, not inside the bell container
    bell_container = card.locator('.Plugin_NewInfoMailButton')
    assert bell_container.locator('.tp-review-search-btn').count() == 0

    # Native bell receives single cog, no duplicate cog or duplicate injected card-alarm-btn
    assert card.locator('.tp-card-alarm-btn').count() == 0
    assert bell_container.locator('.tp-alarm-cog').count() == 1
    assert 'tp-alarm-' in (bell_container.locator('a.f_showNewInfoMailFormDialog').get_attribute('class') or '')


def test_expertenansicht_alarm_bell_within_card_bounds(page: Page):
    """In Expertenansicht (dense list view), injected alarm bell is aligned inline
    within the card vertical bounds without forcing overflow: visible."""
    page.evaluate("""() => {
        const card = document.querySelector('#card-cheapest');
        card.className = 'Plugin_Product mixedBrowsingExpert container';
        card.innerHTML = `
            <div class="product-name">
                <a href="/preisvergleich/Batterien/PANASONIC-eneloop-p797571" class="bold">PANASONIC eneloop BK-4MCDE/8BE</a>
            </div>
            <div class="Plugin_PriceInformation price_information_product">
                <div class="badge badge-dif tp-deal-pill"><p>+0%</p></div>
                <div class="priceContainer productPrice"><div class="Plugin_Price">CHF 11.35</div></div>
            </div>
        `;
        window.ToppreiseSuite.clearCardCache(card);
        window.ToppreiseSuite.processListings();
    }""")
    card = page.locator('#card-cheapest')
    bell = card.locator('.tp-card-alarm-btn')
    assert bell.count() == 1

    # Check that the alarm bell is inside the card vertical bounds (not floating above card)
    bounds = page.evaluate("""() => {
        const cardRect = document.querySelector('#card-cheapest').getBoundingClientRect();
        const bellRect = document.querySelector('#card-cheapest .tp-card-alarm-btn').getBoundingClientRect();
        return {
            cardTop: cardRect.top,
            cardBottom: cardRect.bottom,
            bellTop: bellRect.top,
            bellBottom: bellRect.bottom
        };
    }""")
    assert bounds['bellTop'] >= bounds['cardTop'] - 1, f"Bell top {bounds['bellTop']} is above card top {bounds['cardTop']}"
    assert bounds['bellBottom'] <= bounds['cardBottom'] + 1, f"Bell bottom {bounds['bellBottom']} is below card bottom {bounds['cardBottom']}"


def test_card_with_badge_dif_does_not_force_overflow_visible(page: Page):
    """Cards with corner ribbons (.badge-dif) must not have overflow: visible
    forced on them, otherwise the rotated ribbon overflows and overlaps other cards."""
    page.evaluate("""() => {
        const card = document.querySelector('#card-cheapest');
        card.className = 'Plugin_Product medium-box mixedBrowsingBox';
        card.innerHTML = `
            <div class="product-name">Product With Ribbon</div>
            <div class="badge badge-dif m_51_100"><div class="text">Differenz</div><p>-60%</p></div>
        `;
        window.ToppreiseSuite.clearCardCache(card);
        window.ToppreiseSuite.processListings();
    }""")
    overflow = page.evaluate("() => window.getComputedStyle(document.querySelector('#card-cheapest')).overflow")
    assert overflow != 'visible', f"Card overflow is '{overflow}', expected native/hidden to clip corner ribbons"


def test_listenansicht_shipping_text_within_card_bounds(page: Page):
    """In Listenansicht (mixedBrowsingList), shipping text must wrap under price
    and remain strictly within the card horizontal bounds."""
    page.evaluate("""() => {
        const card = document.querySelector('#card-cheapest');
        card.className = 'Plugin_Product mixedBrowsingList container mixedList';
        card.setAttribute('data-entity-id', '797571');
        const priceInfo = card.querySelector('.Plugin_PriceInformation, .price_information_product') || card;
        priceInfo.innerHTML = `
          <div class="offersContainer"><div class="offers row"><div class="col-12 text-right">2 Angebote ab</div></div></div>
          <div class="priceContainer productPrice">
            <span class="currency">CHF</span>
            <div class="Plugin_Price">879.00</div>
            <div class="shippingText">zzgl. Versandkosten</div>
          </div>
        `;
        const stats = { tiefstpreis: 879, medianPrice: 1100, isShippingPrice: false, time: Date.now() };
        localStorage.setItem('tp_hist_v1_797571_p', JSON.stringify(stats));
        if (window.ToppreiseSuite?.memoryCache) {
            window.ToppreiseSuite.memoryCache.set('tp_hist_v1_797571_p', stats);
        }
        window.ToppreiseSuite.processListings();
    }""")
    bounds = page.evaluate("""() => {
        const cardRect = document.querySelector('#card-cheapest').getBoundingClientRect();
        const st = document.querySelector('#card-cheapest .shippingText');
        const stRect = st ? st.getBoundingClientRect() : null;
        return {
            cardRight: cardRect.right,
            stRight: stRect ? stRect.right : null
        };
    }""")
    assert bounds['stRight'] is not None
    assert bounds['stRight'] <= bounds['cardRight'] + 1, f"Shipping text right {bounds['stRight']} extends past card right {bounds['cardRight']}"


def test_listenansicht_dealer_check_in_action_row(page: Page):
    """In Listenansicht cards, a single dealer check button (🏬) is rendered
    in .tp-card-dealer-row above the price with zero .tp-action-dealer."""
    page.evaluate("""() => {
        document.body.className = 'color_bg Page_Browsing';
        document.body.setAttribute('data-current_url', 'https://www.toppreise.ch/produktsuche/HiFi-Audio/Kopfhoerer/Kopfhoerer-c3308');
        const feed = document.getElementById('product-list');
        if (feed) feed.style.display = 'none';
        if (!document.getElementById('Page_Browsing')) {
            const tmpl = document.getElementById('mock-category-browsing-template');
            if (tmpl) document.body.appendChild(tmpl.content.cloneNode(true));
        }

        const card = document.querySelector('#Plugin_Product_492326');
        card.querySelectorAll('a').forEach(a => {
            const h = a.getAttribute('href');
            if (h && h.startsWith('/')) a.setAttribute('href', 'https://www.toppreise.ch' + h);
        });
    }""")
    seed_verified_deal(page, '818734', {
        'tiefstpreis': 170.19,
        'medianPrice': 250,
        'isShippingPrice': True,
        'timeSeries': [[1700000000000, 250], [1700086400000, 170.19]]
    }, clear=False)
    assert page.locator('#Plugin_Product_492326 .tp-action-dealer').count() == 0
    dealer_row = page.locator('#Plugin_Product_492326 .tp-card-dealer-row')
    assert dealer_row.count() == 1
    assert dealer_row.locator('.tp-dealer-btn').count() == 1
    assert dealer_row.locator('.tp-dealer-btn').text_content() == '🏬'
    assert page.locator('#Plugin_Product_492326 .tp-dealer-name').count() == 1
    # Verify .tp-card-dealer-row is positioned directly above the price container
    is_above_price = page.evaluate("""() => {
        const row = document.querySelector('#Plugin_Product_492326 .tp-card-dealer-row');
        const next = row?.nextElementSibling;
        return !!next && (next.classList.contains('priceContainer') || next.classList.contains('Plugin_PriceInformation') || next.classList.contains('price_information_product'));
    }""")
    assert is_above_price is True


def test_card_subline_sparkline_hidden_on_narrow_viewport(page: Page):
    seed_verified_deal(page, '797571', {
        'tiefstpreis': 100,
        'medianPrice': 200,
        'timeSeries': [[1700000000000, 200], [1700086400000, 100]]
    })
    spark = page.locator('#card-cheapest .tp-sparkline-container')
    assert spark.count() == 1
    assert spark.is_visible()

    page.set_viewport_size({'width': 320, 'height': 640})
    assert not spark.is_visible()


def _rects_overlap(a, b, pad=0):
    return not (
        a['right'] <= b['left'] + pad
        or b['right'] <= a['left'] + pad
        or a['bottom'] <= b['top'] + pad
        or b['bottom'] <= a['top'] + pad
    )


def _deal_series():
    import time as _time
    now = int(_time.time() * 1000)
    day = 86400 * 1000
    return [[now - 2 * day, 2400], [now - day, 2000], [now, 1800]]


def test_click_targets_desktop_minimum_and_no_overlap(page: Page):
    """Desktop interactive controls meet >=24x24px minimum without colliding."""
    seed_verified_deal(page, '797571', {
        'tiefstpreis': 1800,
        'hoechstpreis': 2600,
        'medianPrice': 3600,
        'timeSeries': _deal_series()
    })
    page.wait_for_selector('#card-cheapest > .tp-share-btn')

    rects = page.evaluate("""() => {
        const r = (el) => {
            if (!el) return null;
            const b = el.getBoundingClientRect();
            return { left: b.left, top: b.top, right: b.right, bottom: b.bottom, width: b.width, height: b.height };
        };
        const shadow = document.getElementById('tp-root')?.shadowRoot;
        return {
            share: r(document.querySelector('#card-cheapest .tp-share-btn')),
            spark: r(document.querySelector('#card-cheapest .tp-sparkline-container')),
            subline: r(document.querySelector('#card-cheapest .tp-card-subline-row')),
            review: r(document.querySelector('#card-cheapest .tp-review-search-btn')),
            alarmBell: r(document.querySelector('#card-cheapest .tp-card-alarm-btn')),
            alarmCog: r(document.querySelector('#card-cheapest .tp-card-alarm-group .tp-alarm-cog')),
            ctaScan: r(document.querySelector('#tp-floating-check-btn')),
            ctaCollapse: r(document.querySelector('#tp-floating-cta-collapse')),
            fab: r(shadow?.getElementById('tp-settings-fab')),
        };
    }""")

    for key in ('share', 'spark', 'review', 'alarmBell', 'alarmCog', 'ctaScan', 'ctaCollapse', 'fab'):
        box = rects[key]
        assert box is not None, f"Missing target '{key}'"
        assert box['width'] >= 24, f"{key} width {box['width']} < 24px"
        assert box['height'] >= 24, f"{key} height {box['height']} < 24px"

    assert not _rects_overlap(rects['share'], rects['subline']), f"Share {rects['share']} overlaps subline {rects['subline']}"
    assert not _rects_overlap(rects['alarmBell'], rects['alarmCog']), f"Alarm bell {rects['alarmBell']} overlaps cog {rects['alarmCog']}"

    page.set_viewport_size({'width': 390, 'height': 844})
    mobile_rects = page.evaluate("""() => {
        const r = (el) => {
            const b = el.getBoundingClientRect();
            return { left: b.left, top: b.top, right: b.right, bottom: b.bottom, width: b.width, height: b.height };
        };
        const shadow = document.getElementById('tp-root')?.shadowRoot;
        return {
            cta: r(document.getElementById('tp-floating-check-cta')),
            fab: r(shadow.getElementById('tp-settings-fab')),
        };
    }""")
    assert not _rects_overlap(mobile_rects['cta'], mobile_rects['fab']), f"Mobile CTA {mobile_rects['cta']} overlaps FAB {mobile_rects['fab']}"


def test_sparkline_near_miss_click_does_not_navigate_card_anchor(page: Page):
    """Clicking inside or on the external ::after buffer of card actions stops wrapping <a class="Plugin_Product"> navigation."""
    seed_verified_deal(page, '797571', {
        'tiefstpreis': 1800,
        'hoechstpreis': 2600,
        'medianPrice': 3600,
        'timeSeries': _deal_series()
    })
    page.evaluate("""() => {
        const card = document.querySelector('#card-cheapest');
        card.setAttribute('href', '#tp-card-nav');
        window._tpCaptureAnchorLeak = 0;
        card.addEventListener('click', (e) => {
            if (!e.defaultPrevented) window._tpCaptureAnchorLeak += 1;
        });
        document.addEventListener('click', (e) => {
            if (!e.defaultPrevented && e.target.closest('#card-cheapest')) {
                window._tpCaptureAnchorLeak += 1;
            }
        });
    }""")
    spark = page.locator('#card-cheapest .tp-sparkline-container')
    spark.scroll_into_view_if_needed()
    box = spark.bounding_box()
    assert box is not None and box['width'] >= 56 and box['height'] >= 24

    # 1. Click inside sparkline pill
    page.mouse.click(box['x'] + 2, box['y'] + 2)
    page.wait_for_selector('#tp-sparkline-popout')
    assert page.evaluate("() => ({ h: window.location.hash, leak: window._tpCaptureAnchorLeak })") == {'h': '', 'leak': 0}
    page.keyboard.press('Escape')
    page.wait_for_selector('#tp-sparkline-popout', state='detached')

    # 2. Click outside sparkline border inside the external ::after near-miss buffer (-2px left, -3px top)
    for click_x, click_y in ((box['x'] - 2, box['y'] + box['height'] / 2), (box['x'] + box['width'] / 2, box['y'] - 3)):
        page.mouse.click(click_x, click_y)
        page.wait_for_selector('#tp-sparkline-popout')
        assert page.evaluate("() => ({ h: window.location.hash, leak: window._tpCaptureAnchorLeak })") == {'h': '', 'leak': 0}
        page.keyboard.press('Escape')
        page.wait_for_selector('#tp-sparkline-popout', state='detached')

    # 3. Alarm bell, Share button, and Review AI trigger inside wrapping <a> never navigate card
    page.locator('#card-cheapest').hover()
    page.locator('#card-cheapest .tp-card-alarm-btn').click()
    assert page.evaluate("() => ({ h: window.location.hash, leak: window._tpCaptureAnchorLeak })") == {'h': '', 'leak': 0}
    if page.locator('.AbstractDialog_CloseButton:visible').count() > 0:
        page.locator('.AbstractDialog_CloseButton:visible').first.click()

    page.locator('#card-cheapest').hover()
    page.locator('#card-cheapest .tp-share-btn').click()
    assert page.evaluate("() => ({ h: window.location.hash, leak: window._tpCaptureAnchorLeak })") == {'h': '', 'leak': 0}

    page.evaluate("""() => {
        const pn = document.querySelector('#card-cheapest .product-name');
        if (pn) pn.style.paddingRight = '58px';
        window.ToppreiseSuite.updateConfig('TAVILY_ENABLED', true);
        window.ToppreiseSuite.updateConfig('TAVILY_API_KEY', 'tvly-mock-key');
    }""")
    page.locator('#card-cheapest').hover()
    page.locator('#card-cheapest a.tp-review-search-btn').click()
    page.wait_for_selector('#tp-ai-launcher-popover')
    assert page.evaluate("() => ({ h: window.location.hash, leak: window._tpCaptureAnchorLeak })") == {'h': '', 'leak': 0}
    page.keyboard.press('Escape')
    page.wait_for_selector('#tp-ai-launcher-popover', state='detached')


def test_coarse_pointer_touch_targets_enlarged(browser, userscript_content):
    """Coarse-pointer (touch/mobile) view enlarges FAB and shows hover-gated card actions."""
    from conftest import MOCK_HTML
    context = browser.new_context(is_mobile=True, has_touch=True, viewport={'width': 390, 'height': 844})
    touch_page = context.new_page()
    try:
        touch_page.set_default_timeout(2500)
        touch_page.goto(MOCK_HTML)
        touch_page.evaluate("() => { localStorage.clear(); localStorage.setItem('tp_suite_v2_DEBUG', 'true'); localStorage.setItem('tp_suite_v2_MIGRATED_DEBUG_OFF', 'true'); }")
        touch_page.evaluate(userscript_content)
        touch_page.wait_for_selector('#tp-root >> #tp-settings-fab')
        seed_verified_deal(touch_page, '797571', {
            'tiefstpreis': 1800,
            'hoechstpreis': 2600,
            'medianPrice': 3600,
            'timeSeries': _deal_series()
        })
        touch_page.wait_for_selector('#card-cheapest > .tp-share-btn')

        coarse = touch_page.evaluate("() => window.matchMedia('(hover: none), (pointer: coarse)').matches")
        assert coarse is True

        metrics = touch_page.evaluate("""() => {
            const shadow = document.getElementById('tp-root').shadowRoot;
            const fab = shadow.getElementById('tp-settings-fab').getBoundingClientRect();
            const share = document.querySelector('#card-cheapest .tp-share-btn');
            const shareAfter = window.getComputedStyle(share, '::after');
            const cta = document.getElementById('tp-floating-check-cta').getBoundingClientRect();
            return {
                fabW: fab.width,
                fabH: fab.height,
                ctaRight: cta.right,
                fabLeft: fab.left,
                shareOpacity: parseFloat(window.getComputedStyle(share).opacity),
                shareAfterTop: shareAfter.top,
            };
        }""")
        assert metrics['fabW'] >= 40 and metrics['fabH'] >= 40
        assert metrics['shareOpacity'] > 0
        assert metrics['ctaRight'] <= metrics['fabLeft'] + 1
    finally:
        touch_page.close()
        context.close()


def test_popout_dialogs_accessibility_and_touch_geometry(page: Page, browser, userscript_content):
    """Sparkline (+Keepa) and AI popouts enforce aria-modal, focus management, target minimums, and 360px fit."""
    from conftest import MOCK_HTML

    page.route("**/graph.keepa.com/**", lambda route: route.fulfill(
        status=200,
        content_type="image/png",
        body=b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00\x1f\x15c4\x00\x00\x00\rIDATx\x9cc`\x00\x00\x00\x02\x00\x01H\xaf\xa4q\x00\x00\x00\x00IEND\xaeB`\x82"
    ))
    page.route("https://api.tavily.com/**", lambda route: route.fulfill(
        status=200,
        content_type="application/json",
        body='{"answer":"Solider Preis."}'
    ))

    # Desktop popout verification (including Amazon Keepa section)
    page.evaluate("""() => {
        const dealerEl = document.querySelector('#card-cheapest .Plugin_DealerRelProdPriceInfo .title');
        if (dealerEl) dealerEl.textContent = 'Amazon.de';
        const now = Date.now();
        const slot = { dealer: 'Amazon.de', url: 'https://www.amazon.de/dp/B0FHWR36F6', time: now };
        localStorage.setItem('tp_dealer_v1_797571', JSON.stringify({ time: now, p: slot, s: slot }));
        localStorage.setItem('tp_asin_v1_797571', JSON.stringify({ asin: 'B0FHWR36F6', time: now }));
    }""")
    seed_verified_deal(page, '797571', {
        'tiefstpreis': 1800,
        'hoechstpreis': 2600,
        'medianPrice': 3600,
        'timeSeries': _deal_series()
    }, clear=False)

    spark = page.locator('#card-cheapest .tp-sparkline-container')
    spark.focus()
    spark.press('Enter')
    page.wait_for_selector('#tp-sparkline-popout .tp-keepa-links a')

    spark_diag = page.evaluate("""() => {
        const pop = document.getElementById('tp-sparkline-popout');
        const closeBtn = pop.querySelector('.tp-popout-close');
        const controls = Array.from(pop.querySelectorAll('button, a')).filter(el => !el.hidden);
        const mins = controls.map(el => {
            const b = el.getBoundingClientRect();
            return { cls: el.className, w: b.width, h: b.height };
        });
        return {
            role: pop.getAttribute('role'),
            modal: pop.getAttribute('aria-modal'),
            focusedClose: document.activeElement === closeBtn,
            count: mins.length,
            allOk: mins.every(m => m.w >= 24 && m.h >= 24),
            mins
        };
    }""")
    assert spark_diag['role'] == 'dialog' and spark_diag['modal'] == 'true'
    assert spark_diag['focusedClose'] is True
    assert spark_diag['count'] >= 7 and spark_diag['allOk'] is True, spark_diag['mins']

    # Tab stays trapped inside popout panel; Escape restores focus to sparkline container
    page.keyboard.press('Tab')
    assert page.evaluate("() => !!document.activeElement?.closest('#tp-sparkline-popout .tp-popout-panel')") is True
    page.keyboard.press('Escape')
    page.wait_for_selector('#tp-sparkline-popout', state='detached')
    assert page.evaluate("() => document.activeElement === document.querySelector('#card-cheapest .tp-sparkline-container')") is True

    # Desktop AI popover
    page.evaluate("""() => {
        const pn = document.querySelector('#card-cheapest .product-name');
        if (pn) pn.style.paddingRight = '58px';
        window.ToppreiseSuite.updateConfig('TAVILY_ENABLED', true);
        window.ToppreiseSuite.updateConfig('TAVILY_API_KEY', 'tvly-mock-key');
    }""")
    page.locator('#card-cheapest').hover()
    page.locator('#card-cheapest a.tp-review-search-btn').click()
    page.wait_for_selector('#tp-ai-launcher-popover')
    page.click('#tp-launcher-tavily-btn')
    page.wait_for_selector('#tp-ai-popout .tp-popout-footer')
    ai_diag = page.evaluate("""() => {
        const pop = document.getElementById('tp-ai-popout');
        const closeBtn = pop.querySelector('.tp-popout-close');
        const controls = Array.from(pop.querySelectorAll('button, a')).filter(el => !el.hidden && el.offsetParent !== null);
        const mins = controls.map(el => {
            const b = el.getBoundingClientRect();
            return { cls: el.className, w: b.width, h: b.height };
        });
        return {
            role: pop.getAttribute('role'),
            modal: pop.getAttribute('aria-modal'),
            focusedClose: document.activeElement === closeBtn,
            closeColor: window.getComputedStyle(closeBtn).color,
            allOk: mins.every(m => m.w >= 24 && m.h >= 24),
            hasShadowBtnClass: mins.some(m => m.cls.includes('tp-btn-secondary')),
            mins
        };
    }""")
    assert ai_diag['role'] == 'dialog' and ai_diag['modal'] == 'true'
    assert ai_diag['focusedClose'] is True
    assert ai_diag['hasShadowBtnClass'] is False
    assert ai_diag['allOk'] is True, ai_diag['mins']
    page.keyboard.press('Escape')
    page.wait_for_selector('#tp-ai-popout', state='detached')

    # Coarse mobile 360x640 check: enlarged touch targets & zero horizontal overflow
    context = browser.new_context(is_mobile=True, has_touch=True, viewport={'width': 360, 'height': 640})
    m_page = context.new_page()
    try:
        m_page.set_default_timeout(2500)
        m_page.route("**/graph.keepa.com/**", lambda route: route.fulfill(
            status=200,
            content_type="image/png",
            body=b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00\x1f\x15c4\x00\x00\x00\rIDATx\x9cc`\x00\x00\x00\x02\x00\x01H\xaf\xa4q\x00\x00\x00\x00IEND\xaeB`\x82"
        ))
        m_page.goto(MOCK_HTML)
        m_page.evaluate("""() => {
            localStorage.clear();
            localStorage.setItem('tp_suite_v2_DEBUG', 'true');
            localStorage.setItem('tp_suite_v2_MIGRATED_DEBUG_OFF', 'true');
            const now = Date.now();
            const slot = { dealer: 'Amazon.de', url: 'https://www.amazon.de/dp/B0FHWR36F6', time: now };
            localStorage.setItem('tp_dealer_v1_797571', JSON.stringify({ time: now, p: slot, s: slot }));
            localStorage.setItem('tp_asin_v1_797571', JSON.stringify({ asin: 'B0FHWR36F6', time: now }));
        }""")
        m_page.evaluate(userscript_content)
        m_page.wait_for_selector('#tp-root >> #tp-settings-fab')
        m_page.evaluate("""() => {
            const dealerEl = document.querySelector('#card-cheapest .Plugin_DealerRelProdPriceInfo .title');
            if (dealerEl) dealerEl.textContent = 'Amazon.de';
        }""")
        seed_verified_deal(m_page, '797571', {
            'tiefstpreis': 1800,
            'hoechstpreis': 2600,
            'medianPrice': 3600,
            'timeSeries': _deal_series()
        }, clear=False)
        m_page.locator('#card-cheapest .tp-sparkline-container').evaluate("el => el.click()")
        m_page.wait_for_selector('#tp-sparkline-popout .tp-keepa-links a')
        coarse_diag = m_page.evaluate("""() => {
            const panel = document.querySelector('#tp-sparkline-popout .tp-popout-panel');
            const btns = Array.from(panel.querySelectorAll('.tp-popout-btn, .tp-popout-close')).filter(el => !el.hidden);
            const chipsLinks = Array.from(panel.querySelectorAll('.tp-popout-chip, .tp-popout-link')).filter(el => !el.hidden);
            return {
                noOverflow: panel.scrollWidth <= panel.clientWidth,
                btnsOk: btns.every(el => { const b = el.getBoundingClientRect(); return b.height >= 36; }),
                closeWOk: panel.querySelector('.tp-popout-close').getBoundingClientRect().width >= 36,
                chipsLinksOk: chipsLinks.every(el => el.getBoundingClientRect().height >= 34)
            };
        }""")
        assert coarse_diag == {'noOverflow': True, 'btnsOk': True, 'closeWOk': True, 'chipsLinksOk': True}, coarse_diag
    finally:
        m_page.close()
        context.close()


def test_category_tree_toolbar_popovers_and_settings_target_geometry(page: Page, browser, userscript_content):
    """Category tree, toolbar/calc/filter popovers, and settings modal controls meet desktop & coarse-pointer geometry."""
    from conftest import MOCK_HTML, open_settings

    # 1. Category tree + toolbar + calc/filter popovers + settings modal on desktop
    page.evaluate("""() => {
        localStorage.setItem('c_cm_data_de', JSON.stringify([
            { id: 'c200', title: 'Computer & Zubehör', url: '/produktsuche/Computer-Zubehoer-c200', parentID: '', hasChildren: true, children: [
                { id: 'c9', title: 'PC-Komponenten', url: '/produktsuche/Computer-Zubehoer/PC-Komponenten-c9', parentID: 'c200', hasChildren: false }
            ]},
            { id: 'c900', title: 'Videogames', url: '/produktsuche/Videogames-c900', parentID: '', hasChildren: false }
        ]));
        window.ToppreiseSuite.processListings();
    }""")
    cat_tree = page.evaluate("""() => {
        const s = document.querySelector('.Plugin_CategoryMainSelectionLeft');
        const li = Array.from(s.querySelectorAll('ul > li')).find(el => el.querySelector('.tp-cat-toggle') && el.getBoundingClientRect().height > 0);
        const toggle = li?.querySelector('.tp-cat-toggle')?.getBoundingClientRect();
        const rowMute = li?.querySelector('.tp-cat-row .ignoreCategory')?.getBoundingClientRect();
        const rowLink = li?.querySelector('.tp-cat-row > a')?.getBoundingClientRect();
        return {
            toggle: toggle && { w: toggle.width, h: toggle.height, right: toggle.right },
            rowLink: rowLink && { left: rowLink.left, right: rowLink.right },
            rowMute: rowMute && { w: rowMute.width, h: rowMute.height, left: rowMute.left }
        };
    }""")
    page.locator('.Plugin_CategoryMainSelectionLeft .tp-cat-search-input').fill('videogames')
    page.wait_for_selector('.Plugin_CategoryMainSelectionLeft .tp-cat-search-results .tp-cat-result-item')
    cat_search = page.evaluate("""() => {
        const s = document.querySelector('.Plugin_CategoryMainSelectionLeft');
        const clear = s.querySelector('.tp-cat-search-clear')?.getBoundingClientRect();
        const resMute = s.querySelector('.tp-cat-result-item .ignoreCategory')?.getBoundingClientRect();
        return {
            clear: clear && { w: clear.width, h: clear.height },
            resMute: resMute && { w: resMute.width, h: resMute.height }
        };
    }""")
    cat_desk = {**cat_tree, **cat_search}
    for key in ('clear', 'toggle', 'rowMute', 'resMute'):
        assert cat_desk[key] is not None and cat_desk[key]['w'] >= 24 and cat_desk[key]['h'] >= 24, f"{key}: {cat_desk[key]}"
    assert cat_desk['toggle']['right'] <= cat_desk['rowLink']['left'] + 1
    assert cat_desk['rowLink']['right'] <= cat_desk['rowMute']['left'] + 1

    # Negative input clear button + filter popover + calc popover
    page.click('#tp-bar-filter-btn')
    page.wait_for_selector('#tp-bar-filter-popover.tp-show')
    page.fill('#tp-inline-negative-input', 'case')
    page.wait_for_selector('#tp-clear-neg-btn', state='visible')
    filter_desk = page.evaluate("""() => {
        const clr = document.getElementById('tp-clear-neg-btn').getBoundingClientRect();
        const box = document.getElementById('tp-inline-negative-input').getBoundingClientRect();
        const step = document.querySelector('#tp-bar-filter-popover .tp-stepper-btn').getBoundingClientRect();
        const mode = document.querySelector('#tp-bar-filter-popover .tp-filter-mode-btn').getBoundingClientRect();
        const inp = document.querySelector('#tp-bar-filter-popover .tp-range-input').getBoundingClientRect();
        return {
            clrW: clr.width, clrH: clr.height, clrInside: clr.right <= box.right + 1,
            stepW: step.width, stepH: step.height,
            modeH: mode.height, inpH: inp.height
        };
    }""")
    assert filter_desk['clrW'] >= 24 and filter_desk['clrH'] >= 24 and filter_desk['clrInside']
    assert filter_desk['stepW'] >= 24 and filter_desk['stepH'] >= 24
    assert filter_desk['modeH'] >= 24 and filter_desk['inpH'] >= 24

    page.click('#tp-bar-calc-btn')
    page.wait_for_selector('#tp-bar-calc-popover.tp-show')
    page.click('#tp-calc-quality-details > summary')
    calc_desk = page.evaluate("""() => {
        const rng = document.querySelector('#tp-bar-calc-popover input[type="range"]').getBoundingClientRect();
        const sel = document.querySelector('#tp-bar-calc-popover .tp-preview-select').getBoundingClientRect();
        const sum = document.querySelector('#tp-calc-quality-details > summary').getBoundingClientRect();
        return { rngH: rng.height, selH: sel.height, sumH: sum.height };
    }""")
    assert calc_desk['rngH'] >= 24 and calc_desk['selH'] >= 24 and calc_desk['sumH'] >= 28

    # Settings modal controls + dynamically added Discord channel remove button
    open_settings(page)
    page.locator('#tp-root >> #tp-discord-add-channel-btn').click()
    settings_desk = page.evaluate("""() => {
        const s = document.getElementById('tp-root').shadowRoot;
        const hdr = s.querySelector('.tp-section-header').getBoundingClientRect();
        const sw = s.querySelector('.tp-switch').getBoundingClientRect();
        const btn = s.querySelector('.tp-btn').getBoundingClientRect();
        const rm = s.querySelector('.tp-discord-remove-channel-btn').getBoundingClientRect();
        const rng = s.querySelector('.tp-range-container input[type="range"]').getBoundingClientRect();
        return { hdrH: hdr.height, swW: sw.width, swH: sw.height, btnH: btn.height, rmW: rm.width, rmH: rm.height, rngH: rng.height };
    }""")
    assert settings_desk['hdrH'] >= 28 and settings_desk['swW'] >= 36 and settings_desk['swH'] >= 24
    assert settings_desk['btnH'] >= 28 and settings_desk['rmW'] >= 28 and settings_desk['rmH'] >= 28 and settings_desk['rngH'] >= 24

    # 2. Coarse mobile geometry checks across toolbar, calc/filter popovers, category mute visibility & settings modal
    context = browser.new_context(is_mobile=True, has_touch=True, viewport={'width': 390, 'height': 844})
    c_page = context.new_page()
    try:
        c_page.set_default_timeout(2500)
        c_page.goto(MOCK_HTML)
        c_page.evaluate("""() => {
            localStorage.clear();
            localStorage.setItem('tp_suite_v2_DEBUG', 'true');
            localStorage.setItem('tp_suite_v2_MIGRATED_DEBUG_OFF', 'true');
            localStorage.setItem('c_cm_data_de', JSON.stringify([
                { id: 'c200', title: 'Computer & Zubehör', url: '/produktsuche/Computer-Zubehoer-c200', parentID: '', hasChildren: true, children: [
                    { id: 'c9', title: 'PC-Komponenten', url: '/produktsuche/Computer-Zubehoer/PC-Komponenten-c9', parentID: 'c200', hasChildren: false }
                ]},
                { id: 'c900', title: 'Videogames', url: '/produktsuche/Videogames-c900', parentID: '', hasChildren: false }
            ]));
        }""")
        c_page.evaluate(userscript_content)
        c_page.wait_for_selector('#tp-root >> #tp-settings-fab')
        c_page.click('#tp-bar-filter-btn')
        c_page.wait_for_selector('#tp-bar-filter-popover.tp-show')
        c_page.fill('#tp-inline-negative-input', 'case')
        c_page.wait_for_selector('#tp-clear-neg-btn', state='visible')
        c_filter = c_page.evaluate("""() => {
            const clr = document.getElementById('tp-clear-neg-btn').getBoundingClientRect();
            const step = document.querySelector('#tp-bar-filter-popover .tp-stepper-btn').getBoundingClientRect();
            const mode = document.querySelector('#tp-bar-filter-popover .tp-filter-mode-btn').getBoundingClientRect();
            const mute = document.querySelector('.Plugin_CategoryMainSelectionLeft .ignoreCategory.f_IgnoredCategories_Hide');
            return {
                clrW: clr.width, clrH: clr.height,
                stepW: step.width, stepH: step.height,
                modeH: mode.height,
                muteOpacity: mute ? parseFloat(window.getComputedStyle(mute).opacity) : null,
                muteTouch: mute ? window.getComputedStyle(mute).touchAction : null
            };
        }""")
        assert c_filter['clrW'] >= 32 and c_filter['clrH'] >= 32
        assert c_filter['stepW'] >= 32 and c_filter['stepH'] >= 32
        assert c_filter['modeH'] >= 34
        assert c_filter['muteOpacity'] is not None and c_filter['muteOpacity'] > 0
        assert c_filter['muteTouch'] == 'manipulation'

        c_page.locator('#tp-root >> #tp-settings-fab').evaluate("el => el.click()")
        c_page.wait_for_selector('#tp-root >> #tp-settings-dialog', state='visible')
        c_page.locator('#tp-root >> #tp-discord-add-channel-btn').evaluate("el => el.click()")
        c_settings = c_page.evaluate("""() => {
            const s = document.getElementById('tp-root').shadowRoot;
            return {
                btnH: s.querySelector('.tp-btn').getBoundingClientRect().height,
                hdrH: s.querySelector('.tp-section-header').getBoundingClientRect().height,
                rmW: s.querySelector('.tp-discord-remove-channel-btn').getBoundingClientRect().width,
                rmH: s.querySelector('.tp-discord-remove-channel-btn').getBoundingClientRect().height,
                rngH: s.querySelector('.tp-range-container input[type="range"]').getBoundingClientRect().height
            };
        }""")
        assert c_settings['btnH'] >= 36 and c_settings['hdrH'] >= 38
        assert c_settings['rmW'] >= 36 and c_settings['rmH'] >= 36 and c_settings['rngH'] >= 34
    finally:
        c_page.close()
        context.close()


def test_sparkline_popout_non_cheapest_amazon_reference_and_fallback(page: Page):
    """Sparkline popout resolves non-cheapest Amazon offers as reference-only Keepa and collapses to Amazon search when absent."""
    png_1x1 = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00\x1f\x15c4\x00\x00\x00\rIDATx\x9cc`\x00\x00\x00\x02\x00\x01H\xaf\xa4q\x00\x00\x00\x00IEND\xaeB`\x82"
    keepa_urls = []
    page.route("**/graph.keepa.com/**", lambda route: (
        keepa_urls.append(route.request.url),
        route.fulfill(status=200, headers={'access-control-allow-origin': '*'}, content_type="image/png", body=png_1x1)
    ))

    # Product 797571 has Digitec cheapest (CHF 1800) and Amazon.de as a non-cheapest offer (CHF 1950)
    product_with_amazon_html = """<!doctype html><html><body>
      <div class="Plugin_Offer">
        <div class="Plugin_ShopLogo"><img alt="Digitec" /></div>
        <div class="productPrice"><div class="Plugin_Price">CHF 1800.00</div></div>
        <a href="/ext_de?pid=797571&amp;did=1">Zum Shop</a>
      </div>
      <div class="Plugin_Offer">
        <div class="Plugin_ShopLogo"><img alt="Amazon.de" /></div>
        <div class="productPrice"><div class="Plugin_Price">CHF 1950.00</div></div>
        <a href="https://www.amazon.de/dp/B0REF12345">Zum Shop</a>
      </div>
    </body></html>"""

    # Product 797572 has no Amazon offers at all
    product_without_amazon_html = """<!doctype html><html><body>
      <div class="Plugin_Offer">
        <div class="Plugin_ShopLogo"><img alt="Digitec" /></div>
        <div class="productPrice"><div class="Plugin_Price">CHF 1100.00</div></div>
        <a href="/ext_de?pid=797572&amp;did=1">Zum Shop</a>
      </div>
    </body></html>"""

    page.route("**/preisvergleich/*-p797571*", lambda route: route.fulfill(
        status=200, headers={'access-control-allow-origin': '*'}, content_type="text/html; charset=utf-8", body=product_with_amazon_html
    ))
    page.route("**/preisvergleich/*-p797572*", lambda route: route.fulfill(
        status=200, headers={'access-control-allow-origin': '*'}, content_type="text/html; charset=utf-8", body=product_without_amazon_html
    ))

    seed_verified_deal(page, '797571', {
        'tiefstpreis': 1800,
        'hoechstpreis': 2600,
        'medianPrice': 3600,
        'timeSeries': _deal_series()
    }, clear=True)
    seed_verified_deal(page, '797572', {
        'tiefstpreis': 1100,
        'hoechstpreis': 1500,
        'medianPrice': 1400,
        'timeSeries': _deal_series()
    }, clear=False)

    # 1. Click sparkline on Digitec-cheapest card with Amazon.de secondary offer
    page.locator('#card-cheapest .tp-sparkline-container').click()
    page.wait_for_selector('#tp-sparkline-popout #tp-keepa-section.tp-keepa-reference .tp-keepa-ref-badge')

    ref_state = page.evaluate("""() => {
        const sec = document.querySelector('#tp-sparkline-popout #tp-keepa-section');
        return {
            isRefAttr: sec?.getAttribute('data-tp-keepa-reference'),
            badge: sec?.querySelector('.tp-keepa-ref-badge')?.textContent?.trim(),
            note: sec?.querySelector('.tp-keepa-ref-text')?.textContent?.trim(),
            title: sec?.querySelector('.tp-keepa-title')?.textContent?.trim(),
            imgSrc: sec?.querySelector('.tp-keepa-img')?.getAttribute('src') || ''
        };
    }""")
    assert ref_state['isRefAttr'] == 'true'
    assert ref_state['badge'] == 'Zur Referenz'
    assert 'CHF 1950.00' in ref_state['note'] and 'nicht günstigstes Angebot' in ref_state['note']
    assert '(Referenz)' in ref_state['title']
    assert 'B0REF12345' in ref_state['imgSrc']
    assert any('B0REF12345' in u for u in keepa_urls)

    page.keyboard.press('Escape')
    page.wait_for_selector('#tp-sparkline-popout', state='detached')

    # 2. Click sparkline on product with no Amazon offers -> collapsed subtle Amazon.de search link
    page.locator('#card-expensive .tp-sparkline-container').click()
    page.wait_for_selector('#tp-sparkline-popout #tp-keepa-section.tp-keepa-fallback .tp-keepa-fallback-row a')

    fallback_state = page.evaluate("""() => {
        const sec = document.querySelector('#tp-sparkline-popout #tp-keepa-section');
        const link = sec?.querySelector('.tp-keepa-fallback-row a');
        return {
            headerHidden: sec?.querySelector('.tp-keepa-header')?.hidden,
            text: sec?.querySelector('.tp-keepa-fallback-text')?.textContent?.trim(),
            linkText: link?.textContent?.trim(),
            linkHref: link?.getAttribute('href') || ''
        };
    }""")
    assert fallback_state['headerHidden'] is True
    assert 'Kein Amazon-Angebot auf Toppreise' in fallback_state['text']
    assert fallback_state['linkText'] == 'Auf Amazon.de suchen ↗'
    assert fallback_state['linkHref'].startswith('https://www.amazon.de/s?k=')


def test_kategorien_button_hidden_on_neue_toppreise(page: Page):
    """📂 Kategorien toggle is suppressed on plain neue-toppreise (the mock's
    default page), even if the neue profile still carries CATEGORY_GROUP_ACTIVE."""
    page.wait_for_selector('#tp-bar-cat-group-btn', state='attached')
    assert not page.locator('#tp-bar-cat-group-btn').is_visible()

    page.evaluate("""() => {
        window.ToppreiseSuite.updateConfig('CATEGORY_GROUP_ACTIVE', true);
        window.ToppreiseSuite.processListings();
    }""")
    assert not page.locator('#tp-bar-cat-group-btn').is_visible()
    assert page.locator('.tp-cat-group-header').count() == 0

