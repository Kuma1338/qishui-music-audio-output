#!/usr/bin/env python3
"""汽水增强 · AirPlay 助手

在 127.0.0.1 上提供一个 WebSocket 服务：
  汽水音乐里注入的脚本把正在播放的声音（44.1 kHz / 16 位 / 立体声 PCM）实时发过来，
  这里用 pyatv（MIT）推送到选中的 AirPlay 设备（HomePod、Apple TV、支持 AirPlay 的电视 / 音箱）。
  也负责调节设备音量，并估算整条链路的延迟（汽水增强用它让歌词和声音对齐）。

消息（JSON 文本帧；音频是二进制帧）：
  → hello / list {refresh} / connect {id, meta, volume?} / volume {value: 0～100} / stop
  ← hello {version, pyatv} / devices {devices, error?} / state {state, …} / latency {value: 秒}

安全：只监听本机回环地址，只接受来自汽水音乐页面（Origin: app://resources）的连接。
测试：设置 SAO_AIRPLAY_TEST="名称@127.0.0.1:端口" 可以只连接本机的虚拟接收端（不扫描局域网）。
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
import sys
import time
from typing import Awaitable, Callable, Optional

from aiohttp import WSMsgType, web

import pyatv
from pyatv.conf import AppleTV, ManualService
from pyatv.const import Protocol
from pyatv.interface import MediaMetadata
from pyatv.protocols import raop as _raop
from pyatv.protocols.raop.audio_source import AudioSource

PROTOCOL_VERSION = 2
HOST = "127.0.0.1"
PORT = int(os.environ.get("SAO_AIRPLAY_PORT", "17611"))
ALLOWED_ORIGINS = {"app://resources"}
RATE, CHANNELS, WIDTH = 44100, 2, 2
FRAME = CHANNELS * WIDTH
SCAN_TTL = 30.0
DEFAULT_LATENCY = 1.5   # pyatv 的 RAOP 默认延迟：(22050 + 采样率) 帧

log = logging.getLogger("soda-airplay")

Notify = Callable[..., Awaitable[None]]


class LiveSource(AudioSource):
    """实时音频源：从 WebSocket 收到的 PCM 先放进缓冲，pyatv 按实时节奏取走。

    取不到足够数据时补静音（保持节奏，不中断推流）；缓冲超过 1 秒时丢掉最旧的数据，
    避免两边时钟的细微差异把延迟越拖越长。
    """

    def __init__(self, metadata: MediaMetadata, on_first_read: Callable[[], None]):
        self._buf = bytearray()
        self._event = asyncio.Event()
        self._closed = False
        self._metadata = metadata
        self._on_first_read = on_first_read
        self._started = False
        self.max_bytes = RATE * FRAME          # 1 秒
        self.keep_bytes = RATE * FRAME // 5    # 丢弃时保留 0.2 秒
        self.avg_buffered = 0.0                # 缓冲里平均积压的秒数（估算延迟用）

    def feed(self, data: bytes) -> None:
        if self._closed:
            return
        self._buf += data
        if len(self._buf) > self.max_bytes:
            del self._buf[: len(self._buf) - self.keep_bytes]
        self._event.set()

    async def readframes(self, nframes: int) -> bytes:
        if not self._started:
            self._started = True
            self._on_first_read()
        if self._closed:
            return self.NO_FRAMES
        need = nframes * FRAME
        if len(self._buf) < need:
            try:
                await asyncio.wait_for(self._wait_for(need), 0.05)
            except asyncio.TimeoutError:
                pass
        if self._closed:
            return self.NO_FRAMES
        if len(self._buf) >= need:
            out = bytes(self._buf[:need])
            del self._buf[:need]
        else:
            out = bytes(self._buf) + b"\x00" * (need - len(self._buf))
            self._buf.clear()
        self.avg_buffered = self.avg_buffered * 0.98 + (len(self._buf) / FRAME / RATE) * 0.02
        return out

    async def _wait_for(self, need: int) -> None:
        while len(self._buf) < need and not self._closed:
            self._event.clear()
            await self._event.wait()

    async def get_metadata(self) -> MediaMetadata:
        return self._metadata

    async def close(self) -> None:
        self._closed = True
        self._event.set()

    @property
    def sample_rate(self) -> int:
        return RATE

    @property
    def channels(self) -> int:
        return CHANNELS

    @property
    def sample_size(self) -> int:
        return WIDTH

    @property
    def duration(self) -> int:
        return 0


# pyatv 的 stream_file 会把输入交给 open_source 打开；遇到 LiveSource 直接用，不再解码
_orig_open_source = _raop.open_source


async def _open_source(file, *args, **kwargs):
    if isinstance(file, LiveSource):
        rate, channels, width = (list(args) + [None, None, None])[:3]
        if (rate, channels, width) not in ((RATE, CHANNELS, WIDTH), (None, None, None)):
            log.warning("设备要求的音频格式是 %s/%s/%s，与 44100/2/2 不同", rate, channels, width)
        return file
    return await _orig_open_source(file, *args, **kwargs)


_raop.open_source = _open_source


def _local_addresses() -> set:
    addrs = set()
    try:
        import ifaddr  # pyatv 的依赖

        for adapter in ifaddr.get_adapters():
            for ip in adapter.ips:
                if isinstance(ip.ip, str):
                    addrs.add(ip.ip)
    except Exception:  # pylint: disable=broad-except
        pass
    return addrs


def _test_devices() -> Optional[list]:
    """SAO_AIRPLAY_TEST="名称@127.0.0.1:端口[,…]"：本机虚拟接收端，用于测试。"""
    spec = os.environ.get("SAO_AIRPLAY_TEST")
    if not spec:
        return None
    confs = []
    for i, item in enumerate(filter(None, (s.strip() for s in spec.split(",")))):
        name, _, hostport = item.rpartition("@")
        host, _, port = hostport.rpartition(":")
        conf = AppleTV(host, name or f"测试接收端 {i + 1}")
        conf.add_service(ManualService(f"sao-test-{i}", Protocol.RAOP, int(port), {"et": "0", "am": "SodaTestReceiver"}))
        confs.append(conf)
    return confs


def _describe(conf) -> dict:
    service = conf.get_service(Protocol.RAOP)
    props = dict(service.properties) if service else {}
    model = props.get("am", "")
    friendly = {"AudioAccessory5,1": "HomePod mini", "AudioAccessory6,1": "HomePod", "AudioAccessory1,1": "HomePod"}.get(model, "")
    if not friendly and model.startswith("AppleTV"):
        friendly = "Apple TV"
    return {
        "id": (service.identifier if service and service.identifier else conf.identifier) or conf.name,
        "name": conf.name,
        "model": friendly or ("AirPlay 设备" if not model else model),
        "address": str(conf.address),
    }


def _metadata(meta: Optional[dict]) -> MediaMetadata:
    meta = meta or {}
    return MediaMetadata(title=meta.get("title") or None, artist=meta.get("artist") or None, album=meta.get("album") or None)


def _stream_latency(atv) -> float:
    """pyatv 告诉设备的播放延迟（秒）；拿不到时用默认值。"""
    try:
        ctx = atv.stream.get(Protocol.RAOP).playback_manager.context
        if ctx.latency and ctx.sample_rate:
            return float(ctx.latency) / float(ctx.sample_rate)
    except Exception:  # pylint: disable=broad-except
        pass
    return DEFAULT_LATENCY


def _clamp_volume(value) -> Optional[float]:
    try:
        v = float(value)
    except (TypeError, ValueError):
        return None
    if v != v:  # NaN
        return None
    return max(0.0, min(100.0, v))


def _friendly_error(exc: Exception) -> str:
    text = str(exc) or exc.__class__.__name__
    lowered = text.lower()
    if "password" in lowered or "auth" in lowered or "403" in lowered or "401" in lowered:
        return "设备需要密码或配对，暂不支持（可在设备的 AirPlay 设置里允许所有人访问）"
    if "timeout" in lowered or "timed out" in lowered:
        return "连接超时"
    if "refused" in lowered or "unreachable" in lowered:
        return "无法连接到设备"
    return text[:120]


class Session:
    """一次 AirPlay 推流。"""

    def __init__(self, conf, meta: dict, notify: Notify, send=None, volume: Optional[float] = None):
        self.conf = conf
        self.notify = notify
        self.send = send
        self.volume = volume
        self.atv = None
        self.task: Optional[asyncio.Task] = None
        self._latency_task: Optional[asyncio.Task] = None
        self.base_latency = DEFAULT_LATENCY
        self.source = LiveSource(_metadata(meta), self._on_streaming)
        self.metadata = _metadata(meta)

    def latency(self) -> float:
        """整条链路的延迟估计：设备播放延迟 + 缓冲积压 + 采集分块。"""
        return round(self.base_latency + self.source.avg_buffered + 0.1, 2)

    def _on_streaming(self) -> None:
        if self.atv is not None:
            self.base_latency = _stream_latency(self.atv)
        loop = asyncio.get_running_loop()
        loop.create_task(self.notify("streaming", name=self.conf.name, latency=self.latency()))
        if self.send is not None and self._latency_task is None:
            self._latency_task = loop.create_task(self._report_latency())

    async def _report_latency(self) -> None:
        await asyncio.sleep(2)
        while not self.source._closed:
            try:
                await self.send({"type": "latency", "value": self.latency()})
            except Exception:  # pylint: disable=broad-except
                return
            await asyncio.sleep(5)

    async def _apply_volume(self) -> None:
        if self.volume is None or self.atv is None:
            return
        try:
            await self.atv.audio.set_volume(self.volume)
        except Exception as exc:  # pylint: disable=broad-except
            log.info("设置设备音量失败：%s", exc)

    async def set_volume(self, value: float) -> None:
        self.volume = value
        await self._apply_volume()

    async def run(self) -> None:
        try:
            await self.notify("connecting", name=self.conf.name)
            self.atv = await pyatv.connect(self.conf, asyncio.get_running_loop())
            await self._apply_volume()
            try:
                await self.atv.stream.stream_file(self.source, metadata=self.metadata)
            except Exception as exc:  # pylint: disable=broad-except
                # 有的设备不接受歌名等元数据：去掉元数据重试一次
                if "SET_PARAMETER" not in str(exc) or self.source._closed:
                    raise
                log.info("设备不接受元数据，去掉后重试：%s", exc)
                await self._close_atv()
                self.source = LiveSource(MediaMetadata(), self._on_streaming)
                self.atv = await pyatv.connect(self.conf, asyncio.get_running_loop())
                await self._apply_volume()
                await self.atv.stream.stream_file(self.source, metadata=MediaMetadata())
            await self.notify("idle")
        except asyncio.CancelledError:
            raise
        except Exception as exc:  # pylint: disable=broad-except
            log.warning("AirPlay 推流出错：%s", exc, exc_info=log.isEnabledFor(logging.DEBUG))
            await self.notify("error", message=_friendly_error(exc))
        finally:
            if self._latency_task is not None:
                self._latency_task.cancel()
            await self._close_atv()

    async def _close_atv(self) -> None:
        if self.atv is not None:
            atv, self.atv = self.atv, None
            try:
                await asyncio.gather(*atv.close(), return_exceptions=True)
            except Exception:  # pylint: disable=broad-except
                pass

    async def stop(self) -> None:
        await self.source.close()
        if self._latency_task is not None:
            self._latency_task.cancel()
        if self.task and not self.task.done():
            try:
                await asyncio.wait_for(asyncio.shield(self.task), 3)
            except (asyncio.TimeoutError, asyncio.CancelledError):
                self.task.cancel()
                try:
                    await self.task
                except (asyncio.CancelledError, Exception):  # pylint: disable=broad-except
                    pass
        await self._close_atv()


class Bridge:
    def __init__(self) -> None:
        self.session: Optional[Session] = None
        self.owner = None
        self._confs: dict = {}
        self._scanned_at = 0.0
        self._devices: list = []
        self._scan_lock = asyncio.Lock()

    async def scan(self, force: bool = False) -> list:
        async with self._scan_lock:
            if not force and self._devices and time.monotonic() - self._scanned_at < SCAN_TTL:
                return self._devices
            confs = _test_devices()
            if confs is None:
                found = await pyatv.scan(asyncio.get_running_loop(), timeout=3, protocol=Protocol.RAOP)
                local = _local_addresses()
                confs = [c for c in found if str(c.address) not in local]
            self._confs = {}
            devices = []
            for conf in confs:
                info = _describe(conf)
                self._confs[info["id"]] = conf
                devices.append(info)
            devices.sort(key=lambda d: d["name"])
            self._devices, self._scanned_at = devices, time.monotonic()
            return devices

    async def start(self, owner, device_id: str, meta: dict, notify: Notify, send=None, volume: Optional[float] = None) -> None:
        await self.stop()
        conf = self._confs.get(device_id)
        if conf is None:
            await self.scan(force=True)
            conf = self._confs.get(device_id)
        if conf is None:
            await notify("error", message="找不到这个 AirPlay 设备，请重新打开菜单刷新")
            return
        self.owner = owner
        self.session = Session(conf, meta, notify, send, volume)
        self.session.task = asyncio.get_running_loop().create_task(self.session.run())

    async def set_volume(self, owner, value: Optional[float]) -> None:
        if value is not None and self.session is not None and owner is self.owner:
            await self.session.set_volume(value)

    def feed(self, owner, data: bytes) -> None:
        if self.session is not None and owner is self.owner:
            self.session.source.feed(data)

    async def stop(self, owner=None) -> None:
        if owner is not None and owner is not self.owner:
            return
        session, self.session, self.owner = self.session, None, None
        if session is not None:
            await session.stop()


async def ws_handler(request: web.Request) -> web.StreamResponse:
    origin = request.headers.get("Origin", "")
    if origin not in ALLOWED_ORIGINS:
        log.warning("拒绝来自 %r 的连接", origin)
        return web.Response(status=403, text="forbidden")
    ws = web.WebSocketResponse(heartbeat=20, max_msg_size=4 * 1024 * 1024)
    await ws.prepare(request)
    bridge: Bridge = request.app["bridge"]

    async def send(obj: dict) -> None:
        if not ws.closed:
            await ws.send_json(obj)

    async def notify(state: str, **extra) -> None:
        await send({"type": "state", "state": state, **extra})

    try:
        async for msg in ws:
            if msg.type == WSMsgType.BINARY:
                bridge.feed(ws, msg.data)
            elif msg.type == WSMsgType.TEXT:
                try:
                    data = json.loads(msg.data)
                except ValueError:
                    continue
                kind = data.get("type")
                if kind == "hello":
                    await ws.send_json({"type": "hello", "version": PROTOCOL_VERSION, "pyatv": pyatv.const.__version__})
                elif kind == "list":
                    try:
                        devices = await bridge.scan(force=bool(data.get("refresh")))
                        await ws.send_json({"type": "devices", "devices": devices})
                    except Exception as exc:  # pylint: disable=broad-except
                        await ws.send_json({"type": "devices", "devices": [], "error": _friendly_error(exc)})
                elif kind == "connect":
                    await bridge.start(ws, str(data.get("id", "")), data.get("meta") or {}, notify, send, _clamp_volume(data.get("volume")))
                elif kind == "volume":
                    await bridge.set_volume(ws, _clamp_volume(data.get("value")))
                elif kind == "stop":
                    await bridge.stop(ws)
                    await notify("idle")
            elif msg.type == WSMsgType.ERROR:
                break
    finally:
        await bridge.stop(ws)  # 汽水音乐关闭或页面刷新：停止推流
    return ws


def make_app() -> web.Application:
    app = web.Application()
    app["bridge"] = Bridge()
    app.router.add_get("/ws", ws_handler)
    app.router.add_get("/health", lambda _: web.json_response({"ok": True, "version": PROTOCOL_VERSION}))
    return app


def main() -> None:
    logging.basicConfig(
        level=logging.DEBUG if os.environ.get("SAO_AIRPLAY_DEBUG") else logging.INFO,
        format="%(asctime)s %(levelname)s %(message)s",
        stream=sys.stderr,
    )
    log.info("汽水增强 AirPlay 助手启动：ws://%s:%d/ws（pyatv %s）", HOST, PORT, pyatv.const.__version__)
    web.run_app(make_app(), host=HOST, port=PORT, print=None, access_log=None)


if __name__ == "__main__":
    main()
