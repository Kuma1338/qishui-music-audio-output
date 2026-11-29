#!/bin/zsh
# AirPlay 助手的集成测试：pyatv 源码里的虚拟接收端，只在 127.0.0.1，不连接任何真实设备
# 首次运行会在 ~/.cache/soda-plus 下准备 pyatv 源码和 Python 虚拟环境（需要 Python 3.9+）
set -euo pipefail
HERE="${0:A:h}"
CACHE="$HOME/.cache/soda-plus"
VER=0.18.0
mkdir -p "$CACHE"
if [[ ! -d "$CACHE/pyatv-$VER" ]]; then
  print "▶ 下载 pyatv $VER 源码（含虚拟接收端）"
  curl -fsSL "https://github.com/postlund/pyatv/archive/refs/tags/v$VER.tar.gz" | tar -xz -C "$CACHE"
fi
if [[ ! -x "$CACHE/venv/bin/python" ]]; then
  print "▶ 准备 Python 环境"
  PY="$(command -v python3.13 || command -v python3.12 || command -v python3.11 || command -v python3.10 || command -v python3)"
  "$PY" -m venv "$CACHE/venv"
  "$CACHE/venv/bin/python" -m pip install -q --disable-pip-version-check "pyatv==$VER"
fi
PYATV_SRC="$CACHE/pyatv-$VER" exec "$CACHE/venv/bin/python" "$HERE/airplay_test.py"
