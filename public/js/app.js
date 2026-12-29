// DOM- und Netz-Orchestrierung. Holt sich die reine Auswertungslogik aus den
// anderen Modulen und zeigt deren Ergebnis an. DNS-Inhalte sind fremde Daten
// und werden deshalb ausschließlich per textContent gesetzt, nie per
// innerHTML.
import { ermittleDomain, elternDomains } from './domain.js';
import { frageDns, antwortWerte, DNS_STATUS, istFehlerStatus } from './dns.js';
import { parseSpfAntworten, bewerteSpf, ergaenzeMailkontext as spfMitMailkontext } from './spf.js';
import {
  parseDmarcAntworten,
  bewerteDmarc,
  waehleVererbteDmarcRegel,
  ergaenzeMailkontext as dmarcMitMailkontext,
} from './dmarc.js';
import { parseMxAntworten, bewerteMx } from './mx.js';
import { berechneGesamturteil } from './urteil.js';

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

function grauesErgebnis(titel, bedeutung) {
  return { status: 'grau', titel, bedeutung, aktion: null, raw: null };
}

function netzfehlerText(antwort) {
  return antwort.grund === 'timeout'
    ? 'Die Abfrage hat zu lange gedauert.'
    : 'Die Abfrage beim DNS-Dienst ist fehlgeschlagen. Das kann an deiner Internetverbindung liegen.';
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

// Löst einen redirect=-Verweis auf und liefert das Ergebnis in der Form, die
// js/spf.js#bewerteSpf erwartet (siehe dort für die drei möglichen "art"-Werte).
async function loeseSpfRedirectAuf(zielDomain) {
  const zielAntwort = await frageDns(zielDomain, 'TXT');
  if (!zielAntwort.ok) return { art: 'netzfehler' };
  if (istFehlerStatus(zielAntwort.daten.Status)) return { art: 'netzfehler' };
  if (zielAntwort.daten.Status === DNS_STATUS.NXDOMAIN) return { art: 'fehler' };
  const zielGeparst = parseSpfAntworten(antwortWerte(zielAntwort.daten, 16));
  if (!zielGeparst.gefunden || zielGeparst.mehrfach) return { art: 'fehler' };
  return { art: 'aufgeloest', all: zielGeparst.all };
}

async function pruefeDomain(domain) {
  const [mxAntwort, txtAntwort] = await Promise.all([
    frageDns(domain, 'MX'),
    frageDns(domain, 'TXT'),
  ]);

  const nxdomain =
    (mxAntwort.ok && mxAntwort.daten.Status === DNS_STATUS.NXDOMAIN) ||
    (txtAntwort.ok && txtAntwort.daten.Status === DNS_STATUS.NXDOMAIN);

  if (nxdomain) {
    return { nxdomain: true };
  }

  // --- MX ---
  let mxErgebnis;
  if (!mxAntwort.ok) {
    mxErgebnis = grauesErgebnis('MX konnte nicht geprüft werden', netzfehlerText(mxAntwort));
  } else if (istFehlerStatus(mxAntwort.daten.Status)) {
    mxErgebnis = grauesErgebnis(
      'MX konnte nicht geprüft werden',
      'Der DNS-Dienst konnte gerade keine eindeutige Antwort liefern.',
    );
  } else {
    mxErgebnis = bewerteMx(parseMxAntworten(antwortWerte(mxAntwort.daten, 15)));
  }

  // --- DMARC (mit Vererbung bei Subdomains, DNS Tree Walk nach RFC 9989) ---
  // Wird vor SPF ausgewertet, weil die SPF-Empfehlung wissen muss, ob DMARC
  // bereits auf quarantine/reject verschärft ist (dann ist ~all kein Mangel).
  let dmarcErgebnis;
  const eigeneDmarcAntwort = await frageDns(`_dmarc.${domain}`, 'TXT');
  if (!eigeneDmarcAntwort.ok) {
    dmarcErgebnis = grauesErgebnis('DMARC konnte nicht geprüft werden', netzfehlerText(eigeneDmarcAntwort));
  } else if (istFehlerStatus(eigeneDmarcAntwort.daten.Status)) {
    dmarcErgebnis = grauesErgebnis(
      'DMARC konnte nicht geprüft werden',
      'Der DNS-Dienst konnte gerade keine eindeutige Antwort liefern.',
    );
  } else {
    let geparst = parseDmarcAntworten(antwortWerte(eigeneDmarcAntwort.daten, 16));
    let abgeleitetVon = null;

    if (!geparst.gefunden) {
      // Alle Elternebenen parallel abfragen (nicht nacheinander) - die
      // Auswahl, welche Ebene gilt, übernimmt die reine, getestete Funktion
      // waehleVererbteDmarcRegel danach anhand der gesammelten Ergebnisse.
      const elternListe = elternDomains(domain);
      const elternAntworten = await Promise.all(elternListe.map((eltern) => frageDns(`_dmarc.${eltern}`, 'TXT')));
      const ebenen = elternListe.map((eltern, i) => {
        const antwort = elternAntworten[i];
        if (!antwort.ok || istFehlerStatus(antwort.daten.Status)) {
          return { domain: eltern, ok: false };
        }
        return { domain: eltern, ok: true, geparst: parseDmarcAntworten(antwortWerte(antwort.daten, 16)) };
      });
      const auswahl = waehleVererbteDmarcRegel(ebenen);
      if (auswahl.art === 'grau') {
        dmarcErgebnis = grauesErgebnis(
          'DMARC konnte nicht vollständig geprüft werden',
          'Beim Nachsehen in einer übergeordneten Domain ist eine Abfrage fehlgeschlagen.',
        );
      } else if (auswahl.art === 'gefunden') {
        geparst = auswahl.geparst;
        abgeleitetVon = auswahl.domain;
      }
    }

    if (!dmarcErgebnis) {
      dmarcErgebnis = bewerteDmarc({ geparst, eigeneDomain: domain, abgeleitetVon });
    }
  }

  // --- SPF ---
  let spfErgebnis;
  if (!txtAntwort.ok) {
    spfErgebnis = grauesErgebnis('SPF konnte nicht geprüft werden', netzfehlerText(txtAntwort));
  } else if (istFehlerStatus(txtAntwort.daten.Status)) {
    spfErgebnis = grauesErgebnis(
      'SPF konnte nicht geprüft werden',
      'Der DNS-Dienst konnte gerade keine eindeutige Antwort liefern.',
    );
  } else {
    const spfGeparst = parseSpfAntworten(antwortWerte(txtAntwort.daten, 16));
    let redirect = null;
    if (spfGeparst.gefunden && !spfGeparst.mehrfach && !spfGeparst.all && spfGeparst.redirect) {
      redirect = await loeseSpfRedirectAuf(spfGeparst.redirect);
    }
    spfErgebnis = bewerteSpf(spfGeparst, { redirect, dmarcVerschaerft: dmarcErgebnis.status === 'gruen' });
  }

  return { nxdomain: false, mx: mxErgebnis, spf: spfErgebnis, dmarc: dmarcErgebnis };
}

function setzeLadezustand(aktiv) {
  ladenAnzeige.hidden = !aktiv;
  absenden.disabled = aktiv;
  eingabeFeld.disabled = aktiv;
}

form.addEventListener('submit', async (ereignis) => {
  ereignis.preventDefault();
  leeren(fehlerBox);
  leeren(ergebnisListe);
  ergebnisZusammenfassung.textContent = '';
  ergebnisZusammenfassung.classList.remove('sr-only');
  geprueftDomainText.textContent = '';

  const eingabe = eingabeFeld.value;
  const domainErgebnis = ermittleDomain(eingabe);

  if (!domainErgebnis.ok) {
    const text =
      domainErgebnis.grund === 'leer'
        ? 'Bitte gib eine Domain, E-Mail-Adresse oder Internetadresse ein.'
        : 'Das sieht nicht nach einer gültigen Domain aus. Bitte prüfe die Eingabe.';
    const p = document.createElement('p');
    p.textContent = text;
    p.setAttribute('role', 'alert');
    fehlerBox.append(p);
    eingabeFeld.focus();
    return;
  }

  setzeLadezustand(true);
  geprueftDomainText.textContent = domainErgebnis.wurdeUmgewandelt
    ? `Geprüfte Domain: ${domainErgebnis.eingabe} (als ${domainErgebnis.domain} an den DNS-Dienst gesendet)`
    : `Geprüfte Domain: ${domainErgebnis.domain} (wird an den DNS-Dienst von Cloudflare gesendet)`;

  try {
    const ergebnis = await pruefeDomain(domainErgebnis.domain);

    if (ergebnis.nxdomain) {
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

    // MX beeinflusst, ob -all/p=reject sofort möglich wären (siehe
    // js/spf.js#ergaenzeMailkontext und js/dmarc.js#ergaenzeMailkontext).
    const empfaengtMails = ergebnis.mx.empfaengtMails !== false;
    const spf = spfMitMailkontext(ergebnis.spf, { empfaengtMails });
    const dmarc = dmarcMitMailkontext(ergebnis.dmarc, { empfaengtMails });

    const urteil = berechneGesamturteil({
      spfStatus: ergebnis.spf.status,
      spfCode: ergebnis.spf.code,
      dmarcStatus: ergebnis.dmarc.status,
      dmarcAktion: ergebnis.dmarc.aktion,
    });
    ergebnisListe.append(erzeugeGesamturteilKarte(urteil));

    const eintraege = [
      { name: 'MX (Mail-Empfang)', ...ergebnis.mx },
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
