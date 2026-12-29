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

// --- S01/S03: maschinenlesbarer Code für js/urteil.js ---

test('code: kein SPF ergibt SPF_FEHLT', () => {
  assert.equal(bewerte([]).code, 'SPF_FEHLT');
});

test('code: mehrere SPF-Einträge ergibt SPF_MEHRFACH', () => {
  assert.equal(bewerte(['"v=spf1 -all"', '"v=spf1 ~all"']).code, 'SPF_MEHRFACH');
});

test('code: fehlerhafter Eintrag ergibt SPF_UNGUELTIG', () => {
  assert.equal(bewerte(['"v=spf1 garbeled!!! -all"']).code, 'SPF_UNGUELTIG');
});

test('code: +all ergibt SPF_ERLAUBT_JEDEN', () => {
  assert.equal(bewerte(['"v=spf1 +all"']).code, 'SPF_ERLAUBT_JEDEN');
});

test('code: bare "all" ohne Vorzeichen zählt genau wie +all als SPF_ERLAUBT_JEDEN', () => {
  const r = bewerte(['"v=spf1 all"']);
  assert.equal(r.code, 'SPF_ERLAUBT_JEDEN');
  assert.equal(r.status, 'rot');
});

test('code: -all/~all/?all ergeben SPF_OK', () => {
  assert.equal(bewerte(['"v=spf1 -all"']).code, 'SPF_OK');
  assert.equal(bewerte(['"v=spf1 ~all"']).code, 'SPF_OK');
  assert.equal(bewerte(['"v=spf1 ?all"']).code, 'SPF_OK');
});

test('code: redirect= ohne Ergebnis ergibt SPF_GRAU', () => {
  const geparst = parseSpfAntworten(['"v=spf1 redirect=_spf.beispiel.de"']);
  const r = bewerteSpf(geparst, { redirect: null });
  assert.equal(r.code, 'SPF_GRAU');
});

test('code: redirect= auf ein über redirect geerbtes +all ergibt ebenfalls SPF_ERLAUBT_JEDEN', () => {
  const geparst = parseSpfAntworten(['"v=spf1 redirect=_spf.beispiel.de"']);
  const r = bewerteSpf(geparst, { redirect: { art: 'aufgeloest', all: '+' } });
  assert.equal(r.code, 'SPF_ERLAUBT_JEDEN');
  assert.equal(r.status, 'rot');
});

test('code: redirect= auf ein fehlerhaftes Ziel ergibt SPF_UNGUELTIG', () => {
  const geparst = parseSpfAntworten(['"v=spf1 redirect=_spf.beispiel.de"']);
  const r = bewerteSpf(geparst, { redirect: { art: 'fehler' } });
  assert.equal(r.code, 'SPF_UNGUELTIG');
});

// --- S03: feingranulare RFC-7208-Syntaxprüfung (Abschnitte 4.6, 5, 6, 7, 12) ---

test('S03: ungültige IPv4-Adresse (Oktett > 255) macht den Eintrag fehlerhaft', () => {
  const r = bewerte(['"v=spf1 ip4:999.1.1.1 -all"']);
  assert.equal(r.status, 'rot');
  assert.equal(r.code, 'SPF_UNGUELTIG');
});

test('S03: gültige IPv4-Adresse mit und ohne Präfix bleibt gültig', () => {
  assert.equal(bewerte(['"v=spf1 ip4:192.0.2.1 -all"']).status, 'gruen');
  assert.equal(bewerte(['"v=spf1 ip4:192.0.2.0/24 -all"']).status, 'gruen');
});

test('S03: IPv4-Präfix außerhalb 0-32 ist ungültig', () => {
  assert.equal(bewerte(['"v=spf1 ip4:192.0.2.0/33 -all"']).status, 'rot');
});

test('S03: IPv4-Oktett mit führender Null ist ungültig (Oktal-Verwechslung)', () => {
  assert.equal(bewerte(['"v=spf1 ip4:192.0.02.1 -all"']).status, 'rot');
});

test('S03: gültige IPv6-Adresse mit und ohne Präfix bleibt gültig', () => {
  assert.equal(bewerte(['"v=spf1 ip6:2001:db8::1 -all"']).status, 'gruen');
  assert.equal(bewerte(['"v=spf1 ip6:2001:db8::/32 -all"']).status, 'gruen');
  assert.equal(bewerte(['"v=spf1 ip6:::ffff:192.0.2.1 -all"']).status, 'gruen');
});

test('S03: ungültige IPv6-Adresse macht den Eintrag fehlerhaft', () => {
  assert.equal(bewerte(['"v=spf1 ip6:nicht-valide -all"']).status, 'rot');
});

test('S03: IPv6-Präfix außerhalb 0-128 ist ungültig', () => {
  assert.equal(bewerte(['"v=spf1 ip6:2001:db8::/129 -all"']).status, 'rot');
});

test('S03: include ohne Ziel ist fehlerhaft (Pflichtparameter fehlt)', () => {
  const r = bewerte(['"v=spf1 include -all"']);
  assert.equal(r.status, 'rot');
  assert.equal(r.code, 'SPF_UNGUELTIG');
});

test('S03: include mit gültigem Ziel bleibt gültig', () => {
  assert.equal(bewerte(['"v=spf1 include:_spf.beispiel.de -all"']).status, 'gruen');
});

test('S03: a und mx ohne Ziel sind gültig (beziehen sich auf die eigene Domain)', () => {
  assert.equal(bewerte(['"v=spf1 a -all"']).status, 'gruen');
  assert.equal(bewerte(['"v=spf1 mx -all"']).status, 'gruen');
});

test('S03: a/mx mit Ziel und dual-cidr-length (/ip4 und //ip6) bleiben gültig', () => {
  assert.equal(bewerte(['"v=spf1 a:mail.beispiel.de/24 -all"']).status, 'gruen');
  assert.equal(bewerte(['"v=spf1 a/24//64 -all"']).status, 'gruen');
  assert.equal(bewerte(['"v=spf1 mx//64 -all"']).status, 'gruen');
});

test('S03: a mit ungültigem Präfix ist fehlerhaft', () => {
  assert.equal(bewerte(['"v=spf1 a/99 -all"']).status, 'rot');
});

test('S03: ptr ohne Ziel ist gültig, ptr MIT Präfix (dual-cidr-length) ist dagegen ungültig', () => {
  assert.equal(bewerte(['"v=spf1 ptr -all"']).status, 'gruen');
  assert.equal(bewerte(['"v=spf1 ptr:beispiel.de -all"']).status, 'gruen');
  assert.equal(bewerte(['"v=spf1 ptr/24 -all"']).status, 'rot');
});

test('S03: exists braucht ein Ziel und akzeptiert gültige Makros darin', () => {
  assert.equal(bewerte(['"v=spf1 exists -all"']).status, 'rot');
  assert.equal(bewerte(['"v=spf1 exists:%{ir}.%{l1r+-}._spf.%{d} -all"']).status, 'gruen');
});

test('S03: unbekannter Makro-Buchstabe ist fehlerhaft, kein falscher Alarm bei gültigen Makros', () => {
  assert.equal(bewerte(['"v=spf1 exists:%{z}.beispiel.de -all"']).status, 'rot');
  assert.equal(bewerte(['"v=spf1 exists:%{d}.beispiel.de -all"']).status, 'gruen');
});

test('S03: redirect= und exp= höchstens einmal, sonst fehlerhaft', () => {
  assert.equal(bewerte(['"v=spf1 redirect=a.beispiel.de redirect=b.beispiel.de"']).status, 'rot');
  assert.equal(bewerte(['"v=spf1 -all exp=a.beispiel.de exp=b.beispiel.de"']).status, 'rot');
});

test('S03: redirect= mit syntaktisch ungültigem Ziel wird als fehlerhaft ausgewertet', () => {
  const r = bewerte(['"v=spf1 redirect=%x.beispiel.de"']);
  assert.equal(r.status, 'rot');
  assert.equal(r.code, 'SPF_UNGUELTIG');
});

test('S03: Mechanismen hinter all werden zwar ignoriert, müssen aber syntaktisch stimmen', () => {
  const r = bewerte(['"v=spf1 -all ip4:999.1.1.1"']);
  assert.equal(r.status, 'rot');
});

test('S03: Groß-/Kleinschreibung ist bei Mechanismusnamen egal', () => {
  assert.equal(bewerte(['"v=spf1 IP4:192.0.2.1 -ALL"']).status, 'gruen');
});
