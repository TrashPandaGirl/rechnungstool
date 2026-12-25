const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const R = require('../rechnung.js');
const M = require('../mail.js');
const { erstelleApp } = require('../server.js');

test('Zahlen in österreichischer Schreibweise', () => {
  assert.equal(R.zahl('1.234,50'), 1234.5); assert.equal(R.zahl('12.5'), 12.5); assert.equal(R.zahl('1.500'), 1500);
  assert.equal(R.zahl(''), 0); assert.equal(R.zahl('-3,5'), -3.5); assert.ok(Number.isNaN(R.zahl('abc'))); assert.ok(Number.isNaN(R.zahl('1,2,3')));
  assert.equal(R.euro(123456789), '1.234.567,89');
});

const beispiel = { mwst: 20, arbeitMenge: '2,5', arbeitPreis: '95', positionen: [{ text: 'Öl', menge: '4,5', preis: '12,90' }, { text: 'Filter', menge: '1', preis: '18,35' }, { text: 'nur Text', menge: '', preis: '' }] };
test('Rechenweg wie Excel; Storno hebt centgenau auf', () => {
  assert.deepEqual(R.rechne(beispiel), { zeilen: [5805, 1835, 0], material: 7640, arbeit: 23750, netto: 31390, mwst: 6278, gesamt: 37668 });
  for (let i = 1; i < 3000; i += 7) {
    const d = { mwst: 20, positionen: [{ menge: '0,335', preis: String(i / 100) }] };
    assert.equal(R.rechne(d).gesamt + R.rechne(d, 'storno').gesamt, 0);
  }
});

test('Anschrift für das Kuvert', () => {
  assert.deepEqual(R.anschrift({ name: 'A', adresse: 'Weg 1', ort: 'A-5280 Braunau' }), ['A', 'Weg 1', '5280 Braunau']);
  assert.deepEqual(R.anschrift({ name: 'B', adresse: 'Weg 2', ort: '83410 Laufen', land: 'Deutschland' }).at(-1), 'DEUTSCHLAND');
});

test('Ablauf: Entwurf, Nummer, Sperre, Storno', async (t) => {
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-'));
  const app = erstelleApp(ordner, { autoPdf: false }), { server } = app;
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const basis = `http://127.0.0.1:${server.address().port}`;
  t.after(() => { server.close(); app.db.close(); fs.rmSync(ordner, { recursive: true }); });
  const api = async (m, p, d, kopf = { origin: basis }) => { const a = await fetch(`${basis}/api/${p}`, { method: m, headers: kopf, body: d && JSON.stringify(d) }); return [a.status, await a.json()]; };

  await api('POST', 'modus', { aktion: 'echt', naechsteNr: '500' });
  assert.equal((await api('POST', 'kunden', { name: 'X' }, { origin: 'http://boese.example' }))[0], 403);
  const [, k] = await api('POST', 'kunden', { name: 'Müller <b>', adresse: 'Weg 1', ort: '5280 Braunau', kennzeichen: 'BR-123 AB' });
  assert.equal(k.nr, '10000');
  assert.equal((await api('GET', 'kunden?q=br123ab'))[1].anzahl, 1);
  assert.equal((await api('GET', 'kunden?q=muller'))[1].anzahl, 1);

  const [, e] = await api('POST', 'rechnungen', { kundeId: k.id });
  assert.equal((await api('POST', `rechnungen/${e.id}/fertig`))[0], 400);
  const [, g] = await api('PUT', `rechnungen/${e.id}`, { ...e.daten, ...beispiel });
  assert.deepEqual(g.hinweise.fehler, []);
  assert.ok(g.html.includes('Müller &lt;b&gt;') && !g.html.includes('Müller <b>'));
  assert.equal((await api('POST', `rechnungen/${e.id}/fertig`))[1].nr, 500);
  assert.equal((await api('PUT', `rechnungen/${e.id}`, beispiel))[0], 409);
  assert.equal((await api('DELETE', `rechnungen/${e.id}`))[0], 409);
  assert.throws(() => app.db.exec('UPDATE rechnungen SET nr = nr + 1000 WHERE nr IS NOT NULL'), /gesperrt/);
  assert.equal((await api('PUT', 'einstellungen', { naechsteNr: '500' }))[0], 400);

  // spätere Kundenänderung lässt die Rechnung unberührt
  await api('PUT', `kunden/${k.id}`, { ...k, name: 'Neu' });
  assert.equal((await api('GET', `rechnungen/${e.id}`))[1].daten.kunde.name, 'Müller <b>');

  const [, s] = await api('POST', `rechnungen/${e.id}/storno`);
  assert.equal(s.nr, 501); assert.equal(s.summen.gesamt, -37668); assert.ok(s.html.includes('hebt die Rechnung Nr. 500'));
  assert.equal((await api('POST', `rechnungen/${e.id}/storno`))[0], 409);
  const zeilen = (await (await fetch(`${basis}/rechnungen.csv`)).text()).split('\r\n');
  assert.equal(zeilen.length, 3); assert.ok(zeilen[1].includes('"376,68"') && zeilen[2].includes('"-376,68"'));
});

test('Namensvorschläge: jede Person einmal, ohne Fahrzeugdaten', async (t) => {
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-'));
  const app = erstelleApp(ordner, { autoPdf: false }), { server } = app;
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const basis = `http://127.0.0.1:${server.address().port}`;
  t.after(() => { server.close(); app.db.close(); fs.rmSync(ordner, { recursive: true }); });
  const api = async (m, p, d) => (await fetch(`${basis}/api/${p}`, { method: m, headers: { origin: basis }, body: d && JSON.stringify(d) })).json();
  const mueller = { name: 'Müller Anna', adresse: 'Weg 1', ort: '5280 Braunau' };
  await api('POST', 'kunden', { ...mueller, uid: 'ATU1', type: 'Golf', kennzeichen: 'BR-1' });
  await api('POST', 'kunden', { ...mueller, notiz: 'ruft an', type: 'Polo', kennzeichen: 'BR-2' });
  await api('POST', 'kunden', { ...mueller, adresse: 'Gasse 9' });
  await api('POST', 'kunden', { name: 'Huber', ort: 'Müllerdorf' });
  const p = await api('GET', 'personen?q=anna%20mull');
  assert.equal(p.length, 2);
  assert.deepEqual(p.find((x) => x.adresse === 'Weg 1'), { ...mueller, zusatz: '', land: '', uid: 'ATU1', notiz: 'ruft an', email: '', anrede: '', nr: '10001', fahrzeuge: 2 });
  assert.equal((await api('POST', 'kunden', { ...mueller, nr: '10001' })).nr, '10001'); // weiteres Fahrzeug behält die Nummer
  assert.equal((await api('POST', 'kunden', { name: 'Fremd', nr: '777' })).nr, '10004'); // unbekannte Nummer zählt nicht
  app.db.exec("UPDATE kunden SET nr = '10000-2' WHERE id = 5");
  assert.equal((await api('GET', 'personen?q=anna')).find((x) => x.adresse === 'Weg 1').nr, '10001');
  assert.deepEqual(await api('GET', 'personen?q='), []);
});

test('Kundensuche: eine Zeile je Person, gesuchtes Fahrzeug vorne, zuletzt verwendete', async (t) => {
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-'));
  const app = erstelleApp(ordner, { autoPdf: false });
  await new Promise((ok) => app.server.listen(0, '127.0.0.1', ok));
  const basis = `http://127.0.0.1:${app.server.address().port}`;
  t.after(() => { app.server.close(); app.db.close(); fs.rmSync(ordner, { recursive: true }); });
  const api = async (m, p, d) => (await fetch(`${basis}/api/${p}`, { method: m, headers: { origin: basis }, body: d && JSON.stringify(d) })).json();
  const a = { name: 'Huber Anna', adresse: 'Weg 1', ort: '5280 Braunau' };
  const golf = await api('POST', 'kunden', { ...a, type: 'Golf', kennzeichen: 'BR-1 AA' });
  await api('POST', 'kunden', { ...a, type: 'Polo', kennzeichen: 'BR-2 BB' });
  await api('POST', 'kunden', { name: 'Maier' });
  const h = await api('GET', 'kunden?q=huber');
  assert.equal(h.anzahl, 1); assert.deepEqual(h.personen[0].fahrzeuge.map((k) => k.type), ['Polo', 'Golf']);
  const g = (await api('GET', 'kunden?q=br1aa')).personen[0].fahrzeuge;
  assert.deepEqual(g.map((k) => [k.type, !!k.gesucht]), [['Golf', true], ['Polo', false]]);
  assert.equal((await api('GET', 'kunden?q=')).anzahl, 2);
  assert.equal((await api('GET', 'kunden?q=&zuletzt=1')).anzahl, 0);
  const e = await api('POST', 'rechnungen', { kundeId: golf.id });
  assert.deepEqual((await api('GET', 'kunden?q=&zuletzt=1')).personen.map((p) => p.name), ['Huber Anna']);

  // Vorschau zeigt schon die geplante Nummer, Umstellen auf bar wechselt den Nummernkreis
  assert.ok(e.html.includes('Rechnung Nr. 27001<'));
  await api('PUT', `rechnungen/${e.id}`, { ...e.daten, ...beispiel });
  await api('POST', `rechnungen/${e.id}/fertig`); await api('POST', `rechnungen/${e.id}/storno`);
  const n = await api('POST', `rechnungen/${e.id}/kopie`, { zahlung: 'bar' });
  assert.equal(n.nrText, '27001/bar'); assert.equal(n.daten.positionen.length, 3);
});

test('Jahressprung der Rechnungsnummer', () => {
  const n = R.jahresNummer;
  assert.equal(n(27001, '2027-01-04', '2027-01-04'), 27001);
  assert.equal(n(27046, '2027-12-31', '2028-01-02'), 27046); // Altjahresdatum bleibt im alten Kreis
  assert.equal(n(27046, '2028-01-02', '2028-01-02'), 28001);
  assert.equal(n(28002, '2028-01-03', '2028-01-03'), 28002);
  assert.equal(n(28002, '2027-12-31', '2028-01-03'), 28002); // nie zurück
  assert.equal(n(27046, '2072-03-01', '2027-03-01'), 27046); // Tippfehler im Datum
  assert.equal(n(27001, '2026-12-28', '2026-12-28'), 27001);
  assert.equal(n(500, '2028-01-02', '2028-01-02'), 500);     // anderes Schema
});

test('Jahressprung beim Fertigstellen und Stornieren', async (t) => {
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-'));
  const app = erstelleApp(ordner, { autoPdf: false }), { server } = app;
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const basis = `http://127.0.0.1:${server.address().port}`;
  t.after(() => { server.close(); app.db.close(); fs.rmSync(ordner, { recursive: true }); });
  const api = async (m, p, d) => (await fetch(`${basis}/api/${p}`, { method: m, headers: { origin: basis }, body: d && JSON.stringify(d) })).json();
  const jj = new Date().getFullYear() % 100;
  await api('POST', 'modus', { aktion: 'echt', naechsteNr: String((jj - 1) * 1000 + 46) });
  const k = await api('POST', 'kunden', { name: 'Test', adresse: 'Weg 1', ort: '5280 Braunau' });
  const neu = async (datum) => {
    const e = await api('POST', 'rechnungen', { kundeId: k.id });
    const g = await api('PUT', `rechnungen/${e.id}`, { ...e.daten, ...beispiel, ...(datum && { datum }) });
    const f = await api('POST', `rechnungen/${e.id}/fertig`);
    assert.equal(f.nr, g.geplanteNr); // angezeigte = vergebene Nummer
    return f;
  };
  assert.equal((await neu(`20${jj - 1}-12-31`)).nr, (jj - 1) * 1000 + 46);
  const erste = await neu();
  assert.equal(erste.nr, jj * 1000 + 1);
  assert.equal((await api('POST', `rechnungen/${erste.id}/storno`)).nr, jj * 1000 + 2);
  assert.equal((await neu()).nr, jj * 1000 + 3);
});

test('Barrechnungen: eigener Nummernkreis, auch in alten Datenbanken', async (t) => {
  const { DatabaseSync } = require('node:sqlite');
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-'));
  const jj = new Date().getFullYear() % 100, nr = (n) => jj * 1000 + n;
  const daten = (zahlung) => JSON.stringify({ ...beispiel, zahlung, datum: `20${jj}-01-02`, leistung: 'x', kunde: { name: 'Alt' } });
  // Stand vor der Umstellung: nr allein eindeutig, darin eine bar bezahlte Rechnung mit Storno
  const alt = new DatabaseSync(path.join(ordner, 'rechnungen.db'));
  alt.exec(fs.readFileSync(path.join(__dirname, '../schema.sql'), 'utf8').replace('nr INTEGER, bar INTEGER NOT NULL DEFAULT 0,', 'nr INTEGER UNIQUE,').replace(', UNIQUE (nr, bar)', ''));
  assert.ok(!alt.prepare('PRAGMA table_info(rechnungen)').all().some((s) => s.name === 'bar'));
  alt.prepare("INSERT INTO rechnungen(id, art, nr, bezug_id, daten, fertig_am) VALUES(1, 'rechnung', ?, NULL, ?, '2020-01-01'), (2, 'storno', ?, 1, ?, '2020-01-02'), (3, 'rechnung', ?, NULL, ?, '2020-01-03')")
    .run(nr(45), daten('bar'), nr(46), daten('bar'), nr(47), daten('bar'));
  alt.prepare("INSERT INTO einstellungen VALUES('naechsteNr', ?)").run(String(nr(48))); alt.close();

  const app = erstelleApp(ordner, { autoPdf: false });
  await new Promise((ok) => app.server.listen(0, '127.0.0.1', ok));
  const basis = `http://127.0.0.1:${app.server.address().port}`;
  t.after(() => { app.server.close(); app.db.close(); fs.rmSync(ordner, { recursive: true }); });
  const api = async (m, p, d) => (await fetch(`${basis}/api/${p}`, { method: m, headers: { origin: basis }, body: d && JSON.stringify(d) })).json();
  assert.deepEqual((await api('GET', 'rechnungen')).map((r) => r.nrText), [`${nr(47)}`, `${nr(46)}`, `${nr(45)}`]); // alte Nummern bleiben
  assert.equal((await api('GET', 'rechnungen/2')).bezug.id, 1);
  assert.throws(() => app.db.exec('UPDATE rechnungen SET nr = nr + 1000 WHERE nr IS NOT NULL'), /gesperrt/);
  assert.equal(app.db.prepare('PRAGMA foreign_key_check').all().length, 0);
  assert.equal((await api('GET', 'einstellungen')).naechsteNrBar, `${nr(1)}`);

  const k = await api('POST', 'kunden', { name: 'Test' });
  const schreibe = async (zahlung) => {
    const e = await api('POST', 'rechnungen', { kundeId: k.id });
    const g = await api('PUT', `rechnungen/${e.id}`, { ...e.daten, ...beispiel, zahlung });
    const f = await api('POST', `rechnungen/${e.id}/fertig`);
    assert.equal(f.nrText, g.nrText);
    return f;
  };
  const bar = await schreibe('bar');
  assert.equal(bar.nrText, `${nr(1)}/bar`); assert.ok(bar.html.includes(`Rechnung Nr. ${nr(1)}/bar`));
  assert.equal((await schreibe('offen')).nrText, `${nr(48)}`);
  assert.equal((await schreibe('bar')).nrText, `${nr(2)}/bar`);
  const s = await api('POST', `rechnungen/${bar.id}/storno`);
  assert.equal(s.nrText, `${nr(3)}/bar`); assert.ok(s.html.includes(`hebt die Rechnung Nr. ${nr(1)}/bar`));
  assert.equal((await api('POST', 'rechnungen/3/storno')).nrText, `${nr(49)}`); // Storno bleibt im Kreis der Rechnung
  assert.ok((await api('PUT', 'einstellungen', { naechsteNrBar: String(nr(3)) })).fehler);
  assert.equal((await api('PUT', 'einstellungen', { naechsteNrBar: String(nr(10)) })).naechsteNr, `${nr(50)}`);
  assert.equal((await schreibe('bar')).nrText, `${nr(10)}/bar`);
  assert.ok((await (await fetch(`${basis}/rechnungen.csv`)).text()).includes(`"Storno zu ${nr(1)}/bar"`));
});

test('Testmodus: folgenlos, zurücksetzbar, bewusster Umstieg', async (t) => {
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-'));
  let app, basis;
  const starte = async () => { app = erstelleApp(ordner, { autoPdf: false }); await new Promise((ok) => app.server.listen(0, '127.0.0.1', ok)); basis = `http://127.0.0.1:${app.server.address().port}`; };
  const stoppe = async () => { app.server.closeAllConnections(); await new Promise((ok) => app.server.close(ok)); app.db.close(); };
  const api = async (m, p, d) => (await fetch(`${basis}/api/${p}`, { method: m, headers: { origin: basis }, body: d && JSON.stringify(d) })).json();
  const echt = (sql) => { const { DatabaseSync } = require('node:sqlite'); const d = new DatabaseSync(path.join(ordner, 'rechnungen.db')); try { return d.prepare(sql).get().n; } finally { d.close(); } };
  t.after(async () => { await stoppe(); fs.rmSync(ordner, { recursive: true }); });
  const { DatabaseSync } = require('node:sqlite');
  const v = new DatabaseSync(path.join(ordner, 'rechnungen.db')); v.exec(fs.readFileSync(path.join(__dirname, '../schema.sql'), 'utf8'));
  v.exec("INSERT INTO kunden(nr, name, adresse, ort) VALUES('1', 'Echt', 'Weg 1', '5280 Braunau')"); v.close();

  await starte();
  assert.equal((await api('GET', 'einstellungen')).modus, 'test');
  const schreibe = async () => { const e = await api('POST', 'rechnungen', { kundeId: 1 }); await api('PUT', `rechnungen/${e.id}`, { ...e.daten, ...beispiel }); return api('POST', `rechnungen/${e.id}/fertig`); };
  const a = await schreibe();
  assert.equal(a.nr, 27001); assert.ok(a.html.includes('>TEST<'));
  await api('PUT', 'einstellungen', { naechsteNr: '72001', versatzX: '1,5' });
  assert.equal((await schreibe()).nr, 72001);
  await api('PUT', 'einstellungen', { naechsteNr: '27001' });         // im Test wieder zurück
  assert.equal((await schreibe()).nr, 27002);                         // 27001 ist belegt
  await api('PUT', 'kunden/1', { name: 'Geändert' });
  assert.equal(echt('SELECT count(*) n FROM rechnungen'), 0);
  assert.equal(echt("SELECT count(*) n FROM kunden WHERE name = 'Echt'"), 1);
  await stoppe(); await starte();                                     // Neustart behält den Test
  assert.equal((await api('GET', 'rechnungen')).length, 3);
  const z = await api('POST', 'modus', { aktion: 'zuruecksetzen' });
  assert.equal(z.naechsteNr, '27001'); assert.equal(z.versatzX, '1,5');
  assert.equal((await api('GET', 'rechnungen')).length, 0);
  assert.equal((await api('GET', 'kunden/1')).name, 'Echt');
  await schreibe();

  assert.ok((await api('POST', 'modus', { aktion: 'echt', naechsteNr: 'x' })).fehler);
  assert.equal((await api('GET', 'einstellungen')).modus, 'test');
  const u = await api('POST', 'modus', { aktion: 'echt', naechsteNr: '27001' });
  assert.equal(u.modus, 'echt'); assert.equal(u.versatzX, '1,5'); assert.ok(u.zurueckInTest); assert.ok(!fs.existsSync(path.join(ordner, 'test')));
  assert.equal((await api('POST', 'modus', { aktion: 'test' })).modus, 'test');
  await api('POST', 'modus', { aktion: 'echt', naechsteNr: '27001' });
  const f = await schreibe();
  assert.equal(f.nr, 27001); assert.ok(!f.html.includes('>TEST<'));
  assert.ok((await api('POST', 'modus', { aktion: 'test' })).fehler);          // mit echter Rechnung kein Zurück
  assert.ok((await api('POST', 'modus', { aktion: 'zuruecksetzen' })).fehler); // und kein Löschen
  await stoppe(); await starte();
  assert.equal((await api('GET', 'einstellungen')).modus, 'echt');
  assert.equal((await api('GET', 'rechnungen')).length, 1);
});

test('Druck: Farbblatt für den Kunden, Graustufenblatt für die Ablage', () => {
  const r = { art: 'rechnung', nr: 1, daten: { ...beispiel, datum: '2027-01-04', kunde: { name: 'A' } } };
  const grau = R.html(r, { briefkopf: true, ablage: true }).split('id="graupapier">')[1].split('</template>')[0];
  assert.ok(grau.includes('/logo-grau.png') && !grau.includes('/logo.png'));
  for (const [f] of grau.matchAll(/#[0-9a-f]{6}\b/g)) assert.match(f, /^#(..)\1\1$/);
  assert.ok(!R.html(r, { briefkopf: true }).includes('graupapier'));
});

test('Rechnungsordner: auswählen, prüfen, im Test getrennt halten', async (t) => {
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-')), ablage = fs.mkdtempSync(path.join(os.tmpdir(), 'Rechnungen Büro-'));
  const app = erstelleApp(ordner, { autoPdf: false, ordnerDialog: async () => ablage });
  await new Promise((ok) => app.server.listen(0, '127.0.0.1', ok));
  const basis = `http://127.0.0.1:${app.server.address().port}`;
  t.after(() => { app.server.close(); app.db.close(); fs.rmSync(ordner, { recursive: true }); fs.rmSync(ablage, { recursive: true }); });
  const api = async (m, p, d) => (await fetch(`${basis}/api/${p}`, { method: m, headers: { origin: basis }, body: d && JSON.stringify(d) })).json();
  assert.equal((await api('POST', 'ordner')).ordner, ablage);
  assert.ok((await api('PUT', 'einstellungen', { ablage: path.join(ablage, 'fehlt') })).fehler);
  assert.ok((await api('PUT', 'einstellungen', { ablage: 'relativ' })).fehler);
  assert.equal((await api('PUT', 'einstellungen', { ablage })).ablage, ablage);
  assert.deepEqual(fs.readdirSync(ablage), []);
  // Zurücksetzen löscht nur die selbst angelegten Test-PDFs
  const jahr = path.join(ablage, 'TEST', '2027'); fs.mkdirSync(jahr, { recursive: true });
  fs.writeFileSync(path.join(jahr, 'TEST_1.pdf'), ''); fs.writeFileSync(path.join(jahr, 'fremd.pdf'), '');
  app.db.prepare('INSERT INTO pdfs VALUES(1, ?)').run(path.join(jahr, 'TEST_1.pdf'));
  assert.equal((await api('POST', 'modus', { aktion: 'zuruecksetzen' })).ablage, ablage);
  assert.deepEqual(fs.readdirSync(jahr), ['fremd.pdf']);
  const std = path.join(ordner, 'rechnungen');
  assert.equal((await api('PUT', 'einstellungen', { ablage: std })).ablage, '');
});

test('Fertige Rechnung korrigieren: gleiche Nummer, frühere Fassung bleibt', async (t) => {
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-'));
  const app = erstelleApp(ordner, { autoPdf: false });
  await new Promise((ok) => app.server.listen(0, '127.0.0.1', ok));
  const basis = `http://127.0.0.1:${app.server.address().port}`;
  t.after(() => { app.server.close(); app.db.close(); fs.rmSync(ordner, { recursive: true }); });
  const api = async (m, p, d) => (await fetch(`${basis}/api/${p}`, { method: m, headers: { origin: basis }, body: d && JSON.stringify(d) })).json();
  await api('POST', 'modus', { aktion: 'echt', naechsteNr: '500' });
  const k = await api('POST', 'kunden', { name: 'Test' });
  const e = await api('POST', 'rechnungen', { kundeId: k.id });
  await api('PUT', `rechnungen/${e.id}`, { ...e.daten, ...beispiel, zahlung: 'bar', positionen: [{ text: 'Falsch', menge: '1', preis: '10' }] });
  const f = await api('POST', `rechnungen/${e.id}/fertig`);
  assert.equal(f.nrText, '1/bar');
  const alt = path.join(ordner, 'alt.pdf'); fs.writeFileSync(alt, '');
  app.db.prepare('INSERT INTO pdfs VALUES(?, ?)').run(f.id, alt);

  const { id } = await api('POST', `rechnungen/${f.id}/korrektur`);
  assert.equal((await api('POST', `rechnungen/${f.id}/korrektur`)).id, id); // offene Korrektur wird fortgesetzt
  const g = await api('PUT', `rechnungen/${id}`, { ...f.daten, zahlung: undefined, positionen: [{ text: 'Richtig', menge: '1', preis: '20' }] });
  assert.equal(g.nrText, '1/bar'); assert.equal(g.daten.zahlung, 'bar');
  assert.equal((await api('GET', `rechnungen/${f.id}`)).daten.positionen[0].text, 'Falsch'); // gilt erst nach dem Übernehmen
  const h = await api('POST', `rechnungen/${id}/fertig`);
  assert.equal(h.id, f.id); assert.equal(h.nrText, '1/bar'); assert.equal(h.daten.positionen[0].text, 'Richtig');
  assert.equal(h.fassungen.length, 1); assert.ok(!fs.existsSync(alt));
  assert.ok((await (await fetch(`${basis}/rechnung/${f.id}/html?fassung=${h.fassungen[0].id}`)).text()).includes('Falsch'));
  assert.equal((await api('GET', 'rechnungen')).length, 1);
  assert.equal((await api('GET', 'einstellungen')).naechsteNrBar, '2');

  await api('POST', `rechnungen/${f.id}/korrektur`);
  const s = await api('POST', `rechnungen/${f.id}/storno`); // räumt die offene Korrektur weg
  assert.equal((await api('GET', 'rechnungen')).length, 2);
  assert.ok((await api('POST', `rechnungen/${f.id}/korrektur`)).fehler);
  assert.ok((await api('POST', `rechnungen/${s.id}/korrektur`)).fehler);
});

test('Rechnungen aus dem Ordner erscheinen in der Liste', async (t) => {
  const P = require('../pdfdaten.js');
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-')), ablage = fs.mkdtempSync(path.join(os.tmpdir(), 'ablage-'));
  const app = erstelleApp(ordner, { autoPdf: false });
  await new Promise((ok) => app.server.listen(0, '127.0.0.1', ok));
  const basis = `http://127.0.0.1:${app.server.address().port}`;
  t.after(() => { app.server.close(); app.db.close(); fs.rmSync(ordner, { recursive: true }); fs.rmSync(ablage, { recursive: true }); });
  const api = async (m, p, d) => (await fetch(`${basis}/api/${p}`, { method: m, headers: { origin: basis }, body: d && JSON.stringify(d) })).json();
  await api('POST', 'modus', { aktion: 'echt', naechsteNr: '27001' });
  await api('PUT', 'einstellungen', { ablage });
  const jahr = path.join(ablage, '2027'); fs.mkdirSync(jahr);
  const roh = Buffer.from('%PDF-1.4\nstartxref\n9\n%%EOF\n');
  const lege = (name, x) => fs.writeFileSync(path.join(jahr, name), P.ergaenze(roh, { test: false, art: 'rechnung', bar: 0, bezug: null, stand: 0, fertig_am: '2027-01-04 10:00:00',
    daten: { ...beispiel, datum: '2027-01-04', leistung: 'x', kunde: { id: 99, nr: '777', name: 'Jörg', type: 'Golf' } }, ...x }));
  lege('b.pdf', { art: 'storno', nr: 27046, bezug: { nr: 27045, bar: 0 } });
  lege('c.pdf', { nr: 27045 }); lege('bar.pdf', { nr: 27003, bar: 1 }); lege('test.pdf', { nr: 27050, test: true }); lege('kaputt.pdf', { nr: 'x' });
  lege('waise.pdf', { art: 'storno', nr: 27060, bezug: { nr: 1, bar: 0 } });
  fs.writeFileSync(path.join(jahr, 'fremd.pdf'), roh);
  assert.deepEqual(await api('POST', 'abgleich'), { neu: 3, konflikte: ['waise.pdf'] });
  const l = await api('GET', 'rechnungen');
  assert.deepEqual(l.map((r) => r.nrText).sort(), ['27003/bar', '27045', '27046']);
  assert.equal(l.find((r) => r.nrText === '27046').bezug.nr, 27045);
  const e = await api('GET', 'einstellungen');
  assert.equal(e.naechsteNr, '27047'); assert.equal(e.naechsteNrBar, '27004');
  assert.equal((await api('GET', 'kunden?q=777')).anzahl, 1); // ein Kunde, nicht einer je Rechnung
  const bar = l.find((r) => r.nrText === '27003/bar');
  assert.equal((await api('GET', `kunden/${bar.kunde.id}`)).name, 'Jörg');
  assert.ok((await api('POST', `rechnungen/${bar.id}/korrektur`)).id);
  assert.equal((await api('POST', 'abgleich')).neu, 0);
  lege('doppelt.pdf', { nr: 27045, fertig_am: '2027-02-02 10:00:00' });
  assert.deepEqual((await api('POST', 'abgleich')).konflikte.sort(), ['doppelt.pdf', 'waise.pdf']);
  // PDF aus einer älteren Version bekommt die Daten nachgetragen
  const c = path.join(jahr, 'c.pdf'); fs.writeFileSync(c, roh); fs.utimesSync(c, 1, 1);
  await api('POST', 'abgleich');
  assert.equal(P.lies(c).nr, 27045);
});

test('Ablage: BuchhaltungJJ, bar und normal, Kunde; Vorhandenes wird verwendet', (t) => {
  const O = require('../ordner.js');
  const firma = fs.mkdtempSync(path.join(os.tmpdir(), 'Firma-')); t.after(() => fs.rmSync(firma, { recursive: true }));
  const ziel = (datum, bar, kunde, eingestellt = '') => path.relative(firma, O.ziel(firma, { jj: datum.slice(2, 4), bar, kunde }, { eingestellt, vorbild: firma })).split(path.sep).join('/');
  assert.equal(ziel('2027-01-04', 0, 'Muster Max'), 'Buchhaltung27/Rechnungen/Muster Max');
  assert.equal(ziel('2027-01-04', 1, 'A/B: "GmbH".'), 'Buchhaltung27/Rechnungen bar/A B GmbH');
  assert.deepEqual(fs.readdirSync(firma), []); // nur nachgeschaut, nichts angelegt
  for (const o of ['Buchhaltung 26/Barrechnungen', 'Buchhaltung 26/Ausgangsrechnungen/MUSTER, Max', 'Buchhaltung 26/Eingangsrechnungen', 'Buchhaltung 26/Bankauszüge']) fs.mkdirSync(path.join(firma, o), { recursive: true });
  assert.equal(ziel('2026-12-24', 0, 'Max Muster'), 'Buchhaltung 26/Ausgangsrechnungen/MUSTER, Max');
  assert.equal(ziel('2026-12-24', 1, 'Neu'), 'Buchhaltung 26/Barrechnungen/Neu');
  assert.equal(ziel('2027-01-04', 1, 'Neu'), 'Buchhaltung27/Barrechnungen/Neu'); // neues Jahr übernimmt die Namen
  assert.equal(ziel('2027-01-04', 1, 'Neu', 'Bar'), 'Buchhaltung27/Bar/Neu');
  assert.equal(O.wurzelVon(path.join(firma, 'Buchhaltung 26')), firma);
  assert.equal(O.wurzelVon(path.join(firma, 'Buchhaltung 26', 'Barrechnungen')), firma);
  assert.equal(O.wurzelVon(firma), firma);
  assert.ok(O.suchorte(firma, ['', '']).includes(path.join(firma, 'Buchhaltung 26', 'Ausgangsrechnungen', 'MUSTER, Max')));
  assert.ok(!O.suchorte(firma, ['', '']).some((o) => o.includes('Eingang')));
});

test('Jahresordner: automatisch nach Rechnungsjahr oder fest gewählt', async (t) => {
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-')), firma = path.join(ordner, 'Firma');
  const app = erstelleApp(ordner, { autoPdf: false, standardAblage: firma });
  await new Promise((ok) => app.server.listen(0, '127.0.0.1', ok));
  const basis = `http://127.0.0.1:${app.server.address().port}`;
  t.after(() => { app.server.close(); app.db.close(); fs.rmSync(ordner, { recursive: true }); });
  const api = async (m, p, d) => (await fetch(`${basis}/api/${p}`, { method: m, headers: { origin: basis }, body: d && JSON.stringify(d) })).json();
  await api('POST', 'modus', { aktion: 'echt', naechsteNr: '27001' });
  const jj = String(new Date().getFullYear() % 100), alt = String(jj - 1);
  let b = (await api('GET', 'einstellungen')).baum;
  assert.equal(b.jahr.name, `Buchhaltung${jj}`); assert.equal(b.jahr.da, false); assert.ok(!fs.existsSync(firma)); // nur nachgeschaut
  fs.mkdirSync(path.join(firma, `Buchhaltung ${alt}`), { recursive: true });
  const e = await api('PUT', 'einstellungen', { jahresordner: alt });
  assert.deepEqual(e.baum.jahr, { name: `Buchhaltung ${alt}`, da: true }); assert.equal(e.jahresordner, alt);
  const r = await api('POST', 'rechnungen', {});
  assert.ok(r.hinweise.warnung.some((w) => w.includes(`Buchhaltung ${alt}`))); // vergessenes Umstellen fällt auf
  assert.ok((await api('PUT', 'einstellungen', { jahresordner: '2027' })).fehler);
  assert.ok((await api('PUT', 'einstellungen', { ordnerBar: 'rechnungen' })).fehler); // gleicher Ordner, obwohl der andere nur Standard ist
  b = (await api('PUT', 'einstellungen', { jahresordner: '' })).baum;
  assert.equal(b.jahr.name, `Buchhaltung${jj}`);
  assert.deepEqual((await api('GET', `rechnungen/${r.id}`)).hinweise.warnung, []);
});

test('Prüfung nennt Zeile und Feld, je Fehler eine Meldung', () => {
  const daten = { kunde: { name: 'Zz' }, datum: '2026-12-24', leistung: 'heute', mwst: 20, positionen: [{ text: 'A', menge: '1', preis: '5' }, {}, { text: 'B', menge: 'abc', preis: '18' }] };
  let p = R.pruefe(daten);
  assert.deepEqual(p.fehler, ['Position 3: Die Menge „abc“ ist keine gültige Zahl.']);
  assert.deepEqual(p.stellen, [{ feld: 'menge', zeile: 2 }]);
  daten.positionen[2] = { text: 'B', menge: '', preis: '18' };
  assert.deepEqual(R.pruefe(daten).fehler, ['Position 3: Die Menge fehlt.']);
  assert.deepEqual(R.pruefe({ ...daten, positionen: [{ text: 'B', menge: '1', preis: '' }] }).fehler, []); // leerer Preis ist erlaubt
  p = R.pruefe({ ...daten, positionen: [{}], arbeitMenge: 'x', arbeitPreis: '60' });
  assert.deepEqual(p.stellen.map((s) => s.feld), ['arbeitMenge']);
  assert.deepEqual(R.pruefe({ ...daten, positionen: [{}] }).fehler, ['Die Rechnung hat noch keine Position.']);
});

test('Arbeitszeit ohne Stundensatz fällt auf, aus dem Ordner bleibt sie lesbar', () => {
  const daten = { kunde: { name: 'Zz' }, datum: '2026-12-24', leistung: 'heute', mwst: 20, positionen: [], arbeitMenge: '3', arbeitPreis: '' };
  assert.deepEqual(R.pruefe(daten).stellen, [{ feld: 'arbeitPreis', zeile: undefined }]);
  assert.deepEqual(R.pruefe({ ...daten, positionen: [{ text: 'A', menge: '1', preis: '5' }] }, { ausOrdner: true }).fehler, []);
  assert.deepEqual(R.pruefe({ ...daten, arbeitPreis: '60' }).fehler, []);
  assert.deepEqual(R.pruefe({ ...daten, arbeitPreis: '0' }).fehler, []); // bewusst kostenlos
  assert.deepEqual(R.pruefe({ ...daten, arbeitMenge: '' }).fehler, ['Die Rechnung hat noch keine Position.']);
});

test('Unberührte Entwürfe bleiben aus der Liste; Bezeichnungen werden ohne Preis vorgeschlagen', async (t) => {
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-'));
  let app = erstelleApp(ordner, { autoPdf: false }), basis;
  const starte = async () => { await new Promise((ok) => app.server.listen(0, '127.0.0.1', ok)); basis = `http://127.0.0.1:${app.server.address().port}`; };
  await starte();
  t.after(() => { app.server.close(); app.db.close(); fs.rmSync(ordner, { recursive: true }); });
  const api = async (m, p, d) => (await fetch(`${basis}/api/${p}`, { method: m, headers: { origin: basis }, body: d && JSON.stringify(d) })).json();
  const k = await api('POST', 'kunden', { name: 'Zz Anna', adresse: 'Weg 1', ort: '5280 Braunau' });
  const fertig = async (text, preis) => {
    const r = await api('POST', 'rechnungen', { kundeId: k.id });
    await api('PUT', `rechnungen/${r.id}`, { ...r.daten, positionen: [{ text, menge: '1', preis }] });
    return api('POST', `rechnungen/${r.id}/fertig`);
  };
  const leer = await api('POST', 'rechnungen', { kundeId: k.id });
  assert.equal((await api('GET', 'rechnungen')).length, 0);
  await api('PUT', `rechnungen/${leer.id}`, { ...leer.daten, km: '1000' });
  assert.equal((await api('GET', 'rechnungen')).length, 1); // etwas eingetragen: bleibt
  await api('POST', 'rechnungen', { kundeId: k.id });
  app.db.exec("UPDATE rechnungen SET erstellt_am = '2020-01-01 10:00:00'");
  app.server.close(); app.db.close(); app = erstelleApp(ordner, { autoPdf: false }); await starte();
  assert.equal(app.db.prepare('SELECT count(*) n FROM rechnungen').get().n, 1);

  await fertig('Ölwechsel', '80'); await fertig('Reifen Ölstand', '5'); await fertig('ölwechsel ', '90');
  const s = await fertig('Ölfilter', '18'); await api('POST', `rechnungen/${s.id}/storno`);
  const v = await api('GET', `positionen?q=${encodeURIComponent('OL')}`);
  assert.deepEqual(v, [{ name: 'ölwechsel', anzahl: 2 }, { name: 'Reifen Ölstand', anzahl: 1 }]);
  assert.deepEqual(await api('GET', `positionen?q=${encodeURIComponent('Reifen Ölstand')}`), []); // steht schon genau so da
  assert.deepEqual(await api('GET', 'positionen?q='), []);
});

// ---------- Einrichten und Aktualisieren
const D = require('../datendatei.js'), U = require('../update.js');
const crypto = require('node:crypto'), http = require('node:http');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const beispielDatei = (kunden) => D.packe({ kunden, bilder: Object.fromEntries(D.BILDER.map((b) => [b, PNG])),
  firma: { name: 'Muster KFZ', anschrift: '5280 Braunau, Weg 1', iban: 'AT00 0000', bic: 'XX', steuernummer: '1' } });
async function starteApp(t, mehr = {}) {
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-')), app = erstelleApp(ordner, { autoPdf: false, ...mehr });
  await new Promise((ok) => app.server.listen(0, '127.0.0.1', ok));
  const basis = `http://127.0.0.1:${app.server.address().port}`;
  t.after(() => { app.server.close(); try { app.db.close(); } catch { /* schon zu */ } fs.rmSync(ordner, { recursive: true }); });
  const api = async (m, p, d) => { const a = await fetch(`${basis}/api/${p}`, { method: m, headers: { origin: basis }, body: Buffer.isBuffer(d) ? d : d && JSON.stringify(d) }); return [a.status, await a.json()]; };
  return { ordner, app, basis, api };
}

test('Ersteinrichtung aus der Datendatei', async (t) => {
  const { ordner, basis, api } = await starteApp(t);
  assert.equal((await api('GET', 'einstellungen'))[1].firma, '');
  assert.equal((await fetch(`${basis}/logo.png`)).status, 404);
  assert.equal((await api('POST', 'einrichten', Buffer.from('Urlaubsfoto')))[0], 400);
  assert.equal((await api('GET', 'einstellungen'))[1].firma, ''); // falsche Datei ändert nichts
  const [status, e] = await api('POST', 'einrichten', beispielDatei([{ nr: '7', name: 'Huber', type: 'Golf' }, { nr: '8', name: 'Maier' }]));
  assert.deepEqual([status, e.firma, e.fahrzeuge, e.modus], [200, 'Muster KFZ', 2, 'test']);
  assert.equal((await fetch(`${basis}/logo.png`)).headers.get('content-type'), 'image/png');
  const k = (await api('GET', 'kunden?q=huber'))[1].personen[0];
  const [, r] = await api('POST', 'rechnungen', { kundeId: k.fahrzeuge[0].id });
  assert.ok(r.html.includes('Muster KFZ') && r.html.includes('AT00 0000'));
  // im Testmodus lässt sich der Kundenstamm noch ersetzen, nach der ersten echten Rechnung nicht mehr
  assert.equal((await api('POST', 'einrichten', beispielDatei([{ nr: '9', name: 'Neu' }])))[1].fahrzeuge, 1);
  assert.equal((await api('GET', 'kunden?q=huber'))[1].anzahl, 0);
  await api('POST', 'modus', { aktion: 'echt', naechsteNr: '500' });
  assert.equal((await api('POST', 'einrichten', beispielDatei([])))[0], 409);
  assert.equal((await api('GET', 'kunden?q=neu'))[1].anzahl, 1);
  assert.ok(fs.existsSync(path.join(ordner, 'firma', 'firma.json')));
});

test('Update: nur neuere, gültig signierte Versionen; Daten werden vorher gesichert', async (t) => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519'), fremd = crypto.generateKeyPairSync('ed25519').privateKey;
  const setup = Buffer.from('Setup'), sha256 = crypto.createHash('sha256').update(setup).digest('hex');
  let angebot, inhalt = setup;
  const quelle = http.createServer((q, a) => (angebot ? a.end(q.url.endsWith('.json') ? JSON.stringify(angebot) : inhalt) : a.writeHead(404).end()));
  await new Promise((ok) => quelle.listen(0, '127.0.0.1', ok)); t.after(() => { quelle.closeAllConnections(); quelle.close(); });
  const gestartet = []; let beendet = 0;
  const update = U.erstelleUpdate({ version: '1.9.0', neu: '', quelle: `http://127.0.0.1:${quelle.address().port}/`, schluessel: publicKey, starte: (d) => gestartet.push(fs.readFileSync(d, 'utf8')) });
  const { ordner, api } = await starteApp(t, { update, beende: () => { beendet++; } });
  const suche = async () => (await api('GET', 'update?jetzt=1'))[1];
  const v = (version, x = {}, s = privateKey) => U.signiere({ version, sha256, neu: 'Neues', ...x }, s);

  assert.match((await suche()).fehler, /Internet/); // nicht erreichbar
  assert.equal((await api('GET', 'update'))[1].fehler, ''); // von selbst bleibt es still
  angebot = v('1.9.0'); assert.equal((await suche()).verfuegbar, '');
  angebot = v('1.8.9'); assert.equal((await suche()).verfuegbar, '');
  assert.equal((await api('POST', 'update'))[0], 409);
  angebot = v('2.0.0', {}, fremd); assert.equal((await api('POST', 'update'))[0], 502);
  angebot = { ...v('2.0.0'), version: '3.0.0' }; assert.equal((await api('POST', 'update'))[0], 502);
  angebot = v('1.10.0'); assert.equal((await suche()).verfuegbar, '1.10.0');
  inhalt = Buffer.from('kaputt'); assert.equal((await api('POST', 'update'))[0], 502);
  assert.deepEqual(gestartet, []);
  inhalt = setup; assert.equal((await api('POST', 'update'))[0], 200);
  assert.deepEqual(gestartet, ['Setup']);
  assert.equal(fs.readdirSync(path.join(ordner, 'sicherungen')).filter((f) => f.startsWith('vor-update-')).length, 1);
  await api('POST', 'beenden'); await new Promise((ok) => setTimeout(ok, 50)); assert.equal(beendet, 1);
});

test('Ohne eingetragene Quelle wird nie nachgesehen', async () => {
  const u = U.erstelleUpdate({ version: '1.0.0', neu: '', quelle: '', schluessel: '' });
  assert.deepEqual(await u.suche(true), { version: '1.0.0', neu: '', verfuegbar: '', fehler: '' });
});

test('Anrede aus „Nachname Vorname“, mit Titel, Beistrich und Namenszusatz', () => {
  for (const [name, erwartet] of [['Huber Max', 'Huber'], ['Dr. Huber Max', 'Dr. Huber'], ['Huber Max Dr.', 'Dr. Huber'], ['HUBER Max', 'Huber'], ['Huber, Max', 'Huber'], ['Van der Berg Jan', 'Van der Berg'], ['Di Marco Luigi', 'Di Marco'], ['DI Moser Eva', 'DI Moser']])
    assert.equal(M.anrede('Herr', name), `Sehr geehrter Herr ${erwartet}`);
  assert.equal(M.anrede('Frau', 'Huber Eva'), 'Sehr geehrte Frau Huber'); assert.equal(M.anrede('Familie', 'Huber Max'), 'Sehr geehrte Familie Huber');
  for (const [art, name] of [['', 'Huber Max'], ['Herr', ''], ['constructor', 'Huber']]) assert.equal(M.anrede(art, name), 'Sehr geehrte Damen und Herren');
});

test('E-Mail als Datei: Empfänger, Betreff mit Umlauten, Text und PDF', (t) => {
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-')); t.after(() => fs.rmSync(ordner, { recursive: true }));
  const pdf = path.join(ordner, '27001_Jörg.pdf'); fs.writeFileSync(pdf, '%PDF-Inhalt');
  const betreff = 'Rechnung 27001 – Größe über alles und noch länger 😀';
  const e = M.eml({ an: 'a@b.at; c@d.at', von: 'office@b.at', betreff, text: 'Grüße\n\n<b> & $1', pdf });
  assert.ok(e.startsWith('From: office@b.at\r\n'));
  assert.ok(e.includes('To: a@b.at, c@d.at\r\n') && e.includes('X-Unsent: 1'));
  const roh = e.split('Subject: ')[1].split('\r\nX-Unsent')[0];
  assert.equal(roh.split('\r\n ').map((w) => Buffer.from(w.slice(10, -2), 'base64').toString()).join(''), betreff);
  const teile = e.split('--rechnungstool-teil').map((x) => x.split('\r\n\r\n')[1]).filter(Boolean).map((x) => Buffer.from(x, 'base64').toString());
  assert.ok(teile[0].includes('Grüße') && teile[0].includes('&#60;b&#62; &#38; $1')); assert.equal(teile[1], '%PDF-Inhalt');
});

test('Rechnung per E-Mail: Adresse beim Kunden, änderbarer Text, richtige Werte', async (t) => {
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-')), mails = [];
  // Datenbank einer älteren Version ohne die neuen Spalten
  const { DatabaseSync } = require('node:sqlite'), alt = new DatabaseSync(path.join(ordner, 'rechnungen.db'));
  alt.exec(fs.readFileSync(path.join(__dirname, '../schema.sql'), 'utf8')); alt.exec("ALTER TABLE kunden DROP COLUMN email; ALTER TABLE kunden DROP COLUMN anrede; INSERT INTO kunden(nr, name, adresse, ort, type) VALUES('1', 'Huber Eva', 'Weg 1', '5280 Braunau', 'Golf'), ('1', 'Huber Eva', 'Weg 1', '5280 Braunau', 'Polo')"); alt.close();
  fs.mkdirSync(path.join(ordner, 'firma')); fs.writeFileSync(path.join(ordner, 'firma', 'firma.json'), JSON.stringify({ name: 'KFZ Muster', email: 'office@kfz-muster.example' }));
  const app = erstelleApp(ordner, { autoPdf: false, oeffneMail: async (m) => { mails.push(m); return 'outlook'; } });
  await new Promise((ok) => app.server.listen(0, '127.0.0.1', ok));
  const basis = `http://127.0.0.1:${app.server.address().port}`;
  t.after(() => { app.server.close(); app.db.close(); fs.rmSync(ordner, { recursive: true }); });
  const api = async (m, p, d) => (await fetch(`${basis}/api/${p}`, { method: m, headers: { origin: basis }, body: d && JSON.stringify(d) })).json();

  const r = await api('POST', 'rechnungen', { kundeId: 1 });
  await api('PUT', `rechnungen/${r.id}`, { ...r.daten, ...beispiel, datum: '2027-01-04' });
  assert.match((await api('POST', `rechnungen/${r.id}/mail`)).fehler, /fertige/);
  const f = await api('POST', `rechnungen/${r.id}/fertig`);
  assert.equal(f.kontakt.email, ''); assert.match((await api('POST', `rechnungen/${r.id}/mail`)).fehler, /noch keine/);
  const pdf = path.join(ordner, 'r.pdf'); fs.writeFileSync(pdf, 'x'); app.db.prepare('INSERT INTO pdfs VALUES(?, ?)').run(r.id, pdf);

  // erst nach der Rechnung eingetragen, und beim anderen Fahrzeug: gilt trotzdem
  assert.match((await api('PUT', 'kunden/2', { ...(await api('GET', 'kunden/2')), email: 'eva@' })).fehler, /E-Mail-Adresse/);
  await api('PUT', 'kunden/2', { ...(await api('GET', 'kunden/2')), email: ' eva@huber.at , buero@huber.at', anrede: 'Frau' });
  assert.equal((await api('GET', 'kunden/1')).email, 'eva@huber.at; buero@huber.at');
  assert.equal((await api('POST', `rechnungen/${r.id}/mail`)).weg, 'outlook');
  assert.equal(mails[0].an, 'eva@huber.at; buero@huber.at'); assert.equal(mails[0].von, 'office@kfz-muster.example'); assert.equal(mails[0].pdf, pdf); assert.match(mails[0].betreff, /^TEST: Rechnung 27001/);
  assert.ok(mails[0].text.startsWith('Sehr geehrte Frau Huber,\n\nim Anhang finden Sie die Rechnung 27001 vom 04.01.2027 über € 376,68.'));
  assert.ok(!JSON.stringify((await api('GET', `rechnungen/${r.id}`)).daten).includes('eva@')); // bleibt aus Rechnung und PDF draußen

  assert.match((await api('PUT', 'einstellungen', { mailText: 'Hallo {Anrde}' })).fehler, /\{Anrde\}/);
  await api('PUT', 'einstellungen', { mailText: '{anrede}!\r\nIhr {Fahrzeug}, {Kunde}', mailBetreff: 'Re {Nummer}' });
  await api('POST', `rechnungen/${r.id}/mail`);
  assert.equal(mails[1].text, 'Sehr geehrte Frau Huber!\nIhr Golf, Huber Eva'); assert.equal(mails[1].betreff, 'TEST: Re 27001');
  const s = await api('PUT', 'einstellungen', { mailText: '' }); assert.equal(s.mailText, s.mailStandard.mailText);

  // Umstellung auf Echtbetrieb behält die Vorlage; stornierte Rechnungen gehen nicht mehr hinaus
  await api('POST', `rechnungen/${r.id}/storno`);
  assert.match((await api('POST', `rechnungen/${r.id}/mail`)).fehler, /gültige/);
  assert.equal((await api('POST', 'modus', { aktion: 'echt', naechsteNr: '27001' })).mailBetreff, 'Re {Nummer}');
});
