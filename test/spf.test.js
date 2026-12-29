import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSpfAntworten, bewerteSpf, ergaenzeMailkontext } from '../public/js/spf.js';

function bewerte(txtListe, optionen) {
  return bewerteSpf(parseSpfAntworten(txtListe), optionen);
}

test('kein TXT-Eintrag ergibt rot: kein SPF', () => {
  const r = bewerte([]);
  assert.equal(r.status, 'rot');
  assert.match(r.titel, /Kein SPF/);
});

test('TXT-Einträge ohne v=spf1 werden ignoriert', () => {
  const r = bewerte(['"google-site-verification=abc"']);
  assert.equal(r.status, 'rot');
});

test('-all ergibt gruen (strikt)', () => {
  const r = bewerte(['"v=spf1 mx -all"']);
  assert.equal(r.status, 'gruen');
  assert.match(r.titel, /-all/);
});

test('~all ergibt gelb (weich) und warnt vor verfrühtem Umstieg', () => {
  const r = bewerte(['"v=spf1 include:_spf.beispiel.de ~all"']);
  assert.equal(r.status, 'gelb');
  assert.match(r.aktion, /Sammle vorher alle Dienste/);
});

test('~all bei bereits verschärftem DMARC gilt nicht als Mangel', () => {
  const r = bewerte(['"v=spf1 include:_spf.beispiel.de ~all"'], { dmarcVerschaerft: true });
  assert.equal(r.status, 'gelb');
  assert.match(r.aktion, /in Ordnung/);
  assert.doesNotMatch(r.aktion, /Sammle vorher/);
});

test('?all ergibt gelb (ergebnislos)', () => {
  const r = bewerte(['"v=spf1 a ?all"']);
  assert.equal(r.status, 'gelb');
});

test('+all ergibt rot (erlaubt ausdrücklich jeden)', () => {
  const r = bewerte(['"v=spf1 +all"']);
  assert.equal(r.status, 'rot');
  assert.match(r.titel, /\+all/);
});

test('kein all und kein redirect ergibt gelb (unvollständig)', () => {
  const r = bewerte(['"v=spf1 include:_spf.beispiel.de"']);
  assert.equal(r.status, 'gelb');
  assert.match(r.titel, /Unvollständig/);
});

test('mehrere SPF-TXT-Einträge ergeben rot (PermError nach RFC 7208)', () => {
  const r = bewerte(['"v=spf1 -all"', '"v=spf1 ~all"']);
  assert.equal(r.status, 'rot');
  assert.match(r.titel, /Mehrere/);
});

test('geteilte TXT-Strings werden vor der Auswertung zusammengefügt', () => {
  const r = bewerte(['"v=spf1 include:_spf.beispiel.de " "-all"']);
  assert.equal(r.status, 'gruen');
});

test('unbekannter Mechanismus wird als fehlerhaft markiert, auch wenn ein all folgt', () => {
  const r = bewerte(['"v=spf1 garbeled!!! -all"']);
  assert.equal(r.status, 'rot');
  assert.match(r.titel, /fehlerhaft/);
});

test('unbekannter Modifier (name=wert) wird laut RFC 7208 ignoriert, nicht als Fehler gewertet', () => {
  const r = bewerte(['"v=spf1 ra=postmaster@beispiel.de rp=20 -all"']);
  assert.equal(r.status, 'gruen');
});

test('unbekannter Modifier allein ändert das Ergebnis nicht gegenüber ohne ihn', () => {
  const mitModifier = bewerte(['"v=spf1 mx rp=10 ~all"']);
  const ohneModifier = bewerte(['"v=spf1 mx ~all"']);
  assert.equal(mitModifier.status, ohneModifier.status);
});

test('redirect= ohne auflösbares Ergebnis ist grau (konnte nicht geprüft werden)', () => {
  const geparst = parseSpfAntworten(['"v=spf1 redirect=_spf.beispiel.de"']);
  const r = bewerteSpf(geparst, { redirect: null });
  assert.equal(r.status, 'grau');
  assert.match(r.titel, /anderen Eintrag/);
});

test('redirect= mit Netzfehler am Ziel ist grau, nicht gelb oder rot', () => {
  const geparst = parseSpfAntworten(['"v=spf1 redirect=_spf.beispiel.de"']);
  const r = bewerteSpf(geparst, { redirect: { art: 'netzfehler' } });
  assert.equal(r.status, 'grau');
});

test('redirect= mit Ziel ohne gültiges SPF ist rot (Fehler), nicht grau', () => {
  const geparst = parseSpfAntworten(['"v=spf1 redirect=_spf.beispiel.de"']);
  const r = bewerteSpf(geparst, { redirect: { art: 'fehler' } });
  assert.equal(r.status, 'rot');
  assert.match(r.titel, /fehlerhaften Eintrag/);
});

test('redirect= mit aufgelöstem Ziel übernimmt dessen all-Regel', () => {
  const geparst = parseSpfAntworten(['"v=spf1 redirect=_spf.beispiel.de"']);
  const r = bewerteSpf(geparst, { redirect: { art: 'aufgeloest', all: '-' } });
  assert.equal(r.status, 'gruen');
  assert.match(r.bedeutung, /_spf\.beispiel\.de/);
});

test('case-insensitive v=spf1 wird trotzdem erkannt', () => {
  const r = bewerte(['"V=SPF1 -all"']);
  assert.equal(r.status, 'gruen');
});

test('ergaenzeMailkontext: ohne Mailempfang ergänzt rote/gelbe Ergebnisse um den Hinweis auf sofortiges -all', () => {
  const r = bewerte([]); // rot, kein SPF
  const ergaenzt = ergaenzeMailkontext(r, { empfaengtMails: false });
  assert.match(ergaenzt.aktion, /gar keine Mails verschickt/);
});

test('ergaenzeMailkontext: bei Mailempfang bleibt die Empfehlung unverändert', () => {
  const r = bewerte([]);
  const unveraendert = ergaenzeMailkontext(r, { empfaengtMails: true });
  assert.equal(unveraendert.aktion, r.aktion);
});

test('ergaenzeMailkontext: ein gruenes Ergebnis wird nicht angefasst', () => {
  const r = bewerte(['"v=spf1 -all"']);
  const ergaenzt = ergaenzeMailkontext(r, { empfaengtMails: false });
  assert.equal(ergaenzt.aktion, r.aktion);
});
