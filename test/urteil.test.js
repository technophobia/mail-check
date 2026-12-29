import { test } from 'node:test';
import assert from 'node:assert/strict';
import { berechneGesamturteil } from '../public/js/urteil.js';

// --- S01: +all darf das Gesamturteil NIE grün werden lassen, egal wie DMARC
// steht. Das war der Kernfehler des Security-Reviews ("Grünes Gesamturteil
// trotz offenem SPF") - der alte, hier ersetzte Test schrieb genau dieses
// falsche Verhalten fest (grün bei rotem SPF, nur weil DMARC grün war).

test('SPF_ERLAUBT_JEDEN (+all) macht das Gesamturteil rot, auch wenn DMARC grün (streng) ist', () => {
  const r = berechneGesamturteil({ spfStatus: 'rot', spfCode: 'SPF_ERLAUBT_JEDEN', dmarcStatus: 'gruen', dmarcAktion: null });
  assert.equal(r.status, 'rot');
  assert.match(r.titel, /erlaubt es jedem/i);
});

test('SPF_ERLAUBT_JEDEN macht das Gesamturteil auch dann rot, wenn DMARC grau ist (SPF-Befund ist sicher)', () => {
  const r = berechneGesamturteil({ spfStatus: 'rot', spfCode: 'SPF_ERLAUBT_JEDEN', dmarcStatus: 'grau', dmarcAktion: null });
  assert.equal(r.status, 'rot');
});

test('SPF_ERLAUBT_JEDEN macht das Gesamturteil rot, auch wenn DMARC rot oder gelb ist', () => {
  assert.equal(berechneGesamturteil({ spfStatus: 'rot', spfCode: 'SPF_ERLAUBT_JEDEN', dmarcStatus: 'rot', dmarcAktion: null }).status, 'rot');
  assert.equal(berechneGesamturteil({ spfStatus: 'rot', spfCode: 'SPF_ERLAUBT_JEDEN', dmarcStatus: 'gelb', dmarcAktion: null }).status, 'rot');
});

// --- SPF ungültig/mehrfach bei strengem DMARC: gelb statt grün ---

test('SPF_UNGUELTIG bei DMARC gruen (streng) ergibt gelb "Konfiguration prüfen", nicht grün', () => {
  const r = berechneGesamturteil({ spfStatus: 'rot', spfCode: 'SPF_UNGUELTIG', dmarcStatus: 'gruen', dmarcAktion: null });
  assert.equal(r.status, 'gelb');
  assert.match(r.titel, /Konfiguration prüfen/);
});

test('SPF_MEHRFACH bei DMARC gruen (streng) ergibt ebenfalls gelb, nicht grün', () => {
  const r = berechneGesamturteil({ spfStatus: 'rot', spfCode: 'SPF_MEHRFACH', dmarcStatus: 'gruen', dmarcAktion: null });
  assert.equal(r.status, 'gelb');
  assert.match(r.titel, /Konfiguration prüfen/);
});

// --- SPF fehlt bei strengem DMARC: bleibt grün, aber mit DKIM-Hinweis ---

test('SPF_FEHLT bei DMARC gruen (streng) bleibt grün, mit Hinweis auf DKIM-Abhängigkeit', () => {
  const r = berechneGesamturteil({ spfStatus: 'rot', spfCode: 'SPF_FEHLT', dmarcStatus: 'gruen', dmarcAktion: null });
  assert.equal(r.status, 'gruen');
  assert.match(r.bedeutung, /DKIM/);
});

// --- SPF_OK bei strengem DMARC bleibt die normale "Gut geschützt"-Meldung ---

test('SPF_OK bei DMARC gruen (streng) ergibt die normale "Gut geschützt"-Meldung ohne Sonderhinweis', () => {
  const r = berechneGesamturteil({ spfStatus: 'gruen', spfCode: 'SPF_OK', dmarcStatus: 'gruen', dmarcAktion: null });
  assert.equal(r.status, 'gruen');
  assert.doesNotMatch(r.bedeutung, /DKIM/);
});

// --- Bestehendes Verhalten, unverändert ---

test('DMARC gelb (z.B. wirksames p=none) ergibt "Noch nicht geschützt", auch wenn SPF streng ist', () => {
  const r = berechneGesamturteil({ spfStatus: 'gruen', spfCode: 'SPF_OK', dmarcStatus: 'gelb', dmarcAktion: 'Verschärfe...' });
  assert.equal(r.status, 'gelb');
  assert.match(r.titel, /Noch nicht geschützt/);
  assert.equal(r.aktion, 'Verschärfe...');
});

test('DMARC rot (kein/fehlerhaftes DMARC) ergibt "Ja, leicht", unabhängig von SPF', () => {
  const r = berechneGesamturteil({ spfStatus: 'gruen', spfCode: 'SPF_OK', dmarcStatus: 'rot', dmarcAktion: null });
  assert.equal(r.status, 'rot');
  assert.match(r.titel, /Ja, leicht/);
});

test('SPF grau (konnte nicht geprüft werden) macht das Gesamturteil grau, nie gut oder schlecht', () => {
  const r = berechneGesamturteil({ spfStatus: 'grau', spfCode: 'SPF_GRAU', dmarcStatus: 'gruen', dmarcAktion: null });
  assert.equal(r.status, 'grau');
  assert.match(r.titel, /nicht vollständig geprüft/);
});

test('DMARC grau macht das Gesamturteil grau, auch wenn SPF ein Ergebnis hat', () => {
  const r = berechneGesamturteil({ spfStatus: 'gruen', spfCode: 'SPF_OK', dmarcStatus: 'grau', dmarcAktion: null });
  assert.equal(r.status, 'grau');
});

test('grau hat Vorrang vor jedem anderen Status (nie "gut" oder "schlecht" bei fehlenden Daten)', () => {
  const r = berechneGesamturteil({ spfStatus: 'grau', spfCode: 'SPF_GRAU', dmarcStatus: 'rot', dmarcAktion: null });
  assert.equal(r.status, 'grau');
});

test('ohne dmarcAktion liefert der gelbe Fall trotzdem einen Aktionstext', () => {
  const r = berechneGesamturteil({ spfStatus: 'gelb', spfCode: 'SPF_OK', dmarcStatus: 'gelb', dmarcAktion: null });
  assert.ok(r.aktion && r.aktion.length > 0);
});
