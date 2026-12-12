"""Contract & Site Drift Test Suite

Verifies that userscript SELECTORS and card extraction operate correctly
on real, sanitized Toppreise.ch HTML snapshots (captured via update-fixtures.js).
This test runs completely offline and catches DOM/class drift early.
"""

import os
import re
import pytest
from playwright.sync_api import Page, expect

FIXTURES_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'fixtures')
LIVE_NEUE_PATH = os.path.join(FIXTURES_DIR, 'live_neue_toppreise.html')
LIVE_CATEGORY_PATH = os.path.join(FIXTURES_DIR, 'live_category_browsing.html')
LIVE_PRODUCT_PATH = os.path.join(FIXTURES_DIR, 'live_product_detail.html')


def _init_live_page(browser, userscript_content, file_path):
    page = browser.new_page()
    page.set_default_timeout(3000)
    page.on("pageerror", lambda err: pytest.fail(f"Unhandled browser exception: {err}"))
    page.goto(f"file://{file_path}")
    page.add_style_tag(content="*, *::before, *::after { transition: none !important; animation: none !important; }")
    page.evaluate("() => localStorage.clear()")
    page.evaluate("() => { localStorage.setItem('tp_suite_v2_DEBUG', 'true'); localStorage.setItem('tp_suite_v2_MIGRATED_DEBUG_OFF', 'true'); }")
    page.evaluate(userscript_content)
    return page


def test_live_neue_toppreise_structure_and_selectors(browser, userscript_content):
    """Verifies that the live feed layout matches expected card, price, and badge selectors."""
    assert os.path.exists(LIVE_NEUE_PATH), "live_neue_toppreise.html snapshot must exist"

    page = _init_live_page(browser, userscript_content, LIVE_NEUE_PATH)

    # 1. Product cards detection
    cards = page.locator('a.Plugin_Product.medium-box')
    card_count = cards.count()
    assert card_count >= 10, f"Expected at least 10 cards on live feed, found {card_count}"

    # 2. Card internal structure: title, price info, discount badge
    first_card = cards.first
    title = first_card.locator('.product-name').inner_text().strip()
    assert len(title) > 0, "Card title (.product-name) should not be empty"

    price_info = first_card.locator('.Plugin_PriceInformation')
    assert price_info.count() >= 1, "Card should contain .Plugin_PriceInformation"

    price_val = first_card.locator('.Plugin_Price').first.inner_text().strip()
    assert re.search(r'\d+\.\d{2}', price_val), f"Expected numeric price, got '{price_val}'"

    badge = first_card.locator('.badge-dif')
    assert badge.count() >= 1, "Live feed card should carry .badge-dif"
    badge_text = badge.inner_text()
    assert '%' in badge_text, f"Expected discount percentage in badge, got '{badge_text}'"

    # 3. Userscript processing pass
    page.evaluate("() => window.ToppreiseSuite?.processListings?.()")
    # Verify suite chrome is injected and active
    assert page.locator('#tp-root >> #tp-settings-fab').is_visible()

    page.close()


def test_live_category_browsing_structure_and_selectors(browser, userscript_content):
    """Verifies that the live category browsing page matches expected layout and product selectors."""
    assert os.path.exists(LIVE_CATEGORY_PATH), "live_category_browsing.html snapshot must exist"

    page = _init_live_page(browser, userscript_content, LIVE_CATEGORY_PATH)

    # Product cards and/or collections
    products = page.locator('.Plugin_Product, .Plugin_ProductCollItem')
    count = products.count()
    assert count >= 5, f"Expected at least 5 category items, found {count}"

    # Ensure price information is found
    prices = page.locator('.Plugin_PriceInformation, .priceContainer')
    assert prices.count() >= 5, "Expected price information containers on category items"

    # Userscript execution on category view
    page.evaluate("() => window.ToppreiseSuite?.processListings?.()")
    assert page.locator('#tp-root >> #tp-settings-fab').is_visible()

    page.close()


def test_live_product_detail_structure_and_selectors(browser, userscript_content):
    """Verifies that the live product comparison detail page contains expected price, title, and native price rating containers."""
    assert os.path.exists(LIVE_PRODUCT_PATH), "live_product_detail.html snapshot must exist"

    page = _init_live_page(browser, userscript_content, LIVE_PRODUCT_PATH)

    # Price container presence
    prices = page.locator('.Plugin_PriceInformation, .priceContainer')
    assert prices.count() >= 1, "Expected at least one price container on product page"

    # Product heading or name
    title = page.locator('.product-name, h1, .Plugin_ProductHeading').first
    assert title.count() >= 1, "Expected product title container on product detail page"
    assert len(title.inner_text().strip()) > 0

    # Native price rating container (Plugin_PriceRating)
    rating = page.locator('.Plugin_PriceRating .priceRating, .priceRating').first
    assert rating.count() >= 1, "Expected native price rating widget on live product detail page"
    rating_level = rating.get_attribute('data-rating-level')
    assert rating_level is not None, "Expected data-rating-level attribute on price rating widget"
    assert rating.locator('.priceRatingBars').count() >= 1, "Expected priceRatingBars inside price rating widget"
    assert rating.locator('.priceRatingFacts').count() >= 1, "Expected priceRatingFacts inside price rating widget"

    # Verify userscript extraction of native price rating in real DOM
    extracted = page.evaluate("() => window.ToppreiseSuite?.extractNativePriceRating?.()")
    assert extracted is not None, "Expected extractNativePriceRating() to return parsed rating"
    assert extracted['level'] == int(rating_level)
    assert extracted['label'] is not None and len(extracted['label']) > 0
    assert extracted['usualPrice'] is not None and extracted['usualPrice'] > 0
    assert extracted['lowestPriceRecent'] is not None and extracted['lowestPriceRecent'] > 0
    assert len(extracted['ranges']) >= 2
    assert any(r['current'] for r in extracted['ranges'])

    page.close()


def test_live_neue_toppreise_relevance_hint_and_section_split(browser, userscript_content):
    """Catches live feed layout drift: relevance notice, Weitere Preissenkungen separator,

    and verifies that userscript processes and decorates cards across both sections.
    """
    assert os.path.exists(LIVE_NEUE_PATH), "live_neue_toppreise.html snapshot must exist"

    page = _init_live_page(browser, userscript_content, LIVE_NEUE_PATH)

    # 1. Relevance notice at top of feed
    hint = page.locator('.relevanceHint')
    assert hint.is_visible(), "Expected .relevanceHint notice on live feed"
    hint_text = hint.inner_text().strip()
    assert 'Ohne Kategorie zeigen wir nur gefragte Produkte' in hint_text
    assert 'Kategorie wählen' in hint_text

    # 2. Section divider further down
    sep = page.locator('.fillUpSeparator')
    assert sep.is_visible(), "Expected .fillUpSeparator divider on live feed"
    sep_text = sep.inner_text().strip()
    assert 'Weitere Preissenkungen' in sep_text

    # 3. Verify cards exist in both sections (before and after separator)
    cards = page.locator('a.Plugin_Product.medium-box')
    total = cards.count()
    assert total >= 20, f"Expected at least 20 feed cards, got {total}"

    sep_y = sep.bounding_box()['y']
    before_count = 0
    after_count = 0
    for i in range(total):
        card_y = cards.nth(i).bounding_box()['y']
        if card_y < sep_y:
            before_count += 1
        else:
            after_count += 1

    assert before_count >= 10, f"Expected >= 10 popular cards before separator, got {before_count}"
    assert after_count >= 10, f"Expected >= 10 cards after 'Weitere Preissenkungen', got {after_count}"

    # 4. Run userscript processing pass
    page.evaluate("() => window.ToppreiseSuite?.processListings?.()")

    # 5. Verify cards in both sections are decorated with alarm bells and badges
    for i in range(min(5, before_count)):
        assert cards.nth(i).locator('.tp-card-alarm-btn').count() == 1
    for i in range(before_count, before_count + min(5, after_count)):
        assert cards.nth(i).locator('.tp-card-alarm-btn').count() == 1

    # 6. Verify per-section sorting behavior
    # Activate bestpreise / discount sort
    page.evaluate("() => { window.ToppreiseSuite.CONFIG.BESTPREISE_MODE_ACTIVE = true; window.ToppreiseSuite.processListings(); }")
    assert sep.is_visible(), "Expected .fillUpSeparator to remain visible during per-section sort"

    # Verify separator visual order
    sep_order = page.evaluate("() => document.querySelector('.fillUpSeparator')?.style.order")
    assert sep_order == '0', f"Expected separator order '0', got {sep_order}"

    # Verify Section 1 cards have negative order, Section 2 cards have positive order
    orders = page.evaluate("""() => {
        const cards = Array.from(document.querySelectorAll('a.Plugin_Product.medium-box'));
        return cards.map(c => ({
            sec: c.dataset.tpSection,
            order: parseInt(c.style.order, 10)
        }));
    }""")
    for item in orders:
        if item['sec'] == '1':
            assert item['order'] < 0, f"Section 1 card expected negative order, got {item['order']}"
        elif item['sec'] == '2':
            assert item['order'] > 0, f"Section 2 card expected positive order, got {item['order']}"

    # Deactivate sort
    page.evaluate("() => { window.ToppreiseSuite.CONFIG.BESTPREISE_MODE_ACTIVE = false; window.ToppreiseSuite.processListings(); }")
    assert sep.is_visible(), "Expected .fillUpSeparator to be restored after custom sort deactivation"
    cleared_sep_order = page.evaluate("() => document.querySelector('.fillUpSeparator')?.style.order")
    assert not cleared_sep_order, f"Expected cleared order on separator, got {cleared_sep_order}"

    page.close()


def test_live_neue_toppreise_category_sidebar_folding_and_spacers(browser, userscript_content):
    """Verifies category sidebar folding (mehr/weniger anzeigen) and leaf category spacer replacement."""
    assert os.path.exists(LIVE_NEUE_PATH), "live_neue_toppreise.html snapshot must exist"

    page = _init_live_page(browser, userscript_content, LIVE_NEUE_PATH)

    # 1. Populate category tree cache so leaf categories like Uhren (c1783) can be identified
    page.evaluate("""() => {
        localStorage.setItem('c_cm_data_de', JSON.stringify([
            {"id": "c200", "parentID": "root", "title": "Computer & Zubehör", "hasChildren": true},
            {"id": "c1783", "parentID": "root", "title": "Uhren", "hasChildren": false}
        ]));
    }""")

    # 2. Run userscript processing pass which enhances sidebar
    page.evaluate("() => window.ToppreiseSuite?.processListings?.()")

    # 3. Fixture HTML starts with .opened; verify showExpandedOnly items and 'weniger anzeigen' are visible
    expanded_items = page.locator('.Plugin_CategoryMainSelectionLeft li.showExpandedOnly')
    assert expanded_items.count() > 0, "Expected showExpandedOnly categories in fixture"
    first_expanded = expanded_items.first
    assert first_expanded.is_visible(), "Expected showExpandedOnly category to be visible in initial opened state"

    hide_more_btn = page.locator('.Plugin_CategoryMainSelectionLeft .f_hideMoreCatDetails')
    assert hide_more_btn.is_visible(), "Expected 'weniger anzeigen' button to be visible initially"

    show_more_btn = page.locator('.Plugin_CategoryMainSelectionLeft .f_showMoreCatDetails')
    assert not show_more_btn.is_visible(), "Expected 'mehr anzeigen' button to be hidden while opened"

    # 4. Click 'weniger anzeigen' to fold sidebar
    hide_more_btn.click()
    assert not first_expanded.is_visible(), "Expected showExpandedOnly category to be hidden after collapsing"
    assert show_more_btn.is_visible(), "Expected 'mehr anzeigen' button to be visible after collapsing"

    # 5. Click 'mehr anzeigen' to unfold sidebar
    show_more_btn.click()
    assert first_expanded.is_visible(), "Expected showExpandedOnly category to be visible again after expanding"
    assert hide_more_btn.is_visible(), "Expected 'weniger anzeigen' button to be visible again after expanding"

    # 6. Check leaf categories without subcategories (Uhren) have spacer instead of toggle
    uhren_li = page.locator('.Plugin_CategoryMainSelectionLeft li:has(a[href*="Uhren"])')
    if uhren_li.count() > 0:
        page.wait_for_timeout(200)
        assert uhren_li.locator('.tp-cat-spacer').count() == 1, "Expected leaf category Uhren to have .tp-cat-spacer"
        assert uhren_li.locator('.tp-cat-toggle').count() == 0, "Expected leaf category Uhren to NOT have .tp-cat-toggle"

    page.close()


def test_live_category_box_and_expert_structure(browser):
    """Verifies offline live_category_box.html and live_category_expert.html retain expected layout selectors."""
    for fname, layout_sel in [
        ("live_category_box.html", ".standardList.box .Plugin_Product"),
        ("live_category_expert.html", ".standardList.expert .Plugin_Product"),
    ]:
        fpath = os.path.join(FIXTURES_DIR, fname)
        assert os.path.exists(fpath), f"{fname} snapshot must exist"
        page = browser.new_page()
        page.goto(f"file://{fpath}")
        assert page.locator(layout_sel).count() > 0, f"Expected {layout_sel} in {fname}"
        page.close()


def test_live_product_detail_layout_no_wrap(browser, userscript_content):
    """Verifies that product detail decorations do not cause desktop column wrapping or rail inflation."""
    assert os.path.exists(LIVE_PRODUCT_PATH), "live_product_detail.html snapshot must exist"
    std_css = os.path.join(FIXTURES_DIR, 'assets', 'standard.css')
    prod_css = os.path.join(FIXTURES_DIR, 'assets', 'page_product.css')
    assert os.path.exists(std_css), "fixtures/assets/standard.css must exist"
    assert os.path.exists(prod_css), "fixtures/assets/page_product.css must exist"

    for vw in [1280, 1366, 1440, 1600, 1673, 1920]:
        page = browser.new_page(viewport={"width": vw, "height": 1000})
        page.goto(f"file://{LIVE_PRODUCT_PATH}")
        page.add_style_tag(path=std_css)
        page.add_style_tag(path=prod_css)

        page.evaluate("""() => {
            localStorage.setItem('tp_suite_v2_DEBUG', 'true');
            localStorage.setItem('tp_suite_v2_MIGRATED_DEBUG_OFF', 'true');
            document.body.setAttribute('data-current_url', 'https://www.toppreise.ch/preisvergleich/Tastaturen/LOGITECH-MX-Keys-S-Spanisches-Layout-Graphit-920-011577-p818734');
            const stats = {
                tiefstpreis: 75.58,
                currentPrice: 75.58,
                medianPrice: 125.20,
                vorTiefstpreis: 122.75,
                vorTiefstpreisDiffPct: -38.4,
                dropFromMedianPct: -39.6,
                timeSeries: [[1700000000000, 125.2], [1710000000000, 122.75], [1720000000000, 75.58]],
                time: Date.now()
            };
            localStorage.setItem('tp_hist_v1_818734_s', JSON.stringify(stats));
            localStorage.setItem('tp_hist_v1_818734_p', JSON.stringify(stats));
        }""")

        page.evaluate(userscript_content)
        page.evaluate("() => window.ToppreiseSuite?.processProductDetailPage?.()")
        page.wait_for_timeout(200)

        res = page.evaluate("""() => {
            const rc = document.querySelector('.f_rightContainer');
            const col = document.querySelector('.f_content > .row > .col-lg');
            const sub = document.getElementById('tp-detail-subline');
            const spark = document.getElementById('tp-detail-sparkline');
            const rcBox = rc?.getBoundingClientRect();
            const colBox = col?.getBoundingClientRect();
            return {
                rcTop: rcBox?.top,
                colTop: colBox?.top,
                rcWidth: rcBox?.width,
                rcX: rcBox?.x,
                colWidth: colBox?.width,
                colX: colBox?.x,
                hasSub: !!sub,
                sparkDealer: spark?._tpDealer || '',
                wrapped: rcBox && colBox ? rcBox.top > colBox.top + 50 : true
            };
        }""")

        assert res["hasSub"], f"Expected detail subline to be rendered at {vw}px"
        assert res["sparkDealer"] == "Amazon.de", f"Expected cheapest new dealer 'Amazon.de' (not Occasionen), got {res['sparkDealer']!r}"
        assert not res["wrapped"], f"Expected f_rightContainer to NOT wrap at {vw}px: {res}"
        assert res["rcWidth"] <= 285, f"Expected f_rightContainer width <= 285px at {vw}px, got {res['rcWidth']}"
        assert res["rcX"] > res["colX"], f"Expected f_rightContainer to sit to the right of col-lg at {vw}px"

        page.close()


def test_live_product_detail_native_price_chart_dialog_mounts_keepa(browser, userscript_content):
    """Opening Toppreise's native price chart dialog on a product detail page mounts the Keepa section with reference status when Amazon is not cheapest."""
    assert os.path.exists(LIVE_PRODUCT_PATH), "live_product_detail.html snapshot must exist"
    png_1x1 = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00\x1f\x15c4\x00\x00\x00\rIDATx\x9cc`\x00\x00\x00\x02\x00\x01H\xaf\xa4q\x00\x00\x00\x00IEND\xaeB`\x82"

    page = browser.new_page(viewport={"width": 1440, "height": 900})
    try:
        page.route("**/graph.keepa.com/**", lambda route: route.fulfill(
            status=200, headers={'access-control-allow-origin': '*'}, content_type="image/png", body=png_1x1
        ))
        page.goto(f"file://{LIVE_PRODUCT_PATH}")
        page.evaluate("""() => {
            localStorage.clear();
            localStorage.setItem('tp_suite_v2_DEBUG', 'true');
            localStorage.setItem('tp_suite_v2_MIGRATED_DEBUG_OFF', 'true');
            document.body.setAttribute('data-current_url', 'https://www.toppreise.ch/preisvergleich/Tastaturen/LOGITECH-MX-Keys-S-Spanisches-Layout-Graphit-920-011577-p818734');

            // Prepend a cheaper non-Amazon offer so Amazon.de is present but NOT the cheapest offer
            const firstOffer = document.querySelector('.Plugin_Offer');
            if (firstOffer && firstOffer.parentElement) {
                const cheap = document.createElement('div');
                cheap.className = 'Plugin_Offer';
                cheap.innerHTML = '<div class="Plugin_ShopLogo"><img alt="Digitec" /></div>'
                    + '<div class="productPrice"><div class="Plugin_Price">CHF 49.00</div></div>'
                    + '<div class="shippingPrice"><div class="Plugin_Price">CHF 49.00</div></div>'
                    + '<a href="/ext_de?pid=818734&amp;did=1">Zum Shop</a>';
                firstOffer.parentElement.insertBefore(cheap, firstOffer);
            }
            // Seed direct Amazon ASIN URL on the Amazon offer link (offline fixture)
            const amzOffer = Array.from(document.querySelectorAll('.Plugin_Offer'))
                .find(el => /amazon/i.test(el.textContent || '') || el.querySelector('img[alt*="Amazon"]'));
            const amzLink = amzOffer?.querySelector('a[href*="/ext_"], a[href*="ext_de"]');
            if (amzLink) amzLink.setAttribute('href', 'https://www.amazon.de/dp/B0MXKEYS01');
        }""")
        page.evaluate(userscript_content)
        page.evaluate("() => window.ToppreiseSuite?.processProductDetailPage?.()")

        # Simulate clicking the native Toppreise chart trigger and opening the dialog
        page.evaluate("""() => {
            const btn = document.querySelector('.Plugin_PriceChartButton .f_showPriceChartDialog') || document.querySelector('.Plugin_PriceChartButton');
            const dialog = document.querySelector('.AbstractDialog_PriceChartDialog');
            const modal = dialog?.querySelector('.modal');
            if (modal) {
                modal.classList.add('show');
                modal.style.display = 'block';
            }
            btn?.click();
        }""")

        page.wait_for_selector('.AbstractDialog_PriceChartDialog .tp-native-chart-keepa .tp-keepa-ref-badge')
        state = page.evaluate("""() => {
            const sec = document.querySelector('.AbstractDialog_PriceChartDialog .tp-native-chart-keepa');
            return {
                hasWrap: !!sec && sec.classList.contains('tp-keepa-section'),
                isRef: sec?.getAttribute('data-tp-keepa-reference'),
                badge: sec?.querySelector('.tp-keepa-ref-badge')?.textContent?.trim(),
                title: sec?.querySelector('.tp-keepa-title')?.textContent?.trim(),
                imgSrc: sec?.querySelector('.tp-keepa-img')?.getAttribute('src') || ''
            };
        }""")
        assert state['hasWrap'] is True
        assert state['isRef'] == 'true'
        assert state['badge'] == 'Zur Referenz'
        assert '(Referenz)' in state['title']
        assert 'B0MXKEYS01' in state['imgSrc']
    finally:
        page.close()



