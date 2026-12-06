const { createHash } = require('node:crypto');
const { createReadStream } = require('node:fs');
const { copyFile, cp, lstat, mkdir, readFile, writeFile } = require('node:fs/promises');
const { basename, dirname, join, resolve, sep } = require('node:path');

const source = resolve(__dirname, '..');
const repository = 'https://github.com/sherrfyossi-collab/baroflow-downloads';
const sitePaths = ['.nojekyll', '.well-known', 'CNAME', 'assets', 'billing', 'galaxy', 'index.html', 'mail'];
const releaseHold = 'Public releases for Mac, Samsung Galaxy, and iPhone are in preparation.';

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

async function verifyCandidate(platform, candidate, manifestPath) {
  const { version, build, file, url, sha256, verificationLog } = candidate ?? {};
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
  if (typeof file !== 'string' || basename(file) !== name || typeof verificationLog !== 'string' || !verificationLog) {
    throw new Error(`${platform} requires the exact named distribution file and its production verification log.`);
  }

  const directory = dirname(manifestPath);
  const packagePath = resolve(directory, file);
  const stat = await lstat(packagePath);
  if (!stat.isFile() || stat.size === 0) throw new Error(`${platform} requires a regular distribution file.`);
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(packagePath)) hash.update(chunk);
  if (hash.digest('hex') !== sha256) throw new Error(`${platform} distribution file failed SHA-256 verification.`);

  const lines = (await readFile(resolve(directory, verificationLog), 'utf8')).split(/\r?\n/);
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
  return { version, build, url, sha256, size: stat.size, notes: `${repository}/releases/tag/${tag}` };
}

function replaceOnce(html, current, replacement) {
  const start = html.indexOf(current);
  if (start === -1 || html.indexOf(current, start + current.length) !== -1) {
    throw new Error('A release availability template changed. Check the download placement before staging.');
  }
  return html.replace(current, replacement);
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

function homepage(html, { mac, galaxy }) {
  if (mac) {
    html = replaceOnce(html, '<p>No public Mac download is available right now.</p>\n        </div>',
      `<p>Version ${mac.version} for Macs with Apple silicon. Signed and notarized.</p>
        </div>
        <a class="button" href="${mac.url}">Download for Mac</a>
        <div class="download-details">
          ${downloadDetails(mac, 'Sign in with Microsoft or Google to connect your inbox and calendar.')}
        </div>`);
  }
  if (galaxy) {
    html = replaceOnce(html, '<p>No public Galaxy download is available right now.</p>',
      `<p>Version ${galaxy.version} · Build ${galaxy.build}</p>`);
    html = replaceOnce(html, 'href="galaxy/">Galaxy release status', 'href="galaxy/">Download for Galaxy');
  }
  return replaceOnce(html, releaseHold, releaseAvailability({ mac, galaxy }));
}

function supportPage(html, releases) {
  html = replaceOnce(html, 'Public builds with built-in sign-in are in preparation. In those builds, choose',
    'In a public build, choose');
  return replaceOnce(html, `${releaseHold} The planned public release requires`,
    `${releaseAvailability(releases)} The public builds require`);
}

function galaxyPage(html, release) {
  html = replaceOnce(html, '  <title>BaroFlow Mail for Galaxy</title>',
    '  <script defer src="../assets/galaxy-update.js"></script>\n  <title>BaroFlow Mail for Galaxy</title>');
  return replaceOnce(html, `<h2 id="galaxy-release-heading">Public release in preparation</h2>
          <p id="galaxy-update-status" role="status">No public Galaxy update is available right now.</p>
        </div>`,
  `<h2 id="galaxy-release-heading">Galaxy release</h2>
          <p>Version ${release.version} · Build <span id="galaxy-published-build">${release.build}</span></p>
          <p id="galaxy-update-status" role="status" hidden></p>
          <noscript><p>Enable JavaScript to check Galaxy download availability.</p></noscript>
        </div>
        <div id="galaxy-download-button" hidden>
          <a class="button" href="${release.url}">Download signed APK</a>
        </div>
        <div class="download-details" id="galaxy-download-details" hidden>
          ${downloadDetails(release, 'Open the APK on your Galaxy and choose Install or Update. Sign in with Microsoft or Google to connect your inbox and calendar.')}
        </div>`);
}

async function readReleaseCandidates(manifest) {
  const releases = {};
  if (manifest) {
    const manifestPath = resolve(manifest);
    const entries = JSON.parse(await readFile(manifestPath, 'utf8'));
    if (!entries || typeof entries !== 'object' || Array.isArray(entries)
        || Object.keys(entries).some(platform => !['mac', 'galaxy'].includes(platform))) {
      throw new Error('The release manifest may contain only mac and galaxy entries.');
    }
    for (const [platform, candidate] of Object.entries(entries)) {
      releases[platform] = await verifyCandidate(platform, candidate, manifestPath);
    }
  }
  return releases;
}

async function stage(target, manifest, checkPublicDownloads) {
  if (target === source || target.startsWith(source + sep)) {
    throw new Error('Choose a new staging directory outside this website checkout.');
  }
  const releases = await readReleaseCandidates(manifest);
  const hasDownloads = Boolean(releases.mac || releases.galaxy);
  if (checkPublicDownloads) await checkPublicDownloads(releases);

  const home = hasDownloads && homepage(await readFile(join(source, 'index.html'), 'utf8'), releases);
  const support = hasDownloads && supportPage(await readFile(join(source, 'mail/support/index.html'), 'utf8'), releases);
  const galaxy = releases.galaxy && galaxyPage(
    await readFile(join(source, 'galaxy/index.html'), 'utf8'), releases.galaxy);

  // Validate all candidates before creating anything. Only public site files enter the stage.
  await mkdir(target, { mode: 0o700 });
  for (const path of sitePaths) await cp(join(source, path), join(target, path), { recursive: true });
  if (hasDownloads) {
    await writeFile(join(target, 'index.html'), home);
    await writeFile(join(target, 'mail/support/index.html'), support);
  }
  if (galaxy) {
    await writeFile(join(target, 'galaxy/index.html'), galaxy);
    await copyFile(join(__dirname, 'galaxy-update.js'), join(target, 'assets/galaxy-update.js'));
  }
  console.log(`Staged a local website. Mac: ${releases.mac?.version ?? 'hold'}. Galaxy: ${releases.galaxy?.version ?? 'hold'}.`);
}

module.exports = { readReleaseCandidates, stage };

if (require.main === module) {
  const [directory, manifest, flag, ...extra] = process.argv.slice(2);
  if (!directory || manifest?.startsWith('--') || (flag && flag !== '--verify-public') || extra.length) {
    console.error('Usage: node release/stage-downloads.cjs <new-output-directory> [verified-release.json [--verify-public]]');
    process.exitCode = 1;
  } else {
    const verify = flag && require('./verify-public-downloads.cjs').verifyCandidateDownloads;
    stage(resolve(directory), manifest, verify).catch(error => {
      console.error(error.message);
      process.exitCode = 1;
    });
  }
}
