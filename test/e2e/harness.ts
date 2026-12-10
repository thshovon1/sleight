// Shared helpers for driving the packaged extension (dist/) in real Chromium.
import { chromium, type BrowserContext, type CDPSession, type Page, type Worker } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
export const DIST = process.env.SLEIGHT_EXTENSION ?? path.join(ROOT, 'dist');

export function chromePath(): string | undefined {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const preinstalled = '/opt/pw-browsers/chromium';
  return fs.existsSync(preinstalled) ? preinstalled : undefined;
}

export interface Ext {
  ctx: BrowserContext;
  sw: Worker;
  id: string;
  bcdp: CDPSession;
  userDataDir: string;
  /** Where Chrome saves this profile's downloads (real names, as for a user). */
  downloadDir: string;
  close(): Promise<void>;
}

export interface LaunchOptions {
  headless?: boolean;
  userDataDir?: string;
  viewport?: { width: number; height: number };
  colorScheme?: 'light' | 'dark';
  deviceScaleFactor?: number;
  /** Extra Chrome switches (the README pictures map a made-up host name to the test site). */
  args?: string[];
}

export async function launch(opts: LaunchOptions = {}): Promise<Ext> {
  const userDataDir = opts.userDataDir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'sleight-profile-'));
  const executablePath = chromePath();
  // SLEIGHT_HEADED=1 shows every window (run it on a desktop, or under Xvfb with a window manager).
  const headless = process.env.SLEIGHT_HEADED ? false : (opts.headless ?? true);
  const ctx = await chromium.launchPersistentContext(userDataDir, {
    headless,
    ...(executablePath ? { executablePath } : {}),
    viewport: opts.viewport ?? { width: 1280, height: 800 },
    colorScheme: opts.colorScheme ?? 'light',
    deviceScaleFactor: opts.deviceScaleFactor ?? 1,
    acceptDownloads: true,
    // A UTF-8 locale, as on a desktop: Chrome on Linux refuses non-ASCII file names in the C locale.
    ...(process.platform === 'linux' && !/utf-?8/i.test(process.env.LC_ALL || process.env.LANG || '')
      ? { env: { ...process.env, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' } as Record<string, string> } : {}),
    args: [
      `--disable-extensions-except=${DIST}`,
      `--load-extension=${DIST}`,
      '--enable-unsafe-extension-debugging',
      '--no-first-run',
      '--disable-features=DownloadBubble,DownloadBubbleV2',
      // The same as plain --headless in current Chrome; older builds (before 132) need it spelled out,
      // because their default headless mode cannot load extensions.
      ...(headless ? ['--headless=new'] : []),
      // A real high-density display, not just emulated metrics: captureVisibleTab follows the real one.
      ...(opts.deviceScaleFactor && opts.deviceScaleFactor !== 1 ? [`--force-device-scale-factor=${opts.deviceScaleFactor}`] : []),
      ...(opts.args ?? []),
    ],
  });
  let sw = ctx.serviceWorkers().find((w) => w.url().endsWith('/sw.js'));
  if (!sw) sw = await ctx.waitForEvent('serviceworker', { predicate: (w) => w.url().endsWith('/sw.js') });
  const id = new URL(sw.url()).host;
  const bcdp = await ctx.browser()!.newBrowserCDPSession();
  // Playwright saves downloads under random names in a folder of its own; a user's
  // downloads keep their names, so let Chrome save them as it normally would.
  const downloadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sleight-downloads-'));
  await bcdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloadDir, eventsEnabled: true });
  return {
    ctx, sw, id, bcdp, userDataDir, downloadDir,
    async close() {
      await ctx.close().catch(() => undefined);
      fs.rmSync(downloadDir, { recursive: true, force: true });
    },
  };
}

/** The live service worker (it may have been restarted since launch). */
export async function liveWorker(ext: Ext): Promise<Worker> {
  const sw = ext.ctx.serviceWorkers().find((w) => w.url().endsWith('/sw.js'));
  if (sw) return sw;
  return ext.ctx.waitForEvent('serviceworker', { predicate: (w) => w.url().endsWith('/sw.js'), timeout: 10_000 });
}

/** Stop the extension service worker the way Chrome does when it goes idle. */
export async function stopServiceWorker(ext: Ext): Promise<void> {
  // ServiceWorker.stopAllWorkers stops every worker in the profile, including the extension's.
  const page = ext.ctx.pages()[0] ?? (await ext.ctx.newPage());
  const cdp = await ext.ctx.newCDPSession(page);
  await cdp.send('ServiceWorker.enable');
  await cdp.send('ServiceWorker.stopAllWorkers');
  await cdp.detach();
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const { targetInfos: now } = await ext.bcdp.send('Target.getTargets');
    if (!now.some((t) => t.type === 'service_worker' && t.url.startsWith(`chrome-extension://${ext.id}/`))) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('service worker did not stop');
}

async function tabTargetId(ext: Ext, page: Page): Promise<string> {
  const { targetInfos } = await ext.bcdp.send('Target.getTargets', { filter: [{ type: 'tab' }] });
  const matches = targetInfos.filter((t) => t.url === page.url());
  if (matches.length !== 1) throw new Error(`expected one tab at ${page.url()}, found ${matches.length}`);
  return matches[0]!.targetId;
}

/** Whether this Chrome can click the toolbar button over CDP (Extensions.triggerAction, Chrome 125+). */
export async function toolbarAvailable(ext: Ext): Promise<boolean> {
  try {
    await ext.bcdp.send('Extensions.triggerAction', { id: ext.id, targetId: 'none' });
    return true;
  } catch (e) {
    return !/wasn't found/.test(String(e));
  }
}

/**
 * Older Chrome has no CDP command for the toolbar button. scripts/e2e-min.mjs then
 * loads a test copy of the extension whose toolbar action has this keyboard
 * shortcut, and runs Chrome headed, so a real key press opens the real popup.
 */
export const POPUP_KEY = process.env.SLEIGHT_POPUP_KEY;

/** Click the toolbar button for this tab (grants activeTab and opens the popup). */
export async function openPopup(ext: Ext, page: Page): Promise<Popup> {
  await page.bringToFront();
  if (await toolbarAvailable(ext)) {
    const targetId = await tabTargetId(ext, page);
    await ext.bcdp.send('Extensions.triggerAction', { id: ext.id, targetId });
  } else if (POPUP_KEY) {
    await page.waitForFunction(() => document.hasFocus(), undefined, { timeout: 5000 }).catch(() => undefined);
    execFileSync('xdotool', ['key', POPUP_KEY]);
  } else {
    throw new Error('This Chrome cannot click the toolbar button over CDP: run it through scripts/e2e-min.mjs');
  }
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const { targetInfos } = await ext.bcdp.send('Target.getTargets');
    const t = targetInfos.find((x) => x.url === `chrome-extension://${ext.id}/popup.html`);
    if (t) {
      const popup = new Popup(ext, t.targetId);
      await popup.waitFor('html[data-ready="true"]'); // state loaded, buttons wired
      return popup;
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('popup did not open');
}

/** The real action popup, driven over CDP (Playwright does not expose it as a Page). */
export class Popup {
  private sessionId: string | null = null;
  private n = 1;
  private readonly ext: Ext;
  readonly targetId: string;
  constructor(ext: Ext, targetId: string) {
    this.ext = ext;
    this.targetId = targetId;
  }

  private async session(): Promise<string> {
    if (!this.sessionId) {
      const { sessionId } = await this.ext.bcdp.send('Target.attachToTarget', { targetId: this.targetId, flatten: false });
      this.sessionId = sessionId;
    }
    return this.sessionId;
  }

  /** Send a raw CDP command to the popup's page. */
  async send<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const sessionId = await this.session();
    const id = this.n++;
    const reply = await new Promise<{ result?: T; error?: unknown }>((resolve) => {
      const onMsg = (ev: { sessionId: string; message: string }) => {
        if (ev.sessionId !== sessionId) return;
        const m = JSON.parse(ev.message);
        if (m.id === id) { this.ext.bcdp.off('Target.receivedMessageFromTarget', onMsg); resolve(m); }
      };
      this.ext.bcdp.on('Target.receivedMessageFromTarget', onMsg);
      void this.ext.bcdp.send('Target.sendMessageToTarget', { sessionId, message: JSON.stringify({ id, method, params }) });
    });
    if (reply.error) throw new Error(`popup ${method} failed: ${JSON.stringify(reply.error)}`);
    return reply.result as T;
  }

  /** Evaluate an expression in the popup with a user gesture, as a real click would carry. */
  async eval<T = unknown>(expression: string): Promise<T> {
    const result = await this.send<{ result?: { value?: T }; exceptionDetails?: unknown }>('Runtime.evaluate', {
      expression, awaitPromise: true, userGesture: true, returnByValue: true,
    });
    if (result.exceptionDetails) throw new Error(`popup eval failed: ${JSON.stringify(result.exceptionDetails)}`);
    return result.result?.value as T;
  }

  /** Emulate the system light or dark setting, which the context's colorScheme does not reach in the real popup. */
  async colorScheme(scheme: 'light' | 'dark'): Promise<void> {
    await this.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
  }

  async screenshot(file: string): Promise<void> {
    const { data } = await this.send<{ data: string }>('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(file, Buffer.from(data, 'base64'));
  }

  async waitFor(selector: string, timeout = 5000): Promise<void> {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      if (await this.eval<boolean>(`!!document.querySelector(${JSON.stringify(selector)})`)) return;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`popup: ${selector} not found`);
  }

  async click(selector: string): Promise<void> {
    await this.waitFor(selector);
    await this.eval(`document.querySelector(${JSON.stringify(selector)}).click()`);
  }

  async text(selector = 'body'): Promise<string> {
    return this.eval<string>(`document.querySelector(${JSON.stringify(selector)})?.innerText ?? ''`);
  }

  async close(): Promise<void> {
    await this.ext.bcdp.send('Target.closeTarget', { targetId: this.targetId }).catch(() => undefined);
  }
}

export function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

/** A fresh profile with Sleight just installed: nothing set up, as after Load unpacked. */
export async function launchFresh(opts: Omit<LaunchOptions, 'userDataDir'> = {}): Promise<Ext> {
  return launch(opts);
}
