const { test, expect } = require('@playwright/test');

// Secondary text contrast, and a programmatic name on every text field.

test.use({ serviceWorkers: 'block' });

/** Fields with neither an aria-label(ledby) nor a <label> tied to them. */
const unnamed = (page) => page.evaluate(() =>
    [...document.querySelectorAll('input, textarea, select')]
        .filter(el => !['file', 'hidden'].includes(el.type))
        .filter(el => !(el.getAttribute('aria-label') || '').trim()
            && !el.getAttribute('aria-labelledby') && !el.labels.length)
        .map(el => el.id || el.className || el.outerHTML.slice(0, 80)));

test('every field on the app page has a label', async ({ page }) => {
    await page.goto('/');
    expect(await unnamed(page)).toEqual([]);
});

test('every field in the editor step form has a label', async ({ page }) => {
    await page.goto('/');
    await page.click('#btn-create');
    await page.fill('#ed-title', 'Labels');
    await page.fill('#ed-datetime', '2030-01-01T12:00');
    await page.click('#btn-ed-next1');
    await page.click('#btn-add-action');
    await expect(page.locator('.ed-action-text')).toBeVisible();
    expect(await unnamed(page)).toEqual([]);
});

test('every field on the sound test page has a label', async ({ page }) => {
    await page.goto('/test/');
    expect(await unnamed(page)).toEqual([]);
});

// WCAG relative luminance, with the text colour blended over each surface.
for (const path of ['/', '/test/', '/changelog.html']) {
    test(`dim text passes 4.5:1 on every surface: ${path}`, async ({ page }) => {
        await page.goto(path);
        const ratios = await page.evaluate(() => {
            const root = getComputedStyle(document.documentElement);
            const probe = document.body.appendChild(document.createElement('span'));
            const rgba = (name) => {
                const value = root.getPropertyValue(name).trim();
                if (!value) return null;
                probe.style.color = value;
                return getComputedStyle(probe).color.match(/[\d.]+/g).map(Number);
            };
            const lum = (c) => c.slice(0, 3)
                .map(v => v / 255)
                .map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
                .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
            const text = rgba('--text-dim');
            const alpha = text[3] ?? 1;
            return ['--bg', '--bg-surface', '--bg-elevated'].map(rgba).filter(Boolean).map(bg => {
                const mixed = bg.slice(0, 3).map((v, i) => text[i] * alpha + v * (1 - alpha));
                const [hi, lo] = [lum(mixed), lum(bg)].sort((a, b) => b - a);
                return (hi + 0.05) / (lo + 0.05);
            });
        });
        expect(ratios.length).toBeGreaterThan(0);
        for (const r of ratios) expect(r).toBeGreaterThanOrEqual(4.5);
    });
}
