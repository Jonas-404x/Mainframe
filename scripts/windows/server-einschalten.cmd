@echo off
rem Schaltet den Mainframe-Server per Wake-on-LAN ein (Doppelklick).
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0server-einschalten.ps1" %*
pause
