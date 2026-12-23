@echo off
setlocal EnableExtensions EnableDelayedExpansion

rem One-line branch setting. A command-line argument overrides this.
set "BRANCH=cursor/same-line-hover-8e02"
set "PORT=8765"
set "URL=http://127.0.0.1:8765/"
set "LAUNCHER_NAME=Test Locally.bat"
set "TEMP_LAUNCHER=%TEMP%\fit-to-csv-Test-Locally.bat"

rem Relaunch from TEMP so git checkout cannot delete this running script.
if /I "%~1"=="--from-temp" goto :from_temp

set "REPO=%~dp0"
if "%REPO:~-1%"=="\" set "REPO=%REPO:~0,-1%"
copy /Y "%~f0" "%TEMP_LAUNCHER%" >nul
if errorlevel 1 (
  echo Could not copy the launcher to a temporary folder.
  goto :fail_here
)
if "%~1"=="" (
  "%TEMP_LAUNCHER%" --from-temp "%REPO%"
) else (
  "%TEMP_LAUNCHER%" --from-temp "%REPO%" %*
)
exit /b %ERRORLEVEL%

:from_temp
shift
set "REPO=%~1"
if "%REPO%"=="" (
  echo Could not find the repository folder.
  goto :fail
)
shift
if not "%~1"=="" set "BRANCH=%~1"
cd /d "%REPO%"
if errorlevel 1 (
  echo Could not open the repository folder:
  echo   %REPO%
  goto :fail
)

echo.
echo FIT to CSV local test
echo Repository: %REPO%
echo Branch:     %BRANCH%
echo URL:        %URL%
echo.

where git >nul 2>&1
if errorlevel 1 (
  echo Git is not installed, or it is not on PATH.
  echo Install Git from https://git-scm.com/download/win and run this file again.
  goto :fail
)

where node >nul 2>&1
if errorlevel 1 (
  echo Node.js is not installed, or it is not on PATH.
  echo Install Node.js from https://nodejs.org/ and run this file again.
  goto :fail
)

if not exist "%REPO%\.git" (
  echo This folder is not a Git clone. Clone the repository once, then run this file from that folder.
  goto :fail
)

git rev-parse --is-inside-work-tree >nul 2>&1
if errorlevel 1 (
  echo Git could not read this repository.
  goto :fail
)

rem Refuse to overwrite local edits to tracked files.
git update-index --refresh >nul 2>&1
git diff-index --quiet HEAD --
if errorlevel 1 (
  echo This clone has local changes to tracked files.
  echo Commit, stash, or discard them, then run this file again.
  git status --short
  goto :fail
)

rem An untracked copy of this launcher can block checkout. Keep the TEMP copy.
git ls-files --error-unmatch -- "%LAUNCHER_NAME%" >nul 2>&1
if errorlevel 1 (
  if exist "%LAUNCHER_NAME%" del /F /Q "%LAUNCHER_NAME%" >nul 2>&1
)

echo Fetching the latest code from origin...
git fetch --prune origin
if errorlevel 1 (
  echo Could not fetch from origin. Check the network connection and Git remotes.
  goto :fail
)

git rev-parse --verify --quiet "origin/%BRANCH%" >nul
if errorlevel 1 (
  if /I "%BRANCH%"=="cursor/same-line-hover-8e02" (
    echo Branch cursor/same-line-hover-8e02 is not on origin.
    echo Testing main instead. To test another branch, pass its name or edit the BRANCH line in this file.
    set "BRANCH=main"
    git rev-parse --verify --quiet "origin/main" >nul
    if errorlevel 1 (
      echo origin/main was not found.
      goto :fail
    )
  ) else (
    echo Branch "%BRANCH%" was not found on origin.
    echo Use a branch name that exists on origin, for example:
    echo   "Test Locally.bat" main
    goto :fail
  )
)

git show-ref --verify --quiet "refs/heads/%BRANCH%"
if not errorlevel 1 (
  git merge-base --is-ancestor "%BRANCH%" "origin/%BRANCH%"
  if errorlevel 1 (
    echo Local branch %BRANCH% has commits that are not on origin.
    echo Push or rename those commits, then run this file again.
    goto :fail
  )
)

echo Checking out %BRANCH%...
git checkout -B "%BRANCH%" "origin/%BRANCH%"
if errorlevel 1 (
  echo Could not check out %BRANCH%.
  goto :fail
)

rem Keep this launcher available after checking out a branch that does not contain it.
if not exist "%LAUNCHER_NAME%" (
  copy /Y "%TEMP_LAUNCHER%" "%REPO%\%LAUNCHER_NAME%" >nul
)

if not exist "%REPO%\scripts\serve.mjs" (
  echo scripts\serve.mjs is missing on branch %BRANCH%.
  goto :fail
)

echo Checking port %PORT%...
call :free_port
if errorlevel 1 goto :fail

echo Starting the local server...
start "FIT to CSV server" /D "%REPO%" cmd /k "node scripts\serve.mjs"

set /a TRIES=0
:wait_server
set /a TRIES+=1
call :server_ready
if not errorlevel 1 goto :server_up
if !TRIES! GEQ 20 (
  echo The server did not start on %URL%
  echo Look at the "FIT to CSV server" window for the error.
  goto :fail
)
timeout /t 1 /nobreak >nul
goto :wait_server

:server_up
echo Opening %URL%
start "" "%URL%"
echo.
echo Serving branch %BRANCH% at %URL%
echo Close the "FIT to CSV server" window to stop the server.
echo.
pause
exit /b 0

:server_ready
where curl.exe >nul 2>&1
if not errorlevel 1 (
  curl.exe -s -o nul -m 1 "%URL%" >nul 2>&1
  exit /b %ERRORLEVEL%
)
powershell -NoProfile -Command "try { $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 1 '%URL%'; if ($r.StatusCode -ge 200) { exit 0 } else { exit 1 } } catch { exit 1 }"
exit /b %ERRORLEVEL%

:free_port
set "PORT_BUSY="
for /f "tokens=5" %%P in ('netstat -ano ^| findstr /C:":%PORT%" ^| findstr /I "LISTENING"') do (
  if not "%%P"=="0" (
    set "PORT_BUSY=1"
    echo Port %PORT% is already in use by PID %%P. Stopping that process.
    taskkill /PID %%P /F >nul 2>&1
    if errorlevel 1 (
      netstat -ano | findstr /C:":%PORT%" | findstr /I "LISTENING" >nul
      if not errorlevel 1 (
        echo Could not stop PID %%P on port %PORT%.
        echo Close the program using that port, or run this file as Administrator, then try again.
        exit /b 1
      )
    )
  )
)
if defined PORT_BUSY (
  timeout /t 1 /nobreak >nul
  netstat -ano | findstr /C:":%PORT%" | findstr /I "LISTENING" >nul
  if not errorlevel 1 (
    echo Port %PORT% is still in use after trying to stop the old process.
    echo Close the program using that port, then run this file again.
    exit /b 1
  )
  echo Stopped the old process on port %PORT%.
)
exit /b 0

:fail
echo.
pause
exit /b 1

:fail_here
echo.
pause
exit /b 1
