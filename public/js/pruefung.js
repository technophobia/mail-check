// Reiner Prüfablauf: verbindet DNS-Abfragen und Auswertungslogik zu einem
// Gesamtergebnis - OHNE DOM. app.js bindet das nur noch an die Oberfläche.
// Die DNS-Funktion kommt als Parameter rein (gleiche Signatur wie
// js/dns.js#frageDns: (name, typ) => Promise<{ok, daten|grund, ...}>), damit
// der komplette Ablauf in Tests mit einer nachgestellten DNS-Antwort
// durchlaufen werden kann, ganz ohne echtes Netz.
import { ermittleDomain, elternDomains } from './domain.js';
import { antwortWerte, DNS_STATUS, istFehlerStatus } from './dns.js';
import { parseSpfAntworten, bewerteSpf, ergaenzeMailkontext as spfMitMailkontext } from './spf.js';
import {
  parseDmarcAntworten,
  bewerteDmarc,
  waehleVererbteDmarcRegel,
  ergaenzeMailkontext as dmarcMitMailkontext,
} from './dmarc.js';
import { parseMxAntworten, bewerteMx } from './mx.js';
import { berechneGesamturteil } from './urteil.js';

export function grauesErgebnis(titel, bedeutung) {
  return { status: 'grau', titel, bedeutung, aktion: null, raw: null };
}

export function netzfehlerText(antwort) {
  return antwort.grund === 'timeout'
    ? 'Die Abfrage hat zu lange gedauert.'
    : 'Die Abfrage beim DNS-Dienst ist fehlgeschlagen. Das kann an deiner Internetverbindung liegen.';
}

// Löst einen redirect=-Verweis auf und liefert das Ergebnis in der Form, die
// js/spf.js#bewerteSpf erwartet:
//   { art: 'netzfehler' }                      - Zielabfrage fehlgeschlagen/DNS-Fehlerstatus
//   { art: 'fehler' }                          - Ziel existiert nicht, mehrfach oder selbst
//                                                 fehlerhaft (kein gültiges SPF)
//   { art: 'verkettet', ziel }                 - Ziel hat selbst kein all, sondern NUR einen
//                                                 weiteren redirect= - wird bewusst NICHT noch
//                                                 einen Schritt weiter verfolgt (siehe README,
//                                                 Abschnitt Grenzen), aber ehrlich als solches
//                                                 angezeigt statt als "unvollständig" getarnt
//   { art: 'aufgeloest', all, quelle }         - Ziel hat eine eigene all-Regel (oder keine, wenn
//                                                 all=null UND kein eigener redirect vorliegt)
export async function loeseSpfRedirectAuf(zielDomain, frageDns) {
  const zielAntwort = await frageDns(zielDomain, 'TXT');
  if (!zielAntwort.ok) return { art: 'netzfehler' };
  if (istFehlerStatus(zielAntwort.daten.Status)) return { art: 'netzfehler' };
  if (zielAntwort.daten.Status === DNS_STATUS.NXDOMAIN) return { art: 'fehler' };
  const zielGeparst = parseSpfAntworten(antwortWerte(zielAntwort.daten, 16));
  // zielGeparst.fehlerhaft wurde hier vor 0.5.2 nicht ausgewertet - ein
  // syntaktisch kaputtes Ziel wurde dadurch wie ein "neutrales, unvollständiges"
  // Ziel behandelt statt wie ein Fehler.
  if (!zielGeparst.gefunden || zielGeparst.mehrfach || zielGeparst.fehlerhaft) return { art: 'fehler' };
  if (!zielGeparst.all && zielGeparst.redirect) {
    return { art: 'verkettet', ziel: zielGeparst.redirect };
  }
  return { art: 'aufgeloest', all: zielGeparst.all };
}

// Führt MX/DMARC/SPF-Abfragen für eine bereits ermittelte Domain aus und gibt
// die drei Einzelergebnisse zurück (noch ohne Mailkontext-Zusatz und ohne
// Gesamturteil - das macht fuehrePruefungDurch unten).
export async function pruefeDomain(domain, frageDns) {
  const [mxAntwort, txtAntwort] = await Promise.all([frageDns(domain, 'MX'), frageDns(domain, 'TXT')]);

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
      redirect = await loeseSpfRedirectAuf(spfGeparst.redirect, frageDns);
    }
    spfErgebnis = bewerteSpf(spfGeparst, { redirect, dmarcVerschaerft: dmarcErgebnis.status === 'gruen' });
  }

  return { nxdomain: false, mx: mxErgebnis, spf: spfErgebnis, dmarc: dmarcErgebnis };
}

// Kompletter Ablauf von der Rohtext-Eingabe bis zum anzeigefertigen Ergebnis.
// Rückgabe, je nach Fall unterschiedlich geformt:
//   { art: 'eingabefehler', grund }                           - ermittleDomain war nicht ok
//   { art: 'nxdomain', domainErgebnis }                        - Domain existiert laut DNS nicht
//   { art: 'ergebnis', domainErgebnis, mx, spf, dmarc, urteil } - vollständiges Ergebnis
export async function fuehrePruefungDurch(eingabe, { frageDns }) {
  const domainErgebnis = ermittleDomain(eingabe);
  if (!domainErgebnis.ok) {
    return { art: 'eingabefehler', grund: domainErgebnis.grund };
  }

  const ergebnis = await pruefeDomain(domainErgebnis.domain, frageDns);
  if (ergebnis.nxdomain) {
    return { art: 'nxdomain', domainErgebnis };
  }

  // MX beeinflusst, ob -all/p=reject sofort möglich wären (siehe
  // js/spf.js#ergaenzeMailkontext und js/dmarc.js#ergaenzeMailkontext) - nur
  // bei bestätigtem Null-MX (empfaengtMails === false), nicht bei bloß
  // fehlendem MX (empfaengtMails === null, siehe js/mx.js).
  const empfaengtMails = ergebnis.mx.empfaengtMails !== false;
  const spf = spfMitMailkontext(ergebnis.spf, { empfaengtMails });
  const dmarc = dmarcMitMailkontext(ergebnis.dmarc, { empfaengtMails });

  const urteil = berechneGesamturteil({
    spfStatus: ergebnis.spf.status,
    spfCode: ergebnis.spf.code,
    dmarcStatus: ergebnis.dmarc.status,
    dmarcAktion: ergebnis.dmarc.aktion,
  });

  return { art: 'ergebnis', domainErgebnis, mx: ergebnis.mx, spf, dmarc, urteil };
}
