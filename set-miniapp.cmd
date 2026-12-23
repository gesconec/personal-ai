@echo off
setlocal
cd /d "%~dp0"
echo === Telegram Mini App menu button ===
echo.
echo This sets the bot's menu button to open Life OS as a Mini App.
echo You will be asked to paste the bot token (from BotFather).
echo.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\set-miniapp.ps1"
echo.
pause