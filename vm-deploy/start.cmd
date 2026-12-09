@echo off
rem Convenience launcher for the local wizard (Windows).
setlocal
where py >nul 2>nul
if %errorlevel%==0 (
  py -3 "%~dp0gui\server.py" %*
) else (
  python "%~dp0gui\server.py" %*
)
if errorlevel 1 pause
