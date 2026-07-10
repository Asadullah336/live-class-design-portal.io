@echo off
setlocal
cd /d "%~dp0"

if not exist node_modules (
  echo Installing required packages...
  npm.cmd install
)

powershell -NoProfile -Command "$desktop = [Environment]::GetFolderPath('Desktop'); $shortcut = Join-Path $desktop 'Inventory Management System.lnk'; $ws = New-Object -ComObject WScript.Shell; $s = $ws.CreateShortcut($shortcut); $s.TargetPath = '%~dp0start-server.bat'; $s.WorkingDirectory = '%~dp0'; $s.IconLocation = 'shell32.dll, 95'; $s.Save()"

powershell -NoProfile -Command "$tcp = New-Object System.Net.Sockets.TcpClient; try { $tcp.Connect('127.0.0.1', 3000); $tcp.Close(); Write-Output 'running' } catch { Write-Output 'stopped' }" > temp_server_status.txt
set /p SERVER_STATUS=<temp_server_status.txt
if /I "%SERVER_STATUS%" EQU "stopped" (
  start "Inventory Server" cmd /k "node server.js"
)

del temp_server_status.txt 2>nul
start "Inventory App" http://localhost:3000
exit
