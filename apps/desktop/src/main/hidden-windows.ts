// The hidden windows of the main process, built with their Electron seams (desktop.ts wires them):
// keyframes of stored videos in an on-demand hidden window of its own session (MM4,
// media-analyzer.ts), the light preview copies of videos in another one (17.11.2026, media-preview.ts) and the script-less
// window that prints a page to PDF (08.12.2026, print-pdf.ts) and the one that takes a webcam picture (12.12.2026,
// camera.ts, the only one whose session allows the camera's video); one dispose at quit.
// Owns: constructing them and disposing them. Never: shows a window, uses the person's window or
// session, or decides what is analyzed (host services ask).

import { BrowserWindow, session } from 'electron';
import { CAMERA_ORIGIN, CAMERA_PARTITION, CameraCapture } from './camera.ts';
import { MediaAnalyzer } from './media-analyzer.ts';
import { electronAnalyzerWindows } from './media-analyzer-window.ts';
import { MediaPreview } from './media-preview.ts';
import { PREVIEW_ORIGIN } from './media-preview-routes.ts';
import { PdfPrinter, PRINT_ORIGIN } from './print-pdf.ts';

export interface HiddenWindowsDeps {
  blobsDir: string;
  /** 17.11.2026: main's folder for the video preview copies and the preview page's script (app-paths.ts previews, previewPage). */
  previewDir: string;
  previewScript(): string;
}

export interface HiddenWindows {
  mediaAnalyzer: MediaAnalyzer;
  mediaPreview: MediaPreview;
  pdfPrinter: PdfPrinter;
  camera: CameraCapture;
  dispose(): void;
}

export function hiddenWindows(deps: HiddenWindowsDeps): HiddenWindows {
  const fromPartition = (partition: string, partitionOptions: { cache: boolean }) => session.fromPartition(partition, partitionOptions);
  const mediaAnalyzer = new MediaAnalyzer({ open: electronAnalyzerWindows({ BrowserWindow, fromPartition }), blobsDir: deps.blobsDir });
  const mediaPreview = new MediaPreview({
    open: electronAnalyzerWindows({ BrowserWindow, fromPartition }, { partition: 'wf-media-preview', origin: PREVIEW_ORIGIN }),
    blobsDir: deps.blobsDir, dir: deps.previewDir, script: deps.previewScript,
  });
  const pdfPrinter = new PdfPrinter({ open: electronAnalyzerWindows({ BrowserWindow, fromPartition }, { partition: 'wf-print', origin: PRINT_ORIGIN, javascript: false }) });
  const camera = new CameraCapture({ open: electronAnalyzerWindows({ BrowserWindow, fromPartition }, { partition: CAMERA_PARTITION, origin: CAMERA_ORIGIN, camera: true }) });
  return { mediaAnalyzer, mediaPreview, pdfPrinter, camera, dispose: () => { mediaAnalyzer.dispose(); mediaPreview.dispose(); pdfPrinter.dispose(); camera.dispose(); } };
}
