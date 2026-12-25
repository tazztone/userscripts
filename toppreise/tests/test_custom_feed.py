"""Playwright E2E tests for Custom Deal Feed (/produktsuche#tp-feed), sightings, and Neu-badge placement."""

from playwright.sync_api import Page


def _card_html(pid: str, title: str, price: str, badges: str = "") -> str:
    return f"""
    <div class="Plugin_Product mixedBrowsingList container" data-entity-id="{pid}" data-link="/preisvergleich/Smartphones/{title.replace(' ', '-')}-p{pid}">
      <div class="row">
        <a href="/preisvergleich/Smartphones/{title.replace(' ', '-')}-p{pid}" class="col-auto image">
          <img class="Plugin_Image lazyload" src="data:image/svg+xml,%3Csvg/%3E" data-src="https://imgsrv.toppreise.ch/img/{pid}/80" data-srcset="https://imgsrv.toppreise.ch/img/{pid}/160 2x" data-secsrc="https://imgsrv.toppreise.ch/img/{pid}/80/1" alt="{title}">
          {badges}
        </a>
        <div class="col">
          <div class="product-name"><a href="/preisvergleich/Smartphones/{title.replace(' ', '-')}-p{pid}">{title}</a></div>
          <div class="priceContainer shippingPrice"><span class="currency">CHF </span><div class="Plugin_Price">{price}</div></div>
        </div>
      </div>
    </div>
    """


def test_custom_feed_workspace_lifecycle_and_sightings(page: Page):
    """Entering #tp-feed mounts the workspace, fetches & deduplicates pr~2 + pr~4,
    tracks seen/new/dropped sightings across refreshes, and splits sections cleanly."""
    # Simulate a /produktsuche page structure and switch hash to #tp-feed
    page.evaluate("""() => {
        document.body.setAttribute('data-current_url', '/produktsuche');
        // Hide mock_toppreise.html's /neue-toppreise cards so only /produktsuche structure exists
        document.querySelectorAll('#product-list, .standardList').forEach(el => el.classList.add('d-none'));
        if (!document.querySelector('#Plugin_MainHead')) {
            const head = document.createElement('div');
            head.id = 'Plugin_MainHead';
            document.body.prepend(head);
        }
        if (!document.querySelector('.f_browsingListContainer')) {
            const wrap = document.createElement('div');
            wrap.className = 'f_browsingListContainer';
            const nativeList = document.createElement('div');
            nativeList.className = 'Plugin_MixedBrowsingList';
            wrap.appendChild(nativeList);
            document.body.appendChild(wrap);
        }
        window.ToppreiseSuite.updateConfig('CUSTOM_FEED_PROFILES', [{
            id: 'default',
            name: 'Test Feed',
            ratings: ['2', '4'],
            categoryMode: 'custom',
            includeCatIds: ['c200'],
            minPriceChf: 40,
            maxPriceChf: 500,
            availability: '1',
            minYear: 2024,
            sourceSort: 'rd',
            pagesPerSource: 1
        }]);
        location.hash = '#tp-feed';
        window.ToppreiseSuite.handleRouteTransition();
    }""")

    page.wait_for_selector('#tp-custom-feed-header')
    page.wait_for_selector('#tp-custom-feed-list')
    assert page.locator('#tp-nav-custom-feed').is_visible()
    assert page.locator('#tp-nav-custom-feed').text_content() == 'Mein Feed'
    assert page.locator('#tp-cf-refresh-btn').count() == 0
    assert page.locator('#tp-floating-refresh-btn').is_visible() is True
    assert page.locator('#tp-cf-empty-load-btn').is_visible() is True
    assert page.locator('#tp-cf-mark-seen-btn').count() == 0
    assert page.evaluate("() => document.documentElement.classList.contains('tp-custom-feed-active')")

    # Mock fetch for Round 1: pr~2 has 701 + 702, pr~4 has 702 (double hit) + 703
    card_701 = _card_html("701", "Alpha Phone", "199.00")
    card_702 = _card_html("702", "Beta Phone", "299.00")
    card_703 = _card_html("703", "Gamma Phone", "399.00")
    page.evaluate(
        """([c701, c702, c703]) => {
            window.__tpSeenUrls = [];
            window.__tpHadXhrHeader = false;
            window.__tpRound = 1;
            const origFetch = window.fetch;
            window.fetch = async (url, opts) => {
                if (typeof url === 'string' && url.includes('/produktsuche')) {
                    window.__tpSeenUrls.push(url);
                    if (opts && opts.headers && ('X-Requested-With' in opts.headers)) {
                        window.__tpHadXhrHeader = true;
                    }
                    let body = '';
                    if (window.__tpRound === 1) {
                        body = url.includes('pr~2')
                            ? `<span class="f_hits">50 Treffer</span>${c701}${c702}`
                            : `<span class="f_hits">30 Treffer</span>${c702}${c703}`;
                    } else {
                        const c702Drop = c702.replace('299.00', '249.00');
                        const c704 = c703.replaceAll('703', '704').replaceAll('Gamma', 'Delta').replace('399.00', '149.00');
                        body = url.includes('pr~2')
                            ? `<span class="f_hits">55 Treffer</span>${c701}${c702Drop}`
                            : `<span class="f_hits">35 Treffer</span>${c704}`;
                    }
                    return { ok: true, status: 200, text: async () => body };
                }
                return origFetch(url, opts);
            };
        }""",
        [card_701, card_702, card_703],
    )

    # Round 1 refresh via unified Floating CTA refresh button
    page.click('#tp-floating-refresh-btn')
    page.wait_for_selector('#tp-custom-feed-list .Plugin_Product[data-entity-id="702"]')

    urls = page.evaluate("() => window.__tpSeenUrls")
    assert len(urls) == 2
    assert all('%2b' in u and '%252b' not in u for u in urls)
    assert page.evaluate("() => window.__tpHadXhrHeader") is False

    # 3 deduplicated cards; 702 flagged as double-hit; lazy images hydrated without touching data-secsrc
    assert page.locator('#tp-custom-feed-list .Plugin_Product').count() == 3
    assert page.locator('#tp-custom-feed-list .Plugin_Product[data-entity-id="702"] .tp-sighting-double').count() == 1
    assert page.locator('#tp-custom-feed-list .tp-sighting-new').count() == 3
    img_info = page.evaluate("""() => {
        const img = document.querySelector('#tp-custom-feed-list .Plugin_Product[data-entity-id="701"] img');
        return img ? { src: img.getAttribute('src'), srcset: img.getAttribute('srcset'), sec: img.getAttribute('data-secsrc'), lazy: img.classList.contains('lazyload') } : null;
    }""")
    assert img_info == {
        "src": "https://imgsrv.toppreise.ch/img/701/80",
        "srcset": "https://imgsrv.toppreise.ch/img/701/160 2x",
        "sec": "https://imgsrv.toppreise.ch/img/701/80/1",
        "lazy": False,
    }

    # Round 2: 701 unchanged (still Neu in same session), 702 dropped, 704 new; no seen separator
    page.evaluate("() => { window.__tpRound = 2; }")
    page.click('#tp-floating-refresh-btn')
    page.wait_for_selector('#tp-custom-feed-list .Plugin_Product[data-entity-id="704"]')

    assert page.locator('#tp-custom-feed-list .Plugin_Product[data-entity-id="704"] .tp-sighting-new').count() == 1
    assert page.locator('#tp-custom-feed-list .Plugin_Product[data-entity-id="702"] .tp-sighting-dropped').count() == 1
    assert page.locator('#tp-custom-feed-list .Plugin_Product[data-entity-id="701"] .tp-sighting-new').count() == 1
    assert page.locator('#tp-custom-feed-seen-sep').count() == 0
    header_text = page.locator('#tp-custom-feed-header .tp-cf-status').text_content() or ''
    assert '2 Neu' in header_text
    assert '1 Gefallen' in header_text
    assert '3 Deals' in header_text

    # Configurator: subcategory quick-search + dealer ID persist through save into URL
    page.evaluate("""() => {
        localStorage.setItem('c_cm_data_de', JSON.stringify([
            {
                id: 'c200',
                title: 'Computer & Zubehör',
                url: '/produktsuche/Computer-Zubehoer-c200',
                parentID: 'root',
                children: [
                    { id: 'c1267', title: 'Grafikkarten', url: '/produktsuche/Computer-Zubehoer/Grafikkarten-c1267', parentID: 'c200' }
                ]
            }
        ]));
    }""")
    # Header has no separate + button; it lives inside the config modal footer
    assert page.locator('#tp-cf-add-btn').count() == 0

    page.click('#tp-cf-cfg-btn')
    page.wait_for_selector('#tp-custom-feed-config-dialog[open]')
    assert page.locator('#tp-cfc-new').is_visible() is True

    # Rating checkboxes appear strongest-first: 4, 2, 3, 1
    rating_order = page.evaluate("""() => Array.from(document.querySelectorAll('#tp-custom-feed-config-dialog input[name="tp-cfc-rating"]')).map(el => el.value)""")
    assert rating_order == ['4', '2', '3', '1']

    # Advanced section starts collapsed with dynamic inline summary
    assert page.locator('.tp-cfc-advanced').get_attribute('open') is None
    adv_summary = page.locator('#tp-cfc-adv-summary').text_content() or ''
    assert 'ab Lager' in adv_summary and 'ab 2024' in adv_summary and '1 Seite' in adv_summary

    # Sync button hidden in custom mode, visible when switching to sync mode
    assert page.locator('#tp-cfc-sync-btn').is_visible() is False
    page.click('input[name="tp-cfc-catmode"][value="sync"]')
    assert page.locator('#tp-cfc-sync-btn').is_visible() is True
    page.click('input[name="tp-cfc-catmode"][value="custom"]')
    assert page.locator('#tp-cfc-sync-btn').is_visible() is False

    # Pressing Enter inside form input must NOT submit/reload page
    page.focus('#tp-cfc-name')
    page.keyboard.press('Enter')
    assert page.locator('#tp-custom-feed-config-dialog[open]').count() == 1
    assert '#tp-feed' in page.url

    page.fill('#tp-cfc-cat-search', 'Grafikkarten')
    page.wait_for_selector('.tp-cfc-cat-result-item[data-pick-id="c1267"]')
    page.click('.tp-cfc-cat-result-item[data-pick-id="c1267"]')
    assert page.locator('.tp-cfc-subcat-chip[data-subcat-id="c1267"]').count() == 1
    page.click('.tp-cfc-advanced summary')
    page.fill('#tp-cfc-dealer', 'https://www.toppreise.ch/produktsuche?cpsids=c200&sfh=pr~2%2bd~2066')
    page.evaluate("() => { window.__tpSeenUrls = []; }")
    page.click('#tp-cfc-save')
    page.wait_for_function("() => window.__tpSeenUrls.length >= 2")
    saved_urls = page.evaluate("() => window.__tpSeenUrls")
    assert all('c1267' in u and 'd~2066' in u and 'd~200' not in u for u in saved_urls)

    # Floating CTA hides /neue-toppreise threshold input, keeps unified refresh button visible on custom feed
    assert page.locator('#tp-floating-threshold-input').is_visible() is False
    assert page.locator('#tp-floating-refresh-btn').is_visible() is True

    # Pressing Escape closes and removes the configurator dialog cleanly
    page.click('#tp-cf-cfg-btn')
    page.wait_for_selector('#tp-custom-feed-config-dialog[open]')
    page.keyboard.press('Escape')
    page.wait_for_selector('#tp-custom-feed-config-dialog', state='detached')
    assert page.locator('#tp-custom-feed-config-dialog').count() == 0

    # Strict fetch vs verify split: 🔄 Feed laden never triggers pricechart verification
    page.evaluate("""() => {
        window.__tpScannedPids = [];
        window.__tpSeenUrls = [];
        const prevFetch = window.fetch;
        window.fetch = async (url, opts) => {
            if (typeof url === 'string' && url.includes('pricechart')) {
                window.__tpScannedPids.push(url);
                return { ok: true, status: 200, json: async () => [[Date.now(), 200]], text: async () => '' };
            }
            return prevFetch(url, opts);
        };
    }""")
    page.click('#tp-floating-refresh-btn')
    page.wait_for_function("() => window.__tpSeenUrls.length >= 2")
    page.wait_for_timeout(200)
    assert page.evaluate("() => window.__tpScannedPids.length") == 0

    # Visible-only header counts + (N gefiltert)
    page.evaluate("""() => {
        window.ToppreiseSuite.updateConfig('FILTER_NEG_ENABLED', true);
        window.ToppreiseSuite.updateConfig('FILTER_NEG_MODE', 'hide');
        window.ToppreiseSuite.updateConfig('NEGATIVE_TERMS', 'Beta');
    }""")
    assert page.locator('#tp-cf-stat-filtered').is_visible() is True
    assert '(1 gefiltert)' in (page.locator('#tp-cf-stat-filtered').text_content() or '')
    assert '0 Gefallen' in (page.locator('#tp-cf-stat-drop').text_content() or '')
    assert '2 Deals' in (page.locator('#tp-cf-stat-total').text_content() or '')
    # Clear filter: hidden dropped card 702 reappears
    page.evaluate("""() => {
        window.ToppreiseSuite.updateConfig('FILTER_NEG_ENABLED', false);
        window.ToppreiseSuite.updateConfig('NEGATIVE_TERMS', '');
    }""")
    assert page.locator('#tp-cf-stat-filtered').is_visible() is False
    assert '1 Gefallen' in (page.locator('#tp-cf-stat-drop').text_content() or '')
    assert '3 Deals' in (page.locator('#tp-cf-stat-total').text_content() or '')

    # Empty floating CTA click on Custom Feed does NOT fetch /produktsuche and toasts already verified;
    # verified cards display ✓ Geprüft timestamp badge
    page.evaluate("""() => {
        window.__tpSeenUrls = [];
        for (const pid of ['701', '702', '704']) {
            window.ToppreiseSuite.memoryCache.set(window.ToppreiseSuite.statsKey(pid, true), {
                tiefstpreis: 100, hoechstpreis: 400, medianPrice: 300, pointsCount: 10,
                isShippingPrice: true, time: Date.now(), timeSeries: [[Date.now() - 86400000, 300], [Date.now(), 100]]
            });
        }
        window.ToppreiseSuite.processListings();
    }""")
    page.wait_for_selector('#tp-floating-check-cta.tp-empty')
    assert page.locator('#tp-custom-feed-list .tp-sighting-verified').count() == 3
    page.click('#tp-floating-check-btn')
    assert page.evaluate("() => window.ToppreiseSuite.lastToast()") == 'Alle Deals bereits verifiziert'
    assert page.evaluate("() => window.__tpSeenUrls.length") == 0

    # Sort radio mutual exclusion: 🕒 Entdeckt and 💎 Tiefstpreis-Sortierung in filter bar
    assert page.locator('#tp-bar-chrono-btn').is_visible() is True
    page.click('#tp-bar-chrono-btn')
    sort_state = page.evaluate("() => ({ best: window.ToppreiseSuite.CONFIG.BESTPREISE_MODE_ACTIVE, offers: window.ToppreiseSuite.CONFIG.SORT_BY_OFFERS })")
    assert sort_state == {"best": False, "offers": "discovered-desc"}
    assert "tp-bestpreise-active" in (page.locator('#tp-bar-chrono-btn').get_attribute('class') or '')
    assert "tp-bestpreise-active" not in (page.locator('#tp-bar-bestpreise-btn').get_attribute('class') or '')

    page.click('#tp-bar-bestpreise-btn')
    sort_state2 = page.evaluate("() => ({ best: window.ToppreiseSuite.CONFIG.BESTPREISE_MODE_ACTIVE, offers: window.ToppreiseSuite.CONFIG.SORT_BY_OFFERS })")
    assert sort_state2 == {"best": True, "offers": "none"}
    assert "tp-bestpreise-active" in (page.locator('#tp-bar-bestpreise-btn').get_attribute('class') or '')
    assert "tp-bestpreise-active" not in (page.locator('#tp-bar-chrono-btn').get_attribute('class') or '')

    # beforeunload on #tp-feed stores reloadOnly pending marker with path, and does NOT hijack ?q= search
    pending_raw = page.evaluate("""() => {
        window.dispatchEvent(new Event('beforeunload'));
        return sessionStorage.getItem('tp_pending_custom_feed');
    }""")
    assert pending_raw is not None
    pending_info = page.evaluate("(raw) => JSON.parse(raw)", pending_raw)
    assert pending_info["reloadOnly"] is True
    assert "path" in pending_info

    # Clicking active navbar pill toggles out of #tp-feed cleanly and resets label
    page.click('#tp-nav-custom-feed')
    page.evaluate("() => window.ToppreiseSuite.handleRouteTransition()")
    assert page.locator('#tp-custom-feed-header').count() == 0
    assert page.locator('#tp-nav-custom-feed').text_content() == 'Mein Feed'
    assert not page.evaluate("() => document.documentElement.classList.contains('tp-custom-feed-active')")


def test_hides_native_price_badges_and_drops_corner_neu_pill(page: Page):
    """Toppreise's native .priceBadges ribbon is hidden on cards and .tp-deal-fresh::after
    no longer renders a floating corner Neu pill (outline pulse stays active)."""
    card_with_ribbon = _card_html(
        "909",
        "Ribbon Product",
        "99.00",
        badges='<div class="priceBadges"><span class="priceBadge topDealBadge">Top Deal</span></div>',
    )
    res = page.evaluate(
        """(html) => {
            const wrap = document.createElement('div');
            wrap.innerHTML = html;
            const card = wrap.firstElementChild;
            card.classList.add('tp-deal-fresh');
            document.body.appendChild(card);
            const badges = card.querySelector('.priceBadges');
            const defaultDisplay = getComputedStyle(badges).display;
            const afterContent = getComputedStyle(card, '::after').content;
            window.ToppreiseSuite.updateConfig('HIDE_PRICE_BADGES', false);
            const shownDisplay = getComputedStyle(badges).display;
            window.ToppreiseSuite.updateConfig('HIDE_PRICE_BADGES', true);
            return {
                badgesDisplay: defaultDisplay,
                shownDisplay,
                afterContent,
            };
        }""",
        card_with_ribbon,
    )
    assert res["badgesDisplay"] == "none"
    assert res["shownDisplay"] != "none"
    assert res["afterContent"] in ("none", "")


def test_custom_feed_alarm_bell_and_hash_links_keep_feed_mounted(page: Page):
    """Clicking imported native Preisalarm bell or bare href="#" inside #tp-custom-feed-list
    must open fetched alarm dialog with .in/.show without invoking host AbstractDialog_show
    or closing Mein Feed (#tp-feed)."""
    from pathlib import Path
    fixtures_dir = Path(__file__).parent / "fixtures"
    btn_html = (fixtures_dir / "mock_new_info_mail_button.html").read_text(encoding="utf-8")
    form_html = (fixtures_dir / "mock_new_info_mail_form.html").read_text(encoding="utf-8")

    card_797571 = _card_html(
        "797571",
        "Beats 360",
        "199.95",
        badges="",
    ).replace(
        "</div>\n        <div class=\"col\">",
        "</div>\n        <div class=\"col\">",
    )
    # Inject native Plugin_NewInfoMailButton + Wishlist + Comparison widgets inside card
    card_with_widgets = card_797571.replace(
        '<div class="priceContainer shippingPrice">',
        '<div class="Plugin_NewInfoMailButton hoverBox" data-prod-id="797571">'
        '<a href="/neue-infomail?im_nimf_pid=797571&amp;im_nimf_cks=stale" '
        'data-ajax-form-url="/plugins/infomails/NewInfoMailForm?im_nimf_pid=797571&amp;im_nimf_cks=stale" '
        'class="f_showNewInfoMailFormDialog d-inline-block" title="Preisalarm">🔔</a>'
        '</div>'
        '<div class="Plugin_AddToWishlistButtonTooltip"><a href="#" class="f_item">Wishlist</a></div>'
        '<div class="Plugin_AddToProductComparisonButton">Compare</div>'
        '<div class="priceContainer shippingPrice">',
    )

    page.evaluate("""([cardHtml, btnHtml, formHtml]) => {
        document.getElementById('mock-alarm-dialog')?.remove();
        document.body.setAttribute('data-current_url', '/produktsuche');
        document.querySelectorAll('#product-list, .standardList').forEach(el => el.classList.add('d-none'));
        if (!document.querySelector('.f_browsingListContainer')) {
            const wrap = document.createElement('div');
            wrap.className = 'f_browsingListContainer';
            const nativeList = document.createElement('div');
            nativeList.className = 'Plugin_MixedBrowsingList';
            wrap.appendChild(nativeList);
            document.body.appendChild(wrap);
        }
        window.__tpHostDialogCalls = 0;
        window.AbstractDialog_show = () => {
            window.__tpHostDialogCalls++;
            location.hash = '#native-dialog';
        };
        window.AbstractDialog_hide = () => {
            window.__tpHostDialogCalls++;
            location.hash = '';
        };
        const origFetch = window.fetch;
        window.fetch = async (url, opts) => {
            if (typeof url === 'string' && url.includes('/produktsuche')) {
                return { ok: true, status: 200, text: async () => `<span class="f_hits">1 Treffer</span>${cardHtml}` };
            }
            if (typeof url === 'string' && url.includes('/plugins/infomails/NewInfoMailButton')) {
                return { ok: true, status: 200, text: async () => btnHtml };
            }
            if (typeof url === 'string' && url.includes('/plugins/infomails/NewInfoMailForm')) {
                return { ok: true, status: 200, text: async () => formHtml };
            }
            return origFetch(url, opts);
        };
        window.ToppreiseSuite.updateConfig('CUSTOM_FEED_PROFILES', [{
            id: 'default', name: 'Test Feed', ratings: ['2'], categoryMode: 'custom',
            includeCatIds: ['c200'], pagesPerSource: 1
        }]);
        window.ToppreiseSuite.updateConfig('ALARM_ENABLED', true);
        window.ToppreiseSuite.updateConfig('ALARM_AUTO_SUBMIT', false);
        location.hash = '#tp-feed';
        window.ToppreiseSuite.handleRouteTransition();
    }""", [card_with_widgets, btn_html, form_html])

    page.wait_for_selector('#tp-custom-feed-header')
    page.click('#tp-floating-refresh-btn')
    page.wait_for_selector('#tp-custom-feed-list .Plugin_Product[data-entity-id="797571"]')

    # Wishlist & Comparison widgets are hidden in Mein Feed list
    assert page.locator('#tp-custom-feed-list .Plugin_AddToWishlistButtonTooltip').is_visible() is False
    assert page.locator('#tp-custom-feed-list .Plugin_AddToProductComparisonButton').is_visible() is False

    # Bare href="#" link click inside #tp-custom-feed-list must not exit #tp-feed
    page.evaluate("""() => {
        const a = document.createElement('a');
        a.href = '#';
        a.id = 'tp-test-hash-link';
        a.textContent = 'hash';
        document.querySelector('#tp-custom-feed-list .Plugin_Product').appendChild(a);
    }""")
    page.click('#tp-test-hash-link')
    assert '#tp-feed' in page.url
    assert page.locator('#tp-custom-feed-header').count() == 1

    # Clicking imported Preisalarm bell opens fetched dialog with .in + .show and keeps #tp-feed
    page.click('#tp-custom-feed-list .Plugin_NewInfoMailButton a.f_showNewInfoMailFormDialog')
    page.wait_for_selector('.AbstractDialog_NewInfoMailFormDialog .modal.in.show', state='visible')
    assert '#tp-feed' in page.url
    assert page.locator('#tp-custom-feed-header').count() == 1
    assert page.locator('#tp-custom-feed-list .Plugin_Product[data-entity-id="797571"]').count() == 1
    assert page.evaluate("() => window.__tpHostDialogCalls") == 0
    assert page.locator('.AbstractDialog_NewInfoMailFormDialog input#f_NewInfoMailForm_priceFrom').input_value() == '600.00'

    # Closing dialog via close button keeps #tp-feed intact and never calls AbstractDialog_hide
    page.evaluate("() => document.querySelector('.AbstractDialog_NewInfoMailFormDialog .AbstractDialog_CloseButton').click()")
    page.wait_for_selector('.AbstractDialog_NewInfoMailFormDialog', state='detached')
    assert '#tp-feed' in page.url
    assert page.locator('#tp-custom-feed-header').count() == 1
    assert page.evaluate("() => window.__tpHostDialogCalls") == 0

    # Header left bar is consolidated: no separate title span or native-search link;
    # single-profile mode shows active profile name directly inside #tp-cf-cfg-btn
    assert page.locator('#tp-cf-open-search').count() == 0
    assert page.locator('#tp-cf-title').count() == 0
    assert page.locator('#tp-cf-cfg-name').is_visible() is True
    assert 'Test Feed' in (page.locator('#tp-cf-cfg-name').text_content() or '')
    assert page.locator('#tp-cf-profile-select').is_visible() is False

    # Accidental third-party in-place hash mutation restores #tp-feed instead of closing Mein Feed
    page.evaluate("""() => {
        history.replaceState(null, '', location.pathname + location.search + '#stray-dialog');
        window.ToppreiseSuite.handleRouteTransition();
    }""")
    assert '#tp-feed' in page.url
    assert page.locator('#tp-custom-feed-header').count() == 1
    assert page.locator('#tp-custom-feed-list').count() == 1

    # Browser Back / traverse still exits Mein Feed cleanly
    page.go_back()
    page.wait_for_selector('#tp-custom-feed-header', state='detached')
    assert page.locator('#tp-custom-feed-header').count() == 0
    assert '#tp-feed' not in page.url


def test_inline_meta_footer_preserves_native_card_height(page: Page):
    """On wide horizontal list cards (.col-12.col-md > .row), .tp-card-meta-footer
    mounts sighting + single-row subline/sparkline in-flow inside existing middle-column
    space without adding padding-bottom bloat or increasing native card height."""
    page.set_viewport_size({"width": 1280, "height": 900})
    result = page.evaluate("""() => {
        document.body.setAttribute('data-current_url', '/produktsuche');
        document.querySelectorAll('#product-list, .standardList').forEach(el => el.classList.add('d-none'));
        if (!document.querySelector('.f_browsingListContainer')) {
            const wrap = document.createElement('div');
            wrap.className = 'f_browsingListContainer';
            const nativeList = document.createElement('div');
            nativeList.className = 'Plugin_MixedBrowsingList';
            wrap.appendChild(nativeList);
            document.body.appendChild(wrap);
        }
        location.hash = '#tp-feed';
        window.ToppreiseSuite.handleRouteTransition();

        const listRow = document.querySelector('#tp-custom-feed-list .row');
        listRow.innerHTML = `
          <div id="wide-list-card" class="Plugin_Product mixedBrowsingList container mixedList" data-entity-id="9001" data-link="/preisvergleich/Drohnen/ANTIGRAVITY-A1-p9001">
            <div class="row">
              <a href="/preisvergleich/Drohnen/ANTIGRAVITY-A1-p9001" class="col-auto image">
                <img src="data:image/svg+xml,%3Csvg/%3E" style="height:80px;width:80px;" alt="Drone">
              </a>
              <div class="col">
                <div class="row">
                  <div class="col-12 col-md">
                    <div class="row d-flex h-100">
                      <div class="col-12 mb-1 productNameBox">
                        <div class="product-name"><a href="/preisvergleich/Drohnen/ANTIGRAVITY-A1-p9001" class="bold">ANTIGRAVITY A1</a></div>
                      </div>
                      <div class="col-12 my-1">
                        <a href="/preisvergleich/Drohnen/ANTIGRAVITY-A1-p9001" class="product-features">FPV-Drohne • 8K • 249 g</a>
                      </div>
                    </div>
                  </div>
                  <div class="col-12 col-lg-auto priceAvailabilityContainer" style="min-height:140px; width:180px;">
                    <div class="Plugin_PriceInformation">
                      <div class="priceContainer shippingPrice">
                        <span class="currency">CHF </span>
                        <div class="Plugin_Price">365.00</div>
                        <div class="shippingText">zzgl. Versandkosten</div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        `;
        const card = document.getElementById('wide-list-card');
        const nativeHeight = card.getBoundingClientRect().height;

        window.ToppreiseSuite.memoryCache.set(window.ToppreiseSuite.statsKey('9001', true), {
            tiefstpreis: 365, hoechstpreis: 999, medianPrice: 759, pointsCount: 12,
            isShippingPrice: true, time: Date.now(),
            timeSeries: [[Date.now() - 86400000 * 30, 759], [Date.now(), 365]]
        });
        window.ToppreiseSuite.processListings();

        const afterHeight = card.getBoundingClientRect().height;
        const footer = card.querySelector('.tp-card-meta-footer');
        const subline = footer?.querySelector('.tp-card-subline-row.tp-subline-inline');
        const badgeWrap = footer?.querySelector('.tp-sighting-badge-wrap');
        const paddingBottom = parseFloat(getComputedStyle(card).paddingBottom) || 0;
        const cr = card.getBoundingClientRect();
        const fr = footer?.getBoundingClientRect();
        const pr = card.querySelector('.Plugin_Price')?.getBoundingClientRect();
        const overlapsPrice = !!(fr && pr && fr.right > pr.left + 1 && fr.left < pr.right - 1 && fr.bottom > pr.top + 1 && fr.top < pr.bottom - 1);
        return {
            nativeHeight,
            afterHeight,
            hasFooter: !!footer,
            hasInlineSubline: !!subline,
            hasBadgeWrap: !!badgeWrap,
            paddingBottom,
            insideCard: !!(fr && fr.bottom <= cr.bottom + 1.5 && fr.right <= cr.right + 1.5),
            overlapsPrice
        };
    }""")
    assert result["hasFooter"] is True
    assert result["hasInlineSubline"] is True
    assert result["hasBadgeWrap"] is True
    assert result["paddingBottom"] < 34
    assert result["afterHeight"] <= result["nativeHeight"] + 1.5
    assert result["insideCard"] is True
    assert result["overlapsPrice"] is False


def test_custom_feed_page_navigation_caches_and_exhausts(page: Page):
    """◀ / Seite N / ▶ pager navigates feed pages via o~offset, replaces DOM per page,
    caches visited pages for instant back-navigation, and applies content-visibility: auto
    without misclassifying cards as filtered."""
    card_801 = _card_html("801", "Page0 Alpha", "199.00")
    card_802 = _card_html("802", "Page0 Beta", "249.00")
    card_803 = _card_html("803", "Page1 Gamma", "149.00")

    page.evaluate(
        """([c801, c802, c803]) => {
            document.body.setAttribute('data-current_url', '/produktsuche');
            document.querySelectorAll('#product-list, .standardList').forEach(el => el.classList.add('d-none'));
            if (!document.querySelector('.f_browsingListContainer')) {
                const wrap = document.createElement('div');
                wrap.className = 'f_browsingListContainer';
                const nativeList = document.createElement('div');
                nativeList.className = 'Plugin_MixedBrowsingList';
                wrap.appendChild(nativeList);
                document.body.appendChild(wrap);
            }
            window.ToppreiseSuite.updateConfig('CUSTOM_FEED_PROFILES', [{
                id: 'default',
                name: 'Paging Feed',
                ratings: ['2'],
                categoryMode: 'custom',
                includeCatIds: ['c200'],
                pagesPerSource: 1
            }]);
            window.__tpPagingUrls = [];
            const origFetch = window.fetch;
            window.fetch = async (url, opts) => {
                if (typeof url === 'string' && url.includes('/produktsuche')) {
                    window.__tpPagingUrls.push(url);
                    const body = url.includes('%2bo~24')
                        ? `<div class="f_Plugin_Filter_Pagination_MixedBrowsingList" data-page="1"></div>${c803}`
                        : `<span class="f_hits">120 Treffer</span>${c801}${c802}`;
                    return { ok: true, status: 200, text: async () => body };
                }
                return origFetch(url, opts);
            };
            location.hash = '#tp-feed';
            window.ToppreiseSuite.handleRouteTransition();
        }""",
        [card_801, card_802, card_803],
    )

    page.wait_for_selector('#tp-floating-refresh-btn')
    page.click('#tp-floating-refresh-btn')
    page.wait_for_selector('#tp-custom-feed-list .Plugin_Product[data-entity-id="802"]')
    assert page.locator('#tp-cf-page-ind').text_content() == 'Seite 1'
    assert page.locator('#tp-cf-prev-btn').is_disabled() is True
    assert page.locator('#tp-cf-prev-bottom-btn').is_disabled() is True
    assert page.locator('#tp-cf-next-btn').is_disabled() is False
    assert page.locator('#tp-cf-next-bottom-btn').is_disabled() is False
    info_p1 = page.locator('#tp-cf-load-more-info').text_content() or ''
    assert 'Seite 1' in info_p1 and '120' in info_p1

    # content-visibility: auto is applied without making isCardFilteredOut misclassify cards
    cv_check = page.evaluate("""() => {
        const card = document.querySelector('#tp-custom-feed-list .Plugin_Product[data-entity-id="801"]');
        return {
            cv: card ? getComputedStyle(card).contentVisibility : '',
            filteredOut: card ? window.ToppreiseSuite.isCardFilteredOut(card) : null
        };
    }""")
    assert cv_check == {"cv": "auto", "filteredOut": False}

    # Click header ▶ -> fetches %2bo~24, replaces DOM with only 803 (short page -> exhausted)
    page.click('#tp-cf-next-btn')
    page.wait_for_selector('#tp-custom-feed-list .Plugin_Product[data-entity-id="803"]')
    assert page.locator('#tp-custom-feed-list .Plugin_Product').count() == 1
    assert page.locator('#tp-cf-page-ind').text_content() == 'Seite 2'
    assert page.locator('#tp-cf-prev-btn').is_disabled() is False
    assert page.locator('#tp-cf-next-btn').is_disabled() is True
    assert page.locator('#tp-cf-next-bottom-btn').is_disabled() is True
    assert 'Alle Seiten erreicht' in (page.locator('#tp-cf-load-more-info').text_content() or '')
    urls = page.evaluate("() => window.__tpPagingUrls")
    assert len(urls) == 2 and '%2bo~24' in urls[1] and 'p=1' not in urls[1]

    # Click header ◀ -> instant session cache hit (still only 2 total fetches), restores 801 + 802
    page.click('#tp-cf-prev-btn')
    page.wait_for_selector('#tp-custom-feed-list .Plugin_Product[data-entity-id="801"]')
    assert page.locator('#tp-custom-feed-list .Plugin_Product').count() == 2
    assert page.locator('#tp-cf-page-ind').text_content() == 'Seite 1'
    assert page.locator('#tp-cf-prev-btn').is_disabled() is True
    assert page.locator('#tp-cf-next-btn').is_disabled() is False
    assert page.evaluate("() => window.__tpPagingUrls.length") == 2


def test_category_grouping_toggle_collapse_and_restore(page: Page):
    """📂 Kategorien groups cards by Root Category ordered by hottest deal, keeps 💎 sort
    orthogonally active, supports collapsing groups via .tp-cat-collapsed, renders
    subcategory pills, and restores flat list cleanly when toggled off."""
    page.evaluate("""() => {
        document.body.setAttribute('data-current_url', '/produktsuche');
        document.querySelectorAll('#product-list, .standardList').forEach(el => el.classList.add('d-none'));
        if (!document.querySelector('.f_browsingListContainer')) {
            const wrap = document.createElement('div');
            wrap.className = 'f_browsingListContainer';
            const nativeList = document.createElement('div');
            nativeList.className = 'Plugin_MixedBrowsingList';
            wrap.appendChild(nativeList);
            document.body.appendChild(wrap);
        }
        localStorage.setItem('c_cm_data_de', JSON.stringify([
            { id: 'c1316', parentID: 'root', title: 'Foto & Video', url: '/produktsuche/Foto-Video-c1316',
              children: [{ id: 'c2901', parentID: 'c1316', title: 'Drohnen', url: '/produktsuche/Drohnen-c2901' }] },
            { id: 'c653', parentID: 'root', title: 'HiFi & Audio', url: '/produktsuche/HiFi-Audio-c653',
              children: [{ id: 'c3308', parentID: 'c653', title: 'Kopfhörer', url: '/produktsuche/Kopfhoerer-c3308' }] }
        ]));
        location.hash = '#tp-feed';
        window.ToppreiseSuite.handleRouteTransition();
    }""")
    page.wait_for_selector('#tp-custom-feed-list .tp-cf-empty')
    page.evaluate("""() => {
        const row = document.querySelector('#tp-custom-feed-list .row');
        row.innerHTML = `
          <div class="Plugin_Product mixedBrowsingList container" data-entity-id="9101" data-link="/preisvergleich/Kopfhoerer/Beats-p9101">
            <div class="product-name"><a href="/preisvergleich/Kopfhoerer/Beats-p9101">Beats</a></div>
            <div class="priceContainer shippingPrice"><span class="currency">CHF </span><div class="Plugin_Price">200.00</div></div>
          </div>
          <div class="Plugin_Product mixedBrowsingList container" data-entity-id="9102" data-link="/preisvergleich/Drohnen/Antigravity-p9102">
            <div class="product-name"><a href="/preisvergleich/Drohnen/Antigravity-p9102">Antigravity</a></div>
            <div class="priceContainer shippingPrice"><span class="currency">CHF </span><div class="Plugin_Price">300.00</div></div>
          </div>
        `;
        // 9102 (Foto & Video) has stronger discount (-50%) than 9101 (HiFi & Audio, -20%)
        window.ToppreiseSuite.memoryCache.set(window.ToppreiseSuite.statsKey('9101', true), {
            tiefstpreis: 200, hoechstpreis: 260, medianPrice: 250, pointsCount: 10,
            isShippingPrice: true, time: Date.now(), timeSeries: [[Date.now() - 86400000, 250], [Date.now(), 200]]
        });
        window.ToppreiseSuite.memoryCache.set(window.ToppreiseSuite.statsKey('9102', true), {
            tiefstpreis: 300, hoechstpreis: 650, medianPrice: 600, pointsCount: 10,
            isShippingPrice: true, time: Date.now(), timeSeries: [[Date.now() - 86400000, 600], [Date.now(), 300]]
        });
        window.ToppreiseSuite.updateConfig('BESTPREISE_MODE_ACTIVE', true);
        window.ToppreiseSuite.processListings();
    }""")

    page.wait_for_selector('#tp-bar-cat-group-btn')
    assert page.locator('#tp-bar-cat-group-btn').is_visible() is True
    # Subcategory pills are rendered on Mein Feed cards
    assert page.locator('#tp-custom-feed-list .tp-cat-subcat-pill').count() == 2

    # Toggle 📂 Kategorien ON (💎 stays active orthogonally)
    page.click('#tp-bar-cat-group-btn')
    page.wait_for_selector('.tp-cat-group-header')
    assert page.locator('#tp-bar-bestpreise-btn').evaluate("el => el.classList.contains('tp-bestpreise-active')") is True
    headers = page.locator('.tp-cat-group-header').all_text_contents()
    assert len(headers) == 2
    assert 'Foto & Video (1)' in headers[0]
    assert 'HiFi & Audio (1)' in headers[1]

    # Collapse first group -> its card gets .tp-cat-collapsed (not .tp-filtered)
    page.locator('.tp-cat-group-header').nth(0).click()
    assert page.locator('.Plugin_Product[data-entity-id="9102"].tp-cat-collapsed').count() == 1
    assert page.locator('.Plugin_Product[data-entity-id="9102"].tp-filtered').count() == 0

    # Toggle 📂 Kategorien OFF -> headers removed & cards uncollapsed
    page.click('#tp-bar-cat-group-btn')
    assert page.locator('.tp-cat-group-header').count() == 0
    assert page.locator('.tp-cat-collapsed').count() == 0


def test_custom_feed_windowed_pool_ranks_and_verifies_off_window_deals(page: Page):
    """Feeds exceeding CUSTOM_FEED_RENDER_WINDOW (60) mount only top 60 DOM cards,
    report full-pool counts, promote hot off-window deals to #1, and expand on demand."""
    cards_html = "".join(
        _card_html(str(2000 + i), f"Pool Item {i}", "200.00")
        for i in range(120)
    )
    page.evaluate(
        """(cardsHtml) => {
            document.body.setAttribute('data-current_url', '/produktsuche');
            document.body.classList.add('showshippingprice');
            document.querySelectorAll('#product-list, .standardList').forEach(el => el.classList.add('d-none'));
            if (!document.querySelector('.f_browsingListContainer')) {
                const wrap = document.createElement('div');
                wrap.className = 'f_browsingListContainer';
                const nativeList = document.createElement('div');
                nativeList.className = 'Plugin_MixedBrowsingList';
                wrap.appendChild(nativeList);
                document.body.appendChild(wrap);
            }
            // Seed item #110 (pid 2110) as a verified -50% deal
            window.ToppreiseSuite.memoryCache.set(window.ToppreiseSuite.statsKey('2110', true), {
                tiefstpreis: 200, hoechstpreis: 450, medianPrice: 400, pointsCount: 10,
                isShippingPrice: true, time: Date.now(),
                timeSeries: [[Date.now() - 86400000 * 10, 400], [Date.now(), 200]]
            });
            window.ToppreiseSuite.updateConfig('BESTPREISE_MODE_ACTIVE', true);
            window.ToppreiseSuite.updateConfig('CUSTOM_FEED_PROFILES', [{
                id: 'default', name: 'Large Feed', ratings: ['2'], categoryMode: 'custom',
                includeCatIds: ['c200'], pagesPerSource: 1
            }]);
            const origFetch = window.fetch;
            window.fetch = async (url, opts) => {
                if (typeof url === 'string' && url.includes('/produktsuche')) {
                    return { ok: true, status: 200, text: async () => `<span class="f_hits">120 Treffer</span>${cardsHtml}` };
                }
                return origFetch(url, opts);
            };
            location.hash = '#tp-feed';
            window.ToppreiseSuite.handleRouteTransition();
        }""",
        cards_html,
    )
    page.wait_for_selector('#tp-floating-refresh-btn')
    page.click('#tp-floating-refresh-btn')
    page.wait_for_selector('#tp-custom-feed-list .Plugin_Product[data-entity-id="2110"]')

    # Only 60 cards mounted in DOM, while header + CTA reflect all 120 items
    assert page.locator('#tp-custom-feed-list .Plugin_Product').count() == 60
    assert '120 Deals' in (page.locator('#tp-cf-stat-total').text_content() or '')
    assert '119 verifizieren' in (page.locator('#tp-floating-check-btn').text_content() or '')
    # Off-window hot deal #110 (pid 2110) was promoted to #1 in the rendered window
    first_pid = page.locator('#tp-custom-feed-list .Plugin_Product').first.get_attribute('data-entity-id')
    assert first_pid == '2110'
    # Manual reveal only: no scroll auto-reveal sentinel, bar stays stable on scroll
    assert page.locator('#tp-cf-window-sentinel').count() == 0
    assert page.locator('#tp-cf-show-more-btn').is_visible() is True
    page.locator('#tp-cf-load-more-bar').scroll_into_view_if_needed()
    page.wait_for_timeout(150)
    assert page.locator('#tp-custom-feed-list .Plugin_Product').count() == 60
    assert page.locator('#tp-cf-show-more-btn').is_visible() is True
    page.click('#tp-cf-show-more-btn')
    assert page.locator('#tp-custom-feed-list .Plugin_Product').count() == 120
    assert page.locator('#tp-cf-window-actions').is_visible() is False


def test_custom_feed_on_demand_more_per_category(page: Page):
    """On-demand category load more renders in expanded group footer (hidden when collapsed),
    appends deals without wiping existing cards, disables cleanly once exhausted,
    and supports contextual undo both in group footer and interactive toast."""
    card_foto_1 = _card_html("3001", "Drone One", "299.00").replace("/Smartphones/", "/Drohnen/")
    card_hifi_1 = _card_html("3002", "Headset One", "149.00").replace("/Smartphones/", "/Kopfhoerer/")
    card_hifi_2 = _card_html("3003", "Headset Two", "129.00").replace("/Smartphones/", "/Kopfhoerer/")
    card_foto_2 = _card_html("3004", "Drone Two", "259.00").replace("/Smartphones/", "/Drohnen/")

    page.evaluate(
        """([f1, h1, h2, f2]) => {
            document.body.setAttribute('data-current_url', '/produktsuche');
            document.querySelectorAll('#product-list, .standardList').forEach(el => el.classList.add('d-none'));
            if (!document.querySelector('.f_browsingListContainer')) {
                const wrap = document.createElement('div');
                wrap.className = 'f_browsingListContainer';
                const nativeList = document.createElement('div');
                nativeList.className = 'Plugin_MixedBrowsingList';
                wrap.appendChild(nativeList);
                document.body.appendChild(wrap);
            }
            localStorage.setItem('c_cm_data_de', JSON.stringify([
                { id: 'c1316', parentID: 'root', title: 'Foto & Video', url: '/produktsuche/Foto-Video-c1316',
                  children: [{ id: 'c2901', parentID: 'c1316', title: 'Drohnen', url: '/produktsuche/Drohnen-c2901' }] },
                { id: 'c653', parentID: 'root', title: 'HiFi & Audio', url: '/produktsuche/HiFi-Audio-c653',
                  children: [{ id: 'c3308', parentID: 'c653', title: 'Kopfhörer', url: '/produktsuche/Kopfhoerer-c3308' }] }
            ]));
            window.ToppreiseSuite.updateConfig('CUSTOM_FEED_PROFILES', [{
                id: 'default', name: 'OnDemand Feed', ratings: ['2'], categoryMode: 'custom',
                includeCatIds: ['c1316', 'c653'], pagesPerSource: 1
            }]);
            window.__tpMoreUrls = [];
            const origFetch = window.fetch;
            window.fetch = async (url, opts) => {
                if (typeof url === 'string' && url.includes('/produktsuche')) {
                    window.__tpMoreUrls.push(url);
                    if (url.includes('cpsids=c653&')) {
                        // Category-specific fetch returns duplicate h1 + new h2 (2 hits -> exhausted after page 0)
                        return { ok: true, status: 200, text: async () => `<span class="f_hits">2 Treffer</span>${h1}${h2}` };
                    }
                    if (url.includes('%2bo~24')) {
                        // Global end-of-feed + Mehr returns new f2 (short page -> exhausted)
                        return { ok: true, status: 200, text: async () => `<div class="f_Plugin_Filter_Pagination_MixedBrowsingList" data-page="1"></div>${f2}` };
                    }
                    return { ok: true, status: 200, text: async () => `<span class="f_hits">80 Treffer</span>${f1}${h1}` };
                }
                return origFetch(url, opts);
            };
            location.hash = '#tp-feed';
            window.ToppreiseSuite.handleRouteTransition();
            window.ToppreiseSuite.updateConfig('CATEGORY_GROUP_ACTIVE', true);
        }""",
        [card_foto_1, card_hifi_1, card_hifi_2, card_foto_2],
    )

    page.wait_for_selector('#tp-floating-refresh-btn')
    page.click('#tp-floating-refresh-btn')
    page.wait_for_selector('.tp-cat-group-footer[data-tp-cat-footer="c653"] .tp-cat-group-more[data-tp-cat-more="c653"]')

    assert page.locator('#tp-custom-feed-list .Plugin_Product').count() == 2
    assert page.locator('#tp-cf-append-more-btn').count() == 0
    assert page.locator('#tp-cf-undo-btn').count() == 0
    assert page.locator('.tp-cat-group-header .tp-cat-group-more').count() == 0
    assert page.locator('.tp-cat-group-more[data-tp-cat-more="c653"]').text_content() == 'Weitere Deals in „HiFi & Audio“ laden'
    assert '2 verifizieren' in (page.locator('#tp-floating-check-btn').text_content() or '')

    # Collapsing HiFi & Audio removes its group footer; expanding restores it
    page.locator('.tp-cat-group-header[data-tp-cat-root="c653"] .tp-cat-group-toggle').click()
    assert page.locator('.Plugin_Product[data-entity-id="3002"].tp-cat-collapsed').count() == 1
    assert page.locator('.tp-cat-group-footer[data-tp-cat-footer="c653"]').count() == 0
    page.locator('.tp-cat-group-header[data-tp-cat-root="c653"] .tp-cat-group-toggle').click()
    assert page.locator('.tp-cat-group-footer[data-tp-cat-footer="c653"]').count() == 1

    # Click group footer load-more -> appends 3003 and disables cleanly
    page.click('.tp-cat-group-more[data-tp-cat-more="c653"]')
    page.wait_for_selector('#tp-custom-feed-list .Plugin_Product[data-entity-id="3003"]')
    assert page.locator('#tp-custom-feed-list .Plugin_Product').count() == 3
    assert page.locator('.Plugin_Product[data-entity-id="3002"].tp-cat-collapsed').count() == 0
    assert page.locator('.tp-cat-group-more[data-tp-cat-more="c653"]').is_disabled() is True
    assert page.locator('.tp-cat-group-more[data-tp-cat-more="c653"]').text_content() == 'Alle Deals in „HiFi & Audio“ geladen'
    assert 'HiFi & Audio (2)' in (page.locator('.tp-cat-group-header[data-tp-cat-root="c653"] .tp-cat-group-toggle').text_content() or '')
    assert '3 verifizieren' in (page.locator('#tp-floating-check-btn').text_content() or '')

    # Contextual undo appears in group footer; clicking rolls back 3003 and CTA count
    assert page.locator('.tp-cat-group-undo[data-tp-cat-undo="c653"]').is_visible() is True
    page.click('.tp-cat-group-undo[data-tp-cat-undo="c653"]')
    assert page.locator('#tp-custom-feed-list .Plugin_Product').count() == 2
    assert page.locator('#tp-custom-feed-list .Plugin_Product[data-entity-id="3003"]').count() == 0
    assert page.locator('.tp-cat-group-more[data-tp-cat-more="c653"]').is_disabled() is False
    assert page.locator('.tp-cat-group-more[data-tp-cat-more="c653"]').text_content() == 'Weitere Deals in „HiFi & Audio“ laden'
    assert page.locator('.tp-cat-group-undo[data-tp-cat-undo="c653"]').is_visible() is False
    assert '2 verifizieren' in (page.locator('#tp-floating-check-btn').text_content() or '')

    # Re-fetch category -> click interactive toast undo button
    page.click('.tp-cat-group-more[data-tp-cat-more="c653"]')
    page.wait_for_selector('#tp-custom-feed-list .Plugin_Product[data-entity-id="3003"]')
    page.evaluate("""() => {
        const root = document.getElementById('tp-root')?.shadowRoot;
        const btn = root?.querySelector('.tp-toast-action');
        if (btn) btn.click();
    }""")
    page.wait_for_function("() => document.querySelectorAll('#tp-custom-feed-list .Plugin_Product').length === 2")

    urls = page.evaluate("() => window.__tpMoreUrls")
    assert len(urls) == 3
    assert 'cpsids=c653&' in urls[1] and '%2bo~' not in urls[1]
    assert 'cpsids=c653&' in urls[2] and '%2bo~' not in urls[2]


def test_custom_feed_undo_across_window_boundary_remounts_all_items(page: Page):
    """Crossing <=60 -> >60 (windowed with evicted cards) -> Undo back to <=60 re-mounts all original cards."""
    initial_cards = "".join(_card_html(str(4000 + i), f"Init Item {i}", "200.00").replace("/Smartphones/", "/Drohnen/") for i in range(55))
    extra_cards = "".join(_card_html(str(5000 + i), f"Extra Item {i}", "150.00").replace("/Smartphones/", "/Drohnen/") for i in range(35))

    page.evaluate(
        """([initHtml, extraHtml]) => {
            document.body.setAttribute('data-current_url', '/produktsuche');
            document.querySelectorAll('#product-list, .standardList').forEach(el => el.classList.add('d-none'));
            if (!document.querySelector('.f_browsingListContainer')) {
                const wrap = document.createElement('div');
                wrap.className = 'f_browsingListContainer';
                const nativeList = document.createElement('div');
                nativeList.className = 'Plugin_MixedBrowsingList';
                wrap.appendChild(nativeList);
                document.body.appendChild(wrap);
            }
            localStorage.setItem('c_cm_data_de', JSON.stringify([
                { id: 'c1316', parentID: 'root', title: 'Foto & Video', url: '/produktsuche/Foto-Video-c1316',
                  children: [{ id: 'c2901', parentID: 'c1316', title: 'Drohnen', url: '/produktsuche/Drohnen-c2901' }] }
            ]));
            window.ToppreiseSuite.updateConfig('CUSTOM_FEED_PROFILES', [{
                id: 'default', name: 'Boundary Feed', ratings: ['2'], categoryMode: 'custom',
                includeCatIds: ['c1316'], pagesPerSource: 1
            }]);
            const origFetch = window.fetch;
            window.fetch = async (url, opts) => {
                if (typeof url === 'string' && url.includes('/produktsuche')) {
                    const body = url.includes('%2bo~24')
                        ? `<span class="f_hits">35 Treffer</span>${extraHtml}`
                        : `<span class="f_hits">100 Treffer</span>${initHtml}`;
                    return { ok: true, status: 200, text: async () => body };
                }
                return origFetch(url, opts);
            };
            location.hash = '#tp-feed';
            window.ToppreiseSuite.handleRouteTransition();
            window.ToppreiseSuite.updateConfig('CATEGORY_GROUP_ACTIVE', true);
        }""",
        [initial_cards, extra_cards],
    )

    page.wait_for_selector('#tp-floating-refresh-btn')
    page.click('#tp-floating-refresh-btn')
    page.wait_for_selector('#tp-custom-feed-list .Plugin_Product[data-entity-id="4054"]')
    assert page.locator('#tp-custom-feed-list .Plugin_Product').count() == 55

    page.click('.tp-cat-group-more[data-tp-cat-more="c1316"]')
    page.wait_for_selector('.tp-cat-group-undo[data-tp-cat-undo="c1316"]')
    assert page.locator('#tp-custom-feed-list .Plugin_Product').count() >= 60

    # Undo back to 55 items (<= 60): all 55 original cards must be present in DOM
    page.click('.tp-cat-group-undo[data-tp-cat-undo="c1316"]')
    assert page.locator('#tp-custom-feed-list .Plugin_Product').count() == 55
    assert page.locator('#tp-custom-feed-list .Plugin_Product[data-entity-id="4054"]').count() == 1
    assert page.locator('#tp-custom-feed-list .Plugin_Product[data-entity-id="5000"]').count() == 0


def test_custom_feed_window_order_frozen_during_batch_scan(page: Page):
    """Mid-scan, a newly verified off-window hot deal must NOT be promoted into
    the window (syncCustomFeedWindow re-rank is deferred); the final pass after
    scan completion sorts once and promotes it to #1."""
    import json as _json
    import time as _time

    requested_pids = []

    def handle_pricechart(route):
        post_data = route.request.post_data or ''
        url = route.request.url
        if '2064' in post_data or 'p_pc_pid=2064' in url:
            requested_pids.append('2064')
            _time.sleep(3)
            _now = int(_time.time() * 1000)
            if route.request.method == 'POST':
                # Declining 400 -> 200 series: median ~400 keeps 2064 a strong
                # deal after the fetch lands (flat 200 would score ~0%).
                series = [[_now - (9 - i) * 86400 * 1000, 400.00] for i in range(9)] + [[_now, 200.00]]
                route.fulfill(status=200, headers={'access-control-allow-origin': '*'},
                              content_type='application/json', body=_json.dumps([series, series]))
            else:
                route.fulfill(status=200, headers={'access-control-allow-origin': '*'},
                              content_type='text/html',
                              body='<div class="PriceChartLegend"><div class="col-4"><div class="title">Tiefstpreis</div><div class="Plugin_Price">200.00</div></div><div class="col-4"><div class="title">Höchstpreis</div><div class="Plugin_Price">450.00</div></div></div>')
            return
        route.fulfill(status=404, headers={'access-control-allow-origin': '*'}, body='Not Found')

    page.route('**/plugins/product/pricechart*', handle_pricechart)

    cards_html = "".join(
        _card_html(str(2000 + i), f"Pool Item {i}", "200.00")
        for i in range(65)
    )
    page.evaluate(
        """(cardsHtml) => {
            document.body.setAttribute('data-current_url', '/produktsuche');
            document.body.classList.add('showshippingprice');
            document.querySelectorAll('#product-list, .standardList').forEach(el => el.classList.add('d-none'));
            if (!document.querySelector('.f_browsingListContainer')) {
                const wrap = document.createElement('div');
                wrap.className = 'f_browsingListContainer';
                const nativeList = document.createElement('div');
                nativeList.className = 'Plugin_MixedBrowsingList';
                wrap.appendChild(nativeList);
                document.body.appendChild(wrap);
            }
            // 2000-2063 already verified as weak at-low deals (tier 2, tiny
            // margin over median); only off-window 2064 is unchecked (tier 1,
            // hence ranked last and the single scan target).
            for (let i = 0; i < 64; i++) {
                window.ToppreiseSuite.memoryCache.set(window.ToppreiseSuite.statsKey(String(2000 + i), true), {
                    tiefstpreis: 200, hoechstpreis: 450, medianPrice: 205, pointsCount: 10,
                    isShippingPrice: true, time: Date.now(),
                    timeSeries: [[Date.now() - 86400000 * 10, 205], [Date.now(), 200]]
                });
            }
            window.ToppreiseSuite.updateConfig('BESTPREISE_MODE_ACTIVE', true);
            window.ToppreiseSuite.updateConfig('CUSTOM_FEED_PROFILES', [{
                id: 'default', name: 'Freeze Feed', ratings: ['2'], categoryMode: 'custom',
                includeCatIds: ['c200'], pagesPerSource: 1
            }]);
            const origFetch = window.fetch;
            window.fetch = async (url, opts) => {
                if (typeof url === 'string' && url.includes('/produktsuche')) {
                    return { ok: true, status: 200, text: async () => `<span class="f_hits">65 Treffer</span>${cardsHtml}` };
                }
                return origFetch(url, opts);
            };
            location.hash = '#tp-feed';
            window.ToppreiseSuite.handleRouteTransition();
        }""",
        cards_html,
    )
    page.wait_for_selector('#tp-floating-refresh-btn')
    page.click('#tp-floating-refresh-btn')
    page.wait_for_selector('#tp-custom-feed-list .Plugin_Product[data-entity-id="2000"]')

    assert page.locator('#tp-custom-feed-list .Plugin_Product').count() == 60
    first_pid = page.locator('#tp-custom-feed-list .Plugin_Product').first.get_attribute('data-entity-id')
    assert first_pid == '2000'
    assert page.locator('#tp-custom-feed-list .Plugin_Product[data-entity-id="2064"]').count() == 0
    assert '1 verifizieren' in (page.locator('#tp-floating-check-btn').text_content() or '')

    # Start the batch scan; wait until the (delayed) fetch for 2064 is in flight.
    page.click('#tp-floating-check-btn')
    page.wait_for_function("() => (document.getElementById('tp-floating-check-main')?.textContent || '').includes('Verifiziere')", timeout=10000)
    page.wait_for_function("() => document.querySelector('#tp-custom-feed-list .Plugin_Product[data-entity-id=\"2000\"]') !== null")
    for _ in range(100):
        if requested_pids:
            break
        page.wait_for_timeout(50)
    assert requested_pids == ['2064']

    # 2064 lands in cache as a verified deal mid-scan -> a re-rank now would
    # promote it into the window at #1. The order must stay frozen instead.
    page.evaluate("""() => {
        window.ToppreiseSuite.memoryCache.set(window.ToppreiseSuite.statsKey('2064', true), {
            tiefstpreis: 200, hoechstpreis: 450, medianPrice: 400, pointsCount: 10,
            isShippingPrice: true, time: Date.now(),
            timeSeries: [[Date.now() - 86400000 * 10, 400], [Date.now(), 200]]
        });
        window.ToppreiseSuite.processListings();
    }""")
    assert page.locator('#tp-custom-feed-list .Plugin_Product').count() == 60
    assert page.locator('#tp-custom-feed-list .Plugin_Product').first.get_attribute('data-entity-id') == '2000'
    assert page.locator('#tp-custom-feed-list .Plugin_Product[data-entity-id="2064"]').count() == 0

    # After completion the final pass sorts once: 2064 promoted to #1.
    page.wait_for_function(
        "() => document.querySelector('#tp-custom-feed-list .Plugin_Product')?.dataset?.entityId === '2064'",
        timeout=20000,
    )
    assert page.locator('#tp-custom-feed-list .Plugin_Product').count() == 60


def test_custom_feed_empty_cta_and_cancel_refresh(page: Page):
    """Empty Mein Feed exposes inline Feed laden button + dimmed Floating CTA;
    clicking dimmed 0 verifizieren triggers refresh and clicking mid-refresh cancels."""
    card_1 = _card_html("6101", "Verified Gadget", "199.00")
    card_2 = _card_html("6102", "Fresh Gadget", "149.00")
    page.evaluate(
        """([c1, c2]) => {
            document.body.setAttribute('data-current_url', '/produktsuche');
            document.body.classList.add('showshippingprice');
            document.querySelectorAll('#product-list, .standardList').forEach(el => el.classList.add('d-none'));
            if (!document.querySelector('.f_browsingListContainer')) {
                const wrap = document.createElement('div');
                wrap.className = 'f_browsingListContainer';
                const nativeList = document.createElement('div');
                nativeList.className = 'Plugin_MixedBrowsingList';
                wrap.appendChild(nativeList);
                document.body.appendChild(wrap);
            }
            window.ToppreiseSuite.memoryCache.set(window.ToppreiseSuite.statsKey('6101', true), {
                tiefstpreis: 199, hoechstpreis: 300, medianPrice: 250, pointsCount: 10,
                isShippingPrice: true, time: Date.now(),
                timeSeries: [[Date.now() - 86400000 * 10, 250], [Date.now(), 199]]
            });
            window.ToppreiseSuite.updateConfig('CUSTOM_FEED_PROFILES', [{
                id: 'default', name: 'CTA Unified Feed', ratings: ['2'], categoryMode: 'custom',
                includeCatIds: ['c200'], pagesPerSource: 1
            }]);
            window.__tpFetchCount = 0;
            window.__tpHoldFetch = false;
            window.__tpAborted = false;
            const origFetch = window.fetch;
            window.fetch = (url, opts) => {
                if (typeof url === 'string' && url.includes('/produktsuche')) {
                    window.__tpFetchCount++;
                    if (window.__tpHoldFetch) {
                        return new Promise((_, reject) => {
                            opts?.signal?.addEventListener('abort', () => {
                                window.__tpAborted = true;
                                reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
                            });
                        });
                    }
                    const html = window.__tpFetchCount === 1 ? c1 : `${c1}${c2}`;
                    return Promise.resolve({ ok: true, status: 200, text: async () => `<span class="f_hits">2 Treffer</span>${html}` });
                }
                return origFetch(url, opts);
            };
            location.hash = '#tp-feed';
            window.ToppreiseSuite.handleRouteTransition();
        }""",
        [card_1, card_2],
    )

    # First visit (0 cards): inline empty-state button + Floating CTA both visible
    page.wait_for_selector('#tp-cf-empty-load-btn')
    assert page.locator('#tp-floating-check-cta').is_visible() is True
    assert page.locator('#tp-floating-refresh-btn').is_visible() is True
    assert page.locator('#tp-cf-refresh-btn').count() == 0

    # Inline empty-state button loads Round 1 (single already-verified card -> 0 verifizieren)
    page.click('#tp-cf-empty-load-btn')
    page.wait_for_selector('#tp-custom-feed-list .Plugin_Product[data-entity-id="6101"]')
    assert '0 verifizieren' in (page.locator('#tp-floating-check-btn').text_content() or '')

    # Clicking dimmed 0 verifizieren triggers feed refresh (loads 6102)
    page.click('#tp-floating-check-btn')
    page.wait_for_selector('#tp-custom-feed-list .Plugin_Product[data-entity-id="6102"]')
    assert page.evaluate("() => window.__tpFetchCount") == 2

    # Mid-refresh state shows Lade Feed + clicking main pill cancels
    page.evaluate("() => { window.__tpHoldFetch = true; }")
    page.click('#tp-floating-refresh-btn')
    page.wait_for_function("() => document.getElementById('tp-floating-check-cta')?.classList.contains('tp-refreshing')")
    assert 'Lade Feed' in (page.locator('#tp-floating-check-main').text_content() or '')
    assert page.locator('#tp-floating-refresh-btn').is_disabled() is True

    page.click('#tp-floating-check-btn')
    page.wait_for_function("() => !document.getElementById('tp-floating-check-cta')?.classList.contains('tp-refreshing')")
    assert page.evaluate("() => window.__tpAborted") is True


def test_custom_feed_dealer_picker_dropdown_and_sync(page: Page):
    """Händler picker loads full seeded catalog (700+ shops across 0-9 and A-Z) with zero
    network calls, harvests .Plugin_DealerFilter favorites/hits, handles Escape without
    closing modal, persists multi-select chips into d~id1.id2 URLs, and crawls /shops?p=1."""
    card_1 = _card_html("7201", "Brack Voucher Item", "129.00")
    page.evaluate(
        """(c1) => {
            document.body.setAttribute('data-current_url', '/produktsuche');
            document.querySelectorAll('#product-list, .standardList').forEach(el => el.classList.add('d-none'));
            if (!document.querySelector('.f_browsingListContainer')) {
                const wrap = document.createElement('div');
                wrap.className = 'f_browsingListContainer';
                const nativeList = document.createElement('div');
                nativeList.className = 'Plugin_MixedBrowsingList';
                wrap.appendChild(nativeList);
                document.body.appendChild(wrap);
            }
            document.getElementById('tp-test-dealer-filter')?.remove();
            const df = document.createElement('div');
            df.id = 'tp-test-dealer-filter';
            df.className = 'Plugin_DealerFilter f_Plugin_Filter_DealerFilter';
            df.setAttribute('data-favoriteshopids', '680');
            df.innerHTML = `
              <div class="f_item" data-search="BRACK.CH AG"><input type="checkbox" value="4"><label>BRACK.CH AG <span class="hits">504</span></label></div>
              <div class="f_item" data-search="digitec"><input type="checkbox" value="757"><label>digitec <span class="hits">1133</span></label></div>
              <div class="f_item" data-search="Galaxus"><input type="checkbox" value="680"><label>Galaxus <span class="hits">900</span></label></div>
            `;
            document.body.appendChild(df);
            localStorage.removeItem('tp_dealer_catalog_v1');
            window.ToppreiseSuite.updateConfig('CUSTOM_FEED_PROFILES', [{
                id: 'default', name: 'Voucher Feed', ratings: ['2'], categoryMode: 'custom',
                includeCatIds: ['c200'], pagesPerSource: 1, dealerId: ''
            }]);
            window.__tpDealerUrls = [];
            window.__tpShopsVisited = [];
            const origFetch = window.fetch;
            window.fetch = async (url, opts) => {
                if (typeof url === 'string' && url.includes('/shops?p=1')) {
                    window.__tpShopsVisited.push(url);
                    return {
                        ok: true, status: 200,
                        text: async () => '<a href="/shops/NicheShop-s98765" class="bold">NicheShop</a>'
                    };
                }
                if (typeof url === 'string' && url.includes('/shops')) {
                    window.__tpShopsVisited.push(url);
                    return {
                        ok: true, status: 200,
                        text: async () => '<a href="/shops/BRACK-CH-AG-s4" class="bold">BRACK.CH AG</a><div class="Plugin_Filter_Pagination_ShopList"><a class="f_pagination" data-page="0">1</a><select class="f_native"><option value="1">2</option></select></div>'
                    };
                }
                if (typeof url === 'string' && url.includes('/produktsuche')) {
                    window.__tpDealerUrls.push(url);
                    return { ok: true, status: 200, text: async () => `<span class="f_hits">1 Treffer</span>${c1}` };
                }
                return origFetch(url, opts);
            };
            location.hash = '#tp-feed';
            window.ToppreiseSuite.handleRouteTransition();
        }""",
        card_1,
    )

    page.click('#tp-cf-cfg-btn')
    page.wait_for_selector('#tp-custom-feed-config-dialog[open]')
    page.click('.tp-cfc-advanced summary')

    # Focus opens dropdown instantly with 700+ seeded dealers, ZERO network calls, favorite pinned first
    page.focus('#tp-cfc-dealer')
    page.wait_for_selector('#tp-cfc-dealer-results .tp-cfc-dealer-item')
    assert page.locator('#tp-cfc-dealer-results .tp-cfc-dealer-item').count() >= 700
    assert page.evaluate("() => window.__tpShopsVisited.length") == 0
    assert 'Händler' in (page.locator('#tp-cfc-dealer-results .tp-cfc-dealer-foot').text_content() or '')
    first_text = page.locator('#tp-cfc-dealer-results .tp-cfc-dealer-item').first.text_content() or ''
    assert 'Galaxus' in first_text and '★' in first_text

    # Sticky A-Z navigation filters directly to letter D (includes digitec) and toggles back to Alle
    page.click('#tp-cfc-dealer-results [data-dealer-letter="D"]')
    assert 'digitec' in (page.locator('#tp-cfc-dealer-results .tp-cfc-dealer-list').text_content() or '')
    assert 'in „D“' in (page.locator('#tp-cfc-dealer-results .tp-cfc-dealer-foot').text_content() or '')
    page.click('#tp-cfc-dealer-results [data-dealer-letter=""]')
    assert page.locator('#tp-cfc-dealer-results .tp-cfc-dealer-item').count() >= 700

    # Escape closes the dropdown first without closing the modal
    page.keyboard.press('Escape')
    assert page.locator('#tp-cfc-dealer-results').is_visible() is False
    assert page.locator('#tp-custom-feed-config-dialog[open]').count() == 1

    # Search & pick BRACK.CH AG + digitec -> chips + summary show names
    page.fill('#tp-cfc-dealer', 'brack')
    page.wait_for_selector('#tp-cfc-dealer-results [data-pick-dealer-id="4"]')
    page.click('#tp-cfc-dealer-results [data-pick-dealer-id="4"]')
    assert page.locator('#tp-cfc-selected-dealers [data-dealer-id="4"]').is_visible() is True
    assert 'Händler: BRACK.CH AG' in (page.locator('#tp-cfc-adv-summary').text_content() or '')

    page.fill('#tp-cfc-dealer', 'digitec')
    page.wait_for_selector('#tp-cfc-dealer-results [data-pick-dealer-id="757"]')
    page.click('#tp-cfc-dealer-results [data-pick-dealer-id="757"]')
    assert 'Händler: BRACK.CH AG, digitec' in (page.locator('#tp-cfc-adv-summary').text_content() or '')

    # Manual refresh button crawls /shops + /shops?p=1 (via select.f_native) and makes NicheShop searchable
    page.click('#tp-cfc-dealer-sync')
    page.wait_for_function("() => window.__tpShopsVisited.some(u => u.includes('/shops?p=1'))")
    page.fill('#tp-cfc-dealer', 'nicheshop')
    page.wait_for_selector('#tp-cfc-dealer-results [data-pick-dealer-id="98765"]')
    # Dismiss dropdown with outside click before saving
    page.click('#tp-cfc-name')
    assert page.locator('#tp-cfc-dealer-results').is_visible() is False

    page.click('#tp-cfc-save')
    page.wait_for_function("() => window.__tpDealerUrls.length >= 1")
    urls = page.evaluate("() => window.__tpDealerUrls")
    assert all('d~4.757' in u for u in urls)


def test_custom_feed_all_categories_and_active_dealer_filter(page, mock_server_url):
    """Alle Kategorien omits cpsids= & hides sync/grid; custom feed dealer activates Filter row."""
    page.goto(f'{mock_server_url}/produktsuche')
    page.wait_for_selector('#tp-nav-custom-feed')

    card_html = (
        '<div class="Plugin_Product" data-entity-id="9001" data-link="/preisvergleich/Test/MOVA-p9001">'
        '<a href="/preisvergleich/Test/MOVA-p9001" class="bold">MOVA V70 Ultra Complete</a>'
        '<div class="Plugin_PriceInformation">'
        '<div class="priceContainer shippingPrice"><span class="Plugin_Price">CHF 499.95</span></div>'
        '</div>'
        '<div class="Plugin_DealerRelProdPriceInfo"><div class="title">jumbo.ch</div>'
        '<div class="productPrice"><span class="Plugin_Price">CHF 1\'199.00</span></div></div>'
        '</div>'
    )
    page.evaluate(
        """(c) => {
            window.ToppreiseSuite.updateConfig('CUSTOM_FEED_PROFILES', [{
                id: 'default', name: 'Feed 3', ratings: ['2'], categoryMode: 'custom',
                includeCatIds: ['c200'], pagesPerSource: 1, dealerId: '1875'
            }]);
            window.__tpAllCatsUrls = [];
            const origFetch = window.fetch;
            window.fetch = async (url, opts) => {
                if (typeof url === 'string' && url.includes('/produktsuche')) {
                    window.__tpAllCatsUrls.push(url);
                    return { ok: true, status: 200, text: async () => `<span class="f_hits">1 Treffer</span>${c}` };
                }
                return origFetch(url, opts);
            };
            location.hash = '#tp-feed';
            window.ToppreiseSuite.handleRouteTransition();
        }""",
        card_html,
    )

    page.click('#tp-cf-cfg-btn')
    page.wait_for_selector('#tp-custom-feed-config-dialog[open]')
    # Switch to Alle Kategorien -> both sync btn and category wrap hidden
    page.click('input[name="tp-cfc-catmode"][value="all"]')
    assert page.locator('#tp-cfc-sync-btn').is_visible() is False
    assert page.locator('#tp-cfc-cats-wrap').is_visible() is False
    page.click('#tp-cfc-save')

    page.wait_for_function("() => window.__tpAllCatsUrls.length >= 1")
    urls = page.evaluate("() => window.__tpAllCatsUrls")
    assert all('cpsids=' not in u for u in urls)
    assert all('d~1875' in u for u in urls)

    # Filter popover dealer row is active (not "inaktiv – kein Händler gewählt")
    page.wait_for_selector('[data-filter-row="dealer"]')
    dealer_row = page.locator('[data-filter-row="dealer"]')
    assert 'inaktiv' not in (dealer_row.text_content() or '')
    assert dealer_row.locator('[data-mode-key="DEALER_MODE"]').is_disabled() is False

