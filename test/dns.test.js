import { test } from 'node:test';
import assert from 'node:assert/strict';
import { frageDns, antwortWerte, DNS_STATUS, istFehlerStatus } from '../public/js/dns.js';

test('erfolgreiche Antwort wird durchgereicht', async () => {
  const fakeFetch = async () => ({
    ok: true,
    json: async () => ({ Status: 0, Answer: [{ type: 15, data: '10 mail.beispiel.de.' }] }),
  });
  const r = await frageDns('beispiel.de', 'MX', { fetchImpl: fakeFetch });
  assert.equal(r.ok, true);
  assert.equal(r.daten.Status, DNS_STATUS.NOERROR);
});

test('HTTP-Fehler wird als Netzfehler gemeldet, nie als rot/gruen-Fund', async () => {
  const fakeFetch = async () => ({ ok: false, status: 500 });
  const r = await frageDns('beispiel.de', 'MX', { fetchImpl: fakeFetch });
  assert.equal(r.ok, false);
  assert.equal(r.grund, 'netzfehler');
});

test('geworfener Netzfehler wird abgefangen', async () => {
  const fakeFetch = async () => {
    throw new Error('Verbindung abgelehnt');
  };
  const r = await frageDns('beispiel.de', 'MX', { fetchImpl: fakeFetch });
  assert.equal(r.ok, false);
  assert.equal(r.grund, 'netzfehler');
});

test('Timeout (AbortError) wird als eigener Grund erkannt', async () => {
  const fakeFetch = async (_url, { signal }) =>
    new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => {
        const fehler = new Error('abgebrochen');
        fehler.name = 'AbortError';
        reject(fehler);
      });
    });
  const r = await frageDns('beispiel.de', 'MX', { fetchImpl: fakeFetch, timeoutMs: 5 });
  assert.equal(r.ok, false);
  assert.equal(r.grund, 'timeout');
});

test('antwortWerte filtert nach Record-Typ und gibt nur data zurück', () => {
  const daten = {
    Answer: [
      { type: 5, data: 'ziel.beispiel.de.' }, // CNAME
      { type: 15, data: '10 mail.beispiel.de.' },
    ],
  };
  assert.deepEqual(antwortWerte(daten, 15), ['10 mail.beispiel.de.']);
});

test('antwortWerte ohne Answer-Array ergibt leeres Array', () => {
  assert.deepEqual(antwortWerte({ Status: 3 }, 15), []);
});

test('istFehlerStatus: NOERROR und NXDOMAIN sind kein Fehler', () => {
  assert.equal(istFehlerStatus(DNS_STATUS.NOERROR), false);
  assert.equal(istFehlerStatus(DNS_STATUS.NXDOMAIN), false);
});

test('istFehlerStatus: SERVFAIL, REFUSED und FORMERR sind alle ein Fehler (grau)', () => {
  assert.equal(istFehlerStatus(DNS_STATUS.SERVFAIL), true);
  assert.equal(istFehlerStatus(DNS_STATUS.REFUSED), true);
  assert.equal(istFehlerStatus(DNS_STATUS.FORMERR), true);
  assert.equal(istFehlerStatus(DNS_STATUS.NOTIMP), true);
});

test('istFehlerStatus: auch ein unbekannter Statuscode gilt als Fehler', () => {
  assert.equal(istFehlerStatus(999), true);
});
