@echo off
REM ==========================================================================
REM  Sierra Estates - start the local agent runner (task pickup)
REM
REM  Double-click this file. It starts the runner, which asks the site once a
REM  minute for a task that was handed to the agent, works it, and reports the
REM  result back. Leave the window open while you want the agent available.
REM
REM  First time only: put LOCAL_HEARTBEAT_KEY in scripts\local\.env.bridge
REM  (get the value from the vault link). Nothing is printed to this window
REM  that could leak it.
REM ==========================================================================
title Sierra Estates - Agent Runner
cd /d "%~dp0"

if not exist "scripts\local\.env.bridge" (
  echo.
  echo [!] scripts\local\.env.bridge is missing.
  echo     Create it with one line:
  echo         LOCAL_HEARTBEAT_KEY=the value from the vault link
  echo.
  pause
  exit /b 1
)

where node >nul 2>nul
if errorlevel 1 (
  echo [!] Node.js is not on PATH. Install Node 20 or newer, then run this again.
  pause
  exit /b 1
)

REM The executor: the repo's own narrow OpenClaw executor. It answers one task
REM with the Gemini API key already on this machine, or a local Ollama, and
REM refuses to invent an answer when neither is available.
if not defined AGENT_EXEC_COMMAND (
  set "AGENT_EXEC_COMMAND=node"
  set "AGENT_EXEC_ARGS=scripts\local\openclaw-exec.mjs"
)

echo Checking the model backend before claiming any task...
node scripts\local\openclaw-exec.mjs --check
if errorlevel 1 (
  echo.
  echo [!] No model backend. Add GEMINI_API_KEY=... to scripts\local\.env.bridge
  echo     ^(the same key the site uses^) or start a local Ollama, then run this again.
  echo     Nothing has been claimed, so no task will show up as failed.
  echo.
  pause
  exit /b 1
)

echo.
node scripts\local\agent-runner.mjs --dry
echo.
echo Starting the runner. Press Ctrl+C to stop.
echo.
node scripts\local\agent-runner.mjs
pause
