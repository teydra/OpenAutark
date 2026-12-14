// Isolated synthetic prototype: no application imports or real data.
const MAX_CANDIDATES = 10, MAX_LINES = 20, MAX_SELECTED = 3, MAX_RENDERED = 2000;

const dense = (a, max) => Array.isArray(a) && a.length <= max && Object.keys(a).length === a.length && Array.from({length:a.length}, (_, i) => Object.hasOwn(a, i)).every(Boolean);
const validId = id => typeof id === 'string' && id.length > 0 && id.length <= 128;
const validLines = a => dense(a, MAX_LINES) && a.length > 0 && a.every((n,i) => Number.isSafeInteger(n) && n > 0 && (i === 0 || n > a[i-1]));

// The response is a parsed IDs-only payload, never a source of context text.
function exactSelection(answer, manifest) {
  if (!dense(answer, MAX_SELECTED)) return null;
  const seen = new Set(), selected = [];
  for (const item of answer) {
    if (!item || Object.getPrototypeOf(item) !== Object.prototype || Reflect.ownKeys(item).length !== 2) return null;
    const id = Object.getOwnPropertyDescriptor(item, 'rangeId'), lines = Object.getOwnPropertyDescriptor(item, 'lineIds');
    if (!id || !lines || !Object.hasOwn(id, 'value') || !Object.hasOwn(lines, 'value')) return null;
    const rangeId = id.value, lineIds = lines.value;
    if (!validId(rangeId) || seen.has(rangeId) || !validLines(lineIds) ||
        !manifest.some(m => m.rangeId === rangeId && lineIds.every(n => m.lineIds.includes(n)))) return null;
    seen.add(rangeId);
    selected.push({ rangeId, lineIds: [...lineIds] });
  }
  return selected;
}

// resolve is synchronous and must atomically revalidate the complete selection before
// loading any text. Its implementation here is only a synthetic contract example.
export async function backThen({ hasNewLine, candidates, snapshot, principal, destination, select, resolve, timeoutMs = 50 }) {
  if (hasNewLine !== true || !dense(candidates, MAX_CANDIDATES) || candidates.length === 0 ||
      typeof snapshot !== 'string' || typeof principal !== 'string' || destination !== 'conversation' ||
      typeof select !== 'function' || typeof resolve !== 'function' || !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2000) return '';
  const ids = new Set();
  for (const c of candidates) {
    if (!c || !validId(c.id) || ids.has(c.id) ||
        !validLines(c.lineIds)) return '';
    ids.add(c.id);
  }
  const manifest = Object.freeze(candidates.map(c => Object.freeze({ rangeId: c.id, lineIds: Object.freeze([...c.lineIds]) })));
  let timer;
  const controller = new AbortController();
  const deadline = performance.now() + timeoutMs;
  const expired = () => performance.now() >= deadline;
  try {
    const timeout = new Promise(finish => {
      timer = setTimeout(() => {
        finish(null);
        controller.abort();
      }, timeoutMs);
    });
    const answer = await Promise.race([
      Promise.resolve().then(() => {
        if (expired()) { controller.abort(); return null; }
        return select(manifest, { signal: controller.signal });
      }),
      timeout,
    ]);
    // Synchronous work can delay the timer callback; check the clock too.
    if (expired()) { controller.abort(); return ''; }
    const selection = exactSelection(answer, manifest);
    if (!selection?.length) return '';
    if (expired()) { controller.abort(); return ''; }
    const result = resolve({ selection, manifest, snapshot, principal, destination, maxRendered: MAX_RENDERED });
    return typeof result === 'string' && result.length <= MAX_RENDERED ? result : '';
  } catch { return ''; } finally { clearTimeout(timer); }
}

// Only invented, in-memory fixtures. Lines are keyed by absolute source positions.
// A real implementation must independently enforce authorization and atomicity.
export function syntheticResolver(state, readLine) {
  return ({ selection, manifest, snapshot, principal, destination, maxRendered }) => {
    if (state.snapshot !== snapshot || state.principal !== principal || destination !== 'conversation' || !state.destinationAllowed) return '';
    const entries = [];
    for (const item of selection) {
      const spec = manifest.find(c => c.rangeId === item.rangeId), range = Object.hasOwn(state.ranges, item.rangeId) ? state.ranges[item.rangeId] : null;
      if (!spec || !range || range.snapshot !== snapshot || range.principal !== principal ||
          range.origin !== 'conversation' || !range.available || range.revoked || range.expired ||
          !Number.isSafeInteger(range.start) || !Number.isSafeInteger(range.end) || range.start < 1 || range.end < range.start ||
          !validLines(range.lines) || range.lines.length !== spec.lineIds.length ||
          range.lines.some((n, i) => n !== spec.lineIds[i]) || !validLines(item.lineIds) ||
          item.lineIds.some(n => !spec.lineIds.includes(n) || !range.lines.includes(n)) ||
          range.lines.some((n, i) => !Number.isSafeInteger(n) || n < range.start || n > range.end || (i > 0 && n <= range.lines[i - 1])) ||
          range.lines.some(n => !Object.hasOwn(state.lengths, n))) return '';
      entries.push({ ...range, lines: item.lineIds });
    }
    entries.sort((a, b) => a.start - b.start);
    if (entries.some((r, i) => i > 0 && r.start <= entries[i - 1].end)) return '';
    // Validate the full selection and its bounded output before the first read.
    let size = 0;
    for (const range of entries) for (const n of range.lines) {
      const value = state.lengths[n];
      if (!Number.isSafeInteger(value) || value < 0) return '';
      size += value + 20;
    }
    if (size > maxRendered) return '';
    const parts = [];
    for (const range of entries) {
      let previous;
      for (const n of range.lines) {
        if (previous !== undefined && n !== previous + 1) parts.push('[…]');
        parts.push(readLine(n));
        previous = n;
      }
    }
    const result = parts.join('\n');
    return result.length <= maxRendered ? result : '';
  };
}
