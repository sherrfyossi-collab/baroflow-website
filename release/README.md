# Stage website downloads locally

Run `node release/stage-downloads.cjs <new-output-directory>` to stage the site. The output directory must be outside the checkout and must be new. Staging the initial site with both downloads on hold works offline. Staging a site with active downloads verifies those downloads over the network.

After the approved assets are published, stage the Mac or Galaxy download by passing the path to a private release manifest as the second argument. The manifest can include either or both platform entries. Platforms omitted from the manifest retain their current published download or hold. The homepage records each active download's public asset details so the next stage can keep and verify that download from the published checkout. Keep the marked release sections and their state together when promoting or editing pages.

For the initial release, run the staging command from the release tooling checkout. After the staged pages are promoted to GitHub Pages, specify a separate, up-to-date Pages `main` checkout by running `node release/stage-downloads.cjs <new-output-directory> <verified-release.json> --site-source <pages-checkout>` from the tooling checkout. This keeps the existing live links and page edits, even if the tooling checkout still contains the initial holds. The resulting stage contains only the site files for Pages.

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

Enable release immutability on the public downloads repository before publishing. Prepare each version as a GitHub draft release, attach the complete verified assets, then publish the draft after release approval. GitHub locks the tag and assets at publication. [GitHub immutable releases](https://docs.github.com/en/code-security/concepts/supply-chain-security/immutable-releases) · [Publishing a draft release](https://docs.github.com/en/repositories/releasing-projects-on-github/managing-releases-in-a-repository)

Prepare the deployable site with `node release/stage-downloads.cjs <new-output-directory> <verified-release.json>`. For every staged download, including a retained release, the command checks the official GitHub API anonymously for the exact published, immutable tag. It then streams the canonical asset and compares its length and SHA-256 with the verified package details. It follows at most one HTTPS redirect to GitHub's release asset endpoint. A failed check leaves the output directory absent. The output contains public release metadata and site files. Keep packages, private manifests and local verification logs outside the checkout. Existing commands that include `--verify-public` still work. Use `node release/verify-public-downloads.cjs <verified-release.json>` to verify the packages named in a manifest without generating the site. Keep provider approvals and release authorization in the native release workflow. [GitHub release API](https://docs.github.com/en/rest/releases/releases#get-a-release-by-tag-name)

Run `node --test` from the website checkout to check default holds, safe asset input, anonymous readback and Galaxy update behavior.
