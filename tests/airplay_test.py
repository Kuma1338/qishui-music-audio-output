"""AirPlay 助手的集成测试：用 pyatv 源码里的虚拟 RAOP 接收端（只在 127.0.0.1），不连接任何真实设备。

用法：tests/run-airplay.sh（会准备 pyatv 源码和 Python 环境）
需要环境变量 PYATV_SRC 指向 pyatv 源码目录（含 tests/fake_device）。
"""
import asyncio
import math
import os
import struct
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.environ["PYATV_SRC"])
sys.path.insert(0, os.path.join(HERE, "..", "airplay"))

import aiohttp  # noqa: E402
from aiohttp import web  # noqa: E402
from pyatv.const import Protocol  # noqa: E402
from tests.fake_device import FakeAppleTV  # noqa: E402  pyatv 源码里的虚拟设备

RESULTS = []


def ok(name, cond, info=None):
    RESULTS.append(("PASS" if cond else "FAIL") + "  " + name + (f"  → {info}" if not cond and info is not None else ""))


def sine_chunk(start, frames, freq=1000.0, amp=8000):
    out = bytearray()
    for i in range(frames):
        v = int(amp * math.sin(2 * math.pi * freq * (start + i) / 44100))
        out += struct.pack("<hh", v, -v)  # 右声道反相，用来确认左右声道没有错位
    return bytes(out)


async def main():
    loop = asyncio.get_running_loop()
    fake = FakeAppleTV(loop, test_mode=False)
    fake.add_service(Protocol.RAOP)
    await fake.start()
    state = fake.get_state(Protocol.RAOP)
    os.environ["SAO_AIRPLAY_TEST"] = f"虚拟接收端@127.0.0.1:{fake.get_port(Protocol.RAOP)}"

    import soda_airplay as sa  # 环境变量设好后再导入

    # LiveSource：数据不够时补静音、缓冲过长时丢旧数据
    src = sa.LiveSource(sa._metadata({}), lambda: None)
    frames = await src.readframes(352)
    ok("实时音频源：没有数据时补静音", frames == b"\x00" * 352 * 4)
    src.feed(b"\x01" * (44100 * 4 * 2))
    ok("实时音频源：缓冲超过 1 秒时只保留 0.2 秒", len(src._buf) == 44100 * 4 // 5, len(src._buf))
    await src.close()
    ok("实时音频源：关闭后结束", await src.readframes(352) == b"")

    runner = web.AppRunner(sa.make_app())
    await runner.setup()
    site = web.TCPSite(runner, "127.0.0.1", 0)
    await site.start()
    port = site._server.sockets[0].getsockname()[1]
    url = f"http://127.0.0.1:{port}/ws"

    async with aiohttp.ClientSession() as http:
        try:
            async with http.ws_connect(url, origin="https://evil.example"):
                ok("拒绝非汽水音乐页面的连接", False)
        except aiohttp.WSServerHandshakeError as exc:
            ok("拒绝非汽水音乐页面的连接", exc.status == 403, exc.status)

        async with http.ws_connect(url, origin="app://resources") as ws:
            await ws.send_json({"type": "hello"})
            hello = await ws.receive_json()
            ok("握手", hello.get("type") == "hello" and hello.get("version") == 2, hello)
            await ws.send_json({"type": "list"})
            devs = await ws.receive_json()
            ok("测试模式只列出虚拟接收端", devs.get("type") == "devices" and [d["name"] for d in devs["devices"]] == ["虚拟接收端"], devs)

            states = []
            msgs = []

            async def wait_state(target, timeout=15):
                end = loop.time() + timeout
                while loop.time() < end:
                    msg = await asyncio.wait_for(ws.receive_json(), max(0.1, end - loop.time()))
                    msgs.append(msg)
                    states.append(msg.get("state"))
                    if msg.get("state") in (target, "error"):
                        return msg
                return None

            # 连接时带上设备音量 80%（AirPlay 音量 0～100% 对应 -30～0 dB）
            await ws.send_json({"type": "connect", "id": devs["devices"][0]["id"], "meta": {"title": "测试歌曲", "artist": "测试歌手"}, "volume": 80})
            st = await wait_state("streaming")
            ok("连接并开始推流", bool(st) and st.get("state") == "streaming", states)
            ok("推流开始时报告延迟（约 1.5 秒以上）", bool(st) and 1.0 <= float(st.get("latency") or 0) <= 4.0, st)
            ok("连接时设置设备音量 80% → -6 dB", abs(state.volume - (-6.0)) < 0.05, state.volume)

            sent = 0
            for i in range(25):  # 2.5 秒，按实时节奏每 100 毫秒发一块
                await ws.send_bytes(sine_chunk(sent, 4410))
                sent += 4410
                if i == 5:
                    await ws.send_json({"type": "volume", "value": 50})
                await asyncio.sleep(0.1)
            await asyncio.sleep(1.5)
            ok("推流中调节设备音量 50% → -15 dB", abs(state.volume - (-15.0)) < 0.05, state.volume)
            await ws.send_json({"type": "stop"})
            st = await wait_state("idle")
            ok("停止推流", bool(st) and st.get("state") == "idle", states)
            lat = [m for m in msgs if m.get("type") == "latency"]
            ok("推流途中定时报告延迟", bool(lat) and all(1.0 <= float(m.get("value") or 0) <= 4.0 for m in lat), msgs)

    raw = state.raw_audio
    n = len(raw) // 4
    samples = struct.unpack(f"<{n * 2}h", raw[: n * 4])
    left, right = samples[0::2], samples[1::2]
    ok("接收端收到的音频 ≥ 2 秒", n / 44100 >= 2.0, round(n / 44100, 2))
    loud = [i for i, x in enumerate(left) if abs(x) > 4000]
    ok("收到的不是静音", len(loud) > 44100, len(loud))
    if loud:
        seg = left[loud[0]: loud[0] + 44100]
        crossings = sum(1 for a, b in zip(seg, seg[1:]) if a < 0 <= b)
        ok("频率约 1 kHz（过零点）", 980 <= crossings <= 1020, crossings)
        peak = max(abs(x) for x in seg)
        ok("幅度保持（约 8000）", 7600 <= peak <= 8100, peak)
        rseg = right[loud[0]: loud[0] + 44100]
        ok("左右声道没有错位（右声道反相）", all(abs(a + b) <= 2 for a, b in zip(seg, rseg)))

    await runner.cleanup()
    await fake.stop()
    print("\n".join(RESULTS))
    passed = sum(r.startswith("PASS") for r in RESULTS)
    failed = len(RESULTS) - passed
    print(f"—— {passed} 通过，{failed} 失败")
    return 0 if failed == 0 else 1


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
