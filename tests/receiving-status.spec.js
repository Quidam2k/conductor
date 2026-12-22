const { test, expect } = require('@playwright/test');
const { encode, soon, sign, unsigned, several, quiet, onScreen, openLink, hasStatus, join, newSigner } = require('./fixtures/check-helpers');

// What a phone says about a code before anything plays: names that pose as a
// badge, starts that are not the first thing to happen, and codes that arrive
// while an earlier one is still being opened.

test.use({ serviceWorkers: 'block' });
test.setTimeout(60000);
test.beforeEach(({ page }) => quiet(page));

const box = (page) => page.locator('#code-status');
const openHash = (page, code) => page.evaluate((c) => { location.hash = c; }, code);

// ─── Names ──────────────────────────────────────────────────────────────────

const POSING = 'Crimson Falcon, Quiet Harbor';

test('a name that looks like a badge is refused when an event is named', async ({ page }) => {
    await page.goto('/');
    const refused = await page.evaluate((names) => names.map(n => eventNameProblem(n)),
        [POSING, 'crimson falcon quiet harbor', 'CrimsonFalcon QuietHarbor', 'Our badge: Crimson-Falcon / Quiet Harbor!']);
    for (const r of refused) expect(r).toContain('reads like a badge');
    const fine = await page.evaluate((names) => names.map(n => eventNameProblem(n)),
        ['Big March', 'Crimson Falcon', 'The Quiet Garden Party', 'Night Market at Harbor Bridge', 'Central Station Piano Freeze', '大行進']);
    expect(fine).toEqual(fine.map(() => null));
    expect(await page.evaluate((n) => eventKeys.create(n).then(() => 'made', e => e.code), POSING)).toBe('BAD_NAME');
    expect(await page.evaluate((n) => eventNameFor({ title: n }), POSING)).toBe('Event');
});

test('a code signed with such a name still opens and checks out, but the name is not shown', async ({ page }) => {
    const { code } = await sign(await newSigner(POSING));
    await openLink(page, code);
    await hasStatus(page, 'first-seen');
    await expect(box(page).locator('.code-badge-pair')).toHaveCount(2);
    await expect(box(page)).not.toContainText(/Crimson|Falcon|Harbor/);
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
