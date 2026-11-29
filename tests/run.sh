#!/bin/zsh
# 用无头 Chrome 跑功能脚本的状态机测试（模拟设备，不碰真实硬件）
# 用法：tests/run.sh      （可用 CHROME=/path/to/chrome 指定浏览器）
set -uo pipefail
HERE="${0:A:h}"
CHROME="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
[[ -x "$CHROME" ]] || { print -u2 "找不到 Chrome：$CHROME"; exit 2; }
PROFILE="$(mktemp -d)"
trap 'rm -rf "$PROFILE"' EXIT
out=""
for page in harness harness-restore; do   # 顺序重要：第二页检查第一页留下的偏好
  out+="$("$CHROME" --headless=new --disable-gpu --no-first-run --user-data-dir="$PROFILE" \
    --allow-file-access-from-files --virtual-time-budget=20000 \
    --dump-dom "file://$HERE/$page.html" 2>/dev/null \
    | sed -n '/<pre id="out">/,/<\/pre>/p' | sed -e 's/<[^>]*>//g' -e 's/&gt;/>/g' -e 's/&lt;/</g' -e 's/&amp;/\&/g')"$'\n'
done
print -r -- "$out" | sed '/^$/d'
pass=$(print -r -- "$out" | grep -c '^PASS')
fail=$(print -r -- "$out" | grep -c -E '^(FAIL|ERROR)')
print "—— $pass 通过，$fail 失败"
(( pass > 0 && fail == 0 ))
