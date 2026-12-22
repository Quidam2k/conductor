const { test, expect } = require('@playwright/test');
const h = require('./events-helpers');

// ═════════════════════════════════════════════════════════════════════
// The organizer's screens on a small phone at the largest text size, by
// keyboard, and by name. With CHECK_PICTURES set to a folder, also saves
// pictures of them there.
// ═════════════════════════════════════════════════════════════════════

/** Text that runs past the right edge, or a box that scrolls sideways. */
function sideways(page, selector) {
    return page.evaluate((selector) => {
        const root = document.querySelector(selector);
        const width = document.documentElement.getBoundingClientRect().right;
        const out = [];
        for (const el of [root, ...root.querySelectorAll('*')]) {
            const box = el.getBoundingClientRect();
            if (!box.width || !box.height) continue;
            const name = el.tagName + '.' + el.className + '#' + el.id;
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
        await expect(page.locator('#review-event .ev-pair')).toHaveCount(2, { timeout: 20000 });
        expect(await sideways(page, '#screen-editor-review .content'), 'review after').toEqual([]);

        await page.click('#btn-show-qr');
        await expect(page.locator('#share-event .ev-pair')).toHaveCount(2, { timeout: 20000 });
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
    await page.keyboard.press('Escape');
    await expect(page.locator('#qr-display-overlay')).toBeVisible();
    await page.locator('#btn-qr-display-close').focus();
    await page.keyboard.press('Shift+Tab');
    await expect(page.locator('#btn-qr-display-beam')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.locator('#qr-display-overlay')).toBeHidden();
    await expect(page.locator('#btn-show-qr')).toBeFocused();
});

test.describe('pictures', () => {
    test.skip(!process.env.CHECK_PICTURES, 'set CHECK_PICTURES to a folder to save them');
    test.use({ viewport: { width: 390, height: 844 } });

    test('of the review step, share choices, key panel and draft list', async ({ page }) => {
        test.setTimeout(90000);
        const save = async (name, shown) => {
            if (shown) await page.locator(shown).evaluate(el => el.scrollIntoView({ block: 'center' }));
            await page.waitForTimeout(400); // past the slide-in
            await page.screenshot({ path: require('path').join(process.env.CHECK_PICTURES, 'events-' + name + '.png') });
        };
        await h.catchShares(page);
        await h.goHome(page);
        await h.threeScripts(page);
        await save('review-before-first-share', '#review-event');
        await h.copyCode(page);
        await expect(page.locator('#review-event .ev-pair')).toHaveCount(2, { timeout: 20000 });
        await save('review-after-share', '#review-event');
        await h.unsignedBox(page).check();
        await save('review-unsigned', '#review-event');
        await h.unsignedBox(page).uncheck();
        await page.click('#btn-show-qr');
        await expect(page.locator('#share-event .ev-pair')).toHaveCount(2, { timeout: 20000 });
        await save('share-choices', '#share-choices');
        await page.locator('#share-choices').getByLabel('The whole event: 3 scripts').check();
        await expect(page.locator('#qr-display-title')).toHaveText('Red role');
        await save('share-whole-event', '#share-event');
        await page.click('#btn-qr-display-close');
        await page.locator('#review-event .ev-backup').click();
        await expect(page.locator('#ek-passphrase')).toBeVisible({ timeout: 20000 });
        await save('key-panel-passphrase', '#ek-passphrase-box');
        await save('key-panel-top', '#ek-name');
        await page.click('#btn-ek-done');
        await page.click('#btn-add-script');
        await save('another-script');
        await page.evaluate(() => draftManager.saveDraft({ title: 'On its own', actions: [], signing: 'on' }));
        await h.goHome(page);
        await expect(page.locator('.event-group')).toBeVisible();
        await save('draft-list', '#drafts-section');
    });
});
