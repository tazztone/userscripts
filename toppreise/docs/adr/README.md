# Architecture Decision Records

Immutable decision history for Toppreise Suite. When a decision changes, add a new ADR and mark the superseded rule in the older record.

| ADR | Topic | Status |
| :--- | :--- | :--- |
| [0001](0001-ui-vocabulary-and-contextual-placement.md) | UI vocabulary (`GLOSSARY.md`) and contextual control placement | Active |
| [0002](0002-mode-owns-strictness-one-color-language.md) | Mode owns strictness; one color language | Partially superseded (headline → 0005, strictness → 0006) |
| [0003](0003-headline-emphasis-follows-weight.md) | Headline emphasis follows sort weight; no triple numbers | Superseded by 0005 |
| [0004](0004-heat-follows-headline-everywhere.md) | Heat follows headlined badge number in every mode | Partially superseded (headline → 0005; single-source invariant kept) |
| [0005](0005-badge-shows-blend-heat-sort-follow.md) | Badge shows Gewichtete Differenz blend; heat and sort follow it | Active |
| [0006](0006-sort-only-feed-filter-global.md) | Sort-only feed; filtering removes, view only paints | Active |
| [0007](0007-unified-tiefstpreis-sort-by-badge-pct.md) | Unified Tiefstpreis-Sortierung by badge % | Active |
| [0008](0008-custom-deal-feed-and-sightings.md) | Custom Deal Feed (`/produktsuche#tp-feed`), sightings & IDB-backed cache | Active |

Note: `HEAT_NEUTRAL_DEADBAND_PCT` later tightened from `±5%` (cited in immutable ADRs `0004`–`0005`) to `±1%`.
