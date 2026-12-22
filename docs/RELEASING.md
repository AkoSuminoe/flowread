# Releasing FlowRead

## Publish a version

1. Use Windows with Node.js 24 LTS, Git and GitHub CLI. Sign in with `gh auth login`. Use a clean checkout of `main` with `origin` pointing to the repository in `flowread.feed`. Run `npm ci` on a fresh checkout. Run the local tests on a desktop with working screen capture and ffmpeg.
2. Put user-facing notes under `## Unreleased` in `CHANGELOG.md`. Commit them, push to main and wait for CI. For the first release, keep the existing dated section and choose the current version. If the heading is empty and no dated section exists, the interactive tool offers commit subjects as a draft. Review them before use.
3. Run `release.bat --dry-run` to preview the version and notes without changing files. Run `release.bat`, choose the version and confirm the summary. For automation use `release.bat --version 2.2.0 --yes` with notes already prepared. Both modes check GitHub, including the names of environment secrets. You need permission to list them.
4. The tool runs lint, unit and end-to-end tests. It commits only the package files and changelog when they change, pushes main, then pushes an annotated tag. Approve the release environment in GitHub if required. The tool watches the run, verifies the public downloads and prints the links.

A beta after 2.1.0 starts at 2.2.0-beta.1. Choose beta again to increment the suffix or minor to finish 2.2.0. A beta is a prerelease and never becomes the latest stable release.

For a local build, double-click `build.bat`. Use `build.bat --yes --no-open` to allow Node.js installation and skip opening the output folder. Check `logs/build.log` on failure. The installer, portable app and checksums go in `dist`.

## GitHub Actions

Branch pushes and pull requests run lint, unit tests, simulations, end-to-end tests and both Windows builds. Real screen capture is a separate optional check because hosted runners can lack graphics support or ffmpeg. Build artifacts expire after three days.

A version tag runs the same checks after validating the version, changelog and main history. The build job launches the packaged app with a temporary profile. The release job checks the archive digest, signs the update description and compares every downloaded draft asset with the original. It publishes only after those checks pass. It then verifies all four files from their public links. The repository must allow public downloads.

Protect the `release` environment with reviewers and restrict deployments to release tags. Review the tagged code before approval, including workflows, release scripts and updater files. Replace every `# PIN` action tag with its verified full commit SHA and keep the version as a comment before enabling releases.

## Signing updates

Keep the Ed25519 private key in a protected folder outside the repository with a secure backup. Set the full PEM text as the `UPDATE_SIGNING_KEY` secret in the GitHub `release` environment. Only the signing step needs it. The app trusts the base64 SPKI public keys in `main/updater/keys.json`. An unknown key stops the release.

To verify a downloaded release from the matching checkout, put both apps, `update.json` and `SHA256SUMS.txt` together and run `node scripts/release/manifest.mjs verify downloads`. To sign locally, use `node scripts/release/manifest.mjs create dist signed --key-file "D:\Signing\update.pem"`. The command verifies the result before reporting success.

For rotation, add the new public key alongside the old one at least one release early. Sign that release with the old key. Give users time to install it, then change the environment secret to the new key. Clients that missed the transition need a manual update. If every copy of the signing key is lost and clients have no other trusted key available, automatic updates stop for those clients. Ship a manually installed version with a new trusted key.

## Sign Windows executables

Authenticode is optional and separate from update signing. Add repository secrets `CSC_LINK` (base64 PFX) and `CSC_KEY_PASSWORD` (its password) so the Windows build job can use them. Match the publisher name in the Windows build settings to the certificate. Without both secrets, the build skips Authenticode.

## Recover a release

If a draft fails verification, inspect the failed run. Remove the failed draft in GitHub Releases before rerunning the workflow on the same unchanged tag. If the commit reached main but tagging failed, check local and remote tags before retrying. Never move a published tag.

For a bad public release, publish a higher fixed version promptly. Installed clients reject downgrades. To stop new downloads, open the release in GitHub, choose Edit and save it as a draft, or run `gh release edit v2.1.0 --draft` with the affected tag. Check which stable release is marked latest. A failed public download check also attempts to return the release to draft. If GitHub blocks this, for example under immutable release rules, check the release page immediately and follow the repository's release removal procedure. Unpublishing cannot recall downloaded copies.
