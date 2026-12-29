// Reine Auswertungslogik für SPF-Einträge (RFC 7208, aktuell - geprüft gegen
// https://www.rfc-editor.org/info/rfc7208, kein Nachfolgedokument). Kein DOM,
// kein Netzzugriff - nimmt fertige TXT-Rohwerte entgegen und gibt ein
// Ergebnis zurück, das app.js nur noch anzeigen muss.
import { parseTxtData } from './txt.js';

const MECHANISMUS_RE =
  /^([+\-~?]?)(all|include|a|mx|ptr|ip4|ip6|exists)(:[^/\s]+)?(\/\d+)?(\/\/\d+)?$/i;
const REDIRECT_RE = /^redirect=(.+)$/i;
const EXP_RE = /^exp=(.+)$/i;
// Jeder weitere "name=wert"-Begriff ist ein unbekannter Modifier (RFC 7208
// Abschnitt 6: "Unrecognized modifiers MUST be ignored"). Macher, rp=, ra=
// und ähnliche Erweiterungen einzelner Anbieter fallen hierunter.
const UNBEKANNTER_MODIFIER_RE = /^[a-zA-Z][a-zA-Z0-9._-]*=.+$/;

function tokenisiere(satz) {
  return satz.trim().split(/\s+/).filter(Boolean);
}

// Zerlegt die TXT-Antworten einer Domain in einen ausgewerteten SPF-Datensatz.
// txtAntworten: Array der rohen "data"-Werte aus der DNS-over-HTTPS-Antwort.
export function parseSpfAntworten(txtAntworten) {
  const spfWerte = (txtAntworten || [])
    .map(parseTxtData)
    .filter((wert) => /^v=spf1(\s|$)/i.test(wert));

  if (spfWerte.length === 0) {
    return { gefunden: false };
  }
  if (spfWerte.length > 1) {
    return { gefunden: true, mehrfach: true, raw: spfWerte };
  }

  const roh = spfWerte[0];
  const begriffe = tokenisiere(roh).slice(1); // erstes Token ist "v=spf1"
  const mechanismen = [];
  let redirect = null;
  let fehlerhaft = false;

  for (const begriff of begriffe) {
    const redirectTreffer = begriff.match(REDIRECT_RE);
    if (redirectTreffer) {
      redirect = redirectTreffer[1];
      continue;
    }
    if (EXP_RE.test(begriff)) {
      continue; // exp= liefert nur eine Erklärungsadresse, keine Regel.
    }
    const treffer = begriff.match(MECHANISMUS_RE);
    if (treffer) {
      mechanismen.push({
        qualifier: treffer[1] || '+',
        typ: treffer[2].toLowerCase(),
      });
      continue;
    }
    if (UNBEKANNTER_MODIFIER_RE.test(begriff)) {
      continue; // unbekannter Modifier: laut RFC 7208 ignorieren, kein Fehler.
    }
    fehlerhaft = true;
  }

  const allTreffer = mechanismen.find((m) => m.typ === 'all');

  return {
    gefunden: true,
    mehrfach: false,
    raw: roh,
    mechanismen,
    all: allTreffer ? allTreffer.qualifier : null,
    redirect,
    fehlerhaft,
  };
}

const ALLE_DIENSTE_SAMMELN =
  'Sammle vorher alle Dienste, die in deinem Namen Mails verschicken (eigenes Postfach, Onlineshop, Newsletter-Versand, Kontaktformular der Webseite), und trage sie vollständig ein - sonst kommen eigene Mails nicht mehr an.';

// Erzeugt das anzeigefertige Ergebnis (Ampel, Titel, zwei Sätze, Rohdaten).
// redirect ist optional das Ergebnis der Auflösung eines redirect=-Verweises:
//   { art: 'netzfehler' }                 - Zielabfrage fehlgeschlagen/DNS-Fehlerstatus
//   { art: 'fehler' }                     - Ziel existiert nicht oder hat kein gültiges SPF
//   { art: 'aufgeloest', all, quelle }    - Ziel hat eine eigene all-Regel (oder keine: all=null)
// dmarcVerschaerft: true, wenn DMARC für dieselbe Domain bereits auf
// quarantine/reject steht - dann ist ~all kein Mangel, der behoben werden muss.
export function bewerteSpf(geparst, { redirect = null, dmarcVerschaerft = false } = {}) {
  if (!geparst.gefunden) {
    return {
      status: 'rot',
      titel: 'Kein SPF-Eintrag gefunden',
      bedeutung:
        'Ohne SPF kann leichter jemand anderes in deinem Namen Mails verschicken, ohne dass Empfangsserver das zuverlässig erkennen.',
      aktion: `Richte einen SPF-Eintrag ein und beende ihn mit -all. ${ALLE_DIENSTE_SAMMELN}`,
      raw: null,
    };
  }
  if (geparst.mehrfach) {
    return {
      status: 'rot',
      titel: 'Mehrere SPF-Einträge gefunden',
      bedeutung:
        'Mit mehr als einem SPF-Eintrag wissen Mailserver nicht mehr, welcher gilt - laut Regelwerk zählt das als Fehler.',
      aktion: 'Fasse alle SPF-Einträge zu einem einzigen TXT-Eintrag zusammen.',
      raw: geparst.raw.join('\n'),
    };
  }
  if (geparst.fehlerhaft) {
    return {
      status: 'rot',
      titel: 'SPF-Eintrag ist fehlerhaft',
      bedeutung: 'Der Eintrag enthält Teile, die sich nicht eindeutig auslesen lassen.',
      aktion: 'Lass den Eintrag von der Stelle prüfen, die deine Mailserver verwaltet.',
      raw: geparst.raw,
    };
  }

  let all = geparst.all;
  let quelle = null;

  if (!all && geparst.redirect) {
    if (!redirect || redirect.art === 'netzfehler') {
      return {
        status: 'grau',
        titel: 'Verweist auf einen anderen Eintrag (konnte nicht geprüft werden)',
        bedeutung: `Der Eintrag verweist per redirect= auf ${geparst.redirect}, diese Abfrage ist gerade fehlgeschlagen.`,
        aktion: null,
        raw: geparst.raw,
      };
    }
    if (redirect.art === 'fehler') {
      return {
        status: 'rot',
        titel: 'Verweist auf einen fehlerhaften Eintrag',
        bedeutung: `Der Eintrag verweist per redirect= auf ${geparst.redirect} - dort gibt es keinen gültigen SPF-Eintrag.`,
        aktion: 'Lass den Ziel-Eintrag korrigieren oder entferne das redirect=.',
        raw: geparst.raw,
      };
    }
    all = redirect.all;
    quelle = geparst.redirect;
  }

  if (all === '-') {
    return {
      status: 'gruen',
      titel: 'Strikt eingestellt (-all)',
      bedeutung: quelle
        ? `Nicht gelistete Server gelten als Fälschung (Regel von ${quelle} übernommen).`
        : 'Nicht gelistete Server gelten eindeutig als Fälschung.',
      aktion: 'Nichts zu tun, prüfe nur gelegentlich, ob die Liste der Server noch stimmt.',
      raw: geparst.raw,
    };
  }
  if (all === '~') {
    return {
      status: 'gelb',
      titel: 'Weich eingestellt (~all)',
      bedeutung: 'Nicht gelistete Server werden nur markiert, aber meist trotzdem zugestellt.',
      aktion: dmarcVerschaerft
        ? 'Das ist in Ordnung, solange DMARC schon auf quarantine oder reject steht - nichts Dringendes zu tun.'
        : `Wenn wirklich alle deine Mailserver im Eintrag stehen, kannst du auf -all umstellen. ${ALLE_DIENSTE_SAMMELN}`,
      raw: geparst.raw,
    };
  }
  if (all === '?') {
    return {
      status: 'gelb',
      titel: 'Ergebnislos eingestellt (?all)',
      bedeutung: 'Das sagt über nicht gelistete Server praktisch nichts aus.',
      aktion: `Stelle auf ~all oder -all um, sobald du sicher bist, dass alle echten Server im Eintrag stehen - sonst geht eigene Mail verloren.`,
      raw: geparst.raw,
    };
  }
  if (all === '+') {
    return {
      status: 'rot',
      titel: 'Erlaubt ausdrücklich jeden (+all)',
      bedeutung: 'Diese Einstellung erlaubt wörtlich jedem Server, in deinem Namen zu senden.',
      aktion: `Entferne +all und setze stattdessen -all, sobald alle echten Server im Eintrag stehen. ${ALLE_DIENSTE_SAMMELN}`,
      raw: geparst.raw,
    };
  }

  // Kein "all"-Mechanismus und kein auflösbarer redirect-Verweis.
  return {
    status: 'gelb',
    titel: geparst.redirect ? 'Verweist auf einen anderen Eintrag' : 'Unvollständig eingestellt',
    bedeutung: geparst.redirect
      ? `Der Eintrag verweist per redirect= auf ${geparst.redirect}, auch dort steht keine eindeutige all-Regel.`
      : 'Ohne all-Regel am Ende fällt die Prüfung auf ein unklares Ergebnis zurück.',
    aktion: geparst.redirect
      ? `Prüfe das Ziel von redirect=.`
      : `Ergänze eine all-Regel, am besten -all. ${ALLE_DIENSTE_SAMMELN}`,
    raw: geparst.raw,
  };
}

// Ergänzt die Empfehlung um den Hinweis, dass "-all"/"p=reject" sofort
// möglich ist, wenn diese Domain laut MX gar keine Mails verschickt (siehe
// app.js: dort kommt dieser Zusatz nur bei einer Domain ohne Mailempfang
// zum Tragen, und auch dann nur, wenn der Status etwas zu verbessern hat).
export function ergaenzeMailkontext(spfErgebnis, { empfaengtMails }) {
  if (empfaengtMails) return spfErgebnis;
  if (spfErgebnis.status !== 'rot' && spfErgebnis.status !== 'gelb') return spfErgebnis;
  if (!spfErgebnis.aktion) return spfErgebnis;
  return {
    ...spfErgebnis,
    aktion: `${spfErgebnis.aktion} Falls diese Domain gar keine Mails verschickt, kannst du auch direkt mit -all einsteigen - verschickt sie doch welche (zum Beispiel über ein Kontaktformular oder einen Versanddienst), sammle zuerst alle sendenden Dienste.`,
  };
}
