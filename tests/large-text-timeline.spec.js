const { test, expect } = require('@playwright/test');
const path = require('path');

// At the largest text size on a small phone the timeline must still be there.
// SCREENSHOT_DIR, if set, gets a picture of each case.

test.use({ serviceWorkers: 'block' });

const SIZES = [{ width: 320, height: 568 }, { width: 390, height: 844 }];

/** Load an event with long step names, starting in a minute. */
async function openEvent(page) {
    await page.goto('/');
    const code = await page.evaluate(() => {
        const at = (s) => new Date(Date.now() + s * 1000).toISOString();
        return encodeEvent(embeddedEventToEvent({
            title: 'Large text on a small phone',
            startTime: at(60),
            timezone: 'UTC',
            timeline: [60, 90, 120].map(s => createTimelineAction({
                time: at(s), action: 'Turn slowly to the left and wave both arms overhead',
            })),
        }));
    });
    await page.evaluate((c) => { location.hash = c; }, code);
    await expect(page.locator('#screen-preview')).toHaveClass(/active/);
}

for (const viewport of SIZES) {
    for (const iosTab of [false, true]) {
        for (const screen of ['practice', 'live']) {
            const name = `${screen}-${viewport.width}x${viewport.height}${iosTab ? '-ios-tab' : ''}-xxl`;
            test(`${name}: the timeline keeps its height and Stop can be reached`, async ({ page }) => {
                await page.setViewportSize(viewport);
                await openEvent(page);
                if (screen === 'practice') {
                    await page.click('#btn-start-practice');
                } else {
                    await page.click('#btn-go-live');
                    await page.click('#btn-preflight-go');
                }
                await expect(page.locator(`#screen-${screen}`)).toHaveClass(/active/);
                await page.locator(`#screen-${screen} .fs-btn[data-fs-step="xxl"]`).click();
                await page.evaluate((ios) => {
                    document.documentElement.classList.toggle('ios-tab', ios);
                    window.dispatchEvent(new Event('resize'));
                }, iosTab);
                await page.locator(`#screen-${screen}`).evaluate(el => { el.scrollTop = 0; });
                await page.waitForTimeout(400); // screen slide-in
                if (process.env.SCREENSHOT_DIR) {
                    await page.screenshot({ path: path.join(process.env.SCREENSHOT_DIR, name + '.png') });
                }

                // Height on screen, after the text-size zoom
                const canvas = await page.locator(`#canvas-${screen}`).boundingBox();
                expect(canvas.height).toBeGreaterThanOrEqual(100);
                const stop = page.locator(`#btn-${screen}-stop`);
                // Without the browser-tab padding it needs no scrolling on either size
                if (!iosTab && screen === 'practice') await expect(stop).toBeInViewport({ ratio: 0.9 });
                await stop.scrollIntoViewIfNeeded();
                await expect(stop).toBeInViewport({ ratio: 0.9 });
                await stop.click({ trial: true });
                if (screen !== 'live') return;
                // The whole row fits: nothing to scroll sideways, nothing cut off
                const share = page.locator('#btn-share-qr-live');
                await expect(share).toBeInViewport({ ratio: 0.9 });
                const row = await page.locator('#screen-live .controls').evaluate(el => ({
                    over: el.scrollWidth - el.clientWidth,
                    share: $('btn-share-qr-live').getBoundingClientRect().width,
                    past: $('btn-live-stop').getBoundingClientRect().right - el.querySelector('.btn-row').getBoundingClientRect().right,
                }));
                expect(row.over).toBeLessThanOrEqual(0);
                expect(row.past).toBeLessThanOrEqual(1);
                expect(row.share).toBeGreaterThanOrEqual(44);
                await share.click();
                await expect(page.locator('#qr-display-overlay')).toBeVisible();
                await page.click('#btn-qr-display-close');
                await expect(share).toBeFocused();
            });
        }
    }
}
