![Toppreise.ch Suite banner](banner.webp)

# Toppreise.ch Suite: Power-Filter & Preisalarm-Autofill

**[🇬🇧 English Version](README.md)** · **Deutsche Version**

Umfassende Userscript-Suite für **Toppreise.ch**: Verifiziert echte historische Tiefstpreise gegen vollständige Preisverläufe, entlarvt Schein-Rabatte (*Aufschläge*), färbt Angebote mit einer kontinuierlichen Rabatt-Heatmap, bietet 4-stufige Begriffs-, Händler- und Angebotsfilter und automatisiert Preisalarme sowie das Teilen von Deals via Discord. Kategorie-Ausschlüsse verbleiben nativ bei Toppreise (`Plugin_IgnoredCategories`: Menü pro Karte, Seitenleiste, Kopfzeile), und das UI-Theme synchronisiert sich automatisch mit Toppreises nativer `Darstellung`-Einstellung (Hell / Automatisch / Dunkel).

![Deal-Karten im Überblick: Toolbar-Aktionen, Rabatt-Heatmap, Schein-Rabatt-Erkennung, Fallback-Tief und 1-Klick-Share](docs/shots/02-feed-cards.webp)

| # | Signal / Funktion | Beschreibung |
|---|---|---|
| ① | **Heatmap-Umschalter** | 3-stufiger Umschalter in der Sticky-Leiste: alle Angebote (inkl. Fallback-Tiefs & Ungeprüfte), nur verifizierte Deals (ohne Fallbacks) oder aus. |
| ② | **Tiefstpreis-Sortierung** | Sortiert Angebote im Raster nach authentischem gewichtetem Deal-Score (`💎 Tiefstpreis-Sortierung`). |
| ③ | **Single-Hue Deal-Heatmap** | Proportionales Leuchten nach Deal-Tiefe (tiefes Rubinrot bei Rekord-Tiefstpreisen, warmes Bernstein bei soliden Rabatten). |
| ④ | **Fallback-Tief** | Verifizierter Tiefstpreis bei wenigen Datenpunkten (< minPoints): Zeigt den Abstand zum vorherigen Tiefstpreis. |
| ⑤ | **Schein-Rabatt entlarvt** | Deckt Fake-Rabatte auf: Streicht die angebliche Ersparnis durch und hebt den echten Aufschlag (+XX%) über dem Tief hervor. |
| ⑥ | **1-Klick Discord-Share** | Erscheint bei Hover zum direkten Teilen von Deal-Details, Chart-PNG und Händlerlink via Webhook. |
| ⑦ | **Transparente Deal-Subline** | Zeigt den Vortief-Abstand in % sowie den 1-Jahres-Ø mit prozentualem Abstand. |
| ⑧ | **Günstigster Händler (`🏬`)** | Direktsprung zum günstigsten Anbieter ohne zwischengeschaltete Tracking-Umwege. |
| ⑨ | **Mini-Trend Sparkline** | Kompakte 30-Tage-Preiskurve; Klick öffnet den interaktiven Vollbild-Chart. |
| ⑩ | **1-Klick Web- & KI-Launcher (`🌐`)** | Erscheint bei Hover am Produkttitel; öffnet den Launcher für Google-Suche / Google-KI-Modus (`&udm=50`), OpenRouter `openrouter:web_search` (mit Einmal-Modellwahl) oder Legacy-Tavily. |

> [!NOTE]
> **Deal-Score-Berechnung (Karte 1, Callout ③):** −65% = 50/50-Mix aus −60% (vs. Vortief) und −70% (vs. 1-Jahres-Ø) *(Screenshot bei 50/50; Standard ist inzwischen 75/25)*.

---

## 🎬 Video-Demos & Interaktive Showcase

[![Toppreise Suite Video Demos ansehen](docs/shots/poster-explainer.webp)](https://tazztone.github.io/userscripts/)

> 🌐 **Interaktiver Web-Player:** Schaue dir die Video-Demos mit sofortiger Sprachumschaltung (DE/EN), Kurzdemos und Feature-Walkthroughs direkt auf unserer **[Dokumentationsseite](https://tazztone.github.io/userscripts/)** an.

### Direkte Video-Downloads & Mirrors
| Demo-Clip | Dauer | Format | Sprache | Direkter Download |
|---|---|---|---|---|
| **Kurzübersicht** | 1 Min | 9:16 Vertikales MP4 | 🇩🇪 Deutsch | [⬇️ `short_DE.mp4` herunterladen](https://github.com/tazztone/userscripts/releases/download/media-v1/short_DE.mp4) |
| **Quick Demo** | 1 Min | 9:16 Vertikales MP4 | 🇬🇧 English | [⬇️ `short.mp4` herunterladen](https://github.com/tazztone/userscripts/releases/download/media-v1/short.mp4) |
| **Ausführliche Erklärung** | 7 Min | 16:9 HD MP4 | 🇩🇪 Deutsch | [⬇️ `explainer_DE.mp4` herunterladen](https://github.com/tazztone/userscripts/releases/download/media-v1/explainer_DE.mp4) |
| **Full Walkthrough** | 7 Min | 16:9 HD MP4 | 🇬🇧 English | [⬇️ `explainer.mp4` herunterladen](https://github.com/tazztone/userscripts/releases/download/media-v1/explainer.mp4) |

---

## 🚀 Installation

Erfordert einen Userscript-Manager als Browser-Erweiterung:
- [Violentmonkey](https://violentmonkey.github.io/) (empfohlen: [Firefox](https://addons.mozilla.org/en-US/firefox/addon/violentmonkey/) · [Chrome / Brave](https://chromewebstore.google.com/detail/violentmonkey/jinjaccalgkegednnccohejagnlnfdag))
- [Tampermonkey](https://www.tampermonkey.net/)

### 👉 [**HIER KLICKEN ZUR INSTALLATION (v2.18.642)**](https://raw.githubusercontent.com/tazztone/userscripts/main/toppreise/toppreise.user.js)

> [!NOTE]
> Das Skript enthält `@updateURL`- und `@downloadURL`-Metadaten. Dein Userscript-Manager prüft GitHub automatisch im Hintergrund und hält die Installation aktuell.

---

## ✨ Hauptfunktionen

### 🔍 Tiefstpreis-Prüfung & Gewichtete Differenz

![Berechnungsparameter & Live-Vorschau](docs/shots/01b-calc-popover.webp)

| # | Parameter / Element | Beschreibung |
|---|---|---|
| ① | **Gewichtung Median / Rekord** | Schieberegler zur Abstimmung zwischen Median-Rabatt und Rekord-Durchbruch (Presets: `0% Ø`, `50/50`, `75% Rek`, `100% Rek`). |
| ② | **Ø-Zeitraum (Median-Horizont)** | Einstellbares Zeitfenster (30 bis 730 Tage oder `Alle`/Lifetime), um veraltete Launch-Preise auszublenden. |
| ③ | **Mindestpunkte** | Einklappbare Schwelle (`1–100`) erforderlicher historischer Datenpunkte für die qualifizierte Deal-Bewertung. |
| ④ | **Live-Vorschau (Chart)** | Interaktive SVG-Vorschau mit Zeitachsen-Raster & Stichtag, `Ø`, `Rekord`, `Aktuell` sowie Formel-Aufschlüsselung der Gewichteten Differenz. |

* **Prüfung auf Abruf & Batch-Checker:** Klicke auf das Differenz-Badge (`🔍`) einer Karte oder nutze den schwebenden **Batch-Checker** (unten links), um alle sichtbaren Deals ab dem Schwellenwert (`≥X%`, direkt per Texteingabe anpassbar) nacheinander abzufragen (mit Live-Zähler und Abbruch-Option).
* **Gewichtete Differenz (`⚖️`):** Verifizierte Tiefstpreise werden anhand einer frei wählbaren Mischung aus **Median-Rabatt (`Ø-Preis`)** und **Rekordmarge (`Rekord`)** bewertet. Diese Kennzahl steuert Badge-Prozentwert, Heatmap-Farbe und Feed-Reihenfolge.
* **Rollierender Median-Zeithorizont (30–730 Tage + Lifetime):** Verhindert verzerrte Marktpreise bei älteren Produkten (z. B. 2 Jahre alte Grafikkarten mit hoher Launch-UVP). Ein Wechsel rechnet alle gecachten Mediane sofort lokal neu — ohne erneute Netzabfrage.
* **Multi-Pass Preisfehler- & Ausreisser-Filter:** Stiller automatischer Filter ignoriert kurzzeitige Fehllistings (z. B. ein CHF 15 Handy-Case, das versehentlich unter einem CHF 1'200 Smartphone gelistet war) mittels rollierendem ±15-Punkte-Lokalmedian (festes `±50%`-Band, max. `48h` Glitch-Dauer).
* **Entlarvung von Schein-Rabatten:** Produkte über ihrem historischen Tief erhalten ein auffälliges `Aufschlag (+XX%)`-Badge mit durchgestrichener ungeprüfter Differenz (`~~-YY%~~`) und Anzeige des echten Tiefstpreises unter dem Preis.
* **Transparente Subline & Günstigster Händler (`🏬`):** Zeigt die Aufschlüsselung (`📉 CHF 2'399.00 (-X%) · Ø (1J) CHF 2'450.00 (-Y%)`) und den günstigsten Händlernamen mit Direktlink zum Angebot, optional mit automatischem Nachladen im Hintergrund (`max. 3 parallel`).
* **Versandkosten-Basis (`inkl. Versand`):** Preishistorien ohne (`_p`) und mit Versand (`_s`) werden getrennt gecacht und ausgewertet, sodass Preisbasen niemals vermischt werden.

### 🔥 Visuelle Signale, Sparklines & Karten-Design

![Interaktives Sparkline- & Amazon Keepa-Diagramm-Modal](docs/shots/02b-sparkline-modal.webp)

| # | Element / Steuerung | Beschreibung |
|---|---|---|
| ① | **Interaktives Preishistorie-Diagramm** | Vollauflösende SVG-Kurve mit Preis- und Datumsachse, Tiefst-/Höchstwert-Orientierung und aktuellem Angebotspunkt. |
| ② | **Diagramm kopieren (`📋 Bild kopieren`)** | 1-Klick Export des Toppreise SVG-Preisverlaufs direkt als PNG in die Zwischenablage. |
| ③ | **Amazon.de Keepa-Integration** | Automatische Händlererkennung und ASIN-Ermittlung bei Produkten mit Amazon-Angebot. |
| ④ | **Keepa EU-Shop- & Zeitraum-Wahl** | Interaktive Umschaltung zwischen EU-Amazon-Shops (`DE`, `FR`, `IT`, `ES`, `UK`) und historischem Zeithorizont (`90T`, `180T`, `365T`, `Alle`). |
| ⑤ | **Keepa-Bild kopieren (`📋 Bild kopieren`)** | 1-Klick Export des aktiven Amazon Keepa-Charts in die Zwischenablage. |
| ⑥ | **Amazon Keepa-Verlauf** | Detaillierte Mehrfarben-Historie (Buy Box, Amazon-eigener Preis und Neuangebote). |
| ⑦ | **Direktlinks zu Keepa & EU-Vergleich** | 1-Klick Absprung zur Keepa-Produktseite und zum `EU-Vergleich (Hagglezon) ↗` (8 EU-Amazon-Shops per ASIN). |
| ⑧ | **Direktlink zum Amazon-Shop** | 1-Klick Absprung zum aktiven Amazon-Angebot (`Amazon.de`, `.fr`, `.it`, `.es`, `.co.uk`). |

* **Kontinuierliche Heatmap (Grau→Rot-Skala):** Verifizierte Deals leuchten proportional zur Gewichteten Differenz (neutrales Grau bei geringem Rabatt → warmes Bernstein → tiefes Rubinrot bei Rekord-Deals). Ungeprüfte Karten tragen ein grau gestreiftes Badge mit vorläufiger Kartenwärme.
* **Fallback-Tiefs:** Verifizierte Tiefstpreise ohne qualifizierten Median (zu wenige Datenpunkte `< minPoints`, HTML-Fallback ohne Zeitreihe oder flache Kurve `< 2%`). Zeigen den Vortief-Abstand statt des Blends (ohne `⚖️`) und lassen sich separat filtern (Normal/Dimmen/Verbergen). Qualifizierte Deals mit 0% Ersparnis tragen ein neutral-graues 0%-Badge.
* **Neu-Geprüft-Glow (*Neu*-Puls):** Frisch verifizierte Tiefstpreise pulsieren dreimal mit Kontur und `Neu`-Markierung; danach bleibt die Kontur bis zum Neuladen der Seite sichtbar.
* **Interaktive SVG-Sparklines:** Kompakte Mini-Preiskurve direkt auf geprüften Karten. Klick auf die Sparkline öffnet den grossen interaktiven Chart-Dialog mit Preis- und Monatsachsen.
* **1-Klick Web- & KI-Launcher (`🌐`):** Such-Icon bei Hover am Produkttitel öffnet den einheitlichen Launcher für **Google-Suche** / **Google-KI-Modus (`&udm=50`)**, **OpenRouter** (`openrouter:web_search` mit Einmal-Modellwahl) oder Legacy-**Tavily**-Kurzfazit, inklusive konfigurierbarem Prompt und `{preis}`-Token.

### 🧹 Sticky Filterleiste

![Sticky Filterleiste](docs/shots/01a-toolbar.webp)

| # | Steuerelement | Beschreibung |
|---|---|---|
| ① | **Filter-Button & Hauptschalter** | Öffnet die 4-stufigen Filterregler; der Button zeigt farbige Zähler-Pills (Bernstein für verbergen, Gelb für dimmen, Grün für hervorheben). Direkt daneben schaltet ein kompakter Schiebeschalter alle aktiven Filter temporär aus, ohne die konfigurierten Werte zu löschen. |
| ② | **Begriffe (Negativ-Filter)** | Sofortiger Ausschluss unerwünschter Begriffe mit wortgenauer Erkennung. |
| ③ | **Min-Angebote** | Filtert Angebote mit weniger als **N** Händlern aus (nur auf Seiten mit Händlerzeilen aktiv). |
| ④ | **Ungeprüfte Angebote** | Blendet Angebote ohne verifizierte Preishistorie aus oder dimmt sie. |
| ⑤ | **Fallback-Tiefs** | Steuert die Sichtbarkeit von Angeboten mit geringer Datenpunktdichte. |
| ⑥ | **Min-Rabatt** | Filtert geprüfte Angebote mit weniger als **X%** Rabatt aus (ungeprüfte bleiben sichtbar). |
| ⑦ | **Batch-Scanner CTA** | 1-Klick Batch-Verifizierung aller sichtbaren Angebote ab dem gewählten Rabatt (`💰 N verifizieren`). |

* **Kontextsensitive Leiste:** Passt sich automatisch an Deal-Feeds (`/neue-toppreise`), `Mein Feed` (`/produktsuche#tp-feed`), Suchseiten (`/produktsuche/...`) und Produktseiten an.
* **Einstellungen pro Seitentyp merken:** Filter, Heatmap und Sortierung werden getrennt für **Neue Toppreise**, **Mein Feed** sowie **Suche & Katalog** gespeichert (konfigurierbar in den Einstellungen mit aktivem Profil-Indikator).
* **4-stufiger Filter pro Ursache:** Jeder Filtergrund kann unabhängig geschaltet werden zwischen **Normal**, **Dimmen** (einstellbare Deckkraft), **Verbergen** und **Hervorheben** (gepunkteter Rahmen):
  * **Negativer Textfilter:** Unerwünschte Begriffe ausschliessen (Komma/Semikolon/Zeilenumbruch; lange Begriffe `>3` Zeichen als Teilstring, kurze Begriffe `≤3` Zeichen wortgenau).
  * **Mindest-Angebote:** Marktplatz-Einträge mit weniger als **N** Händlern filtern.
  * **Preisbereich (*Preis CHF*):** Budget-Filter mit Min- und Max-Grenze (gilt universell für alle Angebote).
  * **Mindest-Rabatt (*Min-Rabatt*):** Filtert geprüfte Angebote mit weniger als **X%** Rabatt aus (ungeprüfte Angebote bleiben unberührt).
  * **Mindest-Ersparnis (*Min-Ersparnis*):** Filtert geprüfte Angebote mit weniger als **X CHF** Ersparnis aus (ungeprüfte Angebote bleiben unberührt).
  * **Ungeprüfte:** Unverifizierte Angebote im Feed ausblenden oder dimmen.
  * **Fallback-Tiefs:** Sichtbarkeit von Tiefstpreisen mit dünner Historie steuern.
  * **Gesehen:** Bereits gesehene Deals in `Mein Feed` dimmen, verbergen oder hervorheben.
  * **Händler-Bestpreis-Prüfung:** Hebt Karten mit grünem Rahmen und `Toppreis`-Badge hervor, wenn der gefilterte Shop das beste Angebot hält (innerhalb einer Toleranz von `0%–50%`).
* **Live-Grid-Sortierung:** Sortiert Angebote direkt im Raster nach **Gewichteter Differenz (`Tiefstpreis-Sortierung`)** (verifizierte Deals und Fallback-Tiefs nach Badge-% > Ungeprüfte > Aufschläge), **Entdeckungszeit (`🕒 Entdeckt`)** in `Mein Feed`, **Rabatt (`% Rabatt ⬇`)** oder **Händleranzahl (`Meiste ⬇` / `Wenigste ⬆`)** — stellt beim Deaktivieren die exakte Ursprungsreihenfolge wieder her.
* **Leere-Feed-Hinweis (Empty State):** Sind alle Produkte ausgeblendet, bietet ein Hinweis 1-Klick-Aktionen zur Wiederherstellung (`[ ⚡ Filter ausschalten ]`, `[ 💰 Tiefstpreise verifizieren ]` oder `[ Ungeprüfte einblenden ]`).

### 🌳 Aufklappbarer Kategorie-Baum & Sofortsuche

* **Sidebar-Erweiterung:** Erweitert die native linke Deal-Sidebar mit Aufklapp-Pfeilen (`▸` / `▾`) über alle 4 Kategorie-Ebenen aus dem nativen Toppreise-Kategoriecache (`c_cm_data_de`).
* **Direkte Feed-Verlinkung:** Klick auf eine Unterkategorie führt direkt zu deren gefiltertem Deal-Feed (`/neue-toppreise/...`).
* **Kategorie-Sofortsuche:** Suchfeld oberhalb der Sidebar durchsucht alle 2'500+ Kategorien in Echtzeit inklusive Pfad-Breadcrumbs und Direktlinks.
* **Native Kategorie-Ausschlüsse (`✕` / `+`):** Behält Toppreises native serverseitige Ausschluss-Buttons bei und hydriert sie dynamisch für alle Unterebenen.
* **Persistenter Zustand:** Aufgeklappte Kategorien werden im `localStorage` gespeichert und bleiben beim Neuladen erhalten.

### 🔔 Preisalarm Auto-Filler

* **Sofortiges Ausfüllen:** Klick auf Toppreises native Alarm-Glocke oder den kartenweiten `🔔`-Button im Feed setzt Zielpreis (`5%–99%`, Standard `60%`) und Laufzeit (`3`, `6`, `12` oder `24` Monate), passend zum Schweizer Währungsformat (`CHF 1'299.–`).
* **Feed-Karten Button:** Jede Produktkarte (z.B. auf `/neue-toppreise`) zeigt bei Hover/Fokus rechts neben dem Preis eine `🔔`-Glocke, um den Preisalarm direkt aus der Übersicht mit einem Klick zu öffnen, ohne Titeltexte oder Websearch-Icons zu überdecken.
* **Modi:** **Nur Ausfüllen** (Standard: manuell prüfen und absenden) oder **Auto-Submit** (akzeptiert AGB und sendet direkt ab; schliesst erst nach bestätigter Server-Übermittlung).

### 💬 1-Klick Discord Deal-Sharing (`📤`)

* **Interaktive Vorschau, eigener Kommentar & Multi-Channel:** Verifizierte Tiefstpreis-Karten zeigen bei Hover einen `📤`-Button. Ein Klick öffnet ein Vorschau-Modal mit formatiertem Markdown und Bildvorschau, optionalem Kommentarfeld (für Gutscheincodes, Bedingungen oder KI-Zusammenfassungen mit Live-Markdown-Vorschau, automatischer Link-Maskierung, Tracking-Param-Bereinigung und `Ctrl+Enter`-Schnellversand — sprengt der Kommentar das Discord-Limit von 2000 Zeichen, wird er in einer eigenen Antwort-Vorschau angezeigt und ohne Link-Trennung in sequenziellen Thread-Antworten gesendet) sowie Aktions-Buttons für jeden konfigurierten Kanal (z.B. `#deals`, `#gaming`).
* **Mehrere Webhook-Kanäle:** Beliebig viele benannte Discord-Webhooks in den Einstellungen verwalten (vertraulich in `GM_setValue`, nie exportiert oder committet).
* **High-DPI Chart & Produktbild:** Rendert den Preisverlauf mit Achsenraster als PNG und hängt ihn zusammen mit dem Produktbild an (dient in Foren-Kanälen als Thread-Vorschau), inklusive automatischem Amazon-Keepa-Verlauf bei Amazon-Deals.
* **Layout-Baukasten:** Eigene Nachrichtenstruktur mit Tokens (`{title}`, `{price}`, `{dealer}`, `{offers}`, `{prevlow}`, `{median}`, `{ai}`, `{rating}`, `{comment}`, `{link}`), Presets (*Kompakt*, *Ausführlich*, *Minimal*), Live-Markdown-Vorschau und getrennten Embed-Schaltern.

---

## 🧭 Schnellübersicht Bedienung

| Element / Icon | Ort | Aktion |
| --- | --- | --- |
| **Sticky Filterleiste** | Oberhalb der Produktliste | Negativ-Begriffe, Mindestangebote und Filtergründe einstellen; Heatmap und Tiefstpreis-Sortierung umschalten; `⚖️`-Berechnungspopover öffnen. |
| **Kategorie-Baum (`▸`/`▾`)** | Linke Sidebar im Deal-Feed | Unterkategorien aufklappen, Kategorien durchsuchen oder zu Unter-Feeds springen. |
| **Eigener Deal-Feed (`Mein Feed`)** | Kopfzeile (Navbar-Button) | Öffnet/verlässt den eigenen Deal-Feed `/produktsuche#tp-feed` (aktiver Zustand in Toppreise-Blau hervorgehoben). |
| **Floating Verifizieren-CTA (`💰 N verifizieren`)** | Schwebend unten links | 1-Klick Batch-Verifizierung (auf `/neue-toppreise` inkl. `≥X%`-Schwelle; `🔄` Feed-Aktualisierung einheitlich auf `/neue-toppreise` & `Mein Feed`). |
| **Differenz-Badge (`🔍` / `⚖️`)** | Oben rechts auf Karte | Einzelprodukt prüfen oder Historie aktualisieren. |
| **Günstigster Händler (`🏬`)** | Neben Preis auf Karte | Direktlink zum Händlershop im neuen Tab; bei Hover Händler im Feed nachladen. |
| **Mini-Sparkline** | Unten auf geprüfter Karte | Klick öffnet den grossen interaktiven Preishistorien-Chart. |
| **Share-Button (`📤`)** | Unten links auf Deal-Karte | Öffnet Vorschau-Modal mit Text & PNG-Chart und teilt per Klick in den gewählten Discord-Kanal. |
| **Web-Suche & KI-Launcher (`🌐`)** | Hover am Produkttitel | Öffnet den Launcher für Google-Suche / Google-KI-Modus (`&udm=50`), OpenRouter `openrouter:web_search` (mit Einmal-Modellwahl) oder Legacy-Tavily. |
| **Batch-Aktionen (`⚡ N ▴`)** | Floating-CTA unten links | Scope-Wahl (`Ohne Gedimmte` / `Alle` / `Deals`), Markdown/TSV/CSV-Export, KI-Vergleich, Google-AI/OpenRouter-Einzelsuche, sequenzielle Preisalarme, Händler laden (+ `Auto`), Tabs, Discord Batch-Share & Toppreise-Vergleich. |
| **Einstellungen-Button (`⚙️`)** | Schwebend unten rechts | Öffnet das gekapselte Shadow-DOM-Einstellungsmenü. |

### ⌨️ Tastatur-Shortcuts

| Taste | Kontext | Aktion |
| --- | --- | --- |
| `/` | Beliebig auf Listenseiten | Fokussiert sofort das Texteingabefeld des Negativ-Filters (inaktiv bei Texteingabe). |
| `Escape` | Einstellungsdialog oder Filter | Schliesst das Einstellungsmenü bzw. hebt den Filter-Fokus auf. |

---

## 📑 Seitenkontexte & Variantenschutz

Das Skript passt seine Oberfläche automatisch an den jeweiligen Seitentyp an:

![Variantengruppierung und Inline-Pills in der Produktsuche](docs/shots/03-search-cards.webp)

| # | Element | Beschreibung |
|---|---|---|
| ① | **Verifizierte Rabatt-Pill** | Kompakte einzeilige Pill neben dem Produkttitel für geprüfte Tiefstpreise. |
| ② | **Ungeprüft-Pill** | Gestreiftes Hinweissignal für noch nicht geprüfte Varianten (Klick startet Prüfung). |

* **Tiefstpreis-Feeds (`/neue-toppreise`):** Zeigt die vollständige Toolbar mit konsolidiertem Filter-Button (`🧹 Filter (N)`), Heatmap, `💎 Tiefstpreis-Sortierung`, Batch-Scanner und Berechnungsparametern (`⚖️`).
* **Eigener Tiefstpreis-Feed (`Mein Feed` unter `/produktsuche#tp-feed`):** Persönlicher chronologischer Deal-Feed auf Basis von Toppreises serverseitiger `Preiseinschätzung` (Standard: `sehr niedrig`; `bisher tiefster` & `Tiefstpreis 12 Mt.` wählbar) und Multi-Kategorie-Abruf (`cpsids=`, Standard: Sync der ignorierten Kategorien von `/neue-toppreise`, optional Unterkategorie-Suche & Händlerfilter `d~`). Aktualisiert über den Floating-CTA (`🔄` oder `0 verifizieren`, ohne automatische Preis-Verifizierung), isoliert Preisalarm-Dialoge innerhalb von `#tp-feed` und bietet am Fuss aufgeklappter Kategorien gezieltes Nachladen (`Weitere Deals in „…“ laden`) samt `Rückgängig`-Undo-Toast. Bei >60 Deals werden jeweils 60 Karten gerendert (`+N einblenden` / `Alle`). Zeigt Sichtungen (`● Neu`, `📉 Weiter gefallen`, `✓ Geprüft vor X`), sichtbare Header-Zähler inkl. `(N gefiltert)`, `🕒 Entdeckt`-Sortierung (wechselseitig zu `💎 Tiefstpreis-Sortierung`) und `💎 Top-Treffer`-Kennzeichnung.
* **Katalog- & Suchergebnisse (`/produktsuche/...`):** Kompakte Leiste mit vollständigem Schutz für Produktvarianten-Serien (`.Plugin_ProductCollItem`). Gruppierte Produktfamilien (z. B. AirPods mit oder ohne Ladecase) bleiben stets als geschlossene Einheit erhalten; das Bootstrap-Layout wird nie zerrissen. Platzsparende 1-Zeilen-Pills (`.tp-deal-pill`) sitzen sauber neben den Produkttiteln. Vollständige Unterstützung aller Katalogansichten:
  * **Expertenansicht:** Preisalarm-Glocke sitzt inline vor der Deal-Pill innerhalb der Kartenbegrenzung.
  * **Listenansicht:** Versandkostentext bricht sauber um ohne horizontalen Überlauf; Direktsprung zum günstigsten Händler (`🏬`) ist sowohl am Preis als auch in der Aktionsleiste neben der Alarm-Glocke platziert.
* **Produkt-Detailseiten (`/preisvergleich/...-p...`):** Filterleiste wird ausgeblendet und durch vollständige Feature-Parität ergänzt: dezidiertes Tiefstpreis-/Aufschlag-Badge (`🌟 Allzeit-Tiefstpreis` / `⚠️ Tiefstpreis...`), inline 1-Klick Review- & KI-Suche (`🌐`) am H1-Titel, transparente Deal-Subline (`📉 Vor-Tief` & `Ø Rollierender Median`) unter dem Versandtext, 1-Klick Discord-Share (`📤`) neben der Preisalarm-Glocke sowie interaktive Mini-Sparkline unter dem Chart (Klick öffnet das interaktive SVG-Diagramm-Modal mit Keepa-Integration und Bildexport). Koexistiert nahtlos mit Toppreises neuem nativen 5-Stufen-Preisbewertungs-Widget (`Plugin_PriceRating`, 3M/12M Ausreisser-bereinigter Referenzpreis); liest Stufe, üblichen Preis und Status-Highlights für Telemetrie und Discord-Payloads aus.

---

## ⚙️ Einstellungen & Konfiguration

Klick auf das **Zahnrad-Symbol (`⚙️`)** unten rechts öffnet das Einstellungsmenü (`#tp-root`). Dank gekapseltem Shadow DOM und nativem HTML5 `<dialog>` (`showModal()`) im Top Layer des Browsers ist es immun gegen CSS- und z-Index-Konflikte der Hauptseite. `⚙️` gedrückt halten (600ms) oder `Shift+Klick` öffnet das **Dev-Diagnose-Log** (`#tp-diag-dialog`) mit Live-Status, redigierten Sitzungslogs (`Sitzung`) und persistentem Warn-/Fehlerverlauf (`Langzeit (N)`, max. 300 Einträge). Gegliedert in Basis- und Erweiterte Einstellungen:

### Basis-Einstellungen (Bereiche 1–5: Ansicht, Deals & Sortieren, Filtern, Web-Suche, Preisalarm)

![Shadow DOM Einstellungen: Basis-Bereiche](docs/shots/04a-settings-core.webp)

| # | Einstellung / Bereich | Beschreibung |
|---|---|---|
| ① | **🖥️ Ansicht** | Regelt Deckkraft gedimmter Angebote, Deal-Intensität, Werbe-Ausblendung, Mini-Preiskurven & Keepa-Verlauf. |
| ② | **💎 Deals & Sortieren** | Tiefstpreis-Sortierung (`💎`), Angebots-/Rabatt-Sortierung sowie einklappbare Berechnungsparameter & Prüfung. |
| ③ | **🧹 Filtern** | Seitentyp-Profile (`Neue Toppreise`, `Mein Feed`, Suche/Katalog) und Preis-Toleranz (%) für Händler-Bestpreis. |
| ④ | **🌐 Web-Suche** | 1-Klick-Google-Suche (`{preis}`-Token) sowie einklappbare Unterbereiche für Google, OpenRouter, Tavily & Batch. |
| ⑤ | **🔔 Preisalarm** | Automatische Vorbelegung von Zielpreis in Prozent (5%–99%), Laufzeit & Auto-Submit. |

### Erweiterte Einstellungen (Bereiche 6–8: Discord Share, Daten/Cache & Über)

![Shadow DOM Einstellungen: Erweiterte Bereiche](docs/shots/04b-settings-advanced.webp)

| # | Einstellung / Bereich | Beschreibung |
|---|---|---|
| ① | **💬 Discord Share** | Vertrauliche Webhook-Kanäle plus einklappbare Embed-Optionen und Layout-Baukasten. |
| ② | **💾 Daten & Cache** | Einklappbare Bereiche für Cache/Autofetch/TTLs, JSON-Export/Import und Gefahrenzone (`🧨`) am Ende. |
| ③ | **ℹ️ Über & Hilfe** | Live-Version & Script-Handler, Links zu Repo, Doku/Demos, Issues & Script-Update sowie Diagnose-Log-Button. |

1. **🖥️ Ansicht:** Deckkraft für gedimmte Karten, Deal-Intensität / Heatmap-Stärke (20%–100%), Werbeplätze/Banner ausblenden, Mini-Preiskurven (Sparklines) und Amazon Keepa-Verlauf.
2. **💎 Deals & Sortieren:** Tiefstpreis-Sortierung nach Gewichteter Differenz (`💎`), Angebots-/Rabatt-Sortierung (`Standard`, `Meiste ⬇`, `Wenigste ⬆`, `% Rabatt ⬇`) sowie einklappbare **Berechnungsparameter & Prüfung** (Gewichtung Rekord vs. Ø, Mindest-Datenpunkte, Median-Zeitraum, Prüf-Vorauswahl für Batch-Check, `inkl. Versand`).
3. **🧹 Filtern:** Seitentyp-Profile merken (`Neue Toppreise`, `Mein Feed`, `Suche & Katalog`), aktives Profil und Preis-Toleranz (%) für Händler-Bestpreis.
4. **🌐 Web-Suche:** Schalter für Suche (`🌐`), anpassbare Prompts für Einzel-Suche (`[Produkt]`, `{preis}`) sowie **KI-Vergleich Prompt & Produktdaten-Payload** (`{anzahl}`, `{angebote}`, `{nr}`, `{titel}`, `{preis}`, `{rabatt}`, `{tief}`, `{median}`, `{haendler}`, `{offerten}`, `{specs}`, `{url}`) mit Live-Vorschau, KI-Anbieter-Auswahl sowie einklappbare Unterbereiche für **Google-Suche** (`&udm=50`), **OpenRouter `openrouter:web_search`**, **Tavily KI-Suche** und **Batch-Aktionen** (Batch-KI-Ziel & Bestätigung ab N Karten).
5. **🔔 Preisalarm:** Zielpreis-Prozentsatz (5%–99%, Standard 60%), Laufzeit (3, 6, 12, 24 Monate) und automatisches Absenden & Schliessen.
6. **💬 Discord Share:** Vertrauliche Webhook-Kanäle (nur lokal in `GM_setValue`) plus einklappbare **Embed- & Foren-Optionen** und **Nachrichten-Layout (Baukasten)** (`{title}`, `{price}`, `{ai}`, `{comment}`, etc.).
7. **💾 Daten & Cache:** Einklappbare Unterbereiche für **Cache, Abruf & Limits** (IndexedDB-Cache-Zähler & leeren `🗑️`, Deal-Sichtungen leeren `👁️ Sichtungen leeren`, Händler-Autoload, TTLs, RAM/Disk-Limits), **Sicherung** (JSON-Export/Import) und **Gefahrenzone** (`🧨 Alle Daten löschen`) ganz unten.
8. **ℹ️ Über & Hilfe:** Aktuelle Version & Script-Handler, Autor/MIT-Lizenz, direkte Links zu GitHub Repository, Doku & Video-Demos, Issues und Userscript-Update sowie `🛠️ Dev-Diagnose-Log öffnen`.

---

## 🔒 Datenschutz, Speicherung & Berechtigungen

* **Lokaler Cache:** Preishistorien (`tp_hist_v1_*`), chronologische Deal-Sichtungen und Feed-Snapshots liegen in **IndexedDB (`tp_suite_idb_v1`)** mit synchroner RAM-LRU-Hydration (Standard: 2'000 RAM / 2'000 Disk, bis 5'000) und `localStorage`-Fallback und werden per TTL bereinigt (48h für gültige Daten, 2h für nicht verfügbare Charts).
* **2-Ebenen-Persistenz:** Einstellungen und Negativfilter nutzen ein ausfallsicheres System (`GM_setValue` / `GM_getValue` mit automatischem `localStorage`-Backup), das Skript-Neuinstallationen übersteht.
* **Sicherheit vertraulicher Keys:** Webhook-URL, OpenRouter- und Tavily-API-Key werden ausschliesslich im privaten Userscript-Manager-Speicher (`GM_setValue`) gehalten. Sie gelangen **niemals** in das seitenlesbare `localStorage` und werden bei JSON-Exporten automatisch entfernt.
* **Erforderliche Berechtigungen:**
  * `GM_getValue` / `GM_setValue` / `GM_deleteValue`: Isolierte Speicherung der Einstellungen sowie des Langzeit-Diagnose-Logs (`DIAG_PERSISTENT_LOG`, max. 300 Warn/Err-Einträge).
  * `GM_xmlhttpRequest` (`@connect toppreise.ch`, `@connect discord.com`, `@connect api.tavily.com`, `@connect openrouter.ai`, `@connect graph.keepa.com`, `@connect keepa.com`): Für Produktbilder, Discord-Webhooks, Amazon-Keepa-Preisverläufe und OpenRouter/Tavily Web-Synthese.
  * `GM_openInTab`: Öffnet Batch-Tabs (Produkt/Händler/Google AI) im Hintergrund ohne Popup-Blocker.

---

## 🛠️ Architektur & Entwicklung

Der Quellcode ist modular in 87 ESM-Dateien unter `src/` gegliedert und wird durch `tools/build.js` in exakter Ladereihenfolge gebündelt. Weiterführende Komponenten in diesem Verzeichnis: [Headless Deal-Scanner-Worker (`worker/`)](worker/README.md) und [Dokumentationsseite (`site/`)](site/README.md).

```text
src/
├── domain/       # Reine Preisberechnung, Ausreisser-Filter, Deal-Scoring & Custom-Feed-Query-Engine
├── scanner/      # LRU/IndexedDB-Cache & ratenbegrenzter Batch-Scanner
├── page/         # DOM-Selektoren, Seiten-Adapter, Extraktion & Grid-Sortierung
├── state/        # Konfigurationsschema, Migrationen, GM/Storage-Sync, IndexedDB & Sichtungs-Ledger
├── ui/           # Styles, Shadow DOM, Modal, Filterleiste, Custom-Feed-UI, Badges & Sparklines
├── features/     # Custom-Feed-Fetcher, Discord-Webhook, Preisalarm-Autofill & Detailseiten-Logik
└── app.js        # Pipeline-Einstiegspunkt, MutationObserver & Lebenszyklus
```

### Build-Pipeline & Quality-Gates

```bash
# Erzeugt toppreise.user.js aus src/
node toppreise/tools/build.js

# Prüft Bundle-Integrität gegen Drift (CI-Gate)
node toppreise/tools/build.js --check

# Erzeugt paralleles Beta-Userscript (toppreise/toppreise.beta.user.js)
npm run build:beta

# Prüft Modulgrenzen (nur Grössenwarnung, nicht blockierend; anpassbar per --warn-kb=<KB> oder TP_MODULE_WARN_KB)
node toppreise/tools/check-modules.js

# Überprüft die JavaScript-Syntax des Bundles
node --check toppreise/toppreise.user.js
```

### 🧪 Testausführung

```bash
# Schnelle Unit-Tests (~40ms, ohne Browser-Overhead)
node --test toppreise/tests/unit/*.test.js

# Gezielte Logik-Tests via pytest
venv/bin/pytest toppreise/tests/test_price_logic.py

# Offline-Selektor- & Drift-Tests gegen Live-Snapshots
venv/bin/pytest toppreise/tests/test_site_drift.py

# Live-Selektoren auf DOM-Drift prüfen (Dry-Run)
npm run fixtures:check

# Live-Snapshots aktualisieren und mock_toppreise.html neu erzeugen
npm run fixtures:update

# Playwright Browser-Regressionstests (~40s)
venv/bin/pytest toppreise/tests/test_catalog_layout.py
```
