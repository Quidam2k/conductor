const { test, expect } = require('@playwright/test');

// The share overlay must draw a QR code that scans, or say that it cannot.

/** Open the overlay on a link of exactly `length` characters. */
async function openOverlay(page, length) {
    await page.goto('/');
    await page.click('#btn-demo');
    await expect(page.locator('#screen-preview')).toHaveClass(/active/);
    return page.evaluate(async (length) => {
        const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
        const head = shareBaseUrl() + '#v1_';
        let seed = length;
        let code = 'v1_';
        while (head.length + code.length - 3 < length) {
            seed = (seed * 48271) % 2147483647;
            code += alphabet[seed % 64];
        }
        window.getShareEncoded = async () => code;
        await showQRDisplay();
        return shareBaseUrl() + '#' + code;
    }, length);
}

/** Decode the code on show, and measure how it is drawn. */
function readCode(page) {
    return page.evaluate(async () => {
        const code = document.getElementById('qr-display-canvas');
        const framed = document.createElement('canvas');
        framed.width = framed.height = code.width + 80;
        const g = framed.getContext('2d');
        g.fillStyle = '#1a1a2e';
        g.fillRect(0, 0, framed.width, framed.height);
        g.drawImage(code, 40, 40);
        const read = await QrScanner.scanImage(framed, { returnDetailedScanResult: true });
        const { left, right, width } = code.getBoundingClientRect();
        return {
            data: read.data,
            stretch: Math.abs(width * window.devicePixelRatio - code.width),
            onScreen: left >= 0 && right <= window.innerWidth,
        };
    });
}

for (const scale of [1, 3]) {
    test.describe(`screen scale ${scale}`, () => {
        test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: scale });

        // 2,331 is the most error level M holds
        for (const length of [450, 1264, 2331]) {
            test(`a ${length} character link scans`, async ({ page, browserName }) => {
                test.skip(browserName !== 'chromium', 'decoder measurement, one engine is enough');
                const url = await openOverlay(page, length);
                const r = await readCode(page);
                expect(r.data).toBe(url);
                expect(r.stretch).toBeLessThan(1); // one bitmap pixel per screen pixel
            });
        }
    });
}

for (const width of [320, 360]) {
    test.describe(`largest text on a ${width} px phone`, () => {
        test.use({ viewport: { width, height: 740 }, deviceScaleFactor: 3 });

        for (const length of [450, 2331]) {
            test(`a ${length} character link fits and scans`, async ({ page, browserName }) => {
                test.skip(browserName !== 'chromium', 'decoder measurement, one engine is enough');
                await page.addInitScript(() => localStorage.setItem('conductor-fontscale', 'xxl'));
                const url = await openOverlay(page, length);
                const r = await readCode(page);
                expect(r.onScreen).toBe(true);
                expect(r.stretch).toBeLessThan(1);
                expect(r.data).toBe(url);
            });
        }
    });
}

test('a link too long to scan says so and draws no code', async ({ page }) => {
    await openOverlay(page, 2332);
    await expect(page.locator('#qr-display-warning')).toContainText('too large');
    await expect(page.locator('#qr-display-canvas')).toBeHidden();
});
