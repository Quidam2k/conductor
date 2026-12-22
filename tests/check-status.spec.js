const { test, expect } = require('@playwright/test');
const { soon, sign, unsigned, encode, quiet, onScreen, openLink, hasStatus, join, newSigner } = require('./fixtures/check-helpers');

// What the preview says about where a code comes from, with codes really
// signed in the test, and the second tap a warning needs before going live.

test.use({ serviceWorkers: 'block' });
test.beforeEach(({ page }) => quiet(page));

const box = (page) => page.locator('#code-status');
const joinedKeys = (page) => page.evaluate(() => joined.list().map(e => e.key));

test('first signed code: calm, with its badge; "This Is My Event" joins, Practice does not', async ({ page }) => {
    const mine = await newSigner();
    const { code } = await sign(mine);
    await openLink(page, code);
    await hasStatus(page, 'first-seen');
    await expect(box(page)).not.toHaveClass(/loud/);
    await expect(box(page).locator('.code-line')).toHaveText('Signed. New to this copy of the app.');
    const words = await page.evaluate(async ([name, key]) => (await getBadge(name, key)).text, ['Big March', mine.key]);
    await expect(box(page).locator('.code-badge')).toHaveText(words);
    await expect(box(page).locator('.code-name')).toHaveText('Big March');

    await page.click('#btn-start-practice');
    await onScreen(page, 'practice');
    await page.click('#btn-practice-stop');
    await onScreen(page, 'preview');
    expect(await joinedKeys(page)).toEqual([]);
    await hasStatus(page, 'first-seen');

    await box(page).getByRole('button', { name: 'This Is My Event' }).click();
    await hasStatus(page, 'same-event');
    await expect(box(page).locator('.code-line')).toBeFocused();
    await expect(box(page)).toContainText(/Signed \w{3}, \w{3} \d+(, \d{4})?, \d+:\d\d [AP]M, version 1\./);

    await openLink(page, code); // still known after the page is loaded again
    await hasStatus(page, 'same-event');
    await expect(box(page).locator('.code-badge')).toHaveText(words);
});

test('going live with a first signed code joins its event, with no extra question', async ({ page }) => {
    const mine = await newSigner();
    await openLink(page, (await sign(mine)).code);
    await page.click('#btn-go-live');
    await expect(page.locator('#code-warning')).toBeHidden();
    await expect(page.locator('#preflight-overlay')).toBeVisible();
    expect(await joinedKeys(page)).toEqual([]);
    await page.click('#btn-preflight-go');
    await onScreen(page, 'live');
    expect(await joinedKeys(page)).toEqual([mine.key]);
});

/** Each warning: the code that brings it up on a phone that joined `mine` at version 2. */
const WARNINGS = {
    'other-event': async () => (await sign(await newSigner('Big March'))).code,
    'other-name': async (mine) => (await sign({ ...mine, name: 'Small March' })).code,
    'unsigned-after-joined': async () => unsigned(),
    'changed': async (mine) => encode((await sign(mine)).text.replace('Unfreeze', 'Run away')),
    'older-copy': async (mine) => (await sign(mine, { r: 1 })).code,
    'same-revision-different-text': async (mine) => (await sign(mine, { r: 2, t: 32000090 }, soon({ title: 'Run' }))).code,
};
for (const [status, makeCode] of Object.entries(WARNINGS)) {
    test(`${status}: loud, announced, and Go Live needs a second tap that keeps the start time in sight`, async ({ page }) => {
        const mine = await newSigner();
        await join(page, (await sign(mine, { r: 2 })).code);
        await openLink(page, await makeCode(mine));
        await hasStatus(page, status);
        await expect(box(page)).toHaveClass(/loud/);
        const said = await page.evaluate((c) => [CODE_STATUS[c].line, CODE_STATUS[c].detail], status);
        await expect(box(page).locator('.code-line')).toContainText(said[0]);
        await expect(box(page).getByText(said[1])).toBeVisible();
        await expect(box(page).getByText(/^Starts \w{3}, \w{3} \d+, \d+:\d\d [AP]M/)).toBeInViewport();
        await expect(page.locator('#code-announce')).toHaveAttribute('role', 'alert');
        await expect(page.locator('#code-announce')).toHaveText(said.join(' '));

        const panel = page.getByRole('alertdialog', { name: 'Before You Go Live' });
        await page.click('#btn-go-live');
        await expect(panel).toBeVisible();
        await expect(page.locator('#preflight-overlay')).toBeHidden();
        await expect(panel.locator('.code-starts')).toBeInViewport();
        await expect(panel.locator('.code-starts')).toHaveText(/^Starts in \d+ min \d+ s \(.+\)$/);
        await expect(panel.locator('.code-line')).toContainText(said[0]);
        await expect(page.locator('#btn-code-warning-back')).toBeFocused();
        await page.keyboard.press('Enter');
        await expect(panel).toBeHidden();
        await expect(page.locator('#btn-go-live')).toBeFocused();
        await onScreen(page, 'preview');

        await page.click('#btn-go-live');
        await panel.getByRole('button', { name: 'Go Live Anyway' }).click();
        await expect(page.locator('#preflight-overlay')).toBeVisible();
    });
}

test('two copies with one version number: both signed times are shown', async ({ page }) => {
    const mine = await newSigner();
    await join(page, (await sign(mine, { t: 32000000 })).code);
    await openLink(page, (await sign(mine, { t: 32000090 }, soon({ title: 'Run' }))).code);
    await hasStatus(page, 'same-revision-different-text');
    const times = await page.evaluate(() => [32000090, 32000000].map(m => signedText(m * 60000, 1)));
    expect(times[0]).not.toBe(times[1]);
    await expect(box(page).locator('.code-signed')).toHaveText(['This copy: ' + times[0] + '.', 'The copy this phone saw: ' + times[1] + '.']);
    // Looking at it again does not make it the known copy
    await openLink(page, (await sign(mine, { t: 32000090 }, soon({ title: 'Run' }))).code);
    await hasStatus(page, 'same-revision-different-text');
});

test('a newer copy counts as seen once it was shown, so the one before it is then older', async ({ page }) => {
    const mine = await newSigner();
    const first = await sign(mine, { r: 1 });
    await join(page, first.code);
    await openLink(page, (await sign(mine, { r: 2 })).code);
    await hasStatus(page, 'same-event');
    await expect.poll(() => page.evaluate(() => joined.list()[0].scripts[0].revision)).toBe(2);
    await openLink(page, first.code);
    await hasStatus(page, 'older-copy');
});

test('"I joined the wrong one": switching forgets the old event and takes this one', async ({ page }) => {
    const [wrong, right] = [await newSigner(), await newSigner()];
    const [wrongCode, rightCode] = [(await sign(wrong)).code, (await sign(right)).code];
    await join(page, wrongCode);
    await openLink(page, rightCode);
    await hasStatus(page, 'other-event');
    const [badge, old] = await page.evaluate(async (keys) => Promise.all(keys.map(async k => (await getBadge('Big March', k)).text)), [right.key, wrong.key]);
    await expect(box(page).locator('.code-badge')).toHaveText([badge, old]);

    // From the panel that stops Go Live; Cancel first changes nothing
    await page.click('#btn-go-live');
    const change = page.locator('#code-warning').getByRole('button', { name: 'I joined the wrong one: switch to this badge' });
    await change.click();
    await expect(page.locator('#app-confirm-msg')).toContainText('This code\'s badge is ' + badge + '.');
    await expect(page.locator('#app-confirm-no')).toBeFocused();
    await page.click('#app-confirm-no');
    expect(await joinedKeys(page)).toEqual([wrong.key]);

    await change.click();
    await page.click('#app-confirm-yes');
    await expect(page.locator('#code-warning')).toBeHidden();
    await hasStatus(page, 'same-event');
    await expect(box(page).locator('.code-line')).toBeFocused();
    expect(await joinedKeys(page)).toEqual([right.key]);

    await page.click('#btn-go-live'); // no second tap any more
    await expect(page.locator('#preflight-overlay')).toBeVisible();
    await openLink(page, wrongCode);
    await hasStatus(page, 'other-event');
});

test('a page that cannot check signatures says so, and asks only once an event is joined', async ({ page, context }) => {
    const mine = await newSigner();
    const { code } = await sign(mine);
    await join(page, code);
    const blind = await context.newPage(); // shares the joined list
    await quiet(blind);
    await blind.addInitScript(() => Object.defineProperty(Crypto.prototype, 'subtle', { get: () => undefined }));
    await openLink(blind, code);
    await hasStatus(blind, 'uncheckable');
    await expect(blind.locator('#code-status .code-badge')).toHaveCount(0);
    await blind.click('#btn-go-live');
    await expect(blind.locator('#code-warning')).toBeVisible();
    await blind.click('#btn-code-warning-back');
    await blind.evaluate(() => { joined.forget(joined.list()[0].key); renderPreview(); });
    await blind.click('#btn-go-live');
    await expect(blind.locator('#preflight-overlay')).toBeVisible();
});

test('the badge is slow work that holds nothing up', async ({ page }) => {
    const { code } = await sign(await newSigner());
    await page.goto('/');
    await page.evaluate((c) => { getBadge = () => new Promise(() => {}); location.hash = c; }, code);
    await onScreen(page, 'preview');
    await expect(box(page).locator('.code-badge')).toHaveText('Working out the badge...');
    await expect(page.locator('#preview-actions')).toContainText('Freeze!');
    await box(page).getByRole('button', { name: 'This Is My Event' }).click();
    await hasStatus(page, 'same-event');
    await page.click('#btn-start-practice');
    await onScreen(page, 'practice');
});

test('the strip holds no words of the code but the event name, and nothing becomes markup', async ({ page }) => {
    const name = '<b>Big</b> March';
    const { code } = await sign(await newSigner(name), {}, soon({ title: 'TITLE\u202Exe <img src=x onerror=window.__hit=1>', description: 'DESCRIPTION' }));
    await openLink(page, code);
    await hasStatus(page, 'first-seen');
    await expect(box(page).locator('.code-name')).toHaveText(name);
    await expect(box(page)).not.toContainText(/TITLE|DESCRIPTION|Freeze/);
    await expect(page.locator('#code-status b, #code-status img, #preview-title img')).toHaveCount(0);
    await expect(page.locator('#preview-title')).toHaveText('TITLExe <img src=x onerror=window.__hit=1>'); // direction mark gone
    await expect(page.locator('#preview-calls-itself')).toHaveText('This code calls itself:');
    expect(await page.evaluate(() => window.__hit)).toBeUndefined();
});

test('restarted "1 minute from now", a signed event shows and shares no badge', async ({ page }) => {
    const mine = await newSigner();
    await join(page, (await sign(mine)).code);
    const over = await sign(mine, { s: 'past2345' }, soon({}, -60));
    await openLink(page, over.code);
    await hasStatus(page, 'same-event');
    expect(await page.evaluate(async () => originalText(decodeEvent(await getShareEncoded())))).toBe(over.text);

    await page.click('#btn-go-live');
    await page.click('#app-confirm-yes');
    await expect(page.locator('#preflight-overlay')).toBeVisible();
    await page.click('#btn-preflight-cancel');
    await hasStatus(page, 'restarted');
    await expect(box(page)).toContainText('It carries no badge.');
    await expect(box(page).locator('.code-badge')).toHaveCount(0);
    const shared = await page.evaluate(async () => (await openCode(originalText(decodeEvent(await getShareEncoded())))).state);
    expect(shared).toBe('unsigned');
});

test('a warning is asked about before a finished event is restarted', async ({ page }) => {
    await join(page, (await sign(await newSigner())).code);
    await openLink(page, (await sign(await newSigner(), {}, soon({}, -60))).code);
    await page.click('#btn-go-live');
    await expect(page.locator('#code-warning')).toBeVisible();
    await expect(page.locator('#code-warning .code-starts')).toHaveText(/^Started .+ ago/);
    await expect(page.locator('#app-confirm')).toBeHidden();
    await page.click('#btn-code-warning-go');
    await expect(page.locator('#app-confirm')).toBeVisible();
});

test('a link opened while the question is up takes the question down', async ({ page }) => {
    const mine = await newSigner();
    const known = await sign(mine);
    await join(page, known.code);
    await openLink(page, unsigned());
    await page.click('#btn-go-live');
    await expect(page.locator('#code-warning')).toBeVisible();
    await page.evaluate((c) => { location.hash = c; }, known.code);
    await expect(page.locator('#code-warning')).toBeHidden();
    await hasStatus(page, 'same-event');
    await expect(page.locator('#preflight-overlay')).toBeHidden();
});

test('a link opened over the readiness card cannot go live unchecked', async ({ page }) => {
    await join(page, (await sign(await newSigner())).code);
    await page.click('#btn-go-live');
    await expect(page.locator('#btn-preflight-go')).toBeEnabled();
    await page.evaluate((c) => { location.hash = c; }, unsigned());
    await hasStatus(page, 'unsigned-after-joined');
    await page.evaluate(() => $('btn-preflight-go').click());
    await onScreen(page, 'preview');
});

test('Clear This Phone removes joined events and event keys', async ({ page }) => {
    await join(page, (await sign(await newSigner())).code);
    await page.evaluate(async () => { await eventKeys.create('Big March'); transitionTo('input'); });
    expect(await page.evaluate(async () => (await eventKeys.list()).length)).toBe(1);
    await page.click('#btn-clear-phone');
    await expect(page.locator('#app-confirm-msg')).toContainText('event keys');
    await Promise.all([page.waitForEvent('load'), page.click('#app-confirm-yes')]);
    await onScreen(page, 'input');
    expect(await page.evaluate(async () => [joined.list().length, (await eventKeys.list()).length, localStorage.getItem('conductor-joined-events')])).toEqual([0, 0, null]);
});

test('an event joined long ago is forgotten at launch', async ({ page }) => {
    await join(page, (await sign(await newSigner())).code);
    await page.evaluate(() => {
        const list = JSON.parse(localStorage.getItem('conductor-joined-events'));
        for (const e of list) { e.joinedAt -= 9 * 86400000; e.scripts.forEach(s => { s.endsAt -= 9 * 86400000; }); }
        localStorage.setItem('conductor-joined-events', JSON.stringify(list));
    });
    await page.goto('/?again');
    await onScreen(page, 'input');
    expect(await page.evaluate(() => localStorage.getItem('conductor-joined-events'))).toBeNull();
});
