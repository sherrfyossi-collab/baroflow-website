const { createHash } = require('node:crypto');
const { createReadStream } = require('node:fs');
const { copyFile, cp, lstat, mkdir, readFile, realpath, writeFile } = require('node:fs/promises');
const { basename, dirname, join, resolve, sep } = require('node:path');
const { parseArgs } = require('node:util');

const source = resolve(__dirname, '..');
const repository = 'https://github.com/sherrfyossi-collab/baroflow-downloads';
const sitePaths = ['.nojekyll', '.well-known', 'CNAME', 'assets', 'billing', 'galaxy', 'index.html', 'mail'];

function versionParts(version) {
  if (typeof version !== 'string' || !/^(0|[1-9]\d{0,5})(\.(0|[1-9]\d{0,5})){2}$/.test(version)) {
    throw new Error('Expected a numeric release version with three components.');
  }
  return version.split('.').map(Number);
}

function meetsFloor(version, floor) {
  const difference = version.map((part, i) => part - floor[i]).find(part => part !== 0);
  return difference === undefined || difference > 0;
}

function withinDirectory(path, directory) {
  return path === directory || path.startsWith(directory + sep);
}

async function privateInput(path, siteSource) {
  const resolvedPath = await realpath(path);
  const toolingRoot = await realpath(source);
  if ([source, toolingRoot, siteSource].some(root =>
    withinDirectory(path, root) || withinDirectory(resolvedPath, root))) {
    throw new Error('Keep private release manifests, packages and verification logs outside the website checkout.');
  }
}

function releaseIdentity(platform, { version, build, url, sha256 } = {}) {
  const mac = platform === 'mac';
  const floor = mac ? [0, 15, 122] : [0, 1, 46];
  if (!meetsFloor(versionParts(version), floor)) {
    throw new Error(`${platform} release version must be at least ${floor.join('.')}.`);
  }
  if (!mac && (!Number.isInteger(build) || build < 47 || build > 2_147_483_647)) {
    throw new Error('Galaxy requires an Android build code of at least 47.');
  }

  const tag = `${mac ? 'mail' : 'galaxy'}-v${version}`;
  const name = mac ? `BaroFlow-Mail-${version}-macOS-arm64.zip` : `BaroFlow-Mail-Galaxy-${version}-b${build}.apk`;
  if (url !== `${repository}/releases/download/${tag}/${name}`) {
    throw new Error(`${platform} download URL must match the exact production release tag and file.`);
  }
  if (typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sha256)) {
    throw new Error(`${platform} needs the workflow's lowercase SHA-256.`);
  }
  return { version, ...(mac ? {} : { build }), tag, name, url, sha256, notes: `${repository}/releases/tag/${tag}` };
}

async function verifyCandidate(platform, candidate, manifestPath, siteSource) {
  const release = releaseIdentity(platform, candidate ?? {});
  const { version, build, name, sha256 } = release;
  const { file, verificationLog } = candidate;
  const mac = platform === 'mac';
  if (typeof file !== 'string' || basename(file) !== name || typeof verificationLog !== 'string' || !verificationLog) {
    throw new Error(`${platform} requires the exact named distribution file and its production verification log.`);
  }

  const directory = dirname(manifestPath);
  const packagePath = resolve(directory, file);
  const logPath = resolve(directory, verificationLog);
  await privateInput(packagePath, siteSource);
  await privateInput(logPath, siteSource);
  const stat = await lstat(packagePath);
  if (!stat.isFile() || stat.size === 0) throw new Error(`${platform} requires a regular distribution file.`);
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(packagePath)) hash.update(chunk);
  if (hash.digest('hex') !== sha256) throw new Error(`${platform} distribution file failed SHA-256 verification.`);

  const lines = (await readFile(logPath, 'utf8')).split(/\r?\n/);
  const required = mac ? [
    'Verified the bundled production registration against hosted enrollment and billing endpoints.',
    `Verified exact Mac delivery ZIP ${version} · SHA-256: ${sha256}`,
  ] : [
    'Verified hosted Galaxy enrollment challenges and billing authentication from the signed APK.',
    `Verified com.baroflow.mail.android ${version} (build ${build}) with the production signer.`,
    `SHA-256 ${sha256}`,
  ];
  required.push(
    'Verified the approved Microsoft publisher in the application export.',
    'Verified the packaged Google OAuth audience in Supabase Auth with nonce checking enabled.',
    'Verified the bundled upstream redistribution notices.',
  );
  if (!required.every(line => lines.includes(line))) {
    throw new Error(`${platform} needs a successful production verifier log for this exact file.`);
  }
  return { ...release, size: stat.size };
}

function replaceRegion(html, region, content) {
  const startMarker = `<!-- release:${region}:start -->`;
  const endMarker = `<!-- release:${region}:end -->`;
  const start = html.indexOf(startMarker);
  const end = html.indexOf(endMarker);
  if (start === -1 || end < start + startMarker.length || html.indexOf(startMarker, start + startMarker.length) !== -1
      || html.indexOf(endMarker, end + endMarker.length) !== -1) {
    throw new Error(`The ${region} release region is missing or malformed.`);
  }
  return html.slice(0, start + startMarker.length) + content + html.slice(end);
}

function downloadDetails(release, instructions) {
  const digest = release.sha256.match(/.{16}/g).join('<wbr>');
  return `<p>${instructions}</p>
          <p>SHA-256<br><code>${digest}</code></p>
          <a href="${release.notes}">Release notes</a>`;
}

function releaseAvailability({ mac, galaxy }) {
  const pending = [mac ? '' : 'Mac', galaxy ? '' : 'Samsung Galaxy', 'iPhone'].filter(Boolean);
  if (pending.length === 1) return 'The public iPhone release is in preparation.';
  const names = new Intl.ListFormat('en', { type: 'conjunction' }).format(pending);
  return `Public releases for ${names} are in preparation.`;
}

function homepage(html, releases, stateLine) {
  const { mac, galaxy } = releases;
  const macDetails = mac
    ? `<p>Version ${mac.version} for Macs with Apple silicon. Signed and notarized.</p>
        </div>
        <a class="button" href="${mac.url}">Download for Mac</a>
        <div class="download-details">
          ${downloadDetails(mac, 'Sign in with Microsoft or Google to connect your inbox and calendar.')}
        </div>`
    : '<p>No public Mac download is available right now.</p>\n        </div>';
  const galaxyDetails = galaxy
    ? `Version ${galaxy.version} · Build ${galaxy.build}`
    : 'No public Galaxy download is available right now.';
  const galaxyLink = galaxy ? 'Download for Galaxy' : 'Galaxy release status';
  const state = Object.fromEntries(Object.entries(releases).map(([platform, { version, build, url, sha256, size }]) =>
    [platform, { version, build, url, sha256, size }]));

  html = html.replace(stateLine, `<!-- release-downloads: ${JSON.stringify(state)} -->`);
  html = replaceRegion(html, 'availability', releaseAvailability(releases));
  return replaceRegion(html, 'download-panels', `
      <div class="download-panel">
        <div>
          <h3>Mac</h3>
          ${macDetails}
      </div>
      <div class="download-panel">
        <div>
          <h3>Samsung Galaxy</h3>
          <p>${galaxyDetails}</p>
        </div>
        <a class="button" href="galaxy/">${galaxyLink}</a>
      </div>
      `);
}

function supportPage(html, releases) {
  html = replaceRegion(html, 'sign-in', 'In a public build, choose');
  return replaceRegion(html, 'availability',
    `${releaseAvailability(releases)} The public builds require an active subscription`);
}

function galaxyPage(html, release) {
  html = replaceRegion(html, 'update-script', '\n  <script defer src="../assets/galaxy-update.js"></script>\n  ');
  return replaceRegion(html, 'download-panel', `
      <div class="download-panel">
        <div>
          <h2 id="galaxy-release-heading">Galaxy release</h2>
          <p>Version ${release.version} · Build <span id="galaxy-published-build">${release.build}</span></p>
          <p id="galaxy-update-status" role="status" hidden></p>
          <noscript><p>Enable JavaScript to check Galaxy download availability.</p></noscript>
        </div>
        <div id="galaxy-download-button" hidden>
          <a class="button" href="${release.url}">Download signed APK</a>
        </div>
        <div class="download-details" id="galaxy-download-details" hidden>
          ${downloadDetails(release, 'Open the APK on your Galaxy and choose Install or Update. Sign in with Microsoft or Google to connect your inbox and calendar.')}
        </div>
      </div>
      `);
}

function releaseEntries(entries, description) {
  if (!entries || typeof entries !== 'object' || Array.isArray(entries)
      || Object.keys(entries).some(platform => !['mac', 'galaxy'].includes(platform))) {
    throw new Error(`${description} may contain only mac and galaxy entries.`);
  }
  return Object.entries(entries);
}

function readPublishedReleases(html) {
  const markers = [...html.matchAll(/<!-- release-downloads: ([^\r\n]+) -->/g)];
  if (markers.length !== 1) throw new Error('The homepage needs exactly one download state marker.');
  const [[stateLine, data]] = markers;
  const entries = releaseEntries(JSON.parse(data), 'The published download state');
  const releases = Object.fromEntries(entries.map(([platform, entry]) => {
    const release = releaseIdentity(platform, entry ?? {});
    if (!Number.isSafeInteger(entry.size) || entry.size <= 0) {
      throw new Error(`${platform} needs a valid published download size.`);
    }
    return [platform, { ...release, size: entry.size }];
  }));
  return { stateLine, releases };
}

async function readReleaseCandidates(manifest, siteSource = source) {
  const releases = {};
  if (manifest) {
    const manifestPath = resolve(manifest);
    await privateInput(manifestPath, siteSource);
    const entries = releaseEntries(JSON.parse(await readFile(manifestPath, 'utf8')), 'The release manifest');
    for (const [platform, candidate] of entries) {
      releases[platform] = await verifyCandidate(platform, candidate, manifestPath, siteSource);
    }
  }
  return releases;
}

async function stage(target, manifest, checkPublicDownloads, siteSource = source) {
  const siteRoot = await realpath(siteSource);
  const output = join(await realpath(dirname(resolve(target))), basename(resolve(target)));
  if ([source, await realpath(source), siteRoot].some(root => withinDirectory(output, root))) {
    throw new Error('Choose a new staging directory outside the website checkouts.');
  }
  const homeTemplate = await readFile(join(siteRoot, 'index.html'), 'utf8');
  const { stateLine, releases: published } = readPublishedReleases(homeTemplate);
  const releases = { ...published, ...await readReleaseCandidates(manifest, siteRoot) };
  const hasDownloads = Boolean(releases.mac || releases.galaxy);
  if (manifest || hasDownloads) {
    const verify = checkPublicDownloads ?? require('./verify-public-downloads.cjs').verifyCandidateDownloads;
    await verify(releases);
  }

  const home = hasDownloads && homepage(homeTemplate, releases, stateLine);
  const support = hasDownloads && supportPage(await readFile(join(siteRoot, 'mail/support/index.html'), 'utf8'), releases);
  const galaxy = releases.galaxy && galaxyPage(
    await readFile(join(siteRoot, 'galaxy/index.html'), 'utf8'), releases.galaxy);

  // Validate all candidates before creating anything. Only public site files enter the stage.
  await mkdir(output, { mode: 0o700 });
  for (const path of sitePaths) await cp(join(siteRoot, path), join(output, path), { recursive: true });
  if (hasDownloads) {
    await writeFile(join(output, 'index.html'), home);
    await writeFile(join(output, 'mail/support/index.html'), support);
  }
  if (galaxy) {
    await writeFile(join(output, 'galaxy/index.html'), galaxy);
    await copyFile(join(__dirname, 'galaxy-update.js'), join(output, 'assets/galaxy-update.js'));
  }
  console.log(`Staged a local website. Mac: ${releases.mac?.version ?? 'hold'}. Galaxy: ${releases.galaxy?.version ?? 'hold'}.`);
}

module.exports = { readReleaseCandidates, stage };

if (require.main === module) {
  (async () => {
    const { positionals, values } = parseArgs({ allowPositionals: true, options: {
      'site-source': { type: 'string' },
      'verify-public': { type: 'boolean' },
    } });
    const [directory, manifest, ...extra] = positionals;
    if (!directory || extra.length) {
      throw new Error('Usage: node release/stage-downloads.cjs <new-output-directory> [verified-release.json] [--site-source <pages-checkout>] [--verify-public]');
    }
    await stage(directory, manifest, undefined, values['site-source']);
  })().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
