# Contributing to Sleight

Thank you for helping. Bug reports, ideas, documentation fixes and code are all welcome.

## Reporting a bug

Open an issue with the **Bug report** form. The most useful reports include:

- the Sleight version (on its card in `chrome://extensions`), the Chrome version and the operating system;
- the kind of site and field, for example "a photo upload on a social site". Please don't paste private URLs;
- what you did, what you expected, and what happened instead;
- whether the same field works with Sleight turned off for that site.

Security problems, including any way for a website to read something through Sleight beyond the file you picked, should **not** go in a public issue. See [SECURITY.md](SECURITY.md).

## Setting up

You need Node.js 22.6 or later (see `.nvmrc`) and Chrome or Chromium.

```bash
npm ci
```

```bash
npm run build
```

Load `dist/` in Chrome with **Load unpacked**. After each `npm run build`, click the reload arrow on Sleight's card.

The end-to-end suite uses Playwright's Chromium. If you don't have one yet, install it once:

```bash
npx playwright install chromium
```

## Making a change

1. **Start from an issue** for anything larger than a small fix, so we can agree on the approach first.
2. **Keep the change focused**: one fix or feature per pull request.
3. **Add or update tests.** Bugs get a regression test that fails without the fix. UI changes get a look in `test-results/screens/` (light and dark) after `npm run test:e2e`.
4. **Run the checks** before you push:

   ```bash
   npm test
   ```

5. **Update the docs**: [CHANGELOG.md](CHANGELOG.md) under a new `Unreleased` heading, and the user guide or other docs if behaviour changed.

See [docs/testing.md](docs/testing.md) for headed runs, copied-file tests and older Chrome versions.

## Principles

These are what make Sleight trustworthy. Changes that break them need a very good reason.

- **Private.** No network requests, no analytics, no remote code. A website receives only the files the user picked.
- **Few permissions.** A new permission needs a clear user benefit, a line in [docs/privacy.md](docs/privacy.md), and a mention in the pull request.
- **Free until used.** Nothing runs on a page until a click heads for a file input. Keep the page scripts small: `content.js` is about 12 KB and `hook.js` 1.6 KB.
- **Never in the way.** If Sleight can't help, the site's own dialog opens, while the user's click still counts.
- **Accessible.** Everything works by keyboard, focus is always visible, and colour pairs meet WCAG AA in light and dark.
- **No runtime dependencies.** The extension ships only its own code.

## Code style

- Strict TypeScript (`npm run typecheck`). Prefer small, plain functions to clever abstractions.
- Comments explain *why*, not *what*: the Chrome behaviour being worked around, or the edge case being handled.
- Interface text is short, plain and specific: "“photo.jpg” can’t be read any more", not "An error occurred". Use typographic quotes and apostrophes in visible text.
- Colours, spacing, radii and motion come from `src/ui/tokens.css`, not one-off values.

## Commits and pull requests

- Write commit subjects in the imperative mood ("Fix crop view height on Windows"), and say why in the body when it isn't obvious.
- Fill in the pull request template, including how you tested the change.
- A maintainer will review the change. CI must pass: type check, unit tests, build and the end-to-end suite.

## Code of conduct

Everyone taking part is expected to follow the [code of conduct](CODE_OF_CONDUCT.md).

## License

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).
