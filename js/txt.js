// Reine Hilfsfunktion, kein DOM, kein Netzzugriff.
//
// DNS-TXT-Einträge können aus mehreren Teilstrings bestehen (RFC 1035,
// ein TXT-Record ist eine Liste von "character-strings"). Der DNS-over-HTTPS-
// Dienst liefert den Rohwert als eine einzige Zeichenkette, in der jeder
// Teilstring in Anführungszeichen steht, zum Beispiel:
//   "v=spf1 include:beispiel.de " "~all"
// Diese Funktion schneidet die Anführungszeichen weg und fügt die Teile
// OHNE zusätzliches Leerzeichen zusammen, wie es RFC 7208 Abschnitt 3.3
// für SPF vorschreibt (und was für DMARC-Einträge ebenso gilt).
export function parseTxtData(rawData) {
  if (typeof rawData !== 'string') {
    return '';
  }
  const treffer = rawData.match(/"((?:[^"\\]|\\.)*)"/g);
  if (!treffer) {
    // Kein Anführungszeichen im Rohwert: unverändert zurückgeben.
    return rawData.trim();
  }
  return treffer.map((stueck) => stueck.slice(1, -1).replace(/\\"/g, '"')).join('');
}
