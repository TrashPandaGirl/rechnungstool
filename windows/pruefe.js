// Prüft das fertige Setup so, wie es am PC verwendet wird. Aufruf: node windows/pruefe.js Rechnungstool-Setup.exe
// Ohne Setup läuft nur der Teil im Tool, gegen ein frisch gestartetes Tool ohne Daten.
// Achtung: installiert und deinstalliert wirklich, daher nur auf einem Wegwerf-PC (GitHub) verwenden.
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { execFileSync, spawn } = require('node:child_process');
const D = require('../datendatei.js');

const setup = process.argv[2] && path.resolve(process.argv[2]);
const basis = `http://127.0.0.1:${process.env.PORT || 4717}`;
const lokal = process.env.LOCALAPPDATA || '';
const programm = path.join(lokal, 'Programs', 'Rechnungstool'), daten = path.join(lokal, 'Rechnungstool-Daten');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

const schritt = (text) => console.log(`- ${text}`);
async function api(methode, pfad, d) {
  const a = await fetch(`${basis}/api/${pfad}`, { method: methode, headers: { origin: basis }, body: Buffer.isBuffer(d) ? d : d && JSON.stringify(d) });
  const e = await a.json(); assert.ok(a.ok, `${pfad}: ${e.fehler}`); return e;
}
async function warteAuf(was, pruefung, sekunden = 60) {
  for (const ende = Date.now() + sekunden * 1000; Date.now() < ende; await new Promise((ok) => setTimeout(ok, 500))) if (await pruefung()) return;
  throw new Error(`Nicht eingetreten: ${was}`);
}
const laeuft = () => fetch(`${basis}/api/version`).then((a) => a.ok, () => false);
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));
const ps = (befehl) => execFileSync('powershell.exe', ['-NoProfile', '-Command', befehl], { encoding: 'utf8' }).trim();
// Bildschirmfoto nach ausgabe\bilder, zum Nachsehen bei Fehlern
function bild(name) {
  const ordner = path.join(__dirname, '..', 'ausgabe', 'bilder'); fs.mkdirSync(ordner, { recursive: true });
  try {
    ps(`Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b = [Windows.Forms.Screen]::PrimaryScreen.Bounds; $i = New-Object Drawing.Bitmap $b.Width,$b.Height; [Drawing.Graphics]::FromImage($i).CopyFromScreen(0,0,0,0,$i.Size); $i.Save('${path.join(ordner, `${name}.png`)}')`);
  } catch (e) { console.log(`Kein Bild „${name}“: ${e.message.split('\n')[0]}`); }
}
// Auf dem Test-PC gibt es kein Outlook. Dieser Ersatz bietet dieselben Befehle an und schreibt auf, was ankommt.
const NET = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319';
const OUTLOOK = `using System; using System.IO; using System.Runtime.InteropServices;
[assembly: ComVisible(false)]
[ComVisible(true), Guid("3B0E3C52-7B0F-4F0C-9C52-0F6B5D1C0A11"), ProgId("Outlook.Application"), ClassInterface(ClassInterfaceType.AutoDual)] public class Anwendung { public Anwendung Session { get { return this; } } public Konto[] Accounts { get { return new[] { new Konto("werkstatt@example.org"), new Konto("office@example.org") }; } } public Nachricht CreateItem(int art) { return new Nachricht(); } }
[ComVisible(true), Guid("3B0E3C52-7B0F-4F0C-9C52-0F6B5D1C0A14"), ClassInterface(ClassInterfaceType.AutoDual)] public class Konto { string a; public Konto() { } public Konto(string adresse) { a = adresse; } public string SmtpAddress { get { return a; } } }
[ComVisible(true), Guid("3B0E3C52-7B0F-4F0C-9C52-0F6B5D1C0A12"), ClassInterface(ClassInterfaceType.AutoDual)] public class Anhaenge { public string Datei = ""; public object Add(string datei) { if (!File.Exists(datei)) throw new Exception("fehlt"); Datei = datei; return this; } }
[ComVisible(true), Guid("3B0E3C52-7B0F-4F0C-9C52-0F6B5D1C0A13"), ClassInterface(ClassInterfaceType.AutoDual)] public class Nachricht {
  string html = ""; Konto konto = new Konto("werkstatt@example.org"); public Konto SendUsingAccount { get { return konto; } set { konto = value; } } Anhaenge a = new Anhaenge(); public string To { get; set; } public string Subject { get; set; } public string Body { get; set; } public int BodyFormat { get { return 2; } }
  public Anhaenge Attachments { get { return a; } } public Nachricht GetInspector { get { return this; } } public string Caption { get { return Subject; } } public void Activate() { }
  public void Display() { html = "<html><body lang=DE><p>Signatur " + konto.SmtpAddress + "</p></body></html>"; }
  public string HTMLBody { get { return html; } set { html = value; File.WriteAllText(Environment.GetEnvironmentVariable("PUBLIC") + "\\\\mail.txt", string.Join("\\n", new[] { To, Subject, a.Datei, html })); } } }`;
const installiere = () => execFileSync(setup, ['/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART'], { stdio: 'ignore' });

(async () => {
  if (setup) {
    schritt('Installationsfenster');
    const fenster = spawn(setup, [], { stdio: 'ignore' }); await pause(5000); bild('setup');
    execFileSync('taskkill', ['/PID', String(fenster.pid), '/T', '/F'], { stdio: 'ignore' });
    schritt('Installieren'); installiere(); await warteAuf('Tool startet nach der Installation', laeuft);
  }

  schritt('Einrichten');
  assert.equal((await api('GET', 'einstellungen')).firma, '');
  await api('POST', 'einrichten', D.packe({ firma: { name: 'Muster KFZ', iban: 'AT00', email: 'Office@example.org' }, bilder: Object.fromEntries(D.BILDER.map((b) => [b, PNG])), kunden: [{ nr: '1', name: 'Jörg Müller', type: 'Golf' }] }));

  schritt('Rechnung mit PDF');
  const kunde = (await api('GET', 'kunden?q=muller')).personen[0].fahrzeuge[0];
  const r = await api('POST', 'rechnungen', { kundeId: kunde.id });
  await api('PUT', `rechnungen/${r.id}`, { ...r.daten, positionen: [{ text: 'Öl', menge: '1', preis: '10' }] });
  const fertig = await api('POST', `rechnungen/${r.id}/fertig`);
  assert.equal(fertig.pdfFehler, null);
  const pdf = await fetch(`${basis}/rechnung/${r.id}/pdf`);
  assert.equal(pdf.headers.get('content-type'), 'application/pdf'); assert.ok((await pdf.arrayBuffer()).byteLength > 5000);
  if (!setup) return;

  const fensterOffen = () => ps("(Get-Process msedge,chrome -ErrorAction SilentlyContinue).MainWindowTitle -join '|'").includes('Muster KFZ');
  schritt('Symbol am Desktop öffnet ein sichtbares Fenster');
  const symbol = ps("Join-Path ([Environment]::GetFolderPath('Desktop')) 'Rechnungstool.lnk'");
  assert.ok(fs.existsSync(symbol));
  ps(`Start-Process '${symbol}'`);
  try { await warteAuf('Fenster des Tools', fensterOffen, 30); }
  catch (e) {
    console.log(ps("Get-Process | Where-Object MainWindowTitle | Format-Table Name,MainWindowTitle -AutoSize | Out-String -Width 200"));
    console.log(ps("Get-CimInstance Win32_Process | Where-Object { $_.Name -match 'msedge|node|cmd|wscript' -and $_.CommandLine -notmatch '--type=' } | ForEach-Object CommandLine | Out-String -Width 400"));
    throw e;
  } finally { bild('tool'); }

  schritt('E-Mail in Outlook (Ersatz) mit Empfänger, Betreff, Text und PDF');
  await api('PUT', `kunden/${kunde.id}`, { ...kunde, email: 'joerg@example.org', anrede: 'Herr' });
  const cs = path.join(process.env.PUBLIC, 'outlook.cs'), dll = path.join(process.env.PUBLIC, 'outlook.dll'), post = path.join(process.env.PUBLIC, 'mail.txt');
  fs.writeFileSync(cs, OUTLOOK); execFileSync(`${NET}\\csc.exe`, ['/nologo', '/target:library', `/out:${dll}`, cs], { stdio: 'inherit' });
  execFileSync(`${NET}\\RegAsm.exe`, [dll, '/codebase', '/nologo', '/silent'], { stdio: 'ignore' });
  assert.equal((await api('POST', `rechnungen/${r.id}/mail`)).weg, 'outlook');
  const [an, betreff, anhang, text] = fs.readFileSync(post, 'utf8').split('\n');
  assert.equal(an, 'joerg@example.org'); assert.equal(betreff, 'TEST: Rechnung 27001 – Muster KFZ'); assert.match(anhang, /TEST_27001_Jörg_Müller\.pdf$/);
  assert.match(text, /^<html><body lang=DE><p class=MsoNormal>Sehr geehrter Herr Jörg,<\/p>.*€ 12,00.*Freundliche Grüße.*<p>Signatur office@example\.org<\/p><\/body>/); // Konto schon vor dem Anzeigen gesetzt
  const M = require('../mail.js');
  assert.equal(await M.oeffne({ an: 'a@example.org', von: 'fehlt@example.org', betreff: 'x', text: 'x', pdf: cs }), 'konto');
  execFileSync(`${NET}\\RegAsm.exe`, [dll, '/unregister', '/nologo', '/silent'], { stdio: 'ignore' });

  schritt('E-Mail als Datei, wenn sich Outlook nicht steuern lässt');
  assert.equal((await api('POST', `rechnungen/${r.id}/mail`)).weg, 'datei');
  assert.ok(fs.statSync(path.join(require('node:os').tmpdir(), 'rechnungstool-mail', 'E-Mail.eml')).size > 5000);
  await pause(3000); bild('mail'); try { execFileSync('taskkill', ['/IM', 'OpenWith.exe', '/F'], { stdio: 'ignore' }); } catch { /* es war keines offen */ }

  schritt('Zweites Mal installieren, wie beim Aktualisieren');
  installiere(); await warteAuf('Tool startet nach dem Aktualisieren', laeuft);
  assert.equal((await api('GET', 'einstellungen')).firma, 'Muster KFZ');
  assert.equal((await api('GET', `rechnungen/${r.id}`)).nr, fertig.nr);
  assert.ok(fensterOffen(), 'Das Fenster muss beim Aktualisieren offen bleiben');

  schritt('Deinstallieren, die Daten bleiben');
  execFileSync(path.join(programm, 'unins000.exe'), ['/VERYSILENT', '/SUPPRESSMSGBOXES'], { stdio: 'ignore' });
  await warteAuf('Programm ist weg', () => !fs.existsSync(path.join(programm, 'server.js')));
  assert.equal(await laeuft(), false);
  assert.ok(fs.existsSync(path.join(daten, 'rechnungen.db')) && fs.existsSync(path.join(daten, 'firma', 'firma.json')));
})().then(() => console.log('Alles in Ordnung.'), (e) => { console.error(e); process.exitCode = 1; });
