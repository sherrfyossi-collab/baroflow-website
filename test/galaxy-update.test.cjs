const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const html = readFileSync(resolve(__dirname, '../galaxy/index.html'), 'utf8');
const script = readFileSync(resolve(__dirname, '../assets/galaxy-update.js'), 'utf8');
const currentBuild = Number(html.match(/id="galaxy-published-build">(\d+)</)[1]);
const publishedAPK = html.match(/id="galaxy-apk-download"[^>]*href="([^"]+)"/)[1];

function render(search) {
  function element(textContent = '') {
    return { textContent, hidden: true, removed: false, remove() { this.removed = true; } };
  }
  const heading = element('Public preview');
  const download = { ...element(), href: publishedAPK };
  const instructions = element();
  const status = element();
  const nodes = {
    '#galaxy-published-build': element(String(currentBuild)),
    '#galaxy-release-heading': heading,
    '#galaxy-apk-download': download,
    '#galaxy-install-instructions': instructions,
    '#galaxy-update-status': status,
  };
  vm.runInNewContext(script, { URLSearchParams, window: { location: { search } }, document: { querySelector: id => nodes[id] } });
  return { heading, download, instructions, status };
}

test('the public download stays available without an installed build', () => {
  assert.match(html, /script-src 'self'/);
  assert.match(html, /<script defer src="\.\.\/assets\/galaxy-update\.js"><\/script>/);
  const { download, status } = render('');
  assert.match(download.href, /releases\/download\/galaxy-v[^/]+\/BaroFlow-Mail-Galaxy-.*\.apk$/);
  assert.equal(download.removed, false);
  assert.equal(status.hidden, true);
});

test('older builds see the public update and the same signed APK', () => {
  const { download, status } = render(`?build=${currentBuild - 1}`);
  assert.equal(download.removed, false);
  assert.equal(download.href, publishedAPK);
  assert.equal(status.hidden, false);
  assert.equal(status.textContent, 'A public update is available.');
});

test('equal and newer builds see the latest public version without a download', () => {
  for (const installed of [currentBuild, currentBuild + 1]) {
    const { heading, download, instructions, status } = render(`?build=${installed}`);
    assert.equal(heading.textContent, 'Latest public preview');
    assert.equal(download.removed, true);
    assert.equal(instructions.removed, true);
    assert.equal(status.hidden, false);
    assert.equal(status.textContent, 'No newer public update is available.');
  }
});

test('empty, malformed, duplicate, and oversized build values do not offer an update', () => {
  for (const query of ['?build=', '?build=0', '?build=-1', '?build=19.2', '?build=10000000000000000', '?build=18&build=19']) {
    const { download, status } = render(query);
    assert.equal(download.removed, true);
    assert.equal(status.hidden, false);
    assert.equal(status.textContent, 'This update link could not verify your installed build.');
  }
});
