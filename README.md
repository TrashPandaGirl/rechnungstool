# Rechnungstool

Rechnungen für eine KFZ-Werkstatt. Läuft nur auf dem eigenen PC (Windows 11), Kunden und Rechnungen bleiben dort. Ins Internet geht nur die Frage nach einer neuen Version.
Dieses Projekt enthält nur das Programm. Firmendaten, Logos und Kundenstamm kommen beim ersten Start aus einer eigenen Datei (`*.rechnungsdaten`).

## Aufbau
- `server.js`, `rechnung.js` (Rechenweg und Rechnungsbild), `ordner.js` (Ablage), `pdfdaten.js`, `datendatei.js`, `update.js`, `public/`: das Programm. Node.js, keine Zusatzpakete
- `windows/`: Setup (Inno Setup), Start ohne schwarzes Fenster, Prüfung auf Windows
- `docs/`: Website mit Download und Anleitung. Die Bilder darin macht `node werkzeug/bilder.js` mit erfundenen Daten neu
- `werkzeug/`: Excel-Import, Datendatei erstellen, Veröffentlichen

## Entwickeln
`node server.js` oder `Start.command`, Tests mit `node --test`. Die Daten liegen dabei in `daten/`, das nie ins Projekt kommt.

## Neue Version veröffentlichen
- Einmalig: `node werkzeug/veroeffentlichen.js einrichten NAME/PROJEKT` erzeugt den Signaturschlüssel in `~/.config/rechnungstool/` (bitte sichern, ohne ihn gibt es keine Updates mehr) und trägt die Adressen ein. Auf GitHub unter „Pages“ den Ordner `docs` wählen.
- `node werkzeug/veroeffentlichen.js pruefen` listet, was öffentlich wird, und sucht darin nach Firmen- und Kundendaten.
- `node werkzeug/veroeffentlichen.js 1.0.1 "Neu: ..."` prüft, lässt GitHub das Setup bauen und auf Windows durchspielen, signiert es und veröffentlicht. Schlägt etwas fehl, wird nichts veröffentlicht.

Das Tool sieht beim Öffnen und danach alle paar Stunden nach. Beim Klick auf „Jetzt aktualisieren“ sichert es die Datenbank, prüft Signatur und Prüfsumme und startet das Setup unsichtbar im Hintergrund.

## Daten am PC
- `%LOCALAPPDATA%\Programs\Rechnungstool`: Programm, wird bei jeder Version ersetzt
- `%LOCALAPPDATA%\Rechnungstool-Daten`: `rechnungen.db`, `firma/`, `sicherungen/` (eine pro Tag, die letzten 60, dazu fünf vor Updates), `protokoll.txt` für die Fehlersuche. Bleibt auch beim Deinstallieren
- `Desktop\Firma\BuchhaltungJJ\Rechnungen\KUNDE` bzw. `Rechnungen bar`: PDFs mit Briefkopf. Unter „Einstellungen“ änderbar; diesen Ordner eigens sichern

Wiederherstellen: `POST /api/beenden` oder PC neu starten, `rechnungen.db` samt `-wal` und `-shm` weglegen, eine Sicherung als `rechnungen.db` hineinkopieren.

## Korrigieren
Eine Korrektur behält die Rechnungsnummer und ersetzt das PDF; frühere Fassungen bleiben in der Datenbank und sind bei der Rechnung verlinkt.
Jedes PDF enthält am Dateiende seine Rechnungsdaten (`pdfdaten.js`). Beim Öffnen der Liste übernimmt das Tool daraus unbekannte Rechnungen, samt Kunde und nächster Nummer.

## Testmodus
Das Tool startet im Testmodus und arbeitet in `test/` mit einer Kopie des Kundenstamms. „Echtbetrieb starten“ fragt nach der ersten Rechnungsnummer. Im Schema JJNNN (z. B. 27001) springt die erste Rechnung eines neuen Jahres selbst auf JJ001, Barrechnungen zählen eigens (27001/bar).

## Kundenstamm neu aus Excel
Solange es keine echten Rechnungen gibt: `python werkzeug/kunden_import.py ../KFZ.xls --ersetzen` (braucht `pip install xlrd`), dann `node werkzeug/datendatei_erstellen.js`. Die neue Datei am PC im Testmodus unter „Einstellungen“, „Neue Datendatei einlesen“ auswählen.
