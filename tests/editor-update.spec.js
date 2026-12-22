const { test, expect } = require('@playwright/test');
const { eventWithSteps } = require('./editor-helpers');

// An app update that arrives while somebody is making a script.

test.use({ serviceWorkers: 'block' });

/** A finished script on the review step, with an update waiting. */
async function reviewWithUpdate(page) {
    await eventWithSteps(page, 'Mine', ['Wave']);
    await page.click('#btn-ed-next2');
    await expect(page.locator('#screen-editor-review')).toHaveClass(/active/);
    await page.evaluate(() => { window.stillHere = true; pendingSwReload = true; });
}

const reloaded = (page) => page.evaluate(() => !window.stillHere);

test('previewing keeps the script, and Home then loads the update', async ({ page }) => {
    await reviewWithUpdate(page);
    await page.click('#btn-preview-from-editor');
    await page.waitForTimeout(500);
    expect(await reloaded(page)).toBe(false);
    await expect(page.locator('#preview-title')).toHaveText('Mine');
    await page.click('#btn-preview-back');
    await expect(page.locator('#screen-editor-review')).toHaveClass(/active/);
    expect(await reloaded(page)).toBe(false);

    await page.evaluate(() => transitionTo('input'));
    await expect.poll(() => reloaded(page).catch(() => false)).toBe(true);
    await expect(page.locator('.draft-card-title')).toHaveText('Mine');
});

test('the editor does not reload under the person typing in it', async ({ page }) => {
    await reviewWithUpdate(page);
    await page.click('#btn-ed-back2');
    await page.click('#btn-ed-back1');
    await page.fill('#ed-title', 'Mine, changed');
    await page.click('#btn-ed-next1');
    await page.waitForTimeout(300);
    expect(await reloaded(page)).toBe(false);
    await expect(page.locator('#screen-editor-timeline')).toHaveClass(/active/);
});

test('no file is shared while an update waits', async ({ page }) => {
    await reviewWithUpdate(page);
    let downloads = 0;
    page.on('download', () => { downloads++; });
    await page.click('#btn-download-html');
    await expect(page.locator('#app-confirm-msg')).toHaveText(
        'Conductor has an update waiting. Go to Home first, then share the file.');
    await page.click('#app-confirm-yes');
    await page.waitForTimeout(300);
    expect(downloads).toBe(0);
});
