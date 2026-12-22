const { test, expect } = require('@playwright/test');

// What the bundled libraries can draw and read back at error level M, drawn the
// way the share overlay draws it. 2331 characters is the most level M holds.
// The readers cope when every module is a whole number of pixels; a fixed 260px
// bitmap has bands, starting at 413 characters, that do not decode.
const BYTES_BY_VERSION = { 16: 450, 23: 857, 29: 1264, 38: 2099, 39: 2213, 40: 2331 };

test('whole-pixel QR codes read back up to the level M limit', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'decoder measurement, one engine is enough');
    await page.goto('/');
    const failures = await page.evaluate(async (versions) => {
        const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
        const bad = [];
        for (const [version, length] of Object.entries(versions)) {
            const modules = 17 + 4 * Number(version);
            for (const box of [260, 780]) {
                let seed = length;
                let text = 'https://quidam2k.github.io/conductor/#v1_';
                while (text.length < length) {
                    seed = (seed * 48271) % 2147483647;
                    text += alphabet[seed % 64];
                }
                const code = document.createElement('canvas');
                QrCreator.render({
                    text, radius: 0.4, ecLevel: 'M', fill: '#e0e0e0', background: '#1a1a2e',
                    size: Math.floor(box / modules) * modules,
                }, code);
                // The dark overlay around the canvas is the quiet zone.
                const framed = document.createElement('canvas');
                framed.width = framed.height = code.width + 80;
                const g = framed.getContext('2d');
                g.fillStyle = '#1a1a2e';
                g.fillRect(0, 0, framed.width, framed.height);
                g.drawImage(code, 40, 40);
                try {
                    const read = await QrScanner.scanImage(framed, { returnDetailedScanResult: true });
                    if (read.data !== text) bad.push(`${length}@${box}: wrong text`);
                } catch (e) {
                    bad.push(`${length}@${box}: not found`);
                }
            }
        }
        return bad;
    }, BYTES_BY_VERSION);
    expect(failures).toEqual([]);
});
