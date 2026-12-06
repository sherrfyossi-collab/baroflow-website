# Stage website downloads locally

Run `node release/stage-downloads.cjs <new-output-directory>` to copy the site with both download holds in place. The output directory must be outside the checkout and must be new. The command has no network or publishing step.

After the approved assets are published, stage the Mac or Galaxy download by passing the path to a private release manifest as the second argument. The manifest can include either or both platform entries. A missing entry keeps that platform on hold.

| Field | Value from the release workflow |
| --- | --- |
| `mac.version` / `galaxy.version` | Verified package version, at least Mac 0.15.122 or Galaxy 0.1.46 |
| `galaxy.build` | Verified numeric Android version code, at least 47 |
| `file` | Path to the exact distribution file, relative to the manifest or absolute |
| `url` | Exact `browser_download_url` obtained for the matching asset in the production downloads repository |
| `sha256` | Lowercase SHA-256 of the verified and uploaded asset |
| `verificationLog` | Path to the successful native production verifier's stdout, relative to the manifest or absolute |

Place `file`, `url`, `sha256`, and `verificationLog` inside each supplied platform entry. The download tag and filename must follow the existing conventions for `mail-v<version>` and `galaxy-v<version>`. Supply the exact local Mac ZIP passed to the BaroFlow Mail `native/package-mac-release.mjs verify-archive … --release` command, or the exact Galaxy APK passed to `android/verify-release-apk.py … --release`. Keep the manifest, packages and verification logs outside the website checkout. Each production verifier log must confirm the approved Microsoft publisher, the hosted Google audience with nonce checking enabled, and the bundled upstream redistribution notices.

Staging recalculates each file's digest, checks the package identity reported by its production verifier, and checks that its production URL matches its version and filename. The output contains only site files. Privacy copies directly from checkout. Support and the homepage use the same release availability.

Prepare the deployable site with `node release/stage-downloads.cjs <new-output-directory> <verified-release.json>`. Every manifest stage checks the canonical public URLs anonymously and streams each download to compare its length and SHA-256 against the same validated packages used to render the links. It follows at most one HTTPS redirect to GitHub's release asset endpoint. A failed readback leaves the output directory absent. The command stores no downloaded bytes. Existing commands that include `--verify-public` still work. Use `node release/verify-public-downloads.cjs <verified-release.json>` for a readback without generating the site. Keep provider approvals and release authorization in the native release workflow. [GitHub release assets](https://docs.github.com/en/rest/releases/assets)

Run `node --test` from the website checkout to check default holds, safe asset input, anonymous readback and Galaxy update behavior.
