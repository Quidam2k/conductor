const { test, expect } = require('@playwright/test');

// The share overlay must draw a QR code that scans, or say that it cannot.
// Read back with the bundled scanner's own engine as the camera has it, not
// with the browser's detector (an iPhone has none) or a scan that also tries
// light codes on dark.

test.beforeEach(({ page }) => page.addInitScript(() => { delete window.BarcodeDetector; }));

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
        const qrEngine = await QrScanner.createQrEngine();
        const read = await QrScanner.scanImage(code, { qrEngine, returnDetailedScanResult: true });
        qrEngine.terminate();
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

test('the code is black on white with a margin of four modules', async ({ page }) => {
    await openOverlay(page, 450); // version 16: 81 modules
    const drawn = await page.evaluate(() => {
        const c = document.getElementById('qr-display-canvas');
        const px = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        const at = (x, y) => [...px.slice((y * c.width + x) * 4, (y * c.width + x) * 4 + 3)].join();
        const cell = c.width / 89;
        const colours = new Set();
        for (let i = 0; i < px.length; i += 4) colours.add(px[i] + ',' + px[i + 1] + ',' + px[i + 2]);
        const middle = Math.floor(cell / 2);
        return { cell, colours: [...colours].sort(), margin: at(Math.round(4 * cell) - 1, Math.round(4 * cell) + middle), corner: at(Math.round(4 * cell), Math.round(4 * cell)) };
    });
    expect(Number.isInteger(drawn.cell)).toBe(true);
    expect(drawn).toMatchObject({ colours: ['0,0,0', '255,255,255'], margin: '255,255,255', corner: '0,0,0' });
});

test('the camera scanner reads light codes on dark too, as older copies draw them', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'decoder measurement, one engine is enough');
    await page.goto('/');
    const read = await page.evaluate(async () => {
        const draw = (look) => {
            const code = document.createElement('canvas');
            QrCreator.render({ text: 'https://example.org/#v1_older', ecLevel: 'M', size: 29 * 8, ...look }, code);
            const page = document.createElement('canvas');
            page.width = page.height = code.width + 80;
            const g = page.getContext('2d');
            g.fillStyle = look.background;
            g.fillRect(0, 0, page.width, page.height);
            g.drawImage(code, 40, 40);
            return page;
        };
        const older = draw({ radius: 0.4, fill: '#e0e0e0', background: '#1a1a2e' });
        const now = draw({ radius: 0, fill: '#000000', background: '#ffffff' });
        const scanner = createAppQrScanner(5);
        const camera = await scanner._qrEnginePromise;
        const plain = await QrScanner.createQrEngine();
        const scan = (canvas, qrEngine) => QrScanner.scanImage(canvas, { qrEngine, returnDetailedScanResult: true }).then(r => r.data, () => null);
        const out = { older: await scan(older, camera), now: await scan(now, camera), olderByDefault: await scan(older, plain) };
        scanner.destroy();
        plain.terminate();
        return out;
    });
    expect(read.older).toBe('https://example.org/#v1_older');
    expect(read.now).toBe('https://example.org/#v1_older');
    expect(read.olderByDefault).toBeNull(); // why the app has to ask for both
});

test('a link too long to scan says so and draws no code', async ({ page }) => {
    await openOverlay(page, 2332);
    await expect(page.locator('#qr-display-warning')).toContainText('too large');
    await expect(page.locator('#qr-display-canvas')).toBeHidden();
});
