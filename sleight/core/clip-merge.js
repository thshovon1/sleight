// Pure rules for the clipboard strip. Newest items come first throughout.
// A verified identity covers the bytes, the source name and the occurrence.
// Nothing weaker than that may let one tile stand for another.
const MAX_CLIPS = 8;
const MAX_BYTES = 64 * 1024 ** 2;

// Equal type and size proves nothing. It only says that a repeat is possible.
export const mayMatch = (a, b) => a.type === b.type && a.size === b.size;

// The latest batch always stays in full. Earlier images fill what it leaves.
// A pending item that may repeat an older one takes no space of its own yet,
// so a second paste of one picture never pushes out a third. Members of the
// same batch are separate files and never repeat each other.
export function boundClips(items, latest) {
  let count = 0;
  let bytes = 0;
  return items.filter((item, index) => {
    if (index >= latest && !item.type.startsWith('image/')) return false;
    if (item.pending && items.slice(Math.max(index + 1, latest)).some(row => mayMatch(item, row))) return true;
    if (index >= latest && (count >= MAX_CLIPS || bytes + item.size > MAX_BYTES)) return false;
    count++;
    bytes += item.size;
    return true;
  });
}

// A multi-file copy is one batch. Always offer that batch in full. Previous
// images only live in this picker, separately from opt-in session history.
export function mergeClips(batch, previous) {
  const known = new Map(previous.toReversed().filter(item => item.identity).map(item => [item.identity, item]));
  const slots = new Set(batch.map(item => item.refreshSlot).filter(Boolean));
  const latest = batch.map(item => {
    const existing = item.identity && known.get(item.identity);
    known.delete(item.identity);
    return existing || item;
  });
  const ids = new Set(latest.map(item => item.id));
  const earlier = previous.filter(item => !ids.has(item.id) && !slots.has(item.refreshSlot));
  return boundClips([...latest, ...earlier], latest.length);
}

// Give verified repeats one tile, at the place of the newest. An item in use
// keeps its object, and two in use both stay. `selected` holds chosen clips
// that may have left the strip. One of those returns in place of its repeat.
export function reconcile(items, isProtected = () => false, selected = []) {
  const groups = new Map();
  for (const item of items) {
    if (!item.identity) continue;
    if (!groups.has(item.identity)) groups.set(item.identity, []);
    groups.get(item.identity).push(item);
  }
  const dropped = [];
  const next = new Map(items.map(item => [item, item]));
  for (const [identity, group] of groups) {
    const held = group.filter(item => isProtected(item) || selected.includes(item));
    const survivor = held[0] ?? selected.find(item => item.identity === identity) ?? group[0];
    for (const item of group) {
      if (item === survivor || held.includes(item)) continue;
      next.set(item, null);
      dropped.push([item, survivor]);
    }
    if (group[0] === survivor) continue;
    next.set(survivor, null);
    next.set(group[0], survivor);
  }
  return {items: dropped.length ? [...next.values()].filter(Boolean) : items, dropped};
}
