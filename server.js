// Lokales Rechnungstool. Start: "node server.js" (oder Start.cmd / Start.command). Keine Zusatzpakete.
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile, execFileSync, spawn } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
const R = require('./rechnung.js');
const P = require('./pdfdaten.js');
const O = require('./ordner.js');
const D = require('./datendatei.js');
const M = require('./mail.js');
const { erstelleUpdate } = require('./update.js');

const KUNDENFELDER = ['name', 'zusatz', 'adresse', 'ort', 'land', 'type', 'kennzeichen', 'erstzulassung', 'fahrgestellnr', 'motornr', 'uid', 'notiz', 'email', 'anrede'];
const NUR_IM_STAMM = ['notiz', 'email', 'anrede']; // kommen nicht in die Rechnung und damit auch nicht ins PDF
const PERSONENFELDER = ['name', 'zusatz', 'adresse', 'ort', 'land', 'uid', 'notiz', 'email', 'anrede']; // alles, was nicht zum Fahrzeug gehört
const SCHEMA = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
const DATEIEN = {
  '/': ['index.html', 'text/html; charset=utf-8'], '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/rechnungstool.ico': ['rechnungstool.ico', 'image/x-icon'],
};

class Meldung extends Error { constructor(text, status = 400) { super(text); this.status = status; } }

const heute = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const UNBERUEHRT = "json_extract(daten, '$.unberuehrt') IS NOT NULL";
const einfach = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ß/g, 'ss');

function findeBrowser() {
  const pf = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean);
  return [
    ...pf.map((p) => path.join(p, 'Microsoft/Edge/Application/msedge.exe')),
    ...pf.map((p) => path.join(p, 'Google/Chrome/Application/chrome.exe')),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  ].find((p) => fs.existsSync(p));
}

// Der Desktop kann unter Windows auch in OneDrive liegen
function findeDesktop() {
  if (process.platform === 'win32') try {
    const d = execFileSync('powershell.exe', ['-NoProfile', '-Command', "[Console]::OutputEncoding = [Text.Encoding]::UTF8; [Console]::Write([Environment]::GetFolderPath('Desktop'))"], { encoding: 'utf8', timeout: 20000, windowsHide: true }).replace(/^\ufeff/, '').trim();
    if (d && fs.existsSync(d)) return d;
  } catch (e) { console.error(e.message); }
  return path.join(os.homedir(), 'Desktop');
}

// Ordnerauswahl des Betriebssystems; das Programm läuft ja am selben PC wie der Browser. '' = abgebrochen
function waehleOrdner(start) {
  const [programm, argumente] = process.platform === 'win32'
    ? ['powershell.exe', ['-NoProfile', '-STA', '-Command', [
      '[Console]::OutputEncoding = [Text.Encoding]::UTF8', 'Add-Type -AssemblyName System.Windows.Forms',
      '$f = New-Object System.Windows.Forms.Form', '$f.TopMost = $true', // sonst liegt das Fenster hinter dem Browser
      '$d = New-Object System.Windows.Forms.FolderBrowserDialog', "$d.Description = 'Ordner für die Rechnungen auswählen'".replace(/[^\x20-\x7e]/g, (z) => `'+[char]${z.charCodeAt(0)}+'`),
      '$d.SelectedPath = $env:RT_START', "if ($d.ShowDialog($f) -eq 'OK') { [Console]::Write($d.SelectedPath) }"].join('; ')]]
    : ['osascript', ['-e', 'activate', '-e', 'try', '-e', 'POSIX path of (choose folder with prompt "Ordner für die Rechnungen auswählen")', '-e', 'on error number -128', '-e', '""', '-e', 'end try']];
  return new Promise((ok, fehler) => execFile(programm, argumente, { encoding: 'utf8', env: { ...process.env, RT_START: start } }, (e, aus) => {
    if (e) { console.error(e); fehler(new Meldung('Das Auswahlfenster ließ sich nicht öffnen. Bitte den Pfad direkt ins Feld eintragen.', 500)); } else ok(aus.trim());
  }));
}

// Testmodus: arbeitet in daten/test mit einer Kopie des Kundenstamms, die echte Datenbank bleibt unberührt.
const TESTNUMMER = 27001;

function erstelleApp(hauptOrdner, { autoPdf = true, ordnerDialog = waehleOrdner, oeffneMail = M.oeffne, standardAblage = path.join(hauptOrdner, 'rechnungen'), update = erstelleUpdate(), beende = () => process.exit() } = {}) {
  const testOrdner = path.join(hauptOrdner, 'test'), firmenOrdner = path.join(hauptOrdner, 'firma');
  let db, datenOrdner, test, firma;
  fs.mkdirSync(path.join(hauptOrdner, 'sicherungen'), { recursive: true });

  function oeffneDb(ordner) {
    db?.close();
    db = new DatabaseSync(path.join(ordner, 'rechnungen.db'));
    db.exec(SCHEMA);
    const spalten = db.prepare('PRAGMA table_info(rechnungen)').all().map((s) => s.name);
    if (!spalten.includes('bar')) trenneNummernkreise();
    else if (!spalten.includes('korrigiert_id')) db.exec('ALTER TABLE rechnungen ADD COLUMN korrigiert_id INTEGER REFERENCES rechnungen(id)');
    const kundenspalten = db.prepare('PRAGMA table_info(kunden)').all().map((s) => s.name);
    for (const f of ['email', 'anrede']) if (!kundenspalten.includes(f)) db.exec(`ALTER TABLE kunden ADD COLUMN ${f} TEXT NOT NULL DEFAULT ''`);
    // Entwürfe, in die nie etwas eingetragen wurde; die von heute können noch in einem Fenster offen sein
    db.exec(`DELETE FROM rechnungen WHERE nr IS NULL AND ${UNBERUEHRT} AND erstellt_am < date('now', 'localtime')`);
    datenOrdner = ordner; test = ordner === testOrdner;
  }
  // Datenbanken aus der Zeit vor den Barrechnungen: Tabelle neu anlegen, weil nr dort allein eindeutig ist
  function trenneNummernkreise() {
    const spalten = 'id, art, nr, bezug_id, daten, erstellt_am, fertig_am';
    db.exec('PRAGMA foreign_keys = OFF');
    transaktion(() => db.exec(`CREATE TEMP TABLE umzug AS SELECT ${spalten} FROM rechnungen; DROP TABLE rechnungen; ${SCHEMA}
      INSERT INTO rechnungen(${spalten}) SELECT ${spalten} FROM umzug ORDER BY id; DROP TABLE umzug;`));
    db.exec('PRAGMA foreign_keys = ON');
  }
  function oeffneTest() {
    const ziel = path.join(testOrdner, 'rechnungen.db');
    if (!fs.existsSync(ziel)) {
      fs.mkdirSync(testOrdner, { recursive: true });
      oeffneDb(hauptOrdner);
      db.prepare('VACUUM INTO ?').run(ziel);
      oeffneDb(testOrdner);
      db.exec('DELETE FROM rechnungen WHERE nr IS NULL');
      setze('naechsteNr', TESTNUMMER); setze('naechsteNrBar', '');
    } else oeffneDb(testOrdner);
  }
  const loescheTest = () => fs.rmSync(testOrdner, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });

  function sichere() {
    if (test) return;
    const ordner = path.join(datenOrdner, 'sicherungen');
    const ziel = path.join(ordner, `${heute()}.db`);
    if (fs.existsSync(ziel)) return;
    db.prepare('VACUUM INTO ?').run(ziel);
    fs.readdirSync(ordner).filter((f) => /^\d{4}-\d\d-\d\d\.db$/.test(f)).sort().slice(0, -60)
      .forEach((f) => fs.unlinkSync(path.join(ordner, f)));
  }

  // eigener Name, damit die Tagessicherung unberührt bleibt; die letzten fünf reichen
  function sichereVorUpdate() {
    const ordner = path.join(hauptOrdner, 'sicherungen');
    const alt = new DatabaseSync(path.join(hauptOrdner, 'rechnungen.db'));
    const ziel = path.join(ordner, `vor-update-${Date.now()}.db`);
    try { alt.prepare('VACUUM INTO ?').run(ziel); } finally { alt.close(); }
    fs.readdirSync(ordner).filter((f) => f.startsWith('vor-update-')).sort().slice(0, -5).forEach((f) => fs.unlinkSync(path.join(ordner, f)));
  }
  function schliesse() { db.close(); beende(); }

  const transaktion = (fn) => {
    db.exec('BEGIN IMMEDIATE');
    try { const e = fn(); db.exec('COMMIT'); return e; } catch (e) { db.exec('ROLLBACK'); throw e; }
  };

  // --- Einstellungen
  const STANDARD = { naechsteNr: '', naechsteNrBar: '', stundensatz: '', versatzX: '0', versatzY: '0', papier: 'weiss', ablage: '', ordnerNormal: '', ordnerBar: '', jahresordner: '', ...M.STANDARD }; // jahresordner: '' = Jahr der Rechnung, sonst z. B. '27'
  const einstellungen = () => ({ ...STANDARD, ...Object.fromEntries(db.prepare('SELECT name, wert FROM einstellungen').all().map((z) => [z.name, z.wert])) });
  const setze = (name, wert) => db.prepare('INSERT INTO einstellungen(name, wert) VALUES(?, ?) ON CONFLICT(name) DO UPDATE SET wert = excluded.wert').run(name, String(wert));
  const hoechsteNr = (bar) => db.prepare('SELECT max(nr) n FROM rechnungen WHERE bar = ?').get(bar).n ?? 0;
  const hatFertige = () => !!db.prepare('SELECT 1 FROM rechnungen WHERE nr IS NOT NULL').get();
  const eingestellteNr = (bar) => { const e = einstellungen(); return Number(bar ? e.naechsteNrBar || R.ersteBarNummer(Number(e.naechsteNr)) : e.naechsteNr); };

  const pruefeNummer = (wert) => {
    const n = Number(wert);
    if (!Number.isInteger(n) || n < 1) throw new Meldung('Die Rechnungsnummer muss eine ganze Zahl sein.');
    return n;
  };
  const stand = () => ({ ...einstellungen(), naechsteNrBar: String(eingestellteNr(1) || ''), modus: test ? 'test' : 'echt', firma: firma?.name ?? '', version: update.version, ablageStandard: standardAblage, zurueckInTest: !test && !hatFertige(),
    ordnerNormal: path.basename(zielOrdner(heute(), 0)), ordnerBar: path.basename(zielOrdner(heute(), 1)), baum: ordnerbaum(),
    mailStandard: M.STANDARD, mailBeispiel: mailWerte({ art: 'rechnung', nrText: String(eingestellteNr(0) || TESTNUMMER), daten: { datum: heute(), kunde: { name: 'Mustermann Max', type: 'VW Golf', kennzeichen: 'BR-000 MM' } } }, 27480, 'Herr') });
  // für die Einstellungen: welche Ordner es werden und welche es davon schon gibt
  function ordnerbaum() {
    const stufe = (o) => ({ name: path.basename(o), da: fs.existsSync(o) });
    const jj = (n) => String((Number(heute().slice(2, 4)) + n) % 100).padStart(2, '0');
    const name = (j) => O.jahresordner(pdfOrdner(), j);
    const jahre = [...new Set([jj(0), jj(1), ...O.jahreIn(ablageOrdner()), einstellungen().jahresordner].filter(Boolean))].sort().reverse();
    return { wurzel: { pfad: ablageOrdner(), da: fs.existsSync(ablageOrdner()) }, test, jahr: stufe(path.dirname(zielOrdner(heute(), 0))), ordner: [0, 1].map((bar) => stufe(zielOrdner(heute(), bar))),
      beispiele: [jj(0), jj(1)].map((j) => ({ jahr: `20${j}`, name: name(j) })), jahre: jahre.map((j) => ({ jj: j, name: name(j) })) };
  }

  // Test-PDFs im selbst gewählten Ordner: genau die Dateien, die das Tool dort angelegt hat, danach leere Ordner
  function loescheTestPdfs() {
    for (const { datei } of db.prepare('SELECT datei FROM pdfs').all()) {
      fs.rmSync(datei, { force: true });
      try { for (let o = path.dirname(datei); o.split(path.sep).includes('TEST'); o = path.dirname(o)) fs.rmdirSync(o); } catch { /* noch nicht leer */ }
    }
  }

  function wechsleModus({ aktion, naechsteNr }) {
    const mitnehmen = Object.entries(einstellungen()).filter(([n]) => ['stundensatz', 'versatzX', 'versatzY', 'papier', 'ablage', 'ordnerNormal', 'ordnerBar', 'jahresordner', 'mailBetreff', 'mailText'].includes(n));
    if (aktion === 'zuruecksetzen' && test) {
      try { loescheTestPdfs(); db.close(); db = null; loescheTest(); } catch { throw new Meldung('Bitte geöffnete Test-PDFs schließen und noch einmal zurücksetzen.', 409); } finally { oeffneTest(); }
    } else if (aktion === 'echt' && test) {
      const n = pruefeNummer(naechsteNr);
      try { loescheTestPdfs(); } catch { /* ein offenes Test-PDF darf den Umstieg nicht aufhalten */ }
      oeffneDb(hauptOrdner);
      setze('naechsteNr', n); setze('naechsteNrBar', ''); setze('modus', 'echt');
      try { loescheTest(); } catch { /* ein offenes Test-PDF darf den Umstieg nicht aufhalten */ }
      sichere();
    } else if (aktion === 'test' && stand().zurueckInTest) {
      setze('modus', 'test'); oeffneTest();
    } else throw new Meldung('Das ist hier nicht möglich.', 409);
    mitnehmen.forEach(([n, w]) => setze(n, w));
    return stand();
  }

  // --- Firmendaten: liegen bei den Daten, nicht beim Programm
  function ladeFirma() {
    const datei = path.join(firmenOrdner, 'firma.json');
    firma = fs.existsSync(datei) ? JSON.parse(fs.readFileSync(datei, 'utf8')) : null;
  }

  // Ersteinrichtung aus der Datendatei. Im Testmodus auch später möglich, solange es keine echte Rechnung gibt.
  function richteEin(datei) {
    if (!test) throw new Meldung('Das geht nur im Testmodus.', 409);
    let neu;
    try { neu = D.entpacke(datei, KUNDENFELDER); } catch (e) { console.error(e.message); throw new Meldung('Das ist nicht die richtige Datei, oder sie ist beschädigt. Sie endet auf „.rechnungsdaten“.'); }
    oeffneDb(hauptOrdner);
    try {
      if (db.prepare('SELECT 1 FROM rechnungen').get()) throw new Meldung('Es gibt schon echte Rechnungen. Der Kundenstamm wird deshalb nicht ersetzt.', 409);
      const felder = ['nr', ...KUNDENFELDER];
      transaktion(() => {
        db.exec('DELETE FROM kunden');
        const neuerKunde = db.prepare(`INSERT INTO kunden(${felder}) VALUES(${felder.map(() => '?')})`);
        neu.kunden.forEach((k) => neuerKunde.run(...k));
      });
    } finally { oeffneTest(); }
    fs.mkdirSync(firmenOrdner, { recursive: true });
    for (const [name, bild] of Object.entries(neu.bilder)) fs.writeFileSync(path.join(firmenOrdner, name), bild);
    fs.writeFileSync(path.join(firmenOrdner, 'firma.json'), JSON.stringify(neu.firma, null, 2)); // zuletzt: erst damit gilt es als eingerichtet
    ladeFirma();
    return { ...wechsleModus({ aktion: 'zuruecksetzen' }), fahrzeuge: neu.kunden.length };
  }

  function pruefeAblage(ordner) {
    if (ordner) ordner = O.wurzelVon(ordner);
    if (!ordner || path.resolve(ordner) === path.resolve(standardAblage)) return '';
    if (!path.isAbsolute(ordner) || !fs.statSync(ordner, { throwIfNoEntry: false })?.isDirectory()) throw new Meldung('Den Rechnungsordner gibt es nicht. Bitte über „Durchsuchen“ auswählen.');
    try { fs.rmdirSync(fs.mkdtempSync(path.join(ordner, 'rechnungstool-'))); } catch { throw new Meldung('In diesen Rechnungsordner darf nicht gespeichert werden. Bitte einen anderen wählen.'); }
    return path.resolve(ordner);
  }

  function speichereEinstellungen(neu) {
    for (const [f, bar] of [['naechsteNr', 0], ['naechsteNrBar', 1]]) {
      if (neu[f] === undefined) continue;
      const n = pruefeNummer(neu[f]), letzte = hoechsteNr(bar);
      if (!test && n <= letzte) throw new Meldung(`Die Nummer muss höher sein als die letzte ${bar ? 'Barrechnung' : 'Rechnung'} (${R.nummerText(letzte, bar)}).`);
    }
    for (const f of ['versatzX', 'versatzY', 'stundensatz'])
      if (neu[f] !== undefined && Number.isNaN(R.zahl(neu[f]))) throw new Meldung('Bitte eine gültige Zahl eingeben.');
    for (const f of ['versatzX', 'versatzY'])
      if (neu[f] !== undefined && Math.abs(R.zahl(neu[f])) > 15) throw new Meldung('Höchstens 15 mm verschieben.');
    if (neu.papier !== undefined && !['weiss', 'vorgedruckt'].includes(neu.papier)) throw new Meldung('Unbekanntes Papier.');
    if (neu.ablage !== undefined) neu.ablage = pruefeAblage(String(neu.ablage).trim().replace(/^"(.*)"$/, '$1'));
    for (const f of ['ordnerNormal', 'ordnerBar']) if (neu[f] !== undefined) neu[f] = O.erlaubt(neu[f]);
    if (neu.jahresordner !== undefined && !/^(\d\d)?$/.test(neu.jahresordner)) throw new Meldung('Unbekanntes Jahr.');
    for (const f of ['mailBetreff', 'mailText']) {
      if (neu[f] === undefined) continue;
      neu[f] = String(neu[f]).replace(/\r\n/g, '\n').trim() || M.STANDARD[f]; // leer = wieder der Standardtext
      if (f === 'mailBetreff') neu[f] = neu[f].replace(/\s+/g, ' ');
      const falsch = M.unbekannt(neu[f]);
      if (falsch.length) throw new Meldung(`${falsch.join(', ')} kennt das Tool nicht. Bitte die Knöpfe darunter verwenden.`);
    }
    // auch ein nicht eigens eingestellter Name zählt: verglichen werden die Ordner, die sich daraus ergeben
    const [normal, bar] = [0, 1].map((b) => zielOrdner(heute(), b, undefined, undefined, { ...einstellungen(), ...neu }).toLowerCase());
    if ((neu.ordnerNormal !== undefined || neu.ordnerBar !== undefined) && normal === bar) throw new Meldung('Normale Rechnungen und Barrechnungen brauchen verschiedene Ordner.');
    for (const n of Object.keys(STANDARD)) if (neu[n] !== undefined) setze(n, neu[n]);
    return stand();
  }

  // --- Kunden (ein Eintrag = ein Fahrzeug, wie bisher in KFZ.xls)
  const kunde = (id) => db.prepare('SELECT * FROM kunden WHERE id = ?').get(id) ?? (() => { throw new Meldung('Kunde nicht gefunden.', 404); })();

  // Fasst Einträge zu Personen zusammen. Der neueste Eintrag gilt, Lücken füllen die älteren
  function personen() {
    const gruppen = new Map();
    for (const k of db.prepare('SELECT * FROM kunden ORDER BY name COLLATE NOCASE, id DESC').all()) {
      const schluessel = einfach(JSON.stringify([k.name, k.adresse, k.ort]));
      const p = gruppen.get(schluessel) ?? { nr: k.nr, fahrzeuge: [] };
      if (p.nr.includes('-') && !k.nr.includes('-')) p.nr = k.nr; // im alten Stamm haben Zweitfahrzeuge teils Nummern wie 11029-2
      for (const f of PERSONENFELDER) p[f] ||= k[f];
      p.fahrzeuge.push(k);
      gruppen.set(schluessel, p);
    }
    return [...gruppen.values()];
  }
  const vorneZuerst = (liste, wort) => liste.sort((a, b) => einfach(b.name).startsWith(wort) - einfach(a.name).startsWith(wort));

  function sucheKunden(q, zuletzt) {
    const worte = einfach(q).split(/\s+/).filter(Boolean);
    const kompakt = einfach(q).replace(/[^a-z0-9]/g, '');
    const passt = (k) => {
      const text = einfach([k.nr, k.name, k.zusatz, k.adresse, k.ort, k.type, k.kennzeichen, k.fahrgestellnr, k.email].join(' '));
      return worte.every((w) => text.includes(w)) || (kompakt.length > 2 && einfach(k.kennzeichen).replace(/[^a-z0-9]/g, '').includes(kompakt));
    };
    let treffer = personen();
    if (worte.length) {
      treffer = vorneZuerst(treffer.filter((p) => p.fahrzeuge.some(passt)), worte[0]);
      for (const p of treffer) { // das gesuchte Fahrzeug steht vorne
        const gesucht = p.fahrzeuge.filter(passt);
        if (gesucht.length < p.fahrzeuge.length) p.fahrzeuge = [...gesucht.map((k) => ({ ...k, gesucht: true })), ...p.fahrzeuge.filter((k) => !gesucht.includes(k))];
      }
    } else if (zuletzt) {
      const ids = db.prepare(`SELECT json_extract(daten, '$.kunde.id') id FROM rechnungen ORDER BY id DESC LIMIT 200`).all().map((z) => z.id);
      const rang = (p) => { const i = p.fahrzeuge.map((k) => ids.indexOf(k.id)).filter((n) => n >= 0); return i.length ? Math.min(...i) : Infinity; };
      treffer = treffer.map((p) => [rang(p), p]).filter(([r]) => r < Infinity).sort((a, b) => a[0] - b[0]).slice(0, 8).map(([, p]) => p);
    }
    return { anzahl: treffer.length, personen: treffer.slice(0, 60) };
  }

  // Vorschläge beim Anlegen: ohne Fahrzeugdaten
  function suchePersonen(q) {
    const worte = einfach(q).split(/\s+/).filter(Boolean);
    if (!worte.length) return [];
    return vorneZuerst(personen().filter((p) => worte.every((w) => einfach(p.name).includes(w))), worte[0]).slice(0, 8)
      .map((p) => ({ ...p, fahrzeuge: p.fahrzeuge.length }));
  }

  // Bezeichnungen aus fertigen, gültigen Rechnungen mit dem zuletzt verrechneten Preis, häufige zuerst
  function suchePositionen(q) {
    const worte = einfach(q).split(/\s+/).filter(Boolean), gefunden = new Map();
    if (!worte.length) return [];
    for (const z of db.prepare(`SELECT daten FROM rechnungen r WHERE nr IS NOT NULL AND art = 'rechnung'
      AND NOT EXISTS (SELECT 1 FROM rechnungen s WHERE s.bezug_id = r.id) ORDER BY fertig_am DESC, id DESC`).all()) {
      const { datum, positionen } = JSON.parse(z.daten);
      for (const p of positionen) {
        const name = p.text.trim(), schluessel = einfach(name).replace(/\s+/g, ' ');
        if (!name || !worte.every((w) => schluessel.includes(w))) continue;
        const v = gefunden.get(schluessel) ?? { name, preis: '', datum: '', anzahl: 0 };
        v.anzahl++;
        if (!v.preis && p.preis.trim()) { v.preis = p.preis.trim(); v.datum = datum; }
        gefunden.set(schluessel, v);
      }
    }
    return vorneZuerst([...gefunden.values()].sort((a, b) => b.anzahl - a.anzahl), worte[0]).slice(0, 6);
  }

  function speichereKunde(id, neu) {
    const w = Object.fromEntries(KUNDENFELDER.map((f) => [f, String(neu[f] ?? '').trim()]));
    if (!w.name) throw new Meldung('Bitte einen Namen eingeben.');
    w.email = M.adressen(w.email) ?? (() => { throw new Meldung('Die E-Mail-Adresse stimmt nicht. Sie sieht zum Beispiel so aus: name@beispiel.at'); })();
    if (!M.ANREDEN[w.anrede]) w.anrede = '';
    return transaktion(() => {
      if (!id) {
        // weiteres Fahrzeug eines bestehenden Kunden behält dessen Nummer
        const nr = db.prepare('SELECT nr FROM kunden WHERE nr = ?').get(String(neu.nr ?? ''))?.nr
          ?? String((db.prepare('SELECT max(CAST(nr AS INTEGER)) n FROM kunden').get().n ?? 9999) + 1);
        const e = db.prepare(`INSERT INTO kunden(nr, ${KUNDENFELDER}) VALUES(?, ${KUNDENFELDER.map(() => '?')})`).run(nr, ...Object.values(w));
        return kunde(e.lastInsertRowid);
      }
      const alt = kunde(id);
      db.prepare(`UPDATE kunden SET ${KUNDENFELDER.map((f) => `${f} = ?`)} WHERE id = ?`).run(...Object.values(w), id);
      if (neu.auchAndere) // gleiche Person, andere Fahrzeuge: nur die Angaben zur Person nachziehen
        db.prepare('UPDATE kunden SET name = ?, zusatz = ?, adresse = ?, ort = ?, land = ?, uid = ?, email = ?, anrede = ? WHERE name = ? AND adresse = ? AND ort = ?')
          .run(w.name, w.zusatz, w.adresse, w.ort, w.land, w.uid, w.email, w.anrede, alt.name, alt.adresse, alt.ort);
      return kunde(id);
    });
  }

  // --- Rechnungen
  function lade(id) {
    const r = db.prepare('SELECT * FROM rechnungen WHERE id = ?').get(id);
    if (!r) throw new Meldung('Rechnung nicht gefunden.', 404);
    r.daten = JSON.parse(r.daten); r.nrText = R.nummerText(r.nr, r.bar);
    const verweis = (sql, wert) => { const z = wert && db.prepare(sql).get(wert); return z ? { ...z, nrText: R.nummerText(z.nr, z.bar), datum: JSON.parse(z.daten).datum, daten: undefined } : null; };
    r.bezug = verweis('SELECT id, nr, bar, daten FROM rechnungen WHERE id = ?', r.bezug_id);
    r.storno = verweis('SELECT id, nr, bar, daten FROM rechnungen WHERE bezug_id = ?', r.id);
    r.korrigiert = verweis('SELECT id, nr, bar, daten FROM rechnungen WHERE id = ?', r.korrigiert_id);
    return r;
  }
  // E-Mail und Anrede stehen im Kundenstamm; fehlen sie bei diesem Fahrzeug, gelten die eines anderen desselben Kunden
  function kontakt(k) {
    const jetzt = db.prepare('SELECT * FROM kunden WHERE id = ?').get(k?.id ?? null);
    const alle = jetzt ? [jetzt, ...db.prepare('SELECT * FROM kunden WHERE name = ? AND adresse = ? AND ort = ? AND id <> ? ORDER BY id DESC').all(jetzt.name, jetzt.adresse, jetzt.ort, jetzt.id)] : [];
    const erste = (f) => alle.find((z) => z[f])?.[f] ?? '';
    return { email: erste('email'), anrede: erste('anrede') };
  }
  const mailWerte = (r, gesamt, anrede) => ({ Anrede: M.anrede(anrede, r.daten.kunde.name), Art: r.art === 'storno' ? 'Stornorechnung' : 'Rechnung', Nummer: r.nrText, Datum: R.datumText(r.daten.datum), Betrag: R.euro(gesamt),
    Kunde: r.daten.kunde.name, Fahrzeug: [r.daten.kunde.type, r.daten.kunde.kennzeichen].filter(Boolean).join(', '), Firma: firma?.name ?? '' });
  async function sendeMail(id, basis) {
    const r = lade(id), k = kontakt(r.daten.kunde), e = einstellungen();
    if (!r.nr || r.storno) throw new Meldung('Nur fertige, gültige Rechnungen lassen sich per E-Mail senden.', 409);
    if (!k.email) throw new Meldung('Bei diesem Kunden ist noch keine E-Mail-Adresse eingetragen.', 409);
    const { datei } = await pdf(id, basis), werte = mailWerte(r, R.rechne(r.daten, r.art).gesamt, k.anrede);
    try {
      return { an: k.email, weg: await oeffneMail({ an: k.email, betreff: (test ? 'TEST: ' : '') + M.fuelle(e.mailBetreff, werte), text: M.fuelle(e.mailText, werte), pdf: datei }) };
    } catch (f) { console.error(f); throw new Meldung('Die E-Mail ließ sich nicht öffnen. Bitte nachsehen, ob in Outlook ein Fenster auf eine Antwort wartet, und noch einmal versuchen.', 500); }
  }
  const antwort = (id, fenster) => {
    const r = lade(id), bar = r.nr ? r.bar : r.korrigiert?.bar ?? istBar(r.daten), geplanteNr = r.nr ? null : r.korrigiert?.nr ?? geplanteNummer(r.daten.datum, bar);
    r.vorschauNr = R.nummerText(geplanteNr, bar);
    const hinweise = r.nr ? { fehler: [], stellen: [], warnung: [] } : R.pruefe(r.daten), fest = einstellungen().jahresordner, jahr = r.daten.datum.slice(2, 4);
    if (!r.nr && !r.korrigiert && fest && jahr > fest) hinweise.warnung.push(`Diese Rechnung ist aus 20${jahr}, wird aber in „${O.jahresordner(pdfOrdner(), fest)}“ gespeichert. Ändern lässt sich das unter „Einstellungen“.`);
    return { ...r, bar, pdfDatei: [r.nr && db.prepare('SELECT datei FROM pdfs WHERE rechnung_id = ?').get(id)?.datei].find((d) => d && fs.existsSync(d)), geplanteNr, nrText: r.nrText || r.vorschauNr, kontakt: { ...kontakt(r.daten.kunde), text: M.anrede(kontakt(r.daten.kunde).anrede, r.daten.kunde?.name) },
      fassungen: db.prepare('SELECT id, ersetzt_am FROM fassungen WHERE rechnung_id = ? ORDER BY id DESC').all(id), summen: R.rechne(r.daten, r.art), hinweise, html: R.html(r, { firma, briefkopf: true, fenster, test }) };
  };
  const nurEntwurf = (id) => { const r = lade(id); if (r.nr) throw new Meldung('Diese Rechnung ist fertig. Zum Ändern bitte „Korrigieren“ wählen.', 409); return r; };

  const TEXTFELDER = ['datum', 'leistung', 'km', 'arbeitMenge', 'arbeitPreis', 'hinweis'];
  function saeubere(d) {
    const s = Object.fromEntries(TEXTFELDER.map((f) => [f, String(d[f] ?? '').trim()]));
    s.mwst = Number(d.mwst); s.zahlung = d.zahlung === 'bar' ? 'bar' : 'offen';
    s.kunde = d.kunde ? Object.fromEntries(['id', 'nr', ...KUNDENFELDER].filter((f) => !NUR_IM_STAMM.includes(f)).map((f) => [f, d.kunde[f] ?? ''])) : null;
    s.positionen = (Array.isArray(d.positionen) ? d.positionen : []).map((p) => ({ text: String(p.text ?? ''), menge: String(p.menge ?? ''), preis: String(p.preis ?? '') }));
    return s;
  }
  const neu = (daten) => db.prepare("INSERT INTO rechnungen(art, daten) VALUES('rechnung', ?)").run(JSON.stringify(saeubere(daten))).lastInsertRowid;
  // unberuehrt verschwindet mit dem ersten Speichern; bis dahin zeigt die Liste den Entwurf nicht
  const neuerEntwurf = (kundeId) => {
    const id = leererEntwurf(kundeId);
    db.prepare("UPDATE rechnungen SET daten = json_set(daten, '$.unberuehrt', 1) WHERE id = ?").run(id);
    return id;
  };
  const leererEntwurf = (kundeId) => neu({
    datum: heute(), leistung: R.datumText(heute()), mwst: 20, zahlung: 'offen',
    arbeitPreis: einstellungen().stundensatz, kunde: kundeId ? kunde(kundeId) : null, positionen: [],
  });

  const istBar = (daten) => (daten.zahlung === 'bar' ? 1 : 0);
  function geplanteNummer(datum, bar) {
    let n = R.jahresNummer(eingestellteNr(bar), datum || heute(), heute());
    // im Test ist die Nummer frei wählbar, schon verwendete werden übersprungen
    while (test && db.prepare('SELECT 1 FROM rechnungen WHERE nr = ? AND bar = ?').get(n, bar)) n++;
    return n;
  }
  function naechsteNummer(datum, bar) {
    const n = geplanteNummer(datum, bar);
    if (!n) throw new Meldung('Bitte zuerst unter „Einstellungen“ die nächste Rechnungsnummer festlegen.', 409);
    setze(bar ? 'naechsteNrBar' : 'naechsteNr', n + 1);
    return n;
  }

  // Fehler in einer fertigen Rechnung: ein Entwurf mit denselben Daten, der sie beim Fertigstellen ersetzt
  const pruefeKorrigierbar = (r) => {
    if (!r.nr || r.art === 'storno') throw new Meldung('Nur fertige Rechnungen können korrigiert werden.');
    if (r.storno) throw new Meldung('Diese Rechnung ist storniert. Bitte als neue Rechnung kopieren.', 409);
  };
  const korrigiere = (id) => transaktion(() => {
    const r = lade(id);
    pruefeKorrigierbar(r);
    return db.prepare('SELECT id FROM rechnungen WHERE korrigiert_id = ?').get(id)?.id
      ?? db.prepare("INSERT INTO rechnungen(art, korrigiert_id, daten) VALUES('rechnung', ?, ?)").run(id, JSON.stringify(r.daten)).lastInsertRowid;
  });
  function ersetze(ziel, daten) {
    pruefeKorrigierbar(lade(ziel));
    pruefeErreichbar();
    const alt = db.prepare('SELECT datei FROM pdfs WHERE rechnung_id = ?').get(ziel)?.datei;
    try { if (alt) fs.rmSync(alt, { force: true }); } catch { throw new Meldung('Das bisherige PDF ist noch geöffnet. Bitte schließen und noch einmal versuchen.', 409); }
    if (alt) try { fs.rmdirSync(path.dirname(alt)); } catch { /* der Kundenordner enthält noch anderes */ }
    db.prepare('UPDATE rechnungen SET daten = ? WHERE id = ?').run(JSON.stringify(daten), ziel);
  }

  // liefert die fertige Rechnung; bei einer Korrektur ist das die ursprüngliche
  function stelleFertig(id) {
    return transaktion(() => {
      const r = nurEntwurf(id);
      const { fehler } = R.pruefe(r.daten);
      if (fehler.length) throw new Meldung(fehler.join(' '));
      r.daten.positionen = r.daten.positionen.filter((p) => p.text.trim() || p.menge.trim() || p.preis.trim());
      if (r.korrigiert_id) {
        ersetze(r.korrigiert_id, r.daten);
        db.prepare('DELETE FROM rechnungen WHERE id = ?').run(id);
        return r.korrigiert_id;
      }
      const bar = istBar(r.daten);
      db.prepare("UPDATE rechnungen SET nr = ?, bar = ?, daten = ?, fertig_am = datetime('now','localtime') WHERE id = ?").run(naechsteNummer(r.daten.datum, bar), bar, JSON.stringify(r.daten), id);
      return id;
    });
  }

  const storniere = (id) => transaktion(() => {
    const r = lade(id);
    if (!r.nr || r.art === 'storno') throw new Meldung('Nur fertige Rechnungen können storniert werden.');
    if (r.storno) throw new Meldung('Diese Rechnung ist bereits storniert.', 409);
    db.prepare('DELETE FROM rechnungen WHERE korrigiert_id = ?').run(id);
    return db.prepare("INSERT INTO rechnungen(art, nr, bar, bezug_id, daten, fertig_am) VALUES('storno', ?, ?, ?, ?, datetime('now','localtime'))")
      .run(naechsteNummer(heute(), r.bar), r.bar, id, JSON.stringify({ ...r.daten, datum: heute() })).lastInsertRowid;
  });

  const kopiere = (id, zahlung) => { const { daten } = lade(id); return neu({ ...daten, datum: heute(), zahlung: zahlung ?? daten.zahlung }); };

  const liste = () => db.prepare(`SELECT id FROM rechnungen WHERE NOT ${UNBERUEHRT} ORDER BY nr IS NOT NULL, fertig_am DESC, nr DESC, id DESC`).all().map(({ id }) => {
    const r = lade(id);
    return { id, nr: r.nr, nrText: r.nrText, art: r.art, datum: r.daten.datum, kunde: r.daten.kunde, storno: r.storno, bezug: r.bezug, korrigiert: r.korrigiert, summen: R.rechne(r.daten, r.art) };
  });

  function csv() {
    const feld = (v) => { const s = String(v ?? ''); return `"${(/^[=+\-@]/.test(s) && !/^-?[\d.,]+$/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`; };
    const e = (c) => (c / 100).toFixed(2).replace('.', ',');
    const zeilen = [['Re.-Nr.', 'Re.-Dat.', 'Kunden-Nr.', 'Name', 'Material', 'Arbeit', 'Ust.', 'Gesamt', 'Bemerkungen']];
    for (const r of liste().filter((x) => x.nr).reverse())
      zeilen.push([r.nrText, R.datumText(r.datum), r.kunde.nr, r.kunde.name, e(r.summen.material), e(r.summen.arbeit), e(r.summen.mwst), e(r.summen.gesamt),
        r.bezug ? `Storno zu ${r.bezug.nrText}` : r.storno ? `storniert mit ${r.storno.nrText}` : '']);
    return '\ufeff' + zeilen.map((z) => z.map(feld).join(';')).join('\r\n');
  }

  // --- Rechnungsordner
  const ablageOrdner = () => O.wurzelVon(einstellungen().ablage || standardAblage);
  const pdfOrdner = () => path.join(ablageOrdner(), test ? 'TEST' : ''); // Testrechnungen nie zwischen die echten
  // bisher: Jahr, unter dem die Rechnung schon liegt; ein fest gewähltes Jahr verschiebt beim Korrigieren nichts
  const zielOrdner = (datum, bar, kunde, bisher, e = einstellungen()) => O.ziel(pdfOrdner(), { jj: (e.jahresordner && (bisher || e.jahresordner)) || datum.slice(2, 4), bar, kunde }, { eingestellt: bar ? e.ordnerBar : e.ordnerNormal, vorbild: ablageOrdner() });
  function pruefeErreichbar() {
    const ablage = ablageOrdner(); // den Standardordner darf das Tool selbst anlegen, ein gewählter muss da sein
    if (!fs.existsSync(einstellungen().ablage ? ablage : path.dirname(ablage))) throw new Meldung(`Der Rechnungsordner ist nicht erreichbar: ${ablage}`, 500);
  }
  const merkePdf = (id, datei) => db.prepare('INSERT INTO pdfs(rechnung_id, datei) VALUES(?, ?) ON CONFLICT(rechnung_id) DO UPDATE SET datei = excluded.datei').run(id, datei);
  // Was im PDF mitreist. Frühere Fassungen bleiben hier, das PDF bekommt ja der Kunde.
  const pdfDaten = (r) => ({ test, art: r.art, nr: r.nr, bar: r.bar, fertig_am: r.fertig_am, daten: r.daten, bezug: r.bezug && { nr: r.bezug.nr, bar: r.bezug.bar },
    stand: db.prepare('SELECT count(*) n FROM fassungen WHERE rechnung_id = ?').get(r.id).n });

  const gelesen = new Map(); // Datei -> Änderungszeit und Inhalt, damit nicht jedes Mal alles neu gelesen wird
  function liesPdf(datei) {
    const zeit = fs.statSync(datei).mtimeMs, alt = gelesen.get(datei);
    if (alt?.zeit === zeit) return alt.inhalt;
    const inhalt = P.lies(datei);
    gelesen.set(datei, { zeit, inhalt });
    return inhalt;
  }

  // Der Inhalt kommt aus einer Datei und wird daher geprüft wie eine Eingabe
  function ausPdf(x) {
    if (!x || !['rechnung', 'storno'].includes(x.art) || !Number.isInteger(x.nr) || x.nr < 1 || ![0, 1].includes(x.bar)
      || !/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(x.fertig_am) || !x.daten?.kunde || (x.art === 'storno' && !x.bezug)) return null;
    const daten = saeubere(x.daten);
    for (const f of Object.keys(daten.kunde)) daten.kunde[f] = String(daten.kunde[f]);
    return R.pruefe(daten, { ausOrdner: true }).fehler.length ? null : { ...x, daten };
  }

  function uebernimm(x, datei) {
    const suche = (nr, bar) => db.prepare('SELECT * FROM rechnungen WHERE nr = ? AND bar = ?').get(nr, bar);
    const da = suche(x.nr, x.bar);
    if (da) {
      if (da.fertig_am !== x.fertig_am) return 'konflikt';
      const pdf = db.prepare('SELECT datei FROM pdfs WHERE rechnung_id = ?').get(da.id)?.datei; // verschobenes PDF wieder zuordnen
      if (!(pdf && fs.existsSync(pdf)) && db.prepare('SELECT count(*) n FROM fassungen WHERE rechnung_id = ?').get(da.id).n === x.stand) merkePdf(da.id, datei);
      return 'bekannt';
    }
    const bezug = x.art === 'storno' ? suche(Number(x.bezug.nr), Number(x.bezug.bar))?.id : null;
    if (bezug === undefined || (bezug && lade(bezug).storno)) return 'konflikt';
    const k = x.daten.kunde;
    k.id = db.prepare('SELECT id FROM kunden WHERE nr = ? AND name = ? AND type = ? AND kennzeichen = ?').get(k.nr, k.name, k.type, k.kennzeichen)?.id
      ?? Number(db.prepare(`INSERT INTO kunden(nr, ${KUNDENFELDER}) VALUES(?, ${KUNDENFELDER.map(() => '?')})`).run(k.nr, ...KUNDENFELDER.map((f) => k[f] ?? '')).lastInsertRowid);
    const id = db.prepare('INSERT INTO rechnungen(art, nr, bar, bezug_id, daten, erstellt_am, fertig_am) VALUES(?, ?, ?, ?, ?, ?, ?)')
      .run(x.art, x.nr, x.bar, bezug, JSON.stringify(x.daten), x.fertig_am, x.fertig_am).lastInsertRowid;
    merkePdf(id, datei);
    if (eingestellteNr(x.bar) <= x.nr) setze(x.bar ? 'naechsteNrBar' : 'naechsteNr', x.nr + 1);
    return 'neu';
  }

  // Holt Rechnungen, die das Tool geschrieben hat, aber noch nicht (oder nicht mehr) kennt, aus dem Rechnungsordner
  function gleicheAb() {
    const bekannt = new Set();
    for (const { rechnung_id: id, datei } of db.prepare('SELECT rechnung_id, datei FROM pdfs').all()) {
      bekannt.add(datei);
      try { // PDFs aus älteren Versionen bekommen ihre Daten nachgetragen
        if (fs.existsSync(datei) && !liesPdf(datei)) fs.writeFileSync(datei, P.ergaenze(fs.readFileSync(datei), pdfDaten(lade(id))));
      } catch (e) { console.error(datei, e.message); }
    }
    const { ordnerNormal, ordnerBar } = einstellungen(), funde = [];
    const eintraege = (o) => { try { return fs.readdirSync(o, { withFileTypes: true }); } catch { return []; } };
    for (const o of O.suchorte(pdfOrdner(), [ordnerNormal, ordnerBar])) {
      for (const e of eintraege(o)) {
        const datei = path.join(o, e.name);
        if (!e.isFile() || !/\.pdf$/i.test(e.name) || bekannt.has(datei)) continue;
        try { const x = ausPdf(liesPdf(datei)); if (x && x.test === test) funde.push({ x, datei }); } catch (f) { console.error(datei, f.message); }
      }
    }
    // Rechnungen vor ihren Stornos, bei mehreren Fassungen die neueste zuerst
    funde.sort((a, b) => (a.x.art === 'storno') - (b.x.art === 'storno') || b.x.stand - a.x.stand);
    const ergebnis = { neu: 0, konflikte: [] };
    for (const { x, datei } of funde) {
      const e = transaktion(() => uebernimm(x, datei));
      if (e === 'neu') ergebnis.neu++; else if (e === 'konflikt') ergebnis.konflikte.push(path.basename(datei));
    }
    return ergebnis;
  }

  // PDF mit Briefkopf: wird einmal erzeugt und dann unverändert aus dem Archiv geliefert
  async function pdf(id, basis) {
    const r = lade(id);
    if (!r.nr) throw new Meldung('Ein PDF gibt es erst nach dem Fertigstellen.');
    const abgelegt = db.prepare('SELECT datei FROM pdfs WHERE rechnung_id = ?').get(id)?.datei;
    if (abgelegt && fs.existsSync(abgelegt)) return { datei: abgelegt, name: path.basename(abgelegt) };
    pruefeErreichbar();
    const ordner = zielOrdner(r.daten.datum, r.bar, r.daten.kunde.name, abgelegt && O.jahrAus(abgelegt));
    let name = `${test ? 'TEST_' : ''}${r.nr}${r.bar ? '_bar' : ''}${r.art === 'storno' ? '_Storno' : ''}_${r.daten.kunde.name.replace(/[^\p{L}\p{N}]+/gu, '_').slice(0, 40)}.pdf`;
    // eine Datei mit diesem Namen wird nur ersetzt, wenn sie zu dieser Rechnung gehört (Testnummern wiederholen sich)
    for (let i = 2, basisname = name; !test && fs.existsSync(path.join(ordner, name)) && P.lies(path.join(ordner, name))?.fertig_am !== r.fertig_am; i++) name = basisname.replace('.pdf', `_${i}.pdf`);
    const datei = path.join(ordner, name);
    const browser = findeBrowser();
    if (!browser) throw new Meldung('Für das PDF wird Microsoft Edge oder Google Chrome benötigt.', 500);
    fs.mkdirSync(ordner, { recursive: true });
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rechnung-'));
    const roh = path.join(tmp, 'rechnung.pdf');
    try {
      const fertig = () => fs.existsSync(roh) && fs.readFileSync(roh).subarray(-32).includes('%%EOF');
      const problem = await new Promise((ok) => execFile(browser, ['--headless', '--disable-gpu', '--no-first-run', '--no-pdf-header-footer',
        `--user-data-dir=${path.join(tmp, 'profil')}`, `--print-to-pdf=${roh}`, `${basis}/rechnung/${id}/html?briefkopf=1`],
      { timeout: 40000 }, ok));
      // Edge kann sich beenden, bevor ein Unterprozess die Datei fertig geschrieben hat
      for (let i = 0; i < 50 && !fertig(); i++) await new Promise((ok) => setTimeout(ok, 200));
      if (!fertig()) throw new Meldung(`PDF konnte nicht erstellt werden. ${problem?.message ?? ''}`, 500);
      fs.writeFileSync(datei, P.ergaenze(fs.readFileSync(roh), pdfDaten(r)));
    } finally {
      // hält Windows den Ordner noch fest, bleibt nur ein Rest im Temp-Verzeichnis
      try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* unkritisch */ }
    }
    merkePdf(id, datei);
    return { datei, name };
  }

  // Nummer ist schon vergeben: ein PDF-Problem wird gemeldet, macht das Fertigstellen aber nicht rückgängig
  async function mitPdf(id, port, fenster) {
    let pdfFehler = null;
    if (autoPdf) try { await pdf(id, `http://127.0.0.1:${port}`); } catch (e) { console.error(e); pdfFehler = e.message; }
    return { ...antwort(id, fenster), pdfFehler };
  }

  let auswahlOffen = false;
  async function ordnerAuswahl() {
    if (auswahlOffen) throw new Meldung('Das Auswahlfenster ist schon offen, eventuell hinter dem Browser.', 409);
    auswahlOffen = true;
    try { return await ordnerDialog([ablageOrdner(), path.dirname(ablageOrdner()), hauptOrdner].find((o) => fs.existsSync(o))); } finally { auswahlOffen = false; }
  }

  async function bearbeite(req, res) {
    const port = req.socket.localPort;
    const erlaubt = [`127.0.0.1:${port}`, `localhost:${port}`];
    // nur dieser PC und nur unsere eigene Seite
    if (!erlaubt.includes(req.headers.host)) throw new Meldung('Nicht erlaubt.', 403);
    if (req.method !== 'GET' && !erlaubt.some((h) => req.headers.origin === `http://${h}`)) throw new Meldung('Nicht erlaubt.', 403);

    const url = new URL(req.url, `http://${req.headers.host}`);
    const sende = (typ, inhalt, kopf = {}) => { res.writeHead(200, { 'Content-Type': typ, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...kopf }); res.end(inhalt); };
    const json = (o) => sende('application/json; charset=utf-8', JSON.stringify(o));
    let body = {};
    if (req.method !== 'GET') {
      const istDatei = url.pathname === '/api/einrichten', teile = [];
      let laenge = 0;
      for await (const t of req) { teile.push(t); if ((laenge += t.length) > (istDatei ? 30e6 : 1e6)) throw new Meldung('Zu viele Daten.', 413); }
      const roh = Buffer.concat(teile);
      try { body = istDatei ? roh : laenge ? JSON.parse(roh.toString('utf8')) : {}; } catch { throw new Meldung('Ungültige Daten.'); }
    }
    const fenster = url.searchParams.get('fenster') === '1';
    const [, bereich, , aktion] = url.pathname.replace(/^\/api/, '').split('/');
    const id = Number(url.pathname.replace(/^\/api/, '').split('/')[2]) || null;
    const weg = `${req.method} ${url.pathname.startsWith('/api/') ? 'api/' : ''}${bereich}${id ? '/:id' : ''}${aktion ? `/${aktion}` : ''}`;

    if (req.method === 'GET' && DATEIEN[url.pathname]) {
      const [datei, typ] = DATEIEN[url.pathname];
      return sende(typ, fs.readFileSync(path.join(__dirname, 'public', datei)));
    }
    if (req.method === 'GET' && D.BILDER.includes(url.pathname.slice(1)) && firma) return sende('image/png', fs.readFileSync(path.join(firmenOrdner, url.pathname.slice(1))));
    switch (weg) {
      case 'GET api/version': return json({ version: update.version });
      case 'GET api/update': return json(await update.suche(url.searchParams.get('jetzt') === '1'));
      case 'POST api/update': {
        await update.lade();
        sichereVorUpdate(); update.installiere(); // das Setup beendet dieses Programm über api/beenden und startet das neue
        return json({ ok: true });
      }
      case 'POST api/beenden': res.on('finish', schliesse); return json({ ok: true });
      case 'POST api/einrichten': return json(richteEin(body));
      case 'GET api/einstellungen': return json(stand());
      case 'POST api/ordner': return json({ ordner: await ordnerAuswahl() });
      case 'POST api/modus': wechsleModus(body); gleicheAb(); return json(stand());
      case 'PUT api/einstellungen': speichereEinstellungen(body); if (['ablage', 'ordnerNormal', 'ordnerBar'].some((f) => body[f] !== undefined)) gleicheAb(); return json(stand());
      case 'GET api/kunden': return json(sucheKunden(url.searchParams.get('q') || '', url.searchParams.get('zuletzt') === '1'));
      case 'GET api/personen': return json(suchePersonen(url.searchParams.get('q') || ''));
      case 'GET api/anrede': return json({ text: M.anrede(url.searchParams.get('art'), url.searchParams.get('name')) });
      case 'GET api/positionen': return json(suchePositionen(url.searchParams.get('q') || ''));
      case 'POST api/kunden': return json(speichereKunde(null, body));
      case 'PUT api/kunden/:id': return json(speichereKunde(id, body));
      case 'GET api/kunden/:id': { const k = kunde(id); return json({ ...k, ...kontakt(k), andere: db.prepare('SELECT count(*) n FROM kunden WHERE name = ? AND adresse = ? AND ort = ? AND id <> ?').get(k.name, k.adresse, k.ort, id).n }); }
      case 'GET api/rechnungen': return json(liste());
      case 'POST api/rechnungen': return json(antwort(neuerEntwurf(body.kundeId), fenster));
      case 'GET api/rechnungen/:id': return json(antwort(id, fenster));
      case 'POST api/abgleich': return json(gleicheAb());
      case 'PUT api/rechnungen/:id': { const alt = nurEntwurf(id); if (alt.korrigiert_id) body.zahlung = alt.daten.zahlung; } db.prepare('UPDATE rechnungen SET daten = ? WHERE id = ?').run(JSON.stringify(saeubere(body)), id); return json(antwort(id, fenster));
      case 'DELETE api/rechnungen/:id': nurEntwurf(id); db.prepare('DELETE FROM rechnungen WHERE id = ?').run(id); return json({ ok: true });
      case 'POST api/rechnungen/:id/fertig': return json(await mitPdf(stelleFertig(id), port, fenster));
      case 'POST api/rechnungen/:id/korrektur': return json({ id: korrigiere(id) });
      case 'POST api/rechnungen/:id/storno': return json(await mitPdf(storniere(id), port, fenster));
      case 'POST api/rechnungen/:id/mail': return json(await sendeMail(id, `http://127.0.0.1:${port}`));
      case 'POST api/rechnungen/:id/kopie': return json(antwort(kopiere(id, body.zahlung), fenster));
      case 'GET rechnung/:id/html': {
        const e = einstellungen(), druck = url.searchParams.get('druck') === '1'; // Druck: Kundenrechnung in Farbe und Ablageblatt in Schwarzweiß
        const r = lade(id), alt = Number(url.searchParams.get('fassung'));
        if (alt) r.daten = JSON.parse(db.prepare('SELECT daten FROM fassungen WHERE id = ? AND rechnung_id = ?').get(alt, id)?.daten ?? (() => { throw new Meldung('Fassung nicht gefunden.', 404); })());
        return sende('text/html; charset=utf-8', R.html(r, { firma, test, ueberholt: !!alt, ablage: druck, briefkopf: druck ? e.papier === 'weiss' : url.searchParams.get('briefkopf') === '1', versatzX: R.zahl(e.versatzX), versatzY: R.zahl(e.versatzY) }));
      }
      case 'GET rechnung/:id/pdf': {
        const { datei, name } = await pdf(id, `http://127.0.0.1:${port}`);
        return sende('application/pdf', fs.readFileSync(datei), { 'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(name)}` });
      }
      case 'GET rechnungen.csv': return sende('text/csv; charset=utf-8', csv(), { 'Content-Disposition': `attachment; filename="${test ? 'TEST_' : ''}Rechnungen_${heute()}.csv"` });
      default: throw new Meldung('Nicht gefunden.', 404);
    }
  }

  const server = http.createServer((req, res) => bearbeite(req, res).catch((e) => {
    if (!e.status) console.error(e);
    res.writeHead(e.status || 500, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ fehler: e.status ? e.message : 'Unerwarteter Fehler. Details stehen in der Datei protokoll.txt im Datenordner.' }));
  }));

  // Start: Testmodus, bis bewusst umgeschaltet wurde (oder schon echte Rechnungen vorhanden sind)
  ladeFirma();
  oeffneDb(hauptOrdner);
  if ((einstellungen().modus ?? (hatFertige() ? 'echt' : 'test')) === 'test') oeffneTest();
  return { server, sichere, version: update.version, get db() { return db; } };
}

function oeffne(url) {
  if (process.env.KEIN_BROWSER) return;
  const browser = process.platform === 'win32' && findeBrowser();
  // eigenes Fenster ohne Adresszeile; losgelöst, sonst schließt Windows es, sobald sich dieses Programm beendet (z. B. beim Aktualisieren)
  if (browser) spawn(browser, [`--app=${url}`], { detached: true, stdio: 'ignore' }).on('error', (e) => console.error(e.message)).unref();
  else if (process.platform === 'win32') execFile('cmd', ['/c', 'start', '', url]);
  else if (process.platform === 'darwin') execFile('open', [url]);
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 4717;
  const url = `http://127.0.0.1:${port}`;
  const app = erstelleApp(process.env.DATEN || path.join(__dirname, 'daten'), { standardAblage: process.env.ABLAGE || path.join(findeDesktop(), 'Firma') });
  app.server.on('error', (e) => {
    if (e.code !== 'EADDRINUSE') throw e;
    console.log('Das Rechnungstool läuft bereits.'); oeffne(url); setTimeout(() => process.exit(), 1000);
  });
  app.server.listen(port, '127.0.0.1', () => {
    app.sichere(); setInterval(app.sichere, 3600e3).unref();
    console.log(`Rechnungstool ${app.version} läuft: ${url}`); oeffne(url);
  });
}

module.exports = { erstelleApp };
