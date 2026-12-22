const { test, expect } = require('@playwright/test');
const h = require('./events-helpers');

// ═════════════════════════════════════════════════════════════════════
// Several scripts in one event: adding, copying, grouping, sharing one or
// all; and drafts made before scripts were signed.
// ═════════════════════════════════════════════════════════════════════

test.beforeEach(async ({ page }) => {
    await h.catchShares(page);
    await h.goHome(page);
});

test('another script gets the time, zone and description, and only needs a title', async ({ page }) => {
    await h.newScript(page, { title: 'Red role', description: 'Meet at the fountain', minutes: 90 });
    const start = await page.inputValue('#ed-datetime');
    const zone = await page.inputValue('#ed-timezone');
    await page.click('#btn-add-script');
    await h.onScreen(page, 'screen-editor-info');
    await expect(page.locator('#ed-datetime')).toHaveValue(start);
    await expect(page.locator('#ed-timezone')).toHaveValue(zone);
    await expect(page.locator('#ed-description')).toHaveValue('Meet at the fountain');
    await expect(page.locator('#ed-title')).toHaveValue('');
    await expect(page.locator('#ed-event-note')).toContainText('Another script for “Red role”.');
});

test('leaving a new script untouched leaves no empty draft behind', async ({ page }) => {
    await h.newScript(page, { title: 'Only one', description: 'Copied words' });
    await page.click('#btn-add-script');
    await h.onScreen(page, 'screen-editor-info');
    await page.click('#btn-ed-cancel');
    await h.onScreen(page, 'screen-input');
    await expect(page.locator('.draft-card')).toHaveCount(1);
    expect(await h.draftsHere(page)).toHaveLength(1);
});

test('the whole event is shared and opens with every script intact and signed', async ({ page, browser }) => {
    await h.threeScripts(page);
    await page.locator('#review-choices').getByLabel('The whole event: 3 scripts').check();
    const code = await h.copyCode(page);

    const other = await browser.newContext(); // a phone that knows nothing
    const phone = await other.newPage();
    await h.goHome(phone);
    const opened = await h.openShared(phone, code);
    expect(opened).toMatchObject({ kind: 'several', state: 'signed', name: 'Red role' });
    expect(opened.scripts.map(s => [s.title, s.state, s.steps])).toEqual([
        ['Red role', 'signed', ['Red one', 'Red two']],
        ['Blue role', 'signed', ['Blue one', 'Blue two', 'Blue three']],
        ['Green role', 'signed', ['Green one', 'Green two', 'Green three']],
    ]);
    expect(new Set(opened.scripts.map(s => s.scriptId)).size).toBe(3);
    expect(new Set(opened.scripts.map(s => s.key))).toEqual(new Set([opened.key]));
    expect(new Set(opened.scripts.map(s => s.start)).size).toBe(1);
    expect(new Set(opened.scripts.map(s => s.description))).toEqual(new Set(['Meet at the fountain']));
    await other.close();
});

test('a script opened before the event was shared elsewhere uses the event\'s key', async ({ page }) => {
    await h.newScript(page, { title: 'One' });
    await page.click('#btn-add-script');
    await h.finishScript(page, { title: 'Two' });
    // Another tab shares the first script meanwhile; this one does not know
    const key = await page.evaluate(async () => {
        const info = await eventKeys.create('One');
        await draftManager.updateDrafts(d => d.title === 'One' ? { eventKey: info.key, eventName: info.name } : null);
        return info.key;
    });
    expect(await h.openShared(page, await h.copyCode(page))).toMatchObject({ title: 'Two', key });
    expect(await h.keysHere(page)).toHaveLength(1);
});

test('what was chosen when the button was pressed goes out, whatever is tapped meanwhile', async ({ page }) => {
    await h.threeScripts(page); // the green one is on screen
    const send = (from, to) => page.evaluate(async ([from, to]) => {
        // Hold the signing until the choice has changed
        const real = eventKeys.seal;
        let go;
        const held = new Promise(r => { go = r; });
        eventKeys.seal = async (...args) => { await held; return real(...args); };
        const pick = (kind) => document.querySelector('#review-choices input[data-kind="' + kind + '"]').click();
        pick(from);
        const before = window.__clips.length;
        $('btn-copy-code').click();
        await new Promise(r => setTimeout(r, 200));
        pick(to);
        go();
        while (window.__clips.length === before) await new Promise(r => setTimeout(r, 20));
        eventKeys.seal = real;
        return window.__clips[window.__clips.length - 1];
    }, [from, to]);
    expect((await h.openShared(page, await send('whole', 'this'))).scripts).toHaveLength(3);
    expect(await h.openShared(page, await send('this', 'whole'))).toMatchObject({ kind: 'script', title: 'Green role' });
});

test('changing the choice takes the old code away at once, and the beam names what it sends', async ({ page }) => {
    await h.threeScripts(page);
    await page.click('#btn-show-qr');
    await expect(page.locator('#qr-display-canvas')).toBeVisible();
    await page.evaluate(() => {
        const real = eventKeys.seal;
        const held = new Promise(r => { window.__go = r; });
        eventKeys.seal = async (...args) => { await held; return real(...args); };
    });
    await page.locator('#share-choices').getByLabel('The whole event: 3 scripts').check();
    await expect(page.locator('#qr-display-canvas')).toBeHidden();
    await expect(page.locator('#qr-display-warning')).toHaveText('Making the code...');
    await page.evaluate(() => window.__go());
    await expect(page.locator('#qr-display-canvas')).toBeVisible();
    await page.click('#btn-qr-display-beam');
    await expect(page.locator('#qr-beam-title')).toHaveText('Beam: Red role'); // the event's name
});

test('one role goes out alone, with the event\'s key', async ({ page }) => {
    await h.threeScripts(page);
    const mine = await h.openShared(page, await h.copyCode(page));
    expect(mine).toMatchObject({ kind: 'script', title: 'Green role' });
    await page.locator('#review-choices').getByLabel('Only Blue role').check();
    const blue = await h.openShared(page, await h.copyCode(page));
    expect(blue).toMatchObject({ kind: 'script', state: 'signed', title: 'Blue role', key: mine.key, name: mine.name });
    expect(blue.scriptId).not.toBe(mine.scriptId);
});

test('Practice offers the same choices', async ({ page }) => {
    await h.threeScripts(page);
    await page.click('#btn-preview-from-editor');
    await h.onScreen(page, 'screen-preview');
    await page.click('#btn-start-practice');
    await h.onScreen(page, 'screen-practice');
    await page.click('#btn-share-qr-practice');
    await expect(page.locator('#qr-display-title')).toHaveText('Green role');
    await page.locator('#share-choices').getByLabel('The whole event: 3 scripts').check();
    await expect(page.locator('#qr-display-title')).toHaveText('Red role');
    await page.click('#btn-qr-display-copy-link');
    await expect.poll(() => page.evaluate(() => window.__clips.length)).toBe(1);
    const opened = await h.openShared(page, (await page.evaluate(() => window.__clips[0])).split('#')[1]);
    expect(opened).toMatchObject({ kind: 'several', state: 'signed' });
    expect(opened.scripts).toHaveLength(3);
});

test('sharing from Live offers the same choices and leaves the performance alone', async ({ page, browserName }) => {
    test.setTimeout(60000);
    await page.addInitScript(() => {
        window.__locks = 0; // screen locks held
        const request = async () => {
            window.__locks++;
            let held = true;
            return { release: async () => { if (held) { held = false; window.__locks--; } } };
        };
        Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true });
    });
    await h.goHome(page);
    await h.newScript(page, { title: 'Red role', minutes: 10 });
    await page.click('#btn-add-script');
    await h.finishScript(page, { title: 'Blue role' });
    await page.click('#btn-preview-from-editor');
    await h.onScreen(page, 'screen-preview');
    await page.click('#btn-go-live');
    await page.click('#btn-preflight-go');
    await h.onScreen(page, 'screen-live');
    await expect.poll(() => page.evaluate(() => window.__locks)).toBe(1); // everything is running now
    const baked = browserName === 'chromium';
    if (baked) await expect.poll(() => page.evaluate(() => state.bakedActive && !$('baked-track').paused), { timeout: 15000 }).toBe(true);
    const running = () => page.evaluate(() => ({ enterGen, audioIntervalId, src: $('baked-track').src, end: state.liveEndMs }));
    const before = await running();
    await page.evaluate(() => {
        window.__stops = 0;
        $('baked-track').addEventListener('pause', () => { window.__stops++; });
        $('baked-track').addEventListener('seeking', () => { window.__stops++; });
    });

    await page.getByRole('button', { name: 'Share via QR code' }).click();
    await expect(page.locator('#qr-display-title')).toHaveText('Blue role');
    await page.locator('#share-choices').getByLabel('The whole event: 2 scripts').check();
    await page.click('#btn-qr-display-copy-link');
    await expect.poll(() => page.evaluate(() => window.__clips.length)).toBe(1);
    const opened = await h.openShared(page, (await page.evaluate(() => window.__clips[0])).split('#')[1]);
    expect(opened.scripts.map(s => s.state)).toEqual(['signed', 'signed']);
    await page.click('#btn-qr-display-beam');
    await page.click('#btn-qr-beam-close');

    await h.onScreen(page, 'screen-live');
    expect(await running()).toEqual(before);
    expect(await page.evaluate(() => window.__locks)).toBe(1); // the screen still stays on
    if (baked) expect(await page.evaluate(() => [window.__stops, $('baked-track').paused])).toEqual([0, false]);

    await page.click('#btn-live-stop');
    await page.click('#app-confirm-yes');
    await expect.poll(() => page.evaluate(() => window.__locks)).toBe(0);
});

test('somebody else\'s whole event is passed on whole or in part, word for word', async ({ page, browser }) => {
    await h.threeScripts(page);
    await page.locator('#review-choices').getByLabel('The whole event: 3 scripts').check();
    const code = await h.copyCode(page);
    const sent = await h.openShared(page, code);

    const other = await browser.newContext();
    const phone = await other.newPage();
    await h.catchShares(phone);
    await h.goHome(phone);
    /** Pick the second script, as the list of an opened event does. */
    const pick = (lockedCode) => phone.evaluate(async ({ code, lockedCode }) => {
        // The part for older apps is not signed, so anyone may have changed it
        const text = JSON.stringify({ ...JSON.parse(originalText(decodeEvent(code))), title: 'Call this number' });
        const opened = await openCode(text);
        adoptCode(opened.scripts[1], { lockedCode, whole: { opened, index: 1 } });
        transitionTo('preview');
    }, { code, lockedCode });
    await pick(null);
    await phone.click('#btn-share-qr-preview');
    const shared = async () => h.openShared(phone, await phone.evaluate(() => getShareEncoded()));
    expect((await shared()).text).toBe(sent.scripts[1].text);
    await phone.locator('#share-choices').getByLabel('Only Green role').check();
    await expect(phone.locator('#qr-display-title')).toHaveText('Green role');
    expect((await shared()).text).toBe(sent.scripts[2].text);
    await phone.locator('#share-choices').getByLabel('The whole event: 3 scripts').check();
    await expect(phone.locator('#qr-display-title')).toHaveText('Red role');
    expect((await shared()).text).toBe(sent.text);
    expect(await h.keysHere(phone)).toHaveLength(0);
    await phone.click('#btn-qr-display-close');

    // Out of a locked event only the locked code goes on, so there is no choice
    await pick('v1f_locked');
    await phone.click('#btn-share-qr-preview');
    await expect(phone.locator('#qr-display-overlay')).toBeVisible();
    await expect(phone.locator('#share-choices')).toBeHidden();
    expect(await phone.evaluate(() => getShareEncoded())).toBe('v1f_locked');
    await other.close();
});

test('a phone with one script is offered no choices', async ({ page }) => {
    await h.newScript(page, { title: 'Alone' });
    await expect(page.locator('#review-event')).toBeVisible();
    await expect(page.locator('#review-choices')).toBeHidden();
});

test('an unfinished script is listed but does not go out with the event', async ({ page }) => {
    await h.newScript(page, { title: 'Ready' });
    await page.click('#btn-add-script');
    await h.finishScript(page, { title: 'Also ready' });
    await page.evaluate(() => draftManager.saveDraft({ title: 'Half done', actions: [], eventId: state.editor.eventId, signing: 'on' }));
    await page.click('#btn-ed-back2');
    await page.click('#btn-ed-next2');
    const choices = page.locator('#review-choices');
    await expect(choices.getByLabel('Only Half done (not finished)')).toBeDisabled();
    await choices.getByLabel('The whole event: 2 of 3 scripts').check();
    expect((await h.openShared(page, await h.copyCode(page))).scripts.map(s => s.title)).toEqual(['Ready', 'Also ready']);
});

test('the event can be named until it has a key', async ({ page }) => {
    await h.newScript(page, { title: 'Red role' });
    await page.click('#btn-add-script');
    await h.finishScript(page, { title: 'Blue role' });
    const name = page.locator('#review-event-name');
    await expect(name).toHaveValue('Red role');
    await name.fill('  ');
    await name.blur();
    await expect(page.locator('#review-event .ev-name-error')).toHaveText('Please give the event a name.');
    await name.fill('Plaza Mob');
    await name.blur();
    await expect.poll(async () => (await h.draftsHere(page)).map(d => d.eventName)).toEqual(['Plaza Mob', 'Plaza Mob']);
    expect((await h.openShared(page, await h.copyCode(page))).name).toBe('Plaza Mob');
    await expect(name).toBeHidden();
});

test('a single script can name its event too, and the password note says the name is not hidden', async ({ page }) => {
    await h.newScript(page, { title: 'Safehouse on Elm Street' });
    const name = page.locator('#review-event-name');
    const note = page.locator('#review-event .ev-name-note');
    await expect(name).toHaveValue('Safehouse on Elm Street');
    await expect(note).toBeHidden();
    await page.check('#chk-encrypt');
    await expect(note).toContainText('The password does not hide this name');
    await page.uncheck('#chk-encrypt');
    await expect(note).toBeHidden();
    await page.check('#chk-encrypt');
    await page.fill('#ed-pwd', 'long enough password');
    await page.fill('#ed-pwd-confirm', 'long enough password');
    await name.fill('Parade');
    await name.blur();
    const first = await h.openShared(page, await h.copyCode(page), 'long enough password');
    expect(first).toMatchObject({ state: 'signed', name: 'Parade', title: 'Safehouse on Elm Street' });
    await expect(name).toBeHidden(); // fixed from now on

    await page.click('#btn-add-script');
    await h.onScreen(page, 'screen-editor-info');
    await h.finishScript(page, { title: 'Drummers' });
    const code = await h.copyCode(page);
    const second = await h.openShared(page, code);
    expect(second).toMatchObject({ key: first.key, name: 'Parade' });
    expect(second.text).not.toContain('Elm Street');
});

test('a copy is a new script in the same event', async ({ page }) => {
    await h.newScript(page, { title: 'Original' });
    const first = await h.openShared(page, await h.copyCode(page));
    await h.goHome(page);
    await page.click('.draft-copy-btn');
    await expect(page.locator('.draft-card')).toHaveCount(2);
    await h.openDraft(page, 'Original (copy)');
    await h.nextToReview(page);
    const copy = await h.openShared(page, await h.copyCode(page));
    expect(copy).toMatchObject({ state: 'signed', key: first.key, revision: 1, title: 'Original (copy)' });
    expect(copy.scriptId).not.toBe(first.scriptId);
});

test('the draft list groups by event and leaves other drafts alone', async ({ page }) => {
    await h.threeScripts(page);
    await page.evaluate(() => draftManager.saveDraft({ title: 'On its own', actions: [], signing: 'on' }));
    await h.goHome(page);
    const group = page.getByRole('region', { name: 'Event: Red role' });
    await expect(group.locator('.draft-card-title')).toHaveText(['Green role', 'Blue role', 'Red role']);
    await expect(group).toContainText('3 scripts');
    await expect(page.locator('#draft-list > .draft-card .draft-card-title')).toHaveText(['On its own']);

    await group.getByRole('button', { name: 'Add a script: Red role' }).click();
    await h.onScreen(page, 'screen-editor-info');
    await expect(page.locator('#ed-description')).toHaveValue('Meet at the fountain');
});

test('choosing unsigned holds for the whole event', async ({ page }) => {
    await h.newScript(page, { title: 'One' });
    await h.unsignedBox(page).check();
    await page.click('#btn-add-script');
    await h.finishScript(page, { title: 'Two' });
    await expect(h.unsignedBox(page)).toBeChecked();
    await page.locator('#review-choices').getByLabel('The whole event: 2 scripts').check();
    expect((await h.openShared(page, await h.copyCode(page))).scripts.map(s => s.state)).toEqual(['unsigned', 'unsigned']);
    expect(await h.keysHere(page)).toHaveLength(0);

    await h.unsignedBox(page).uncheck();
    await expect.poll(async () => (await h.draftsHere(page)).map(d => d.signing)).toEqual(['on', 'on']);
});

test('a script can be taken out of its event', async ({ page }) => {
    await h.newScript(page, { title: 'Moving out' });
    const before = await h.openShared(page, await h.copyCode(page));
    await page.locator('#review-event').getByRole('button', { name: 'Event key' }).click();
    await page.click('#btn-ek-own-event');
    await page.click('#app-confirm-yes');
    await expect(page.locator('#ek-status')).toHaveText('This script is now an event of its own.');
    await page.click('#btn-ek-done');
    const after = await h.openShared(page, await h.copyCode(page));
    expect(after).toMatchObject({ state: 'signed', revision: 1 });
    expect(after.key).not.toBe(before.key);
});

test('a script taken out of its event goes out alone, though the whole event was chosen', async ({ page }) => {
    await h.threeScripts(page);
    await h.copyCode(page);
    await page.locator('#review-choices').getByLabel('The whole event: 3 scripts').check();
    await page.locator('#review-event').getByRole('button', { name: 'Event key' }).click();
    await page.click('#btn-ek-own-event');
    await page.click('#app-confirm-yes');
    await page.click('#btn-ek-done');
    await expect(page.locator('#review-choices')).toBeHidden();
    expect(await h.openShared(page, await h.copyCode(page))).toMatchObject({ kind: 'script', title: 'Green role', state: 'signed' });
});

test('an event name that cannot be used stops sharing until it is fixed', async ({ page }) => {
    await h.newScript(page, { title: 'One' });
    await page.click('#btn-add-script');
    await h.finishScript(page, { title: 'Two' });
    const field = page.locator('#review-event .ev-name-input');
    await field.fill('\u3164\u200b');
    await page.click('#btn-copy-code');
    await expect(page.locator('#share-feedback')).toContainText('Could not share this.');
    await expect(page.locator('#review-event .ev-name-error')).not.toBeEmpty();
    await expect(field).toHaveValue('\u3164\u200b');
    expect(await page.evaluate(() => window.__clips.length)).toBe(0);
    expect(await h.keysHere(page)).toHaveLength(0);
    await field.fill('Parade');
    expect(await h.openShared(page, await h.copyCode(page))).toMatchObject({ state: 'signed', name: 'Parade' });
});

test('a tab that still knew the event does not put a script back into it', async ({ page, context }) => {
    await h.newScript(page, { title: 'Moving out' });
    const before = await h.openShared(page, await h.copyCode(page));
    const other = await context.newPage();
    await h.catchShares(other);
    await h.goHome(other);
    await h.openDraft(other, 'Moving out');

    await page.locator('#review-event').getByRole('button', { name: 'Event key' }).click();
    await page.click('#btn-ek-own-event');
    await page.click('#app-confirm-yes');
    await expect(page.locator('#ek-status')).toHaveText('This script is now an event of its own.');

    await h.nextToReview(other); // saves
    const [draft] = await h.draftsHere(other);
    for (const field of ['eventId', 'eventKey', 'scriptId']) expect(draft[field], field).toBeFalsy();
    const after = await h.openShared(other, await h.copyCode(other));
    expect(after).toMatchObject({ state: 'signed', revision: 1 });
    expect(after.key).not.toBe(before.key);
});

// ─── Drafts from before scripts were signed ─────────────────────────────────

const OLD_DRAFT = {
    id: 'old-1', createdAt: '2026-03-01T10:00:00.000Z', lastModified: '2026-03-02T10:00:00.000Z',
    title: 'Made in spring', description: 'Old words', startDateTime: '2031-05-01T10:00', timezone: 'America/Chicago',
    actions: [
        { offsetSeconds: 0, action: 'Start', style: 'normal', hapticPattern: 'single', countdown: false, audioAnnounce: true },
        { offsetSeconds: 30, action: 'Jump!', style: 'alert', hapticPattern: 'triple', countdown: true, audioAnnounce: true },
    ],
    repeatUntil: '', repeatCount: 3, codaGapSeconds: null, timeWindowSeconds: 45,
    defaultMode: 'cue', leadIn: 'Stand by to', leadInAlone: false,
};

/** Put a draft in the database exactly as an older build left it. */
async function plantOldDraft(page) {
    await page.evaluate(async (draft) => {
        await draftManager.listDrafts();
        const db = await openDraftDB();
        await new Promise((resolve, reject) => {
            const tx = db.transaction(DRAFT_STORE, 'readwrite');
            tx.objectStore(DRAFT_STORE).put(draft);
            tx.oncomplete = resolve;
            tx.onabort = reject;
        });
        db.close();
    }, OLD_DRAFT);
    await h.goHome(page);
}

test('an old draft stays unsigned until it is edited, and loses nothing', async ({ page }) => {
    await plantOldDraft(page);
    await h.openDraft(page, 'Made in spring');
    await h.nextToReview(page);
    await expect(page.locator('#review-event .ev-line')).toHaveText('Not signed. This script was made before Conductor signed scripts.');
    expect(await h.openShared(page, await h.copyCode(page))).toMatchObject({ state: 'unsigned', title: 'Made in spring', steps: ['Start', 'Jump!'] });
    expect(await h.keysHere(page)).toHaveLength(0);

    const [saved] = await h.draftsHere(page);
    const { lastModified, codaGapSeconds, ...kept } = OLD_DRAFT;
    expect(saved).toMatchObject(kept);
    expect(saved.signing).toBeUndefined();

    // Its 45 seconds are in the list for this script only
    const seconds = page.locator('#ed-time-window option[value="45"]');
    await expect(seconds).toHaveCount(1);
    await h.goHome(page);
    await page.click('#btn-create');
    await h.onScreen(page, 'screen-editor-info');
    await expect(seconds).toHaveCount(0);

    await h.goHome(page);
    await h.openDraft(page, 'Made in spring');
    await page.fill('#ed-description', 'New words');
    await h.nextToReview(page);
    expect(await h.openShared(page, await h.copyCode(page))).toMatchObject({ state: 'signed', description: 'New words' });
});

test('an old draft can be signed without editing it', async ({ page }) => {
    await plantOldDraft(page);
    await h.openDraft(page, 'Made in spring');
    await h.nextToReview(page);
    await h.unsignedBox(page).uncheck();
    await expect(page.locator('#review-event .ev-line')).toContainText('Sharing signs this script.');
    expect((await h.openShared(page, await h.copyCode(page))).state).toBe('signed');
});
