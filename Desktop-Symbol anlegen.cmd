@echo off
title Desktop-Symbol anlegen
if not exist "%~dp0server.js" goto entpacken
set "RT_ORDNER=%~dp0"
powershell.exe -NoProfile -Command "$ErrorActionPreference = 'Stop'; $s = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path ([Environment]::GetFolderPath('Desktop')) 'Rechnungstool.lnk')); $s.TargetPath = Join-Path $env:RT_ORDNER 'Start.cmd'; $s.WorkingDirectory = $env:RT_ORDNER; $s.IconLocation = (Join-Path $env:RT_ORDNER 'public\rechnungstool.ico') + ',0'; $s.Save()"
if errorlevel 1 goto fehler
echo Fertig: "Rechnungstool" liegt jetzt auf dem Desktop.
echo Wird der Ordner spaeter verschoben, diese Datei einfach noch einmal starten.
pause
exit /b

:entpacken
echo Bitte zuerst die ZIP-Datei entpacken: Rechtsklick, "Alle extrahieren".
pause
exit /b

:fehler
echo Das Symbol konnte nicht angelegt werden. Bitte die Meldung oben fotografieren.
pause
exit /b
