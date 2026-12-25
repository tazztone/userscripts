# Toppreise Suite

Begriffe der Suite zur Verifizierung historischer Tiefstpreise auf Toppreise.ch. Diese Sprache gilt für UI-Texte, Tooltips und README; Code-Bezeichner (`REAL_DEAL_*`, `BESTPREISE_*`, `tp-deal-*`) sind historisch gewachsen und folgen ihr (noch) nicht.

## Language

**Web-Suche**:
Einheitliches Launcher-Popover (`🌐`) am Produktnamen (Karten & Produktdetailseiten) mit direkter Wahl zwischen Google-Suche (klassisch oder KI-Modus `&udm=50`) für Geschwindigkeit und OpenRouter (`openrouter:web_search` inkl. einmaliger Modellauswahl) für gründliche Recherche. Konfigurierbarer Suchbegriff inkl. `{preis}`-Token.
_Avoid_: Review-Suche, Testbericht-Suche

**KI-Kurzfazit**:
Synthetisierte 1–3-Satz-Zusammenfassung aus Testberichten und Preiseinschätzung via OpenRouter (`openrouter:web_search` inkl. Quellenlinks, Standardmodell `openrouter/free` + optionales Paid-Modell) oder Tavily AI (🌐 auf der Karte/Detailseite und `{ai}` im Discord-Share). 48h persistent gecached zur Schonung des Kontingents.
_Avoid_: AI-Review, Test-Bot

**Batch-Aktionen**:
Aufklappbares Popover (`⚡ N ▴` / `#tp-batch-popover`) am Floating-CTA für Aktionen auf allen gelisteten Angeboten im gewählten Scope (`Ohne Gedimmte` / `Alle` / `Deals`): Kopieren (Markdown/TSV) & CSV-Export inkl. `.product-features`, KI-Vergleich & Einzeln KI-Suchen über das Launcher-Popover (Google, Google AI, OpenRouter + Modellauswahl, externe Plattformen), sequenzielle Preisalarme, Händler-Laden (+ Auto-Schalter), Tabs öffnen, Discord Batch-Share und Toppreise-Vergleich (max. 4). Ab `BATCH_CONFIRM_THRESHOLD` (Standard: 10) sowie bei Preisalarmen und Discord-Share erscheint eine Bestätigung bzw. ein Limit-Hinweis.

**Tiefstpreis**:
Der niedrigste belegte historische Preis eines Produkts.
_Avoid_: Real Deal, Bestpreis (als Synonym für den verifizierten Tiefstpreis)

**Toppreis**:
Das aktuell günstigste Angebot einer Produktseite (Toppreise-native Anzeige) — keine historische Aussage und kein Tiefstpreis.

**Preisbewertung (nativ)**:
Die native Toppreise-Einstufung auf Produktseiten (`.Plugin_PriceRating`, `.priceRating`) in 5 Stufen (Sehr niedriger Preis, Niedriger Preis, Normaler Preis, Hoher Preis, Sehr hoher Preis). Basiert auf dem „üblichen Preis" der letzten 3 Monate (ausreisserbereinigt) bzw. 12 Monate bei unverändertem Preis (>30 Tage). Koexistiert mit der suite-eigenen Tiefstpreis-Subline (historisches Allzeit-Tief, Vor-Tief und rollierender Median).
_Avoid_: Suite-Score, Badge-Bewertung

**Händler**:
Der Shop des aktuell günstigsten Angebots eines geprüften Deals (erste Händlerzeile der Karte bzw. der Produktseite).
_Avoid_: Store (in UI-Texten), Verkäufer

**Differenz (ungeprüft)**:
Die vom Badge angezeigte Toppreise-Differenz (z. B. gegenüber UVP). Solange ungeprüft, ist sie kein Tiefstpreis.
_Avoid_: Site-Rabatt, Site-%

**Verifizieren**:
Eine Differenz anhand der Preishistorie verifizieren und dadurch in einen Tiefstpreis (oder Aufschlag) auflösen (Floating-CTA `💰 N verifizieren` & Empty-State `💰 Tiefstpreise verifizieren`). Kompakte Karten-Badges behalten aus Platzgründen die Kurzform `Prüfen` / `Prüfe...`, der Filtergrund bleibt `Ungeprüfte`.
_Avoid_: Check Deals, checken

**Feed-Aktualisierung**:
Hintergrund-Abruf der aktuellen Feed-Daten ohne Seiten-Reload (F5): auf `/neue-toppreise` werden neue Deals oben eingefügt (`.tp-fresh-arrival`) und Preisänderungen bestehender Karten aktualisiert; auf `Mein Feed` werden die konfigurierten Quellen neu abgerufen (ohne automatische Preis-Verifizierung). Auf beiden Feeds einheitlich auslösbar per `🔄`-Button am Floating-CTA oder Klick auf die leere Pill (`0 verifizieren`).
_Avoid_: Page Reload, F5, Feed-Poller

**Schlechter Deal**:
Geprüfter Preis, der kein Tiefstpreis ist (Aufschlag gegenüber dem historischen Tief); Badge markiert ihn, Sortierung legt ihn nach hinten — kein Filtergrund, wird nie entfernt.
_Avoid_: Non-Deal

**Berechnungsparameter**:
Gewichtung, Ø-Zeitraum und Mindest-Datenpunkte als Eingaben der Gewichteten Differenz (ergänzt durch einen stillen automatischen `50%`/`48h`-Ausreisser-Schutz ohne Regler); keine Sortierung, kein Filter.
_Avoid_: Sortier-Slider (für ⚖️/Ø), Filter-Slider

**Gewichtete Differenz**:
Die eine Kennzahl des Tiefstpreise-Feeds: Gewichtungs-Blended Ø-Rabatt und Rekord-Marge im aktuellen Slider-Mix. Sie steht auf dem Badge, treibt Kartenfarbe und Feed-Reihenfolge; Rek/Ø erscheinen nur noch als Split in der Subline. Fällt sie aus (kein Median/ungeprüfte Historie), steht ersatzweise der Vortief-Abstand auf dem Badge.
_Avoid_: Score, Tiefstpreis-Score (in UI-Texten)

**Vortief-Abstand**:
Der gemessene Abstand zum vorherigen Tief; Ersatzkennzahl auf dem Badge, wenn kein Blend existiert. Die Heatmap ist blind: gleiche Badge-% → gleiche Innen-Wasche, egal ob Blend, Vortief-Abstand oder ungeprüfte Site-%.

**Filtern**:
Entfernen von Karten aus der Liste (`display:none`), Abblenden (`tp-dimmed`) oder Hervorheben per Innenrand (`tp-highlighted`) — je Ursache per Verbergen/Dimmen/Hervorheben im Filter-Popover wählbar.
_Avoid_: Dimmen (als Filter), Anzeige (für Entfernen)

**Filtergrund**:
Eine einzelne Ursache (Negativ, Min-Angebote, Preis, Min-Rabatt, Min-Ersparnis, Händler, Ungeprüfte, Fallback-Tief) — je mit Normal/Dimmen/Verbergen/Hervorheben je Ursache.
_Avoid_: Ursache (in UI-Texten)

**Preis (CHF)**:
Preisbereich in Schweizer Franken (Min- und Max-Grenze). Angebote mit einem Preis unterhalb des Minimums oder oberhalb des Maximums greifen als Filtergrund; gilt universell für alle Angebote.

**Min-Rabatt**:
Mindest-Rabatt in Prozent (0–50 % in 5-%-Schritten). Geprüfte Karten mit weniger Rabatt (oder verifizierte Aufschläge) greifen als Filtergrund; ungeprüfte Karten bleiben vom Min-Rabatt unberührt.

**Min-Ersparnis**:
Mindest-Ersparnis in Schweizer Franken, berechnet aus dem effektiven Rabatt und Angebotspreis. Geprüfte Karten mit weniger Ersparnis als der Mindestwert greifen als Filtergrund; ungeprüfte Karten bleiben unberührt.

**Gefilterte**:
Durch einen Filtergrund verborgene Karten (`tp-filtered`). Gedimmte (`tp-dimmed`) und hervorgehobene (`tp-highlighted`) Karten bleiben sichtbar.
_Avoid_: Gedimmte (für Entfernte)

 **Ansicht**:
 Rein visuelle Darstellung ohne Entfernen: Deal-Intensität / Heatmap-Farbe (warmes Bernstein bis Rubinrot für Rabatte, farblos/transparent für 0% und Aufschläge), Streifen, Kanten-Glow, Badge-Texte sowie per-cause Dimmen (`tp-dimmed`, Deckkraft per Dimmer-Einstellung) und Hervorheben (`tp-highlighted`). Der Heatmap-Button in der Leiste schaltet 3 Stufen durch: Alle Angebote heizen (inkl. Fallback-Tiefs & ungeprüfte Site-%), nur verifizierte Deals heizen (ohne Fallbacks & Ungeprüfte), oder Heatmap aus. Ungeprüfte Karten lesen sich an voller Deckkraft mit grau gestreiftem Badge, solange ihr Filtergrund nicht auf Dimmen steht.
 _Avoid_: Anzeige (für Entfernen), Modus (für Darstellung — Neue Tiefstpreise bleibt Sortierung)

**Neue Tiefstpreise**:
Reine Feed-Sortierung nach Badge-% (Gewichtete Differenz bzw. Vortief-Abstand / Site-%); filtert nichts. Sortiert deterministisch nach Rabatt absteigend (Deals und Fallback-Tiefs nach Rabatt-Tiefe > 0%-Deals/Ungeprüfte > verifizierte schlechte Deals / Aufschläge am Ende). Dieselbe Sortierung steht auf /produktsuche/* als „Tiefstpreis-Sortierung" bereit.
_Avoid_: Tiefstpreise-Modus (als Filter), Nur Tiefstpreise

**Fallback-Tief**:
Verifizierter Tiefstpreis ohne qualifizierten Ø-Vergleich (keine Gewichtete Differenz berechenbar); zeigt ersatzweise den Vortief-Abstand. Heizt wie jeder andere Deal (blinde Heatmap), entfernt, gedimmt oder hervorgehoben im Tiefstpreise-Feed wenn „Fallback-Tiefs" an ist (Modus je Ursache). Normal = gezeigt, Dimmen/Verbergen/Hervorheben = Filtergrund aktiv. Tritt auf bei:
- Datenpunkten unterhalb der Mindest-Datenpunkte-Schwelle (`pointsCount < minPoints`).
- Fehlender Zeitreihe / fehlendem Median (z. B. HTML-Fallback nach fehlschlagender JSON-API, nur statischer Tiefstpreis bekannt).
- Flacher Historie (<2% Varianz zwischen Höchstpreis und effektivem Tief inkl. aktuellem Preis).
_Avoid_: Vortief (als UI-Text), dünne Historie

**Neutraler 0%-Deal**:
Verifizierter Tiefstpreis mit qualifizierter Historie, dessen aktueller Preis genau dem rollierenden Median entspricht (`dMedian = 0%`, kein neuer Rekord `dRecord = 0%`). Badge zeigt `0%` / `Tiefstpreis`, Karte bleibt farblos / ohne Glow (0% Intensität), sortiert mit 0% Gewichteter Differenz und wird **nicht** vom Fallback-Tiefs-Filter erfasst.

**Ungeprüfte**:
Filtergrund: verbirgt, dimmt oder hebt ungeprüfte Karten hervor wenn aktiv (je Modus) — deterministisch, unabhängig vom Scan-Stand (kein Sonderverhalten auf checklosen Seiten); Ansicht streift sie sonst nur.
_Avoid_: Nur geprüfte (als Filterlabel), separater Modus, Sonderverhalten

**Kategorie-Baum**:
Aufklappbare Hierarchie der 2'593 Toppreise-Kategorien direkt in der linken Seitenleiste (`#Plugin_CategoryMainSelectionLeft`) auf Feed-Seiten (`▸`/`▾`). Erlaubt direktes Ansteuern tiefer Subkategorie-Feeds und gezieltes Ausblenden (`✕`) einzelner Unterkategorien ohne mehrfache Seitenwechsel.
_Avoid_: Feed-Presets, Multi-Feed

**Kategorie-Suche**:
Echtzeit-Filtereingabe oberhalb des Kategorie-Baums zur sofortigen Schnellsuche über alle 2'593 Kategorienamen und Pfade.

**Mein Feed**:
Eigener virtueller Tiefstpreis-Feed unter `/produktsuche#tp-feed` (erreichbar über `Mein Feed` in der Kopfzeile). Kombiniert Toppreise's serverseitige `Preiseinschätzung`-Filter (`sehr niedrig`, `bisher tiefster`, `Tiefstpreis 12 Mt.`) mit Multi-Kategorie-Auswahl (`cpsids=`, Standard: Sync der ignorierten Kategorien von `/neue-toppreise`), Preis-/Verfügbarkeits-/Jahres-Filtern und lokaler Chronologie.

**Sichtung / Geprüft**:
Lokale Chronologie (`tp_suite_idb_v1` / `sightings`) pro Produkt: markiert neu entdeckte Angebote (`● Neu`) und weitere Preisrückgänge (`📉 CHF X → Y`) bis zum nächsten Seiten-Reload (flache Liste nach aktiver Sortierung) und protokolliert bei Preis-Verifizierung `verifiedAt` + `verifiedPrice` (`✓ Geprüft vor X`). Die Header-Zähler zählen ausschliesslich sichtbare Karten (plus `(N gefiltert)`).

**Top-Treffer**:
Produkt im eigenen Feed, das gleichzeitig sowohl unter `sehr niedrig` (`pr~2`) als auch unter `bisher tiefster` (`pr~4`) erscheint (`💎 Top-Treffer`).

**Kategorie-Gruppierung**:
Orthogonaler Toolbar-Schalter (`📂 Kategorien`) auf `Mein Feed` und mehrkategorischen `/produktsuche`-Seiten (auf dem regulären `/neue-toppreise` ausgeblendet): gruppiert Angebote unter einklappbaren Hauptkategorie-Headern (sortiert nach bestem Deal je Gruppe) unter Beibehaltung der aktiven Sortierung (`💎` / `🕒`) innerhalb jeder Gruppe, zeigt die Unterkategorie als kompakte Pill auf der Karte und bietet am Ende aufgeklappter Gruppen in `Mein Feed` das gezielte Nachladen (`Weitere Deals in „…“ laden`) samt kontextuellem `Rückgängig`.



