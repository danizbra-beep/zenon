@echo off
title Zenon Conection Pro - Compilador
color 0E
echo ============================================================
echo    ZENON CONECTION PRO  -  Compilacion del instalador .EXE
echo ============================================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [X] No se encontro Node.js.
  echo     Instala Node.js LTS desde https://nodejs.org  y vuelve a ejecutar.
  echo.
  pause
  exit /b 1
)

echo [1/2] Instalando dependencias (puede tardar unos minutos la primera vez)...
echo.
call npm install
if errorlevel 1 (
  echo.
  echo [X] Fallo la instalacion de dependencias.
  pause
  exit /b 1
)

echo.
echo [2/2] Generando instalador y version portable...
echo.
call npm run dist
if errorlevel 1 (
  echo.
  echo [X] Fallo la compilacion.
  pause
  exit /b 1
)

echo.
echo ============================================================
echo    LISTO. Busca los archivos en la carpeta  dist\
echo      - ZenonConectionPro-Setup-1.1.0.exe     (instalador)
echo      - ZenonConectionPro-Portable-1.1.0.exe   (portable)
echo ============================================================
echo.
start "" "dist"
pause
