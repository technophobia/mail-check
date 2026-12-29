// Reine Auswertungslogik für MX-Einträge. Kein DOM, kein Netzzugriff.
//
// MX dient hier NUR zur Einordnung ("empfängt die Domain überhaupt
// Mails?") - keine Sicherheitsbewertung wie SPF/DMARC. Deshalb bekommt MX
// bewusst keine Ampelfarbe (rot/gelb/grün), sondern den neutralen Status
// "info", und fließt nicht ins Gesamturteil ein (siehe js/urteil.js).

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
      titel: 'Keine MX-Einträge gefunden',
      bedeutung:
        'Diese Domain scheint aktuell keine Mails zu empfangen. Das kann durchaus so gewollt sein, zum Beispiel bei einer reinen Projekt-Domain.',
      aktion:
        'Nur wichtig, wenn du über diese Domain Mails empfangen willst: Dann richte beim Anbieter deines Postfachs einen MX-Eintrag ein.',
      raw: null,
      empfaengtMails: false,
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
