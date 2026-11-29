<div align="center">

<img src="docs/brand/banner.webp" alt="汽水增强 (Soda Music Plus) — enhancements for Soda Music on macOS" width="100%">

<p>
  <a href="https://github.com/Kuma1338/qishui-music-audio-output/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/Kuma1338/qishui-music-audio-output?style=flat-square&label=release&labelColor=1c2452&color=ff4f7b"></a>
  <a href="https://github.com/Kuma1338/qishui-music-audio-output/actions/workflows/test.yml"><img alt="Tests" src="https://img.shields.io/github/actions/workflow/status/Kuma1338/qishui-music-audio-output/test.yml?branch=main&style=flat-square&label=tests&labelColor=1c2452"></a>
  <img alt="For Soda Music on macOS" src="https://img.shields.io/badge/for-Soda%20Music%20on%20macOS-6fe3ff?style=flat-square&logo=apple&logoColor=white&labelColor=1c2452">
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-ffb347?style=flat-square&labelColor=1c2452"></a>
</p>

**AirPlay, an equalizer, loudness normalization, speed & A-B loop, sleep timer & alarm and listening stats for the Mac client of Soda Music (汽水音乐)**<br>
<sub>Blended into the native UI · every feature can be switched off · the app bundle is never touched · your data stays on your Mac</sub>

[简体中文](README.md) · [**Install**](#install) · [Features](#features) · [Screenshots](#screenshots) · [Shortcuts](#keyboard-shortcuts) · [FAQ](#faq)

<br>

<img src="docs/brand/showcase.webp" alt="Previews: output picker with AirPlay, listening stats with heatmap, equalizer with loudness normalization" width="100%">

</div>

> [!NOTE]
> Unofficial open-source project, not affiliated with Soda Music or Beijing Douyin Technology Co., Ltd. It never calls the app's network APIs and has nothing to do with accounts, memberships or copy protection. Like the app itself, the mod's interface is in Chinese. Song titles, artists and device names in the screenshots are made up.

## Features

<table>
<tr>
<td width="50%" valign="top">

<img src="docs/brand/icon-sound.svg" width="44" alt=""><br>
<b>Sound</b> · <sub>only Soda Music's own audio</sub>

- **Output picker**: switch Soda Music's output device from the player bar, Apple Music style, without touching the system default or other apps
- **AirPlay** (experimental): stream to HomePod, Apple TV and AirPlay speakers; uses the device's own volume and delays the lyrics to match what you hear
- **10-band equalizer**: 14 presets, automatic clipping protection, optionally remembered per output device
- **Loudness normalization**: measures every track and aligns it to -14 LUFS
- **Night mode**: gentle compression, so quiet parts are clearer and loud parts softer

</td>
<td width="50%" valign="top">

<img src="docs/brand/icon-play.svg" width="44" alt=""><br>
<b>Playback</b> · <sub>finer control over every track</sub>

- **Jump to chorus**: a chorus marker on the progress bar; click it or press J, or start every song at its chorus
- **Playback speed**: 0.5–2×, pitch preserved
- **A-B loop**: repeat a section to practice
- **Fades** on pause and resume
- **Auto-pause** when the output device disconnects, **per-device volume**, **← / → seeking**

</td>
</tr>
<tr>
<td width="50%" valign="top">

<img src="docs/brand/icon-time.svg" width="44" alt=""><br>
<b>Time</b> · <sub>bedtime and mornings</sub>

- **Sleep timer**: 15–90 minutes, end of the current track or a custom length; fades out over the last 30 seconds
- **Music alarm**: resumes playback at a set time with a gentle fade-in, on the weekdays you choose

</td>
<td width="50%" valign="top">

<img src="docs/brand/icon-record.svg" width="44" alt=""><br>
<b>Records</b> · <sub>stored only on this Mac</sub>

- **Listening stats**: listening time, plays, top songs and artists
- **Weekly heatmap**: when you listen, by weekday and hour
- **Listening reports**: this month, last month, this year or last year, saved as an image
- **Diagnostics** and an optional **update check**

</td>
</tr>
</table>

Every feature can be toggled in Soda Music under **Settings → 汽水增强**.

## Screenshots

| Output picker (with AirPlay) | Speed & A-B loop | Sleep timer & alarm |
| :---: | :---: | :---: |
| ![Output picker](docs/preview-output.png) | ![Speed and loop](docs/preview-speed.png) | ![Sleep timer](docs/preview-timer.png) |

| Equalizer & loudness | Music alarm | Listening report |
| :---: | :---: | :---: |
| ![Equalizer](docs/preview-eq.png) | ![Music alarm](docs/preview-alarm.png) | ![Listening report](docs/preview-report.png) |

| Listening stats | Settings → 汽水增强 |
| :---: | :---: |
| ![Listening stats](docs/preview-stats.png) | ![Settings](docs/preview-settings.png) |

## Install

Requirements: macOS with Soda Music for Mac installed and opened online at least once, so that it has downloaded its hot-update package (see [Limitations](#limitations)).

Open Terminal and run:

```sh
curl -fsSL https://raw.githubusercontent.com/Kuma1338/qishui-music-audio-output/main/install.sh | zsh
```

To include the optional AirPlay component:

```sh
curl -fsSL https://raw.githubusercontent.com/Kuma1338/qishui-music-audio-output/main/install.sh | zsh -s -- --with-airplay
```

> [!TIP]
> After installing, **quit Soda Music completely (⌘Q) and reopen it.**

Three new buttons appear to the left of the volume button (speed, timer, output), 「听歌统计」 appears in the sidebar under 「我的音乐」, and a 「汽水增强」 section appears at the end of Settings. Run the same command again to upgrade.

macOS may report that a background item was added: that is the auto-patch service (and the AirPlay helper). Keep it allowed in System Settings → General → Login Items & Extensions.

## Uninstall

```sh
~/Library/Application\ Support/SodaAudioOutput/uninstall.sh
```

Then quit and reopen Soda Music. Listening stats and loudness measurements stay in the app's own data folder and come back if you reinstall.

## Keyboard shortcuts

| Key | Action |
| --- | --- |
| ← / → | Back / forward 10 seconds (hold ⇧ for 30) |
| J | Jump to the chorus |
| L | Set point A → set point B and start looping → stop looping |
| [ / ] | Slower / faster (0.5, 0.75, 1, 1.25, 1.5, 2×) |

Soda Music's own shortcuts take precedence, and nothing fires while you are typing.

## AirPlay

macOS has no public API that lets an app send only its own audio to AirPlay, so a small local helper does it: the mod captures Soda Music's audio after its master volume and streams it to the helper (`airplay/soda_airplay.py`), which uses [pyatv](https://github.com/postlund/pyatv) (MIT) to send it to the chosen device. The helper only listens on `127.0.0.1:17611` and only accepts connections from Soda Music's page.

> [!WARNING]
> **Experimental.** End-to-end tests run against pyatv's virtual AirPlay receiver; real devices have not been widely tested yet. Feedback is welcome.

AirPlay adds about two seconds of latency. Devices that require a password or restrict access (for example a HomePod limited to household members) may refuse the connection; allow everyone on the same network in the Home app and try again.

## How it works

<details>
<summary>Show details</summary>

Soda Music is an Electron app whose UI code is loaded from a downloadable hot-update package (`~/Library/Application Support/SodaMusic/Packages/<version>/main.asar`). `src/patcher.js` appends `soda-audio-output.js` to that archive and loads it first in `main.html`:

- **Audio**: all playback goes through a single WebAudio `AudioContext`. The script reroutes its output through its own chain: loudness meter → normalization gain → preamp → 10 biquad filters → (compressor) → master gain → local output. Output devices are switched with `AudioContext.setSinkId()`, and an AudioWorklet tap after the master gain feeds AirPlay.
- **Playback control**: the app exposes its service container through a global factory; the script uses it to call the same player, volume, seek and toast services the app itself uses.
- **UI**: buttons and settings rows copy the scoped style attributes of neighbouring native components, so they look native and come back after re-renders.
- If a future app update removes something the mod relies on, that feature switches itself off without affecting playback. *Settings → 汽水增强 → 诊断信息* shows what is hooked.

The signed app bundle is never modified. A LaunchAgent re-applies the patch whenever the app downloads a new hot-update package.

</details>

## Limitations

- **A hot-update package is required.** Soda Music only uses a hot-update package that is newer than the app bundle. Right after the bundle itself updates (for example to 3.9.0 while the package is still 3.8.0), the features disappear until the next hot-update package arrives; the patch service then applies itself automatically.
- The mod depends on the app's internals; a major redesign may break individual features (playback keeps working).
- The music alarm needs Soda Music to be running and the Mac to be awake.
- The sleep timer and playback speed are not kept across restarts.

## FAQ

**The buttons don't show up.**
Quit Soda Music with ⌘Q and reopen it. If they still don't appear, run `~/Library/Application\ Support/SodaAudioOutput/soda-audio-output-agent status`; it explains when the hot-update package is missing or older than the app bundle.

**Everything got quieter after turning on loudness normalization.**
Many tracks are mastered very loud (around -8 LUFS); aligning them to -14 LUFS makes them quieter. Turn up Soda Music's volume once and tracks will stay consistent.

**Can this affect my account?**
The mod only handles audio output and playback control locally and doesn't touch network requests, accounts, memberships or copy protection. It does modify client code, which may violate the app's terms, and the app's security components could in theory detect it. Use at your own risk.

## License

[MIT](LICENSE)

<div align="center">
<br>
<img src="docs/brand/logo.svg" width="64" alt="Soda Music Plus logo"><br>
<sub>汽水增强 (Soda Music Plus) · unofficial open-source project, not affiliated with Soda Music or Beijing Douyin Technology Co., Ltd.</sub>
</div>
