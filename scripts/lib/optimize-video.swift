import AVFoundation
import Foundation

func fail(_ message: String) -> Never {
    fputs("optimize-video error: \(message)\n", stderr)
    exit(1)
}

let args = CommandLine.arguments
guard args.count >= 3 else {
    fail("Usage: swift optimize-video.swift <srcMp4> <dstMp4> [maxBytes]")
}

let srcURL = URL(fileURLWithPath: args[1])
let dstURL = URL(fileURLWithPath: args[2])
let maxBytes: Int64 = args.count >= 4 ? (Int64(args[3]) ?? 45 * 1024 * 1024) : 45 * 1024 * 1024

let fm = FileManager.default
guard fm.fileExists(atPath: srcURL.path) else {
    fail("Source file does not exist: \(srcURL.path)")
}

let dstDir = dstURL.deletingLastPathComponent()
do {
    try fm.createDirectory(at: dstDir, withIntermediateDirectories: true)
} catch {
    fail("Failed to create output directory: \(error.localizedDescription)")
}

// Run AVAssetWriter inside an isolated OS temp directory so macOS faststart (.sb-*) scratch files
// never pollute the repository working tree and are always cleaned up unconditionally.
let workDir = fm.temporaryDirectory.appendingPathComponent("boxi-opt-\(ProcessInfo.processInfo.processIdentifier)-\(UUID().uuidString)")
do {
    try fm.createDirectory(at: workDir, withIntermediateDirectories: true)
} catch {
    fail("Failed to create scratch directory: \(error.localizedDescription)")
}
defer {
    try? fm.removeItem(at: workDir)
}

let tmpURL = workDir.appendingPathComponent("output.mp4")
var movedToDestination = false

let asset = AVURLAsset(url: srcURL)
let durationSeconds = CMTimeGetSeconds(asset.duration)
guard durationSeconds.isFinite && durationSeconds > 0.1 else {
    fail("Invalid source duration: \(durationSeconds)")
}

guard let videoTrack = asset.tracks(withMediaType: .video).first else {
    fail("Source file contains no video track")
}
let audioTrack = asset.tracks(withMediaType: .audio).first

// Compute scaled even dimensions capping at 1280x720 (preserving aspect ratio & natural orientation)
let natSize = videoTrack.naturalSize
let natW = abs(natSize.width)
let natH = abs(natSize.height)
guard natW > 0 && natH > 0 else {
    fail("Invalid video dimensions: \(natW)x\(natH)")
}

let isPortraitNatural = natH > natW
let maxW: CGFloat = isPortraitNatural ? 720.0 : 1280.0
let maxH: CGFloat = isPortraitNatural ? 1280.0 : 720.0
let scale = min(1.0, min(maxW / natW, maxH / natH))

func evenInt(_ val: CGFloat) -> Int {
    return max(2, Int(floor(val / 2.0) * 2.0))
}

let outW = evenInt(natW * scale)
let outH = evenInt(natH * scale)

// Dynamic target bitrate targeting <= 35 MiB (and safely under maxBytes)
let desiredTarget = min(35_000_000.0, max(12_000_000.0, durationSeconds * 185_000.0))
let cappedTarget = min(desiredTarget, Double(maxBytes) * 0.88)
let audioBitrate = audioTrack != nil ? 192_000 : 0
let rawVideoBitrate = (cappedTarget * 8.0 / durationSeconds) - Double(audioBitrate)
let videoBitrate = Int(min(1_800_000.0, max(550_000.0, rawVideoBitrate)))

let reader: AVAssetReader
do {
    reader = try AVAssetReader(asset: asset)
} catch {
    fail("Failed to create AVAssetReader: \(error.localizedDescription)")
}

let writer: AVAssetWriter
do {
    writer = try AVAssetWriter(outputURL: tmpURL, fileType: .mp4)
} catch {
    fail("Failed to create AVAssetWriter: \(error.localizedDescription)")
}
writer.shouldOptimizeForNetworkUse = true
writer.metadata = []

// Video Reader Output -> Writer Input
let videoReaderSettings: [String: Any] = [
    kCVPixelBufferPixelFormatTypeKey as String: Int(kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange)
]
let videoOutput = AVAssetReaderTrackOutput(track: videoTrack, outputSettings: videoReaderSettings)
videoOutput.alwaysCopiesSampleData = false
guard reader.canAdd(videoOutput) else {
    fail("Cannot add video reader output")
}
reader.add(videoOutput)

let videoCompression: [String: Any] = [
    AVVideoAverageBitRateKey: videoBitrate,
    AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel,
    AVVideoAllowFrameReorderingKey: true
]
let videoWriterSettings: [String: Any] = [
    AVVideoCodecKey: AVVideoCodecType.h264,
    AVVideoWidthKey: outW,
    AVVideoHeightKey: outH,
    AVVideoCompressionPropertiesKey: videoCompression
]
let videoInput = AVAssetWriterInput(mediaType: .video, outputSettings: videoWriterSettings)
videoInput.expectsMediaDataInRealTime = false
videoInput.transform = videoTrack.preferredTransform
guard writer.canAdd(videoInput) else {
    fail("Cannot add video writer input")
}
writer.add(videoInput)

// Optional Audio Reader Output -> Writer Input (192 kbps 44.1kHz Stereo AAC)
var audioOutput: AVAssetReaderTrackOutput? = nil
var audioInput: AVAssetWriterInput? = nil
if let aTrack = audioTrack {
    let audioReaderSettings: [String: Any] = [
        AVFormatIDKey: kAudioFormatLinearPCM,
        AVSampleRateKey: 44_100,
        AVNumberOfChannelsKey: 2,
        AVLinearPCMBitDepthKey: 16,
        AVLinearPCMIsFloatKey: false,
        AVLinearPCMIsBigEndianKey: false,
        AVLinearPCMIsNonInterleaved: false
    ]
    let aOut = AVAssetReaderTrackOutput(track: aTrack, outputSettings: audioReaderSettings)
    aOut.alwaysCopiesSampleData = false
    if reader.canAdd(aOut) {
        reader.add(aOut)
        var channelLayout = AudioChannelLayout()
        channelLayout.mChannelLayoutTag = kAudioChannelLayoutTag_Stereo
        let layoutData = Data(bytes: &channelLayout, count: MemoryLayout<AudioChannelLayout>.size)
        let audioWriterSettings: [String: Any] = [
            AVFormatIDKey: kAudioFormatMPEG4AAC,
            AVSampleRateKey: 44_100,
            AVNumberOfChannelsKey: 2,
            AVEncoderBitRateKey: audioBitrate,
            AVChannelLayoutKey: layoutData
        ]
        let aIn = AVAssetWriterInput(mediaType: .audio, outputSettings: audioWriterSettings)
        aIn.expectsMediaDataInRealTime = false
        if writer.canAdd(aIn) {
            writer.add(aIn)
            audioOutput = aOut
            audioInput = aIn
        }
    }
}

guard reader.startReading() else {
    fail("AVAssetReader failed to start: \(reader.error?.localizedDescription ?? "unknown")")
}
guard writer.startWriting() else {
    fail("AVAssetWriter failed to start: \(writer.error?.localizedDescription ?? "unknown")")
}
writer.startSession(atSourceTime: .zero)

let group = DispatchGroup()

group.enter()
let videoQueue = DispatchQueue(label: "boxi.optimize.video")
videoInput.requestMediaDataWhenReady(on: videoQueue) {
    while videoInput.isReadyForMoreMediaData {
        if let sample = videoOutput.copyNextSampleBuffer() {
            if !videoInput.append(sample) {
                reader.cancelReading()
                videoInput.markAsFinished()
                group.leave()
                return
            }
        } else {
            videoInput.markAsFinished()
            group.leave()
            return
        }
    }
}

if let aOut = audioOutput, let aIn = audioInput {
    group.enter()
    let audioQueue = DispatchQueue(label: "boxi.optimize.audio")
    aIn.requestMediaDataWhenReady(on: audioQueue) {
        while aIn.isReadyForMoreMediaData {
            if let sample = aOut.copyNextSampleBuffer() {
                if !aIn.append(sample) {
                    reader.cancelReading()
                    aIn.markAsFinished()
                    group.leave()
                    return
                }
            } else {
                aIn.markAsFinished()
                group.leave()
                return
            }
        }
    }
}

group.wait()

if reader.status == .failed {
    fail("Reader failed: \(reader.error?.localizedDescription ?? "unknown")")
}

let finishSem = DispatchSemaphore(value: 0)
writer.finishWriting {
    finishSem.signal()
}
finishSem.wait()

if writer.status != .completed {
    fail("Writer failed (\(writer.status.rawValue)): \(writer.error?.localizedDescription ?? "unknown")")
}

let attrs: [FileAttributeKey: Any]
do {
    attrs = try fm.attributesOfItem(atPath: tmpURL.path)
} catch {
    fail("Failed to stat output file: \(error.localizedDescription)")
}

let outSize = (attrs[.size] as? NSNumber)?.int64Value ?? 0
guard outSize > 0 else {
    fail("Transcoded output is empty")
}
guard outSize < maxBytes else {
    fail("Transcoded output (\(outSize) B) still exceeds maxBytes (\(maxBytes) B)")
}

do {
    if fm.fileExists(atPath: dstURL.path) {
        try fm.removeItem(at: dstURL)
    }
    try fm.moveItem(at: tmpURL, to: dstURL)
    movedToDestination = true
} catch {
    fail("Failed to move optimized file to destination: \(error.localizedDescription)")
}

let mb = String(format: "%.2f", Double(outSize) / (1024.0 * 1024.0))
print("optimized \(outW)x\(outH) \(videoBitrate / 1000)kbps -> \(mb) MiB (\(outSize) B)")
