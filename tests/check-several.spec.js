const { test, expect } = require('@playwright/test');
const { app, soon, sign, unsigned, several, quiet, onScreen, openLink, hasStatus, join, newSigner } = require('./fixtures/check-helpers');

// A code that holds several scripts: the list, picking one, going back.

test.use({ serviceWorkers: 'block' });
test.beforeEach(({ page }) => quiet(page));

const rows = (page) => page.locator('#whole-list button');
const named = (title) => soon({ title });
/** Three scripts of one event, as signed texts. */
async function threeOf(signer) {
    const made = await Promise.all(['North', 'South', 'Drums'].map((t, i) => sign(signer, { s: 'part' + i + 'abc' }, named(t))));
    return made.map(m => m.text);
}

test('pick a script, go back, pick another; joining from the list covers them all', async ({ page }) => {
    const mine = await newSigner();
    const texts = await threeOf(mine);
    await openLink(page, await several(texts), 'whole');
    await hasStatus(page, 'first-seen', '#whole-status');
    await expect(page.locator('#whole-status .code-line')).toHaveText('Signed. New to this copy of the app. Each script is signed on its own, so this copy may leave some out.');
    await expect(page.locator('#whole-count')).toContainText('This copy holds 3 scripts; there may be others.');
    await expect(rows(page).locator('strong')).toHaveText(['North', 'South', 'Drums']);
    await expect(page.locator('#screen-whole')).not.toContainText('copy of Conductor is too old'); // the notice for older apps

    await page.locator('#whole-status').getByRole('button', { name: 'This Is My Event' }).click();
    await hasStatus(page, 'same-event', '#whole-status');
    await expect(rows(page).first()).toHaveAttribute('data-status', 'same-event');

    await page.getByRole('button', { name: /South.*2 steps.*Signed by the same event you joined/ }).click();
    await onScreen(page, 'preview');
    await expect(page.locator('#preview-title')).toHaveText('South');
    await expect(page.locator('#code-status')).toContainText('Script 2 of 3');
    // Only this script is passed on, exactly as signed
    expect(await page.evaluate(async () => originalText(decodeEvent(await getShareEncoded())))).toBe(texts[1]);
    expect(await page.evaluate(() => [currentCode().whole.index, currentCode().whole.opened.scripts.length])).toEqual([1, 3]);

    await page.click('#btn-preview-back');
    await onScreen(page, 'whole');
    await rows(page).nth(2).click();
    await expect(page.locator('#preview-title')).toHaveText('Drums');
    await page.goBack();
    await onScreen(page, 'whole');
    await page.click('#btn-whole-back');
    await onScreen(page, 'input');
});

test('one foreign script: the list warns, its row is the loud one, and it is asked about', async ({ page }) => {
    const mine = await newSigner();
    const texts = await threeOf(mine);
    texts[1] = (await sign(await newSigner(), { s: 'fake2345' }, named('South'))).text; // same event name, another key
    await join(page, (await sign(mine)).code);
    await openLink(page, await several(texts), 'whole');
    await hasStatus(page, 'mixed', '#whole-status');
    await expect(page.locator('#whole-status')).toHaveClass(/loud/);
    await expect(page.locator('#whole-status button')).toHaveCount(0); // nothing to join as one event
    expect(await rows(page).evaluateAll(els => els.map(e => [e.dataset.status, e.className]))).toEqual(
        [['same-event', ''], ['other-event', 'loud'], ['same-event', '']]);
    await expect(rows(page).nth(1)).toContainText('NOT from the event you joined.');

    await rows(page).nth(1).click();
    await hasStatus(page, 'other-event');
    await page.click('#btn-go-live');
    await expect(page.locator('#code-warning')).toBeVisible();
    await page.click('#btn-code-warning-back');
    await page.click('#btn-preview-back');
    await rows(page).nth(0).click();
    await hasStatus(page, 'same-event');
    await page.click('#btn-go-live');
    await expect(page.locator('#preflight-overlay')).toBeVisible();
});

test('a list with one old script says so on the list and on that row', async ({ page }) => {
    const mine = await newSigner();
    const [north, south] = await threeOf(mine);
    await join(page, (await sign(mine, { s: 'part1abc', r: 5 }, named('South, new'))).code);
    await openLink(page, await several([north, south]), 'whole');
    await hasStatus(page, 'older-copy', '#whole-status');
    await expect(page.locator('#whole-status .code-line')).toContainText('At least one script here is an older copy.');
    await expect(page.locator('#whole-status .code-signed').first()).toContainText('Script 2 here: signed');
    expect(await rows(page).evaluateAll(els => els.map(e => e.dataset.status))).toEqual(['same-event', 'older-copy']);
});

test('unsigned scripts are listed calmly, and a script that cannot be played cannot be picked', async ({ page }) => {
    await openLink(page, await several([JSON.stringify(named('A')), JSON.stringify(named('B'))]), 'whole');
    await hasStatus(page, 'unsigned-first', '#whole-status');
    await expect(page.locator('#whole-status')).not.toHaveClass(/loud/);
    await rows(page).nth(1).click();
    await expect(page.locator('#preview-title')).toHaveText('B');

    const notice = JSON.parse(await app('buildSeveralText')([JSON.stringify(named('A'))]));
    notice.scripts.push('{"title":"broken"}');
    await openLink(page, app('encodeText')(JSON.stringify(notice)), 'whole');
    await expect(rows(page).nth(0)).toBeEnabled();
    await expect(rows(page).nth(1)).toBeDisabled();
    await expect(rows(page).nth(1)).toContainText('This is not a script this app can play.');
});

test('picked from a password-locked event, a script shares only the locked code', async ({ page }) => {
    const texts = await threeOf(await newSigner());
    const locked = await app('encodeTextEncrypted')(await app('buildSeveralText')(texts), 'long enough');
    await page.goto('/');
    await page.evaluate((c) => { location.hash = c; }, locked);
    await page.fill('#pwd-input', 'long enough');
    await page.click('#btn-pwd-unlock');
    await onScreen(page, 'whole');
    await rows(page).nth(1).click();
    await onScreen(page, 'preview');
    expect(await page.evaluate(() => getShareEncoded())).toBe(locked);
    expect(await page.evaluate(() => shareMeta().title)).toBe('Conductor event');
    await page.click('#btn-preview-back');
    await rows(page).nth(2).click();
    expect(await page.evaluate(() => getShareEncoded())).toBe(locked);
});

test('pasted, a list of scripts is there again after a reload', async ({ page }) => {
    const code = await several(await threeOf(await newSigner()));
    await page.goto('/');
    await page.fill('#input-paste', code);
    await page.click('#btn-load');
    await onScreen(page, 'whole');
    await page.reload();
    await onScreen(page, 'whole');
    await expect(rows(page)).toHaveCount(3);
});

test('a plain code after a list leaves nothing of the list behind', async ({ page }) => {
    await openLink(page, await several(await threeOf(await newSigner())), 'whole');
    await rows(page).nth(0).click();
    await page.evaluate((c) => { location.hash = c; }, unsigned(named('Alone')));
    await expect(page.locator('#preview-title')).toHaveText('Alone');
    await expect(page.locator('#code-status')).not.toContainText('Script 1 of 3');
    await page.click('#btn-preview-back');
    await onScreen(page, 'input');
});
