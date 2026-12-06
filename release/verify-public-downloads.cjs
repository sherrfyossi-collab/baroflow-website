const { createHash } = require('node:crypto');
const { readReleaseCandidates } = require('./stage-downloads.cjs');

const redirectStatuses = new Set([301, 302, 303, 307, 308]);
const releaseTags = 'https://api.github.com/repos/sherrfyossi-collab/baroflow-downloads/releases/tags/';
const assetOrigin = 'https://release-assets.githubusercontent.com';
const assetPath = /^\/github-production-release-asset\/\d+\/[a-f0-9-]+$/;
const maxAssetBytes = 2 * 1024 ** 3;
const downloadTimeoutMs = 3 * 60 * 1000;

async function verifyPublishedTag(platform, tag, request) {
  const url = releaseTags + encodeURIComponent(tag);
  let response;
  try {
    response = await request(url, {
      method: 'GET',
      headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2026-03-10' },
      credentials: 'omit',
      redirect: 'manual',
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new Error(`${platform} GitHub release metadata could not be retrieved.`);
  }
  if (response.status !== 200 || response.redirected || (response.url && response.url !== url)) {
    void response.body?.cancel().catch(() => {});
    throw new Error(`${platform} GitHub release metadata could not be verified (HTTP ${response.status}).`);
  }
  let metadata;
  try { metadata = await response.json(); } catch {
    throw new Error(`${platform} returned invalid GitHub release metadata.`);
  }
  if (metadata?.tag_name !== tag || metadata.draft !== false || metadata.immutable !== true) {
    throw new Error(`${platform} GitHub release ${tag} must be published and immutable.`);
  }
}

async function verifyDownload(platform, candidate, request) {
  const { size, url, sha256 } = candidate;
  if (!Number.isSafeInteger(size) || size <= 0 || size >= maxAssetBytes) {
    throw new Error(`${platform} artifact is outside the supported download size.`);
  }
  const signal = AbortSignal.timeout(downloadTimeoutMs);
  const options = {
    method: 'GET',
    headers: { Accept: 'application/octet-stream', 'Accept-Encoding': 'identity' },
    credentials: 'omit',
    redirect: 'manual',
    cache: 'no-store',
    signal,
  };
  const retrieve = async destination => {
    try {
      const response = await request(destination, options);
      if (!response.redirected && (!response.url || response.url === destination)) return response;
      void response.body?.cancel().catch(() => {});
    } catch { /* Report a safe error without a signed CDN URL. */ }
    throw new Error(`${platform} public download could not be retrieved within its HTTPS request bounds.`);
  };

  let response = await retrieve(url);
  if (redirectStatuses.has(response.status)) {
    const location = response.headers.get('location');
    void response.body?.cancel().catch(() => {});
    let asset;
    try { asset = new URL(location); } catch { /* Reject below. */ }
    if (!asset || asset.origin !== assetOrigin || asset.username || asset.password || asset.hash
        || !assetPath.test(asset.pathname)) {
      throw new Error(`${platform} public download redirected outside the approved GitHub release asset endpoint.`);
    }
    response = await retrieve(asset.href);
  }

  const length = response.headers.get('content-length');
  const encoding = response.headers.get('content-encoding');
  if (response.status !== 200 || !response.body || response.headers.has('content-range')) {
    void response.body?.cancel().catch(() => {});
    throw new Error(`${platform} public download did not return a complete asset (HTTP ${response.status}).`);
  }
  if ((length !== null && (!/^\d+$/.test(length) || Number(length) !== size))
      || (encoding !== null && encoding.toLowerCase() !== 'identity')) {
    void response.body.cancel().catch(() => {});
    throw new Error(`${platform} public download returned unexpected length or content encoding.`);
  }

  const hash = createHash('sha256');
  let bytes = 0;
  try {
    for await (const chunk of response.body) {
      bytes += chunk.byteLength;
      if (bytes > size) break;
      hash.update(chunk);
    }
  } catch {
    throw new Error(`${platform} public download ended before verification.`);
  }
  if (bytes !== size) throw new Error(`${platform} public download size does not match the verified artifact.`);
  if (hash.digest('hex') !== sha256) throw new Error(`${platform} public download SHA-256 does not match the verified artifact.`);
}

async function verifyCandidateDownloads(releases, request = fetch) {
  const entries = Object.entries(releases);
  if (!entries.length) throw new Error('Supply at least one verified release for public readback.');
  for (const [platform, candidate] of entries) {
    await verifyPublishedTag(platform, candidate.tag, request);
    await verifyDownload(platform, candidate, request);
  }
  return entries.map(([platform, { url, size, sha256 }]) => ({ platform, url, size, sha256 }));
}

async function verifyPublicDownloads(manifest, request) {
  return verifyCandidateDownloads(await readReleaseCandidates(manifest), request);
}

if (require.main === module) {
  const [manifest, ...extra] = process.argv.slice(2);
  if (!manifest || extra.length) {
    console.error('Usage: node release/verify-public-downloads.cjs <verified-release.json>');
    process.exitCode = 1;
  } else {
    verifyPublicDownloads(manifest).then(receipts => {
      for (const { platform, url, size, sha256 } of receipts) {
        console.log(`Verified public ${platform} download ${url} (${size} bytes, SHA-256 ${sha256}).`);
      }
    }).catch(error => {
      console.error(error.message);
      process.exitCode = 1;
    });
  }
}

module.exports = { verifyPublicDownloads, verifyCandidateDownloads };
