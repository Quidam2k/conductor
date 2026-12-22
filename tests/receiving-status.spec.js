const { test, expect } = require('@playwright/test');
const { app, soon, sign, unsigned, several, quiet, onScreen, openLink, hasStatus, join, newSigner } = require('./fixtures/check-helpers');

// What a phone says about a code before anything plays: names that pose as a
// badge, starts that are not the first thing to happen, and codes that arrive
// while an earlier one is still being opened.

test.use({ serviceWorkers: 'block' });
test.setTimeout(60000);
test.beforeEach(({ page }) => quiet(page));

const box = (page) => page.locator('#code-status');
const openHash = (page, code) => page.evaluate((c) => { location.hash = c; }, code);

// ─── Names ──────────────────────────────────────────────────────────────────

const POSING = 'Crimson Falcon, Quiet Otter';

test('a name that looks like a badge is refused when an event is named', async ({ page }) => {
    await page.goto('/');
    const refused = await page.evaluate((names) => names.map(n => eventNameProblem(n)),
        [POSING, 'crimson falcon quiet otter', 'CrimsonFalcon QuietOtter', 'Our badge: Crimson-Falcon / Quiet Otter!']);
    for (const r of refused) expect(r).toContain('reads like a badge');
    const fine = await page.evaluate((names) => names.map(n => eventNameProblem(n)),
        ['Big March', 'Crimson Falcon', 'The Quiet Garden Party', 'Night Market at Harbor Bridge', 'Central Station Piano Freeze', 'Street Theater Festival Closing Dance', '大行進']);
    expect(fine).toEqual(fine.map(() => null));
    expect(await page.evaluate((n) => eventKeys.create(n).then(() => 'made', e => e.code), POSING)).toBe('BAD_NAME');
    expect(await page.evaluate((n) => eventNameFor({ title: n }), POSING)).toBe('Event');
});

test('a code signed with such a name still opens and checks out, but the name is not shown', async ({ page }) => {
    const { code } = await sign(await newSigner(POSING));
    await openLink(page, code);
    await hasStatus(page, 'first-seen');
    await expect(box(page).locator('.code-badge-pair')).toHaveCount(2);
    await expect(box(page)).not.toContainText(/Crimson|Falcon|Otter/);
    await expect(box(page)).toContainText('looks like a badge, so it is not shown');
    await expect(page.locator('#preview-actions li')).toHaveCount(2);
});

test('the event name appears with the badge, not before it', async ({ page }) => {
    const { code } = await sign(await newSigner('Big March'));
    await page.goto('/');
    await page.evaluate(() => {
        const real = getBadge;
        getBadge = (...a) => new Promise(done => { window.__finish = () => done(real(...a)); });
    });
    await openHash(page, code);
    await hasStatus(page, 'first-seen');
    await expect(box(page).locator('.code-badge')).toHaveText('Working out the badge...');
    await expect(box(page)).not.toContainText('Big March');
    await page.evaluate(() => window.__finish());
    await expect(box(page).locator('.code-badge-pair')).toHaveCount(2);
    await expect(box(page).locator('.code-name')).toHaveText('Big March');
});

test('the list of a mixed code shows no event names, since it shows no badges', async ({ page }) => {
    const texts = [(await sign(await newSigner(POSING))).text, (await sign(await newSigner('Big March'), { s: 'other234' })).text];
    await openLink(page, await several(texts), 'whole');
    await expect(page.locator('#whole-list li')).toHaveCount(2);
    await expect(page.locator('#screen-whole')).not.toContainText(/Crimson|Big March/);
});

// ─── A step before the start time ───────────────────────────────────────────

/** An event whose start time is far off, with steps `early` seconds from now. */
function earlyEvent(early, startsIn = 24 * 3600) {
    const now = Math.floor(Date.now() / 1000) * 1000;
    const at = (sec) => new Date(now + sec * 1000).toISOString();
    return soon({ startTime: at(startsIn), timeline: [...early, startsIn].map((sec, i) => ({ time: at(sec), action: 'Step ' + (i + 1) })) });
}

test('steps before the start time say so, and every start shown is the first thing that happens', async ({ page }) => {
    await join(page, (await sign(await newSigner())).code); // so that an unsigned code brings up the warning
    const body = earlyEvent([120, 24 * 3600 - 90, 24 * 3600 - 7]);
    await openLink(page, unsigned(body));
    await expect(page.locator('#preview-actions .action-time')).toHaveText(
        ['23 hr 58 min before the start', '1 min 30 s before the start', '7 s before the start', '0s']);
    // The long time wraps beside the words instead of squeezing them, on a small phone too
    await page.setViewportSize({ width: 320, height: 640 });
    const [time, words] = await Promise.all(['.action-time', '.action-body'].map(s => page.locator('#preview-actions li').first().locator(s).boundingBox()));
    expect(time.width).toBeLessThan(110);
    expect(words.width).toBeGreaterThan(110);
    await expect(page.locator('#preview-actions li').nth(1)).toContainText('At 1 min 30 s before the start: Step 2!');

    const first = await page.evaluate((t) => new Date(t).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric',
        hour: 'numeric', minute: '2-digit', hour12: true, timeZoneName: 'short' }), body.timeline[0].time);
    await expect(box(page)).toContainText('Starts ' + first + '.');
    await expect(page.locator('#preview-summary')).toContainText('It starts ' + first + ' by this phone\'s clock, 23 hr 58 min before the start time given above.');
    // Go Live opens by the first step too
    await page.click('#btn-go-live');
    await expect(page.locator('#code-warning .code-starts')).toHaveText(/^Starts in 1 min \d+ s \(/);
    await page.click('#btn-code-warning-go');
    await expect(page.locator('#preflight-rows')).toContainText(/Starts in [12] min/);
    await page.click('#btn-preflight-cancel');

    await openLink(page, await several([JSON.stringify(body)]), 'whole');
    await expect(page.locator('#whole-list')).toContainText(first);
});

test('Go Live opens 20 minutes before that first step', async ({ page }) => {
    await openLink(page, unsigned(earlyEvent([19 * 60])));
    await page.click('#btn-go-live');
    await expect(page.locator('#preflight-overlay')).toBeVisible();
    await openLink(page, unsigned(earlyEvent([25 * 60])));
    await page.click('#btn-go-live');
    await expect(page.locator('#preview-banner')).toContainText('Live opens at');
    await expect(page.locator('#preflight-overlay')).toBeHidden();
});

test('an event that begins at its start time reads as before', async ({ page }) => {
    await openLink(page, unsigned());
    await expect(page.locator('#preview-actions .action-time')).toHaveText(['30s', '1:00']);
    await expect(page.locator('#preview-summary')).toHaveText(/ by this phone's clock\.$/);
});

// ─── Codes that arrive while another is being opened ────────────────────────

const PW = 'swordfish';
const locked = (title) => app('encodeTextEncrypted')(JSON.stringify(soon({ title })), PW);
const title = (page) => page.locator('#preview-title');
const prompt = (page) => page.locator('#password-overlay');

/** Hold every unlock until `release` is called; count them. */
async function holdUnlocks(page) {
    await page.evaluate(() => {
        const real = decodeEventEncrypted;
        const gate = new Promise(open => { window.__release = open; });
        window.__unlocks = 0;
        decodeEventEncrypted = async (...a) => { window.__unlocks++; await gate; return real(...a); };
    });
    return () => page.evaluate(async () => { window.__release(); await new Promise(r => setTimeout(r, 1500)); });
}

async function start(page) {
    await page.goto('/');
    await onScreen(page, 'input');
}

test('a cancelled unlock stays cancelled, whatever is opened next', async ({ page }) => {
    await start(page);
    const release = await holdUnlocks(page);
    await openHash(page, await locked('Locked one'));
    await page.fill('#pwd-input', PW);
    await page.press('#pwd-input', 'Enter');
    await page.press('#pwd-input', 'Enter'); // one unlock, not two
    await expect(page.locator('#pwd-error')).toHaveText('Decrypting...');
    await page.click('#btn-pwd-cancel');
    await expect(prompt(page)).toBeHidden();
    await openHash(page, unsigned(soon({ title: 'Open one' })));
    await expect(title(page)).toHaveText('Open one');
    await release();
    await expect(title(page)).toHaveText('Open one');
    expect(await page.evaluate(() => window.__unlocks)).toBe(1);
});

test('two locked links in a row: the newer one opens, never the older', async ({ page }) => {
    const [older, newer] = [await locked('Older copy'), await locked('Newer copy')];
    for (let i = 0; i < 4; i++) {
        await start(page);
        await openHash(page, older);
        await expect(prompt(page)).toBeVisible();
        if (i % 2) { // the older one is already unlocking
            await page.fill('#pwd-input', PW);
            await page.evaluate(() => $('btn-pwd-unlock').click());
        }
        await openHash(page, newer);
        await expect(page.locator('#pwd-error')).toHaveText('');
        await expect(page.locator('#pwd-input')).toHaveValue('');
        await page.fill('#pwd-input', PW);
        await page.click('#btn-pwd-unlock');
        await onScreen(page, 'preview');
        await page.waitForTimeout(700);
        await expect(title(page)).toHaveText('Newer copy');
        await expect(prompt(page)).toBeHidden();
    }
});

test('any other code, also a broken one, takes the password question down', async ({ page }) => {
    await start(page);
    const code = await locked('Locked one');
    await openHash(page, code);
    await expect(prompt(page)).toBeVisible();
    await openHash(page, unsigned(soon({ title: 'Open one' })));
    await expect(prompt(page)).toBeHidden();
    await expect(title(page)).toHaveText('Open one');

    await openHash(page, code);
    await expect(prompt(page)).toBeVisible();
    await openHash(page, 'v1_broken');
    await expect(prompt(page)).toBeHidden();
    await expect(page.locator('#input-error')).toContainText('Could not read this event code');

    // A wrong password still asks again
    await openHash(page, code);
    await page.fill('#pwd-input', 'not it');
    await page.click('#btn-pwd-unlock');
    await expect(page.locator('#pwd-error')).toContainText('Wrong password');
    await page.fill('#pwd-input', PW);
    await page.click('#btn-pwd-unlock');
    await expect(title(page)).toHaveText('Locked one');
});

test('"switch to this badge" closes when another whole event is opened', async ({ page }) => {
    const [mine, second, third] = [await newSigner(), await newSigner(), await newSigner()];
    const whole = async (who) => several([(await sign(who)).text, (await sign(who, { s: 'other234' })).text]);
    await join(page, (await sign(mine)).code);
    await openLink(page, await whole(second), 'whole');
    await page.locator('#whole-status').getByRole('button', { name: 'I joined the wrong one' }).click();
    await expect(page.locator('#app-confirm')).toBeVisible();
    await openHash(page, await whole(third));
    await expect(page.locator('#app-confirm')).toBeHidden();
    expect(await page.evaluate(() => joined.list().map(e => e.key))).toEqual([mine.key]);
});

test('the voice pack hint of one event never lands on the next', async ({ page }) => {
    await start(page);
    await page.evaluate(() => {
        const gate = new Promise(open => { window.__release = open; });
        const real = packManager.hasPack;
        packManager.hasPack = async (id) => { await gate; return real(id); };
    });
    const at = soon().timeline[0].time;
    await openHash(page, unsigned(soon({ title: 'With a pack', timeline: [{ time: at, action: 'Wave', pack: 'some-pack', cue: 'wave' }] })));
    await expect(title(page)).toHaveText('With a pack');
    await openHash(page, unsigned(soon({ title: 'Without' })));
    await expect(title(page)).toHaveText('Without');
    await page.evaluate(async () => { window.__release(); await new Promise(r => setTimeout(r, 500)); });
    await expect(page.locator('#preview-pack-hint')).toBeHidden();
});

// ─── Events that come out of a voice pack ───────────────────────────────────

/** Install one of our own demo packs and load the event in it, by its button. */
async function loadPackEvent(page) {
    await page.evaluate(async () => {
        const zip = await (await fetch('packs/demo-the-stillness.zip')).arrayBuffer();
        await packManager.importPackWithValidation(zip);
        transitionTo('packs');
    });
    await page.locator('.pack-event-load').first().click();
    await onScreen(page, 'preview');
}

test('a pack\'s event opens without a warning on a phone that has joined nothing', async ({ page }) => {
    await start(page);
    await loadPackEvent(page);
    await expect(box(page)).toBeHidden();
    await expect(page.locator('#preview-calls-itself')).toBeHidden();
    expect(await page.evaluate(() => reloadLoses('preview'))).toBe(true); // no code brings it back
    await page.click('#btn-go-live');
    await expect(page.locator('#code-warning')).toBeHidden();
    await expect(page.locator('#preflight-overlay')).toBeVisible();
});

test('after joining an event, a pack\'s event is an unsigned code like any other', async ({ page }) => {
    await join(page, (await sign(await newSigner())).code);
    await loadPackEvent(page);
    await hasStatus(page, 'unsigned-after-joined');
    await expect(box(page)).toHaveClass(/loud/);
    await page.click('#btn-go-live');
    await expect(page.locator('#code-warning')).toBeVisible();
    await expect(page.locator('#preflight-overlay')).toBeHidden();
    await page.click('#btn-code-warning-go');
    await expect(page.locator('#preflight-overlay')).toBeVisible();
    await page.click('#btn-preflight-cancel');
    await page.click('#btn-preview-back');
    await onScreen(page, 'packs');
    // Our own demo button is made by this app, and still asks nothing
    await page.evaluate(() => { transitionTo('input'); loadDemo(); });
    await onScreen(page, 'preview');
    await expect(box(page)).toBeHidden();
});
