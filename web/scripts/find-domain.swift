// Local OCR used only to locate an account's domain suffix inside a screen recording.
import Foundation
import Vision
import ImageIO

let folder = URL(fileURLWithPath: CommandLine.arguments[1])
let destination = URL(fileURLWithPath: CommandLine.arguments[2])
let files = try FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil).filter { $0.pathExtension == "jpg" }.sorted { $0.lastPathComponent < $1.lastPathComponent }
let lock = NSLock()
var results: [[String: Any]] = []
let queue = OperationQueue()
queue.maxConcurrentOperationCount = 2
for file in files {
    queue.addOperation {
        autoreleasepool {
            guard let source = CGImageSourceCreateWithURL(file as CFURL, nil), let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else { return }
            let request = VNRecognizeTextRequest()
            request.recognitionLevel = .accurate
            request.recognitionLanguages = ["zh-Hans", "en-US"]
            request.usesLanguageCorrection = false
            do {
                try VNImageRequestHandler(cgImage: image).perform([request])
                let matches = (request.results ?? []).flatMap { observation -> [[String: Any]] in
                    guard let candidate = observation.topCandidates(1).first else { return [] }
                    let text = candidate.string
                    let pattern = "(?i)(?:https?://|www\\.)[\\p{L}0-9][^\\s，。；）<>]*|[\\p{L}0-9._-]+\\.(?:xyz|cn|com|net|io|ai)(?:/[^\\s，。；）<>]*)?"
                    let regex = try! NSRegularExpression(pattern: pattern)
                    var regions: [[String: Any]] = []
                    for match in regex.matches(in: text, range: NSRange(text.startIndex..., in: text)) {
                        guard let range = Range(match.range, in: text) else { continue }
                        let box = (try? candidate.boundingBox(for: range))?.boundingBox ?? observation.boundingBox
                        regions.append(["text": String(text[range]), "x": box.origin.x, "y": 1-box.maxY, "width": box.width, "height": box.height])
                    }
                    if regions.isEmpty && text.lowercased().contains("xyz") {
                        let box = observation.boundingBox
                        regions.append(["text": text, "x": box.origin.x, "y": 1-box.maxY, "width": box.width, "height": box.height])
                    }
                    return regions
                }
                if !matches.isEmpty {
                    lock.lock()
                    results.append(["frame": Int(file.deletingPathExtension().lastPathComponent)!, "matches": matches])
                    lock.unlock()
                }
            } catch { fputs("OCR error: \(file.lastPathComponent)\n", stderr) }
        }
    }
}
queue.waitUntilAllOperationsAreFinished()
results.sort { ($0["frame"] as! Int) < ($1["frame"] as! Int) }
try JSONSerialization.data(withJSONObject: results, options: [.prettyPrinted, .sortedKeys]).write(to: destination)
print("Scanned \(files.count) frames, matched \(results.count).")
