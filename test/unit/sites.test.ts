import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeHosts, siteHost, unsupportedReason, withHost } from '../../src/shared/sites.ts';

test('the off switch is kept per hostname, for web pages only', () => {
  assert.equal(siteHost('https://www.facebook.com/photos?x=1'), 'www.facebook.com');
  assert.equal(siteHost('http://localhost:8080/x'), 'localhost');
  assert.equal(siteHost('file:///C:/x'), null);
  assert.equal(siteHost('chrome://settings'), null);
  assert.equal(siteHost(undefined), null);
  assert.equal(siteHost('not a url'), null);
});

test('the stored list is cleaned, sorted and free of duplicates', () => {
  assert.deepEqual(normalizeHosts(['b.com', 'A.com', 'b.com', 42, '', 'bad host', '[::1]']), ['[::1]', 'a.com', 'b.com']);
  assert.deepEqual(normalizeHosts('a.com'), []);
  assert.deepEqual(normalizeHosts(undefined), []);
  assert.deepEqual(withHost(['a.com'], 'B.com', true), ['a.com', 'b.com']);
  assert.deepEqual(withHost(['a.com', 'b.com'], 'a.com', false), ['b.com']);
  assert.deepEqual(withHost(['a.com'], 'a.com', true), ['a.com']);
});

test('pages Sleight cannot run on', () => {
  assert.equal(unsupportedReason('https://example.com/'), null);
  assert.match(unsupportedReason('chrome://settings')!, /browser pages/);
  assert.match(unsupportedReason('https://chromewebstore.google.com/detail/x')!, /Web Store/);
  assert.match(unsupportedReason(undefined)!, /can’t run on this page/);
  assert.match(unsupportedReason('about:blank')!, /can’t run on this page/);
  assert.match(unsupportedReason('data:text/html,x')!, /can’t run on this page/);
  assert.match(unsupportedReason('edge://settings')!, /browser pages/);
  assert.match(unsupportedReason('file:///C:/Users/me/page.html')!, /not on files opened from your computer/);
});
