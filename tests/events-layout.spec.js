const { test, expect } = require('@playwright/test');
const h = require('./events-helpers');
const { settled } = require('./fixtures/settled');

// ═════════════════════════════════════════════════════════════════════
// The organizer's screens on a small phone at the largest text size, by
// keyboard, and by name.
// ═════════════════════════════════════════════════════════════════════

/** Text that runs past the right edge, or a box that scrolls sideways. */
async function sideways(page, selector) {
    await settled(page);
    return page.evaluate((selector) => {
        const root = document.querySelector(selector);
        const width = document.documentElement.getBoundingClientRect().right;
        const out = [];
        for (const el of [root, ...root.querySelectorAll('*')]) {
            const box = el.getBoundingClientRect();
            if (!box.width || !box.height) continue;
            const moving = [...document.querySelectorAll('*')].filter(e => e.contains(el)).flatMap(e => e.getAnimations().map(a => ' (moving: ' + a.animationName + ')')).join('');
            const name = el.tagName + '.' + el.className + '#' + el.id + moving;
            if (box.right > width + 1 || box.left < -1) out.push(name + ' reaches ' + Math.round(box.right));
            if (/auto|scroll/.test(getComputedStyle(el).overflowX) && el.scrollWidth > el.clientWidth + 1) out.push(name + ' scrolls');
        }
        return out;
    }, selector);
}

const LONG = 'Nordlichtbeobachtungsgesellschaft';

test.describe('320 px wide, largest text', () => {
    test.use({ viewport: { width: 320, height: 640 } });

    test('nothing scrolls sideways', async ({ page }) => {
        test.setTimeout(90000);
        await page.addInitScript(() => { try { localStorage.setItem('conductor-fontscale', 'xxl'); } catch (e) {} });
        await h.catchShares(page);
        await h.goHome(page);
        expect(await page.evaluate(() => document.documentElement.dataset.fs)).toBe('xxl');
        await h.newScript(page, { title: LONG });
        await page.click('#btn-add-script');
        await expect(page.locator('#ed-event-note')).toBeVisible();
        expect(await sideways(page, '#ed-event-note')).toEqual([]);
        await h.finishScript(page, { title: 'Blue role' });
        expect(await sideways(page, '#screen-editor-review .content'), 'review before').toEqual([]);
        await h.copyCode(page);
        await expect(page.locator('#review-event .code-badge-pair')).toHaveCount(2, { timeout: 20000 });
        expect(await sideways(page, '#screen-editor-review .content'), 'review after').toEqual([]);

        await page.click('#btn-show-qr');
        await expect(page.locator('#share-event .code-badge-pair')).toHaveCount(2, { timeout: 20000 });
        expect(await sideways(page, '#share-choices'), 'share choices').toEqual([]);
        expect(await sideways(page, '#share-event'), 'share card').toEqual([]);
        await page.click('#btn-qr-display-close');

        await page.locator('#review-event .ev-backup').click();
        await expect(page.locator('#ek-passphrase')).toBeVisible({ timeout: 20000 });
        expect(await sideways(page, '#event-key-body'), 'key panel').toEqual([]);
        await page.click('#btn-ek-done');

        await h.goHome(page);
        await expect(page.locator('.event-group')).toBeVisible();
        expect(await sideways(page, '#drafts-section'), 'draft list').toEqual([]);
    });
});

test('everything has a name and can be reached by keyboard', async ({ page }) => {
    await h.catchShares(page);
    await h.goHome(page);
    await h.newScript(page, { title: 'Red role' });
    await page.click('#btn-add-script');
    await h.finishScript(page, { title: 'Blue role' });
    const choices = page.getByRole('group', { name: 'What to share' });
    await expect(choices.getByRole('radio')).toHaveCount(3);

    // Arrow keys move the choice, and the focus stays on it
    await choices.getByRole('radio', { name: 'This script: Blue role' }).focus();
    await page.keyboard.press('ArrowDown');
    await expect(choices.getByRole('radio', { name: 'The whole event: 2 scripts' })).toBeChecked();
    await expect(choices.getByRole('radio', { name: 'The whole event: 2 scripts' })).toBeFocused();

    await h.unsignedBox(page).focus();
    await page.keyboard.press('Space');
    await expect(page.locator('#review-event .ev-line')).toContainText('Goes out unsigned');
    expect(await page.locator('#review-event .ev-line').getAttribute('role')).toBe('status');
    await page.keyboard.press('Space');
    await h.copyCode(page);

    // The badge is read as words, not as letters or colours
    await expect(page.locator('#review-event .ev-badge')).toHaveText(/^\w+ \w+, \w+ \w+$/, { timeout: 20000 });

    // The panel takes the focus, keeps it, closes on Escape and gives it back
    const opener = page.locator('#review-event').getByRole('button', { name: 'Event key' });
    await opener.focus();
    await page.keyboard.press('Enter');
    const panel = page.getByRole('dialog', { name: 'Event keys' });
    await expect(panel).toBeVisible();
    await expect(page.getByRole('button', { name: 'Close event keys' })).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(panel.getByRole('button', { name: 'Done' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Close event keys' })).toBeFocused();
    for (const name of ['Save a locked backup', 'Delete this key', 'Load the backup']) await expect(panel.getByRole('button', { name })).toBeVisible();
    await expect(panel.getByLabel('Backup file')).toBeVisible();
    await expect(panel.getByLabel('Its passphrase')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await expect(opener).toBeFocused();

    // From the share overlay the panel comes back to it, still trapped
    await page.click('#btn-show-qr');
    await page.locator('#share-event').getByRole('button', { name: 'Event key' }).click();
    await expect(panel).toBeVisible(); // before that, Escape is for the share overlay
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await expect(page.locator('#qr-display-overlay')).toBeVisible();
    await page.locator('#btn-qr-display-close').focus();
    await page.keyboard.press('Shift+Tab');
    await expect(page.locator('#btn-qr-display-beam')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.locator('#qr-display-overlay')).toBeHidden();
    await expect(page.locator('#btn-show-qr')).toBeFocused();
});

for (const [size, width, step] of [['normal text on a common phone', 390, 'm'], ['the largest text on a small phone', 320, 'xxl']]) {
    test(`a badge word pair stays on one line: ${size}`, async ({ page }) => {
        await page.setViewportSize({ width, height: 844 });
        await page.addInitScript((step) => { try { localStorage.setItem('conductor-fontscale', step); } catch (e) {} }, step);
        await h.catchShares(page);
        await h.goHome(page);
        await h.newScript(page, { title: 'Red role' });
        await h.copyCode(page);
        const badge = page.locator('#review-event .ev-badge');
        await expect(badge.locator('.code-badge-pair')).toHaveCount(2, { timeout: 20000 });
        await settled(page);
        const drawn = await badge.evaluate((el) => {
            const out = [];
            // Pairs of every length, the longest words included
            for (const pairs of [['Diving Rooftop', 'Rational Toaster'], ['Red Fox', 'Shy Owl'], ['Bountiful Billboard', 'Boundless Sandcastle']]) {
                showBadge(el, { pairs: pairs.map(text => ({ text, color: '#ffffff' })) });
                for (const pair of el.querySelectorAll('.code-badge-pair')) {
                    const { height, width } = pair.getBoundingClientRect();
                    pair.style.whiteSpace = 'nowrap';
                    pair.style.flexShrink = '0';
                    const whole = pair.getBoundingClientRect();
                    const room = el.getBoundingClientRect().width;
                    pair.style.whiteSpace = pair.style.flexShrink = '';
                    out.push({ text: pair.textContent, oneLine: height <= whole.height + 1, fits: whole.width <= room + 1, inside: width <= room + 1 });
                }
            }
            return out;
        });
        for (const pair of drawn) {
            expect(pair.inside, pair.text).toBe(true);
            if (pair.fits) expect(pair.oneLine, pair.text).toBe(true); // only one too wide for the screen may break
        }
        if (width === 390) expect(drawn.every(p => p.fits)).toBe(true);
    });
}

test('the badge looks and reads the same to the organizer and to whoever opens the code', async ({ page }) => {
    await h.catchShares(page);
    await h.goHome(page);
    await h.newScript(page, { title: 'Red role' });
    const code = await h.copyCode(page);
    const drawn = async (selector) => {
        const badge = page.locator(selector);
        await expect(badge.locator('.code-badge-pair')).toHaveCount(2, { timeout: 20000 });
        return badge.evaluate(el => ({
            html: el.innerHTML,
            pairs: [...el.querySelectorAll('.code-badge-pair')].map(p => {
                const { fontSize, padding, borderRadius, color, backgroundColor } = getComputedStyle(p);
                return [p.textContent, fontSize, padding, borderRadius, color, backgroundColor];
            }),
        }));
    };
    const made = await drawn('#review-event .ev-badge');
    await page.evaluate((c) => { location.hash = c; }, code);
    await h.onScreen(page, 'screen-preview');
    expect(await drawn('#code-status .code-badge')).toEqual(made);
});
