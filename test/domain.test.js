import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ermittleDomain, elternDomains, DOMAIN_FEHLER } from '../public/js/domain.js';

test('reine Domain bleibt unverändert', () => {
  const r = ermittleDomain('beispiel.de');
  assert.equal(r.ok, true);
  assert.equal(r.domain, 'beispiel.de');
  assert.equal(r.wurdeUmgewandelt, false);
});

test('Grossschreibung und Leerzeichen werden normalisiert', () => {
  const r = ermittleDomain('  BEISPIEL.de  ');
  assert.equal(r.ok, true);
  assert.equal(r.domain, 'beispiel.de');
});

test('E-Mail-Adresse wird auf die Domain gekürzt', () => {
  const r = ermittleDomain('person@beispiel.de');
  assert.equal(r.ok, true);
  assert.equal(r.domain, 'beispiel.de');
});

test('mailto-Link wird auf die Domain gekürzt', () => {
  const r = ermittleDomain('mailto:person@beispiel.de');
  assert.equal(r.ok, true);
  assert.equal(r.domain, 'beispiel.de');
});

test('vollständige URL wird auf die Domain gekürzt', () => {
  const r = ermittleDomain('https://www.beispiel.de/pfad?x=1#anker');
  assert.equal(r.ok, true);
  assert.equal(r.domain, 'beispiel.de');
});

test('URL ohne Schema wird erkannt', () => {
  const r = ermittleDomain('beispiel.de/impressum');
  assert.equal(r.ok, true);
  assert.equal(r.domain, 'beispiel.de');
});

test('Port wird abgeschnitten', () => {
  const r = ermittleDomain('beispiel.de:8080');
  assert.equal(r.ok, true);
  assert.equal(r.domain, 'beispiel.de');
});

test('nur www. als eigenes Label wird entfernt, andere Subdomains bleiben', () => {
  assert.equal(ermittleDomain('www.beispiel.de').domain, 'beispiel.de');
  assert.equal(ermittleDomain('shop.beispiel.de').domain, 'shop.beispiel.de');
});

test('Umlaut-Domain wird in Punycode umgewandelt', () => {
  const r = ermittleDomain('müller.de');
  assert.equal(r.ok, true);
  assert.equal(r.domain, 'xn--mller-kva.de');
  assert.equal(r.wurdeUmgewandelt, true);
});

test('leere Eingabe ergibt Fehler LEER', () => {
  const r = ermittleDomain('   ');
  assert.equal(r.ok, false);
  assert.equal(r.grund, DOMAIN_FEHLER.LEER);
});

test('eindeutig ungültige Eingabe ergibt Fehler UNGUELTIG', () => {
  const r = ermittleDomain('nur-ein-wort-ohne-punkt');
  assert.equal(r.ok, false);
  assert.equal(r.grund, DOMAIN_FEHLER.UNGUELTIG);
});

test('elternDomains (DNS Tree Walk nach RFC 9989) geht bis zur Top-Level-Domain hoch', () => {
  assert.deepEqual(elternDomains('mail.sub.beispiel.de'), ['sub.beispiel.de', 'beispiel.de', 'de']);
  assert.deepEqual(elternDomains('sub.beispiel.de'), ['beispiel.de', 'de']);
  assert.deepEqual(elternDomains('beispiel.de'), ['de']);
});

test('elternDomains funktioniert auch bei mehrteiligen Endungen wie .co.uk, ohne eine Public-Suffix-Liste zu brauchen', () => {
  assert.deepEqual(elternDomains('mail.beispiel.co.uk'), ['beispiel.co.uk', 'co.uk', 'uk']);
});

test('elternDomains ist auf höchstens 7 Ebenen gedeckelt (RFC 9989: insgesamt höchstens 8 DNS-Abfragen)', () => {
  const tiefeDomain = 'a.b.c.d.e.f.g.h.beispiel.de';
  assert.equal(elternDomains(tiefeDomain).length, 7);
});

test('elternDomains kürzt bei 8 oder mehr Labels sofort auf 7 (RFC 9989 Abschnitt 4.10, wörtliches Beispiel)', () => {
  // RFC 9989, Abschnitt 4.10: für "a.b.c.d.e.f.g.h.i.j.mail.example.com"
  // (13 Labels) sind genau diese sieben Abfragen die vollständige Tree Walk.
  const domain = 'a.b.c.d.e.f.g.h.i.j.mail.example.com';
  assert.deepEqual(elternDomains(domain), [
    'g.h.i.j.mail.example.com',
    'h.i.j.mail.example.com',
    'i.j.mail.example.com',
    'j.mail.example.com',
    'mail.example.com',
    'example.com',
    'com',
  ]);
});

test('IP-Adresse wird als Eingabe abgelehnt', () => {
  const r = ermittleDomain('192.168.1.1');
  assert.equal(r.ok, false);
  assert.equal(r.grund, DOMAIN_FEHLER.UNGUELTIG);
});

test('IPv6-Literal wird als Eingabe abgelehnt', () => {
  const r = ermittleDomain('[::1]');
  assert.equal(r.ok, false);
  assert.equal(r.grund, DOMAIN_FEHLER.UNGUELTIG);
});

test('abschließender Punkt (DNS-Schreibweise) wird entfernt, es bleibt dieselbe Domain', () => {
  const r = ermittleDomain('beispiel.de.');
  assert.equal(r.ok, true);
  assert.equal(r.domain, 'beispiel.de');
});
