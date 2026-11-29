#!/bin/zsh
# 汽水音乐 · 音频输出选择 —— 安装 / 升级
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

launchctl bootout "gui/$UID/$LABEL" </dev/null 2>/dev/null || true
launchctl bootstrap "gui/$UID" "$PLIST" </dev/null
print "▶ 已安装自动补丁服务 $LABEL（日志：$LOG）"
print
"$DEST/soda-audio-output-agent" status </dev/null || true
print
print "✔ 完成。完全退出汽水音乐（⌘Q）后重新打开，播放栏音量按钮左边就是「音频输出」按钮。"
print "  如果上面显示还没有热更新包：先联网打开一次汽水音乐，它下载热更新包后会自动打上补丁，再重启即可。"
