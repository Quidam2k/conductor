const { test, expect } = require('@playwright/test');
const h = require('./events-helpers');

// ═════════════════════════════════════════════════════════════════════
// Signing at share: what goes out for a new script, an edited one, the
// same one again, an unsigned one, one with a password, somebody else's.
// ═════════════════════════════════════════════════════════════════════

test.beforeEach(async ({ page }) => {
    await h.catchShares(page);
    await h.goHome(page);
});

const card = (page) => page.locator('#review-event');

test('a new script is signed by just sharing it, with one line about the key', async ({ page }) => {
    await h.newScript(page, { title: 'Plaza Freeze' });
    await expect(card(page).locator('.ev-line')).toHaveText('Sharing signs this script. This phone then keeps a key that shows it made this event.');
    expect(await h.keysHere(page)).toHaveLength(0); // nothing is kept before the share

    const code = await h.copyCode(page);
    await expect(page.locator('#app-confirm')).toBeHidden();
    expect(await h.openShared(page, code)).toMatchObject({
        kind: 'script', state: 'signed', name: 'Plaza Freeze', title: 'Plaza Freeze', revision: 1, steps: ['Wave', 'Freeze'],
    });

    await expect(card(page).locator('.ev-line')).toHaveText('Scripts you share are signed. This phone keeps a key that shows it made this event.');
    await expect(card(page).locator('.ev-badge')).toHaveText(/^[A-Z][a-z]+ [A-Z][a-z]+, [A-Z][a-z]+ [A-Z][a-z]+$/, { timeout: 20000 });
    await expect(card(page).locator('.ev-name')).toHaveText('Plaza Freeze');
    await expect(card(page).locator('.ev-announce')).toHaveText('Announce these four words where people already trust you.');
    await expect(card(page).locator('.ev-backup')).toBeVisible();
});

test('every share button sends the same signed text', async ({ page }) => {
    await h.newScript(page, { title: 'Same everywhere' });
    const code = await h.copyCode(page);
    await page.click('#btn-web-share');
    await expect.poll(() => page.evaluate(() => window.__shares.length)).toBe(1);
    expect(await page.evaluate(() => window.__shares[0].url)).toContain('#' + code);
    await page.click('#btn-download-html');
    await expect.poll(() => page.evaluate(() => window.__shares.length), { timeout: 20000 }).toBe(2);
    expect(await page.evaluate(() => window.__shares[1].files[0].body)).toContain("location.hash='" + code + "'");
});

test('two presses at once make one key and one revision', async ({ page }) => {
    await h.newScript(page, { title: 'Quick fingers' });
    const [a, b] = await page.evaluate(() => Promise.all([getShareEncoded(), getShareEncoded()]));
    expect(a).toBe(b);
    expect(await h.keysHere(page)).toHaveLength(1);
});

test('sharing again unchanged sends the very same signed text, even after a reload', async ({ page }) => {
    await h.newScript(page, { title: 'No change' });
    const first = await h.copyCode(page);
    await h.goHome(page);
    await h.openDraft(page, 'No change');
    await h.nextToReview(page);
    expect(await h.copyCode(page)).toBe(first);
});

test('an edit keeps the script id and gets the next revision', async ({ page }) => {
    await h.newScript(page, { title: 'Before' });
    const first = await h.openShared(page, await h.copyCode(page));
    await h.goHome(page);
    await h.openDraft(page, 'Before');
    await page.fill('#ed-title', 'After');
    await h.nextToReview(page);
    const second = await h.openShared(page, await h.copyCode(page));
    expect(second).toMatchObject({ state: 'signed', title: 'After', key: first.key, name: 'Before', scriptId: first.scriptId, revision: 2 });
});

test('Share unsigned sends no signature, makes no key and is remembered', async ({ page }) => {
    await h.newScript(page, { title: 'No trace' });
    await h.unsignedBox(page).check();
    await expect(card(page).locator('.ev-line')).toHaveText('Goes out unsigned: nobody can check who made it. This phone keeps no key for it.');
    const code = await h.copyCode(page);
    expect(await h.openShared(page, code)).toMatchObject({ state: 'unsigned', title: 'No trace' });
    expect(await h.keysHere(page)).toHaveLength(0);

    await h.goHome(page);
    await h.openDraft(page, 'No trace');
    await h.nextToReview(page);
    await expect(h.unsignedBox(page)).toBeChecked();
    expect((await h.openShared(page, await h.copyCode(page))).state).toBe('unsigned');
    expect(await h.keysHere(page)).toHaveLength(0);
});

test('the card says that own recordings carry the same id in every event', async ({ page }) => {
    const line = card(page).locator('.ev-recordings');
    await h.newScript(page, { title: 'Typed only' });
    await expect(card(page)).toBeVisible();
    await expect(line).toBeHidden();
    await page.click('#btn-add-script');
    await h.onScreen(page, 'screen-editor-info');
    await h.finishScript(page, { title: 'With a take' });
    await page.evaluate(() => {
        Object.assign(state.editor.actions[0], { pack: packManager.getSyntheticPackId(), cue: 'wave' });
        finalizeEditorEvent();
        return drawEventParts();
    });
    await expect(line).toHaveText('Your recordings carry an id that is the same in all your events.');
    await h.unsignedBox(page).check(); // it holds for unsigned scripts too
    await expect(line).toBeVisible();
    await page.locator('#review-choices').getByLabel('Only Typed only').check();
    await expect(line).toBeHidden();
    await page.locator('#review-choices').getByLabel('The whole event: 2 scripts').check();
    await expect(line).toBeVisible();
});

test('Share unsigned after a signed share offers to delete the key right there', async ({ page }) => {
    await h.newScript(page, { title: 'Second thoughts' });
    await h.copyCode(page);
    await h.unsignedBox(page).check();
    await expect(card(page).locator('.ev-line')).toContainText('This phone still holds the event’s key.');
    await card(page).getByRole('button', { name: 'Delete the key' }).click();
    await page.click('#app-confirm-yes');
    await expect(card(page).locator('.ev-line')).toContainText('This phone keeps no key for it.');
    expect(await h.keysHere(page)).toHaveLength(0);
});

test('a start time in the past asks before anything is signed', async ({ page }) => {
    await h.newScript(page, { title: 'Wrong day', minutes: -120 });
    await page.click('#btn-copy-code');
    await expect(page.locator('#app-confirm-msg')).toContainText('“Wrong day” starts');
    await expect(page.locator('#app-confirm-msg')).toContainText('which has already passed. Sign and share it anyway?');
    await page.click('#app-confirm-no');
    await expect(page.locator('#app-confirm')).toBeHidden();
    expect(await page.evaluate(() => window.__clips.length)).toBe(0);
    expect(await h.keysHere(page)).toHaveLength(0);

    await page.click('#btn-copy-code');
    await page.click('#app-confirm-yes');
    await expect.poll(() => page.evaluate(() => window.__clips.length)).toBe(1);
    await h.copyCode(page); // the answer holds: this would time out behind a second question
});

test('handing a running event to a latecomer asks nothing', async ({ page }) => {
    await h.newScript(page, { title: 'Already going', minutes: 30 });
    const code = await h.copyCode(page);
    await page.evaluate(() => {
        const real = Date.now;
        Date.now = () => real() + 32 * 60000; // two minutes in; it ends at about 35
    });
    expect(await h.copyCode(page)).toBe(code);
});

test('a password locks the signed text, and it is still signed inside', async ({ page }) => {
    await h.newScript(page, { title: 'Both' });
    await page.check('#chk-encrypt');
    await page.fill('#ed-pwd', 'long enough password');
    await page.fill('#ed-pwd-confirm', 'long enough password');
    const code = await h.copyCode(page);
    expect(code.startsWith('v1f_')).toBe(true);
    expect(await h.openShared(page, code, 'long enough password')).toMatchObject({ state: 'signed', title: 'Both', revision: 1 });
    expect(await h.copyCode(page)).toBe(code);
});

test('a code somebody else signed is passed on as it came, never signed here', async ({ page, browser }) => {
    await h.newScript(page, { title: 'Theirs' });
    const code = await h.copyCode(page);
    const text = (await h.openShared(page, code)).text;

    const other = await browser.newContext();
    const phone = await other.newPage();
    await h.catchShares(phone);
    await h.goHome(phone);
    await h.newScript(phone, { title: 'My own' }); // this phone has a key too
    await h.copyCode(phone);
    await h.goHome(phone);
    await phone.fill('#input-paste', code);
    await phone.click('#btn-load');
    await h.onScreen(phone, 'screen-preview');
    await phone.click('#btn-share-qr-preview');
    await expect(phone.locator('#share-event .ev-line')).toHaveText('Somebody else signed this. It goes out exactly as you got it.');
    await expect(phone.locator('#share-event .ev-unsigned-row')).toBeHidden();
    const passedOn = await phone.evaluate(() => getShareEncoded());
    expect((await h.openShared(phone, passedOn)).text).toBe(text);
    expect((await h.keysHere(phone)).map(k => k.name)).toEqual(['My own']);
    await other.close();
});

test('without storage for keys the script still goes out, and the card says it is unsigned', async ({ page }) => {
    await h.newScript(page, { title: 'No room' });
    await page.evaluate(() => { eventKeys.create = () => Promise.reject(new Error('no storage')); });
    const code = await h.copyCode(page);
    expect((await h.openShared(page, code)).state).toBe('unsigned');
    await expect(card(page).locator('.ev-line')).toHaveText('This page can’t sign scripts, so this goes out unsigned.');
});

// ─── The share overlay ──────────────────────────────────────────────────────

test('the overlay signs too, shows the badge, and can switch to unsigned', async ({ page }) => {
    await h.newScript(page, { title: 'From preview' });
    await page.click('#btn-preview-from-editor');
    await h.onScreen(page, 'screen-preview');
    await page.click('#btn-share-qr-preview');
    await expect(page.locator('#qr-display-overlay')).toBeVisible();
    const shared = page.locator('#share-event');
    await expect(shared.locator('.ev-line')).toContainText('This phone keeps a key that shows it made this event.');
    await expect(shared.locator('.code-badge-pair')).toHaveCount(2, { timeout: 20000 });
    expect((await h.openShared(page, await page.evaluate(() => getShareEncoded()))).state).toBe('signed');

    await shared.getByLabel('Share unsigned').check();
    await expect(shared.locator('.ev-line')).toContainText('Goes out unsigned');
    expect((await h.openShared(page, await page.evaluate(() => getShareEncoded()))).state).toBe('unsigned');
});

test('one press on a share button opens the overlay once', async ({ page }) => {
    await page.addInitScript(() => {
        window.__listeners = {};
        const real = EventTarget.prototype.addEventListener;
        EventTarget.prototype.addEventListener = function (type, ...rest) {
            if (type === 'click' && this.id) window.__listeners[this.id] = (window.__listeners[this.id] || 0) + 1;
            return real.call(this, type, ...rest);
        };
    });
    await h.goHome(page);
    const ids = ['btn-show-qr', 'btn-share-qr-preview', 'btn-share-qr-practice', 'btn-share-qr-live'];
    expect(await page.evaluate((ids) => ids.map(id => window.__listeners[id]), ids)).toEqual([1, 1, 1, 1]);

    await h.newScript(page, { title: 'Once' });
    await page.evaluate(() => {
        window.__opened = 0;
        const real = showQRDisplay;
        window.showQRDisplay = () => { window.__opened++; return real(); };
    });
    await page.click('#btn-show-qr');
    await expect(page.locator('#qr-display-overlay')).toBeVisible();
    expect(await page.evaluate(() => window.__opened)).toBe(1);
});

test('going back from the past-start question leaves the overlay closed', async ({ page }) => {
    await h.newScript(page, { title: 'Too late', minutes: -60 });
    await page.click('#btn-show-qr');
    await page.click('#app-confirm-no');
    await expect(page.locator('#app-confirm')).toBeHidden();
    await expect(page.locator('#qr-display-overlay')).toBeHidden();
    expect(await h.keysHere(page)).toHaveLength(0);
});

test('a script too long for a still code becomes a moving one', async ({ page }) => {
    await h.newScript(page, { title: 'Long one' });
    await page.evaluate(() => {
        // Random letters do not compress
        const noise = () => Array.from(crypto.getRandomValues(new Uint8Array(60)), b => (b % 36).toString(36)).join('');
        state.event.timeline = Array.from({ length: 60 }, (_, i) => ({ ...state.event.timeline[0], id: 's' + (i + 1), action: noise() }));
    });
    await page.click('#btn-show-qr');
    await expect(page.locator('#qr-display-warning')).toContainText('too long for a still code, so it moves');
    await expect(page.locator('#qr-display-canvas')).toHaveClass(/moving/);
    const frame = () => page.evaluate(() => document.getElementById('qr-display-canvas').toDataURL());
    const first = await frame();
    await expect.poll(frame).not.toBe(first);

    await page.click('#btn-qr-display-close');
    await page.waitForTimeout(500);
    const stopped = await frame();
    await page.waitForTimeout(500);
    expect(await frame()).toBe(stopped);
});

// ─── Two tabs ───────────────────────────────────────────────────────────────

/** A second tab on the same phone, showing the same draft on its review step. */
async function secondTab(context, title) {
    const tab = await context.newPage();
    await h.catchShares(tab);
    await h.goHome(tab);
    await h.openDraft(tab, title);
    await h.nextToReview(tab);
    return tab;
}

const saveEditor = (page) => page.evaluate(async () => { await saveDraftFromEditor(); });

test('a tab opened before the script was signed does not save the signature away', async ({ page, context }) => {
    await h.newScript(page, { title: 'Two tabs' });
    // The second tab saves on its way to the review step, so the first opens it after that
    const other = await secondTab(context, 'Two tabs');
    await h.goHome(page);
    await h.openDraft(page, 'Two tabs');
    const first = await h.openShared(other, await h.copyCode(other));

    await page.fill('#ed-description', 'Typed in the older tab');
    await page.click('#btn-ed-next1');
    await saveEditor(page);
    const [draft] = await h.draftsHere(page);
    expect(draft).toMatchObject({ description: 'Typed in the older tab', eventKey: first.key, scriptId: first.scriptId, revision: 1 });

    await page.click('#btn-ed-next2');
    await h.onScreen(page, 'screen-editor-review');
    expect(await h.openShared(page, await h.copyCode(page)))
        .toMatchObject({ state: 'signed', key: first.key, scriptId: first.scriptId, revision: 2 });
    expect(await h.keysHere(page)).toHaveLength(1);
});

test('two tabs that share the same script at the same moment make one badge', async ({ page, context }) => {
    await h.newScript(page, { title: 'Two tabs' });
    const other = await secondTab(context, 'Two tabs');
    const codes = await Promise.all([h.copyCode(page), h.copyCode(other)]);
    const [a, b] = [await h.openShared(page, codes[0]), await h.openShared(page, codes[1])];
    expect([a.state, b.state]).toEqual(['signed', 'signed']);
    expect(a.key).toBe(b.key);
    expect(await h.keysHere(page)).toHaveLength(1);
});

test('"Share unsigned" chosen in another tab stands', async ({ page, context }) => {
    await h.newScript(page, { title: 'Two tabs' });
    const other = await secondTab(context, 'Two tabs');
    await h.unsignedBox(other).check();
    await expect.poll(async () => (await h.draftsHere(page))[0].signing).toBe('off');
    expect((await h.openShared(page, await h.copyCode(page))).state).toBe('unsigned');
    expect(await h.keysHere(page)).toHaveLength(0);
});
