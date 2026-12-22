const { test, expect } = require('@playwright/test');

// The editor must not leave the microphone open, or call a cancelled
// recording an error. The microphone and recorder are faked.
test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
        const streams = [];
        window.__mic = { hold: false, grant: null, streams, live: () => streams.filter(s => s.live).length };
        const open = () => {
            const stream = { live: true, getTracks: () => [{ stop() { stream.live = false; } }] };
            streams.push(stream);
            return stream;
        };
        Object.defineProperty(navigator, 'mediaDevices', {
            configurable: true,
            value: {
                getUserMedia: () => window.__mic.hold
                    ? new Promise(resolve => { window.__mic.grant = () => resolve(open()); })
                    : Promise.resolve(open()),
            },
        });
        window.MediaRecorder = class {
            constructor() { this.state = 'inactive'; this.mimeType = 'audio/webm'; }
            static isTypeSupported() { return true; }
            start() { this.state = 'recording'; }
            stop() {
                this.state = 'inactive';
                setTimeout(() => this.onstop && this.onstop(), 0);
            }
        };
    });
    await page.goto('/');
    await page.click('#btn-create');
    await page.fill('#ed-title', 'Mic');
    await page.click('#btn-ed-next1');
    await page.click('#btn-add-action');
    await page.fill('.ed-action-text', 'Freeze');
    await page.click('.ed-btn-save');
});

const live = (page) => page.evaluate(() => window.__mic.live());
const card = (page) => page.locator('.ed-action-card').first();
const block = (page) => card(page).locator('.ed-recording-section');

/** Open the step's form and start recording in it. */
async function recordInCard(page) {
    await card(page).locator('.ed-btn-edit').click();
    await block(page).locator('.ed-btn-record').click();
}

test('leaving the editor mid-recording releases the mic', async ({ page }) => {
    await recordInCard(page);
    await expect.poll(() => live(page)).toBe(1);
    await page.click('#btn-ed-back1');
    expect(await live(page)).toBe(0);
});

test('leaving the page releases the mic', async ({ page }) => {
    await recordInCard(page);
    await expect.poll(() => live(page)).toBe(1);
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')));
    expect(await live(page)).toBe(0);
    await expect(block(page)).toHaveClass(/idle/);
});

test('redrawing the step list does not leave the mic on without a Stop button', async ({ page }) => {
    await recordInCard(page);
    await expect.poll(() => live(page)).toBe(1);
    await card(page).locator('.ed-btn-edit').click();
    expect(await live(page)).toBe(0);
});

test('a second block taking the mic puts the first back to idle', async ({ page }) => {
    await recordInCard(page);
    await expect(block(page)).toHaveClass(/recording/);
    const lead = page.locator('.ed-prep-lead-card .ed-recording-section');
    await lead.locator('.ed-btn-record').click();
    await expect(lead).toHaveClass(/recording/);
    await expect(block(page)).toHaveClass(/idle/);
    expect(await live(page)).toBe(1);
});

test('a recording given up before permission is granted is not an error', async ({ page }) => {
    await page.evaluate(() => { window.__mic.hold = true; });
    await recordInCard(page);
    await block(page).locator('.ed-btn-stop-record').click();
    await page.evaluate(() => window.__mic.grant());
    await expect.poll(() => page.evaluate(() => window.__mic.streams.length)).toBe(1);
    await expect(block(page)).toHaveClass(/idle/);
    expect(await live(page)).toBe(0);
});

test('closing the batch recorder before permission is granted shows no error', async ({ page }) => {
    await page.evaluate(() => { window.__mic.hold = true; });
    await page.click('#btn-record-batch');
    await page.click('#btn-batch-record');
    await page.click('#btn-batch-close');
    await page.evaluate(() => window.__mic.grant());
    await expect.poll(() => page.evaluate(() => window.__mic.streams.length)).toBe(1);
    expect(await live(page)).toBe(0);
    await expect(page.locator('#batch-error-msg')).toBeHidden();
    await expect(page.locator('#batch-error-msg')).toHaveText('');
});
