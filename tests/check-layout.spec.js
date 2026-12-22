const { test, expect } = require('@playwright/test');
const path = require('path');
const { app, soon, sign, unsigned, several, encode, quiet, onScreen, openLink, hasStatus, join, newSigner } = require('./fixtures/check-helpers');

// The largest text on the smallest phone, the keyboard, and what a screen
// reader is given. CHECK_PICTURES, if set, names a folder for pictures.

test.use({ serviceWorkers: 'block' });
test.beforeEach(({ page }) => quiet(page));

const LONG = 'Averyveryverylongeventnamewithoutasinglespaceinitthatkeepsgoingforeverandeverok'; // 80 characters
const badgesReady = (page) => expect(page.getByText('Working out the badge...')).toHaveCount(0, { timeout: 20000 });

/** Every page state worth looking at: how to get there on a fresh phone. */
const STATES = {
    'first-seen': async (page, mine) => openLink(page, (await sign(mine)).code),
    'same-event': async (page, mine) => join(page, (await sign(mine)).code),
    'other-event': async (page, mine) => {
        await join(page, (await sign(mine)).code);
        await openLink(page, (await sign(await newSigner(mine.name))).code);
    },
    'other-name': async (page, mine) => {
        await join(page, (await sign(mine)).code);
        await openLink(page, (await sign({ ...mine, name: 'Another name' })).code);
    },
    'unsigned-first': (page) => openLink(page, unsigned()),
    'unsigned-after-joined': async (page, mine) => {
        await join(page, (await sign(mine)).code);
        await openLink(page, unsigned());
    },
    'changed': async (page, mine) => openLink(page, encode((await sign(mine)).text.replace('Unfreeze', 'Run'))),
    'uncheckable': async (page, mine) => {
        await page.addInitScript(() => Object.defineProperty(Crypto.prototype, 'subtle', { get: () => undefined }));
        await openLink(page, (await sign(mine)).code);
    },
    'older-copy': async (page, mine) => {
        await join(page, (await sign(mine, { r: 2 })).code);
        await openLink(page, (await sign(mine, { r: 1 })).code);
    },
    'same-revision-different-text': async (page, mine) => {
        await join(page, (await sign(mine)).code);
        await openLink(page, (await sign(mine, { t: 32000090 }, soon({ title: 'Changed' }))).code);
    },
    'whole-event': async (page, mine) => openLink(page, await several([
        (await sign(mine, { s: 'north234' }, soon({ title: 'North side' }))).text, (await sign(mine, { s: 'south234' }, soon({ title: LONG }))).text]), 'whole'),
    'whole-event-mixed': async (page, mine) => {
        await join(page, (await sign(mine)).code);
        await openLink(page, await several([(await sign(mine)).text, (await sign(await newSigner(mine.name))).text]), 'whole');
    },
    'go-live-question': async (page, mine) => {
        await STATES['other-event'](page, mine);
        await page.click('#btn-go-live');
        await expect(page.locator('#code-warning')).toBeVisible();
    },
    'check-a-code': async (page) => {
        await page.goto('/');
        await page.click('#btn-check-code');
        await page.fill('#check-paste', 'https://' + LONG.toLowerCase().slice(0, 60) + '.xn--pple-43d.com/' + 'a'.repeat(300));
        await page.click('#btn-check-paste');
    },
};

/** Elements that make their own screen scroll sideways or stick out of the window. */
const tooWide = (page) => page.evaluate(() => {
    const open = [...document.querySelectorAll('.screen.active, .qr-overlay')].filter(el => getComputedStyle(el).display !== 'none');
    const bad = [];
    for (const top of open) {
        for (const el of [top, ...top.querySelectorAll('.content, .code-status, .code-warning-body, li, button, dd, p, .code-plain')]) {
            if (el.clientWidth && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== 'inline') bad.push('scrolls: ' + (el.id || el.className || el.tagName));
            const r = el.getBoundingClientRect();
            const zoom = parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
            if (r.width && r.right > window.innerWidth * Math.max(1, zoom) + 1) bad.push('sticks out: ' + (el.id || el.className || el.tagName));
        }
    }
    if (document.documentElement.scrollWidth > document.documentElement.clientWidth + 1) bad.push('the page itself');
    return [...new Set(bad)];
});

for (const [name, reach] of Object.entries(STATES)) {
    test(`320 px at the largest text size: ${name} needs no sideways scrolling`, async ({ page }) => {
        await page.setViewportSize({ width: 320, height: 568 });
        await page.addInitScript(() => { try { localStorage.setItem('conductor-fontscale', 'xxl'); } catch (e) {} });
        await reach(page, await newSigner(LONG));
        await badgesReady(page);
        expect(await page.evaluate(() => document.documentElement.dataset.fs)).toBe('xxl');
        expect(await tooWide(page)).toEqual([]);
    });

    test(`picture: ${name}`, async ({ page }) => {
        test.skip(!process.env.CHECK_PICTURES, 'set CHECK_PICTURES to a folder to save pictures');
        await page.setViewportSize({ width: 390, height: 844 });
        await reach(page, await newSigner('Big March'));
        await badgesReady(page);
        await page.waitForTimeout(500); // screen slide-in
        await page.screenshot({ path: path.join(process.env.CHECK_PICTURES, name + '.png') });
    });
}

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
