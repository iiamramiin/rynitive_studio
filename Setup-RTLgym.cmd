@echo off
setlocal EnableExtensions DisableDelayedExpansion
title Rynitive Studio - RTLGym worker setup
cd /d "%~dp0" || exit /b 1
echo This setup builds the local RTLGym worker and checks LED blinker, custom RTL and popcount16.
echo It requires Python 3.11+, Docker Desktop in Linux mode and internet access for the build.
echo It never signs in to ChatGPT or calls a model.
if exist ".check\node-v24.24.0-win-x64\node.exe" set "PATH=%CD%\.check\node-v24.24.0-win-x64;%PATH%"
if not exist "node_modules\tsx\" (
  echo Run Start-Rynitive-Studio.cmd from the source folder to set up the Studio dependencies first.
  goto failed
)
python -B -c "import sys; sys.exit(0 if sys.version_info >= (3,11) else 1)" || goto failed
python -B worker\build.py
if "%ERRORLEVEL%"=="2" goto mismatch
if errorlevel 1 goto failed
node.exe --import tsx scripts\pilot.ts || goto failed
echo Worker checks passed. In Studio choose Configure, Project and task, Verification,
echo RTLGym LED blinker, Save workflow, then Pilot and Run pilot.
pause
exit /b 0
:mismatch
pause
exit /b 2
:failed
echo Worker setup did not complete. See the error above and README.md.
echo Demo is still available. No fallback or plan request was made.
pause
exit /b 1
