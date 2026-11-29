# 汽水音乐 · 音频输出选择

给 **汽水音乐（Soda Music）Mac 版** 加一个类似 Apple Music 的「音频输出」菜单：在播放栏里直接选汽水音乐用哪个设备出声——内建扬声器、蓝牙耳机 / 音箱、USB 声卡、显示器（HDMI / DisplayPort）……

**只切换汽水音乐自己的输出，不改系统默认输出，也不影响其它 App。** 比如系统声音留在电脑扬声器上，汽水音乐单独走蓝牙音箱。

![预览](docs/preview.png)

> 非官方项目，与汽水音乐、北京抖音科技有限公司无关。
> 不修改 App 本体，不调用汽水音乐的任何网络接口，不涉及会员、版权内容或账号。

## 功能

- 播放栏音量按钮左边多一个「音频输出」按钮，外观沿用汽水音乐原生按钮的样式
- 「跟随系统」= 原来的行为；也可以指定任意一个输出设备，选中后按钮高亮
- 选择会被记住，重启汽水音乐后仍然有效
- 选中的设备断开时，自动临时改用系统输出；重新连上后自动切回（蓝牙设备重新配对也能认出来）
- 汽水音乐下载新的热更新包后，自动重新打补丁

## 安装

要求：

- macOS，已安装汽水音乐 Mac 版
- 汽水音乐至少联网打开过一次（让它下载热更新包，原因见[限制](#限制)）

打开「终端」，运行：

```sh
curl -fsSL https://raw.githubusercontent.com/Kuma1338/qishui-music-audio-output/main/install.sh | zsh
```

也可以先下载再安装：

```sh
git clone https://github.com/Kuma1338/qishui-music-audio-output.git
cd qishui-music-audio-output
./install.sh
```

装好后 **完全退出汽水音乐（⌘Q）再重新打开**，播放栏音量按钮左边就是新按钮。

macOS 可能会提示「已添加后台项目：soda-audio-output-agent」。这是自动补丁服务，请保持允许（系统设置 → 通用 → 登录项与扩展）；关掉它不影响已有补丁，只是汽水音乐热更新后不会自动补回来。

## 卸载

```sh
~/Library/Application\ Support/SodaAudioOutput/uninstall.sh
```

然后完全退出并重新打开汽水音乐，即恢复原样。

## 工作原理

汽水音乐是 Electron 应用，所有播放都经过同一个 WebAudio `AudioContext`（`<video>` → MediaElementSource → 音效 → 音量 → 输出）。
注入的脚本 `src/soda-audio-output.js` 在页面脚本运行之前接管 `AudioContext`，再用 Chromium 的 `AudioContext.setSinkId()` 把它路由到选中的 CoreAudio 设备——这和浏览器网页选择扬声器用的是同一个标准接口。

汽水音乐的界面代码并不在 App 本体里，而是来自它下载到用户目录的**热更新包**：

```
~/Library/Application Support/SodaMusic/Packages/<版本>/main.asar
```

`src/patcher.js` 往这个 `main.asar` 里追加脚本，并在 `main.html` 的 `<head>` 最前面引用它：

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

## 兼容性

已测试：汽水音乐 3.7.0（App 本体）+ 热更新包 3.8.0、3.9.0，macOS 26，Apple Silicon。
Intel Mac 理论上可用，未实测。仅支持 Mac 版。

## 限制

- **不支持 AirPlay（HomePod、Apple TV、AirPlay 电视等）。** macOS 没有向第三方应用开放「只把某个 App 的声音投到 AirPlay」的能力，Apple Music 用的是系统私有接口。需要的话可以在控制中心「声音」里把系统输出切到 AirPlay 设备，汽水音乐选「跟随系统」即可。
- **需要热更新包。** 汽水音乐只有在热更新包版本**高于** App 本体时才会使用热更新包。刚装好最新版、还没收到过热更新时，汽水音乐用的是 App 本体里的代码，补丁没有落脚点，按钮不会出现；等它下载到下一个热更新包，补丁服务会自动打上，重启即可。同理，如果 App 本体被升级到和热更新包相同的版本，按钮会暂时消失，直到下一个热更新包。
- **依赖汽水音乐的内部实现。** 如果汽水音乐大改播放器或播放栏，按钮可能不出现（不会影响正常播放）。欢迎提 issue。

## 常见问题

**按钮没出现？**
先完全退出（⌘Q）再打开汽水音乐。还不行就看 `soda-audio-output-agent status` 和日志 `~/Library/Logs/soda-audio-output.log`：如果显示没有热更新包，见上面的[限制](#限制)。

**怎么确认真的只改了汽水音乐？**
运行 `swift tools/audio-routes.swift`（需要 Xcode 或 Command Line Tools），会列出每个正在出声的进程实际输出到哪个设备。汽水音乐的声音来自 `com.soda.music.helper`。

**会不会影响账号？**
本项目只在本地改变声音输出设备，不碰网络请求、账号、会员和版权保护相关逻辑。但它确实修改了客户端代码，这可能违反汽水音乐的用户协议，客户端内置的安全组件理论上也能察觉。请自行判断，风险自负。

## 开发

```sh
tests/run.sh          # 用无头 Chrome 跑功能脚本的测试（模拟设备，不碰真实硬件）
```

- `src/soda-audio-output.js` —— 注入到汽水音乐里的功能脚本（按钮、菜单、路由）
- `src/patcher.js` —— 零依赖的 asar 补丁程序：`patch` / `unpatch` / `status`
- `src/soda-audio-output-agent` —— LaunchAgent 入口，负责找到汽水音乐并运行 patcher
- `docs/preview.html` —— 生成 `docs/preview.png` 的模拟页面

调试小提示：汽水音乐带 `--remote-debugging-port` 启动会直接崩溃（反调试），可以用 `ELECTRON_ENABLE_LOGGING=1` 启动看控制台输出，或在 DevTools 控制台里用 `__sodaAudioOutput.state()` 查看状态。

## License

[MIT](LICENSE)

---

## English

**Soda Music · Audio Output Picker** — adds an Apple-Music-style output device menu to the macOS client of Soda Music (汽水音乐). Pick which output device *only Soda Music* plays to (built-in speakers, Bluetooth, USB DAC, HDMI/DisplayPort…) without changing the system default output.

It works by hooking the app's single WebAudio `AudioContext` and calling Chromium's `AudioContext.setSinkId()`. The script is injected into the app's hot-update package (`~/Library/Application Support/SodaMusic/Packages/<version>/main.asar`); the signed app bundle is never touched. A LaunchAgent re-applies the patch whenever the app downloads a new hot-update package.

Install: `curl -fsSL https://raw.githubusercontent.com/Kuma1338/qishui-music-audio-output/main/install.sh | zsh` (or clone and run `./install.sh`), then quit (⌘Q) and reopen Soda Music. Uninstall: `~/Library/Application Support/SodaAudioOutput/uninstall.sh`.

AirPlay receivers are not supported (macOS offers no public per-app AirPlay routing). Unofficial project, not affiliated with Soda Music or Beijing Douyin Technology Co., Ltd. Use at your own risk.
