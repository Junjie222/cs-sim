@echo off
setlocal
set "ELECTRON_RUN_AS_NODE="
pushd "%~dp0" || exit /b 1

rem A checkout with its tools installed runs the working copy, so this always matches the source.
rem The packaged release below is the fallback for a folder without them.
set "electron=node_modules\electron\dist\electron.exe"
if not exist "%electron%" goto release
rem Rebuilding the cursor guard fails while another window still has it open; the existing one is fine then.
node tools\build-cursor-guard.cjs >nul 2>&1
if not exist "build\cursor-guard\StrafeCursorGuard.exe" goto failed
call npm.cmd run --silent build
if errorlevel 1 goto failed
start "" "%electron%" .
if errorlevel 1 goto failed
goto done

:release
if exist "release\Play cs-sim.lnk" (
    start "" "release\Play cs-sim.lnk"
    if not errorlevel 1 goto done
)
set "app=release\win-unpacked\cs-sim.exe"
if not exist "%app%" goto failed
if not exist "release\win-unpacked\resources\app.asar" goto failed
start "" "%app%"
if errorlevel 1 goto failed

:done
popd
exit /b 0

:failed
echo Could not start cs-sim. Check the error above.
pause
popd
exit /b 1
