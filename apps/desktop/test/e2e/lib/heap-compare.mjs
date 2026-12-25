// Compares two heap snapshots of one process (lib/heap.mjs) and says what grew, with the path that holds it – so a test that finds
// memory being kept names its holder by itself.
// Each object belongs to its shortest strong path from the root (breadth first, weak references left out); numbers in names become #,
// so that all entries of one list or map fall together. A path's size is everything below it. Two holders of one object: the
// shorter path gets it, so after mending one, measure again.
// Owns: that comparison. Never: judges whether the growth is a fault.
import { readFileSync } from 'node:fs';

const kb = (bytes) => `${(bytes / 1024).toFixed(1)} KB`;

function load(file) {
  const raw = JSON.parse(readFileSync(file, 'utf8'));
  const { node_fields: nf, node_types: nt, edge_fields: ef, edge_types: et } = raw.snapshot.meta;
  const N = nf.length;
  const E = ef.length;
  const at = Object.fromEntries(nf.map((name, i) => [name, i]));
  const eat = Object.fromEntries(ef.map((name, i) => [name, i]));
  return { nodes: raw.nodes, edges: raw.edges, strings: raw.strings, N, E, at, eat, nodeTypes: nt[at.type], edgeTypes: et[eat.type], count: raw.nodes.length / N };
}

const clean = (name) => name.replace(/part of key .* -> value .* pair in WeakMap.*/s, '<weak map value>').replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, '<uuid>').replace(/\d+/g, '#').slice(0, 60);

function read(file) {
  const h = load(file);
  const { nodes, edges, strings, N, E, at, eat, nodeTypes, edgeTypes, count } = h;
  const firstEdge = new Uint32Array(count + 1);
  for (let i = 0, e = 0; i < count; i++) { firstEdge[i] = e; e += nodes[i * N + at.edge_count]; firstEdge[i + 1] = e; }
  const nameOf = (i) => {
    const type = nodeTypes[nodes[i * N + at.type]];
    const name = strings[nodes[i * N + at.name]];
    if (type === 'string' || type === 'concatenated string' || type === 'sliced string') return '(string)';
    if (type === 'object' || type === 'closure' || type === 'native') return `${type === 'closure' ? 'fn ' : ''}${clean(name || '?')}`;
    return `(${type}${type === 'code' || type === 'hidden' || type === 'object shape' ? '' : ` ${clean(name)}`})`;
  };
  // The tree of path patterns.
  const root = { label: '(root)', kids: new Map(), size: 0, count: 0 };
  const place = new Array(count);
  place[0] = root;
  const queue = new Uint32Array(count);
  let head = 0;
  let tail = 0;
  const seen = new Uint8Array(count);
  seen[0] = 1;
  queue[tail++] = 0;
  const depth = new Uint16Array(count);
  const classes = new Map();
  let total = 0;
  while (head < tail) {
    const i = queue[head++];
    const spot = place[i];
    const self = nodes[i * N + at.self_size];
    spot.size += self;
    spot.count += 1;
    total += self;
    const cls = nameOf(i);
    const c = classes.get(cls) ?? { size: 0, count: 0 };
    c.size += self; c.count += 1;
    classes.set(cls, c);
    for (let e = firstEdge[i]; e < firstEdge[i + 1]; e++) {
      const type = edgeTypes[edges[e * E + eat.type]];
      if (type === 'weak') continue;
      const to = edges[e * E + eat.to_node] / N;
      if (seen[to]) continue;
      const nameField = edges[e * E + eat.name_or_index];
      const edge = type === 'element' || type === 'hidden' ? '[#]' : clean(strings[nameField] ?? String(nameField));
      seen[to] = 1;
      depth[to] = depth[i] + 1;
      const label = `${edge}: ${nameOf(to)}`;
      // Below 60 steps everything is one place (a long chain).
      let kid = spot;
      if (depth[to] < 60) {
        kid = spot.kids.get(label);
        if (!kid) { kid = { label, kids: new Map(), size: 0, count: 0 }; spot.kids.set(label, kid); }
      }
      place[to] = kid;
      queue[tail++] = to;
    }
  }
  const sum = (spot) => { spot.all = spot.size; spot.allCount = spot.count; for (const kid of spot.kids.values()) { sum(kid); spot.all += kid.all; spot.allCount += kid.allCount; } };
  sum(root);
  return { root, classes, total, objects: tail };
}

/** What the second snapshot holds more than the first, as text: the kinds of objects, then the paths that hold them. */
export function whatGrew(firstFile, secondFile, turns) {
  const a = read(firstFile);
  const b = read(secondFile);
  const grown = b.total - a.total;
  const out = [`${kb(a.total)} in ${a.objects} objects, then ${kb(b.total)} in ${b.objects}: ${kb(grown)} more, ${kb(grown / turns)} per turn over ${turns} turns`, 'By kind of object (size, count):'];
  const line = (size, count, text) => `${kb(size).padStart(11)} ${String(count).padStart(8)}  ${text}`;
  const kinds = [...b.classes].map(([name, now]) => ({ name, size: now.size - (a.classes.get(name)?.size ?? 0), count: now.count - (a.classes.get(name)?.count ?? 0) }));
  for (const kind of kinds.filter((k) => k.size >= 1024).sort((x, y) => y.size - x.size).slice(0, 15)) out.push(line(kind.size, kind.count, kind.name));
  out.push('By the path that holds it (everything below it; an indented path goes on from the one above):');
  const least = Math.max(20 * 1024, grown * 0.02);
  const walk = (now, was, path, level) => {
    const grew = now.all - (was?.all ?? 0);
    if (grew < least) return;
    const kids = [...now.kids.values()].map((kid) => ({ kid, before: was?.kids.get(kid.label), grew: kid.all - (was?.kids.get(kid.label)?.all ?? 0) })).sort((x, y) => y.grew - x.grew);
    const here = [...path, now.label];
    const through = kids[0]?.grew >= grew * 0.85; // one child explains nearly all of it: on into it, without a line of its own
    if (!through) out.push(line(grew, now.allCount - (was?.allCount ?? 0), `${'  '.repeat(level)}${here.join(' › ')}`));
    for (const { kid, before } of kids.slice(0, 25)) walk(kid, before, through ? here : [], through ? level : level + 1);
  };
  walk(b.root, a.root, [], 0);
  return out.slice(0, 60).join('\n');
}
