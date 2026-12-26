import test from 'node:test';
import assert from 'node:assert/strict';
import { Catalog } from '../sleight/core/catalog.js';
import { layoutFor, pickerHeight } from '../sleight/core/layout.js';
import { Selection, prepareAttachment } from '../sleight/core/selection.js';
import { Session } from '../sleight/core/session.js';
import { applyPrepared, needsPreparation } from '../sleight/ui/prepare-selection.js';
import { initialOptions, planBatch } from '../sleight/media/prepare-model.js';

const file = (name, data = 'contents') => new File([data], name, {lastModified:123});
function application(multiple = true, accept = '') {
  const field = {multiple, accept};
  return {catalog:new Catalog(field), selection:new Selection(multiple), session:{field}};
}

test('adaptive layouts respect upload formats, filters, and manual overrides', () => {
  for (const accept of ['.pdf','.doc,.docx','text/*','application/pdf,.txt','audio/*']) {
    assert.equal(layoutFor(accept),'list');
    assert.equal(layoutFor(accept,'all','grid'),'grid');
  }
  for (const accept of ['','.jpg,.pdf','*/*','image/*','video/mp4']) {
    assert.equal(layoutFor(accept),'grid');
    assert.equal(layoutFor(accept,'pdf'),'list');
    assert.equal(layoutFor(accept,'video','list'),'list');
  }
  // One height for a window, whatever the sources return and whenever they do.
  assert.equal(pickerHeight(900),596);
  assert.equal(pickerHeight(480),464);
});

test('picker size events are coalesced, clamped, and restored after a dialog', () => {
  const sizes = [];
  const port = {postMessage: ({height,pane}) => sizes.push([height,pane])};
  const session = new Session(port, {}, 700, 1280);
  session.resize();
  session.resize();
  session.resize(true);
  session.pane(true);
  session.receive({type:'viewport',height:480,width:1280});
  session.resize(false);
  session.receive({type:'viewport',height:900,width:1280});
  session.receive({type:'viewport',height:901,width:1290});
  session.pane(false);
  assert.deepEqual(sizes,[[596,false],[684,false],[684,true],[464,true],[596,true],[596,false]]);
  assert.equal(session.fit,undefined,'file counts must not resize the panel');
});

test('one catalog update applies hundreds of copies in order and preserves capture cleanup', async () => {
  const app = application();
  const items = app.catalog.add(Array.from({length:400}, (_,i)=>file(i+'.txt')), 'local');
  const reverse = items.toReversed();
  reverse[0].source = 'capture';
  reverse[0].createdAt = 610;
  reverse[5].captureTime = 522;
  for (const item of reverse) app.selection.toggle(item);
  const results = reverse.map((_,i)=>i === 1 ? null : file('Copy-'+i+'.txt'));
  let changes = 0;
  app.catalog.addEventListener('change', () => changes++);
  assert.equal(applyPrepared(app, reverse, results),399);
  assert.equal(changes,1);
  assert.equal(app.catalog.get('local').length,799);
  assert.equal(app.catalog.get('local')[0].name,'Copy-0.txt');
  assert.equal(app.selection.items[1],reverse[1]);
  assert.equal(app.selection.items[5].captureTime,522);
  assert.equal(app.selection.items[399].name,'Copy-399.txt');
  const payload = await prepareAttachment(app.selection.items.slice(0,1),app.session.field);
  assert.equal(payload.usedCapture,610);
  assert.equal(payload.files[0].type,'text/plain');
  assert.equal(payload.files[0].name,results[0].name);
  assert.deepEqual(await payload.files[0].bytes(),await results[0].bytes());
});

test('batch validation is atomic, and a single-file preparation replaces the previous selection', () => {
  const app = application(false,'.txt');
  const items = app.catalog.add([file('a.txt'),file('b.txt')],'local');
  app.selection.toggle(items[0]);
  assert.throws(()=>applyPrepared(app,items,[file('copy.txt'),file('invalid.png')]),/formats/);
  assert.equal(app.catalog.get('local').length,2);
  assert.deepEqual(app.selection.items,[items[0]]);
  assert.equal(applyPrepared(app,[items[1]],[file('other.txt')]),1);
  assert.deepEqual(app.selection.items.map(i=>i.name),['other.txt']);
});

test('image size suggestions respect encoders, decoder bounds and decimal KB', () => {
  const item = {name:'large.avif', type:'image/avif', size:2500000};
  const field = {accept:'image/*', maxBytes:2000000};
  assert.equal(needsPreparation(field,item),true);
  const options = initialOptions([item],field);
  assert.equal(options.kb,2000);
  assert.equal(planBatch([item],field.accept,options)[0].encode,true);
  assert.equal(needsPreparation({...field,accept:'.avif'},item),false);
  assert.equal(needsPreparation({...field,maxBytes:750},item),false);
  assert.equal(needsPreparation(field,{...item,size:42*1024**2}),false);
  assert.equal(needsPreparation(field,{...item,name:'large.pdf',type:'application/pdf'}),false);
});

test('conversions avoid case-insensitive name conflicts while reserving unchanged originals', () => {
  const items = ['Diagram.jpg','diagram.png','Diagram.webp','Diagram (1).webp'].map(name=>file(name));
  const plan = planBatch(items,'image/*',{type:'image/webp'});
  assert.deepEqual(plan.map(row=>row.name),['Diagram (2).webp','diagram (3).webp','Diagram.webp','Diagram (1).webp']);
  assert.equal(plan[2].encode,false);
  assert.equal(plan[3].encode,false);
});
