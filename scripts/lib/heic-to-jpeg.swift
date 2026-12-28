import CoreGraphics
import CoreImage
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

guard let rawImage = CGImageSourceCreateImageAtIndex(source, 0, nil) else {
    fputs("Failed to decode image: \(srcURL.path)\n", stderr)
    exit(1)
}

// Read EXIF/XMP orientation explicitly because macOS ImageIO's CreateThumbnailWithTransform
// ignores WebP XMP tiff:Orientation on some images (e.g. Orientation=6 stays sideways).
var orientation: Int32 = 1
if let props = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
   let rawOrient = props[kCGImagePropertyOrientation] as? NSNumber
{
    orientation = rawOrient.int32Value
} else if let meta = CGImageSourceCopyMetadataAtIndex(source, 0, nil),
          let xmpOrient = CGImageMetadataCopyStringValueWithPath(meta, nil, "tiff:Orientation" as CFString) as String?,
          let parsed = Int32(xmpOrient.trimmingCharacters(in: .whitespacesAndNewlines))
{
    orientation = parsed
}
if orientation < 1 || orientation > 8 {
    orientation = 1
}

let srgb = CGColorSpace(name: CGColorSpace.sRGB)!
var ciImage = CIImage(cgImage: rawImage)
if orientation != 1 {
    ciImage = ciImage.oriented(forExifOrientation: orientation)
}

let orientedExtent = ciImage.extent
let maxDim = max(orientedExtent.width, orientedExtent.height)
if maxDim > CGFloat(maxPixelSize) {
    let scale = CGFloat(maxPixelSize) / maxDim
    if let lanczos = CIFilter(name: "CILanczosScaleTransform") {
        lanczos.setValue(ciImage, forKey: kCIInputImageKey)
        lanczos.setValue(scale, forKey: kCIInputScaleKey)
        lanczos.setValue(1.0, forKey: kCIInputAspectRatioKey)
        if let scaled = lanczos.outputImage {
            ciImage = scaled
        }
    }
}

let ciContext = CIContext(options: [
    .workingColorSpace: srgb,
    .outputColorSpace: srgb,
])

let renderRect = CGRect(
    x: ciImage.extent.origin.x.rounded(.down),
    y: ciImage.extent.origin.y.rounded(.down),
    width: max(1, ciImage.extent.width.rounded()),
    height: max(1, ciImage.extent.height.rounded())
)

guard let finalImage = ciContext.createCGImage(ciImage, from: renderRect, format: .RGBA8, colorSpace: srgb) else {
    fputs("Failed to render oriented sRGB image: \(srcURL.path)\n", stderr)
    exit(1)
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
