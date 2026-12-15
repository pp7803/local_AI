@echo off
chcp 65001 >nul
setlocal DisableDelayedExpansion
cd /d "%~dp0web-ui" || exit /b 1
if not exist "node_modules\next" (
	echo Chua cai thu vien Web UI. Chay: npm --prefix web-ui ci
	exit /b 1
)
if not defined UI_PORT if exist "..\.env" (
	for /f "usebackq eol=# tokens=1,* delims==" %%A in ("..\.env") do if /I "%%A"=="UI_PORT" set "UI_PORT=%%B"
)
if not defined UI_PORT set "UI_PORT=3100"
powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "%~dp0scripts\start-lan.ps1"
exit /b %errorlevel%