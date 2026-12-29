// Reine Auswertungslogik für MX-Einträge. Kein DOM, kein Netzzugriff.
//
// MX dient hier NUR zur Einordnung ("empfängt die Domain überhaupt
// Mails?") - keine Sicherheitsbewertung wie SPF/DMARC. Deshalb bekommt MX
// bewusst keine Ampelfarbe (rot/gelb/grün), sondern den neutralen Status
// "info", und fließt nicht ins Gesamturteil ein (siehe js/urteil.js).
//
// empfaengtMails ist dreiwertig, nicht nur ja/nein:
//   true  - mindestens ein echter MX-Eintrag vorhanden.
//   false - Null-MX (RFC 7505): die Domain lehnt Mailempfang ausdrücklich ab.
//   null  - kein MX-Eintrag vorhanden, das heißt aber NICHT sicher "nein".
//           Nach RFC 5321 Abschnitt 5.1 darf ein sendender Mailserver ohne
//           MX-Eintrag ersatzweise die Adresse der Domain selbst (A/AAAA)
//           als impliziten Mailserver versuchen. Nur das bestätigte Null-MX
//           ist ein sicheres "nein" - deshalb lösen nur js/spf.js und
//           js/dmarc.js ihre "sofort -all/p=reject"-Zusatzempfehlung
//           (ergaenzeMailkontext) ausschließlich bei false aus, nicht bei
//           null (siehe dort).

function parseMxZeile(data) {
  const treffer = String(data || '').trim().match(/^(\d+)\s+(\S+)$/);
  if (!treffer) return null;
  return { prioritaet: Number(treffer[1]), ziel: treffer[2] };
}

function formatZiel(ziel) {
  if (ziel === '.') return '.';
  return ziel.replace(/\.$/, '');
}

// rohAntworten: Array der rohen "data"-Werte aus der DNS-over-HTTPS-Antwort.
export function parseMxAntworten(rohAntworten) {
  return (rohAntworten || []).map(parseMxZeile).filter(Boolean);
}

export function bewerteMx(mxEintraege) {
  if (!mxEintraege || mxEintraege.length === 0) {
    return {
      status: 'info',
      titel: 'Kein MX-Eintrag gefunden',
      bedeutung:
        'Diese Domain hat keinen eigenen MX-Eintrag. Ob sie trotzdem Mails empfangen kann, ist damit nicht sicher geklärt: Ohne MX darf ein sendender Mailserver laut RFC 5321 ersatzweise die Adresse der Domain selbst versuchen.',
      aktion:
        'Nur wichtig, wenn du über diese Domain Mails empfangen willst: Dann richte beim Anbieter deines Postfachs einen MX-Eintrag ein. Ob aktuell wirklich niemand etwas empfängt, lässt sich von hier aus nicht sicher sagen.',
      raw: null,
      empfaengtMails: null,
    };
  }

  // Null-MX nach RFC 7505: ein einzelner Eintrag mit Priorität 0 und Ziel
  // "." bedeutet, dass die Domain absichtlich keine Mails annimmt.
  if (mxEintraege.length === 1 && mxEintraege[0].prioritaet === 0 && mxEintraege[0].ziel === '.') {
    return {
      status: 'info',
      titel: 'Bewusst keine Mails (Null-MX)',
      bedeutung: 'Diese Domain ist absichtlich so eingerichtet, dass sie keine Mails annimmt.',
      aktion: 'Nichts zu tun.',
      raw: '0 .',
      empfaengtMails: false,
    };
  }

  const sortiert = [...mxEintraege].sort((a, b) => a.prioritaet - b.prioritaet);
  return {
    status: 'info',
    titel: `Mail-Empfang eingerichtet (${sortiert.length} Server)`,
    bedeutung:
      'Diese Domain nimmt Mails über die eingetragenen Server entgegen. Das sagt noch nichts darüber aus, ob andere in ihrem Namen senden können.',
    aktion: 'Nichts zu tun, das ist nur zur Einordnung gedacht.',
    raw: sortiert.map((e) => `${e.prioritaet} ${formatZiel(e.ziel)}`).join('\n'),
    empfaengtMails: true,
  };
}
