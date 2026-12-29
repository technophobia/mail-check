import { test } from 'node:test';
import assert from 'node:assert/strict';
import { berechneGesamturteil } from '../public/js/urteil.js';

test('DMARC rot (kein/fehlerhaftes DMARC) ergibt "Ja, leicht", unabhängig von SPF', () => {
  const r = berechneGesamturteil({ spfStatus: 'gruen', dmarcStatus: 'rot', dmarcAktion: null });
  assert.equal(r.status, 'rot');
  assert.match(r.titel, /Ja, leicht/);
});

test('DMARC gelb (z.B. wirksames p=none) ergibt "Noch nicht geschützt", auch wenn SPF streng ist', () => {
  const r = berechneGesamturteil({ spfStatus: 'gruen', dmarcStatus: 'gelb', dmarcAktion: 'Verschärfe...' });
  assert.equal(r.status, 'gelb');
  assert.match(r.titel, /Noch nicht geschützt/);
  assert.equal(r.aktion, 'Verschärfe...');
});

test('DMARC gruen (quarantine/reject durchgesetzt) ergibt "Gut geschützt"', () => {
  const r = berechneGesamturteil({ spfStatus: 'rot', dmarcStatus: 'gruen', dmarcAktion: null });
  assert.equal(r.status, 'gruen');
  assert.match(r.titel, /Gut geschützt/);
});

test('SPF grau (konnte nicht geprüft werden) macht das Gesamturteil grau, nie gut oder schlecht', () => {
  const r = berechneGesamturteil({ spfStatus: 'grau', dmarcStatus: 'gruen', dmarcAktion: null });
  assert.equal(r.status, 'grau');
  assert.match(r.titel, /nicht vollständig geprüft/);
});

test('DMARC grau macht das Gesamturteil grau, auch wenn SPF ein Ergebnis hat', () => {
  const r = berechneGesamturteil({ spfStatus: 'gruen', dmarcStatus: 'grau', dmarcAktion: null });
  assert.equal(r.status, 'grau');
});

test('grau hat Vorrang vor jedem anderen Status (nie "gut" oder "schlecht" bei fehlenden Daten)', () => {
  const r = berechneGesamturteil({ spfStatus: 'grau', dmarcStatus: 'rot', dmarcAktion: null });
  assert.equal(r.status, 'grau');
});

test('ohne dmarcAktion liefert der gelbe Fall trotzdem einen Aktionstext', () => {
  const r = berechneGesamturteil({ spfStatus: 'gelb', dmarcStatus: 'gelb', dmarcAktion: null });
  assert.ok(r.aktion && r.aktion.length > 0);
});
