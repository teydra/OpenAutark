// 08.12.2026: HTML → PDF with nothing to install (host op 'pdf.print', behind files.write of a .pdf): one more queue of
// hidden-window jobs (hidden-jobs.ts) whose window runs no script, loads nothing but inline styles and data: pictures and
// fonts (HTML_PAGE_CSP, a header), navigates nowhere and reaches only the one page it prints (wf-file://print/job/<n>).
// A fresh window per job. A page of any author makes it ask for no host (measured with netLog; held by
// test/ui/file-tab-window.test.mjs): the CSP and the session refuse loads, print() makes <link> and <iframe> inert, and an
// <a href> is not looked up – so the PDF keeps its links clickable.
// Owns: the print job, its route and its limits. Never: imports electron values (hidden-windows.ts injects the window),
// serves anything but the running job's HTML, or writes a file (the runtime does).

import { PDF_LIMITS } from '../shared/api/host-bridge.ts';
import { HTML_PAGE_CSP } from '../shared/files/html-page.ts';
import { WorkforceError } from '../shared/errors.ts';
import { body, HiddenJobs, status, type HiddenJobsDeps } from './hidden-jobs.ts';

export const PRINT_ORIGIN = 'wf-file://print';

/** 10.12.2026 (22.4.6): what still reaches out of the locked window: a <link rel=dns-prefetch> is looked up although the
 *  header says off, and an <iframe srcdoc> can carry one as escaped text. Neither belongs on paper: both become a <meta>
 *  that does nothing. */
const inert = (html: string): string => html.replace(/<(link|iframe)(?=[\s/>])/gi, '<meta data-off-$1');

export class PdfPrinter {
  private readonly jobs: HiddenJobs;
  private job: { url: string; html: string; fail(error: Error): void } | null = null;
  private seq = 0;

  constructor(deps: HiddenJobsDeps) {
    this.jobs = new HiddenJobs(deps, {
      serve: async (request) => (this.job && request.url === this.job.url
        ? body(this.job.html, 'text/html; charset=utf-8', { 'Content-Security-Policy': HTML_PAGE_CSP, 'X-DNS-Prefetch-Control': 'off' })
        : status(404)),
      gone: () => this.job?.fail(new WorkforceError('internal', 'The page could not be printed: its window closed.')),
      openFailed: 'No PDF can be made: the print window did not open.',
    });
  }

  print(html: string): Promise<Uint8Array> {
    if (this.jobs.pending > PDF_LIMITS.waiting) return Promise.reject(new WorkforceError('conflict', 'Too many pages are waiting to be printed. Try again in a moment.'));
    return this.jobs.enqueue(() => this.run(inert(html)));
  }

  dispose(): void {
    this.jobs.dispose();
    this.job?.fail(new WorkforceError('unavailable', 'The app is closing.'));
  }

  private async run(html: string): Promise<Uint8Array> {
    const window = this.jobs.window();
    const url = `${PRINT_ORIGIN}/job/${++this.seq}`;
    let timer: unknown;
    try {
      return await new Promise<Uint8Array>((resolve, reject) => {
        this.job = { url, html, fail: reject };
        timer = this.jobs.setTimer(() => reject(new WorkforceError('timeout', 'Printing the page took too long.')), PDF_LIMITS.jobMs);
        window.load(url).then(() => window.pdf!()).then(resolve, () => reject(new WorkforceError('internal', 'The page could not be printed.')));
      });
    } finally {
      this.jobs.clearTimer(timer);
      this.job = null;
      this.jobs.close();
    }
  }
}
