; Installationsprogramm (Inno Setup 6). Baut: ISCC /DVersion=1.2.3 windows\setup.iss
; Installiert nur für den angemeldeten Benutzer, ohne Administratorrechte.
; Kunden und Rechnungen liegen getrennt in %LOCALAPPDATA%\Rechnungstool-Daten und werden hier nie angefasst.
#ifndef Version
  #error Version fehlt
#endif

[Setup]
AppId={{6E0B1B0C-6B0B-4B59-9C55-6A3A4E5C27A1}
AppName=Rechnungstool
AppVersion={#Version}
AppPublisher=Rechnungstool
VersionInfoVersion={#Version}
DefaultDirName={localappdata}\Programs\Rechnungstool
DisableDirPage=yes
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
CloseApplications=no
WizardStyle=modern
SetupIconFile=..\public\rechnungstool.ico
UninstallDisplayIcon={app}\public\rechnungstool.ico
OutputDir=..\ausgabe
OutputBaseFilename=Rechnungstool-Setup

[Languages]
Name: "de"; MessagesFile: "compiler:Languages\German.isl"

[InstallDelete]
Type: filesandordirs; Name: "{app}\public"

[Files]
Source: "..\*.js"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\programm.json"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\schema.sql"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\public\*"; DestDir: "{app}\public"; Flags: ignoreversion
Source: "Start.js"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\ausgabe\node\node.exe"; DestDir: "{app}\node"; Flags: ignoreversion

[Icons]
Name: "{autodesktop}\Rechnungstool"; Filename: "{sys}\wscript.exe"; Parameters: """{app}\Start.js"""; WorkingDir: "{app}"; IconFilename: "{app}\public\rechnungstool.ico"
Name: "{autoprograms}\Rechnungstool"; Filename: "{sys}\wscript.exe"; Parameters: """{app}\Start.js"""; WorkingDir: "{app}"; IconFilename: "{app}\public\rechnungstool.ico"

[Run]
Filename: "{sys}\wscript.exe"; Parameters: """{app}\Start.js"""; Flags: nowait; Check: not WizardSilent
Filename: "{sys}\wscript.exe"; Parameters: """{app}\Start.js"" still"; Flags: nowait; Check: WizardSilent

[Code]
function Antwortet(Methode, Pfad: String): Boolean;
var
  H: Variant;
begin
  Result := False;
  try
    H := CreateOleObject('WinHttp.WinHttpRequest.5.1');
    H.SetProxy(1);
    H.SetTimeouts(1000, 1000, 3000, 3000);
    H.Open(Methode, 'http://127.0.0.1:4717' + Pfad, False);
    H.SetRequestHeader('Origin', 'http://127.0.0.1:4717');
    H.Send('');
    Result := True;
  except
  end;
end;

{ Laufendes Rechnungstool sauber beenden, sonst sind seine Dateien gesperrt }
function Beendet: Boolean;
var
  I: Integer;
begin
  Result := not Antwortet('GET', '/api/version');
  if Result then Exit;
  Antwortet('POST', '/api/beenden');
  for I := 1 to 20 do
  begin
    Sleep(500);
    if not Antwortet('GET', '/api/version') then
    begin
      Sleep(1000);
      Result := True;
      Exit;
    end;
  end;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  Result := '';
  if not Beendet then
    Result := 'Das Rechnungstool ist noch offen. Bitte alle Fenster davon schließen, auch das schwarze der alten Version, und danach noch einmal auf „Installieren“ klicken.';
end;

function InitializeUninstall: Boolean;
begin
  Result := Beendet;
  if not Result then
    MsgBox('Bitte zuerst alle Fenster des Rechnungstools schließen.', mbInformation, MB_OK);
end;
