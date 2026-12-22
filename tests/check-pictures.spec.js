const { test } = require('@playwright/test');
const path = require('path');
const { quiet, newSigner } = require('./fixtures/check-helpers');
const { STATES, badgesReady } = require('./fixtures/check-states');

// Pictures of every state, phone-sized, to look at before a release. Saved to
// the folder CHECK_PICTURES names; skipped without it.

test.use({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } });
test.skip(!process.env.CHECK_PICTURES, 'set CHECK_PICTURES to a folder to save pictures');

for (const [name, reach] of Object.entries(STATES)) {
    test(`picture: ${name}`, async ({ page }) => {
        await quiet(page);
        await reach(page, await newSigner('Big March'));
        await badgesReady(page);
        await page.waitForTimeout(500); // screen slide-in
        await page.screenshot({ path: path.join(process.env.CHECK_PICTURES, name + '.png') });
    });
}
