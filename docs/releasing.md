# Releasing

1. Set the version in `sleight/manifest.json`, `package.json` and the version check in `tests/package.test.mjs`. Run `npm install --package-lock-only`.
2. Add a section at the top of [CHANGELOG.md](../CHANGELOG.md), and update the version badge and ZIP name in the README.
3. Run `npm test` and `npm run smoke`, then the [checks by hand](testing.md#checks-by-hand).
4. Merge to `main`.
5. On GitHub, open **Actions → Publish releases → Run workflow**.

That workflow tests and packages the version on `main`, then publishes it with the ZIP and its SHA-256. The notes come from `.github/release-notes/v<version>.md`, or from the changelog if there is no such file. Versions that already have a release are skipped.

You can also draft a release by hand with a new `v<version>` tag. Publishing it runs the **Release** workflow, which attaches the ZIP and its SHA-256.

The packages of versions before 3.0.0 are on the [`archive/1.x`](https://github.com/thshovon1/sleight/tree/archive/1.x) branch.
