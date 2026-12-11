from urllib.parse import quote

from playwright.sync_api import Page, expect

from conftest import open_settings, seed_verified_deal


def _google_url(name, keyword=None):
    query = f'{name} {keyword}' if keyword is not None else name
    return 'https://www.google.com/search?q=' + quote(query, safe="-_.!~*'()")


PREVIOUS_DEFAULT_KEYWORD = 'Testberichte zu: [Produkt]. Ist der Preis von {preis} ein guter Deal? Bewerte Preis-Leistung, Stärken und Schwächen kurz auf Deutsch.'
DEFAULT_KEYWORD = 'Testberichte zu: [Produkt]. Ist der Preis von {preis} ein guter Deal? Bewerte Preis-Leistung, Stärken und Schwächen auf Deutsch. Gib am Ende ein kopierbares TL;DR in einem Markdown-Codeblock (max. 700 Zeichen, ohne Links): Deal-Urteil + Marktpreis, 2–3 Pro, 1–2 Contra.'
DEFAULT_UNVERIFIED_QUERY = DEFAULT_KEYWORD.replace('[Produkt]', 'Nvidia GeForce RTX 4090 24GB').replace('Ist der Preis von {preis} ein guter Deal? ', '')


def test_review_icon_per_card_default(page: Page):
    """Every card ends its product name with 🌐 linking to '<name> <default keyword>'."""
    btns = page.locator('a.tp-review-search-btn')
    assert btns.count() >= 2

    first = page.locator('#card-cheapest a.tp-review-search-btn')
    assert first.count() == 1
    assert first.text_content() == '🌐'
    assert first.get_attribute('target') == '_blank'
    # Default question clause with {preis} is gracefully dropped on unverified card
    assert first.get_attribute('href') == _google_url(DEFAULT_UNVERIFIED_QUERY)

    # Icon sits at the end of the product name, not floating on the card
    assert page.evaluate(
        "() => document.querySelector('#card-cheapest .product-name').lastElementChild?.className"
    ) == 'tp-review-search-btn'


def test_review_section_visible(page: Page):
    open_settings(page)
    assert page.locator('#tp-root >> #tp-section-review').is_visible()


def test_review_toggle_removes_buttons(page: Page):
    open_settings(page)
    assert page.locator('#tp-root >> #tp-review-search-toggle').is_checked()

    # Disable -> icons gone without reload
    page.click('#tp-root >> #tp-review-search-toggle + .tp-slider')
    page.click('#tp-root >> #tp-btn-save')
    page.wait_for_selector('#tp-root >> #tp-settings-dialog', state='hidden')
    assert page.locator('a.tp-review-search-btn').count() == 0


def test_review_custom_keyword_persists(page: Page, userscript_content):
    open_settings(page)
    page.locator('#tp-root >> details[data-sub="review-prompts"] > summary').click()
    page.fill('#tp-root >> #tp-review-keyword-input', 'Erfahrungen')
    page.click('#tp-root >> #tp-btn-save')
    page.wait_for_selector('#tp-root >> #tp-settings-dialog', state='hidden')
    assert page.locator('#card-cheapest a.tp-review-search-btn').get_attribute('href') == \
        _google_url('Nvidia GeForce RTX 4090 24GB', 'Erfahrungen')

    # Reload: keyword persists via the localStorage mirror
    page.reload()
    page.evaluate(userscript_content)
    page.wait_for_selector('#tp-root >> #tp-settings-fab')
    assert page.locator('#card-cheapest a.tp-review-search-btn').get_attribute('href') == \
        _google_url('Nvidia GeForce RTX 4090 24GB', 'Erfahrungen')
    open_settings(page)
    assert page.locator('#tp-root >> #tp-review-keyword-input').input_value() == 'Erfahrungen'
    page.click('#tp-root >> #tp-btn-close')


def test_review_empty_keyword_falls_back_to_default(page: Page):
    open_settings(page)
    page.locator('#tp-root >> details[data-sub="review-prompts"] > summary').click()
    page.fill('#tp-root >> #tp-review-keyword-input', '')
    page.click('#tp-root >> #tp-btn-save')
    page.wait_for_selector('#tp-root >> #tp-settings-dialog', state='hidden')
    assert page.locator('#card-cheapest a.tp-review-search-btn').get_attribute('href') == \
        _google_url(DEFAULT_UNVERIFIED_QUERY)
    open_settings(page)
    assert page.locator('#tp-root >> #tp-review-keyword-input').input_value() == DEFAULT_KEYWORD
    page.click('#tp-root >> #tp-btn-close')


def test_review_ai_mode_appends_udm50(page: Page):
    """AI checkbox keeps the keyword suffix and opens Google AI Mode."""
    open_settings(page)
    page.locator('#tp-root >> details[data-sub="review-google"] > summary').click()
    page.click('#tp-root >> #tp-review-ai-mode-toggle + .tp-slider')
    page.click('#tp-root >> #tp-btn-save')
    page.wait_for_selector('#tp-root >> #tp-settings-dialog', state='hidden')
    first = page.locator('#card-cheapest a.tp-review-search-btn')
    assert first.get_attribute('href') == \
        _google_url(DEFAULT_UNVERIFIED_QUERY) + '&udm=50'

    # Uncheck -> suffix gone
    open_settings(page)
    page.click('#tp-root >> #tp-review-ai-mode-toggle + .tp-slider')
    page.click('#tp-root >> #tp-btn-save')
    page.wait_for_selector('#tp-root >> #tp-settings-dialog', state='hidden')
    assert page.locator('#card-cheapest a.tp-review-search-btn').get_attribute('href') == \
        _google_url(DEFAULT_UNVERIFIED_QUERY)


def test_review_legacy_ki_modus_migrates(page: Page, userscript_content):
    """Stored legacy 'KI-Modus' migrates to checkbox-on plus new default keyword."""
    page.evaluate("localStorage.setItem('tp_suite_v2_REVIEW_SEARCH_KEYWORD', '\"KI-Modus\"')")
    page.reload()
    page.evaluate(userscript_content)
    page.wait_for_selector('#tp-root >> #tp-settings-fab')
    assert page.locator('#card-cheapest a.tp-review-search-btn').get_attribute('href') == \
        _google_url(DEFAULT_UNVERIFIED_QUERY) + '&udm=50'
    open_settings(page)
    assert page.locator('#tp-root >> #tp-review-ai-mode-toggle').is_checked()
    assert page.locator('#tp-root >> #tp-review-keyword-input').input_value() == DEFAULT_KEYWORD
    page.click('#tp-root >> #tp-btn-close')


def test_review_previous_default_migrates(page: Page, userscript_content):
    """Stored previous default prompt auto-migrates to new default with TL;DR codeblock."""
    import json
    page.evaluate(
        "val => localStorage.setItem('tp_suite_v2_REVIEW_SEARCH_KEYWORD', val)",
        json.dumps(PREVIOUS_DEFAULT_KEYWORD),
    )
    page.reload()
    page.evaluate(userscript_content)
    page.wait_for_selector('#tp-root >> #tp-settings-fab')
    assert page.locator('#card-cheapest a.tp-review-search-btn').get_attribute('href') == \
        _google_url(DEFAULT_UNVERIFIED_QUERY)
    open_settings(page)
    assert page.locator('#tp-root >> #tp-review-keyword-input').input_value() == DEFAULT_KEYWORD
    page.click('#tp-root >> #tp-btn-close')


def test_review_price_token_expands_when_verified(page: Page):
    """{preis} expands to the verified card price (CHF) in the search query."""
    seed_verified_deal(page)  # pid 797571, mock card price CHF 1800.00
    open_settings(page)
    page.locator('#tp-root >> details[data-sub="review-prompts"] > summary').click()
    page.fill('#tp-root >> #tp-review-keyword-input', 'Preiseinschätzung {preis}')
    page.click('#tp-root >> #tp-btn-save')
    page.wait_for_selector('#tp-root >> #tp-settings-dialog', state='hidden')
    assert page.locator('#card-cheapest a.tp-review-search-btn').get_attribute('href') == \
        _google_url('Nvidia GeForce RTX 4090 24GB', 'Preiseinschätzung CHF 1800.00')


def test_review_price_token_dropped_when_unverified(page: Page):
    """Without verified history the token is dropped — no literal, no price."""
    open_settings(page)
    page.locator('#tp-root >> details[data-sub="review-prompts"] > summary').click()
    page.fill('#tp-root >> #tp-review-keyword-input', 'Preiseinschätzung {preis}')
    page.click('#tp-root >> #tp-btn-save')
    page.wait_for_selector('#tp-root >> #tp-settings-dialog', state='hidden')
    href = page.locator('#card-cheapest a.tp-review-search-btn').get_attribute('href')
    assert href == _google_url('Nvidia GeForce RTX 4090 24GB', 'Preiseinschätzung')
    assert 'CHF' not in href
    assert '%7Bpreis%7D' not in href


def test_review_keyword_reset_to_default(page: Page):
    """The ↺ Standard button resets the keyword input and preview back to default."""
    open_settings(page)
    page.locator('#tp-root >> details[data-sub="review-prompts"] > summary').click()
    input_el = page.locator('#tp-root >> #tp-review-keyword-input')
    preview_el = page.locator('#tp-root >> #tp-review-keyword-preview')

    input_el.fill('Eigene Suche')
    assert preview_el.inner_text() == 'Sony WH-1000XM5 Eigene Suche'

    page.click('#tp-root >> #tp-review-keyword-reset')
    assert input_el.input_value() == DEFAULT_KEYWORD
    assert preview_el.inner_text() == DEFAULT_KEYWORD.replace('[Produkt]', 'Sony WH-1000XM5').replace('{preis}', 'CHF 279.00')
    page.click('#tp-root >> #tp-btn-close')


def test_review_keyword_live_preview(page: Page):
    """Live preview reacts immediately to input, showing/hiding no-price variant."""
    open_settings(page)
    page.locator('#tp-root >> details[data-sub="review-prompts"] > summary').click()
    preview_price = page.locator('#tp-root >> #tp-review-keyword-preview')
    preview_noprice = page.locator('#tp-root >> #tp-review-keyword-preview-noprice')
    noprice_row = page.locator('#tp-root >> #tp-review-keyword-preview-noprice-row')

    assert preview_price.inner_text() == DEFAULT_KEYWORD.replace('[Produkt]', 'Sony WH-1000XM5').replace('{preis}', 'CHF 279.00')
    assert preview_noprice.inner_text() == DEFAULT_KEYWORD.replace('[Produkt]', 'Sony WH-1000XM5').replace('Ist der Preis von {preis} ein guter Deal? ', '')
    assert noprice_row.is_visible()

    page.fill('#tp-root >> #tp-review-keyword-input', 'Kaufberatung')
    assert preview_price.inner_text() == 'Sony WH-1000XM5 Kaufberatung'
    assert not noprice_row.is_visible()
    page.click('#tp-root >> #tp-btn-close')


def test_review_section_renamed_web_suche(page: Page):
    open_settings(page)
    expect(page.locator('#tp-root >> #tp-section-review .tp-section-title')).to_have_text('🌐 Web-Suche')
    page.click('#tp-root >> #tp-btn-close')


def test_tavily_key_settings_lifecycle(page: Page):
    """Tavily key can be revealed, entered, saved, and displayed as configured."""
    open_settings(page)
    page.locator('#tp-root >> #tp-ai-tavily-block > summary').click()
    status = page.locator('#tp-root >> #tp-tavily-api-key-status')
    assert status.text_content() == 'Kein Key hinterlegt'

    reveal_btn = page.locator('#tp-root >> #tp-tavily-api-key-reveal')
    editor = page.locator('#tp-root >> #tp-tavily-api-key-editor')
    input_field = page.locator('#tp-root >> #tp-tavily-api-key-input')

    assert reveal_btn.is_visible()
    expect(editor).to_be_hidden()

    reveal_btn.click()
    expect(editor).to_be_visible()
    expect(reveal_btn).to_be_hidden()

    input_field.fill('tvly-testkey-123456')
    page.click('#tp-root >> #tp-btn-save')
    page.wait_for_selector('#tp-root >> #tp-settings-dialog', state='hidden')

    # Reopen and check status indicator (Bearer secrets stay masked in page window.ToppreiseSuite.CONFIG)
    open_settings(page)
    assert page.locator('#tp-root >> #tp-tavily-api-key-status').text_content() == '✅ Key hinterlegt'
    page.click('#tp-root >> #tp-btn-close')


def test_review_ai_popover_open_and_close(page: Page):
    """Clicking 🌐 opens launcher popover; Tavily launches when key is configured; Escape closes."""
    btn = page.locator('#card-cheapest a.tp-review-search-btn')
    assert btn.count() == 1

    # Clicking 🌐 opens the universal AI launcher popover
    btn.dispatch_event('click')
    launcher = page.locator('#tp-ai-launcher-popover')
    launcher.wait_for(state='visible')
    g_btn = page.locator('#tp-launcher-google-btn')
    assert g_btn.is_visible()
    assert 'Google Suche' in (g_btn.text_content() or '')
    assert page.locator('#tp-launcher-or-setup-btn').is_visible()
    assert page.locator('#tp-launcher-tavily-btn').count() == 0

    # Escape closes launcher
    page.keyboard.press('Escape')
    launcher.wait_for(state='detached')

    # With REVIEW_SEARCH_AI_MODE enabled -> single Google button reflects Google AI
    page.evaluate("() => window.ToppreiseSuite?.updateConfig?.('REVIEW_SEARCH_AI_MODE', true)")
    btn.dispatch_event('click')
    launcher.wait_for(state='visible')
    assert 'Google AI' in (g_btn.text_content() or '')
    page.keyboard.press('Escape')
    launcher.wait_for(state='detached')

    # With Tavily key configured: Tavily button appears and opens #tp-ai-popout
    page.evaluate("() => window.ToppreiseSuite?.updateConfig?.('TAVILY_API_KEY', 'tvly-mock-test')")
    btn.dispatch_event('click')
    launcher.wait_for(state='visible')
    tav_btn = page.locator('#tp-launcher-tavily-btn')
    assert tav_btn.is_visible()
    tav_btn.click()

    popout = page.locator('#tp-ai-popout')
    page.wait_for_selector('#tp-ai-popout', state='visible')
    assert popout.is_visible()
    assert 'KI-Kurzfazit' in popout.text_content()
    assert 'Nvidia GeForce RTX 4090 24GB' in popout.text_content()

    # Escape closes popover
    page.keyboard.press('Escape')
    page.wait_for_selector('#tp-ai-popout', state='detached')
    assert page.locator('#tp-ai-popout').count() == 0


def test_tavily_parameters_settings_lifecycle(page: Page):
    """Tavily search depth and max results can be configured and persisted."""
    open_settings(page)
    page.locator('#tp-root >> #tp-ai-tavily-block > summary').click()
    depth_select = page.locator('#tp-root >> #tp-tavily-search-depth')
    max_select = page.locator('#tp-root >> #tp-tavily-max-results')

    assert depth_select.input_value() == 'basic'
    assert max_select.input_value() == '5'

    depth_select.select_option('advanced')
    max_select.select_option('8')

    page.click('#tp-root >> #tp-btn-save')
    page.wait_for_selector('#tp-root >> #tp-settings-dialog', state='hidden')

    assert page.evaluate("() => window.ToppreiseSuite?.CONFIG?.TAVILY_SEARCH_DEPTH") == 'advanced'
    assert page.evaluate("() => window.ToppreiseSuite?.CONFIG?.TAVILY_MAX_RESULTS") == 8

    # Reopen and check UI state
    open_settings(page)
    assert page.locator('#tp-root >> #tp-tavily-search-depth').input_value() == 'advanced'
    assert page.locator('#tp-root >> #tp-tavily-max-results').input_value() == '8'
    page.click('#tp-root >> #tp-btn-close')



def test_review_button_placement_and_title_across_all_layouts(page):
    """Regression: .image 'Top Deal' link must not hijack title or review button placement."""

    result = page.evaluate("""() => {
        const container = document.createElement('div');
        container.id = 'tp-layout-regression';
        container.innerHTML = `
          <div class="Plugin_Product mixedBrowsingList" data-pid="910001">
            <a href="/preisvergleich/Test/Sony-WH-1000XM5-p910001" class="col-auto image"><span>Top Deal</span><img src="/img.png"></a>
            <div class="product-name"><div class="row"><a class="bold" href="/preisvergleich/Test/Sony-WH-1000XM5-p910001">Sony WH-1000XM5 Wireless Noise Cancelling Headphones</a><div class="stars">★★★★★</div></div></div>
            <div class="productPrice"><span class="Plugin_Price">CHF 249.00</span></div>
          </div>
          <div class="Plugin_Product medium-box mixedBrowsingBox" data-pid="910002">
            <a href="/preisvergleich/Test/Apple-AirPods-Pro-2-p910002" class="col-auto image"><span>Top Deal</span><img src="/img.png"></a>
            <div class="product-name">Apple AirPods Pro 2</div>
            <div class="productPrice"><span class="Plugin_Price">CHF 199.00</span></div>
          </div>
          <div class="Plugin_Product mixedBrowsingExpert" data-pid="910003">
            <a href="/preisvergleich/Test/Logitech-MX-Master-3S-p910003" class="col-auto image"><span>Top Deal</span><img src="/img.png"></a>
            <div class="product-name"><a class="bold" href="/preisvergleich/Test/Logitech-MX-Master-3S-p910003">Logitech MX Master 3S</a></div>
            <div class="productPrice"><span class="Plugin_Price">CHF 89.00</span></div>
          </div>
        `;
        document.body.appendChild(container);
        window.ToppreiseSuite?.processListings?.();

        const cards = Array.from(container.querySelectorAll('.Plugin_Product'));
        return cards.map(card => {
            const btn = card.querySelector('.tp-review-search-btn');
            const imgLink = card.querySelector('a.image');
            const prodName = card.querySelector('.product-name');
            return {
                pid: card.getAttribute('data-pid'),
                hasBtn: !!btn,
                inProdName: !!(btn && prodName && prodName.contains(btn)),
                afterImgLink: !!(btn && imgLink && imgLink.nextElementSibling === btn),
                href: btn ? btn.getAttribute('href') : '',
                title: btn ? btn.getAttribute('title') : '',
                ariaLabel: btn ? btn.getAttribute('aria-label') : '',
            };
        });
    }""")

    assert len(result) == 3
    expected_names = {
        '910001': 'Sony',
        '910002': 'Apple',
        '910003': 'Logitech',
    }
    for row in result:
        assert row['hasBtn'] is True, f"Missing review button for {row['pid']}"
        assert row['inProdName'] is True, f"Review button not inside .product-name for {row['pid']}"
        assert row['afterImgLink'] is False, f"Review button placed after .image for {row['pid']}"
        assert 'Top%20Deal' not in row['href'] and 'Top Deal' not in row['title']
        assert expected_names[row['pid']] in row['href']
        assert len(row['title']) <= 120
        assert expected_names[row['pid']] in row['ariaLabel']


def test_review_ai_popover_openrouter_and_missing_key_toast(page: Page):
    import json
    btn = page.locator('#card-cheapest a.tp-review-search-btn')
    assert btn.count() == 1

    # Without OpenRouter key -> launcher shows setup button that opens Settings at OpenRouter section
    btn.dispatch_event('click')
    launcher = page.locator('#tp-ai-launcher-popover')
    launcher.wait_for(state='visible')
    page.click('#tp-launcher-or-setup-btn')
    assert page.locator('#tp-ai-launcher-popover').count() == 0
    assert page.locator('#tp-root >> #tp-settings-dialog').is_visible()
    page.click('#tp-root >> #tp-btn-close')

    # With key + mocked OpenRouter response -> renders verdict + citations + one-time model override
    seen_models = []

    def handle_openrouter(route):
        body = json.loads(route.request.post_data or '{}')
        seen_models.append(body.get('model'))
        route.fulfill(
            status=200,
            headers={'content-type': 'application/json', 'access-control-allow-origin': '*'},
            body=json.dumps({
                'choices': [{
                    'message': {
                        'content': '**Solides Angebot** mit starker Leistung.',
                        'annotations': [{
                            'type': 'url_citation',
                            'url_citation': {'url': 'https://example.com/or-review', 'title': 'OR Review'}
                        }]
                    }
                }]
            })
        )

    page.route('https://openrouter.ai/api/v1/chat/completions', handle_openrouter)
    page.evaluate("() => window.ToppreiseSuite?.updateConfig?.('OPENROUTER_API_KEY', 'sk-or-card-test')")
    btn.dispatch_event('click')
    launcher.wait_for(state='visible')
    page.select_option('#tp-launcher-or-model', '__custom__')
    page.fill('#tp-launcher-or-custom', 'openai/gpt-4.1-mini')
    page.click('#tp-launcher-or-btn')

    popout = page.locator('#tp-ai-popout')
    popout.wait_for(state='visible')
    page.wait_for_function("() => document.querySelector('#tp-ai-popout .tp-ai-body')?.textContent?.includes('Solides Angebot')")
    assert 'Solides Angebot' in (popout.text_content() or '')
    cite = popout.locator('.tp-ai-citations a')
    assert cite.count() == 1
    assert cite.get_attribute('href') == 'https://example.com/or-review'
    assert seen_models == ['openai/gpt-4.1-mini']
    # One-time override must NOT persist to CONFIG.OPENROUTER_MODEL
    assert page.evaluate("() => window.ToppreiseSuite?.CONFIG?.OPENROUTER_MODEL") == 'openrouter/free'

    # In-popout model switcher re-queries with selected model without persisting
    page.select_option('#tp-ai-popout-model-select', 'openrouter/free')
    page.wait_for_function("() => document.querySelector('#tp-ai-popout .tp-ai-body')?.textContent?.includes('Solides Angebot')")
    assert seen_models == ['openai/gpt-4.1-mini', 'openrouter/free']
    assert page.evaluate("() => window.ToppreiseSuite?.CONFIG?.OPENROUTER_MODEL") == 'openrouter/free'


def test_detail_page_review_button_supports_openrouter_launcher(page: Page, userscript_content):
    import json
    page.route('https://www.toppreise.ch/preisvergleich/Test/Detail-p555111', lambda route: route.fulfill(
        status=200,
        headers={'content-type': 'text/html'},
        body='<!doctype html><html><body><div class="Plugin_ProductDetailsInfo"><h1>Test Detail Produkt</h1></div><div class="Plugin_Price">CHF 199.00</div></body></html>'
    ))
    page.route('https://openrouter.ai/api/v1/chat/completions', lambda route: route.fulfill(
        status=200,
        headers={'content-type': 'application/json', 'access-control-allow-origin': '*'},
        body=json.dumps({'choices': [{'message': {'content': 'Detail OK', 'annotations': []}}]})
    ))
    page.goto('https://www.toppreise.ch/preisvergleich/Test/Detail-p555111')
    page.evaluate(userscript_content)
    open_settings(page)
    page.locator('#tp-root >> #tp-ai-openrouter-block > summary').click()
    page.click('#tp-root >> #tp-openrouter-api-key-reveal')
    page.fill('#tp-root >> #tp-openrouter-api-key-input', 'sk-or-detail')
    page.click('#tp-root >> #tp-btn-save')
    page.wait_for_selector('#tp-root >> #tp-settings-dialog', state='hidden')
    page.wait_for_selector('.tp-detail-review-btn')
    page.click('.tp-detail-review-btn')
    page.locator('#tp-ai-launcher-popover').wait_for(state='visible')
    page.click('#tp-launcher-or-btn')
    popout = page.locator('#tp-ai-popout')
    popout.wait_for(state='visible')
    page.wait_for_function("() => document.querySelector('#tp-ai-popout .tp-ai-body')?.textContent?.includes('Detail OK')")
    assert 'Detail OK' in (popout.text_content() or '')
