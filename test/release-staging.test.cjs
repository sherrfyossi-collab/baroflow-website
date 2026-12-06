const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');
const { stage: stageSite } = require('../release/stage-downloads.cjs');
const { verifyCandidateDownloads, verifyPublicDownloads } = require('../release/verify-public-downloads.cjs');

const site = resolve(__dirname, '..');
const stage = join(site, 'release/stage-downloads.cjs');
const googleAudienceReceipt = 'Verified the packaged Google OAuth audience in Supabase Auth with nonce checking enabled.';
const microsoftPublisherReceipt = 'Verified the approved Microsoft publisher in the application export.';
const redistributionReceipt = 'Verified the bundled upstream redistribution notices.';

function workspace(t) {
  const directory = mkdtempSync(join(tmpdir(), 'baroflow-stage-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

function run(output, manifest, fetchHook, flags = []) {
  return spawnSync(process.execPath, [...(fetchHook ? ['--require', fetchHook] : []),
    stage, output, ...(manifest ? [manifest] : []), ...flags], { encoding: 'utf8' });
}

function fixture(directory, platform, overrides = {}) {
  const mac = platform === 'mac';
  const version = overrides.version ?? (mac ? '9.15.122' : '9.1.46');
  const build = overrides.build ?? 47;
  const file = mac ? `BaroFlow-Mail-${version}-macOS-arm64.zip` : `BaroFlow-Mail-Galaxy-${version}-b${build}.apk`;
  const tag = `${mac ? 'mail' : 'galaxy'}-v${version}`;
  const verificationLog = `${platform}-${version}.log`;
  const bytes = `Unpublished test bytes for ${platform} ${version} build ${build}`;
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  writeFileSync(join(directory, file), bytes);
  const lines = mac ? [
    'Verified the bundled production registration against hosted enrollment and billing endpoints.',
    `Verified exact Mac delivery ZIP ${version} · SHA-256: ${sha256}`,
  ] : [
    'Verified hosted Galaxy enrollment challenges and billing authentication from the signed APK.',
    `Verified com.baroflow.mail.android ${version} (build ${build}) with the production signer.`,
    `SHA-256 ${sha256}`,
  ];
  writeFileSync(join(directory, verificationLog),
    [...lines, googleAudienceReceipt, microsoftPublisherReceipt, redistributionReceipt].join('\n'));
  return { version, ...(mac ? {} : { build }), file, sha256, verificationLog,
    url: `https://github.com/sherrfyossi-collab/baroflow-downloads/releases/download/${tag}/${file}` };
}

function tagMetadata(candidate) {
  const tag = new URL(candidate.url).pathname.split('/').at(-2);
  return {
    url: `https://api.github.com/repos/sherrfyossi-collab/baroflow-downloads/releases/tags/${tag}`,
    body: { tag_name: tag, draft: false, immutable: true },
  };
}

function withPublishedTags(candidates, readAsset) {
  const tags = new Map(candidates.map(candidate => {
    const { url, body } = tagMetadata(candidate);
    return [url, body];
  }));
  return (url, options) => {
    if (!tags.has(url)) return readAsset(url, options);
    assert.equal(options.method, 'GET');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'manual');
    assert.equal(options.headers.Accept, 'application/vnd.github+json');
    assert.ok(options.signal instanceof AbortSignal);
    return Response.json(tags.get(url));
  };
}

function assertPreserved(target, names) {
  for (const name of names) {
    assert.deepEqual(readFileSync(join(target, name)), readFileSync(join(site, name)), name);
  }
}

const privacyAndSupport = ['mail/privacy/index.html', 'mail/support/index.html'];

test('the default stage preserves both holds, privacy and support byte for byte', t => {
  const output = join(workspace(t), 'hold');
  const result = run(output);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Mac: hold\. Galaxy: hold\./);
  assertPreserved(output, ['index.html', 'galaxy/index.html', ...privacyAndSupport]);
  assert.equal(existsSync(join(output, 'assets/galaxy-update.js')), false);
  assert.equal(existsSync(join(output, 'release')), false);
  assert.notEqual(run(output).status, 0, 'an existing stage must never be overwritten');
});

test('manifest staging requires anonymous readback even without an explicit flag', t => {
  const directory = workspace(t);
  const manifest = join(directory, 'release.json');
  const output = join(directory, 'unavailable');
  const fetchHook = join(directory, 'fetch-hook.cjs');
  const galaxy = fixture(directory, 'galaxy');
  writeFileSync(manifest, JSON.stringify({ galaxy }));
  writeFileSync(fetchHook, 'global.fetch = async () => new Response(null, { status: 404 });\n');
  const result = run(output, manifest, fetchHook);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /HTTP 404/);
  assert.equal(existsSync(output), false);

  const hold = join(directory, 'hold');
  assert.equal(run(hold, undefined, fetchHook).status, 0);
  assertPreserved(hold, ['index.html', 'galaxy/index.html', ...privacyAndSupport]);

  const metadata = tagMetadata(galaxy);
  writeFileSync(fetchHook, `global.fetch = async (url, options) => {
    if (options.credentials !== 'omit') throw Error('Unexpected credentials');
    if (url === ${JSON.stringify(metadata.url)}) return Response.json(${JSON.stringify(metadata.body)});
    if (url !== ${JSON.stringify(galaxy.url)}) throw Error('Unexpected URL');
    return new Response(require('node:fs').readFileSync(${JSON.stringify(join(directory, galaxy.file))}));
  };`);
  const verified = join(directory, 'verified');
  const complete = run(verified, manifest, fetchHook);
  assert.equal(complete.status, 0, complete.stderr);
  assert.ok(readFileSync(join(verified, 'galaxy/index.html'), 'utf8').includes(`href="${galaxy.url}"`));
});

test('the exact workflow candidate drives the URL, version and checksum on each staged page', async t => {
  const directory = workspace(t);
  const output = join(directory, 'candidate');
  const manifest = join(directory, 'verified.json');
  const mac = fixture(directory, 'mac');
  const galaxy = fixture(directory, 'galaxy');
  const checkPublic = releases => verifyCandidateDownloads(releases, withPublishedTags([mac, galaxy], async url => {
    const candidate = [mac, galaxy].find(release => release.url === url);
    assert.ok(candidate);
    return new Response(readFileSync(join(directory, candidate.file)));
  }));
  writeFileSync(manifest, JSON.stringify({ mac, galaxy }));
  await stageSite(output, manifest, checkPublic);
  assertPreserved(output, ['mail/privacy/index.html']);
  for (const path of ['index.html', 'mail/support/index.html']) {
    const html = readFileSync(join(output, path), 'utf8');
    assert.match(html, /The public iPhone release is in preparation\./);
    assert.doesNotMatch(html, /Public releases for Mac, Samsung Galaxy, and iPhone are in preparation/);
  }
  assert.match(readFileSync(join(output, 'mail/support/index.html'), 'utf8'), /The public builds require an active subscription/);
  for (const [path, candidate] of [['index.html', mac], ['galaxy/index.html', galaxy]]) {
    const html = readFileSync(join(output, path), 'utf8');
    assert.ok(html.includes(`href="${candidate.url}"`));
    assert.ok(html.includes(candidate.version));
    assert.ok(html.replaceAll('<wbr>', '').includes(candidate.sha256));
    assert.equal(existsSync(join(output, candidate.file)), false);
    assert.equal(existsSync(join(output, candidate.verificationLog)), false);
  }
  const galaxyHtml = readFileSync(join(output, 'galaxy/index.html'), 'utf8');
  assert.match(galaxyHtml, /id="galaxy-published-build">47<\/span>/);
  assert.match(galaxyHtml, /id="galaxy-download-button" hidden/);
  assert.match(galaxyHtml, /id="galaxy-download-details" hidden/);
  assert.equal(existsSync(join(output, 'verified.json')), false);

  writeFileSync(manifest, JSON.stringify({ mac }));
  const macOnly = join(directory, 'mac-only');
  await stageSite(macOnly, manifest, checkPublic);
  assertPreserved(macOnly, ['galaxy/index.html', 'mail/privacy/index.html']);
  assert.match(readFileSync(join(macOnly, 'index.html'), 'utf8'), /No public Galaxy download is available/);
  assert.match(readFileSync(join(macOnly, 'mail/support/index.html'), 'utf8'),
    /Public releases for Samsung Galaxy and iPhone are in preparation/);

  writeFileSync(manifest, JSON.stringify({ galaxy }));
  const galaxyOnly = join(directory, 'galaxy-only');
  await stageSite(galaxyOnly, manifest, checkPublic);
  assert.match(readFileSync(join(galaxyOnly, 'index.html'), 'utf8'), /No public Mac download is available/);
  assert.match(readFileSync(join(galaxyOnly, 'mail/support/index.html'), 'utf8'),
    /Public releases for Mac and iPhone are in preparation/);
});

function stageFrom(publishedSite) {
  return (output, manifest, verify) => stageSite(output, manifest, verify, publishedSite);
}

test('the CLI can stage from a separate Pages checkout without copying release tooling', t => {
  const directory = workspace(t);
  const pages = join(directory, 'pages');
  const output = join(directory, 'next');
  assert.equal(run(pages).status, 0);
  assert.equal(existsSync(join(pages, 'release')), false);
  const path = join(pages, 'index.html');
  const edited = readFileSync(path, 'utf8').replace('</footer>', '<a href="mail/terms/">Terms of use</a></footer>');
  writeFileSync(path, edited);
  const result = run(output, undefined, undefined, ['--site-source', pages, '--verify-public']);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(join(output, 'index.html'), 'utf8'), edited);
  const nested = run(join(pages, 'nested-stage'), undefined, undefined, ['--site-source', pages]);
  assert.notEqual(nested.status, 0);
  assert.match(nested.stderr, /outside the website checkouts/);
  const manifest = join(pages, 'assets', 'private-manifest.json');
  writeFileSync(manifest, '{}');
  const privateInput = run(join(directory, 'private-rejected'), manifest, undefined, ['--site-source', pages]);
  assert.notEqual(privateInput.status, 0);
  assert.match(privateInput.stderr, /outside the website checkout/);
  assert.equal(existsSync(join(directory, 'private-rejected')), false);
});

test('publishing either download first preserves and revalidates it when the other goes live', async t => {
  const directory = workspace(t);
  const candidates = { mac: fixture(directory, 'mac'), galaxy: fixture(directory, 'galaxy') };
  const manifest = join(directory, 'private-release.json');
  for (const [first, second] of [['galaxy', 'mac'], ['mac', 'galaxy']]) {
    const existing = candidates[first];
    const next = candidates[second];
    const existingSite = join(directory, first);
    const combinedSite = join(directory, `${first}-then-${second}`);
    const downloads = [];
    const checkPublic = (releases, unavailable) => verifyCandidateDownloads(releases,
      withPublishedTags([existing, next], url => {
        downloads.push(url);
        if (url === unavailable) return new Response(null, { status: 404 });
        const candidate = [existing, next].find(release => release.url === url);
        return new Response(readFileSync(join(directory, candidate.file)));
      }));

    writeFileSync(manifest, JSON.stringify({ [first]: existing }));
    await stageSite(existingSite, manifest, checkPublic);
    assert.deepEqual(downloads.splice(0), [existing.url]);
    const indexPath = join(existingSite, 'index.html');
    const termsLink = '<a href="mail/terms/">Terms of use</a>';
    writeFileSync(indexPath, readFileSync(indexPath, 'utf8').replace('</footer>', termsLink + '</footer>'));
    const stageNext = stageFrom(existingSite);

    writeFileSync(manifest, JSON.stringify({ [second]: next }));
    await assert.rejects(stageNext(combinedSite, manifest, releases => checkPublic(releases, existing.url)), /HTTP 404/);
    assert.equal(existsSync(combinedSite), false);
    assert.deepEqual(downloads.splice(0), [existing.url]);
    await stageNext(combinedSite, manifest, checkPublic);
    assert.deepEqual(downloads.splice(0), [existing.url, next.url]);

    const homepage = readFileSync(join(combinedSite, 'index.html'), 'utf8');
    const galaxyPage = readFileSync(join(combinedSite, 'galaxy/index.html'), 'utf8');
    assert.ok(homepage.includes(termsLink));
    assert.ok(homepage.includes(`href="${candidates.mac.url}"`));
    assert.ok(galaxyPage.includes(`href="${candidates.galaxy.url}"`));
    for (const candidate of [existing, next]) {
      assert.equal(homepage.includes(candidate.verificationLog), false);
      assert.equal(existsSync(join(combinedSite, candidate.verificationLog)), false);
      assert.equal(existsSync(join(combinedSite, candidate.file)), false);
    }
    assert.equal(existsSync(join(combinedSite, 'private-release.json')), false);
  }
});

test('a staged checkout accepts a restage, a Galaxy update and a verified rollback while keeping Mac', async t => {
  const directory = workspace(t);
  const manifest = join(directory, 'private-release.json');
  const mac = fixture(directory, 'mac');
  const galaxy = fixture(directory, 'galaxy');
  const updatedGalaxy = fixture(directory, 'galaxy', { version: '9.1.47', build: 48 });
  const downloads = [];
  const checkPublic = releases => verifyCandidateDownloads(releases,
    withPublishedTags([mac, galaxy, updatedGalaxy], url => {
      downloads.push(url);
      const candidate = [mac, galaxy, updatedGalaxy].find(release => release.url === url);
      return new Response(readFileSync(join(directory, candidate.file)));
    }));

  const currentSite = join(directory, 'current');
  writeFileSync(manifest, JSON.stringify({ mac, galaxy }));
  await stageSite(currentSite, manifest, checkPublic);
  downloads.length = 0;
  const stageNext = stageFrom(currentSite);

  const unchangedSite = join(directory, 'unchanged');
  writeFileSync(manifest, JSON.stringify({ galaxy }));
  await stageNext(unchangedSite, manifest, checkPublic);
  assert.deepEqual(downloads.splice(0), [mac.url, galaxy.url]);
  for (const file of ['index.html', 'galaxy/index.html', 'mail/support/index.html']) {
    assert.deepEqual(readFileSync(join(unchangedSite, file)), readFileSync(join(currentSite, file)));
  }
  await stageNext(join(directory, 'without-manifest'), undefined, checkPublic);
  assert.deepEqual(downloads.splice(0), [mac.url, galaxy.url]);

  const updatedSite = join(directory, 'updated');
  writeFileSync(manifest, JSON.stringify({ galaxy: updatedGalaxy }));
  await stageNext(updatedSite, manifest, checkPublic);
  assert.deepEqual(downloads.splice(0), [mac.url, updatedGalaxy.url]);
  assert.ok(readFileSync(join(updatedSite, 'index.html'), 'utf8').includes(mac.url));
  const updatePage = readFileSync(join(updatedSite, 'galaxy/index.html'), 'utf8');
  assert.match(updatePage, /id="galaxy-published-build">48<\/span>/);
  assert.ok(updatePage.includes(`href="${updatedGalaxy.url}"`));
  assert.equal(updatePage.includes(galaxy.url), false);
  assert.equal(updatePage.match(/src="..\/assets\/galaxy-update\.js"/g).length, 1);

  const stageAfterUpdate = stageFrom(updatedSite);
  const restoredSite = join(directory, 'restored');
  writeFileSync(manifest, JSON.stringify({ galaxy }));
  await stageAfterUpdate(restoredSite, manifest, checkPublic);
  assert.deepEqual(downloads.splice(0), [mac.url, galaxy.url]);
  assert.deepEqual(readFileSync(join(restoredSite, 'galaxy/index.html')), readFileSync(join(currentSite, 'galaxy/index.html')));
});

test('stale, modified and unverified builds cannot produce a site stage', t => {
  const directory = workspace(t);
  const output = join(directory, 'rejected');
  const manifest = join(directory, 'verified.json');
  const mac = fixture(directory, 'mac');
  const galaxy = fixture(directory, 'galaxy');
  const testingLog = 'private-testing.log';
  writeFileSync(join(directory, testingLog),
    `Verified com.baroflow.mail.android ${galaxy.version} (build 47) with the production signer.\nSHA-256 ${galaxy.sha256}`);
  const cases = [
    [{ mac: { ...mac, version: '0.15.121' }, galaxy }, /mac release version must be at least 0\.15\.122/],
    [{ galaxy: { ...galaxy, version: '0.1.45', build: 46 } }, /galaxy release version must be at least 0\.1\.46/],
    [{ galaxy: { ...galaxy, build: 46 } }, /build code of at least 47/],
    [{ galaxy: { ...galaxy, url: galaxy.url.replace('github.com/', 'github.com.evil.test/') } }, /exact production release tag and file/],
    [{ galaxy: { ...galaxy, url: `${galaxy.url}?download=true` } }, /exact production release tag and file/],
    [{ galaxy: { ...galaxy, url: galaxy.url.replace('-b47.apk', '-b46.apk') } }, /exact production release tag and file/],
    [{ galaxy: { ...galaxy, file: 'unverified.apk' } }, /exact named distribution file/],
    [{ galaxy: { ...galaxy, sha256: '0'.repeat(64) } }, /failed SHA-256 verification/],
    [{ galaxy: { ...galaxy, verificationLog: testingLog } }, /successful production verifier log/],
    [{ galaxy: { ...galaxy, verificationLog: mac.verificationLog } }, /successful production verifier log/],
  ];
  for (const [input, error] of cases) {
    writeFileSync(manifest, JSON.stringify(input));
    const result = run(output, manifest);
    assert.equal(result.status, 1);
    assert.match(result.stderr, error);
    assert.equal(existsSync(output), false, 'a failed candidate must leave the output absent');
  }
});

test('both website downloads require provider and redistribution verification receipts', t => {
  const directory = workspace(t);
  const output = join(directory, 'rejected');
  const manifest = join(directory, 'verified.json');
  for (const platform of ['mac', 'galaxy']) {
    const release = fixture(directory, platform);
    const log = join(directory, release.verificationLog);
    const lines = readFileSync(log, 'utf8').split('\n');
    for (const missing of [googleAudienceReceipt, microsoftPublisherReceipt, redistributionReceipt]) {
      writeFileSync(log, lines.filter(line => line !== missing).join('\n'));
      writeFileSync(manifest, JSON.stringify({ [platform]: release }));
      const result = run(output, manifest);
      assert.equal(result.status, 1, platform + ' accepted a stale production receipt');
      assert.match(result.stderr, /successful production verifier log/);
      assert.equal(existsSync(output), false);
    }
  }
});

test('a production asset requires an immutable published GitHub tag before downloading', async t => {
  const directory = workspace(t);
  const manifest = join(directory, 'release.json');
  const galaxy = fixture(directory, 'galaxy');
  writeFileSync(manifest, JSON.stringify({ galaxy }));
  const { url: metadataUrl, body: published } = tagMetadata(galaxy);
  for (const [metadata, pattern] of [
    [Response.json({ ...published, immutable: false }), /published and immutable/],
    [Response.json({ ...published, immutable: undefined }), /published and immutable/],
    [Response.json({ ...published, draft: true }), /published and immutable/],
    [Response.json({ ...published, tag_name: 'other-tag' }), /published and immutable/],
    [new Response('invalid metadata'), /invalid GitHub release metadata/],
    [new Response(null, { status: 404 }), /GitHub release metadata.*HTTP 404/],
    [new Response(null, { status: 302, headers: { Location: galaxy.url } }), /GitHub release metadata.*HTTP 302/],
  ]) {
    const requests = [];
    await assert.rejects(verifyPublicDownloads(manifest, (url, options) => {
      requests.push(url);
      if (url !== metadataUrl) return new Response(readFileSync(join(directory, galaxy.file)));
      assert.equal(options.credentials, 'omit');
      assert.equal(options.redirect, 'manual');
      return metadata;
    }), pattern);
    assert.deepEqual(requests, [metadataUrl]);
  }
});

test('publishable staging checks the exact anonymous download before creating the site', async t => {
  const directory = workspace(t);
  const manifest = join(directory, 'release.json');
  const galaxy = fixture(directory, 'galaxy');
  writeFileSync(manifest, JSON.stringify({ galaxy }));
  const target = join(directory, 'export');
  await assert.rejects(stageSite(target, manifest, candidates =>
    verifyCandidateDownloads(candidates, withPublishedTags([galaxy], () => new Response(null, { status: 404 })))), /HTTP 404/);
  assert.equal(existsSync(target), false);
  await stageSite(target, manifest, candidates => verifyCandidateDownloads(candidates, withPublishedTags([galaxy], (url, request) => {
    assert.equal(request.credentials, 'omit');
    assert.equal(url, galaxy.url);
    writeFileSync(manifest, '{}');
    return new Response(readFileSync(join(directory, galaxy.file)));
  })));
  const html = readFileSync(join(target, 'galaxy/index.html'), 'utf8');
  assert.ok(html.includes(galaxy.url));
  assert.ok(html.replaceAll('<wbr>', '').includes(galaxy.sha256));
});

const githubAsset = 'https://release-assets.githubusercontent.com/github-production-release-asset/12345/00000000-0000-0000-0000-000000000000?fixture=private';

test('anonymous public readback streams both canonical assets and follows one GitHub asset redirect', async t => {
  const directory = workspace(t);
  const manifest = join(directory, 'release.json');
  const mac = fixture(directory, 'mac');
  const galaxy = fixture(directory, 'galaxy');
  writeFileSync(manifest, JSON.stringify({ mac, galaxy }));
  const macBytes = readFileSync(join(directory, mac.file));
  const galaxyBytes = readFileSync(join(directory, galaxy.file));
  const requests = [];
  const request = withPublishedTags([mac, galaxy], async (url, options) => {
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'manual');
    assert.equal(options.credentials, 'omit');
    assert.deepEqual(options.headers, { Accept: 'application/octet-stream', 'Accept-Encoding': 'identity' });
    assert.ok(options.signal instanceof AbortSignal);
    if (url === mac.url) return new Response(null, { status: 302, headers: { Location: githubAsset } });
    if (url === galaxy.url) return new Response(galaxyBytes, { headers: { 'Content-Length': galaxyBytes.length } });
    assert.equal(url, githubAsset);
    return new Response(new ReadableStream({
      start(stream) {
        stream.enqueue(macBytes.subarray(0, 10));
        stream.enqueue(macBytes.subarray(10));
        stream.close();
      },
    }));
  });
  const receipts = await verifyPublicDownloads(manifest, (url, options) => {
    requests.push([url, options.signal]);
    return request(url, options);
  });
  assert.deepEqual(requests.map(([url]) => url), [tagMetadata(mac).url, mac.url, githubAsset, tagMetadata(galaxy).url, galaxy.url]);
  assert.equal(requests[1][1], requests[2][1], 'the redirect shares the entire download deadline');
  assert.deepEqual(receipts, [
    { platform: 'mac', url: mac.url, size: macBytes.length, sha256: mac.sha256 },
    { platform: 'galaxy', url: galaxy.url, size: galaxyBytes.length, sha256: galaxy.sha256 },
  ]);
  assert.doesNotMatch(JSON.stringify(receipts), /fixture=private/);
});

test('public readback rejects invalid input before contacting GitHub', async t => {
  const directory = workspace(t);
  const manifest = join(directory, 'release.json');
  const galaxy = fixture(directory, 'galaxy');
  for (const [input, error] of [
    [{}, /Supply at least one verified release/],
    [{ galaxy: { ...galaxy, url: `${galaxy.url}?extra=1` } }, /exact production release tag and file/],
    [{ galaxy: { ...galaxy, sha256: '0'.repeat(64) } }, /failed SHA-256 verification/],
  ]) {
    writeFileSync(manifest, JSON.stringify(input));
    await assert.rejects(verifyPublicDownloads(manifest, () => assert.fail('unexpected network request')), error);
  }
});

test('public readback rejects unpinned redirects, unavailable assets and changed bytes', async t => {
  const directory = workspace(t);
  const manifest = join(directory, 'release.json');
  const galaxy = fixture(directory, 'galaxy');
  writeFileSync(manifest, JSON.stringify({ galaxy }));
  const bytes = readFileSync(join(directory, galaxy.file));
  const changed = Buffer.from(bytes);
  changed[0] ^= 1;
  for (const location of [undefined, '/login', githubAsset.replace('https:', 'http:'),
    githubAsset.replace('release-assets.', 'sub.release-assets.'), `${githubAsset}#fragment`,
    githubAsset.replace('https://', 'https://account@'), githubAsset.replace('/github-production-release-asset/', '/elsewhere/')]) {
    let requests = 0;
    await assert.rejects(verifyPublicDownloads(manifest, withPublishedTags([galaxy], async url => {
      requests++;
      assert.equal(url, galaxy.url);
      return new Response(null, { status: 302, headers: location ? { Location: location } : {} });
    })), /redirected outside the approved GitHub release asset endpoint/);
    assert.equal(requests, 1, location);
  }
  for (const [response, error] of [
    [new Response(null, { status: 404 }), /HTTP 404/],
    [new Response(bytes, { status: 206 }), /HTTP 206/],
    [new Response(bytes, { headers: { 'Content-Range': 'bytes 0-1/2' } }), /complete asset/],
    [new Response(bytes, { headers: { 'Content-Length': bytes.length + 1 } }), /unexpected length/],
    [new Response(bytes, { headers: { 'Content-Encoding': 'gzip' } }), /content encoding/],
    [new Response(bytes.subarray(1)), /size does not match/],
    [new Response(Buffer.concat([bytes, bytes])), /size does not match/],
    [new Response(changed), /SHA-256 does not match/],
  ]) {
    await assert.rejects(verifyPublicDownloads(manifest, withPublishedTags([galaxy], async url => {
      assert.equal(url, galaxy.url);
      return response;
    })), error);
  }
  await assert.rejects(verifyPublicDownloads(manifest, withPublishedTags([galaxy], async url => {
    if (url === galaxy.url) return new Response(null, { status: 302, headers: { Location: githubAsset } });
    assert.equal(url, githubAsset);
    return new Response(null, { status: 302, headers: { Location: githubAsset } });
  })), /complete asset \(HTTP 302\)/);
  await assert.rejects(verifyPublicDownloads(manifest, withPublishedTags([galaxy], async url => {
    if (url === galaxy.url) return new Response(null, { status: 302, headers: { Location: githubAsset } });
    throw new Error(`Could not load ${url}`);
  })), error => /HTTPS request bounds/.test(error.message) && !error.message.includes('fixture=private'));
});

test('Galaxy only reveals its download on the release page or for a verified older installed build', () => {
  const script = readFileSync(join(site, 'release/galaxy-update.js'), 'utf8');
  function render(search) {
    const element = () => ({ hidden: true, removed: false, textContent: '', remove() { this.removed = true; } });
    const button = element(), details = element(), status = element(), heading = element();
    const nodes = {
      '#galaxy-download-button': button, '#galaxy-download-details': details,
      '#galaxy-release-heading': heading, '#galaxy-published-build': { textContent: '47' },
      '#galaxy-update-status': status,
    };
    runInNewContext(script, { URLSearchParams, window: { location: { search } },
      document: { querySelector: id => nodes[id] } });
    return { button, details, status };
  }
  for (const query of ['', '?build=36', '?build=46']) {
    const { button, details, status } = render(query);
    assert.equal(button.hidden, false);
    assert.equal(details.hidden, false);
    assert.equal(status.hidden, !query);
    if (query) assert.match(status.textContent, /A public update is available/);
  }
  for (const query of ['?build=47', '?build=48', '?build=', '?build=0', '?build=-1', '?build=37.1',
    '?build=9999999999999999', '?build=37&build=38']) {
    const { button, details, status } = render(query);
    assert.equal(button.removed, true, query);
    assert.equal(details.removed, true, query);
    assert.equal(status.hidden, false, query);
  }
});
