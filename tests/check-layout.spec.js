const { test, expect } = require('@playwright/test');
const { soon, sign, several, quiet, onScreen, openLink, hasStatus, newSigner } = require('./fixtures/check-helpers');
const { STATES, LONG, badgesReady } = require('./fixtures/check-states');
const { settled } = require('./fixtures/settled');

// The largest text on the smallest phone, the keyboard, and what a screen
// reader is given.

test.use({ serviceWorkers: 'block' });
test.beforeEach(({ page }) => quiet(page));

/** Elements that make their own screen scroll sideways or stick out of the window,
 *  each with the elements inside it that reach furthest and what moves them. */
const tooWide = (page) => page.evaluate(() => {
    const name = (el) => el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (el.className ? '.' + String(el.className).trim().replace(/\s+/g, '.') : '');
    const moving = (el) => el.getAnimations().map(a => ' (moving: ' + (a.animationName || 'transition') + ')').join('');
    const edge = document.documentElement.getBoundingClientRect().right;
    const furthest = (el) => {
        const limit = Math.min(edge, el.getBoundingClientRect().right);
        const past = [...el.querySelectorAll('*')].filter(e => e.getClientRects().length && e.getBoundingClientRect().right > limit + 1);
        // The innermost ones: their parents only follow
        return past.filter(e => !past.some(o => o !== e && e.contains(o))).slice(0, 5)
            .map(e => name(e) + ' reaches ' + Math.round(e.getBoundingClientRect().right) + ' of ' + Math.round(limit))
            // Text can run out of a box that itself fits
            .concat([...el.querySelectorAll('*')].filter(e => e.scrollWidth > e.clientWidth + 1 && e.clientWidth && getComputedStyle(e).overflowX === 'visible')
                .slice(0, 5).map(e => name(e) + ' holds ' + e.scrollWidth + ' in ' + e.clientWidth))
            .concat(past.filter(e => moving(e)).slice(0, 3).map(e => name(e) + moving(e))).join('; ') || 'nothing inside reaches past it';
    };
    const open = [...document.querySelectorAll('.screen.active, .qr-overlay')].filter(el => getComputedStyle(el).display !== 'none');
    const bad = [];
    for (const top of open) {
        for (const el of [top, ...top.querySelectorAll('.content, .code-status, .code-warning-body, li, button, dd, p, .code-plain')]) {
            if (el.clientWidth && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== 'inline') bad.push('scrolls: ' + name(el) + ' ' + el.scrollWidth + ' in ' + el.clientWidth + ', because of: ' + furthest(el));
            const r = el.getBoundingClientRect();
            if (r.width && r.right > edge + 1) bad.push('sticks out: ' + name(el) + ' to ' + Math.round(r.right) + ' of ' + Math.round(edge) + moving(el));
        }
    }
    if (document.documentElement.scrollWidth > document.documentElement.clientWidth + 1) bad.push('the page itself, because of: ' + furthest(document.documentElement));
    return [...new Set(bad)];
});

for (const [name, reach] of Object.entries(STATES)) {
    test(`320 px at the largest text size: ${name} needs no sideways scrolling`, async ({ page }) => {
        await page.setViewportSize({ width: 320, height: 568 });
        await page.addInitScript(() => { try { localStorage.setItem('conductor-fontscale', 'xxl'); } catch (e) {} });
        await reach(page, await newSigner(LONG));
        await badgesReady(page);
        await settled(page);
        expect(await page.evaluate(() => document.documentElement.dataset.fs)).toBe('xxl');
        expect(await tooWide(page)).toEqual([]);
    });
}

test('a screen change focuses the heading without a box round it; the keyboard still shows where it is', async ({ page }) => {
    await openLink(page, (await sign(await newSigner())).code);
    const focus = () => page.evaluate(() => {
        const { outlineStyle } = getComputedStyle(document.activeElement);
        return { tag: document.activeElement.tagName, outline: outlineStyle !== 'none' };
    });
    expect(await focus()).toEqual({ tag: 'H1', outline: false });
    await page.keyboard.press('Tab');
    expect((await focus()).outline).toBe(true);
});

test('the signed time names the year when it is not this one', async ({ page }) => {
    const year = new Date().getFullYear();
    const minutes = (y) => Math.floor(new Date(y, new Date().getMonth(), 15, 12).getTime() / 60000);
    await openLink(page, (await sign(await newSigner(), { t: minutes(year) })).code);
    await expect(page.locator('#code-status .code-signed')).not.toContainText(String(year));
    await openLink(page, (await sign(await newSigner(), { t: minutes(year - 2) })).code);
    await expect(page.locator('#code-status .code-signed')).toContainText(String(year - 2));
});

test('names and roles: a badge reads as words, questions are named, everything works by keyboard', async ({ page }) => {
    const mine = await newSigner();
    await openLink(page, (await sign(mine)).code);
    await badgesReady(page);
    const badge = await page.evaluate(async (k) => (await getBadge('Big March', k)).text, mine.key);
    await expect(page.locator('#code-status .code-badge')).toHaveText(badge); // "Crimson Falcon, Quiet Harbor"
    await expect(page.locator('#code-announce')).toHaveAttribute('role', 'status');

    // Join, then reach and answer the question, all by keyboard
    await page.getByRole('button', { name: 'This Is My Event' }).focus();
    await page.keyboard.press('Enter');
    await hasStatus(page, 'same-event');
    await openLink(page, (await sign(await newSigner())).code);
    await page.locator('#btn-go-live').focus();
    await page.keyboard.press('Enter');
    const panel = page.getByRole('alertdialog', { name: 'Before You Go Live' });
    await expect(panel).toBeVisible();
    await expect(panel.getByRole('timer')).toHaveText(/^Starts in/);
    for (let i = 0; i < 6; i++) { // Tab stays inside the panel
        await page.keyboard.press('Tab');
        expect(await page.evaluate(() => $('code-warning').contains(document.activeElement))).toBe(true);
    }
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await expect(page.locator('#btn-go-live')).toBeFocused();
    await onScreen(page, 'preview');

    await openLink(page, await several([(await sign(mine)).text, JSON.stringify(soon({ title: 'Loose' }))]), 'whole');
    await expect(page.getByRole('heading', { name: 'Pick Your Script' })).toBeFocused();
    const row = page.getByRole('list', { name: 'Scripts in this code' }).getByRole('button', { name: /Loose.*2 steps.*Not signed/ });
    await row.focus();
    await page.keyboard.press('Enter');
    await onScreen(page, 'preview');
    await expect(page.locator('#preview-title')).toHaveText('Loose');
});
