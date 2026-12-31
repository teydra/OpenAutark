// Writes the text of one file as a QR code picture, the kind a reviewer gets as a screenshot. usage: swift qr-png.swift <text-file> <out.png>
import CoreImage
import Foundation

let args = CommandLine.arguments
guard args.count == 3, let text = try? String(contentsOfFile: args[1], encoding: .utf8), !text.isEmpty,
      let filter = CIFilter(name: "CIQRCodeGenerator") else { exit(2) }
filter.setValue(Data(text.utf8), forKey: "inputMessage")
filter.setValue("M", forKey: "inputCorrectionLevel")
guard let code = filter.outputImage?.transformed(by: CGAffineTransform(scaleX: 14, y: 14)) else { exit(3) }
let paper = code.extent.insetBy(dx: -120, dy: -120)
let picture = code.composited(over: CIImage(color: .white).cropped(to: paper))
do {
    try CIContext().writePNGRepresentation(of: picture, to: URL(fileURLWithPath: args[2]), format: .RGBA8, colorSpace: CGColorSpace(name: CGColorSpace.sRGB)!)
} catch { exit(4) }
