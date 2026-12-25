// E-Mail an den Kunden: Text ausfüllen und als fertigen Entwurf in Outlook öffnen. Verschickt wird sie erst dort, von Hand.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { execFile } = require('node:child_process');

const NEUTRAL = 'Sehr geehrte Damen und Herren';
const ANREDEN = { __proto__: null, Herr: 'Sehr geehrter Herr', Frau: 'Sehr geehrte Frau', Familie: 'Sehr geehrte Familie' };
const FELDER = ['Anrede', 'Art', 'Nummer', 'Datum', 'Betrag', 'Kunde', 'Fahrzeug', 'Firma'];
const STANDARD = {
  mailBetreff: '{Art} {Nummer} – {Firma}',
  mailText: '{Anrede},\n\nim Anhang finden Sie die {Art} {Nummer} vom {Datum} über € {Betrag}.\n\nVielen Dank für Ihren Auftrag.\n\nFreundliche Grüße\n{Firma}',
};

const istTitel = (w) => /^(dr|mag|ing|prof|dipl)\.|^dipl\.?-ing|^(Dr|Mag|Ing|DI|Prof)$/i.test(w) && !/^di$/.test(w) && w !== 'Di';
const VORSATZ = /^(von|van|vom|zu|zum|zur|de|den|der|del|della|di|la|le|el|al|ter|ten)$/i;

/** Der Kundenstamm schreibt „Nachname Vorname“, auch mit Titel davor oder dahinter */
function anrede(art, name) {
  if (!ANREDEN[art]) return NEUTRAL;
  const [vorBeistrich, ...danach] = String(name ?? '').split(',');
  const worte = (s) => s.trim().split(/\s+/).filter(Boolean);
  const titel = [...worte(vorBeistrich), ...danach.flatMap(worte)].filter(istTitel), rest = worte(vorBeistrich).filter((w) => !istTitel(w));
  const ende = danach.some((s) => worte(s).some((w) => !istTitel(w))) ? rest.length : rest.findIndex((w) => !VORSATZ.test(w)) + 1; // „Huber, Max“: alles vor dem Beistrich
  const nachname = rest.slice(0, ende || rest.length).map((w) => (w.length > 2 && w === w.toUpperCase() ? w.toLowerCase().replace(/(^|-)\p{L}/gu, (z) => z.toUpperCase()) : w));
  return nachname.length ? [ANREDEN[art], ...(art === 'Familie' ? [] : titel), ...nachname].join(' ') : NEUTRAL;
}

const PLATZHALTER = /\{([^{}\n]*)\}/g;
const feldname = (n) => FELDER.find((f) => f.toLowerCase() === n.trim().toLowerCase());
const fuelle = (vorlage, werte) => vorlage.replace(PLATZHALTER, (alles, n) => (feldname(n) ? werte[feldname(n)] : alles));
const unbekannt = (vorlage) => [...vorlage.matchAll(PLATZHALTER)].filter(([, n]) => !feldname(n)).map(([alles]) => alles);

/** '' oder eine bzw. mehrere Adressen, einheitlich mit Strichpunkt getrennt; null = ungültig */
function adressen(text) {
  const alle = String(text ?? '').split(/[;,]/).map((a) => a.trim()).filter(Boolean);
  return alle.every((a) => /^[^\s@<>"():\\]+@[^\s@<>"():\\]+\.[^\s@<>"():\\.]+$/.test(a)) ? alle.join('; ') : null;
}

const html = (text) => text.split(/\r?\n/).map((z) => `<p class=MsoNormal>${z.trim() ? z.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`) : '&nbsp;'}</p>`).join('');

// Entwurf als Datei (X-Unsent), für Programme ohne Schnittstelle wie das neue Outlook
function eml({ an, von, betreff, text, pdf }) {
  const kopf = (s) => (s.match(/.{1,14}/gsu) ?? []).map((t) => `=?UTF-8?B?${Buffer.from(t).toString('base64')}?=`).join('\r\n ');
  const block = (b) => Buffer.from(b).toString('base64').replace(/.{76}/g, '$&\r\n');
  const name = path.basename(pdf), grenze = 'rechnungstool-teil';
  return [...(von ? [`From: ${von}`] : []), `To: ${an.replaceAll(';', ',')}`, `Subject: ${kopf(betreff)}`, 'X-Unsent: 1', 'MIME-Version: 1.0', `Content-Type: multipart/mixed; boundary="${grenze}"`, '',
    `--${grenze}`, 'Content-Type: text/html; charset=utf-8', 'Content-Transfer-Encoding: base64', '', block(`<html><body>${html(text)}</body></html>`),
    `--${grenze}`, `Content-Type: application/pdf; name="${kopf(name)}"`, 'Content-Transfer-Encoding: base64',
    `Content-Disposition: attachment; filename*=UTF-8''${encodeURIComponent(name)}`, '', block(fs.readFileSync(pdf)), `--${grenze}--`, ''].join('\r\n');
}

// Klassisches Outlook. Zuerst anzeigen, dann den Text davorsetzen: so bleibt die eigene Signatur darunter stehen.
// Der Absender kommt vor dem Anzeigen, damit Outlook die Signatur dieses Kontos nimmt. Ohne ihn wählt Outlook selbst, je nach offenem Postfach.
const OUTLOOK = [
  "$ErrorActionPreference = 'Stop'",
  "if ((Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Office\\16.0\\Outlook\\Preferences' -ErrorAction SilentlyContinue).UseNewOutlook -eq 1) { throw 'Neues Outlook' }",
  '$d = Get-Content -Raw -Encoding UTF8 -LiteralPath $env:RT_MAIL | ConvertFrom-Json',
  '$o = New-Object -ComObject Outlook.Application; $m = $o.CreateItem(0)',
  // InvokeMember, weil PowerShell das Konto mit einer einfachen Zuweisung nicht immer übergeben kann
  "if ($d.von) { try { foreach ($k in $o.Session.Accounts) { if ($k.SmtpAddress -eq $d.von) { [void]$m.GetType().InvokeMember('SendUsingAccount', 'SetProperty', $null, $m, $k); break } } } catch { } }",
  '$m.To = $d.an; $m.Subject = $d.betreff; [void]$m.Attachments.Add($d.pdf); $m.Display()',
  'try { if ($m.BodyFormat -eq 1) { $m.Body = $d.text + [Environment]::NewLine + $m.Body } else { $h = [string]$m.HTMLBody; $b = [regex]::Match($h, \'(?i)<body[^>]*>\'); $m.HTMLBody = $h.Insert($b.Index + $b.Length, $d.html) } } catch { $m.Body = $d.text }',
  'try { $f = $m.GetInspector; $f.Activate(); [void](New-Object -ComObject WScript.Shell).AppActivate($f.Caption) } catch { }',
  "$ist = ''; try { $ist = $m.SendUsingAccount.SmtpAddress } catch { }; if ($d.von -and $ist -ne $d.von) { Write-Output 'ANDERES KONTO' }",
].join('; ');

/** mail: { an, von, betreff, text, pdf }. Liefert 'outlook', 'konto' (in Outlook offen, aber nicht mit dem Absender „von“) oder 'datei' */
async function oeffne(mail) {
  const ordner = path.join(os.tmpdir(), 'rechnungstool-mail');
  fs.rmSync(ordner, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); fs.mkdirSync(ordner, { recursive: true });
  let gesagt = '';
  const starte = (programm, argumente, optionen) => new Promise((ok) => execFile(programm, argumente, { windowsHide: true, ...optionen }, (fehler, ausgabe) => { gesagt = ausgabe; ok(fehler); }));
  if (process.platform === 'win32') {
    const daten = path.join(ordner, 'mail.json');
    fs.writeFileSync(daten, JSON.stringify({ ...mail, text: mail.text.replace(/\r?\n/g, '\r\n'), html: html(mail.text) }));
    const e = await starte('powershell.exe', ['-NoProfile', '-Command', OUTLOOK], { timeout: 60000, env: { ...process.env, RT_MAIL: daten } });
    fs.rmSync(daten, { force: true });
    if (!e) return /ANDERES KONTO/.test(gesagt) ? 'konto' : 'outlook';
    console.error('Outlook:', e.message.split('\n').slice(1).join(' ').slice(0, 500));
    if (e.killed) throw new Error('Outlook antwortet nicht');
  }
  const datei = path.join(ordner, 'E-Mail.eml');
  fs.writeFileSync(datei, eml(mail));
  const e = await (process.platform === 'win32' ? starte('rundll32.exe', ['url.dll,FileProtocolHandler', datei]) : starte('open', [datei]));
  if (e) throw e;
  return 'datei';
}

module.exports = { anrede, fuelle, unbekannt, adressen, eml, html, oeffne, FELDER, STANDARD, ANREDEN };
