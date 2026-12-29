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

// --- Zweiter Prüfbericht (0.5.2) ---

import { istGueltigeIPv6, istGueltigeDomainSpec } from '../public/js/spf.js';
import net from 'node:net';

test('MODIFIER: afoo=bar, mxfoo=bar, all2=x und include-x=1 sind gültige unbekannte Modifier, keine kaputten Mechanismen', () => {
  assert.equal(bewerte(['"v=spf1 afoo=bar -all"']).status, 'gruen');
  assert.equal(bewerte(['"v=spf1 mxfoo=bar -all"']).status, 'gruen');
  assert.equal(bewerte(['"v=spf1 all2=x -all"']).status, 'gruen');
  assert.equal(bewerte(['"v=spf1 include-x=1 -all"']).status, 'gruen');
});

test('MODIFIER: ein unbekannter Modifier mit leerem Wert ist gültig (macro-string darf leer sein)', () => {
  assert.equal(bewerte(['"v=spf1 ra= -all"']).status, 'gruen');
});

test('MODIFIER: a:example.org bleibt ein echter Mechanismus, wird nicht als Modifier verwechselt', () => {
  const r = bewerte(['"v=spf1 a:example.org -all"']);
  assert.equal(r.status, 'gruen');
});

test('MODIFIER: redirect= mit leerem Ziel ist fehlerhaft, nicht ein harmloser leerer Modifier', () => {
  assert.equal(bewerte(['"v=spf1 redirect="']).status, 'rot');
});

test('REDIRECT: Ziel mit eigenem fehlerhaften SPF-Eintrag wird als Fehler gewertet (zielGeparst.fehlerhaft)', () => {
  const r = bewerteSpf(parseSpfAntworten(['"v=spf1 redirect=ziel.beispiel.de"']), {
    redirect: { art: 'fehler' },
  });
  assert.equal(r.status, 'rot');
  assert.equal(r.code, 'SPF_UNGUELTIG');
});

test('REDIRECT: verkettetes redirect= ohne eigenes all wird ehrlich als solches angezeigt (grau), nicht als "unvollständig" getarnt', () => {
  const r = bewerteSpf(parseSpfAntworten(['"v=spf1 redirect=erstes.beispiel.de"']), {
    redirect: { art: 'verkettet', ziel: 'zweites.beispiel.de' },
  });
  assert.equal(r.status, 'grau');
  assert.equal(r.code, 'SPF_GRAU');
  assert.match(r.bedeutung, /erstes\.beispiel\.de/);
  assert.match(r.bedeutung, /zweites\.beispiel\.de/);
});

test('IPv6: 2001:db8:0:0:0:0:192.0.2.1 ist gültig (6 ausgeschriebene Gruppen plus IPv4-Ende als 2 Gruppen, keine Kompression)', () => {
  assert.equal(istGueltigeIPv6('2001:db8:0:0:0:0:192.0.2.1'), true);
  assert.equal(bewerte(['"v=spf1 ip6:2001:db8:0:0:0:0:192.0.2.1 -all"']).status, 'gruen');
});

test('IPv6: Zonen-Angabe mit % ist in SPF ungültig, auch wenn das Betriebssystem sie kennt', () => {
  assert.equal(istGueltigeIPv6('fe80::1%eth0'), false);
});

test('IPv6: Abgleich gegen net.isIPv6 über eine breite Beispielsammlung (einzige erwartete Abweichung: Zonen-Angaben)', () => {
  const gueltig = [
    '::1', '::', '2001:db8::1', '2001:db8::', '2001:db8:0:0:0:0:192.0.2.1',
    '2001:db8:0:0:8a2e:370:7334:1234', '::ffff:192.0.2.1', '2001:db8::192.0.2.33',
    '1:2:3:4:5:6:7:8', 'fe80::1', '::ffff:0:192.0.2.1',
    '2001:0db8:85a3:0000:0000:8a2e:0370:7334', '1:2:3:4:5:6:1.2.3.4',
  ];
  const ungueltig = [
    '1:2:3:4:5:6:7:8:9', '1::2::3', ':1:2:3:4:5:6:7', '1:2:3:4:5:6:7:',
    '12345::1', 'nicht-valide', '::192.0.2.1.2', '1:2:3:4:5:6:7:1.2.3.4', '::g',
    '2001:db8:0:0:0:0:0:192.0.2.1',
  ];
  for (const wert of gueltig) {
    assert.equal(istGueltigeIPv6(wert), true, `sollte gültig sein: ${wert}`);
    assert.equal(net.isIPv6(wert), true, `Node widerspricht bei: ${wert}`);
  }
  for (const wert of ungueltig) {
    assert.equal(istGueltigeIPv6(wert), false, `sollte ungültig sein: ${wert}`);
    assert.equal(net.isIPv6(wert), false, `Node widerspricht bei: ${wert}`);
  }
});

test('DOMAIN-SYNTAX: include:localhost wird abgelehnt (kein Punkt, kein domain-end)', () => {
  const r = bewerte(['"v=spf1 include:localhost -all"']);
  assert.equal(r.status, 'rot');
  assert.equal(r.code, 'SPF_UNGUELTIG');
});

test('DOMAIN-SYNTAX: include:a..b wird abgelehnt (leeres Label, dokumentierte Verschärfung über die ABNF hinaus)', () => {
  const r = bewerte(['"v=spf1 include:a..b -all"']);
  assert.equal(r.status, 'rot');
});

test('DOMAIN-SYNTAX: toplabel darf nicht rein numerisch sein', () => {
  assert.equal(istGueltigeDomainSpec('beispiel.123'), false);
});

test('DOMAIN-SYNTAX: toplabel darf nicht mit Bindestrich beginnen oder enden', () => {
  assert.equal(istGueltigeDomainSpec('beispiel.-de'), false);
  assert.equal(istGueltigeDomainSpec('beispiel.de-'), false);
});

test('DOMAIN-SYNTAX: Unterstrich in einem vorderen Label-Teil bleibt gültig (z.B. _spf, _dmarc)', () => {
  assert.equal(istGueltigeDomainSpec('_spf.beispiel.de'), true);
  assert.equal(bewerte(['"v=spf1 include:_spf.beispiel.de -all"']).status, 'gruen');
});

test('DOMAIN-SYNTAX: ein abschließender Punkt (DNS-Schreibweise) bleibt gültig', () => {
  assert.equal(istGueltigeDomainSpec('beispiel.de.'), true);
});

test('DOMAIN-SYNTAX: domain-spec, die selbst in einer Makro-Expansion endet, ist gültig (domain-end über Makro)', () => {
  assert.equal(istGueltigeDomainSpec('_spf.%{d}'), true);
});

test('DOMAIN-SYNTAX: Makrobuchstaben c, r, t sind außerhalb von exp= ungültig', () => {
  assert.equal(istGueltigeDomainSpec('%{c}.beispiel.de'), false);
  assert.equal(istGueltigeDomainSpec('%{r}.beispiel.de'), false);
  assert.equal(istGueltigeDomainSpec('%{t}.beispiel.de'), false);
});

test('DOMAIN-SYNTAX: Makrobuchstaben c, r, t sind innerhalb von exp= gültig', () => {
  assert.equal(istGueltigeDomainSpec('%{c}.beispiel.de', { makroKontext: 'exp' }), true);
  assert.equal(bewerte(['"v=spf1 -all exp=%{c}.beispiel.de"']).status, 'gruen');
});

test('DOMAIN-SYNTAX: mindestens 30 echte SPF-Mechanismus-Ziele ergeben keinen falschen Alarm', () => {
  const echteZiele = [
    '_spf.google.com', '_spf.salesforce.com', 'spf.protection.outlook.com',
    'amazonses.com', 'mailgun.org', 'sendgrid.net', '_spf.facebook.com',
    'servers.mcsv.net', 'spf.mandrillapp.com', '_spf.github.com',
    'spf1.hubspotemail.net', '_spf.atlassian.com', 'spf.zendesk.com',
    'mail.zendesk.com', '_spf.intuit.com', 'spf-a.outlook.com',
    'spf-b.outlook.com', '_netblocks.mimecast.com', '_netblocks2.mimecast.com',
    'spf.protonmail.ch', 'bounce.shopifyemail.com', '_spf.qualtrics.com',
    'stspg-customer.com', 'spf.freshdesk.com', '_spf.slack.com',
    'spf.zoom.us', 'mail.stripe.com', '_spf.paypal.com', '_spf.dropboxmail.com',
    '_spf.createsend.com', 'spf.mailjet.com',
  ];
  assert.ok(echteZiele.length >= 30);
  for (const ziel of echteZiele) {
    assert.equal(istGueltigeDomainSpec(ziel), true, `sollte gültig sein: ${ziel}`);
    assert.equal(bewerte([`"v=spf1 include:${ziel} -all"`]).status, 'gruen', `kein falscher Alarm bei: ${ziel}`);
  }
});
