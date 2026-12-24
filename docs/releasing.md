# Releasing

1. **Update the version** in `package.json` and `package-lock.json` (`npm version <x.y.z> --no-git-tag-version` does both). The build stamps it into `manifest.json`.
2. **Update the docs.** Move the changes into a new section of [CHANGELOG.md](../CHANGELOG.md), and update the version badge and ZIP name in the README.
3. **Verify.** Run everything, then the suite again against the packaged folder:

   ```bash
   npm test
   ```

   ```bash
   npm run release
   ```

   ```bash
   SLEIGHT_EXTENSION="$PWD/release/sleight-$(node -p "require('./package.json').version")" npm run test:e2e
   ```

   If the panel's look changed, refresh the README pictures with `npm run media` and review them.
4. **Commit and tag.** Use an annotated tag named after the version:

   ```bash
   git tag -a v1.4.1 -m "Sleight 1.4.1"
   ```

   ```bash
   git push origin main --follow-tags
   ```

5. **The release workflow** (`.github/workflows/release.yml`) runs on the tag. It type-checks, runs the unit tests, builds, and packages. It checks that the tag matches `package.json`, then publishes a GitHub release with the ZIP and its `.sha256`, using that version's CHANGELOG section as the notes.

The ZIP is reproducible: building the same commit gives the same bytes, so anyone can check a release against the source.
