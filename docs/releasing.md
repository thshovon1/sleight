# Releasing

1. Set the version in `sleight/manifest.json`, `package.json` and the version check in `tests/package.test.mjs`. Run `npm install --package-lock-only`.
2. Add a section at the top of [CHANGELOG.md](../CHANGELOG.md), and update the version badge and ZIP name in the README.
3. Run `npm test` and `npm run smoke`, then the [checks by hand](testing.md#checks-by-hand).
4. Merge to `main`.
5. On GitHub, open **Releases → Draft a new release**, create the tag `v<version>` on `main`, paste that version's notes (`npm run notes -- <version>` prints them) and choose **Publish**.

The release workflow then checks that the tag matches the manifest, runs the offline tests, packages the extension, and attaches the ZIP and its SHA-256 to the release.
