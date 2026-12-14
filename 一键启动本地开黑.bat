@echo off
chcp 65001 >nul
title 《表面队友》本地/同Wi-Fi极速开黑服务器
echo ====================================================
echo   《表面队友》Surface Teammates 极速本地开黑服
echo ====================================================
echo.
if not exist node_modules (
  echo [首次运行] 正在安装依赖，请稍候...
  call npm install
)
echo 本机访问地址：http://localhost:3000
echo.
echo 同 Wi-Fi 手机/朋友联机地址（延迟 ^< 5ms）：
powershell -NoProfile -Command "Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' -and $_.PrefixOrigin -ne 'WellKnown' } | ForEach-Object { Write-Host ('  -> http://' + $_.IPAddress + ':3000') }"
echo.
echo 保持此窗口不要关闭即可联机，按 Ctrl+C 停止服务...
echo ====================================================
node server.js
pause
