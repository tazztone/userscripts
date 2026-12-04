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
    assert page.locator('#tp-nav-custom-feed').text_content() == '✨ Mein Feed · ✕'
    assert page.locator('#tp-cf-refresh-btn').text_content() == '🔄 Feed laden'
    assert page.locator('#tp-cf-mark-seen-btn').text_content() == '✓ Sichtbare gesehen'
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

    # Round 1 refresh
    page.click('#tp-cf-refresh-btn')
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

    # Mark all seen
    page.click('#tp-cf-mark-seen-btn')
    page.wait_for_selector('#tp-custom-feed-list .tp-sighting-seen')
    assert page.locator('#tp-custom-feed-list .tp-sighting-seen').count() == 3

    # Round 2: 701 unchanged (seen -> Section 2), 702 dropped (Section 1), 704 new (Section 1)
    page.evaluate("() => { window.__tpRound = 2; }")
    page.click('#tp-cf-refresh-btn')
    page.wait_for_selector('#tp-custom-feed-list .Plugin_Product[data-entity-id="704"]')

    assert page.locator('#tp-custom-feed-list .Plugin_Product[data-entity-id="704"] .tp-sighting-new').count() == 1
    assert page.locator('#tp-custom-feed-list .Plugin_Product[data-entity-id="702"] .tp-sighting-dropped').count() == 1
    assert page.locator('#tp-custom-feed-list .Plugin_Product[data-entity-id="701"] .tp-sighting-seen').count() == 1
    assert page.locator('#tp-custom-feed-seen-sep').count() == 1

    # 2-section split must stay active even when both BESTPREISE_MODE_ACTIVE and SORT_BY_OFFERS are off
    page.evaluate("""() => {
        window.ToppreiseSuite.updateConfig('BESTPREISE_MODE_ACTIVE', false);
        window.ToppreiseSuite.updateConfig('SORT_BY_OFFERS', 'none');
        window.ToppreiseSuite.processListings();
    }""")
    assert page.locator('#tp-custom-feed-seen-sep').count() == 1
    order_ids = page.evaluate("""() => {
        const row = document.querySelector('#tp-custom-feed-list .row');
        return Array.from(row.children).map(el => el.id === 'tp-custom-feed-seen-sep' ? 'SEP' : el.getAttribute('data-entity-id'));
    }""")
    assert order_ids.index('704') < order_ids.index('SEP')
    assert order_ids.index('702') < order_ids.index('SEP')
    assert order_ids.index('701') > order_ids.index('SEP')

    # Per-card ✓ mark-seen button marks only card 704 seen, moves it below SEP, and updates header counters
    page.click('#tp-custom-feed-list .Plugin_Product[data-entity-id="704"] .tp-sighting-mark-btn')
    assert page.locator('#tp-custom-feed-list .Plugin_Product[data-entity-id="704"] .tp-sighting-seen').count() == 1
    assert page.locator('#tp-custom-feed-list .Plugin_Product[data-entity-id="702"] .tp-sighting-dropped').count() == 1
    header_text = page.locator('#tp-custom-feed-header .tp-cf-status').text_content() or ''
    assert '0 Neu' in header_text
    assert '1 Gefallen' in header_text
    assert '2 Gesehen' in header_text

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

    # Floating CTA hides /neue-toppreise threshold input and refresh button on custom feed
    assert page.locator('#tp-floating-threshold-input').is_visible() is False
    assert page.locator('#tp-floating-refresh-btn').is_visible() is False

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
    page.click('#tp-cf-refresh-btn')
    page.wait_for_function("() => window.__tpSeenUrls.length >= 2")
    page.wait_for_timeout(200)
    assert page.evaluate("() => window.__tpScannedPids.length") == 0

    # Visible-only header counts + (N gefiltert) + visible-only ✓ Sichtbare gesehen
    page.evaluate("""() => {
        window.ToppreiseSuite.updateConfig('FILTER_NEG_ENABLED', true);
        window.ToppreiseSuite.updateConfig('FILTER_NEG_MODE', 'hide');
        window.ToppreiseSuite.updateConfig('NEGATIVE_TERMS', 'Beta');
    }""")
    assert page.locator('#tp-cf-stat-filtered').is_visible() is True
    assert '(1 gefiltert)' in (page.locator('#tp-cf-stat-filtered').text_content() or '')
    assert '0 Gefallen' in (page.locator('#tp-cf-stat-drop').text_content() or '')
    # Mark-seen button is disabled when 0 unseen visible cards remain; jump-seen is hidden without Section 1
    assert page.locator('#tp-cf-mark-seen-btn').is_disabled() is True
    assert page.locator('#tp-cf-jump-seen').is_visible() is False
    # Clear filter: hidden dropped card 702 reappears still unseen (not marked by visible-only bulk action)
    page.evaluate("""() => {
        window.ToppreiseSuite.updateConfig('FILTER_NEG_ENABLED', false);
        window.ToppreiseSuite.updateConfig('NEGATIVE_TERMS', '');
    }""")
    assert page.locator('#tp-cf-stat-filtered').is_visible() is False
    assert '1 Gefallen' in (page.locator('#tp-cf-stat-drop').text_content() or '')
    assert page.locator('#tp-cf-mark-seen-btn').is_disabled() is False

    # Empty floating CTA click on Custom Feed does NOT fetch /produktsuche and toasts already verified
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
    assert page.locator('#tp-nav-custom-feed').text_content() == '✨ Mein Feed'
    assert not page.evaluate("() => document.documentElement.classList.contains('tp-custom-feed-active')")


def test_neu_badge_clears_native_price_badges_ribbon(page: Page):
    """On cards containing Toppreise's native .priceBadges ribbon, .tp-deal-fresh::after
    shifts to bottom-left (bottom: 7px, left: 38px) instead of overlapping top-left."""
    card_with_ribbon = _card_html(
        "909",
        "Ribbon Product",
        "99.00",
        badges='<div class="priceBadges"><span class="priceBadge topDealBadge">Top Deal</span></div>',
    )
    style = page.evaluate(
        """(html) => {
            const wrap = document.createElement('div');
            wrap.innerHTML = html;
            const card = wrap.firstElementChild;
            card.classList.add('tp-deal-fresh');
            document.body.appendChild(card);
            const cs = getComputedStyle(card, '::after');
            return { bottom: cs.bottom, left: cs.left };
        }""",
        card_with_ribbon,
    )
    assert style["bottom"] == "7px"
    assert style["left"] == "38px"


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
    page.click('#tp-cf-refresh-btn')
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
