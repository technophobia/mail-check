import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseMxAntworten, bewerteMx } from '../public/js/mx.js';

test('S05: keine MX-Einträge ergibt Info (keine Ampelfarbe) und empfaengtMails=null (unklar, NICHT sicher "nein")', () => {
  const r = bewerteMx(parseMxAntworten([]));
  assert.equal(r.status, 'info');
  assert.equal(r.empfaengtMails, null);
  assert.match(r.titel, /Kein MX/);
  assert.match(r.bedeutung, /nicht sicher geklärt/);
});

test('ein normaler MX-Eintrag ergibt Info und empfaengtMails=true', () => {
  const r = bewerteMx(parseMxAntworten(['10 mail.beispiel.de.']));
  assert.equal(r.status, 'info');
  assert.equal(r.empfaengtMails, true);
  assert.match(r.raw, /mail\.beispiel\.de/);
});

test('mehrere MX-Einträge werden nach Priorität sortiert', () => {
  const r = bewerteMx(parseMxAntworten(['20 backup.beispiel.de.', '10 mail.beispiel.de.']));
  assert.equal(r.status, 'info');
  assert.equal(r.raw.split('\n')[0], '10 mail.beispiel.de');
});

test('S05: Null-MX (RFC 7505) wird als bewusst erkannt, nicht als Fehler, und empfaengtMails=false (sicher "nein")', () => {
  const r = bewerteMx(parseMxAntworten(['0 .']));
  assert.equal(r.status, 'info');
  assert.equal(r.empfaengtMails, false);
  assert.match(r.titel, /Null-MX/);
});

test('S05: fehlendes MX (null) und Null-MX (false) sind unterscheidbar - nicht derselbe Wert', () => {
  const fehlend = bewerteMx(parseMxAntworten([]));
  const nullMx = bewerteMx(parseMxAntworten(['0 .']));
  assert.notEqual(fehlend.empfaengtMails, nullMx.empfaengtMails);
  assert.equal(fehlend.empfaengtMails, null);
  assert.equal(nullMx.empfaengtMails, false);
});

test('fehlerhafte MX-Zeilen werden übersprungen statt zu crashen', () => {
  const eintraege = parseMxAntworten(['unsinn', '10 mail.beispiel.de.']);
  assert.equal(eintraege.length, 1);
});
