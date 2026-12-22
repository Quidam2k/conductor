const { test, expect } = require('@playwright/test');
const path = require('path');
const h = require('./events-helpers');

// Saves pictures of the organizer's screens in the folder CHECK_PICTURES names.

test.skip(!process.env.CHECK_PICTURES, 'set CHECK_PICTURES to a folder to save them');
test.use({ viewport: { width: 390, height: 844 } });

test('of the review step, share choices, key panel and draft list', async ({ page }) => {
    test.setTimeout(90000);
    const save = async (name, shown) => {
        if (shown) await page.locator(shown).evaluate(el => el.scrollIntoView({ block: 'center' }));
        await page.waitForTimeout(400); // past the slide-in
        await page.screenshot({ path: path.join(process.env.CHECK_PICTURES, 'events-' + name + '.png') });
    };
    await h.catchShares(page);
    await h.goHome(page);
    await h.threeScripts(page);
    await save('review-before-first-share', '#review-event');
    await h.copyCode(page);
    await expect(page.locator('#review-event .code-badge-pair')).toHaveCount(2, { timeout: 20000 });
    await save('review-after-share', '#review-event');
    await h.unsignedBox(page).check();
    await save('review-unsigned', '#review-event');
    await h.unsignedBox(page).uncheck();
    await page.click('#btn-show-qr');
    await expect(page.locator('#share-event .code-badge-pair')).toHaveCount(2, { timeout: 20000 });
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
