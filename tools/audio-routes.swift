// 列出正在输出声音的进程，以及它们各自输出到哪个设备。
// 用来确认「只改了汽水音乐」：汽水音乐的声音由 com.soda.music.helper（Chromium 音频服务）发出。
//
// 用法：swift tools/audio-routes.swift      （需要 Xcode 或 Command Line Tools）
import CoreAudio
import Foundation

func objects(_ obj: AudioObjectID, _ sel: AudioObjectPropertySelector,
             _ scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal) -> [AudioObjectID] {
    var addr = AudioObjectPropertyAddress(mSelector: sel, mScope: scope, mElement: kAudioObjectPropertyElementMain)
    var size: UInt32 = 0
    guard AudioObjectGetPropertyDataSize(obj, &addr, 0, nil, &size) == noErr, size > 0 else { return [] }
    var ids = [AudioObjectID](repeating: 0, count: Int(size) / MemoryLayout<AudioObjectID>.size)
    guard AudioObjectGetPropertyData(obj, &addr, 0, nil, &size, &ids) == noErr else { return [] }
    return ids
}

func u32(_ obj: AudioObjectID, _ sel: AudioObjectPropertySelector) -> UInt32 {
    var addr = AudioObjectPropertyAddress(mSelector: sel, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
    var value: UInt32 = 0
    var size = UInt32(MemoryLayout<UInt32>.size)
    AudioObjectGetPropertyData(obj, &addr, 0, nil, &size, &value)
    return value
}

func string(_ obj: AudioObjectID, _ sel: AudioObjectPropertySelector) -> String {
    var addr = AudioObjectPropertyAddress(mSelector: sel, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
    var value: Unmanaged<CFString>?
    var size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
    guard AudioObjectGetPropertyData(obj, &addr, 0, nil, &size, &value) == noErr, let v = value else { return "" }
    return v.takeRetainedValue() as String
}

let processes = objects(AudioObjectID(kAudioObjectSystemObject), kAudioHardwarePropertyProcessObjectList)
var found = false
for p in processes where u32(p, kAudioProcessPropertyIsRunningOutput) != 0 {
    found = true
    let pid = Int32(bitPattern: u32(p, kAudioProcessPropertyPID))
    let bundle = string(p, kAudioProcessPropertyBundleID)
    let devices = objects(p, kAudioProcessPropertyDevices, kAudioObjectPropertyScopeOutput).map { string($0, kAudioObjectPropertyName) }
    print("pid \(pid)\t\(bundle.isEmpty ? "-" : bundle)\t→ \(devices.isEmpty ? "?" : devices.joined(separator: ", "))")
}
if !found { print("当前没有进程在输出声音") }
