@echo off
cd /d "%~dp0"
title Sierra Estates - Git Push to GitHub
echo ==============================================================================
echo       SIERRA ESTATES — SYNC & PUSH ALL UPDATES TO GITHUB
echo ==============================================================================
echo.

echo [1/5] Syncing latest remote state...
git pull --rebase origin main
echo.

echo [2/5] Staging changes, then pruning runtime output and session material...
git add -A
git reset -q -- ":(glob)**/logs/**" "qr.png" "qr_*.png" "whatsapp_qr*.png" "*.log" ":(glob)**/whatsapp-auth/**" ".env" "*.pem" "*.key" "*.p12" "*.pfx"
echo.

echo [2b/5] Refusing to commit secrets, session material or runtime output...
git diff --cached --name-only > "%TEMP%\sierra-staged.txt"
findstr /I /R /C:"qr.*\.png" /C:"whatsapp_qr" /C:"/logs/" /C:"whatsapp-auth" /C:"\.env$" /C:"\.pem$" /C:"\.key$" /C:"\.p12$" /C:"\.pfx$" "%TEMP%\sierra-staged.txt" > "%TEMP%\sierra-blocked.txt"
if not errorlevel 1 (
  echo.
  echo BLOCKED - staged paths that must never be committed:
  type "%TEMP%\sierra-blocked.txt"
  echo.
  echo Nothing was committed and nothing was pushed. Unstage those paths, then run this again.
  del "%TEMP%\sierra-staged.txt" "%TEMP%\sierra-blocked.txt" >nul 2>&1
  pause
  exit /b 1
)
del "%TEMP%\sierra-staged.txt" "%TEMP%\sierra-blocked.txt" >nul 2>&1
echo.

echo [3/5] Inspecting staged changes...
echo ------------------------------------------------------------------------------
git status --short
echo ------------------------------------------------------------------------------
echo.

echo [4/5] Committing changes...
git commit -m "feat(whatsapp-bot): add 4-line concurrent Baileys listener with n8n webhook relay"
echo.

echo [5/5] Pushing to GitHub (origin/main)...
git push origin main
echo.

if %ERRORLEVEL% EQU 0 (
  echo ==============================================================================
  echo  SUCCESS: All updates pushed to GitHub successfully!
  echo  Repo: https://github.com/afawzy886619888866-cloud/Sierra-Estates
  echo ==============================================================================
) else (
  echo ==============================================================================
  echo  NOTE: If nothing was committed, your branch is already up-to-date.
  echo ==============================================================================
)
echo.
pause
