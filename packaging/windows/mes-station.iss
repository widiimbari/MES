#ifndef StageDir
  #error Tentukan StageDir untuk binary rilis.
#endif
#ifndef ReleaseDir
  #error Tentukan ReleaseDir untuk installer.
#endif
[Setup]
AppId={{57388BAE-8D9D-4AE3-A84C-1DE744DA7FA6}
AppName=Hexing MES Station Simulator
AppVersion=0.1.0
AppPublisher=Hexing MES
DefaultDirName={localappdata}\Programs\Hexing MES Simulator
DefaultGroupName=Hexing MES Simulator
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
UninstallDisplayIcon={app}\mes-station.exe
OutputDir={#ReleaseDir}
OutputBaseFilename=Hexing-MES-Station-Simulator-0.1.0-x64-Setup
WizardStyle=modern
Compression=lzma2/fast
SolidCompression=yes
CloseApplications=yes
RestartApplications=no
CreateUninstallRegKey=not IsolatedTest
UsePreviousAppDir=no
DisableProgramGroupPage=yes
[Files]
Source: "{#StageDir}\mes-station.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#StageDir}\mes-engine.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#StageDir}\mes-api.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#StageDir}\*.dll"; DestDir: "{app}"; Flags: ignoreversion skipifsourcedoesntexist
Source: "{#StageDir}\portal\*"; DestDir: "{app}\portal"; Flags: ignoreversion recursesubdirs createallsubdirs
[Tasks]
Name: desktopicon; Description: "Buat shortcut MES Station di desktop"; Flags: unchecked
[Icons]
Name: "{group}\MES Station"; Filename: "{app}\mes-station.exe"; Check: not IsolatedTest
Name: "{userdesktop}\MES Station Simulator"; Filename: "{app}\mes-station.exe"; Tasks: desktopicon
[Run]
Filename: "{app}\mes-station.exe"; Description: "Buka MES Station Simulator"; Flags: postinstall nowait skipifsilent unchecked
[Code]
function IsolatedTest: Boolean;
begin
  Result := ExpandConstant('{param:MESTest|0}') = '1';
end;

