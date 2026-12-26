# Releasing

1. Set the version in `sleight/manifest.json`, `package.json` and the version check in `tests/package.test.mjs`. Run `npm install --package-lock-only`.
2. Add a section at the top of [CHANGELOG.md](../CHANGELOG.md), and update the version badge and ZIP name in the README. Set the date in `tools/package.py`.
3. Run `npm test`, `npm run smoke` and `npm run browser`, then the [checks by hand](testing.md#checks-by-hand).
4. Merge to `main`.
5. On GitHub, open **Actions → Publish releases → Run workflow**.

That workflow tests and packages the version on `main`, then publishes it with the extension ZIP, the Developer ZIP and their SHA-256 files. The notes come from `.github/release-notes/v<version>.md`, or from the changelog if there is no such file. Versions that already have a release are skipped.

You can also draft a release by hand with a new `v<version>` tag. Publishing it runs the **Release** workflow, which attaches the same files.

The packages of versions up to 3.0.0 are on the [`archive/1.x`](https://github.com/thshovon1/sleight/tree/archive/1.x) branch.
