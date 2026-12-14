@echo off
chcp 65001 >nul
title 《表面队友》国内极速公网开黑服 (阿里云国内节点)
echo ============================================================
echo   《表面队友》Surface Teammates 国内极速公网开黑服
echo ============================================================
echo.
echo [重要提醒] 请先关闭电脑上的 VPN/科学上网(全局代理)，
echo            否则本机流量会绕去国外导致延迟飙升到 500ms！
echo            关闭代理后，全国朋友直连延迟仅 30~60ms！
echo.
if not exist node_modules (
  echo [首次运行] 正在安装依赖...
  call npm install
)
echo [1/2] 正在后台启动游戏服务器 (端口 3000)...
start /B node server.js
timeout /t 2 /nobreak >nul

echo [2/2] 正在连接阿里云中国大陆高速节点 (cn_top)...
echo       下方出现 https://xxxx.cpolar.top 链接后，直接复制发给朋友即可！
echo       你自己直接在浏览器打开 http://localhost:3000 (延迟 1ms) 一起进同房间号！
echo ============================================================
set HTTP_PROXY=
set HTTPS_PROXY=
set ALL_PROXY=
set NO_PROXY=*
".tools\cpolar.exe" http -region=cn_top -log=stdout -log-level=INFO 3000
pause
