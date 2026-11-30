@echo off
setlocal
set "ELECTRON_RUN_AS_NODE="
pushd "%~dp0" || exit /b 1
if exist "release\Play cs-sim.lnk" (
    start "" "release\Play cs-sim.lnk"
    if not errorlevel 1 goto done
)
set "app=release\win-unpacked\cs-sim.exe"
if not exist "%app%" goto source
if not exist "release\win-unpacked\resources\app.asar" goto source
start "" "%app%"
if errorlevel 1 goto failed
goto done

:source
call npm.cmd start
if errorlevel 1 goto failed

:done
popd
exit /b 0

:failed
echo Could not start cs-sim. Check the error above.
pause
popd
exit /b 1
