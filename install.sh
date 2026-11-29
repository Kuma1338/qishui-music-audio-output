#!/bin/zsh
# 汽水增强（汽水音乐 Mac 版增强插件）—— 安装 / 升级
#   1. 把脚本装到 ~/Library/Application Support/SodaAudioOutput
#   2. 给汽水音乐当前的热更新包打补丁（App 本体不动）
#   3. 安装 LaunchAgent：登录时、以及汽水音乐下载新热更新包后自动重新打补丁
set -euo pipefail

REPO_TARBALL="https://codeload.github.com/Kuma1338/qishui-music-audio-output/tar.gz/refs/heads/main"
ROOT="${0:A:h}"
SRC="$ROOT/src"
DEST="$HOME/Library/Application Support/SodaAudioOutput"
LABEL="local.soda-audio-output"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG="$HOME/Library/Logs/soda-audio-output.log"
PKG="$HOME/Library/Application Support/SodaMusic/Packages"

if [[ "$(uname -s)" != Darwin ]]; then
  print -u2 "只支持 macOS"; exit 1
fi
# 用 curl … | zsh 一行命令安装时，本地没有源码，先从 GitHub 下载最新版
if [[ ! -f "$SRC/soda-audio-output.js" || ! -f "$SRC/patcher.js" || ! -f "$SRC/soda-audio-output-agent" ]]; then
  TMP="$(mktemp -d)"
  trap 'rm -rf "$TMP"' EXIT
  print "▶ 下载最新版本"
  curl -fsSL "$REPO_TARBALL" </dev/null | tar -xz -C "$TMP" --strip-components 1
  ROOT="$TMP"
  SRC="$TMP/src"
fi
for f in soda-audio-output.js patcher.js soda-audio-output-agent; do
  [[ -f "$SRC/$f" ]] || { print -u2 "缺少文件 src/$f"; exit 1; }
done

mkdir -p "$DEST" "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"
cp "$SRC/soda-audio-output.js" "$SRC/patcher.js" "$SRC/soda-audio-output-agent" "$DEST/"
cp "$ROOT/uninstall.sh" "$DEST/uninstall.sh"
[[ -f "$ROOT/README.md" ]] && cp "$ROOT/README.md" "$DEST/README.md"
chmod +x "$DEST/soda-audio-output-agent" "$DEST/uninstall.sh"

xml() { sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g' <<< "$1"; }
cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$(xml "$DEST/soda-audio-output-agent")</string>
  </array>
  <key>WatchPaths</key>
  <array>
    <string>$(xml "$PKG")</string>
    <string>$(xml "$PKG/config.json")</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>ThrottleInterval</key><integer>15</integer>
  <key>ProcessType</key><string>Background</string>
  <key>LowPriorityIO</key><true/>
  <key>StandardOutPath</key><string>$(xml "$LOG")</string>
  <key>StandardErrorPath</key><string>$(xml "$LOG")</string>
</dict>
</plist>
EOF
plutil -lint "$PLIST" >/dev/null </dev/null

print "▶ 打补丁"
"$DEST/soda-audio-output-agent" --now </dev/null || true

# 重新加载 LaunchAgent：bootout 是异步的，等旧的真正卸载后再 bootstrap，失败时重试
reload_agent() {
  local label="$1" plist="$2" i
  launchctl bootout "gui/$UID/$label" </dev/null 2>/dev/null || true
  for i in {1..20}; do
    launchctl print "gui/$UID/$label" </dev/null >/dev/null 2>&1 || break
    sleep 0.25
  done
  for i in {1..5}; do
    launchctl bootstrap "gui/$UID" "$plist" </dev/null 2>/dev/null && return 0
    sleep 1
  done
  print -u2 "⚠ 无法启动 $label，可以稍后重新运行安装命令，或注销后重新登录"
  return 1
}

reload_agent "$LABEL" "$PLIST" || true
print "▶ 已安装自动补丁服务 $LABEL（日志：$LOG）"

# ───────────── 可选：AirPlay 组件（Python + pyatv） ─────────────
# 用法：./install.sh --with-airplay   或   curl … | zsh -s -- --with-airplay
WITH_AIRPLAY=0
for a in "$@"; do
  if [[ "$a" == "--with-airplay" || "$a" == "--airplay" ]]; then WITH_AIRPLAY=1; fi
done
if [[ -x "$DEST/airplay/venv/bin/python" ]]; then WITH_AIRPLAY=1; fi  # 已经装过就一起升级
AP_LABEL="local.soda-airplay"
AP_PLIST="$HOME/Library/LaunchAgents/$AP_LABEL.plist"
AP_LOG="$HOME/Library/Logs/soda-airplay.log"
PYATV_VERSION="0.18.0"

find_python() {
  local c
  for c in /opt/homebrew/bin/python3.13 /opt/homebrew/bin/python3.12 /opt/homebrew/bin/python3.11 /opt/homebrew/bin/python3.10 \
           /usr/local/bin/python3.13 /usr/local/bin/python3.12 /usr/local/bin/python3.11 /usr/local/bin/python3.10 \
           /opt/homebrew/bin/python3 /usr/local/bin/python3; do
    if [[ -x "$c" ]] && "$c" -c 'import sys; sys.exit(0 if (3, 9) <= sys.version_info[:2] <= (3, 14) else 1)' </dev/null 2>/dev/null; then
      print -r -- "$c"; return 0
    fi
  done
  # 系统自带的 python3 依赖命令行开发者工具，没装时运行会弹窗，所以先确认已安装
  if xcode-select -p >/dev/null 2>&1 && [[ -x /usr/bin/python3 ]] && /usr/bin/python3 -c 'import sys; sys.exit(0 if sys.version_info[:2] >= (3, 9) else 1)' </dev/null 2>/dev/null; then
    print -r -- /usr/bin/python3; return 0
  fi
  return 1
}

if (( WITH_AIRPLAY )); then
  print "▶ 安装 AirPlay 组件（pyatv $PYATV_VERSION）"
  if PY="$(find_python)"; then
    mkdir -p "$DEST/airplay"
    cp "$ROOT/airplay/soda_airplay.py" "$DEST/airplay/soda_airplay.py"
    if [[ ! -x "$DEST/airplay/venv/bin/python" ]]; then "$PY" -m venv "$DEST/airplay/venv" </dev/null; fi
    PIP=("$DEST/airplay/venv/bin/python" -m pip install -q --disable-pip-version-check "pyatv==$PYATV_VERSION")
    if ! "${PIP[@]}" </dev/null; then
      print "  默认源下载失败，改用清华镜像重试"
      if ! "${PIP[@]}" -i https://pypi.tuna.tsinghua.edu.cn/simple </dev/null; then
        print -u2 "  ✘ pyatv 安装失败，AirPlay 组件没有装上（其它功能不受影响）"
        WITH_AIRPLAY=0
      fi
    fi
  else
    print -u2 "  ✘ 没有找到 Python 3.9～3.14（可以先运行 brew install python@3.12），AirPlay 组件没有装上"
    WITH_AIRPLAY=0
  fi
fi
if (( WITH_AIRPLAY )); then
  cat > "$AP_PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$AP_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$(xml "$DEST/airplay/venv/bin/python")</string>
    <string>-I</string>
    <string>$(xml "$DEST/airplay/soda_airplay.py")</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>ProcessType</key><string>Background</string>
  <key>StandardOutPath</key><string>$(xml "$AP_LOG")</string>
  <key>StandardErrorPath</key><string>$(xml "$AP_LOG")</string>
</dict>
</plist>
EOF
  plutil -lint "$AP_PLIST" >/dev/null </dev/null
  if reload_agent "$AP_LABEL" "$AP_PLIST"; then
    print "▶ 已启动 AirPlay 助手 $AP_LABEL（只监听本机 127.0.0.1:17611，日志：$AP_LOG）"
  fi
fi
print
"$DEST/soda-audio-output-agent" status </dev/null || true
print
print "✔ 完成。完全退出汽水音乐（⌘Q）后重新打开：播放栏音量按钮左边多了「播放速度」「定时关闭」和「音频输出」按钮，设置页最后多了「汽水增强」。"
print "  如果上面显示还没有热更新包：先联网打开一次汽水音乐，它下载热更新包后会自动打上补丁，再重启即可。"
if (( ! WITH_AIRPLAY )); then
  print "  想用 AirPlay（HomePod 等）：再运行一次安装并加上 --with-airplay"
fi
