<div align="center">

<img src="docs/brand/banner.webp" alt="汽水增强 · 汽水音乐 Mac 版增强插件" width="100%">

<p>
  <a href="https://github.com/Kuma1338/qishui-music-audio-output/releases/latest"><img alt="最新版本" src="https://img.shields.io/github/v/release/Kuma1338/qishui-music-audio-output?style=flat-square&label=%E6%9C%80%E6%96%B0%E7%89%88%E6%9C%AC&labelColor=1c2452&color=ff4f7b"></a>
  <a href="https://github.com/Kuma1338/qishui-music-audio-output/actions/workflows/test.yml"><img alt="自动测试" src="https://img.shields.io/github/actions/workflow/status/Kuma1338/qishui-music-audio-output/test.yml?branch=main&style=flat-square&label=%E8%87%AA%E5%8A%A8%E6%B5%8B%E8%AF%95&labelColor=1c2452"></a>
  <img alt="适用于汽水音乐 Mac 版" src="https://img.shields.io/badge/%E9%80%82%E7%94%A8%E4%BA%8E-%E6%B1%BD%E6%B0%B4%E9%9F%B3%E4%B9%90%20Mac%20%E7%89%88-6fe3ff?style=flat-square&logo=apple&logoColor=white&labelColor=1c2452">
  <a href="LICENSE"><img alt="MIT 许可" src="https://img.shields.io/badge/%E8%AE%B8%E5%8F%AF-MIT-ffb347?style=flat-square&labelColor=1c2452"></a>
</p>

**给汽水音乐 Mac 版补上 AirPlay、均衡器、音量平衡、倍速循环、定时闹钟、听歌统计等十几项功能**<br>
<sub>全部融进原生界面 · 每项都能单独开关 · 不改 App 本体 · 数据只存在本机</sub>

[**安装**](#安装) · [功能](#功能) · [截图](#截图) · [快捷键](#快捷键) · [常见问题](#常见问题) · [English](#english)

<br>

<img src="docs/brand/showcase.webp" alt="界面预览：音频输出与 AirPlay、听歌统计与热力图、均衡器与音量平衡" width="100%">

</div>

> [!NOTE]
> 非官方开源项目，与汽水音乐、北京抖音科技有限公司无关。不修改 App 本体，不调用汽水音乐的任何网络接口，不涉及会员、版权内容或账号。截图里的歌名、歌手、设备名都是虚构的。

## 功能

<table>
<tr>
<td width="50%" valign="top">

<img src="docs/brand/icon-sound.svg" width="44" alt=""><br>
<b>声音</b> · <sub>只改汽水音乐自己的声音</sub>

- **音频输出选择**：像 Apple Music 一样在播放栏切换输出设备，不改系统默认输出、不影响其它 App
- **AirPlay**（实验性）：推到 HomePod、Apple TV、AirPlay 音箱；用设备音量调节，歌词和声音对齐
- **10 段均衡器**：内置 14 种预设、自动防破音；耳机、音箱、AirPlay 设备可以各自记住
- **音量平衡**：自动测量每首歌的响度，切歌不再忽大忽小
- **夜间模式**：压缩音量起伏，小声更清楚、大声不刺耳

</td>
<td width="50%" valign="top">

<img src="docs/brand/icon-play.svg" width="44" alt=""><br>
<b>播放</b> · <sub>更顺手地控制每一首歌</sub>

- **跳到副歌**：进度条标出副歌，点一下或按 J 直达；也能每首都从副歌开始
- **播放速度**：0.5～2 倍，可以保持音调
- **A-B 循环**：反复播放一段，练歌、学乐器都方便
- **淡入淡出**：暂停 / 继续不再戛然而止
- **设备断开自动暂停**、**按设备记住音量**、**← / → 快退快进**

</td>
</tr>
<tr>
<td width="50%" valign="top">

<img src="docs/brand/icon-time.svg" width="44" alt=""><br>
<b>时间</b> · <sub>睡前和早晨</sub>

- **定时关闭**：15～90 分钟、播完这首或自定义，结束前 30 秒渐弱
- **音乐闹钟**：到点继续播放，从静音逐渐变响，可以按星期重复

</td>
<td width="50%" valign="top">

<img src="docs/brand/icon-record.svg" width="44" alt=""><br>
<b>记录</b> · <sub>数据只存在这台电脑上</sub>

- **听歌统计**：收听时长、播放次数、最常听的歌曲和歌手
- **每周听歌时段**：星期 × 小时热力图
- **听歌报告**：本月、上个月、今年、去年的总结，可以保存成图片
- **诊断信息**、**新版本提醒**（可以关闭）

</td>
</tr>
</table>

每一项都可以在汽水音乐 **设置 → 汽水增强** 里单独开关。

## 截图

| 音频输出（含 AirPlay） | 播放速度与 A-B 循环 | 定时关闭与闹钟 |
| :---: | :---: | :---: |
| ![音频输出](docs/preview-output.png) | ![播放速度与循环](docs/preview-speed.png) | ![定时关闭](docs/preview-timer.png) |

| 均衡器与音量平衡 | 音乐闹钟 | 听歌报告 |
| :---: | :---: | :---: |
| ![均衡器](docs/preview-eq.png) | ![音乐闹钟](docs/preview-alarm.png) | ![听歌报告](docs/preview-report.png) |

| 听歌统计 | 设置 → 汽水增强 |
| :---: | :---: |
| ![听歌统计](docs/preview-stats.png) | ![设置](docs/preview-settings.png) |

## 安装

要求：

- macOS，已安装汽水音乐 Mac 版
- 汽水音乐至少联网打开过一次（让它下载热更新包，原因见[限制](#限制)）

> [!IMPORTANT]
> 补丁打在汽水音乐的**热更新包**上。如果 App 本体刚自动更新过、还没有更新的热更新包，功能会等下一个热更新包到了才出现（补丁服务会自动打上），详见[限制](#限制)。

打开「终端」，运行：

```sh
curl -fsSL https://raw.githubusercontent.com/Kuma1338/qishui-music-audio-output/main/install.sh | zsh
```

想同时装上 AirPlay 组件：

```sh
curl -fsSL https://raw.githubusercontent.com/Kuma1338/qishui-music-audio-output/main/install.sh | zsh -s -- --with-airplay
```

也可以先下载再安装：

```sh
git clone https://github.com/Kuma1338/qishui-music-audio-output.git
cd qishui-music-audio-output
./install.sh                  # 或 ./install.sh --with-airplay
```

> [!TIP]
> 装好后 **完全退出汽水音乐（⌘Q）再重新打开**。

播放栏音量按钮左边会多出「播放速度」「定时关闭」（月亮）和「音频输出」三个按钮，侧边栏「我的音乐」里多出「听歌统计」，设置页最后多出「汽水增强」一节。升级到新版本也是同样的命令。

macOS 可能会提示「已添加后台项目」。这是自动补丁服务（以及 AirPlay 助手），请保持允许（系统设置 → 通用 → 登录项与扩展）；关掉补丁服务不影响已有补丁，只是汽水音乐热更新后不会自动补回来。

## 卸载

```sh
~/Library/Application\ Support/SodaAudioOutput/uninstall.sh
```

然后完全退出并重新打开汽水音乐，即恢复原样。听歌统计和音量平衡的数据保存在汽水音乐自己的数据目录里，卸载后不会被删除，重新安装后还在。

## 快捷键

| 按键 | 作用 | 对应的开关 |
| --- | --- | --- |
| ← / → | 后退 / 快进 10 秒（按住 ⇧ 为 30 秒） | 方向键快退 / 快进 |
| J | 跳到副歌 | 副歌标记 |
| L | 设置 A 点 → 设置 B 点并开始循环 → 结束循环 | A-B 循环与变速快捷键 |
| [ / ] | 调慢 / 调快（0.5、0.75、1、1.25、1.5、2 倍） | A-B 循环与变速快捷键 |

汽水音乐自己的快捷键优先；在输入框里打字、录制快捷键时不会触发。

## 音量平衡

汽水音乐的歌曲数据里没有响度信息，所以汽水增强自己测：

- 播放时用 ITU-R BS.1770 的方法（K 加权、400 毫秒分块、绝对 / 相对门限）测出每首歌的整体响度和峰值，并按汽水音乐当时实际用的音量换算回歌曲本身的响度；测量只在本机进行。
- 测到的结果按歌曲保存在本机（最多 20000 首）。打开「音量平衡」后，再播到测过的歌时把它对齐到 -14 LUFS（主流流媒体常用的响度）：太响的歌调小，太轻的歌最多调大 6 dB，而且调大后峰值不超过 -1 dBFS，不会破音。
- 第一次播放的歌还没有测量结果，先按你听过的歌的平均响度处理；播到 20 秒时如果差得很多，会平滑地修正一次，下次再播就完全对齐了。
- 均衡器面板里能看到当前歌曲的响度和调整量。没开「音量平衡」时也会测量（只是不调整），所以打开后马上就能用上之前听过的歌。

## AirPlay

macOS 没有让第三方 App「只把自己的声音投到 AirPlay」的公开接口（Apple Music 用的是系统私有能力），所以这里用一个本机的小助手来做：

- 汽水增强在总音量之后采集汽水音乐的声音（44.1 kHz / 16 位 / 立体声），实时发给助手；
- 助手（`airplay/soda_airplay.py`）用开源库 [pyatv](https://github.com/postlund/pyatv)（MIT）把声音推送到选中的 AirPlay 设备；
- 推流时本机不出声；淡入淡出、定时关闭、均衡器、音量平衡同样生效；切回本机设备、关掉汽水音乐或设备断开时自动停止。

可以在 设置 → 汽水增强 里调整：

- **AirPlay 用设备音量**（默认开）：推流保持满幅，调汽水音乐的音量时改的是 AirPlay 设备自己的音量（和 Apple Music 一样），小音量时音质更好。
- **AirPlay 时歌词对齐声音**（默认开）：AirPlay 有一两秒的延迟，推流时汽水音乐的歌词页会晚相应的时间，和听到的声音同步；点击歌词跳转也会跳到正确的位置。桌面歌词暂不支持。
- **记住上次的 AirPlay 设备**（默认关）：重新打开汽水音乐后，第一次开始播放时自动连回上次用的 AirPlay 设备（只在你开始播放时才连接，打开汽水音乐本身不会让别的房间出声）。在输出菜单里选了本机设备就会忘掉它。

安装：运行安装命令时加上 `--with-airplay`。需要 Python 3.9 及以上（有 Homebrew 的话会优先用 Homebrew 的 Python；没有的话可以先 `brew install python@3.12`）。组件装在 `~/Library/Application Support/SodaAudioOutput/airplay`，约 60 MB；助手由 LaunchAgent `local.soda-airplay` 常驻，只监听本机 `127.0.0.1:17611`，只接受来自汽水音乐页面的连接，日志在 `~/Library/Logs/soda-airplay.log`。

装好后，在「音频输出」菜单里会多出「AirPlay」一组，列出局域网里的 AirPlay 设备，点一下就开始推流。

> [!WARNING]
> **实验性功能。** 作者只用 pyatv 自带的虚拟 AirPlay 接收端做过端到端测试（包括设备音量和延迟），还没有在各种真实设备上验证；欢迎反馈。

注意：

- AirPlay 本身有大约 2 秒延迟，暂停后设备上可能还会再播一两秒。
- 设备如果设置了密码或限制了访问（例如 HomePod 只允许同一家庭的成员访问），可能连不上；可以在家庭 App 里把扬声器的访问权限改成「同一网络中的所有人」再试。

## 听歌统计的数据

- 保存在汽水音乐自己的数据目录里一个独立的 IndexedDB 库（`sodaPlusStats`），**不占用汽水音乐 localStorage 的配额**，也不碰它自己的数据库；汽水音乐的「清除缓存」和热更新都不会影响它。
- 按播放进度计时：暂停、拖动进度条、电脑睡眠都不会被算进去；变速播放时按真实时间算；一首歌听够一半（最长按 4 分钟算）计为一次播放。
- 按天汇总（含 24 小时分布），不记录逐条的播放日志；按天的数据保留 3 年，歌曲最多保留 20000 首，超出时自动清理最久没听的。
- 统计面板底部可以「导出」成 JSON 备份、「导入」恢复，或「清除统计」；右上角的「听歌报告」可以把本月、上个月、今年、去年的总结保存成图片。数据不会上传到任何地方。

## 音乐闹钟

- 在「定时关闭」菜单底部，或 设置 → 汽水增强 → 音乐闹钟 里设置：时间、按星期重复（或只响一次）、渐强时长（30 秒～5 分钟）。
- 到点后从当前播放列表继续播放，用汽水增强的总音量从静音逐渐变响，不改汽水音乐自己的音量。如果那时已经在播放，就不打断。
- **需要汽水音乐开着、电脑没有进入睡眠。** 电脑睡眠时错过的闹钟，醒来后超过 10 分钟就不再补响。

## 网络访问

汽水增强本身只有一处会联网：**检查新版本**。每天最多一次，读取本仓库里的 [`version.json`](version.json)（读不到时改查 GitHub 的发布接口），不带 cookie、不带来源页面，有新版本时提醒一次、不会自动安装。可以在 设置 → 汽水增强 → 检查新版本 里关闭。AirPlay 助手只和局域网里的 AirPlay 设备通信。

## 工作原理

<details>
<summary>展开：补丁怎么打上去、各功能怎么接入汽水音乐、装在哪里</summary>

汽水音乐是 Electron 应用。它的界面代码并不在 App 本体里，而是来自下载到用户目录的**热更新包**：

```
~/Library/Application Support/SodaMusic/Packages/<版本>/main.asar
```

`src/patcher.js` 往这个 `main.asar` 里追加 `soda-audio-output.js`，并在 `main.html` 的 `<head>` 最前面引用它，让它先于汽水音乐自己的代码运行：

- **音频**：汽水音乐的所有播放都经过同一个 WebAudio `AudioContext`。脚本接管 `AudioContext`，把原本直接连到扬声器的输出改接到自己的一条链：入口（响度计）→ 音量平衡 → 前级（防破音）→ 10 段均衡器 →（夜间模式压缩）→ 总音量（淡入淡出、定时渐弱、闹钟渐强）→ 本机输出；输出设备用 Chromium 的 `AudioContext.setSinkId()` 切换，AirPlay 从总音量之后采集。渐弱按音频时钟计时，结束后才真正暂停。
- **播放控制**：汽水音乐启动时把「服务中心」的工厂挂在全局对象上，脚本借此拿到服务中心，像汽水音乐自己一样调用播放、暂停、音量、进度和提示框等内部服务。暂停 / 继续的淡入淡出放在播放引擎这一层，鼠标、空格、媒体键、控制中心、桌面歌词等所有入口都会经过。
- **界面**：按钮、设置项、侧边栏入口会复制相邻原生组件的样式属性，外观和汽水音乐原生控件一致；汽水音乐重新渲染时会自动放回。
- 如果汽水音乐改版导致某项能力拿不到，相关功能会自动停用，**不影响正常播放**。设置 → 汽水增强 → 诊断信息 里能看到每项能力是否接入成功。

另外：

- **App 本体（/Applications/汽水音乐.app）完全不动**，签名保持完好（macOS 也不允许随意修改它）
- 首次打补丁前备份原文件，卸载时移除补丁
- patcher 零依赖，用汽水音乐自带的 Electron 以 Node 模式运行，不需要另装 Node.js（如果某个版本关闭了这个能力，会改用系统里的 `node`）
- LaunchAgent `local.soda-audio-output` 监视 `Packages` 目录，汽水音乐下载新包后自动给新包打补丁，日志在 `~/Library/Logs/soda-audio-output.log`

安装位置：`~/Library/Application Support/SodaAudioOutput`

```sh
D=~/Library/Application\ Support/SodaAudioOutput
"$D/soda-audio-output-agent" status      # 查看补丁状态
"$D/soda-audio-output-agent" --now       # 立即重新打补丁
```

</details>

## 兼容性

已测试：汽水音乐 3.7.0、3.9.0（App 本体），热更新包 3.8.0 和 3.9.0 的代码，macOS 26，Apple Silicon。
Intel Mac 理论上可用，未实测。仅支持 Mac 版。

## 限制

- **需要热更新包。** 汽水音乐只有在热更新包版本**高于** App 本体时才会使用热更新包。刚装好最新版、还没收到过热更新时，汽水音乐用的是 App 本体里的代码，补丁没有落脚点，功能不会出现；等它下载到下一个热更新包，补丁服务会自动打上，重启即可。同理，如果 App 本体被升级到不低于热更新包的版本（比如本体自动更新到 3.9.0，而热更新包还是 3.8.0），功能会暂时消失，直到下一个热更新包；`soda-audio-output-agent status` 会用 ⚠ 提示这种情况。
- **依赖汽水音乐的内部实现。** 如果汽水音乐大改播放器、播放栏或设置页，部分功能可能失效（不会影响正常播放）。欢迎提 issue，附上诊断信息。
- 定时关闭的倒计时和播放速度不会跨重启保留；输出设备断开时，从断开到暂停可能有一瞬间（几百毫秒）从新设备漏出声音。
- 副歌位置来自汽水音乐的歌曲数据，少数歌曲没有。
- 汽水音乐自带的「智能音效」可以和这里的均衡器同时开，效果会叠加（先经过智能音效，再经过均衡器）。
- 音乐闹钟需要汽水音乐开着、电脑没有睡眠。

## 常见问题

**按钮没出现？**
先完全退出（⌘Q）再打开汽水音乐。还不行就看 `soda-audio-output-agent status` 和日志 `~/Library/Logs/soda-audio-output.log`：如果显示没有热更新包，或者用 ⚠ 提示 App 本体版本不低于热更新包，见上面的[限制](#限制)。

**某个功能不想要？**
设置 → 汽水增强 里逐项关掉即可；播放栏上的三个按钮也可以单独隐藏。

**输出菜单里没有 AirPlay 设备？**
先确认装了 AirPlay 组件（菜单里会提示），再看 `~/Library/Logs/soda-airplay.log`。设备要和电脑在同一个局域网里。

**开了音量平衡，整体变小声了？**
现在很多歌曲做得很响（-8 LUFS 左右），对齐到 -14 LUFS 后会变小一些，把汽水音乐的音量调大一点即可；这样切歌时音量就一致了。

**怎么确认真的只改了汽水音乐的输出？**
运行 `swift tools/audio-routes.swift`（需要 Xcode 或 Command Line Tools），会列出每个正在出声的进程实际输出到哪个设备。汽水音乐的声音来自 `com.soda.music.helper`。

**会不会影响账号？**
本项目只在本地处理声音输出和播放控制，不碰汽水音乐的网络请求、账号、会员和版权保护相关逻辑。但它确实修改了客户端代码，这可能违反汽水音乐的用户协议，客户端内置的安全组件理论上也能察觉。请自行判断，风险自负。

## 开发

```sh
tests/run.sh          # 功能脚本的测试：无头 Chrome，模拟的设备、服务中心、播放引擎和 AirPlay 助手，不碰真实硬件、不联网
tests/run-airplay.sh  # AirPlay 助手的集成测试：pyatv 自带的虚拟接收端（只在 127.0.0.1），不连接真实设备
node docs/render.mjs  # 重新生成 README 里的预览图和品牌图片（docs/brand）
```

每次推送到 main 或提交 PR 时，GitHub Actions 会在 macOS 上自动跑这两套测试（见 `.github/workflows/test.yml`）。

- `src/soda-audio-output.js` —— 注入到汽水音乐里的功能脚本（服务接入、音频图、各功能、界面）
- `src/patcher.js` —— 零依赖的 asar 补丁程序：`patch` / `unpatch` / `status`
- `src/soda-audio-output-agent` —— LaunchAgent 入口，负责找到汽水音乐并运行 patcher
- `airplay/soda_airplay.py` —— AirPlay 助手（pyatv）
- `tests/fake-app.js` —— 测试用的「假汽水音乐」
- `docs/preview.html` —— 预览图的模拟页面
- `version.json` —— 当前版本号（新版本提醒读它；发布新版本时一起更新）
- `docs/brand/` —— 标志、横幅、社交预览图、界面展示图和功能图标（原创图形，`node docs/render.mjs brand` 重新生成）

调试小提示：汽水音乐带 `--remote-debugging-port` 启动会直接崩溃（反调试），可以用 `ELECTRON_ENABLE_LOGGING=1` 启动看控制台输出，或在 DevTools 控制台里用 `__sodaPlus.state()` 查看状态。

## 更新记录

- **v2.2.0**：新增音量平衡、均衡器按输出设备分别记住、播放速度与 A-B 循环、音乐闹钟、听歌报告与「每周听歌时段」热力图、诊断信息、新版本提醒；AirPlay 支持设备音量、歌词对齐和记住上次的设备；变速播放时听歌统计按真实时间计算；补丁状态会提示「App 本体升级后补丁暂不生效」的情况。
- **v2.1.0**：新增 AirPlay（实验性，可选组件）、跳到副歌、均衡器、夜间模式、听歌统计。
- **v2.0.0**：新增定时关闭、暂停 / 继续淡入淡出、输出设备断开自动暂停、按输出设备记住音量、方向键快退 / 快进，以及设置页「汽水增强」开关。
- **v1.0.0**：音频输出选择。

## License

[MIT](LICENSE)

<div align="center">
<br>
<img src="docs/brand/logo.svg" width="64" alt="汽水增强的标志"><br>
<sub>汽水增强 · 非官方开源项目 · 与汽水音乐、北京抖音科技有限公司无关</sub>
</div>

---

## English

**汽水增强 (Soda Music Plus)** — quality-of-life features for the macOS client of Soda Music (汽水音乐), blended into the app's native UI:

- **Per-app audio output picker** (Apple-Music style) and **AirPlay** (experimental, optional component built on [pyatv](https://github.com/postlund/pyatv)) with device volume, lyric delay compensation and remember-last-device.
- **10-band equalizer** with presets (optionally remembered per output device), **loudness normalization** (BS.1770 measurement of each track, stored locally, aligned to -14 LUFS with peak-limited boost), and **night mode** (dynamic range compression).
- **Jump to chorus**, **playback speed** (0.5–2×, pitch preserved) and **A-B loop**.
- **Sleep timer** and **music alarm** (resumes playback with a fade-in at a scheduled time).
- **Listening statistics** stored locally in IndexedDB, a weekday × hour heatmap, and shareable **listening reports** (rendered to PNG).
- **Fade on pause / resume**, **auto-pause when the output device disconnects**, **per-device volume memory**, **← / → seeking**, a **diagnostics** page and an optional **update check** (reads `version.json` from this repo at most once a day).
- Every feature can be toggled in *Settings → 汽水增强*.

It hooks the app's single WebAudio `AudioContext` (`setSinkId()`, a loudness-meter / EQ / compressor / master-gain chain and an AudioWorklet tap for AirPlay) and the app's own service container (exposed through a global factory) to control playback. The script is injected into the app's hot-update package (`~/Library/Application Support/SodaMusic/Packages/<version>/main.asar`); the signed app bundle is never touched. A LaunchAgent re-applies the patch whenever the app downloads a new hot-update package.

Install: `curl -fsSL https://raw.githubusercontent.com/Kuma1338/qishui-music-audio-output/main/install.sh | zsh` (append `-s -- --with-airplay` for AirPlay), then quit (⌘Q) and reopen Soda Music. Uninstall: `~/Library/Application Support/SodaAudioOutput/uninstall.sh`.

Unofficial project, not affiliated with Soda Music or Beijing Douyin Technology Co., Ltd. Use at your own risk.
