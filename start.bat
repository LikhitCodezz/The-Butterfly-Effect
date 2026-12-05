@echo off
setlocal
cd /d "%~dp0"

if not exist ".venv\Scripts\python.exe" (
    echo.
    echo   Creating the local Python environment ^(first run only^)...
    python -m venv .venv
    if errorlevel 1 goto :python_missing
    ".venv\Scripts\python.exe" -m pip install --upgrade pip >nul
    ".venv\Scripts\python.exe" -m pip install -r requirements.txt
    if errorlevel 1 goto :install_failed
)

".venv\Scripts\python.exe" run.py %*
if errorlevel 1 goto :run_failed
exit /b 0

:python_missing
echo.
echo   Python was not found. Install Python 3.11 or newer from
echo   https://www.python.org/downloads/ and make sure "Add python.exe to PATH"
echo   is checked during installation.
echo.
pause
exit /b 1

:install_failed
echo.
echo   Installing dependencies failed. Check your internet connection for the
echo   first run, then try again. The application itself runs fully offline
echo   after installation.
echo.
pause
exit /b 1

:run_failed
echo.
echo   The application exited with an error. The message above explains why.
echo.
pause
exit /b 1
