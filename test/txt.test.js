import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTxtData } from '../public/js/txt.js';

test('ein einzelner Teilstring wird entquotet', () => {
  assert.equal(parseTxtData('"v=spf1 -all"'), 'v=spf1 -all');
});

test('mehrere Teilstrings werden ohne Leerzeichen zusammengefügt', () => {
  assert.equal(
    parseTxtData('"v=spf1 include:beispiel.de " "~all"'),
    'v=spf1 include:beispiel.de ~all',
  );
});

test('escapte Anführungszeichen im Rohwert bleiben erhalten', () => {
  assert.equal(parseTxtData('"a=\\"x\\""'), 'a="x"');
});

test('Rohwert ohne Anführungszeichen wird nur getrimmt', () => {
  assert.equal(parseTxtData('ohne-quotes'), 'ohne-quotes');
});

test('nicht-String-Eingabe ergibt leeren String', () => {
  assert.equal(parseTxtData(undefined), '');
  assert.equal(parseTxtData(null), '');
});
