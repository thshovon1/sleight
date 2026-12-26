// Refreshes can return new file objects with stable IDs. Reuse an existing
// visual only when its metadata still describes the same source revision.
const displayKeys = [
  'source', 'name', 'type', 'size', 'time', 'locked', 'networkShare', 'revision',
  'clipKey', 'modified', 'folderName', 'createdAt', 'width', 'height',
];
const unchanged = (a, b) => a === b || displayKeys.every(key => a[key] === b[key]);

function orderChildren(parent, nodes) {
  const current = parent.children;
  if (current.length === nodes.length && nodes.every((node, i) => current[i] === node)) return;
  if (!current.length || !parent.insertBefore) return parent.replaceChildren(...nodes);
  // Remove expired cells before moving retained ones, so a one-row scroll
  // doesn't detach every remaining button or disturb its focus.
  const keep = new Set(nodes);
  for (const node of [...current]) if (!keep.has(node)) node.remove();
  nodes.forEach((node, i) => {
    if (current[i] !== node) parent.insertBefore(node, current[i] || null);
  });
}

export class Tiles {
  records = new Map();
  #nodes = new WeakMap();

  constructor(build, release) {
    this.build = build;
    this.release = release;
  }

  // The live tile that was built as this node, never a recycled one.
  owner(node) {
    const tile = this.#nodes.get(node);
    return tile && this.records.get(tile.item.id) === tile ? tile : undefined;
  }

  clear() {
    for (const tile of this.records.values()) this.release(tile);
    this.records.clear();
  }

  sync(parent, items, mode, hints) {
    const next = new Map();
    for (const item of items) {
      const hint = hints?.get(item.id);
      let tile = this.records.get(item.id);
      if (tile && tile.mode === mode && tile.hint === hint && unchanged(tile.item, item)) {
        // Event handlers dereference the tile at click time so a refresh always
        // uses the newest loader and permission grant.
        tile.item = item;
        this.records.delete(item.id);
      } else {
        tile = { item, mode, hint };
        tile.node = this.build(tile);
        this.#nodes.set(tile.node, tile);
      }
      next.set(item.id, tile);
    }
    this.clear();
    this.records = next;
    orderChildren(parent, Array.from(next.values(), tile => tile.node));
  }
}

// The drag transfer is an opaque marker. Never disclose a local filename,
// file ID or file bytes when a drag leaves the chooser.
export function allowReorder(stack, selection, update) {
  let moving;
  let destination;
  const clear = () => {
    destination?.classList.remove('drop-target');
    destination = moving = null;
  };
  stack.addEventListener('dragstart', event => {
    const item = event.target.closest('.visual');
    if (!item?.draggable || selection.size < 2) return event.preventDefault();
    moving = item.dataset.item;
    event.dataTransfer.clearData();
    event.dataTransfer.setData('application/x-sleight-reorder', '1');
    event.dataTransfer.effectAllowed = 'move';
  });
  stack.addEventListener('dragover', event => {
    if (!moving) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    const target = event.target.closest('.visual');
    if (target === destination) return;
    destination?.classList.remove('drop-target');
    destination = target;
    destination?.classList.add('drop-target');
  });
  stack.addEventListener('drop', event => {
    if (!moving) return;
    event.preventDefault();
    event.stopPropagation();
    const items = selection.items;
    const from = items.findIndex(item => item.id === moving);
    const target = event.target.closest('.visual');
    const to = items.findIndex(item => item.id === target?.dataset.item);
    if (from >= 0 && to >= 0) selection.move(moving, to - from);
    clear();
    update();
  });
  stack.addEventListener('dragend', clear);
}
