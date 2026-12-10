# Security policy

Sleight sits between websites and your files, so its security matters more than its size suggests. Thank you for helping keep it safe.

## Supported versions

Security fixes go into the latest release. Please update before reporting.

| Version | Supported |
|---|---|
| 1.4.x | Yes |
| Earlier, including Framepick | No |

## Reporting a vulnerability

**Please don't open a public issue.** Report privately through GitHub instead: open the repository's **Security** tab and choose **Report a vulnerability**.

Please include:

- the Sleight and Chrome versions, and the operating system;
- what an attacker can do, and what they need, such as a page the user visits or a file the user picks;
- steps or a minimal test page that shows it.

We aim to reply within a week. Confirmed issues are fixed in a new release, and we'll credit you in the release notes unless you'd rather not be named.

## What counts

Especially welcome:

- any way for a website to read the clipboard, the downloads list, file names, previews or file contents through Sleight, beyond the files the user picked;
- a page driving Sleight's panel or service worker without the user, for example claiming another tab's session or attaching a file the user didn't pick;
- a way around the extension pages' content security policy;
- Sleight's own code making a network request.

Out of scope: problems that need an already compromised browser or computer, and the behaviour of Chrome's own file dialog.

## How Sleight is built to be safe

The panel runs in an extension frame the page cannot read. It talks to the content script over a private `MessagePort`, and its sessions are single-use and tied to one tab. See [docs/architecture.md](docs/architecture.md#security-boundaries) for the details.
