#!/bin/sh
# 双击启动。安装期间让 Mac 保持唤醒；按 Control+C 或关掉窗口就停止。
cd "$(dirname "$0")"
command -v python3 >/dev/null || { echo "需要 Python 3：先运行 xcode-select --install"; exit 1; }
exec caffeinate -i python3 工具/install_iphone.py
