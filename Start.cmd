@echo off
title Rechnungstool
cd /d "%~dp0"
if not exist "server.js" goto entpacken
set "NODE=node"
if exist "node\node.exe" set "NODE=%~dp0node\node.exe"
"%NODE%" -e "require('node:sqlite')" >nul 2>&1
if errorlevel 1 goto nodefehlt
"%NODE%" --disable-warning=ExperimentalWarning server.js
if errorlevel 1 pause
exit /b

:entpacken
echo Bitte zuerst die ZIP-Datei entpacken: Rechtsklick, "Alle extrahieren".
echo Danach Start.cmd im entpackten Ordner starten.
pause
exit /b

:nodefehlt
echo Es fehlt noch Node.js, oder die Version ist zu alt.
echo Bitte von https://nodejs.org die LTS-Version installieren
echo und danach Start.cmd noch einmal starten.
pause
exit /b
