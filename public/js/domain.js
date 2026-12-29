// Reine Hilfsfunktion, kein DOM, kein Netzzugriff.
//
// Nimmt die Eingabe eines Menschen entgegen (Domain, E-Mail-Adresse oder URL)
// und kürzt sie auf die Domain, die danach bei den DNS-Abfragen verwendet
// wird. Wandelt Umlaut-Domains über die eingebaute URL-Klasse in Punycode um
// (kein eigener Punycode-Code nötig, das kann die Plattform schon selbst).

export const DOMAIN_FEHLER = {
  LEER: 'leer',
  UNGUELTIG: 'ungueltig',
  MEHRDEUTIG: 'mehrdeutig',
};

// Index des ersten Pfad-, Query- oder Anker-Zeichens - oder die Länge der
// Zeichenkette, wenn keins davon vorkommt. Dient nur dazu, bei einer Eingabe
// OHNE Schema zu entscheiden, ob ein "@" zur eigentlichen Eingabe gehört
// (E-Mail-Adresse) oder nur Teil eines Pfads/Query-Strings ist.
function ersterTrennerIndex(wert) {
  const treffer = wert.match(/[/?#]/);
  return treffer ? treffer.index : wert.length;
}

// Alles nach dem letzten "@" in abschnitt - oder null, wenn dort kein "@"
// steht.
function domainNachLetztemAt(abschnitt) {
  const at = abschnitt.lastIndexOf('@');
  return at === -1 ? null : abschnitt.slice(at + 1);
}

export function ermittleDomain(eingabe) {
  if (typeof eingabe !== 'string') {
    return { ok: false, grund: DOMAIN_FEHLER.LEER };
  }
  const original = eingabe.trim();
  if (original === '') {
    return { ok: false, grund: DOMAIN_FEHLER.LEER };
  }

  let rohDomain = null;
  // www. als alleinstehendes Subdomain-Label wird nur bei einer Webadresse
  // oder einer nackten Domain entfernt (dort ist die Hauptdomain gemeint) -
  // bei einer E-Mail-Adresse bleibt die Subdomain erhalten, denn
  // "person@www.beispiel.de" prüft gezielt www.beispiel.de.
  let wwwErlaubt = true;

  const mailtoTreffer = original.match(/^mailto:(.*)$/i);
  // Nur ein Schema MIT Autorität ("://") zählt hier als "vollständige URL" -
  // ein bloßes "scheme:" wäre sonst nicht von "domain.tld:port" zu
  // unterscheiden (ein Doppelpunkt nach Buchstaben/Punkten ist nach
  // RFC 3986 technisch auch ein gültiger Schemaname).
  const schemaTreffer = original.match(/^([a-z][a-z0-9+.-]*):\/\/(.*)$/i);

  if (mailtoTreffer) {
    // "mailto:" ist für die URL-Klasse kein "besonderes" Schema (nur
    // http(s)/ws(s)/ftp/file sind das) - dadurch landet alles bis zum ersten
    // "?" oder "#" unverändert in pathname. Das trennt die Mailadresse
    // zuverlässig von einem eventuell vorhandenen Query-String wie
    // "?subject=jemand@beispiel.net", ohne dessen "@" zu verwechseln.
    try {
      const url = new URL(original);
      rohDomain = domainNachLetztemAt(decodeURIComponent(url.pathname));
    } catch {
      rohDomain = domainNachLetztemAt(mailtoTreffer[1].split(/[?#]/)[0]);
    }
    wwwErlaubt = false;
  } else if (schemaTreffer) {
    // Vollständige URL mit Schema und Autorität: Erst Pfad/Query/Anker
    // abschneiden (alles ab dem ersten "/", "?" oder "#" NACH der Autorität
    // gehört nicht mehr dazu, auch ein "@" darin nicht, z.B.
    // "/@nutzer/seite"), dann einen eventuellen Benutzerteil
    // ("user:pw@beispiel.de") über das letzte "@" abtrennen, zuletzt den
    // Port. Bewusst ohne new URL().hostname, das würde Umlaute an dieser
    // Stelle schon zu früh in Punycode wandeln und die spätere
    // wurdeUmgewandelt-Erkennung verfälschen (siehe unten).
    const autoritaet = schemaTreffer[2];
    let host = autoritaet.slice(0, ersterTrennerIndex(autoritaet));
    const atIndex = host.lastIndexOf('@');
    if (atIndex !== -1) host = host.slice(atIndex + 1);
    if (host.startsWith('[')) {
      const ende = host.indexOf(']');
      rohDomain = ende === -1 ? host : host.slice(0, ende + 1);
    } else {
      rohDomain = host.split(':')[0];
    }
  } else {
    // Kein Schema: zuerst grob in "vor dem ersten Pfad/Query/Anker" und den
    // Rest trennen. Nur wenn DORT ein "@" steht, ist es eindeutig eine
    // Mailadresse ("person@www.beispiel.de").
    const kopf = original.slice(0, ersterTrennerIndex(original));
    const emailDomain = domainNachLetztemAt(kopf);
    if (emailDomain) {
      rohDomain = emailDomain;
      wwwErlaubt = false;
    } else if (/[@\uFF20\uFE6B]|%40/i.test(original)) {
      // Auch die breiten Schreibweisen des Zeichens und "%40" zählen als "@".
      // Ein "@" taucht erst NACH dem ersten "/", "?" oder "#" auf
      // ("beispiel.de/@nutzer", "beispiel.de?email=person@beispiel.net",
      // aber auch "anna.meier#team@beispiel.de" oder
      // "anna.meier?team@beispiel.de" - der Teil vor dem "#"/"?" kann im
      // Ortsteil einer Mailadresse stehen). Ohne Schema ist das nicht
      // zuverlässig aufzulösen: Ist es eine Webadresse mit Mailadresse im
      // Pfad/Query (dann gehört das "@" NICHT zur Domain), oder eine
      // Mailadresse, deren Ortsteil zufällig wie ein Pfad/Query aussieht
      // (dann würde der Ortsteil sonst fälschlich als Domain geprüft und an
      // den DNS-Dienst geschickt - ein Datenschutzleck)? Beides bewusst
      // NICHT raten: keine DNS-Abfrage, eigener Fehlergrund.
      return { ok: false, grund: DOMAIN_FEHLER.MEHRDEUTIG };
    } else {
      // Port abschneiden, Pfad/Query/Anker sind über "kopf" schon weg.
      // Bewusst kein new URL()-Aufruf hier - aus demselben Grund wie oben.
      rohDomain = kopf.split(':')[0];
    }
  }

  if (!rohDomain) {
    return { ok: false, grund: DOMAIN_FEHLER.UNGUELTIG };
  }

  let wert = rohDomain.trim().toLowerCase();
  if (wwwErlaubt) {
    wert = wert.replace(/^www\./, '');
  }
  // Abschließenden Punkt entfernen (DNS-Schreibweise für einen absoluten
  // Domainnamen, z.B. "beispiel.de.") - fachlich dieselbe Domain.
  wert = wert.replace(/\.$/, '');

  if (wert === '') {
    return { ok: false, grund: DOMAIN_FEHLER.UNGUELTIG };
  }

  let hostname;
  try {
    const url = new URL('https://' + wert);
    hostname = url.hostname;
  } catch {
    return { ok: false, grund: DOMAIN_FEHLER.UNGUELTIG };
  }

  if (!hostname || !hostname.includes('.') || hostname.length > 253) {
    return { ok: false, grund: DOMAIN_FEHLER.UNGUELTIG };
  }
  // Nach der Punycode-Umwandlung durch URL() bleiben nur noch ASCII-Zeichen
  // übrig (auch Unterstriche sind damit ausgeschlossen). Alles andere heißt:
  // ungültige Eingabe.
  if (!/^[a-z0-9.-]+$/.test(hostname)) {
    return { ok: false, grund: DOMAIN_FEHLER.UNGUELTIG };
  }
  // IP-Adressen sind keine Domains - MX/SPF/DMARC lassen sich dafür nicht
  // sinnvoll abfragen (IPv6-Literale behält die URL-Klasse in [...]).
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(hostname) || hostname.startsWith('[')) {
    return { ok: false, grund: DOMAIN_FEHLER.UNGUELTIG };
  }

  // Leere oder zu lange Labels sowie ein Bindestrich am Labelrand sind nach
  // DNS-Regeln (RFC 1035 Abschnitt 2.3.1) ungültig - das prüft die URL-Klasse
  // selbst nicht.
  const labels = hostname.split('.');
  for (const label of labels) {
    if (label.length === 0 || label.length > 63) {
      return { ok: false, grund: DOMAIN_FEHLER.UNGUELTIG };
    }
    if (label.startsWith('-') || label.endsWith('-')) {
      return { ok: false, grund: DOMAIN_FEHLER.UNGUELTIG };
    }
  }

  return {
    ok: true,
    domain: hostname,
    eingabe: wert,
    wurdeUmgewandelt: wert !== hostname,
  };
}

// Liefert die möglichen übergeordneten (Organisations-)Domains für die
// DMARC-Vererbung bei Subdomains (DNS Tree Walk, RFC 9989 Abschnitt 4.10).
//
// Schritt 4 dort: Hat die Domain weniger als 8 Labels, wird für die erste
// Abfrage nur ein Label entfernt (nächste Elternebene). Hat sie 8 oder mehr
// Labels, wird SOFORT auf 7 Labels gekürzt (nicht schrittweise) - sonst
// würde man bei sehr langen Domains nie oben ankommen. Danach wird wieder
// ein Label nach dem anderen entfernt, bis höchstens 7 weitere Abfragen
// gelaufen sind (zusammen mit der Abfrage der Domain selbst also höchstens
// 8 - die von RFC 9989 genannte Obergrenze). Anders als eine
// Public-Suffix-Liste braucht das keine externen Daten, geht dafür auch
// über mehrteilige Endungen wie "co.uk" hinaus bis zur Top-Level-Domain
// hoch, falls dort (unüblich) ein Eintrag läge.
//
// Beispiel aus RFC 9989 Abschnitt 4.10 für "a.b.c.d.e.f.g.h.i.j.mail.example.com"
// (13 Labels): die sieben Abfragen sind g.h.i.j.mail.example.com,
// h.i.j.mail.example.com, i.j.mail.example.com, j.mail.example.com,
// mail.example.com, example.com, com.
export function elternDomains(domain, maxEbenen = 7) {
  const teile = domain.split('.');
  const anzahlLabels = teile.length;
  const start = anzahlLabels < 8 ? 1 : anzahlLabels - 7;
  const ergebnisse = [];
  for (let i = start; i < teile.length && ergebnisse.length < maxEbenen; i += 1) {
    ergebnisse.push(teile.slice(i).join('.'));
  }
  return ergebnisse;
}
