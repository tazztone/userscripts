/**
 * Immutable Central Selector Registry for Toppreise.ch DOM Elements
 */
export const SELECTORS = Object.freeze({
  cards: Object.freeze({
    standard: '.Plugin_Product, .mixedBrowsingListProduct',
    nestedCards: '.Plugin_Product, .mixedBrowsingListProduct',
    excludedParents: 'header, nav, footer, .breadcrumb, #tp-suite-filter-bar, .Plugin_ProductHistoryDropdown, .AbstractDropDown, #Plugin_MainHead, .DropDownMenuList',
    hiddenStyles: '.d-none, [style*="display: none"], [style*="display:none"]',
    productLinks: 'a[href*="/preisvergleich/"]',
    dealerRows: '.Plugin_DealerRelProdPriceInfo',
    diffBadge: '.badge-dif, .badge, [class*="badge-dif"]'
  }),
  offers: Object.freeze({
    block: '.Plugin_Offer',
    excludedContainers: '.Plugin_OccasionOverview, .Plugin_OccasionList, .Plugin_AuctionsOverview, .Plugin_AuctionList, #used, #auctions'
  }),
  price: Object.freeze({
    mainInfo: '.Plugin_PriceInformation, .price_information_product',
    shipping: '.shippingPrice .Plugin_Price',
    product: '.productPrice .Plugin_Price',
    fallbackShipping: '.priceContainer.shippingPrice .Plugin_Price',
    fallbackProduct: '.priceContainer.productPrice .Plugin_Price',
    anyContainer: '.priceContainer',
    genericPriceMatch: '.Plugin_Price, [class*="Price"], [class*="price"]',
    genericDiffMatch: '[class*="Differenz"], [class*="differenz"]'
  }),
  layout: Object.freeze({
    containers: Object.freeze([
      '#FrameContent',
      '#tpContent .pageContent',
      '.pageContent',
      '#browseContent',
      'main',
      '#content'
    ]),
    activeStoreFilters: '.filters .f_remove_filter[data-target-type="df"]'
  }),
  alarm: Object.freeze({
    form: '.Plugin_NewInfoMailForm',
    triggers: Object.freeze([
      '.Plugin_NewInfoMailButton a[data-ajax-form-url]',
      'a.f_showNewInfoMailFormDialog[data-ajax-form-url]',
      'a[data-ajax-form-url]'
    ]),
    lazyDialog: 'template.f_lazyDialog',
    dialog: '.AbstractDialog_NewInfoMailFormDialog',
    closeButton: '.AbstractDialog_CloseButton',
    content: '.AbstractDialog_Content',
    modal: '.modal'
  }),
  rating: Object.freeze({
    container: '.Plugin_PriceRating',
    widget: '.priceRating',
    label: '.priceRatingLabel',
    ranges: '.priceRatingRanges li',
    rangeName: '.priceRatingRangeName',
    rangePrices: '.priceRatingRangePrices',
    facts: '.priceRatingFacts',
    highlight: '.priceRatingHighlight'
  }),
  dealerFilter: Object.freeze({
    container: '.Plugin_DealerFilter',
    item: '.f_item',
    checkbox: 'input[type="checkbox"][value]',
    label: 'label',
    hits: '.hits',
    shopLinks: 'a[href*="/shops/"]',
    pagination: '.Plugin_Filter_Pagination_ShopList',
    paginationLink: 'a.f_pagination[data-page]',
    paginationOption: 'select.f_native option[value]'
  })
});
