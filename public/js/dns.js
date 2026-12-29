// Netzschicht: DNS-Abfragen per DNS over HTTPS (Cloudflare, JSON-Format).
// Bewusst getrennt von js/spf.js, js/dmarc.js und js/mx.js, damit die
// Auswertungslogik ohne Netzzugriff testbar bleibt.
//
// Dokumentation: https://developers.cloudflare.com/1.1.1.1/encrypted-dns/dns-over-https/make-api-requests/dns-json/
// Die eingegebene Domain geht dabei an cloudflare-dns.com (siehe README,
// Abschnitt Datenschutz).

export const DOH_ENDPUNKT = 'https://cloudflare-dns.com/dns-query';

export const DNS_STATUS = {
  NOERROR: 0,
  FORMERR: 1,
  SERVFAIL: 2,
  NXDOMAIN: 3,
  NOTIMP: 4,
  REFUSED: 5,
};

// Jeder DNS-Status außer NOERROR (0) und NXDOMAIN (3) heißt: der DNS-Dienst
// konnte keine verlässliche Auskunft geben (SERVFAIL, REFUSED, FORMERR, ...).
// Das ist IMMER "konnte nicht geprüft werden" (grau) - nie rot, nie grün.
// NXDOMAIN dagegen ist eine eindeutige Auskunft ("diesen Namen gibt es
// nicht") und zählt hier bewusst nicht als Fehler.
export function istFehlerStatus(status) {
  return status !== DNS_STATUS.NOERROR && status !== DNS_STATUS.NXDOMAIN;
}

// name/typ: z.B. ("beispiel.de", "MX"). fetchImpl erlaubt es Tests, einen
// Fake statt des echten Browser-fetch einzusetzen.
export async function frageDns(name, typ, { timeoutMs = 8000, fetchImpl = fetch } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const url = `${DOH_ENDPUNKT}?name=${encodeURIComponent(name)}&type=${encodeURIComponent(typ)}`;
    const antwort = await fetchImpl(url, {
      headers: { accept: 'application/dns-json' },
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: controller.signal,
    });
    if (!antwort.ok) {
      return { ok: false, grund: 'netzfehler', httpStatus: antwort.status };
    }
    const daten = await antwort.json();
    return { ok: true, daten };
  } catch (fehler) {
    if (fehler && fehler.name === 'AbortError') {
      return { ok: false, grund: 'timeout' };
    }
    return { ok: false, grund: 'netzfehler', fehler: String((fehler && fehler.message) || fehler) };
  } finally {
    clearTimeout(timer);
  }
}

// Zieht aus einer erfolgreichen DNS-JSON-Antwort nur die "data"-Werte der
// passenden Antwort-Einträge (Cloudflare liefert manchmal zusätzliche
// CNAME-Zwischenschritte im Answer-Array mit).
export function antwortWerte(daten, typNummer) {
  if (!daten || !Array.isArray(daten.Answer)) return [];
  return daten.Answer.filter((eintrag) => eintrag.type === typNummer).map((eintrag) => eintrag.data);
}
