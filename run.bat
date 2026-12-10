@echo off
chcp 65001 >nul
setlocal

set "ACTION=%~1"
if not defined MCP_PORT set "MCP_PORT=3011"

if /I "%ACTION%"=="" goto START_ALL
if /I "%ACTION%"=="all" goto START_ALL
if /I "%ACTION%"=="mcp" goto START_MCP
if /I "%ACTION%"=="ai" goto START_AI
if /I "%ACTION%"=="ui" goto START_UI
if /I "%ACTION%"=="lan-ui" if defined LOCAL_AI_LAN_ORIGIN goto START_LAN_UI
if /I "%ACTION%"=="stop" goto STOP_GUIDANCE

echo ========================================================
echo   SU DUNG: run.bat [all^|ai^|ui^|mcp^|stop]
echo ========================================================
echo   run.bat          : Khoi dong MCP HTTP, AI va Web UI tren loopback
echo   run.bat ai       : Khoi dong llama-server tren 127.0.0.1:3002
echo   run.bat ui       : Build va khoi dong Web UI tren 127.0.0.1:3111
echo   run.bat mcp      : Khoi dong MCP HTTP co xac thuc tren 127.0.0.1:%MCP_PORT%
echo   run.bat stop     : Huong dan dung thu cong, khong kill process
echo ========================================================
exit /b 2

:START_MCP
if not exist "%~dp0mcp-system-monitor\server.js" (
	echo Khong co thu muc mcp-system-monitor ^(thanh phan tuy chon, khong nam trong Git^). Bo qua MCP.
	goto END
)
call :CHECK_PORT %MCP_PORT% "MCP HTTP system-monitor-mcp"
if errorlevel 1 goto END
pushd "%~dp0"
call :PREPARE_MCP
if errorlevel 1 (
	popd
	goto END
)
node "mcp-system-monitor\server.js" --http
popd
goto END

:START_AI
call :CONFIGURE_AI
if errorlevel 1 goto END
call :CHECK_PORT 3002 AI
if errorlevel 1 goto END
echo AI API: http://127.0.0.1:3002
echo Model: "%LLAMA_MODEL_PATH%"  Context: %LLAMA_CONTEXT_SIZE%  Threads: %LLAMA_THREADS%
"%~dp0llama-bin\llama-server.exe" -m "%LLAMA_MODEL_PATH%" --host 127.0.0.1 --port 3002 -c %LLAMA_CONTEXT_SIZE% -t %LLAMA_THREADS%
goto END

:START_LAN_UI
set "UI_PORT=3103"
:START_UI
if /I not "%ACTION%"=="lan-ui" set "UI_PORT=3111"
call :CONFIGURE_BACKEND
if errorlevel 1 goto END
call :CHECK_PORT %UI_PORT% Web-UI
if errorlevel 1 goto END
cd /d "%~dp0web-ui"
echo Building Web UI before start...
call npm.cmd run build
if errorlevel 1 goto BUILD_ERROR
echo Web UI: http://127.0.0.1:%UI_PORT%
call node_modules\.bin\next.cmd start -H 127.0.0.1 -p %UI_PORT%
goto END

:START_ALL
title Local AI - loopback
set "HAS_MONITOR=0"
if exist "%~dp0mcp-system-monitor\server.js" set "HAS_MONITOR=1"
call :CONFIGURE_AI
if errorlevel 1 goto END
if "%HAS_MONITOR%"=="1" (
	call :CHECK_PORT %MCP_PORT% "MCP HTTP system-monitor-mcp"
	if errorlevel 1 goto END
)
call :CHECK_PORT 3002 AI
if errorlevel 1 goto END
call :CHECK_PORT 3111 Web-UI
if errorlevel 1 goto END
pushd "%~dp0"
if "%HAS_MONITOR%"=="1" (
	call :PREPARE_MCP
	if errorlevel 1 (
		popd
		goto END
	)
	start "Local MCP (%MCP_PORT%)" /min cmd /c "node mcp-system-monitor\server.js --http"
)
start "Local AI (3002)" /min "%~dp0llama-bin\llama-server.exe" -m "%LLAMA_MODEL_PATH%" --host 127.0.0.1 --port 3002 -c %LLAMA_CONTEXT_SIZE% -t %LLAMA_THREADS%
popd
echo ========================================================
echo   KHOI DONG AI VA WEB UI TREN MAY NAY
echo ========================================================
echo   - Web UI Chat: http://127.0.0.1:3111
echo   - AI API:      http://127.0.0.1:3002
if "%HAS_MONITOR%"=="1" echo   - MCP HTTP:   http://127.0.0.1:%MCP_PORT%/mcp ^(Bearer token^)
if "%HAS_MONITOR%"=="1" echo   - MCP tu sinh key rieng khi khoi dong tai .local\mcp-token; khong hien thi tren console.
echo   - Web UI KHONG tu noi MCP: mo trang Ket noi MCP, them may chu bang URL va key.
echo ========================================================
call :START_UI
goto END

:STOP_GUIDANCE
echo Khong tu dong kill tien trinh hay giai phong port.
echo Dong dung cac cua so MCP, AI va Web UI do run.bat mo, hoac nhan Ctrl+C.
echo Neu port dang ban, hay tu xac minh tien trinh truoc khi tu xu ly.
goto END

:CHECK_PORT
powershell -NoProfile -Command "if (Get-NetTCPConnection -State Listen -LocalPort %~1 -ErrorAction SilentlyContinue | Where-Object { %~1 -ne 3111 -or $_.LocalAddress -in @('127.0.0.1','0.0.0.0','::') }) { exit 1 }"
if errorlevel 1 (
	echo Port %~1 duoc yeu cau cho %~2 dang duoc su dung hoac khong the xac minh.
	echo Listener hien tai co the la dich vu khac, khong nhat thiet la %~2. Khong dung tien trinh nao; hay xac minh chu so huu truoc khi thu lai.
	exit /b 1
)
exit /b 0

:PREPARE_MCP
if not defined SEARXNG_HOST_PORT set "SEARXNG_HOST_PORT=18080"
if /I "%LOCAL_AI_SKIP_SEARCH%"=="1" set "SEARXNG_URL="
if /I not "%LOCAL_AI_SKIP_SEARCH%"=="1" if not defined SEARXNG_URL (
	powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start-searxng.ps1"
	if errorlevel 1 (
		echo Docker/SearXNG khong san sang. Tiep tuc chat offline.
	) else (
		set "SEARXNG_URL=http://127.0.0.1:%SEARXNG_HOST_PORT%"
	)
)
exit /b 0

:CONFIGURE_BACKEND
set "LLAMA_BASE_URL=http://127.0.0.1:3002"
rem MCP connection is entered by the user in the Web UI (/mcp), not set here.
if not defined LLAMA_CONTEXT_SIZE set "LLAMA_CONTEXT_SIZE=4096"
	set "LLAMA_CONTEXT_SIZE_INPUT=%LLAMA_CONTEXT_SIZE%"
	set "LLAMA_CONTEXT_SIZE="
	for /f "delims=" %%V in ('powershell -NoProfile -Command "$v=$env:LLAMA_CONTEXT_SIZE_INPUT; if ($v -match '\A[0-9]+\z' -and [long]$v -ge 512 -and [long]$v -le 131072) { [long]$v } else { 4096 }"') do set "LLAMA_CONTEXT_SIZE=%%V"
if not defined LLAMA_CONTEXT_SIZE set "LLAMA_CONTEXT_SIZE=4096"
	set "LLAMA_CONTEXT_SIZE_INPUT="
exit /b 0

:CONFIGURE_AI
call :CONFIGURE_BACKEND
rem Prefer the verified 1.5B Instruct model; fall back to the original 0.5B (rollback).
if not defined LLAMA_MODEL_PATH if exist "%~dp0models\qwen2.5-1.5b-instruct-q4_k_m.gguf" set "LLAMA_MODEL_PATH=%~dp0models\qwen2.5-1.5b-instruct-q4_k_m.gguf"
if not defined LLAMA_MODEL_PATH set "LLAMA_MODEL_PATH=%~dp0models\qwen2.5-0.5b.gguf"
if not exist "%LLAMA_MODEL_PATH%" (
	echo Khong tim thay model: "%LLAMA_MODEL_PATH%"
	echo Dat LLAMA_MODEL_PATH den file GGUF hop le roi thu lai.
	exit /b 1
)
if not defined LLAMA_THREADS set "LLAMA_THREADS=0"
	set "LLAMA_THREADS_INPUT=%LLAMA_THREADS%"
	set "LLAMA_THREADS="
	for /f "delims=" %%V in ('powershell -NoProfile -Command "$v=$env:LLAMA_THREADS_INPUT; $cpu=[Environment]::ProcessorCount; $fallback=[Math]::Min(14,$cpu); if ($v -match '\A[0-9]+\z' -and [int]$v -ge 1 -and [int]$v -le $cpu) { [int]$v } else { $fallback }"') do set "LLAMA_THREADS=%%V"
if not defined LLAMA_THREADS set "LLAMA_THREADS=14"
	set "LLAMA_THREADS_INPUT="
exit /b 0

:BUILD_ERROR
echo Build Web UI that bai. Da huy lenh start.
exit /b 1

:END
