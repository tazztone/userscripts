/**
 * Styles barrel (split into ui/styles/ parts): composes the document
 * stylesheet; app.js and shell.js imports stay untouched.
 */

import { TP_TOKEN_VARS, TP_DARK_TOKEN_VARS } from './styles/tokens.js';
import { STYLES_CARDS } from './styles/cards.js';
import { STYLES_BADGES } from './styles/badges.js';
import { STYLES_CHROME } from './styles/chrome.js';
import { STYLES_CATEGORY_TREE } from './styles/category-tree.js';
import { STYLES_OVERLAYS } from './styles/overlays.js';
import { STYLES_FLOATING_CTA } from './styles/floating-cta.js';
import { STYLES_BATCH } from './styles/batch.js';
import { STYLES_CUSTOM_FEED } from './styles/custom-feed.js';
import { SHADOW_MODAL_STYLES } from './styles/shadow-modal.js';

export const STYLES = STYLES_CARDS + STYLES_BADGES + STYLES_CHROME + STYLES_CATEGORY_TREE + STYLES_OVERLAYS + STYLES_FLOATING_CTA + STYLES_BATCH + STYLES_CUSTOM_FEED;
export { TP_TOKEN_VARS, TP_DARK_TOKEN_VARS, SHADOW_MODAL_STYLES };
