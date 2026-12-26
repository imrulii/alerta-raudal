@echo off
title Raudales Alerta PY - servidor local
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js no esta instalado. Descargalo de https://nodejs.org y volve a intentar.
  pause
  exit /b 1
)

set "ROOT=%~dp0"
set "ROOT=%ROOT:~0,-1%"
set "PORT=8765"

echo Raudales Alerta PY
echo Abriendo http://127.0.0.1:%PORT% en el navegador...
echo.
echo Cerra esta ventana para detener la app.
echo.

rem Baja rios, agua cerca de las ciudades y noticias (en la web publicada lo hace GitHub)
start "" /b node "herramientas\rio-dmh.mjs" "%ROOT%\rio.json" >nul 2>nul
start "" /b node "herramientas\inundacion-sat.mjs" "%ROOT%\inundacion.json" >nul 2>nul
start "" /b node "herramientas\noticias.mjs" "%ROOT%\noticias.json" >nul 2>nul

rem Abre el navegador un instante despues de que arranca el servidor
start "" /b powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Milliseconds 800; Start-Process 'http://127.0.0.1:%PORT%'"

node "herramientas\serve.mjs" "%ROOT%" %PORT%

if errorlevel 1 (
  echo.
  echo No se pudo iniciar el servidor. Puede que el puerto %PORT% ya este en uso
  echo ^(si la app ya estaba abierta en otra ventana, el navegador la muestra igual^).
  pause
)
