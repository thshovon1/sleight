// Cost on ordinary pages: Sleight's content script runs in every page and
// frame, so on a large page that keeps changing (a social feed, a mail app)
// its main-thread time must stay small. Compared with the same page in a
// browser without Sleight.
import { chromium, type Page } from '@playwright/test';
import { chromePath } from './harness.ts';
import { expect, test } from './lib.ts';

async function scriptMs(page: Page, ms: number): Promise<number> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  const read = async () => {
    const { metrics } = await cdp.send('Performance.getMetrics');
    return (metrics.find((m) => m.name === 'ScriptDuration')?.value ?? 0) * 1000;
  };
  const a = await read();
  await page.waitForTimeout(ms);
  const b = await read();
  await cdp.detach();
  return b - a;
}

async function measure(page: Page, url: string): Promise<number> {
  await page.goto(url);
  await page.waitForFunction(() => document.readyState === 'complete');
  await page.waitForTimeout(1500); // past start-up, into steady state
  return scriptMs(page, 4000);
}

test('on a large page that keeps changing, Sleight adds little main-thread time', async ({ site, page }) => {
  test.setTimeout(120_000);
  await page.bringToFront();
  const withExt = await measure(page, site.url('/heavy.html'));
  const plain = await chromium.launch({ executablePath: chromePath(), headless: true });
  try {
    const p = await plain.newPage({ viewport: { width: 1280, height: 800 } });
    const without = await measure(p, site.url('/heavy.html'));
    const overhead = withExt - without;
    console.log(`[overhead] with=${withExt.toFixed(0)}ms without=${without.toFixed(0)}ms over 4s → +${overhead.toFixed(0)}ms (${(overhead / 40).toFixed(1)}% of one core)`);
    expect(overhead).toBeLessThan(400);
  } finally {
    await plain.close();
  }
});
