@echo off
chcp 65001 >nul
setlocal

rem TestAI chi la vo UI + noi ket noi MCP. Mo hinh AI va may chu MCP duoc them trong Web UI (/models, /mcp).
rem Cong Web UI doc tu .env (UI_PORT=3100); bien da set san trong cua so duoc uu tien.
if not defined UI_PORT (
	if exist "%~dp0.env" (
		for /f "usebackq eol=# tokens=1,* delims==" %%A in ("%~dp0.env") do if /I "%%A"=="UI_PORT" set "UI_PORT=%%B"
	)
)
if not defined UI_PORT set "UI_PORT=3100"

set "ACTION=%~1"
if /I "%ACTION%"=="" goto START_UI
if /I "%ACTION%"=="ui" goto START_UI
if /I "%ACTION%"=="ollama" goto SETUP_OLLAMA
if /I "%ACTION%"=="stop" goto STOP_GUIDANCE

echo ========================================================
echo   SU DUNG: run.bat [ui^|ollama^|stop]
echo ========================================================
echo   run.bat          : Build va khoi dong Web UI tai http://127.0.0.1:%UI_PORT%
echo   run.bat ollama   : Cai Ollama + tai Qwen 0.5B ^(tuy chon^)
echo   run.bat stop     : Huong dan dung thu cong, khong kill process
echo ========================================================
exit /b 2

:SETUP_OLLAMA
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\setup-ollama.ps1" %2 %3 %4
goto END

:START_UI
powershell -NoProfile -Command "if (Get-NetTCPConnection -State Listen -LocalPort %UI_PORT% -ErrorAction SilentlyContinue) { exit 1 }"
if errorlevel 1 (
	echo Port %UI_PORT% dang duoc su dung hoac khong the xac minh.
	echo Listener hien tai co the la dich vu khac. Khong dung tien trinh nao; hay xac minh chu so huu truoc khi thu lai.
	exit /b 1
)
cd /d "%~dp0web-ui"
if not exist "node_modules\next" (
	echo Chua cai thu vien Web UI. Chay: npm --prefix web-ui ci
	exit /b 1
)
echo Building Web UI before start...
call npm.cmd run build
if errorlevel 1 (
	echo Build Web UI that bai. Da huy lenh start.
	exit /b 1
)
echo ========================================================
echo   Web UI:     http://127.0.0.1:%UI_PORT%
echo   Mo hinh AI: http://127.0.0.1:%UI_PORT%/models   ^(Ollama hoac OpenAI-compatible endpoint^)
echo   Ket noi MCP: http://127.0.0.1:%UI_PORT%/mcp     ^(them may chu MCP bang URL^)
echo ========================================================
call node_modules\.bin\next.cmd start -H 127.0.0.1 -p %UI_PORT%
goto END

:STOP_GUIDANCE
echo Khong tu dong kill tien trinh hay giai phong port.
echo Dong dung cua so Web UI do run.bat mo, hoac nhan Ctrl+C.
echo Neu port dang ban, hay tu xac minh tien trinh truoc khi tu xu ly.
goto END

:END
