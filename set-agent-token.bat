@echo off
REM Reads the WhatsApp agent token from your clipboard and saves it to
REM apps\sierra-estates-realty\.env.local as WHATSAPP_AGENT_TOKEN.
REM The token is never printed and never written anywhere else.
REM Steps: 1) open the vault copy link and press copy  2) double-click this file.
cd /d "%~dp0"
set "ENVFILE=apps\sierra-estates-realty\.env.local"
powershell -NoProfile -Command ^
  "$t=(Get-Clipboard -Raw).Trim();" ^
  "if($t -notmatch '^[A-Za-z0-9]{32,}$'){Write-Host 'Clipboard does not hold the token. Copy it from the vault link first.' -ForegroundColor Red; exit 1};" ^
  "$f='%ENVFILE%';" ^
  "$keep=@(); if(Test-Path $f){$keep=Get-Content $f | Where-Object {$_ -notmatch '^WHATSAPP_AGENT_TOKEN='}};" ^
  "$keep + ('WHATSAPP_AGENT_TOKEN='+$t) | Set-Content -Encoding UTF8 $f;" ^
  "Set-Clipboard -Value ' ';" ^
  "Write-Host 'Saved WHATSAPP_AGENT_TOKEN to' $f -ForegroundColor Green"
if errorlevel 1 (pause & exit /b 1)
echo Restart the app so it picks up the new value.
pause
