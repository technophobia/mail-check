// Ende-zu-Ende-Tests für den kompletten Prüfablauf (js/pruefung.js), mit
// einem nachgestellten DNS statt echtem Netz - deckt das Zusammenspiel aller
// Module ab, nicht nur jedes einzelne für sich (0.5.2, Punkt "ZUSAMMENSPIEL
// TESTEN").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fuehrePruefungDurch, loeseSpfRedirectAuf, pruefeDomain } from '../public/js/pruefung.js';
import { DNS_STATUS } from '../public/js/dns.js';
import { DOMAIN_FEHLER } from '../public/js/domain.js';

// --- Kleine Bausteine für nachgestellte DNS-Antworten ---

function antwort(status, answers = []) {
  return { ok: true, daten: { Status: status, Answer: answers } };
}
function txt(status, werte) {
  return antwort(status, werte.map((w) => ({ type: 16, data: w })));
}
function mxAntwort(status, zeilen) {
  return antwort(status, zeilen.map((z) => ({ type: 15, data: z })));
}
const nxdomain = () => antwort(DNS_STATUS.NXDOMAIN);
const servfail = () => antwort(DNS_STATUS.SERVFAIL);
const netzfehler = () => ({ ok: false, grund: 'netzfehler' });

// registry: Objekt { "name|TYP": Antwortobjekt }. Nicht registrierte Namen
// ergeben standardmäßig NXDOMAIN (wie eine Domain, die es nicht gibt) - das
// hält die einzelnen Testfälle kurz, weil nur die tatsächlich gebrauchten
// Ebenen eingetragen werden müssen (z.B. beim DNS Tree Walk für DMARC).
function erzeugeFakeDns(registry, aufgezeichneteNamen = null) {
  return async function frageDnsFake(name, typ) {
    if (aufgezeichneteNamen) aufgezeichneteNamen.push(name);
    const eintrag = registry[`${name}|${typ}`];
    if (typeof eintrag === 'function') return eintrag();
    if (eintrag) return eintrag;
    return nxdomain();
  };
}

// === Punkt 1: DATENSCHUTZ - mehrdeutige Eingabe löst keine DNS-Abfrage aus ===

test('Punkt 1 (DATENSCHUTZ): mehrdeutige Eingabe ergibt eingabefehler/MEHRDEUTIG, ganz ohne DNS-Abfrage', async () => {
  const namen = [];
  const frageDns = erzeugeFakeDns({}, namen);
  const ablauf = await fuehrePruefungDurch('anna.meier#team@example.org', { frageDns });
  assert.equal(ablauf.art, 'eingabefehler');
  assert.equal(ablauf.grund, DOMAIN_FEHLER.MEHRDEUTIG);
  assert.deepEqual(namen, []);
});

test('Punkt 1 (DATENSCHUTZ): dieselbe Eingabe MIT Schema bleibt eindeutig und prüft die Domain', async () => {
  const namen = [];
  const frageDns = erzeugeFakeDns(
    {
      'example.org|MX': mxAntwort(0, ['10 mail.example.org']),
      'example.org|TXT': txt(0, ['"v=spf1 -all"']),
      '_dmarc.example.org|TXT': txt(0, ['"v=DMARC1; p=reject; rua=mailto:a@example.org"']),
    },
    namen,
  );
  const ablauf = await fuehrePruefungDurch('https://example.org?email=person@example.net', { frageDns });
  assert.equal(ablauf.art, 'ergebnis');
  assert.equal(ablauf.domainErgebnis.domain, 'example.org');
  assert.ok(!namen.some((n) => n.includes('example.net')));
});

// === Punkt 2: REDIRECT - zielGeparst.fehlerhaft und Verkettung ===

test('Punkt 2 (REDIRECT): fehlerhaftes Redirect-Ziel macht das SPF-Ergebnis rot (zielGeparst.fehlerhaft wird jetzt ausgewertet)', async () => {
  const frageDns = erzeugeFakeDns({
    'quelle.example|MX': antwort(DNS_STATUS.NOERROR, []),
    'quelle.example|TXT': txt(0, ['"v=spf1 redirect=ziel.example"']),
    '_dmarc.quelle.example|TXT': nxdomain,
    'ziel.example|TXT': txt(0, ['"v=spf1 ip4:999.1.1.1 -all"']), // syntaktisch kaputt
  });
  const ablauf = await fuehrePruefungDurch('quelle.example', { frageDns });
  assert.equal(ablauf.art, 'ergebnis');
  assert.equal(ablauf.spf.status, 'rot');
  assert.equal(ablauf.spf.code, 'SPF_UNGUELTIG');
});

test('Punkt 2 (REDIRECT): verkettetes redirect= ohne eigenes all wird ehrlich als "nur ein Schritt geprüft" angezeigt', async () => {
  const frageDns = erzeugeFakeDns({
    'quelle.example|MX': antwort(DNS_STATUS.NOERROR, []),
    'quelle.example|TXT': txt(0, ['"v=spf1 redirect=zwischenziel.example"']),
    '_dmarc.quelle.example|TXT': nxdomain,
    'zwischenziel.example|TXT': txt(0, ['"v=spf1 redirect=letztesziel.example"']),
  });
  const ablauf = await fuehrePruefungDurch('quelle.example', { frageDns });
  assert.equal(ablauf.art, 'ergebnis');
  assert.equal(ablauf.spf.status, 'grau');
  assert.equal(ablauf.spf.code, 'SPF_GRAU');
  assert.match(ablauf.spf.bedeutung, /zwischenziel\.example/);
  assert.match(ablauf.spf.bedeutung, /letztesziel\.example/);
});

test('loeseSpfRedirectAuf direkt: erkennt ein fehlerhaftes Ziel unabhängig von bewerteSpf', async () => {
  const frageDns = erzeugeFakeDns({
    'ziel.example|TXT': txt(0, ['"v=spf1 ip4:999.1.1.1 -all"']),
  });
  const r = await loeseSpfRedirectAuf('ziel.example', frageDns);
  assert.equal(r.art, 'fehler');
});

test('loeseSpfRedirectAuf direkt: erkennt eine Verkettung (Ziel hat selbst nur redirect=, kein all)', async () => {
  const frageDns = erzeugeFakeDns({
    'zwischenziel.example|TXT': txt(0, ['"v=spf1 redirect=letztesziel.example"']),
  });
  const r = await loeseSpfRedirectAuf('zwischenziel.example', frageDns);
  assert.equal(r.art, 'verkettet');
  assert.equal(r.ziel, 'letztesziel.example');
});

// === Punkt 3: MODIFIER ===

test('Punkt 3 (MODIFIER): afoo=bar/mxfoo=bar/all2=x/include-x=1 ergeben über den vollen Ablauf ein grünes SPF-Ergebnis', async () => {
  const frageDns = erzeugeFakeDns({
    'beispiel.example|MX': antwort(DNS_STATUS.NOERROR, []),
    'beispiel.example|TXT': txt(0, ['"v=spf1 afoo=bar mxfoo=bar all2=x include-x=1 -all"']),
    '_dmarc.beispiel.example|TXT': nxdomain,
  });
  const ablauf = await fuehrePruefungDurch('beispiel.example', { frageDns });
  assert.equal(ablauf.spf.status, 'gruen');
});

// === Punkt 4: IPv6 ===

test('Punkt 4 (IPv6): 2001:db8:0:0:0:0:192.0.2.1 ergibt über den vollen Ablauf ein grünes SPF-Ergebnis', async () => {
  const frageDns = erzeugeFakeDns({
    'beispiel.example|MX': antwort(DNS_STATUS.NOERROR, []),
    'beispiel.example|TXT': txt(0, ['"v=spf1 ip6:2001:db8:0:0:0:0:192.0.2.1 -all"']),
    '_dmarc.beispiel.example|TXT': nxdomain,
  });
  const ablauf = await fuehrePruefungDurch('beispiel.example', { frageDns });
  assert.equal(ablauf.spf.status, 'gruen');
});

// === Punkt 5: DOMAIN-SYNTAX ===

test('Punkt 5 (DOMAIN-SYNTAX): include:localhost und include:a..b ergeben über den vollen Ablauf ein rotes SPF-Ergebnis', async () => {
  const frageDnsLocalhost = erzeugeFakeDns({
    'beispiel.example|MX': antwort(DNS_STATUS.NOERROR, []),
    'beispiel.example|TXT': txt(0, ['"v=spf1 include:localhost -all"']),
    '_dmarc.beispiel.example|TXT': nxdomain,
  });
  const ablaufLocalhost = await fuehrePruefungDurch('beispiel.example', { frageDns: frageDnsLocalhost });
  assert.equal(ablaufLocalhost.spf.status, 'rot');

  const frageDnsDoppelpunkt = erzeugeFakeDns({
    'beispiel.example|MX': antwort(DNS_STATUS.NOERROR, []),
    'beispiel.example|TXT': txt(0, ['"v=spf1 include:a..b -all"']),
    '_dmarc.beispiel.example|TXT': nxdomain,
  });
  const ablaufDoppelpunkt = await fuehrePruefungDurch('beispiel.example', { frageDns: frageDnsDoppelpunkt });
  assert.equal(ablaufDoppelpunkt.spf.status, 'rot');
});

// === +all über redirect ===

test('+all über redirect= wird über den vollen Ablauf erkannt (Gesamturteil bleibt rot, egal wie DMARC steht)', async () => {
  const frageDns = erzeugeFakeDns({
    'quelle.example|MX': antwort(DNS_STATUS.NOERROR, []),
    'quelle.example|TXT': txt(0, ['"v=spf1 redirect=ziel.example"']),
    '_dmarc.quelle.example|TXT': txt(0, ['"v=DMARC1; p=reject; rua=mailto:a@quelle.example"']),
    'ziel.example|TXT': txt(0, ['"v=spf1 +all"']),
  });
  const ablauf = await fuehrePruefungDurch('quelle.example', { frageDns });
  assert.equal(ablauf.spf.code, 'SPF_ERLAUBT_JEDEN');
  assert.equal(ablauf.urteil.status, 'rot');
  assert.match(ablauf.urteil.titel, /erlaubt es jedem/i);
});

// === Netzfehler ===

test('Netzfehler bei MX/TXT ergibt graue Einzelergebnisse, keinen Absturz', async () => {
  const frageDns = erzeugeFakeDns({
    'beispiel.example|MX': netzfehler,
    'beispiel.example|TXT': netzfehler,
    '_dmarc.beispiel.example|TXT': netzfehler,
  });
  const ablauf = await fuehrePruefungDurch('beispiel.example', { frageDns });
  assert.equal(ablauf.art, 'ergebnis');
  assert.equal(ablauf.mx.status, 'grau');
  assert.equal(ablauf.spf.status, 'grau');
  assert.equal(ablauf.dmarc.status, 'grau');
  assert.equal(ablauf.urteil.status, 'grau');
});

test('DNS-Fehlerstatus (SERVFAIL) ergibt ebenfalls graue Einzelergebnisse, nicht rot/grün', async () => {
  const frageDns = erzeugeFakeDns({
    'beispiel.example|MX': servfail,
    'beispiel.example|TXT': servfail,
    '_dmarc.beispiel.example|TXT': servfail,
  });
  const ablauf = await fuehrePruefungDurch('beispiel.example', { frageDns });
  assert.equal(ablauf.mx.status, 'grau');
  assert.equal(ablauf.spf.status, 'grau');
  assert.equal(ablauf.dmarc.status, 'grau');
});

// === NXDOMAIN ===

test('NXDOMAIN bei MX oder TXT ergibt art "nxdomain", kein Einzelergebnis', async () => {
  const frageDns = erzeugeFakeDns({
    'gibtesnicht.example|MX': nxdomain,
    'gibtesnicht.example|TXT': nxdomain,
  });
  const ablauf = await fuehrePruefungDurch('gibtesnicht.example', { frageDns });
  assert.equal(ablauf.art, 'nxdomain');
});

// === Geerbtes/vererbtes DMARC (DNS Tree Walk, RFC 9989) ===

test('geerbtes DMARC: Subdomain ohne eigenen _dmarc-Eintrag übernimmt die Regel der Elterndomain', async () => {
  const frageDns = erzeugeFakeDns({
    'mail.beispiel.example|MX': mxAntwort(0, ['10 mx.beispiel.example']),
    'mail.beispiel.example|TXT': txt(0, ['"v=spf1 -all"']),
    '_dmarc.mail.beispiel.example|TXT': nxdomain, // keine eigene Regel
    '_dmarc.beispiel.example|TXT': txt(0, ['"v=DMARC1; p=reject; rua=mailto:a@beispiel.example"']),
  });
  const ablauf = await fuehrePruefungDurch('mail.beispiel.example', { frageDns });
  assert.equal(ablauf.art, 'ergebnis');
  assert.equal(ablauf.dmarc.status, 'gruen');
  assert.match(ablauf.dmarc.titel, /übernommen von beispiel\.example/);
});

// === Punkt 6: keine Abfrage mit einem Ortsteil vor dem "@" ===

test('Punkt 6: über viele verschiedene Eingaben hinweg taucht nie ein Ortsteil vor dem "@" unter den abgefragten Namen auf', async () => {
  const namen = [];
  const registry = {
    'example.org|MX': mxAntwort(0, ['10 mail.example.org']),
    'example.org|TXT': txt(0, ['"v=spf1 -all"']),
    '_dmarc.example.org|TXT': txt(0, ['"v=DMARC1; p=reject; rua=mailto:a@example.org"']),
    'www.example.org|MX': mxAntwort(0, ['10 mail.example.org']),
    'www.example.org|TXT': txt(0, ['"v=spf1 -all"']),
    '_dmarc.www.example.org|TXT': nxdomain,
    '_dmarc.org|TXT': nxdomain,
  };
  const frageDns = erzeugeFakeDns(registry, namen);

  const eingaben = [
    'anna.meier@example.org',
    'anna.meier#team@example.org',
    'anna.meier?team@example.org',
    'anna.meier/team@example.org',
    'mailto:anna.meier@example.org?subject=vertraulich',
    'Anna Meier <anna.meier@example.org>',
    'https://anna.meier@example.org/',
    'person@www.example.org',
    'example.org?email=anna.meier@example.net',
    'example.org/@anna.meier',
    'max.mustermann@example.org',
    'https://user:geheim@example.org/pfad',
  ];

  for (const eingabe of eingaben) {
    await fuehrePruefungDurch(eingabe, { frageDns });
  }

  const verboteneOrtsteile = ['anna.meier', 'anna', 'meier', 'max.mustermann', 'max', 'mustermann', 'user', 'geheim'];
  for (const name of namen) {
    const klein = name.toLowerCase();
    for (const ortsteil of verboteneOrtsteile) {
      assert.ok(
        !klein.includes(ortsteil),
        `abgefragter Name "${name}" enthält den Ortsteil "${ortsteil}" - Datenschutzleck`,
      );
    }
  }
  assert.ok(namen.length > 0, 'es sollten für die eindeutigen Eingaben tatsächlich Abfragen stattgefunden haben');
});

// === pruefeDomain direkt (ohne Eingabeermittlung) ===

test('pruefeDomain direkt: nxdomain wird über MX ODER TXT korrekt erkannt', async () => {
  const frageDnsUeberMx = erzeugeFakeDns({
    'gibtesnicht.example|MX': nxdomain,
    'gibtesnicht.example|TXT': servfail,
  });
  const r1 = await pruefeDomain('gibtesnicht.example', frageDnsUeberMx);
  assert.equal(r1.nxdomain, true);

  const frageDnsUeberTxt = erzeugeFakeDns({
    'gibtesnicht.example|MX': servfail,
    'gibtesnicht.example|TXT': nxdomain,
  });
  const r2 = await pruefeDomain('gibtesnicht.example', frageDnsUeberTxt);
  assert.equal(r2.nxdomain, true);
});
