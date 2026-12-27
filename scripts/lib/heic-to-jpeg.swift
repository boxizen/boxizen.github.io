import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

guard CommandLine.arguments.count >= 3 else {
    fputs("Usage: heic-to-jpeg.swift <src> <dstJpg> [maxPixelSize]\n", stderr)
    exit(2)
}

let srcURL = URL(fileURLWithPath: CommandLine.arguments[1])
let dstURL = URL(fileURLWithPath: CommandLine.arguments[2])
let maxPixelSize = CommandLine.arguments.count >= 4 ? (Int(CommandLine.arguments[3]) ?? 1600) : 1600

guard let source = CGImageSourceCreateWithURL(srcURL as CFURL, nil) else {
    fputs("Failed to open image source: \(srcURL.path)\n", stderr)
    exit(1)
}

let thumbOptions: [CFString: Any] = [
    kCGImageSourceCreateThumbnailFromImageAlways: true,
    kCGImageSourceCreateThumbnailWithTransform: true,
    kCGImageSourceThumbnailMaxPixelSize: maxPixelSize,
    kCGImageSourceShouldCacheImmediately: true,
]

guard let orientedImage = CGImageSourceCreateThumbnailAtIndex(source, 0, thumbOptions as CFDictionary) else {
    fputs("Failed to decode & orient image: \(srcURL.path)\n", stderr)
    exit(1)
}

// Bake into sRGB so stripping ICC/EXIF metadata in cwebp preserves accurate color across browsers.
let width = orientedImage.width
let height = orientedImage.height
var finalImage = orientedImage
if let srgb = CGColorSpace(name: CGColorSpace.sRGB),
   let ctx = CGContext(
       data: nil,
       width: width,
       height: height,
       bitsPerComponent: 8,
       bytesPerRow: 0,
       space: srgb,
       bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue
   )
{
    ctx.interpolationQuality = .high
    ctx.draw(orientedImage, in: CGRect(x: 0, y: 0, width: width, height: height))
    if let rendered = ctx.makeImage() {
        finalImage = rendered
    }
}

guard let dest = CGImageDestinationCreateWithURL(
    dstURL as CFURL,
    UTType.jpeg.identifier as CFString,
    1,
    nil
) else {
    fputs("Failed to create JPEG destination: \(dstURL.path)\n", stderr)
    exit(1)
}

let writeOptions: [CFString: Any] = [
    kCGImageDestinationLossyCompressionQuality: 0.92,
]

CGImageDestinationAddImage(dest, finalImage, writeOptions as CFDictionary)
guard CGImageDestinationFinalize(dest) else {
    fputs("Failed to finalize JPEG output: \(dstURL.path)\n", stderr)
    exit(1)
}
