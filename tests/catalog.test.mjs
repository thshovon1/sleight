import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Catalog } from '../sleight/core/catalog.js';
import { prepareAttachment } from '../sleight/core/selection.js';
import { claim, Session } from '../sleight/core/session.js';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { accepts } from '../sleight/shared/files.js';

const file = (name, type, text = 'hello') => new File([text], name, {type, lastModified: 1500});

test('a delayed refresh cannot overwrite newer clipboard contents', async () => {
  const catalog = new Catalog({accept:''});
  let finish;
  globalThis.window = new EventTarget();
  globalThis.document = {execCommand: () => false, hasFocus: () => true};
  navigator.clipboard = {read: () => new Promise(resolve => { finish = resolve; })};
  const slow = catalog.refresh('clipboard');
  catalog.insertClips([{id:'new',name:'new.pdf',type:'application/pdf',source:'clipboard'}]);
  finish([]);
  await slow;
  assert.equal(catalog.view('recent', '', 'all').quick[0].name, 'new.pdf');
});

test('convertible files remain discoverable from every source and selection rejects raw mismatches', async () => {
  const field = {accept: '.jpeg', multiple: true};
  const catalog = new Catalog(field);
  assert.equal(catalog.output.ext, '.jpeg');
  const [image, other] = catalog.add([file('1.png','image/png'), file('none.pdf','application/pdf')], 'local');
  for (const source of ['clipboard','download','capture','pinned','folder','history']) {
    catalog.set(source, [{...image, id:source, source}]);
  }
  assert.equal(catalog.allowed(other), false);
  const list = catalog.view('recent', '', 'all');
  assert.equal(list.quick.length, 2);
  assert.equal(list.items.length, 2);
  assert.equal(catalog.view('recent','png','image').items.length, 4);
  for (const source of ['pinned','folder','history']) assert.equal(catalog.view(source,'','all').items.length,1);
  await assert.rejects(prepareAttachment([image],field),/does not match/);
});

test('repeated imports with identical metadata keep distinct IDs and bytes', async () => {
  const field = {accept:'',multiple:true};
  const catalog = new Catalog(field);
  const items = ['aa','bb'].map(value => catalog.add([file('foo.txt','text/plain',value)], 'local')[0]);
  assert.notEqual(items[0].id,items[1].id);
  const {files,duplicates} = await prepareAttachment(items,field);
  assert.deepEqual(await Promise.all(files.map(f=>f.text())),['aa','bb']);
  assert.deepEqual(duplicates,[]);
});

test('conflicting MIME is rejected before pin or attach', async () => {
  const catalog = new Catalog({accept:''});
  const [item] = catalog.add([file('x.jpg','image/png')],'local');
  await assert.rejects(item.load(),/type and extension/);
});

test('matcher agrees in isolated and extension contexts across file filters', () => {
  const context = {};
  runInNewContext(readFileSync(new URL('../sleight/bridge/match.js', import.meta.url),'utf8'), context);
  for (const rule of ['', '*', '.JPEG', 'text/*', 'image/jpeg', 'video/*', 'image/png, .csv', '.zip', '*/*', '.tar.gz', 'audio/mpeg']) {
    for (const extension of ['jpg','jpeg','txt','png','avif','gif','webp','pdf','mp3','mp4','csv','tar.gz','']) {
      for (const type of ['', 'application/octet-stream', 'application/zip']) {
        const input = {name: 'example.'+extension, type};
        assert.equal(context.__sleightAccepts(rule,input),accepts(rule,input));
      }
    }
  }
});

test('the handshake rejects unrelated parent windows, token mismatch and wrong origins', async () => {
  const token = 'b'.repeat(32);
  const source = {};
  const port = {close(){ this.closed = true; }};
  const event = {source, data:{type:'sleight-hello',sessionId:token},origin:'https://example.test',ports:[port]};
  let calls = 0;
  globalThis.chrome = {runtime:{sendMessage: async message => {
    calls++;
    assert.equal(message.parentOrigin, event.origin);
    return {ok:true,field:{origin:'https://wrong.test'}};
  }}};
  assert.equal(await claim(event,token,{}),null);
  assert.equal(await claim(event,'a'.repeat(32),source),null);
  assert.equal(calls,0);
  assert.equal(await claim(event,token,source),null);
  assert.equal(port.closed,true);
});

test('capture and attachment each wait for matching messages, reject repeats and recover on cancellation', async () => {
  const sent = [];
  const port = {postMessage: msg=>sent.push(msg)};
  const session = new Session(port, {}, 410);
  session.resize(true);
  assert.equal(sent[0].height, 394);
  const pending = session.request('capture');
  await assert.rejects(session.request('capture'), /working/);
  port.onmessage({data:{type:'capture-result',ok:false,cancelled:true}});
  assert.equal((await pending).cancelled,true);
  const attach = session.request('attach',{files:[]});
  port.onmessage({data:{type:'attach-result',ok:false}});
  await assert.rejects(attach,/Browse PC/);
});
