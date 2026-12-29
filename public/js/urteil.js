// Reine Logik: fasst die SPF- und DMARC-Einzelergebnisse zu einem
// Gesamturteil zusammen, das direkt die Frage der Seite beantwortet ("Kann
// jemand in deinem Namen Mails verschicken?"). Kein DOM, kein Netzzugriff.
//
// MX fließt bewusst NICHT ein: MX beantwortet nur, ob die Domain Mails
// empfängt, nicht ob andere in ihrem Namen senden können.
//
// Die sichtbare Absenderadresse (die ein Mensch im Posteingang sieht) wird
// durch SPF allein nicht geschützt - SPF prüft nur den unsichtbaren
// "Envelope From". Erst DMARC entscheidet mit p=quarantine/p=reject, was mit
// einer Mail passiert, die nicht zusammenpasst. Deshalb hängt das
// Gesamturteil vor allem an DMARC, nicht an SPF - ABER: DMARC gilt laut
// RFC 9989 schon dann als bestanden, wenn SPF ODER DKIM eine ausgerichtete
// Pass-Authentifizierung liefert (RFC 7208 Abschnitt 5.1). Ein SPF-Eintrag,
// der wörtlich jeden Server erlaubt (+all), kann deshalb eine an sich strenge
// DMARC-Regel wirkungslos machen - das wird unten als eigener Fall behandelt,
// unabhängig vom DMARC-Status.
//
// spfCode kommt aus js/spf.js#bewerteSpf (siehe dort für die Bedeutung der
// einzelnen Codes: SPF_ERLAUBT_JEDEN, SPF_FEHLT, SPF_MEHRFACH, SPF_UNGUELTIG,
// SPF_GRAU, SPF_OK).
export function berechneGesamturteil({ spfStatus, spfCode, dmarcStatus, dmarcAktion }) {
  // Ein wirksames +all ist ein für sich genommen sicherer Befund (SPF war
  // dafür nicht grau) - das gilt deshalb auch dann, wenn DMARC selbst gerade
  // nicht geprüft werden konnte (grau). +all höhlt eine DMARC-Prüfung aus,
  // ganz gleich wie streng sie eingestellt ist, deshalb hier immer rot, noch
  // vor der allgemeinen grau-Regel.
  if (spfCode === 'SPF_ERLAUBT_JEDEN') {
    return {
      status: 'rot',
      titel: 'Ja, dein SPF-Eintrag erlaubt es jedem',
      bedeutung:
        'Dein SPF-Eintrag (+all) erklärt jeden Absender für echt. Damit bestehen auch gefälschte Mails die Prüfung, selbst wenn deine DMARC-Regel streng ist.',
      aktion:
        'Entferne +all aus dem SPF-Eintrag und setze stattdessen -all, sobald alle echten Server darin stehen.',
    };
  }

  if (spfStatus === 'grau' || dmarcStatus === 'grau') {
    return {
      status: 'grau',
      titel: 'Konnte nicht vollständig geprüft werden',
      bedeutung: 'SPF oder DMARC ließen sich gerade nicht zuverlässig abfragen.',
      aktion: 'Probier es gleich noch einmal, am besten über eine normale Internetverbindung.',
    };
  }

  if (dmarcStatus === 'gruen') {
    // DMARC erzwingt bereits quarantine oder reject - trotzdem kann ein
    // kaputter SPF-Eintrag eigene Mails kosten, und ein fehlender SPF-Eintrag
    // braucht einen Hinweis statt einer unbedingten Entwarnung.
    if (spfCode === 'SPF_UNGUELTIG' || spfCode === 'SPF_MEHRFACH') {
      return {
        status: 'gelb',
        titel: 'Konfiguration prüfen',
        bedeutung:
          'DMARC ist zwar streng eingestellt, dein SPF-Eintrag ist aber fehlerhaft oder mehrfach vorhanden - dadurch können auch echte eigene Mails verloren gehen.',
        aktion: 'Lass den SPF-Eintrag von der Stelle korrigieren, die deine Mailserver verwaltet.',
      };
    }
    if (spfCode === 'SPF_FEHLT') {
      return {
        status: 'gruen',
        titel: 'Gut geschützt',
        bedeutung:
          'Deine Domain hat eine DMARC-Regel, die gefälschte Mails tatsächlich aussortiert oder ablehnt. Ohne eigenen SPF-Eintrag funktioniert das aber nur zuverlässig, wenn wirklich alle deine Mails per DKIM unterschrieben sind (das prüft dieses Werkzeug nicht) oder die Domain tatsächlich keine Mails verschickt.',
        aktion:
          'Richte zur Sicherheit zusätzlich einen SPF-Eintrag ein, oder vergewissere dich, dass wirklich jeder sendende Dienst DKIM verwendet.',
      };
    }
    return {
      status: 'gruen',
      titel: 'Gut geschützt',
      bedeutung: 'Deine Domain hat eine DMARC-Regel, die gefälschte Mails tatsächlich aussortiert oder ablehnt.',
      aktion: 'Nichts Dringendes - prüfe von Zeit zu Zeit, ob sich an deinen Mailservern etwas ändert.',
    };
  }

  if (dmarcStatus === 'gelb') {
    return {
      status: 'gelb',
      titel: 'Noch nicht geschützt',
      bedeutung:
        'Du beobachtest bisher nur - gefälschte Mails kommen trotzdem weiter an. SPF allein schützt die sichtbare Absenderadresse nicht.',
      aktion: dmarcAktion || 'Verschärfe deine DMARC-Regel, sobald du sicher bist, dass alle echten Absender erfasst sind.',
    };
  }

  // dmarcStatus === 'rot'
  return {
    status: 'rot',
    titel: 'Ja, leicht',
    bedeutung:
      'Ohne eine gültige DMARC-Regel kann jemand anderes eine Mail verschicken, die wie von dir aussieht - SPF allein verhindert das nicht.',
    aktion:
      'Richte zuerst einen DMARC-Eintrag ein (am besten mit p=none und einer rua-Adresse - das ist die Adresse, an die Berichte über deine Mails gehen).',
  };
}
