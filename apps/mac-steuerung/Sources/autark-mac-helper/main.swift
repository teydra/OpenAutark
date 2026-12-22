// autark-mac-helper: das macOS-Gegenstück zu windows-helper.ps1 und linux-helper.py (Protokoll 4, JSON-Zeilen auf stdin/stdout).
// `--probe` schreibt eine Zeile (Rechte, Bildschirme, Skala, Ort der Systemeinstellungen) und endet; ohne Argument läuft die Schleife.

import Foundation
import MacHelperCore

if CommandLine.arguments.count == 2 && CommandLine.arguments[1] == "--copy-autark-keyring" {
    exit(KeyringCopy.run())
} else if CommandLine.arguments.contains("--probe") {
    print(LoopRunner.probe())
} else {
    LoopRunner.run()
}
