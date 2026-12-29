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
// Gesamturteil vor allem an DMARC, nicht an SPF.
export function berechneGesamturteil({ spfStatus, dmarcStatus, dmarcAktion }) {
  if (spfStatus === 'grau' || dmarcStatus === 'grau') {
    return {
      status: 'grau',
      titel: 'Konnte nicht vollständig geprüft werden',
      bedeutung: 'SPF oder DMARC ließen sich gerade nicht zuverlässig abfragen.',
      aktion: 'Probier es gleich noch einmal, am besten über eine normale Internetverbindung.',
    };
  }

  if (dmarcStatus === 'gruen') {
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
