# Mail-Check

Ein kleines Werkzeug, das in einfacher Sprache zeigt, ob eine Domain gegen gefälschte Mails
abgesichert ist. Du gibst eine Domain, eine E-Mail-Adresse oder eine Webadresse ein, Mail-Check
kürzt sie auf die Domain und prüft drei DNS-Einträge:

- **MX** - nur zur Einordnung: Empfängt die Domain überhaupt Mails? Fließt bewusst nicht in die
  Bewertung ein und bekommt deshalb keine Ampelfarbe, sondern ein neutrales "Info"-Label.
- **SPF** ([RFC 7208](https://www.rfc-editor.org/info/rfc7208)) - Welche Server dürfen in ihrem
  Namen senden?
- **DMARC** ([RFC 9989](https://www.rfc-editor.org/info/rfc9989)) - Was soll mit Mails passieren,
  die weder SPF noch DKIM bestehen?

Ganz oben steht ein **Gesamturteil**, das die eigentliche Frage der Seite beantwortet ("Kann
jemand in deinem Namen Mails verschicken?"). Es hängt vor allem an DMARC, nicht an SPF: SPF prüft
nur den unsichtbaren "Envelope From", die sichtbare Absenderadresse im Posteingang schützt erst
DMARC mit `p=quarantine` oder `p=reject`. Je Befund gibt es außerdem eine eigene Ampel mit Wort
(nie nur Farbe), einen Satz zur Bedeutung, einen Satz zur Handlungsempfehlung und den rohen
DNS-Eintrag zum Aufklappen.

## Starten

Kein Build-Schritt, kein npm install nötig. Mail-Check ist reines HTML/CSS/JavaScript und läuft
komplett im Browser. Weil die Seite ES-Module lädt, muss sie über einen lokalen Webserver
aufgerufen werden (nicht per `file://`):

```
python3 -m http.server 8899 --directory public
```

Danach im Browser `http://localhost:8899/` öffnen.

## Tests

Die Auswertungslogik (SPF, DMARC, MX, Domain-Erkennung, Gesamturteil) ist von DOM und Netzzugriff
getrennt und mit Node's eingebautem Testläufer getestet, ganz ohne zusätzliche Abhängigkeit:

```
npm test
```

## Warum kein DKIM?

DKIM braucht den Selektor, also den genauen DNS-Namen, unter dem der öffentliche Schlüssel
liegt - und jeder Mail-Anbieter wählt diesen Namen anders. Ohne den Selektor lässt sich DKIM von
außen nicht zuverlässig finden, deshalb prüfen wir es hier nicht.

## DMARC-Standard: RFC 9989

Mail-Check wertet DMARC nach [RFC 9989](https://www.rfc-editor.org/rfc/rfc9989.html) (Mai 2026)
aus, das die ältere RFC 7489 und RFC 9091 ausdrücklich ablöst. Wichtige Unterschiede zur alten
Fassung, die hier umgesetzt sind:

- `v=DMARC1` ist fallsensitiv und muss als erstes Tag stehen.
- Fehlt `p=`, oder ist `sp=`/`np=` (falls vorhanden) ungültig, prüft Mail-Check nach Abschnitt
  4.10.1 die `rua`-Adresse: Steht dort mindestens eine syntaktisch gültige Adresse, gilt der ganze
  Eintrag als `p=none` (mit Hinweis auf den vermutlichen Tippfehler). Ohne gültige `rua`-Adresse
  wendet Mail-Check DMARC für diesen Eintrag gar nicht an - das zählt als fehlerhaft, nicht als
  "kein DMARC".
- Das Tag `pct=` ist entfernt (historisch) und wird wie jedes unbekannte Tag ignoriert, nicht mehr
  geprüft oder in die Ampel eingerechnet.
- `t=` (Testmodus, `y`/`n`) wirkt laut Abschnitt 4.7 genau eine Stufe milder, nicht wie ein
  pauschales `p=none`: `t=y` bei `p=reject` wirkt wie `quarantine` (bleibt grün, mit Hinweis auf
  den Testmodus), `t=y` bei `p=quarantine` wirkt wie `none` (wird gelb). Bei `p=none` hat `t=y`
  keine Wirkung.
- Neu sind außerdem `np=` (Regel für nicht existierende Subdomains) und `psd=`
  (Public-Suffix-Domain-Markierung). Mail-Check liest `np=` mit, nutzt es aber nicht: eine nicht
  existierende Domain wird schon vorher als "gibt es nicht" abgefangen, bevor DMARC überhaupt
  geprüft wird. `psd=` fließt in die Vererbungslogik unten ein.

## Grenzen

- **SPF-Lookup-Grenze (RFC 7208):** Ein SPF-Eintrag darf insgesamt nicht mehr als zehn
  DNS-Nachschlagevorgänge auslösen. Das korrekt nachzuzählen, hieße jedem `include:` und jedem
  `redirect=` bis in die Tiefe zu folgen. Das macht Mail-Check nicht und zeigt diese Grenze deshalb
  nicht an, statt eine falsche Zahl zu behaupten.
- **SPF-Modifier:** Unbekannte `name=wert`-Begriffe (zum Beispiel `ra=` oder `rp=` mancher
  Anbieter) werden laut RFC 7208 ignoriert, nicht als Fehler gewertet. Nur ein unbekannter
  *Mechanismus* (kein `name=wert`-Begriff und keine bekannte Form) bleibt ein Fehler.
- **DMARC-Vererbung per DNS Tree Walk (RFC 9989 Abschnitt 4.10/4.10.1/4.10.2):** Hat eine Subdomain
  keinen eigenen DMARC-Eintrag, fragt Mail-Check parallel (nicht nacheinander) bei allen
  übergeordneten Domains nach (`sub.beispiel.de` → `beispiel.de` → `de` ...) - eine vollständige
  [Public-Suffix-Liste](https://publicsuffix.org/) wird dafür nicht gebraucht. Hat die geprüfte
  Domain 8 oder mehr Labels, kürzt Mail-Check für die erste Abfrage direkt auf 7 Labels (RFC-Beispiel:
  bei 13 Labels sind das die 7 richtigen Abfragen, nicht 7 Abfragen ab der höchsten Ebene, die die
  eigentliche Domain nie erreichen würden), danach geht es wieder Label für Label aufwärts, bis
  höchstens 8 Abfragen insgesamt gelaufen sind.
  Die Auswahl, welcher gefundene Eintrag gilt, ist eine reine, eigens getestete Funktion
  (`waehleVererbteDmarcRegel` in `public/js/dmarc.js`): Die Suche stoppt **nur** bei einem Eintrag mit
  `psd=n` (das ist selbst die Organisationsdomain) oder `psd=y` (die Organisationsdomain liegt eine
  Ebene darunter, deren Regel also direkt übernommen wird - sie wurde ja bereits ohne eigenen
  Treffer durchlaufen). Ohne `psd=n`/`psd=y` läuft die Suche bis zur letzten Ebene durch, und es
  gewinnt der gültige Eintrag mit den wenigsten Labels (RFC-Beispiel: Einträge bei
  `mail.example.com` und `example.com` → `example.com` gilt). Schlägt eine Abfrage fehl, bevor eine
  dieser Stopp-Bedingungen erreicht ist, ist das Ergebnis grau statt geraten; eine fehlgeschlagene
  Abfrage, die den schon feststehenden Treffer nicht mehr ändern könnte, bleibt ohne Wirkung.
- **`redirect=` bei SPF:** Hat ein SPF-Eintrag keine eigene `all`-Regel, aber ein `redirect=`,
  schaut Mail-Check genau einen Schritt weit nach - nicht rekursiv durch mehrere Verweise. Schlägt
  diese eine Abfrage mit einem DNS-Fehler fehl, ist das Ergebnis grau (nicht rot); hat das Ziel
  selbst kein gültiges SPF, ist das Ergebnis rot.
- **DNS-Statuscodes:** Jeder DNS-Status außer "eindeutig gefunden" und "Domain existiert nicht"
  (zum Beispiel wenn der DNS-Dienst die Anfrage verweigert oder nicht beantworten kann) zählt
  überall als "konnte nicht geprüft werden" (grau) - nie als Rot oder Grün.
- **IP-Adressen und Schreibweise:** Eine eingegebene IP-Adresse wird abgelehnt (MX/SPF/DMARC lassen
  sich dafür nicht sinnvoll abfragen). Ein abschließender Punkt in der Eingabe (`beispiel.de.`,
  die DNS-Schreibweise für einen absoluten Namen) wird entfernt, es ist dieselbe Domain.
- **"Konnte nicht geprüft werden" ist kein Ergebnis:** Bei Netzfehlern, Zeitüberschreitungen oder
  einem DNS-Fehlerstatus zeigt Mail-Check das ehrlich als eigenen, grauen Zustand - nie als Rot oder
  Grün. Auch das Gesamturteil wird dann grau: Grau darf nie zu "gut" oder "schlecht" werden.
- **Empfehlungen, die Mail nicht kaputtmachen sollen:** Ratschläge, SPF mit `-all` abzuschließen
  oder DMARC zu verschärfen, weisen ausdrücklich darauf hin, vorher alle sendenden Dienste
  (Postfach, Shop, Newsletter, Kontaktformular) zu sammeln - sonst kann echte Mail verloren gehen.
  `~all` zusammen mit einer bereits verschärften DMARC-Regel (`quarantine`/`reject`) gilt dabei
  bewusst nicht als Mangel. Zeigt MX, dass die Domain gar keine Mails empfängt, weisen SPF und
  DMARC zusätzlich darauf hin, dass in diesem Fall auch sofort `-all` beziehungsweise `p=reject`
  infrage kommt - kein MX heißt aber nicht automatisch, dass auch nichts gesendet wird (zum
  Beispiel über ein Kontaktformular oder einen externen Versanddienst).

## Datenschutz

Mail-Check läuft vollständig im Browser, ohne eigenes Backend. Die eingegebene Domain wird per
DNS over HTTPS an `cloudflare-dns.com` geschickt, um die öffentlichen DNS-Einträge abzufragen.
Dabei sieht Cloudflare wie bei jeder Internetverbindung auch deine IP-Adresse. Mehr Daten als die
geprüfte Domain verlassen den Browser nicht. Die Seite setzt keine Cookies, speichert nichts und
lädt keine Schriften oder Skripte von anderen Servern.

## Aufbau

```
public/index.html      Seite, Formular, Ergebnisbereich
public/css/styles.css  Gestaltung, hell/dunkel über prefers-color-scheme
public/js/domain.js    Eingabe -> Domain (reine Logik, getestet)
public/js/txt.js       Geteilte TXT-Strings zusammenfügen (reine Logik, getestet)
public/js/spf.js       SPF-Eintrag auslesen und bewerten (reine Logik, getestet)
public/js/dmarc.js     DMARC-Eintrag auslesen und bewerten (reine Logik, getestet)
public/js/mx.js        MX-Einträge auslesen und bewerten (reine Logik, getestet)
public/js/urteil.js    Gesamturteil aus SPF+DMARC (reine Logik, getestet)
public/js/dns.js       DNS over HTTPS abfragen (Netzschicht)
public/js/app.js       Verbindet DNS-Abfragen, Auswertung und Anzeige
test/                  Tests für die reine Logik (node --test)
```

## Veröffentlichung

Läuft als Cloudflare Worker `mail-check`, der nur die Dateien aus `public/` ausliefert (siehe
`wrangler.jsonc`): <https://mail-check.technophobia.dev/>

```
npx wrangler deploy
```

## Lizenz

MIT, siehe [LICENSE](LICENSE). Copyright (c) 2026 technophobia.
