#!/bin/zsh
# 汽水增强 —— 卸载：停止自动补丁服务，移除补丁，删除安装目录
set -uo pipefail

DEST="$HOME/Library/Application Support/SodaAudioOutput"
LABEL="local.soda-audio-output"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"

launchctl bootout "gui/$UID/$LABEL" 2>/dev/null || true
rm -f "$PLIST"
launchctl bootout "gui/$UID/local.soda-airplay" 2>/dev/null || true
rm -f "$HOME/Library/LaunchAgents/local.soda-airplay.plist"

if [[ -x "$DEST/soda-audio-output-agent" ]]; then
  "$DEST/soda-audio-output-agent" unpatch
fi
rm -rf "$DEST"
print "✔ 已卸载。完全退出并重新打开汽水音乐后恢复原样。"
