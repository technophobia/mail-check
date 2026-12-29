// Reine Auswertungslogik für SPF-Einträge (RFC 7208, aktuell - geprüft gegen
// https://www.rfc-editor.org/rfc/rfc7208.html, Abschnitte 4.6, 5, 6, 7, 12,
// kein Nachfolgedokument). Kein DOM, kein Netzzugriff - nimmt fertige
// TXT-Rohwerte entgegen und gibt ein Ergebnis zurück, das app.js nur noch
// anzeigen muss.
import { parseTxtData } from './txt.js';

// --- Kleine, reine Bausteine für die Syntaxprüfung (RFC 7208 Abschnitt 4.6) ---
// Jede Funktion prüft genau einen Teil der Grammatik und meldet nur
// gültig/ungültig zurück - keine Funktion kennt den Rest des Eintrags.

// RFC 7208 Abschnitt 7.2: gültige Makro-Buchstaben.
const MAKRO_BUCHSTABEN = 'slodipchrtv';

// Ein "%"-Zeichen an Position i von wert: entweder "%%", "%_", "%-" (je ein
// Literal) oder "%{" Makro-Buchstabe [Ziffern] ["r"] [Trenner] "}". Gibt die
// Länge der erkannten Sequenz zurück, oder null bei ungültiger Syntax.
function laengeMakroAnPosition(wert, i) {
  const naechstes = wert[i + 1];
  if (naechstes === '%' || naechstes === '_' || naechstes === '-') {
    return 2;
  }
  if (naechstes !== '{') {
    return null;
  }
  const ende = wert.indexOf('}', i + 2);
  if (ende === -1) {
    return null;
  }
  const innen = wert.slice(i + 2, ende);
  const treffer = innen.match(/^([a-zA-Z])(\d*)(r?)([.\-+,/_=]*)$/);
  if (!treffer || !MAKRO_BUCHSTABEN.includes(treffer[1].toLowerCase())) {
    return null;
  }
  return ende - i + 1;
}

// domain-spec (RFC 7208 Abschnitt 7.1): eine nicht-leere Zeichenkette aus
// druckbaren ASCII-Zeichen (ohne Leerzeichen und ohne einzelnes "%") und/oder
// gültigen Makro-Sequenzen. Wird für include:, exists:, a:, mx:, ptr:,
// redirect= und exp= gleichermaßen gebraucht.
export function istGueltigeDomainSpec(wert) {
  if (typeof wert !== 'string' || wert === '') return false;
  let i = 0;
  while (i < wert.length) {
    if (wert[i] === '%') {
      const laenge = laengeMakroAnPosition(wert, i);
      if (laenge === null) return false;
      i += laenge;
      continue;
    }
    const code = wert.codePointAt(i);
    if (code < 0x21 || code > 0x7e) return false;
    i += 1;
  }
  return true;
}

// IPv4-Adresse in Punktnotation, keine führenden Nullen (sonst Oktal-
// Verwechslungsgefahr, wie bei der strikten Auslegung üblich).
export function istGueltigeIPv4(wert) {
  if (typeof wert !== 'string') return false;
  const teile = wert.split('.');
  if (teile.length !== 4) return false;
  return teile.every((teil) => {
    if (!/^\d{1,3}$/.test(teil)) return false;
    if (teil.length > 1 && teil[0] === '0') return false;
    return Number(teil) <= 255;
  });
}

// IPv6-Adresse, inklusive "::"-Kompression und eingebetteter IPv4-Schreibweise
// am Ende (z.B. "::ffff:192.0.2.1", "2001:db8::192.0.2.33").
const IPV4_TAIL = '(25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)(\\.(25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)){3}';
const IPV6_RE = new RegExp(
  '^(' +
    '([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}|' +
    '([0-9a-fA-F]{1,4}:){1,7}:|' +
    '([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|' +
    '([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|' +
    '([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|' +
    '([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|' +
    '([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|' +
    '[0-9a-fA-F]{1,4}:(:[0-9a-fA-F]{1,4}){1,6}|' +
    ':((:[0-9a-fA-F]{1,4}){1,7}|:)|' +
    '([0-9a-fA-F]{1,4}:){1,4}:' + IPV4_TAIL + '|' +
    '::(ffff(:0{1,4})?:)?' + IPV4_TAIL +
  ')$',
);

export function istGueltigeIPv6(wert) {
  if (typeof wert !== 'string' || wert === '') return false;
  if ((wert.match(/::/g) || []).length > 1) return false;
  return IPV6_RE.test(wert);
}

function gueltigesPraefix(wert, max) {
  if (!/^\d{1,3}$/.test(wert)) return false;
  const zahl = Number(wert);
  return zahl >= 0 && zahl <= max;
}

// Optionales "/ip4-cidr" und/oder "//ip6-cidr" hinter a/mx (RFC 7208
// Abschnitt 7.1, "dual-cidr-length"). Leerer Rest ist gültig (kein Präfix).
function gueltigeDualCidr(rest) {
  if (rest === '') return true;
  const treffer = rest.match(/^(\/(\d{1,3}))?(\/\/(\d{1,3}))?$/);
  if (!treffer) return false;
  if (treffer[1] === undefined && treffer[3] === undefined) return false;
  if (treffer[2] !== undefined && !gueltigesPraefix(treffer[2], 32)) return false;
  if (treffer[4] !== undefined && !gueltigesPraefix(treffer[4], 128)) return false;
  return true;
}

function gueltigAll(rest) {
  return rest === '';
}

// include: und exists: - Pflichtziel, kein Präfix erlaubt.
function gueltigDomainMechanismus(rest) {
  const treffer = rest.match(/^:(.+)$/);
  return Boolean(treffer) && istGueltigeDomainSpec(treffer[1]);
}

// a und mx - Ziel optional, dual-cidr-length optional.
function gueltigAOderMx(rest) {
  let uebrig = rest;
  const zielTreffer = uebrig.match(/^:([^/]*)/);
  if (zielTreffer) {
    if (!istGueltigeDomainSpec(zielTreffer[1])) return false;
    uebrig = uebrig.slice(zielTreffer[0].length);
  }
  return gueltigeDualCidr(uebrig);
}

// ptr - Ziel optional, aber (anders als a/mx) KEIN Präfix erlaubt.
function gueltigPtr(rest) {
  if (rest === '') return true;
  const treffer = rest.match(/^:(.+)$/);
  return Boolean(treffer) && istGueltigeDomainSpec(treffer[1]);
}

// ip4: - Pflichtziel (IPv4), optionales einfaches Präfix (0-32).
function gueltigIp4(rest) {
  const treffer = rest.match(/^:([^/]+)(\/(\d{1,3}))?$/);
  if (!treffer) return false;
  if (!istGueltigeIPv4(treffer[1])) return false;
  return treffer[3] === undefined || gueltigesPraefix(treffer[3], 32);
}

// ip6: - Pflichtziel (IPv6), optionales einfaches Präfix (0-128).
function gueltigIp6(rest) {
  const treffer = rest.match(/^:([^/]+)(\/(\d{1,3}))?$/);
  if (!treffer) return false;
  if (!istGueltigeIPv6(treffer[1])) return false;
  return treffer[3] === undefined || gueltigesPraefix(treffer[3], 128);
}

function istMechanismusGueltig(typ, rest) {
  switch (typ) {
    case 'all':
      return gueltigAll(rest);
    case 'include':
    case 'exists':
      return gueltigDomainMechanismus(rest);
    case 'a':
    case 'mx':
      return gueltigAOderMx(rest);
    case 'ptr':
      return gueltigPtr(rest);
    case 'ip4':
      return gueltigIp4(rest);
    case 'ip6':
      return gueltigIp6(rest);
    default:
      return false;
  }
}

// "all" zuerst in der Alternative, damit die Regex nicht an der Stelle schon
// auf das kürzere "a" einrastet (siehe Kommentar unten bei der Anwendung).
const MECHANISMUS_KOPF_RE = /^([+\-~?]?)(all|include|a|mx|ptr|ip4|ip6|exists)(.*)$/i;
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
  let redirectAnzahl = 0;
  let expAnzahl = 0;

  for (const begriff of begriffe) {
    const redirectTreffer = begriff.match(REDIRECT_RE);
    if (redirectTreffer) {
      redirectAnzahl += 1;
      if (!istGueltigeDomainSpec(redirectTreffer[1])) fehlerhaft = true;
      redirect = redirectTreffer[1];
      continue;
    }
    const expTreffer = begriff.match(EXP_RE);
    if (expTreffer) {
      expAnzahl += 1;
      if (!istGueltigeDomainSpec(expTreffer[1])) fehlerhaft = true;
      continue; // exp= liefert nur eine Erklärungsadresse, keine Regel.
    }
    const mechanismusTreffer = begriff.match(MECHANISMUS_KOPF_RE);
    if (mechanismusTreffer) {
      const qualifier = mechanismusTreffer[1] || '+';
      const typ = mechanismusTreffer[2].toLowerCase();
      const rest = mechanismusTreffer[3];
      // Mechanismen hinter einem bereits gefundenen "all" werden bei der
      // Bewertung zwar nicht mehr gebraucht, müssen laut RFC 7208 Abschnitt
      // 4.6 aber trotzdem syntaktisch korrekt sein - deshalb hier immer
      // geprüft, nicht nur bis zum ersten "all".
      if (istMechanismusGueltig(typ, rest)) {
        mechanismen.push({ qualifier, typ });
      } else {
        fehlerhaft = true;
      }
      continue;
    }
    if (UNBEKANNTER_MODIFIER_RE.test(begriff)) {
      continue; // unbekannter Modifier: laut RFC 7208 ignorieren, kein Fehler.
    }
    fehlerhaft = true;
  }
  // redirect= und exp= dürfen laut RFC 7208 Abschnitt 6.1/6.2 höchstens
  // einmal vorkommen.
  if (redirectAnzahl > 1 || expAnzahl > 1) {
    fehlerhaft = true;
  }

  const allTreffer = mechanismen.find((m) => m.typ === 'all');
  // redirect= wird ignoriert, sobald ein eigenes "all" existiert (RFC 7208
  // Abschnitt 6.1) - deshalb wird das Redirect-Ziel in diesem Fall unten gar
  // nicht erst aufgelöst (siehe app.js).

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

// Maschinenlesbarer Code für js/urteil.js: entscheidet dort mit, wie sich ein
// SPF-Befund auf das Gesamturteil auswirkt (siehe dort für die genaue Logik).
// SPF_ERLAUBT_JEDEN - wirksames +all (auch geerbt über redirect=).
// SPF_FEHLT         - kein SPF-Eintrag vorhanden.
// SPF_MEHRFACH      - mehr als ein SPF-TXT-Eintrag.
// SPF_UNGUELTIG     - Syntaxfehler, oder redirect=-Ziel ohne gültiges SPF.
// SPF_GRAU          - redirect=-Ziel konnte gerade nicht abgefragt werden.
// SPF_OK            - gültiger Eintrag mit -all/~all/?all, oder ohne all-Regel.

// Erzeugt das anzeigefertige Ergebnis (Ampel, Titel, zwei Sätze, Rohdaten,
// maschinenlesbarer Code).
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
      code: 'SPF_FEHLT',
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
      code: 'SPF_MEHRFACH',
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
      code: 'SPF_UNGUELTIG',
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
        code: 'SPF_GRAU',
        titel: 'Verweist auf einen anderen Eintrag (konnte nicht geprüft werden)',
        bedeutung: `Der Eintrag verweist per redirect= auf ${geparst.redirect}, diese Abfrage ist gerade fehlgeschlagen.`,
        aktion: null,
        raw: geparst.raw,
      };
    }
    if (redirect.art === 'fehler') {
      return {
        status: 'rot',
        code: 'SPF_UNGUELTIG',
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
      code: 'SPF_OK',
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
      code: 'SPF_OK',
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
      code: 'SPF_OK',
      titel: 'Ergebnislos eingestellt (?all)',
      bedeutung: 'Das sagt über nicht gelistete Server praktisch nichts aus.',
      aktion: `Stelle auf ~all oder -all um, sobald du sicher bist, dass alle echten Server im Eintrag stehen - sonst geht eigene Mail verloren.`,
      raw: geparst.raw,
    };
  }
  if (all === '+') {
    return {
      status: 'rot',
      code: 'SPF_ERLAUBT_JEDEN',
      titel: 'Erlaubt ausdrücklich jeden (+all)',
      bedeutung: 'Diese Einstellung erlaubt wörtlich jedem Server, in deinem Namen zu senden.',
      aktion: `Entferne +all und setze stattdessen -all, sobald alle echten Server im Eintrag stehen. ${ALLE_DIENSTE_SAMMELN}`,
      raw: geparst.raw,
    };
  }

  // Kein "all"-Mechanismus und kein auflösbarer redirect-Verweis.
  return {
    status: 'gelb',
    code: 'SPF_OK',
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
// möglich ist, wenn diese Domain laut MX ausdrücklich keine Mails annimmt
// (bestätigtes Null-MX, RFC 7505) - bei bloß fehlendem MX ist der Mailempfang
// dagegen nur unklar (siehe js/mx.js), dafür gilt dieser Zusatz NICHT (app.js
// übergibt empfaengtMails dafür schon als true/unklar vs. false/Null-MX).
export function ergaenzeMailkontext(spfErgebnis, { empfaengtMails }) {
  if (empfaengtMails) return spfErgebnis;
  if (spfErgebnis.status !== 'rot' && spfErgebnis.status !== 'gelb') return spfErgebnis;
  if (!spfErgebnis.aktion) return spfErgebnis;
  return {
    ...spfErgebnis,
    aktion: `${spfErgebnis.aktion} Falls diese Domain gar keine Mails verschickt, kannst du auch direkt mit -all einsteigen - verschickt sie doch welche (zum Beispiel über ein Kontaktformular oder einen Versanddienst), sammle zuerst alle sendenden Dienste.`,
  };
}
