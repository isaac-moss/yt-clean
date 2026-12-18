// Record a USB-connected iPhone's screen (the same source QuickTime uses), keeping capture PTS.
// build: swiftc -O tools/record_iphone.swift -o tools/record_iphone
// usage: tools/record_iphone <out.mov> <seconds> [deviceNameSubstring]
// Prints "REC_START <unix time>" when the first frame is written.
import AVFoundation; import CoreMediaIO
let a = CommandLine.arguments
guard a.count >= 3, let secs = Double(a[2]) else { print("usage: record_iphone out.mov seconds [name]"); exit(64) }
var p = CMIOObjectPropertyAddress(mSelector: CMIOObjectPropertySelector(kCMIOHardwarePropertyAllowScreenCaptureDevices), mScope: CMIOObjectPropertyScope(kCMIOObjectPropertyScopeGlobal), mElement: CMIOObjectPropertyElement(kCMIOObjectPropertyElementMain))
var allow: UInt32 = 1
CMIOObjectSetPropertyData(CMIOObjectID(kCMIOObjectSystemObject), &p, 0, nil, UInt32(MemoryLayout<UInt32>.size), &allow)
var dev: AVCaptureDevice?
for _ in 0..<40 {
  let ds = AVCaptureDevice.DiscoverySession(deviceTypes: [.external], mediaType: .muxed, position: .unspecified).devices
  dev = ds.first { a.count < 4 || $0.localizedName.contains(a[3]) }
  if dev != nil { break }
  RunLoop.current.run(until: Date().addingTimeInterval(0.25))
}
guard let d = dev else { print("no iOS capture device"); exit(1) }
let url = URL(fileURLWithPath: a[1]); try? FileManager.default.removeItem(at: url)

final class Rec: NSObject, AVCaptureVideoDataOutputSampleBufferDelegate {
  var w: AVAssetWriter?; var inp: AVAssetWriterInputPixelBufferAdaptor?; var t0: CMTime?; var n = 0
  let url: URL; let secs: Double
  init(url: URL, secs: Double) { self.url = url; self.secs = secs }
  func captureOutput(_ o: AVCaptureOutput, didOutput sb: CMSampleBuffer, from c: AVCaptureConnection) {
    guard let pb = CMSampleBufferGetImageBuffer(sb) else { return }
    let pts = CMSampleBufferGetPresentationTimeStamp(sb)
    if w == nil {
      let W = CVPixelBufferGetWidth(pb), H = CVPixelBufferGetHeight(pb)
      let wr = try! AVAssetWriter(outputURL: url, fileType: .mov)
      let vi = AVAssetWriterInput(mediaType: .video, outputSettings: [AVVideoCodecKey: AVVideoCodecType.proRes422, AVVideoWidthKey: W, AVVideoHeightKey: H])
      vi.expectsMediaDataInRealTime = true; wr.add(vi)
      inp = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: vi, sourcePixelBufferAttributes: nil)
      wr.startWriting(); wr.startSession(atSourceTime: pts); w = wr; t0 = pts
      print("REC_START", Date().timeIntervalSince1970, "\(W)x\(H)"); fflush(stdout)
    }
    if inp!.assetWriterInput.isReadyForMoreMediaData { inp!.append(pb, withPresentationTime: pts); n += 1 }
    if CMTimeGetSeconds(CMTimeSubtract(pts, t0!)) >= secs { finish() }
  }
  var done = false
  func finish() { if done { return }; done = true; inp?.assetWriterInput.markAsFinished(); w?.finishWriting { print("frames", self.n); exit(0) } }
}
let s = AVCaptureSession()
s.addInput(try! AVCaptureDeviceInput(device: d))
let o = AVCaptureVideoDataOutput()
o.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA]
o.alwaysDiscardsLateVideoFrames = false
let rec = Rec(url: url, secs: secs)
var sigSources: [DispatchSourceSignal] = []
o.setSampleBufferDelegate(rec, queue: DispatchQueue(label: "rec"))
s.addOutput(o)
s.startRunning()
// SIGINT/SIGTERM end the file cleanly (a watcher stops the recording early)
for sig in [SIGINT, SIGTERM] {
  signal(sig, SIG_IGN)
  let src = DispatchSource.makeSignalSource(signal: sig, queue: .main)
  src.setEventHandler { if rec.w == nil { exit(1) }; rec.finish() }
  src.resume(); sigSources.append(src)
}
// iOS only sends frames when the screen changes; stop on wall clock too
DispatchQueue.main.asyncAfter(deadline: .now() + secs + 3) { if rec.w == nil { print("no frames"); exit(1) }; rec.finish() }
RunLoop.main.run()
