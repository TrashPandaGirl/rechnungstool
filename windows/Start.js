// Startet das Rechnungstool ohne sichtbares Fenster (Windows Script Host, JScript).
// Nur ASCII, Umlaute als \u: der Script Host liest die Datei sonst falsch.
// "still": nach einem Update, das Fenster des Tools ist dann schon offen.
var shell = new ActiveXObject("WScript.Shell");
var fso = new ActiveXObject("Scripting.FileSystemObject");
var programm = fso.GetParentFolderName(WScript.ScriptFullName);
var daten = shell.ExpandEnvironmentStrings("%LOCALAPPDATA%") + "\\Rechnungstool-Daten";
var protokoll = daten + "\\protokoll.txt";
var umgebung = shell.Environment("Process");

if (!fso.FolderExists(daten)) fso.CreateFolder(daten);
try { if (fso.FileExists(protokoll) && fso.GetFile(protokoll).Size > 1000000) fso.DeleteFile(protokoll); } catch (e) {}
umgebung("DATEN") = daten;
if (WScript.Arguments.length && WScript.Arguments(0) === "still") umgebung("KEIN_BROWSER") = "1";
shell.CurrentDirectory = programm;
function laeuft() {
  try {
    var h = new ActiveXObject("WinHttp.WinHttpRequest.5.1");
    h.SetProxy(1);
    h.SetTimeouts(1000, 1000, 2000, 2000);
    h.Open("GET", "http://127.0.0.1:4717/api/version", false);
    h.Send();
    return h.Status === 200;
  } catch (e) { return false; }
}
// Laeuft das Tool schon, haelt es das Protokoll gesperrt. Der zweite Start oeffnet dann nur ein neues Fenster.
var ziel = laeuft() ? "nul" : '"' + protokoll + '"';
shell.Run('cmd.exe /d /s /c ""' + programm + '\\node\\node.exe" --disable-warning=ExperimentalWarning server.js >> ' + ziel + ' 2>&1"', 0, false);

var ok = false;
for (var i = 0; i < 40 && !ok; i++) { WScript.Sleep(750); ok = laeuft(); }
if (!ok) shell.Popup("Das Rechnungstool ist nicht gestartet.\n\nBitte den PC neu starten und es noch einmal versuchen. Deine Daten sind nicht betroffen.\n\nHilft das nicht, bitte diese Meldung fotografieren.\n" + protokoll, 0, "Rechnungstool", 48);
