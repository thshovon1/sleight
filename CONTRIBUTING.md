# Contributing to Sleight

Thank you for helping. Bug reports, ideas, documentation fixes and code are all welcome.

## Reporting a bug

Open an issue with the **Bug report** form. The most useful reports include:

- the Sleight version (on its card in `chrome://extensions`), the browser version and the operating system;
- the kind of site and field, for example "a photo upload on a social site". Please don't paste private URLs;
- what you did, what you expected, and what happened instead;
- whether the same field works with Sleight turned off for that site.

Security problems, including any way for a website to read something through Sleight beyond the file you picked, should **not** go in a public issue. See [SECURITY.md](SECURITY.md).

## Setting up

There is no build step. Load the `sleight/` folder with **Load unpacked**, and click the reload arrow on Sleight's card after a change.

The tests need Node.js 24 (see `.nvmrc`):

```bash
npm ci
```

The browser suite uses Playwright's Chromium. If you don't have one yet, install it once:

```bash
npx playwright install chromium
```

## Making a change

1. **Start from an issue** for anything larger than a small fix, so we can agree on the approach first.
2. **Keep the change focused**: one fix or feature per pull request.
3. **Add or update tests.** Bugs get a regression test that fails without the fix. Look at interface changes in light and dark, and by keyboard.
4. **Run the checks** before you push:

   ```bash
   npm test
   npm run smoke
   ```

   After a change to the picker, run `npm run browser` too.

5. **Update the docs**: [CHANGELOG.md](CHANGELOG.md) under a new `Unreleased` heading, and the user guide or other docs if behaviour changed.

See [docs/testing.md](docs/testing.md) for what each suite covers.

## Principles

These are what make Sleight trustworthy. Changes that break them need a very good reason.

- **Private.** No network requests, no analytics, no remote code. A website receives only the files the user picked.
- **Few permissions.** A new permission needs a clear user benefit, a line in [docs/privacy.md](docs/privacy.md), and a mention in the pull request.
- **Light on the page.** The picker loads only after a click heads for a file input. Keep the scripts in `bridge/` small.
- **Never in the way.** If Sleight can't help, the site's own dialog opens, while the user's click still counts.
- **Accessible.** Everything works by keyboard, focus is always visible, and colour pairs meet WCAG AA in light and dark.
- **Everything ships locally.** The only third-party code is PDF.js and a subset of the Lucide icons, both in `sleight/`.

## Code style

- Plain JavaScript modules. Prefer small functions to clever abstractions.
- After changing `sleight/shared/files.js`, run `node tools/match.mjs`. It updates the copy of the file type rules that page scripts use.
- Comments explain *why*, not *what*: the Chrome behaviour being worked around, or the edge case being handled.
- Interface text is short, plain and specific. Say what happened and what to do next.
- Shared colours, spacing and motion come from `sleight/shared/base.css`.

## Commits and pull requests

- Write commit subjects in the imperative mood ("Keep the tray order after a search"), and say why in the body when it isn't obvious.
- Fill in the pull request template, including how you tested the change.
- A maintainer will review the change. CI must pass: the offline tests, packaging and the browser suite.

## Code of conduct

Everyone taking part is expected to follow the [code of conduct](CODE_OF_CONDUCT.md).

## License

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).
