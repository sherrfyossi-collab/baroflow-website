const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { test } = require('node:test');

function page(path) {
  return readFileSync(resolve(__dirname, '..', path, 'index.html'), 'utf8');
}

test('the homepage retains its product tour and release availability anchor', () => {
  const homepage = page('.');
  assert.match(homepage, /id="download"/);
  assert.match(homepage, /href="galaxy\/">Galaxy release status/);
  assert.match(homepage, /data-shot="Inbox and conversation"/);
  assert.match(homepage, /href="mail\/privacy\/">Privacy/);
  assert.match(homepage, /No public Mac download is available right now\./);
});

test('the existing Galaxy update route shows the hold without scripts', () => {
  const galaxy = page('galaxy');
  assert.match(galaxy, /href="https:\/\/mail\.baroflow\.com\/galaxy\/"/);
  assert.match(galaxy, /<p id="galaxy-update-status" role="status">No public Galaxy update is available right now\.<\/p>/);
  assert.doesNotMatch(galaxy, /<script\b|\bgalaxy-apk-download\b/);
});

test('public download discovery pages offer no preview installer or release assets', () => {
  for (const path of ['.', 'galaxy', 'mail/support', 'mail/privacy']) {
    assert.doesNotMatch(page(path), /baroflow-downloads|\.apk\b|\.zip\b|\bSHA-256\b/, path);
  }
});
