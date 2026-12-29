// DOM-Orchestrierung. Holt sich den fertigen Prüfablauf aus js/pruefung.js
// (dort steckt die eigentliche Logik, ganz ohne DOM) und zeigt dessen
// Ergebnis nur noch an. DNS-Inhalte sind fremde Daten und werden deshalb
// ausschließlich per textContent gesetzt, nie per innerHTML.
import { ermittleDomain, DOMAIN_FEHLER } from './domain.js';
import { frageDns } from './dns.js';
import { fuehrePruefungDurch } from './pruefung.js';

const form = document.getElementById('check-form');
const eingabeFeld = document.getElementById('domain-eingabe');
const fehlerBox = document.getElementById('eingabe-fehler');
const ladenAnzeige = document.getElementById('lade-anzeige');
const ergebnisListe = document.getElementById('ergebnis-liste');
const ergebnisZusammenfassung = document.getElementById('ergebnis-zusammenfassung');
const geprueftDomainText = document.getElementById('geprueft-domain');
const absenden = document.getElementById('absenden');

const STATUS_WORT = {
  gruen: 'Grün',
  gelb: 'Gelb',
  rot: 'Rot',
  grau: 'Konnte nicht geprüft werden',
  info: 'Info',
};

function leeren(element) {
  while (element.firstChild) element.removeChild(element.firstChild);
}

function erzeugeKarte({ name, status, titel, bedeutung, aktion, raw, quelle }) {
  const karte = document.createElement('li');
  karte.className = `karte karte--${status}`;

  const kopf = document.createElement('div');
  kopf.className = 'karte__kopf';

  const ampel = document.createElement('span');
  ampel.className = `ampel ampel--${status}`;
  ampel.setAttribute('aria-hidden', 'true');

  const wort = document.createElement('span');
  wort.className = 'karte__wort';
  wort.textContent = STATUS_WORT[status] || status;

  const name_ = document.createElement('span');
  name_.className = 'karte__name';
  name_.textContent = name;

  kopf.append(ampel, name_, wort);

  const titelEl = document.createElement('h3');
  titelEl.className = 'karte__titel';
  titelEl.textContent = titel;

  const bedeutungEl = document.createElement('p');
  bedeutungEl.className = 'karte__satz';
  bedeutungEl.textContent = bedeutung;

  karte.append(kopf, titelEl, bedeutungEl);

  if (aktion) {
    const aktionEl = document.createElement('p');
    aktionEl.className = 'karte__satz karte__satz--aktion';
    const label = document.createElement('strong');
    label.textContent = 'Was du tun kannst: ';
    aktionEl.append(label, document.createTextNode(aktion));
    karte.append(aktionEl);
  }

  if (raw) {
    const details = document.createElement('details');
    details.className = 'karte__rohdaten';
    const summary = document.createElement('summary');
    summary.textContent = quelle ? `Rohen Eintrag anzeigen (${quelle})` : 'Rohen Eintrag anzeigen';
    const pre = document.createElement('pre');
    pre.textContent = raw;
    details.append(summary, pre);
    karte.append(details);
  }

  return karte;
}

function erzeugeGesamturteilKarte(urteil) {
  const karte = document.createElement('li');
  karte.className = `karte karte--gesamturteil karte--${urteil.status}`;

  const kopf = document.createElement('div');
  kopf.className = 'karte__kopf';
  const ampel = document.createElement('span');
  ampel.className = `ampel ampel--${urteil.status}`;
  ampel.setAttribute('aria-hidden', 'true');
  const name_ = document.createElement('span');
  name_.className = 'karte__name';
  name_.textContent = 'Gesamturteil';
  const wort = document.createElement('span');
  wort.className = 'karte__wort';
  wort.textContent = STATUS_WORT[urteil.status] || urteil.status;
  kopf.append(ampel, name_, wort);

  const titelEl = document.createElement('h2');
  titelEl.className = 'karte__titel karte__titel--gross';
  titelEl.textContent = urteil.titel;

  const bedeutungEl = document.createElement('p');
  bedeutungEl.className = 'karte__satz';
  bedeutungEl.textContent = urteil.bedeutung;

  const aktionEl = document.createElement('p');
  aktionEl.className = 'karte__satz karte__satz--aktion';
  const label = document.createElement('strong');
  label.textContent = 'Nächster Schritt: ';
  aktionEl.append(label, document.createTextNode(urteil.aktion));

  karte.append(kopf, titelEl, bedeutungEl, aktionEl);
  return karte;
}

function erzeugeGlobaleMeldung(titel, text) {
  const karte = document.createElement('li');
  karte.className = 'karte karte--rot karte--global';

  // Der Status steht in Punkt und Wort, nicht mehr in einem Randstreifen -
  // deshalb bekommt auch diese Karte den gleichen Kopf wie MX/SPF/DMARC.
  const kopf = document.createElement('div');
  kopf.className = 'karte__kopf';
  const ampel = document.createElement('span');
  ampel.className = 'ampel ampel--rot';
  ampel.setAttribute('aria-hidden', 'true');
  const wort = document.createElement('span');
  wort.className = 'karte__wort';
  wort.textContent = STATUS_WORT.rot;
  kopf.append(ampel, wort);

  const titelEl = document.createElement('h3');
  titelEl.className = 'karte__titel';
  titelEl.textContent = titel;
  const textEl = document.createElement('p');
  textEl.className = 'karte__satz';
  textEl.textContent = text;
  karte.append(kopf, titelEl, textEl);
  return karte;
}

function setzeLadezustand(aktiv) {
  ladenAnzeige.hidden = !aktiv;
  absenden.disabled = aktiv;
  eingabeFeld.disabled = aktiv;
}

// Fehlertexte zu den Eingabefehler-Gründen aus js/domain.js#DOMAIN_FEHLER.
// MEHRDEUTIG (0.5.2): ein "@" taucht erst nach dem ersten "/", "?" oder "#"
// auf - das kann der Ortsteil einer Mailadresse mit Sonderzeichen sein oder
// der Teil einer Webadresse mit einer E-Mail im Pfad/Query. Beides lässt sich
// ohne Schema nicht zuverlässig unterscheiden - deshalb hier bewusst KEINE
// DNS-Abfrage, siehe js/pruefung.js und js/domain.js.
const EINGABEFEHLER_TEXT = {
  [DOMAIN_FEHLER.LEER]: 'Bitte gib eine Domain, E-Mail-Adresse oder Internetadresse ein.',
  [DOMAIN_FEHLER.MEHRDEUTIG]:
    'Wir konnten nicht sicher erkennen, welche Domain du meinst. Bitte gib nur die Domain ein, zum Beispiel beispiel.de.',
  [DOMAIN_FEHLER.UNGUELTIG]: 'Das sieht nicht nach einer gültigen Domain aus. Bitte prüfe die Eingabe.',
};

form.addEventListener('submit', async (ereignis) => {
  ereignis.preventDefault();
  leeren(fehlerBox);
  leeren(ergebnisListe);
  ergebnisZusammenfassung.textContent = '';
  ergebnisZusammenfassung.classList.remove('sr-only');
  geprueftDomainText.textContent = '';

  const eingabe = eingabeFeld.value;

  // Günstige, rein synchrone Vorprüfung (dieselbe Funktion, die
  // fuehrePruefungDurch unten ohnehin selbst zuerst aufruft) - nur um zu
  // entscheiden, ob der Ladezustand gezeigt wird: bei einem Eingabefehler
  // (auch MEHRDEUTIG) läuft gar keine DNS-Abfrage, da soll auch kein
  // Ladezustand aufblitzen.
  const vorabDomainErgebnis = ermittleDomain(eingabe);
  if (vorabDomainErgebnis.ok) {
    setzeLadezustand(true);
  }

  try {
    const ablauf = await fuehrePruefungDurch(eingabe, { frageDns });

    if (ablauf.art === 'eingabefehler') {
      const text = EINGABEFEHLER_TEXT[ablauf.grund] || EINGABEFEHLER_TEXT[DOMAIN_FEHLER.UNGUELTIG];
      const p = document.createElement('p');
      p.textContent = text;
      p.setAttribute('role', 'alert');
      fehlerBox.append(p);
      eingabeFeld.focus();
      return;
    }

    const { domainErgebnis } = ablauf;
    geprueftDomainText.textContent = domainErgebnis.wurdeUmgewandelt
      ? `Geprüfte Domain: ${domainErgebnis.eingabe} (als ${domainErgebnis.domain} an den DNS-Dienst gesendet)`
      : `Geprüfte Domain: ${domainErgebnis.domain} (wird an den DNS-Dienst von Cloudflare gesendet)`;

    if (ablauf.art === 'nxdomain') {
      ergebnisListe.append(
        erzeugeGlobaleMeldung(
          'Diese Domain scheint es nicht zu geben',
          'Der DNS-Dienst kennt diese Domain gar nicht. Bitte prüfe die Schreibweise.',
        ),
      );
      ergebnisZusammenfassung.classList.remove('sr-only');
      ergebnisZusammenfassung.textContent = 'Ergebnis: Domain nicht gefunden.';
      return;
    }

    const { mx, spf, dmarc, urteil } = ablauf;
    ergebnisListe.append(erzeugeGesamturteilKarte(urteil));

    const eintraege = [
      { name: 'MX (Mail-Empfang)', ...mx },
      { name: 'SPF', ...spf },
      { name: 'DMARC', ...dmarc },
    ];
    for (const eintrag of eintraege) {
      ergebnisListe.append(erzeugeKarte(eintrag));
    }

    // Die Gesamturteil-Karte zeigt Name und Titel jetzt selbst sichtbar an -
    // diese Zeile bliebe sonst eine sichtbare Dopplung. Sie bleibt im DOM und
    // aria-live, damit Screenreader den Abschluss der Prüfung weiter melden.
    ergebnisZusammenfassung.classList.add('sr-only');
    ergebnisZusammenfassung.textContent = `Gesamturteil: ${urteil.titel}.`;
  } catch (fehler) {
    ergebnisListe.append(
      erzeugeGlobaleMeldung(
        'Etwas ist schiefgelaufen',
        'Die Prüfung konnte nicht abgeschlossen werden. Bitte versuche es gleich noch einmal.',
      ),
    );
    ergebnisZusammenfassung.classList.remove('sr-only');
    ergebnisZusammenfassung.textContent = 'Ergebnis: Prüfung fehlgeschlagen.';
  } finally {
    setzeLadezustand(false);
  }
});

// Der Prüfen-Knopf startet in index.html bewusst deaktiviert (disabled) und
// wird erst hier, direkt nachdem der submit-Handler oben eingerichtet ist,
// wieder aktiviert. So kann nie ein Klick ohne eingerichtete Ereignis-
// behandlung beim Server landen (siehe auch die CSP form-action 'none' und
// das fehlende name-Attribut am Eingabefeld in index.html).
absenden.disabled = false;
