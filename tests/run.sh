#!/bin/zsh
# 用无头 Chrome 按真实时间跑功能脚本的测试（模拟设备、服务中心和播放引擎，不碰真实硬件）
# 用法：tests/run.sh      （可用 CHROME=/path/to/chrome 指定浏览器；需要 Node 22+）
exec node "${0:A:h}/run.mjs" "$@"
