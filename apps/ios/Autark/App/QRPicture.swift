// Owns: a QR code from a picture ("Choose from gallery" on the connect level and under the scanner; Android's ChooseImage): the
// system's photo picker gives the one picture the person chose (no photo permission), its QR text goes to AppModel.picked.
// Never: lists, keeps or sends a picture.
import SwiftUI
import PhotosUI
import CoreImage

enum QRPicture {
    /// The text of the first QR code in the picture (read at most 1600 px on its long side), or nil when there is none.
    static func text(in data: Data) -> String? {
        guard var image = CIImage(data: data, options: [.applyOrientationProperty: true]) else { return nil }
        let side = max(image.extent.width, image.extent.height)
        if side > 1600 { image = image.transformed(by: CGAffineTransform(scaleX: 1600 / side, y: 1600 / side)) }
        let detector = CIDetector(ofType: CIDetectorTypeQRCode, context: nil, options: [CIDetectorAccuracy: CIDetectorAccuracyHigh])
        return (detector?.features(in: image) ?? []).compactMap { ($0 as? CIQRCodeFeature)?.messageString }.first
    }
}

/// Opens the photo picker and hands the chosen picture's QR text on.
struct GalleryButton<Label: View>: View {
    let model: AppModel
    @ViewBuilder let label: () -> Label
    @State private var item: PhotosPickerItem?

    init(model: AppModel, @ViewBuilder label: @escaping () -> Label) {
        self.model = model
        self.label = label
    }

    var body: some View {
        PhotosPicker(selection: $item, matching: .images) { label() }
            .onChange(of: item) { _, chosen in
                guard let chosen = chosen else { return }
                item = nil // the same picture can be chosen again
                Task { @MainActor in
                    let data = try? await chosen.loadTransferable(type: Data.self)
                    let text = await Task.detached { data.flatMap { QRPicture.text(in: $0) } }.value
                    model.picked(text)
                }
            }
            .accessibilityIdentifier("gallery")
    }
}
