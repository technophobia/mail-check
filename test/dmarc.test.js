import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDmarcAntworten, bewerteDmarc, waehleVererbteDmarcRegel, ergaenzeMailkontext } from '../public/js/dmarc.js';

function bewerte(txtListe, extra = {}) {
  const geparst = parseDmarcAntworten(txtListe);
  return bewerteDmarc({ geparst, eigeneDomain: 'beispiel.de', ...extra });
}

test('kein TXT-Eintrag ergibt rot: kein DMARC', () => {
  const r = bewerte([]);
  assert.equal(r.status, 'rot');
  assert.match(r.titel, /Kein DMARC/);
});

test('p=none ergibt gelb', () => {
  const r = bewerte(['"v=DMARC1; p=none; rua=mailto:dmarc@beispiel.de"']);
  assert.equal(r.status, 'gelb');
  assert.match(r.titel, /p=none/);
});

test('p=none ohne rua empfiehlt zuerst Berichte einzurichten', () => {
  const r = bewerte(['"v=DMARC1; p=none"']);
  assert.equal(r.status, 'gelb');
  assert.match(r.aktion, /rua/);
});

test('p=quarantine ergibt gruen', () => {
  const r = bewerte(['"v=DMARC1; p=quarantine"']);
  assert.equal(r.status, 'gruen');
});

test('p=reject ergibt gruen', () => {
  const r = bewerte(['"v=DMARC1; p=reject"']);
  assert.equal(r.status, 'gruen');
});

test('fehlendes p= MIT gültiger rua-Adresse gilt laut RFC 9989 Abschnitt 4.10.1 als p=none', () => {
  const r = bewerte(['"v=DMARC1; rua=mailto:dmarc@beispiel.de"']);
  assert.equal(r.status, 'gelb');
  assert.match(r.titel, /p=none/);
});

test('fehlendes p= OHNE gültige rua-Adresse wird laut RFC 9989 Abschnitt 4.10.1 gar nicht angewendet (rot, fehlerhaft)', () => {
  const r = bewerte(['"v=DMARC1; adkim=s"']);
  assert.equal(r.status, 'rot');
  assert.match(r.titel, /fehlerhaft/);
});

test('ungültiger p-Wert ohne gültige rua ergibt rot: fehlerhaft', () => {
  const r = bewerte(['"v=DMARC1; p=blockieren"']);
  assert.equal(r.status, 'rot');
  assert.match(r.titel, /fehlerhaft/);
});

test('ungültiger p-Wert MIT gültiger rua wird wie p=none behandelt, mit Tippfehler-Hinweis', () => {
  const r = bewerte(['"v=DMARC1; p=blockieren; rua=mailto:dmarc@beispiel.de"']);
  assert.equal(r.status, 'gelb');
  assert.match(r.bedeutung, /Tippfehler/);
});

test('ungültiger sp-Wert mit gültiger rua wirft den ganzen Eintrag auf p=none zurück (nicht nur sp)', () => {
  const r = bewerte(['"v=DMARC1; p=reject; sp=komisch; rua=mailto:dmarc@beispiel.de"']);
  assert.equal(r.status, 'gelb');
});

test('ungültiger np-Wert ohne gültige rua ergibt rot: fehlerhaft', () => {
  const r = bewerte(['"v=DMARC1; p=reject; np=komisch"']);
  assert.equal(r.status, 'rot');
});

test('v=DMARC1 ist fallsensitiv: v=dmarc1 (klein) wird nicht erkannt', () => {
  const r = bewerte(['"v=dmarc1; p=reject"']);
  assert.equal(r.status, 'rot');
  assert.match(r.titel, /Kein DMARC/);
});

test('mehrere DMARC-TXT-Einträge an derselben Stelle ergeben rot', () => {
  const r = bewerte(['"v=DMARC1; p=reject"', '"v=DMARC1; p=none"']);
  assert.equal(r.status, 'rot');
  assert.match(r.titel, /Mehrere/);
});

test('pct ist in RFC 9989 entfernt und wird ignoriert, auch mit einem ungültigen Wert', () => {
  const r = bewerte(['"v=DMARC1; p=reject; pct=0"']);
  assert.equal(r.status, 'gruen');
  assert.doesNotMatch(r.bedeutung, /pct/);
});

test('t=y bei p=reject wirkt wie quarantine (eine Stufe milder), bleibt gruen (RFC 9989 Abschnitt 4.7)', () => {
  const r = bewerte(['"v=DMARC1; p=reject; t=y"']);
  assert.equal(r.status, 'gruen');
  assert.match(r.bedeutung, /Testmodus/);
});

test('t=y bei p=quarantine wirkt wie none (eine Stufe milder), wird gelb', () => {
  const r = bewerte(['"v=DMARC1; p=quarantine; t=y"']);
  assert.equal(r.status, 'gelb');
  assert.match(r.bedeutung, /Testmodus/);
});

test('t=y bei p=none hat keine Wirkung auf den Status ("has no effect on any policy that is none")', () => {
  const r = bewerte(['"v=DMARC1; p=none; t=y"']);
  assert.equal(r.status, 'gelb');
});

test('t=n (oder fehlendes t=) lässt eine verschärfte Regel unverändert', () => {
  const r = bewerte(['"v=DMARC1; p=reject; t=n"']);
  assert.equal(r.status, 'gruen');
});

test('geerbte Regel einer Subdomain nutzt sp=, nicht p=', () => {
  const geparst = parseDmarcAntworten(['"v=DMARC1; p=reject; sp=none"']);
  const r = bewerteDmarc({ geparst, eigeneDomain: 'mail.beispiel.de', abgeleitetVon: 'beispiel.de' });
  assert.equal(r.status, 'gelb');
  assert.match(r.titel, /übernommen von beispiel\.de/);
});

test('geerbte Regel ohne sp= fällt auf p= zurück', () => {
  const geparst = parseDmarcAntworten(['"v=DMARC1; p=reject"']);
  const r = bewerteDmarc({ geparst, eigeneDomain: 'mail.beispiel.de', abgeleitetVon: 'beispiel.de' });
  assert.equal(r.status, 'gruen');
});

test('eigener Eintrag verwendet p=, sp= bleibt für die Domain selbst irrelevant', () => {
  const geparst = parseDmarcAntworten(['"v=DMARC1; p=reject; sp=none"']);
  const r = bewerteDmarc({ geparst, eigeneDomain: 'beispiel.de', abgeleitetVon: null });
  assert.equal(r.status, 'gruen');
});

test('geteilte TXT-Strings werden vor der Auswertung zusammengefügt', () => {
  const r = bewerte(['"v=DMARC1; p=reject; " "rua=mailto:dmarc@beispiel.de"']);
  assert.equal(r.status, 'gruen');
});

test('psd= und np= werden geparst, auch wenn sie hier nicht in die Ampel einfließen', () => {
  const geparst = parseDmarcAntworten(['"v=DMARC1; p=reject; np=quarantine; psd=n"']);
  assert.equal(geparst.np, 'quarantine');
  assert.equal(geparst.psd, 'n');
});

test('ergaenzeMailkontext: ohne Mailempfang ergänzt rote/gelbe Ergebnisse um den Hinweis auf sofortiges p=reject', () => {
  const r = bewerte([]); // rot, kein DMARC
  const ergaenzt = ergaenzeMailkontext(r, { empfaengtMails: false });
  assert.match(ergaenzt.aktion, /gar keine Mails verschickt/);
});

test('ergaenzeMailkontext: bei Mailempfang bleibt die Empfehlung unverändert', () => {
  const r = bewerte([]);
  const unveraendert = ergaenzeMailkontext(r, { empfaengtMails: true });
  assert.equal(unveraendert.aktion, r.aktion);
});

// --- waehleVererbteDmarcRegel: DNS Tree Walk, RFC 9989 Abschnitt 4.10/4.10.1/4.10.2 ---

function ebene(domain, roh) {
  return { domain, ok: true, geparst: parseDmarcAntworten([roh]) };
}

test('Tree Walk: ein gültiger Eintrag mit psd=n stoppt sofort und gilt selbst als Organisationsdomain', () => {
  const r = waehleVererbteDmarcRegel([
    ebene('mail.example.com', '"v=DMARC1; p=reject; sp=quarantine; psd=n"'),
    ebene('example.com', '"v=DMARC1; p=none"'),
  ]);
  assert.equal(r.art, 'gefunden');
  assert.equal(r.domain, 'mail.example.com');
});

test('Tree Walk: ein gültiger Eintrag mit psd=y stoppt sofort, seine eigene Regel gilt direkt', () => {
  const r = waehleVererbteDmarcRegel([
    ebene('example.com', '"v=DMARC1; p=reject; sp=quarantine; psd=y"'),
    ebene('com', '"v=DMARC1; p=none"'),
  ]);
  assert.equal(r.art, 'gefunden');
  assert.equal(r.domain, 'example.com');
  assert.equal(r.geparst.psd, 'y');
});

test('Tree Walk: ohne psd=n/y läuft die Suche weiter und der Treffer mit den wenigsten Labels gewinnt (RFC-Beispiel a.mail.example.com)', () => {
  // RFC 9989 Abschnitt 4.10.2, wörtliches Beispiel: Einträge bei
  // "_dmarc.mail.example.com" und "_dmarc.example.com", keiner mit psd=n/y ->
  // die Organisationsdomain ist "example.com" (wenigste Labels).
  const r = waehleVererbteDmarcRegel([
    ebene('mail.example.com', '"v=DMARC1; p=quarantine"'),
    ebene('example.com', '"v=DMARC1; p=reject"'),
    { domain: 'com', ok: true, geparst: { gefunden: false } },
  ]);
  assert.equal(r.art, 'gefunden');
  assert.equal(r.domain, 'example.com');
});

test('Tree Walk: steht auch auf der nächsthöheren Ebene ein gültiger Eintrag ohne psd=n/y, gewinnt der mit noch weniger Labels', () => {
  const r = waehleVererbteDmarcRegel([
    ebene('mail.example.com', '"v=DMARC1; p=quarantine"'),
    ebene('example.com', '"v=DMARC1; p=reject"'),
    ebene('com', '"v=DMARC1; p=none"'),
  ]);
  assert.equal(r.art, 'gefunden');
  assert.equal(r.domain, 'com');
});

test('Tree Walk: Ebenen ohne eigenen Eintrag werden übersprungen, keine gilt als Abbruch', () => {
  const r = waehleVererbteDmarcRegel([
    { domain: 'sub.example.com', ok: true, geparst: { gefunden: false } },
    ebene('example.com', '"v=DMARC1; p=reject"'),
  ]);
  assert.equal(r.art, 'gefunden');
  assert.equal(r.domain, 'example.com');
});

test('Tree Walk: nichts gefunden auf keiner Ebene ergibt "keine"', () => {
  const r = waehleVererbteDmarcRegel([
    { domain: 'sub.example.com', ok: true, geparst: { gefunden: false } },
    { domain: 'example.com', ok: true, geparst: { gefunden: false } },
  ]);
  assert.equal(r.art, 'keine');
});

test('Tree Walk: eine fehlgeschlagene Abfrage VOR einem eindeutigen Ergebnis macht das Ganze grau', () => {
  const r = waehleVererbteDmarcRegel([
    { domain: 'sub.example.com', ok: false },
    ebene('example.com', '"v=DMARC1; p=reject"'),
  ]);
  assert.equal(r.art, 'grau');
});

test('Tree Walk: eine fehlgeschlagene Abfrage NACH einem bereits erreichten Abbruch (psd=n) ändert nichts mehr', () => {
  const r = waehleVererbteDmarcRegel([
    ebene('mail.example.com', '"v=DMARC1; p=reject; psd=n"'),
    { domain: 'example.com', ok: false },
  ]);
  assert.equal(r.art, 'gefunden');
  assert.equal(r.domain, 'mail.example.com');
});

test('leere Ebenenliste ergibt "keine"', () => {
  assert.equal(waehleVererbteDmarcRegel([]).art, 'keine');
});

test('psd=y: eigener Eintrag der Organisationsdomain ein Label darunter geht vor', () => {
  const ebene = (domain, txt) => ({ domain, ok: true, geparst: parseDmarcAntworten(txt ? [txt] : []) });
  const psd = ebene('example', 'v=DMARC1; p=reject; psd=y');
  const mitEintrag = waehleVererbteDmarcRegel([ebene('giant.example', 'v=DMARC1; p=quarantine'), psd]);
  assert.equal(mitEintrag.domain, 'giant.example');
  const ohneEintrag = waehleVererbteDmarcRegel([ebene('giant.example'), psd]);
  assert.equal(ohneEintrag.domain, 'example');
  const nurTiefer = waehleVererbteDmarcRegel([
    ebene('a.giant.example', 'v=DMARC1; p=quarantine'),
    ebene('giant.example'),
    psd,
  ]);
  assert.equal(nurTiefer.domain, 'example');
});
