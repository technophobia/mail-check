// Reine Hilfsfunktion, kein DOM, kein Netzzugriff.
//
// Nimmt die Eingabe eines Menschen entgegen (Domain, E-Mail-Adresse oder URL)
// und kürzt sie auf die Domain, die danach bei den DNS-Abfragen verwendet
// wird. Wandelt Umlaut-Domains über die eingebaute URL-Klasse in Punycode um
// (kein eigener Punycode-Code nötig, das kann die Plattform schon selbst).

export const DOMAIN_FEHLER = {
  LEER: 'leer',
  UNGUELTIG: 'ungueltig',
};

function entferneSchema(wert) {
  return wert.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '');
}

export function ermittleDomain(eingabe) {
  if (typeof eingabe !== 'string') {
    return { ok: false, grund: DOMAIN_FEHLER.LEER };
  }
  let wert = eingabe.trim();
  if (wert === '') {
    return { ok: false, grund: DOMAIN_FEHLER.LEER };
  }

  // mailto:-Präfix, falls jemand den Link aus dem Mailprogramm kopiert.
  wert = wert.replace(/^mailto:/i, '');

  // E-Mail-Adresse: alles vor dem letzten @ verwerfen.
  const atIndex = wert.lastIndexOf('@');
  if (atIndex !== -1 && !wert.slice(0, atIndex).includes('/')) {
    wert = wert.slice(atIndex + 1);
  }

  wert = entferneSchema(wert);
  // Pfad, Query-String oder Anker abschneiden.
  wert = wert.split(/[/?#]/)[0];
  // Port abschneiden.
  wert = wert.split(':')[0];
  wert = wert.trim().toLowerCase();

  if (wert === '') {
    return { ok: false, grund: DOMAIN_FEHLER.LEER };
  }

  // www. als alleinstehendes Subdomain-Label entfernen (häufigster Fall
  // beim Einfügen einer kompletten Web-Adresse).
  wert = wert.replace(/^www\./, '');
  // Abschließenden Punkt entfernen (DNS-Schreibweise für einen absoluten
  // Domainnamen, z.B. "beispiel.de.") - fachlich dieselbe Domain.
  wert = wert.replace(/\.$/, '');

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
  // übrig. Alles andere heißt: ungültige Eingabe.
  if (!/^[a-z0-9.-]+$/.test(hostname)) {
    return { ok: false, grund: DOMAIN_FEHLER.UNGUELTIG };
  }
  // IP-Adressen sind keine Domains - MX/SPF/DMARC lassen sich dafür nicht
  // sinnvoll abfragen (IPv6-Literale behält die URL-Klasse in [...]).
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(hostname) || hostname.startsWith('[')) {
    return { ok: false, grund: DOMAIN_FEHLER.UNGUELTIG };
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
