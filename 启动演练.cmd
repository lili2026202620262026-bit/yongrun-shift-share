@echo off
setlocal
chcp 65001 >nul
pushd "%~dp0"
set "PYTHONUTF8=1"
set "YLENV=D:\YLMiniconda3\envs\maxiaohei"
if not exist "%YLENV%\python.exe" set "YLENV=%USERPROFILE%\miniconda3\envs\maxiaohei"
if exist "%YLENV%\python.exe" (
    set "PATH=%YLENV%;%YLENV%\Library\bin;%PATH%"
    "%YLENV%\python.exe" backend\server.py --open %*
) else (
    python backend\server.py --open %*
)
if errorlevel 1 pause
popd
endlocal
