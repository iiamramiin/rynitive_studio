@echo off
setlocal EnableExtensions DisableDelayedExpansion
title Rynitive Studio
cd /d "%~dp0" || exit /b 1
set "app=release\Rynitive Studio 0.4.0"
echo Rynitive Studio - Windows x64
echo Keep this window open while Studio builds.
echo.
echo [1/3] Checking Node.js...
node.exe -e "const [major,minor]=process.versions.node.split('.').map(Number); process.exit(process.arch==='x64' && major===24 && minor>=16 ? 0 : 1)" >nul 2>&1
if not errorlevel 1 (
    where.exe npm.cmd >nul 2>&1
    if not errorlevel 1 goto dependencies
)

rem Use a project-local Node distribution without changing the system installation.
set "runtime=node-v24.24.0-win-x64"
set "archive=.check\%runtime%.zip"
if exist ".check\%runtime%\npm.cmd" if exist ".check\%runtime%\node.exe" goto localnode
if not exist ".check\" mkdir ".check" || goto failed
echo Downloading the portable Node.js runtime from nodejs.org...
curl.exe --fail --location --proto "=https" --retry 2 --connect-timeout 15 --output "%archive%" "https://nodejs.org/download/release/v24.24.0/%runtime%.zip"
if errorlevel 1 goto failed
certutil.exe -hashfile "%archive%" SHA256 | findstr.exe /i /x "97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc" >nul
if errorlevel 1 (
    echo Node.js download checksum mismatch. Setup stopped before extraction.
    goto failed
)
if not exist ".check\unpack\" mkdir ".check\unpack" || goto failed
tar.exe -xf "%archive%" -C ".check\unpack"
if errorlevel 1 goto failed
move ".check\unpack\%runtime%" ".check\%runtime%" >nul || goto failed
del /q "%archive%"

:localnode
set "PATH=%CD%\.check\%runtime%;%PATH%"
node.exe --version || goto failed

:dependencies
rem An existing portable app can predate the current workflow and journal format.
if exist "%app%\" if exist "node_modules\.bin\tsc.cmd" if exist "node_modules\esbuild\package.json" goto source
echo [2/3] Installing the versions in package-lock.json...
call npm.cmd ci --include=dev --include=optional --ignore-scripts --no-audit --no-fund
if errorlevel 1 goto failed
if exist "%app%\" goto source
echo [3/3] Building Rynitive Studio and downloading Electron...
call npm.cmd run package:win
if errorlevel 1 goto failed
goto launch

:source
echo Building current source. Existing portable builds stay unchanged.
call npm.cmd run build
if errorlevel 1 goto failed
if not exist "node_modules\electron\dist\electron.exe" (
    node.exe "node_modules\electron\install.js"
    if errorlevel 1 goto failed
)
if not exist "node_modules\electron\dist\electron.exe" goto failed
start "" "%CD%\node_modules\electron\dist\electron.exe" "%CD%"
if errorlevel 1 goto failed
exit /b 0

:launch
if not exist "%app%\resources\app\dist\console-host.cjs" goto incomplete
if not exist "%app%\resources\app\vendor\node-pty\build\Release\conpty.node" goto incomplete
if not exist "%app%\Rynitive Studio.exe" goto incomplete
if not exist "%app%\resources\app\dist\main.cjs" goto incomplete
if not exist "%app%\resources\codex\bin\codex.exe" goto incomplete
echo Opening Rynitive Studio. Select Counter lab, then Run demo.
start "" "%CD%\%app%\Rynitive Studio.exe"
if errorlevel 1 goto failed
exit /b 0

:incomplete
echo The existing release appears incomplete. Close the app and move
echo the "release\Rynitive Studio" folder aside before retrying.
:failed
echo.
echo Rynitive Studio could not start. See the error above.
echo First-time setup needs access to nodejs.org, npm and GitHub.
pause
exit /b 1
