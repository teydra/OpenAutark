// Android reports hangs (ANRs) of the launcher and other apps too. Match the app, the report and its process (7.1.34).
// Owns: reading ActivityManager's threadtime lines and the first process of an ART trace. Never: adb, storage or retry policy.

/** The last hang of this exact app. The writer (system process and thread) names the file, the app and then its pid.
 * Other writers may report their own hangs in between. A missing file or pid does not erase the fact of the hang. */
export function lastHang(log, app) {
  const writers = new Map();
  let last;
  for (const line of log.split('\n')) {
    const row = /(\d+)\s+(\d+)\s+[A-Z]\s+ActivityManager:\s*(.*)$/.exec(line);
    if (!row) continue;
    const writer = row[1] + ':' + row[2], message = row[3];
    if (message.startsWith('Dumping to ')) {
      writers.set(writer, { file: /^Dumping to (\/data\/anr\/anr_[\d-]+)$/.exec(message)?.[1] });
    } else if (message.startsWith('ANR in ')) {
      const file = writers.get(writer)?.file;
      writers.delete(writer);
      if (message.split(/\s+/)[2] !== app) continue;
      last = { line, file };
      writers.set(writer, { hang: last });
    } else if (message.startsWith('PID:')) {
      const hang = writers.get(writer)?.hang;
      if (!hang) continue;
      hang.pid = /^PID:\s*(\d+)$/.exec(message)?.[1];
      writers.delete(writer);
    }
  }
  return last;
}

/** The process that hung with all its threads: when the main one waits for another, only that other one says why.
 * Never the other processes in the report. An app among the bystanders is not the one that hung. */
export function ownThreads(report, app, pid) {
  const header = /^----- pid (\d+) at .+ -----$/m.exec(report);
  if (!header || header[1] !== pid) return;
  const first = report.slice(header.index + header[0].length).split(/^----- (?:end|pid) /m, 1)[0];
  return /^Cmd line: (.+)$/m.exec(first)?.[1] === app ? header[0] + first.trimEnd() : undefined;
}

/** Just its main thread, for the log. */
export function mainThread(report, app, pid) {
  const own = ownThreads(report, app, pid) ?? '';
  const start = own.search(/^"main" /m);
  if (start < 0) return;
  const stack = own.slice(start).split(/\n(?:\n|")/, 1)[0].trimEnd();
  return stack.includes('\n') ? [own.split('\n', 1)[0], 'Cmd line: ' + app, stack].join('\n') : undefined;
}
