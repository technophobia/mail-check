// Reine Auswertungslogik für DMARC-Einträge. Grundlage ist RFC 9989 (Mai
// 2026, geprüft gegen https://www.rfc-editor.org/rfc/rfc9989.html und
// https://www.rfc-editor.org/info/rfc9989), das RFC 7489 und RFC 9091
// ablöst. Kein DOM, kein Netzzugriff - nimmt fertige TXT-Rohwerte entgegen.
//
// Wichtige Unterschiede zur alten RFC 7489, die hier umgesetzt sind:
// - v=DMARC1 ist fallsensitiv und muss als erstes Tag stehen (Abschnitt 4.7/4.8).
// - Fehlt p=, oder ist sp= bzw. np= (falls vorhanden) ungültig: Mit einer
//   syntaktisch gültigen rua-Adresse gilt der ganze Eintrag als p=none
//   (Abschnitt 4.10.1, dritter Absatz: "the Mail Receiver MUST act as if a
//   record containing p=none was retrieved"). Ohne gültige rua-Adresse wird
//   DMARC für diesen Eintrag gar nicht angewendet ("applies no DMARC
//   processing") - das zählt hier wie ein fehlerhafter Eintrag (rot).
// - Das pct-Tag ist entfernt (Anhang A.6, "Removal of the pct Tag") und wird
//   wie jedes unbekannte Tag ignoriert (Abschnitt 4.7: "unknown tags MUST be
//   ignored") - keine Validierung, kein Einfluss auf die Ampel mehr.
// - Neu: t= (Testmodus, y/n, Default n, Abschnitt 4.7) wirkt genau eine
//   Stufe milder, nicht immer wie p=none: reject->quarantine, quarantine->none,
//   none bleibt none ("it has no effect on any policy that is none").
// - Neu: np= (Regel für nicht existierende Subdomains) und psd=
//   (Public-Suffix-Domain-Markierung) werden geparst. np= wird hier nicht
//   ausgewertet, weil app.js eine nicht existierende Domain schon vorher als
//   NXDOMAIN abfängt, bevor DMARC überhaupt geprüft wird - siehe README.
import { parseTxtData } from './txt.js';

const GUELTIGE_POLICIES = new Set(['none', 'quarantine', 'reject']);

function parseTags(roh) {
  const tags = {};
  for (const teil of roh.split(';')) {
    const stueck = teil.trim();
    if (!stueck) continue;
    const gleich = stueck.indexOf('=');
    if (gleich === -1) continue;
    const schluessel = stueck.slice(0, gleich).trim().toLowerCase();
    const wert = stueck.slice(gleich + 1).trim();
    tags[schluessel] = wert;
  }
  return tags;
}

// Grobe, aber ausreichende Prüfung auf "mindestens eine syntaktisch gültige
// URI" in einem rua-Wert (kommagetrennte Liste), ohne volle URI-Grammatik
// nachzubauen - reicht, um eine leere/kaputte Angabe von einer echten
// Adresse zu unterscheiden.
function hatGueltigeRuaAdresse(ruaRoh) {
  if (!ruaRoh) return false;
  return ruaRoh.split(',').some((teil) => /^[a-z][a-z0-9+.-]*:\S+$/i.test(teil.trim()));
}

// txtAntworten: Array der rohen "data"-Werte aus der DNS-over-HTTPS-Antwort
// für _dmarc.<domain>.
export function parseDmarcAntworten(txtAntworten) {
  // v=DMARC1 ist fallsensitiv (RFC 9989 Abschnitt 4.8: "case sensitive").
  const werte = (txtAntworten || [])
    .map(parseTxtData)
    .filter((wert) => /^v=DMARC1(;|\s|$)/.test(wert));

  if (werte.length === 0) {
    return { gefunden: false };
  }
  if (werte.length > 1) {
    return { gefunden: false, mehrfach: true, raw: werte };
  }

  const roh = werte[0];
  const tags = parseTags(roh);

  const pFehltOderUngueltig = tags.p === undefined || !GUELTIGE_POLICIES.has(tags.p.toLowerCase());
  const spUngueltig = tags.sp !== undefined && !GUELTIGE_POLICIES.has(tags.sp.toLowerCase());
  const npUngueltig = tags.np !== undefined && !GUELTIGE_POLICIES.has(tags.np.toLowerCase());
  const hatProblem = pFehltOderUngueltig || spUngueltig || npUngueltig;
  const geretteteRua = hatProblem && hatGueltigeRuaAdresse(tags.rua);

  // RFC 9989 Abschnitt 4.10.1: Jedes dieser drei Probleme wirft den ganzen
  // Eintrag auf "wie p=none" zurück (mit gültiger rua) oder macht ihn
  // komplett unanwendbar (ohne gültige rua) - es wird NICHT nur das eine
  // Tag repariert.
  const gueltig = !hatProblem || geretteteRua;

  return {
    gefunden: true,
    mehrfach: false,
    raw: roh,
    p: gueltig && hatProblem ? 'none' : gueltig ? tags.p.toLowerCase() : null,
    sp: gueltig && !hatProblem && tags.sp ? tags.sp.toLowerCase() : null,
    np: gueltig && !hatProblem && tags.np ? tags.np.toLowerCase() : null,
    // Testmodus (RFC 9989 Abschnitt 4.7): Domain-Inhaber will die Regel noch
    // nicht wirklich angewendet wissen.
    testmodus: tags.t === 'y',
    psd: tags.psd ? tags.psd.toLowerCase() : 'u',
    hatBerichtsAdresse: Boolean(tags.rua),
    geretteteRua,
    gueltig,
  };
}

// RFC 9989 Abschnitt 4.10.2: Bei der DNS-Tree-Walk-Suche nach der
// Organisations-Domain gilt, von außen (nächste Elternebene) nach innen
// (Richtung Wurzel) durchlaufen:
//   - Ein gültiger Eintrag mit psd=n ist selbst die Organisations-Domain -
//     sofort übernehmen, nicht weitersuchen.
//   - Ein gültiger Eintrag mit psd=y markiert eine Registry-/Public-Suffix-
//     Domain: die Organisations-Domain liegt eine Ebene darunter. Da diese
//     Ebene beim Aufruf bereits ohne eigenen Treffer durchlaufen wurde (oder
//     es die eingegebene Domain selbst ist, die schon bekanntermaßen keinen
//     eigenen Eintrag hat), gilt direkt die Regel dieses PSD-Eintrags.
//   - Ein gültiger Eintrag ohne psd=n/y stoppt die Suche NICHT: es wird
//     weitergelaufen, und am Ende gewinnt der Treffer mit den WENIGSTEN
//     Labels - das ist durch die aufsteigende Reihenfolge automatisch der
//     zuletzt gefundene gültige Treffer.
//   - Eine fehlgeschlagene Abfrage (Netz-/DNS-Fehler), bevor eine der obigen
//     Stopp-Bedingungen erreicht wurde, könnte das Ergebnis noch ändern -
//     dann ist das Gesamtergebnis grau statt geraten.
//
// ebenen: Array in Laufrichtung (nächste Elternebene zuerst), je Eintrag
//   { domain, ok, geparst } - geparst ist das Ergebnis von parseDmarcAntworten
//   bei ok:true, bei ok:false ist die Abfrage fehlgeschlagen.
export function waehleVererbteDmarcRegel(ebenen) {
  let letzterTreffer = null;
  for (const ebene of ebenen || []) {
    if (!ebene.ok) {
      return { art: 'grau' };
    }
    const geparst = ebene.geparst;
    // Ein ungültiger (und nicht per rua geretteter) Eintrag auf einer
    // Zwischenebene bietet keine anwendbare Regel - das RFC beschreibt
    // diesen Fall nicht gesondert für den Tree Walk, hier bewusst wie
    // "nichts gefunden" behandelt: weiterlaufen statt abzubrechen.
    if (!geparst || !geparst.gefunden || !geparst.gueltig) {
      continue;
    }
    // Bei psd=y ist die Organisationsdomain ein Label tiefer (4.10.2). Hat sie
    // einen eigenen gültigen Eintrag, geht der vor (Reihenfolge in 4.10.1).
    if (
      geparst.psd === 'y' &&
      letzterTreffer &&
      letzterTreffer.domain.split('.').slice(1).join('.') === ebene.domain
    ) {
      return letzterTreffer;
    }
    if (geparst.psd === 'n' || geparst.psd === 'y') {
      return { art: 'gefunden', domain: ebene.domain, geparst };
    }
    letzterTreffer = { art: 'gefunden', domain: ebene.domain, geparst };
  }
  return letzterTreffer || { art: 'keine' };
}

const POLICY_TEXT = {
  none: {
    titel: 'Noch keine Regel, nur Beobachtung (p=none)',
    bedeutung: 'Du beobachtest bisher nur - gefälschte Mails kommen trotzdem weiter an.',
    status: 'gelb',
  },
  quarantine: {
    titel: 'Verdächtige Mails werden aussortiert (p=quarantine)',
    bedeutung: 'Mails, die durchfallen, landen meist im Spam-Ordner des Empfängers.',
    status: 'gruen',
  },
  reject: {
    titel: 'Verdächtige Mails werden abgelehnt (p=reject)',
    bedeutung: 'Mails, die durchfallen, kommen beim Empfänger gar nicht erst an.',
    status: 'gruen',
  },
};

// Testmodus (t=y) wirkt laut RFC 9989 Abschnitt 4.7 genau eine Stufe milder,
// nicht wie ein pauschales p=none: "if the policy is quarantine... a policy
// of none will be applied... if the policy is reject... a policy of
// quarantine will be applied". Bei none ändert t=y nichts.
const EINE_STUFE_MILDER = { reject: 'quarantine', quarantine: 'none', none: 'none' };

// ergebnis: { geparst, eigeneDomain, abgeleitetVon }
// abgeleitetVon ist gesetzt, wenn die eingegebene Domain keinen eigenen
// DMARC-Eintrag hat und stattdessen die Regel einer übergeordneten
// (Organisations-)Domain übernimmt (sp= dieser Domain, sonst deren p=).
export function bewerteDmarc({ geparst, eigeneDomain, abgeleitetVon = null }) {
  if (!geparst || !geparst.gefunden) {
    if (geparst && geparst.mehrfach) {
      return {
        status: 'rot',
        titel: 'Mehrere DMARC-Einträge gefunden',
        bedeutung:
          'Mit mehr als einem DMARC-Eintrag an derselben Stelle gilt laut Regelwerk keiner davon - das zählt wie ein fehlender Eintrag.',
        aktion: 'Fasse alle DMARC-Einträge zu einem einzigen TXT-Eintrag unter _dmarc zusammen.',
        raw: geparst.raw.join('\n'),
        quelle: eigeneDomain,
      };
    }
    return {
      status: 'rot',
      titel: 'Kein DMARC-Eintrag gefunden',
      bedeutung:
        'Ohne DMARC entscheidet jeder Empfangsserver selbst, was er mit einer gefälschten Mail in deinem Namen macht.',
      aktion:
        'Lege einen DMARC-Eintrag an. Starte vorsichtig mit p=none und einer rua-Adresse (das ist die Adresse, an die Berichte über deine Mails gehen), bevor du verschärfst.',
      raw: null,
      quelle: null,
    };
  }

  if (!geparst.gueltig) {
    return {
      status: 'rot',
      titel: 'DMARC-Eintrag ist fehlerhaft',
      bedeutung:
        'Einer der Werte im Eintrag (p=, sp= oder np=) fehlt oder ist ungültig, und es ist auch keine gültige rua-Adresse für Berichte hinterlegt - deshalb wird der Eintrag gar nicht angewendet.',
      aktion: 'Lass den Eintrag korrigieren, die Werte müssen none, quarantine oder reject sein.',
      raw: geparst.raw,
      quelle: eigeneDomain,
    };
  }

  // sp= gilt nur für (existierende) Subdomains der Domain, bei der der
  // Eintrag liegt - deshalb nur dann verwenden, wenn die Regel tatsächlich
  // geerbt wurde. np= (nicht existierende Subdomains) wird hier nicht
  // gebraucht, siehe Kommentar am Dateianfang.
  let effektiv = abgeleitetVon ? geparst.sp || geparst.p : geparst.p;
  const effektivVorTestmodus = effektiv;
  if (geparst.testmodus) {
    effektiv = EINE_STUFE_MILDER[effektiv] || effektiv;
  }
  const basis = POLICY_TEXT[effektiv] || POLICY_TEXT.none;

  let status = basis.status;
  let bedeutung = basis.bedeutung;
  let aktion = 'Prüfe von Zeit zu Zeit, ob der Eintrag noch zu deinen Mailservern passt.';

  if (effektiv === 'none' && !geparst.hatBerichtsAdresse) {
    aktion =
      'Ergänze eine rua-Adresse (das ist die Adresse, an die Berichte über deine Mails gehen), bevor du auf p=quarantine oder p=reject verschärfst.';
  } else if (effektiv === 'none') {
    aktion = 'Wenn die Berichte unauffällig sind, verschärfe schrittweise auf p=quarantine und später p=reject.';
  }

  if (geparst.testmodus && effektiv !== effektivVorTestmodus) {
    bedeutung += ` Mit t=y (Testmodus) wird aktuell nur ${effektiv === 'none' ? 'beobachtet' : `wie ${effektiv}`} angewendet, nicht ${effektivVorTestmodus}.`;
    aktion = `Setze t=n (oder entferne das Tag), sobald du sicher bist, dass ${effektivVorTestmodus} nichts Echtes blockiert.`;
  } else if (geparst.testmodus) {
    bedeutung += ' Das t=y-Tag (Testmodus) hat hier keine Auswirkung mehr, weil schon beobachtet wird.';
  }

  if (geparst.geretteteRua) {
    bedeutung += ' Im Eintrag gibt es einen Tippfehler (p=, sp= oder np= ist ungültig) - deshalb gilt er wie p=none.';
    aktion = `Korrigiere den Tippfehler im Eintrag. ${aktion}`;
  }

  return {
    status,
    titel: abgeleitetVon ? `${basis.titel} (übernommen von ${abgeleitetVon})` : basis.titel,
    bedeutung: abgeleitetVon
      ? `${bedeutung} Diese Domain hat keinen eigenen DMARC-Eintrag und übernimmt deshalb die Regel von ${abgeleitetVon}.`
      : bedeutung,
    aktion,
    raw: geparst.raw,
    quelle: abgeleitetVon || eigeneDomain,
  };
}

// Ergänzt die Empfehlung um den Hinweis, dass "p=reject" sofort möglich ist,
// wenn diese Domain laut MX ausdrücklich keine Mails annimmt (bestätigtes
// Null-MX, RFC 7505) - bei bloß fehlendem MX ist der Mailempfang dagegen nur
// unklar (siehe js/mx.js), dafür gilt dieser Zusatz NICHT.
export function ergaenzeMailkontext(dmarcErgebnis, { empfaengtMails }) {
  if (empfaengtMails) return dmarcErgebnis;
  if (dmarcErgebnis.status !== 'rot' && dmarcErgebnis.status !== 'gelb') return dmarcErgebnis;
  if (!dmarcErgebnis.aktion) return dmarcErgebnis;
  return {
    ...dmarcErgebnis,
    aktion: `${dmarcErgebnis.aktion} Falls diese Domain gar keine Mails verschickt, kannst du auch direkt mit p=reject einsteigen.`,
  };
}
