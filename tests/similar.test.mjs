import {test} from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as settle } from 'node:timers/promises';
import {comparisonPlan} from '../sleight/core/similar.js';
import {versionGroups} from '../sleight/core/selection.js';
import {reviewSimilar} from '../sleight/ui/similar.js';

function item(name, data, options = {}) {
  const file = new File([data], name);
  return {name, size:file.size, source:'download', id:name, time:100,
    reads:0, async load() { this.reads++; return file; }, ...options};
}

test('related names fold unicode and numbered copies, independent of content and extension', () => {
  const a = item('Café.pdf', 'one'), b = item('CAFE\u0301 (12).PDF', 'another');
  const rows = [a, b, item('Café (2024).pdf', 'one'), item('Café.pdfx', 'one')];
  assert.deepEqual(versionGroups(rows), [[a,b]]);
  assert.equal(rows.some(r => r.reads), false);
});

test('comparison is opt-in and matches identical bytes across different names only', async () => {
  const a = item('Draft.jpg','abc'), b = item('Draft (1).jpg','xyz'), c = item('Final.jpg','abc');
  const skipped = [item('big.png', 'abcd'), item('locked.png','abc',{locked:true}),
    item('network.png','abc',{networkShare:true}), item('zero.png',''), item('blank.png','')];
  const plan = comparisonPlan([a,b,c,...skipped]);
  assert.equal(plan.count, 3);
  assert.equal(a.reads, 0);
  const progress = [];
  const result = await plan.compare({signal:new AbortController().signal, onProgress: n => progress.push(n)});
  assert.deepEqual(result, {groups:[[a,c]], checked:3, skipped:0});
  assert.deepEqual(progress,[1,2,3]);
  assert.ok(skipped.every(row => row.reads === 0));
  assert.ok([a,b,c].every(row => row.reads === 1));
});

test('limits exclude oversize files, cap reads by count and bytes, avoid orphan candidates', () => {
  const rows = (n,size) => Array.from({length:n}, (_,i) => item(String(i), '', {size}));
  const mib = 1024 ** 2;
  assert.equal(comparisonPlan(rows(2, 8*mib+1)).count, 0);
  assert.equal(comparisonPlan(rows(50,1)).count, 24);
  assert.equal(comparisonPlan(rows(8,8*mib)).count, 6);
  const plan = comparisonPlan([...rows(5,8*mib), ...rows(2,7*mib), ...rows(2,4*mib)]);
  assert.equal(plan.limited,true);
  assert.equal(plan.count,7);
});

test('file changes, read failures and revocation never create matches', async () => {
  const a = item('a','1'), b = item('b','1'), c = item('c','1',{load:async()=>new File(['1'],'d')});
  const d = item('d','1',{load:async()=>{throw Error('missing');}});
  const e = item('e','1',{size:2}), f = item('f','1',{size:2});
  const plan = comparisonPlan([a,b,c,d,e,f]);
  const result = await plan.compare({signal:new AbortController().signal, current:r => r !== b});
  assert.deepEqual(result,{groups:[], checked:1, skipped:5});
  assert.equal(b.reads,0);
});

test('cancel an in-flight read without hashing its contents or reading another file', async () => {
  const controller = new AbortController();
  let hashes = 0;
  const first = item('a','1',{load: async ({signal, maxBytes}) => {
    assert.equal(maxBytes,1);
    assert.equal(signal,controller.signal);
    controller.abort();
    return {name:'a',size:1,arrayBuffer() { hashes++; }};
  }});
  const next = item('b','1');
  await assert.rejects(comparisonPlan([first,next]).compare({signal: controller.signal}), {name:'AbortError'});
  assert.equal(hashes+next.reads,0);
});

class Node extends EventTarget {
  children = [];
  append(...nodes) { this.children.push(...nodes); }
  prepend(...nodes) { this.children.unshift(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; }
  setAttribute(key, value) { this[key] = value; }
  find(test) {
    if (test(this)) return this;
    for (const child of this.children) {
      const match = child.find?.(test);
      if (match) return match;
    }
  }
  focus() {}
  showModal() { this.open = true; }
  close() { this.open = false; this.dispatchEvent(new Event('close')); }
  remove() { this.removed = true; }
  click() { assert.ok(!this.disabled && !this.hidden); this.dispatchEvent(new Event('click')); }
}

test('review opens without reads and selects only after the dialog is removed', async () => {
  const body = new Node();
  globalThis.window = new EventTarget();
  globalThis.document = {body,createElement:()=>new Node(),createElementNS:()=>new Node()};
  const rows = [item('x.png','1'),item('x (1).png','1',{time:200})];
  const chosen = [];
  const app = {
    gallery:{visibleItems:rows}, catalog:{choice:r=>r,get:()=>rows}, selection:{has:()=>false},
    prefs:{quickAttach:true}, pick:()=>assert.fail('quick attach must be bypassed'),
    selectForReview:r=>{assert.equal(body.children[0].removed,true); chosen.push(r);},
  };
  const done = reviewSimilar(app);
  // The dialog waits for its stylesheet, which loads on first use.
  await settle();
  assert.equal(rows[0].reads + rows[1].reads,0);
  body.find(n=>n.className==='similar-file').click();
  await done;
  assert.deepEqual(chosen,[rows[1]]);
  assert.equal(rows[0].reads + rows[1].reads,0);
});

test('explicit comparison reads only filtered results and closing review makes no selection', async t => {
  const body = new Node();
  globalThis.window = new EventTarget();
  globalThis.document = {body,createElement:()=>new Node(),createElementNS:()=>new Node()};
  const rows = [item('x.png','1'),item('y.png','1'),item('hidden.png','1')];
  const app = {
    gallery:{visibleItems:rows.slice(0,2)}, catalog:{choice:r=>r,get:()=>rows}, selection:{has:()=>false},
    selectForReview:()=>assert.fail('no selection'),
  };
  const done = reviewSimilar(app);
  // The dialog waits for its stylesheet, which loads on first use.
  await settle();
  body.find(n=>n.title==='Check for exact matches').click();
  await t.waitFor(()=>assert.ok(body.find(n=>n.className==='similar-file')));
  assert.equal(rows[0].reads + rows[1].reads,2);
  assert.equal(rows[2].reads,0);
  body.find(n=>n.title==='Close review').click();
  await done;
});
