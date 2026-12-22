const { test, expect } = require('@playwright/test');
const h = require('./events-helpers');

// ═════════════════════════════════════════════════════════════════════
// The event's key: it never leaves the phone unlocked, a locked backup
// carries on elsewhere, and what happens when it is lost or outlives its
// drafts. Also which event an imported draft belongs to.
// ═════════════════════════════════════════════════════════════════════

test.beforeEach(async ({ page }) => {
    await h.catchShares(page);
    await h.goHome(page);
});

/** Another phone: its own storage, on the home screen. */
async function anotherPhone(browser) {
    const context = await browser.newContext();
    const page = await context.newPage();
    await h.catchShares(page);
    await h.goHome(page);
    return page;
}

/** Save a locked backup from the review step; returns { text, name, passphrase }. */
async function saveBackup(page) {
    await page.locator('#review-event .ev-backup').click();
    await expect(page.locator('#ek-passphrase')).toHaveText(/^\w{4}-\w{4}-\w{4}-\w{4}$/, { timeout: 20000 });
    const passphrase = await page.locator('#ek-passphrase').textContent();
    const before = await page.evaluate(() => window.__shares.length);
    await page.click('#btn-ek-save-file');
    await expect.poll(() => page.evaluate(() => window.__shares.length)).toBe(before + 1);
    const file = await page.evaluate(() => window.__shares[window.__shares.length - 1].files[0]);
    await page.click('#btn-ek-done');
    return { text: file.body, name: file.name, passphrase };
}

/** Load a backup through the panel on the home screen or the review step. */
async function loadBackup(page, backup, passphrase = backup.passphrase) {
    await page.setInputFiles('#ek-file', { name: backup.name, mimeType: 'text/plain', buffer: Buffer.from(backup.text) });
    await page.fill('#ek-load-passphrase', passphrase);
    await page.click('#btn-ek-load');
}

const importDraft = (page, text) => page.setInputFiles('#event-file-input',
    { name: 'x-draft.json', mimeType: 'application/json', buffer: Buffer.from(text) });

async function exportDraft(page, title) {
    const before = await page.evaluate(() => window.__shares.length);
    await page.locator('.draft-card', { hasText: title }).locator('.draft-export-btn').click();
    await expect.poll(() => page.evaluate(() => window.__shares.length)).toBe(before + 1);
    return page.evaluate(() => window.__shares[window.__shares.length - 1].files[0].body);
}

// ─── Where the key must not be ──────────────────────────────────────────────

/** Every way the 32 secret bytes might be written down. */
function spellings(bytes) {
    const buf = Buffer.from(bytes);
    const reversed = Buffer.from([...bytes].reverse());
    const all = [];
    for (const b of [buf, reversed]) {
        const base64 = b.toString('base64');
        all.push(base64.replace(/=+$/, ''), b.toString('base64url'), b.toString('hex'), b.toString('hex').toUpperCase(),
            [...b].join(','), [...b].join(', '), [...b].join(' '), b.toString('latin1'), BigInt('0x' + b.toString('hex')).toString());
        // Inside a longer base64 string the bytes can start at any of three places
        for (const shift of [1, 2]) {
            const inner = Buffer.concat([Buffer.alloc(shift), b]).toString('base64').slice(4, 40);
            all.push(inner, inner.replace(/\+/g, '-').replace(/\//g, '_'));
        }
    }
    return all;
}

/** Which of the named texts hold the key, looking inside encoded parts too. */
function holders(texts, bytes) {
    const needles = spellings(bytes);
    const found = [];
    for (const [name, text] of Object.entries(texts)) {
        const layers = [text];
        for (const run of text.match(/[A-Za-z0-9+/_-]{40,}/g) || []) layers.push(Buffer.from(run, 'base64').toString('latin1'));
        if (layers.some(t => needles.some(n => t.includes(n)))) found.push(name);
    }
    return found;
}

test('the key is in no link, QR code, file, draft, diagnostics or error message', async ({ page }) => {
    test.setTimeout(120000);
    await page.evaluate(() => {
        window.__drawn = [];
        const render = QrCreator.render;
        QrCreator.render = (options, el) => { window.__drawn.push(options.text); return render.call(QrCreator, options, el); };
    });
    await h.threeScripts(page);
    const texts = {};
    texts.code = await h.copyCode(page);
    await page.locator('#review-choices').getByLabel('The whole event: 3 scripts').check();
    texts.wholeCode = await h.copyCode(page);
    texts.insideCodes = await page.evaluate(([a, b]) => originalText(decodeEvent(a)) + originalText(decodeEvent(b)), [texts.code, texts.wholeCode]);
    await page.click('#btn-web-share');
    await page.click('#btn-download-html');
    await expect.poll(() => page.evaluate(() => window.__shares.length), { timeout: 20000 }).toBe(2);
    await page.click('#btn-show-qr');
    await expect(page.locator('#qr-display-overlay')).toBeVisible();
    await page.click('#btn-qr-display-beam');
    await expect.poll(() => page.evaluate(() => window.__drawn.length)).toBeGreaterThan(3);
    await page.click('#btn-qr-beam-close');
    texts.qr = await page.evaluate(() => window.__drawn.join('\n'));

    texts.backup = JSON.stringify(await saveBackup(page));
    await page.locator('#review-event .ev-key').click();
    await loadBackup(page, JSON.parse(texts.backup), 'WRONG');
    await expect(page.locator('#ek-status')).toHaveText('Wrong passphrase, or the file is damaged.', { timeout: 20000 });
    texts.panel = await page.locator('#event-key-overlay').innerHTML();
    await page.click('#btn-ek-done');

    // Diagnostics, and an error that names whatever it was given
    await page.click('#btn-preview-from-editor');
    await page.click('#btn-start-practice');
    await h.onScreen(page, 'screen-practice');
    await page.evaluate(() => copyAudioDebugJson('practice'));
    texts.errors = await page.evaluate(async () => {
        const messages = [];
        const { key } = (await eventKeys.list())[0];
        const tries = [
            () => eventKeys.seal(key, '{"title":1}'), () => eventKeys.seal(key, 'x'), () => eventKeys.seal('nobody', '{}'),
            () => eventKeys.seal(key, eventToText(state.event), { scriptId: '!' }),
            () => eventKeys.importLocked('conductor-key1_AAAA', 'x'), () => eventKeys.create(''),
        ];
        for (const attempt of tries) await attempt().then(() => messages.push('no error'), e => messages.push(e.message + e.stack));
        await eventKeys.seal(key, '{"title":1}').catch(e => { Promise.reject(e); });
        await new Promise(r => setTimeout(r, 200));
        document.getElementById('js-error-banner').click();
        await new Promise(r => setTimeout(r, 200));
        return messages.join('\n');
    });
    expect(texts.errors).not.toContain('no error');
    texts.clips = await page.evaluate(() => window.__clips.join('\n'));
    expect(texts.clips).toContain('unhandledrejection');
    texts.shares = await page.evaluate(() => JSON.stringify(window.__shares));
    await h.goHome(page);
    texts.draft = await exportDraft(page, 'Green role');
    const after = await page.evaluate(async () => ({
        drafts: JSON.stringify(await draftManager.listDrafts()),
        listed: JSON.stringify(await eventKeys.list()), storage: JSON.stringify({ ...localStorage, ...sessionStorage }),
        page: document.documentElement.outerHTML,
    }));
    Object.assign(texts, after);

    const secret = await page.evaluate(async () => {
        const db = await openKeyDB();
        const all = await new Promise((resolve, reject) => {
            const req = db.transaction(EVENT_KEY_STORE).objectStore(EVENT_KEY_STORE).getAll();
            req.onsuccess = () => resolve(req.result);
            req.onerror = reject;
        });
        db.close();
        return Array.from(new Uint8Array(all[0].secret));
    });
    expect(secret).toHaveLength(32);
    // The search itself works, plainly and inside something encoded
    const buf = Buffer.from(secret);
    expect(holders({ a: 'x' + buf.toString('base64url') + 'y', b: buf.toString('hex'), c: Buffer.from('ab' + buf.toString('latin1') + 'cd', 'latin1').toString('base64') }, secret)).toEqual(['a', 'b', 'c']);

    for (const [name, text] of Object.entries(texts)) expect(text.length, name).toBeGreaterThan(name === 'storage' ? 1 : 20);
    expect(holders(texts, secret)).toEqual([]);
});

// ─── Backup ─────────────────────────────────────────────────────────────────

test('a locked backup carries on signing on another phone', async ({ page, browser }) => {
    await h.newScript(page, { title: 'Plaza Freeze' });
    const first = await h.openShared(page, await h.copyCode(page));
    const backup = await saveBackup(page);
    expect(backup.name).toBe('conductor-event-key.txt');
    await expect(page.locator('#ek-passphrase')).toHaveText(''); // shown once
    await h.goHome(page);
    const file = await exportDraft(page, 'Plaza Freeze');

    const phone = await anotherPhone(browser);
    await h.newScript(phone, { title: 'Something else' }); // so the list, and its button, is there
    await h.goHome(phone);
    await phone.click('#btn-event-keys');
    await loadBackup(phone, backup, 'AAAA-AAAA-AAAA-AAAA');
    await expect(phone.locator('#ek-status')).toHaveText('Wrong passphrase, or the file is damaged.', { timeout: 20000 });
    await phone.fill('#ek-load-passphrase', backup.passphrase.toLowerCase().replace(/-/g, ' '));
    await phone.click('#btn-ek-load');
    await expect(phone.locator('#ek-status')).toContainText('Loaded the key for “Plaza Freeze”.', { timeout: 20000 });
    await phone.click('#btn-ek-done');

    // A new script for that event, though none of its drafts is here
    await phone.getByRole('button', { name: 'Add a script: Plaza Freeze' }).click();
    await h.finishScript(phone, { title: 'Second role' });
    const second = await h.openShared(phone, await h.copyCode(phone));
    expect(second).toMatchObject({ state: 'signed', key: first.key, name: 'Plaza Freeze', title: 'Second role' });

    // And the first script, edited there: same script, a later revision
    await h.goHome(phone);
    await importDraft(phone, file);
    await h.onScreen(phone, 'screen-editor-info');
    await expect(phone.locator('#ed-event-note')).toHaveText('This script is part of “Plaza Freeze”.');
    await phone.fill('#ed-description', 'Changed on the other phone');
    await h.nextToReview(phone);
    const third = await h.openShared(phone, await h.copyCode(phone));
    expect(third).toMatchObject({ state: 'signed', key: first.key, scriptId: first.scriptId, description: 'Changed on the other phone' });
    expect(third.revision).toBeGreaterThan(first.revision);
    await phone.context().close();
});

test('"Last backup" counts only a file that was saved or handed over', async ({ page }) => {
    await h.newScript(page, { title: 'Backed up' });
    await h.copyCode(page);
    await expect(page.locator('#review-event .ev-backup-note')).toHaveText('Your browser may delete this key. Save a backup to keep the badge.');
    const last = page.locator('#ek-backed-up');
    const make = async () => {
        await page.locator('#review-event .ev-backup').click();
        await expect(page.locator('#ek-passphrase')).toHaveText(/^\w{4}-/, { timeout: 20000 });
    };
    await make(); // and close without saving
    await page.click('#btn-ek-done');
    await page.locator('#review-event .ev-key').click();
    await expect(last).toHaveText('No backup yet.');
    await page.click('#btn-ek-done');

    await page.evaluate(() => {
        window.__share = navigator.share;
        Object.defineProperty(navigator, 'share', { value: async () => { throw new DOMException('closed', 'AbortError'); }, configurable: true });
    });
    await make();
    await page.click('#btn-ek-save-file'); // the share sheet is closed again
    await expect(last).toHaveText('No backup yet.');
    await page.evaluate(() => Object.defineProperty(navigator, 'share', { value: window.__share, configurable: true }));
    await page.click('#btn-ek-save-file');
    await expect(last).toHaveText(/^Last backup: /);
});

test('after opening the other organizer\'s code, the next copy is newer than theirs', async ({ page, browser }) => {
    test.setTimeout(60000);
    await h.newScript(page, { title: 'Shared work' });
    const first = await h.openShared(page, await h.copyCode(page));
    const backup = await saveBackup(page);
    await h.goHome(page);
    const draft = await exportDraft(page, 'Shared work');

    const phone = await anotherPhone(browser);
    await phone.evaluate(({ text, passphrase }) => eventKeys.importLocked(text, passphrase), backup);
    await importDraft(phone, draft);
    await phone.fill('#ed-description', 'Theirs');
    await h.nextToReview(phone);
    const code = await h.copyCode(phone);
    const theirs = await h.openShared(phone, code);
    expect(theirs).toMatchObject({ key: first.key, scriptId: first.scriptId });
    await phone.context().close();

    await page.evaluate((c) => { location.hash = c; }, code);
    await h.onScreen(page, 'screen-preview');
    await h.goHome(page);
    await h.openDraft(page, 'Shared work');
    await page.fill('#ed-description', 'Mine, later');
    await h.nextToReview(page);
    expect((await h.openShared(page, await h.copyCode(page))).revision).toBe(theirs.revision + 1);
});

test('Import Event File takes a locked backup too, on a phone that has nothing yet', async ({ page, browser }) => {
    await h.newScript(page, { title: 'Straight in' });
    const first = await h.openShared(page, await h.copyCode(page));
    const backup = await saveBackup(page);

    const phone = await anotherPhone(browser);
    await phone.setInputFiles('#event-file-input',
        { name: backup.name, mimeType: 'text/plain', buffer: Buffer.from('\n' + backup.text + '\n') });
    await expect(phone.locator('#event-key-overlay')).toBeVisible();
    await expect(phone.locator('#ek-load-passphrase')).toBeFocused();
    await expect(phone.locator('#input-error')).toBeEmpty();
    await phone.keyboard.type(backup.passphrase);
    await phone.click('#btn-ek-load');
    await expect(phone.locator('#ek-status')).toContainText('Loaded the key for “Straight in”.', { timeout: 20000 });
    expect((await h.keysHere(phone)).map(k => k.key)).toEqual([first.key]);
    await phone.click('#btn-ek-done');
    await expect(phone.getByRole('region', { name: 'Event: Straight in' })).toBeVisible();
    await phone.context().close();
});

// ─── A key that is lost, kept or left behind ────────────────────────────────

test('deleting the last draft keeps the key, which stays in the list', async ({ page }) => {
    await h.newScript(page, { title: 'Last one' });
    const first = await h.openShared(page, await h.copyCode(page));
    await h.goHome(page);
    await page.click('.draft-delete-btn');
    await expect(page.locator('#app-confirm-msg')).toContainText('The key for “Last one” stays on this phone until');
    await page.click('#app-confirm-yes');
    await expect(page.locator('.draft-card')).toHaveCount(0);

    const group = page.getByRole('region', { name: 'Event: Last one' });
    await expect(group).toContainText('No scripts on this phone');
    await page.click('#btn-event-keys');
    await expect(page.locator('#ek-list button')).toHaveText(['Last one']);
    await page.click('#btn-ek-done');
    await group.getByRole('button', { name: 'Add a script: Last one' }).click();
    await h.finishScript(page, { title: 'Next one' });
    expect(await h.openShared(page, await h.copyCode(page))).toMatchObject({ key: first.key, name: 'Last one', title: 'Next one' });
});

test('a lost key is said before a new badge is made', async ({ page }) => {
    await h.newScript(page, { title: 'Lost it' });
    const first = await h.openShared(page, await h.copyCode(page));
    await page.evaluate((key) => eventKeys.remove(key), first.key);
    await page.click('#btn-copy-code');
    await expect(page.locator('#app-confirm-msg')).toContainText('This phone no longer holds the key for “Lost it”.');
    await page.click('#app-confirm-no');
    await expect(page.locator('#review-event .ev-line')).toHaveText('The key for this event is no longer on this phone. Sharing makes a new key and a new badge.');
    expect(await h.keysHere(page)).toHaveLength(0);

    await page.click('#btn-copy-code');
    await page.click('#app-confirm-yes');
    await expect.poll(() => page.evaluate(() => window.__clips.length)).toBe(2);
    const second = await h.openShared(page, await page.evaluate(() => window.__clips[1]));
    expect(second).toMatchObject({ state: 'signed', name: 'Lost it', revision: 1 });
    expect(second.key).not.toBe(first.key);
    expect(second.scriptId).not.toBe(first.scriptId); // nothing ties it to the old event
});

test('going back after "Make a new badge" keeps the old badge within reach', async ({ page }) => {
    await h.newScript(page, { title: 'Long ago', minutes: -120 });
    await page.click('#btn-copy-code');
    await page.click('#app-confirm-yes');
    await expect.poll(() => page.evaluate(() => window.__clips.length)).toBe(1);
    const first = await h.openShared(page, await page.evaluate(() => window.__clips[0]));
    const backup = await saveBackup(page);
    await page.evaluate((key) => { pastStartsAllowed.clear(); return eventKeys.remove(key); }, first.key);

    await page.click('#btn-copy-code');
    await expect(page.locator('#app-confirm-msg')).toContainText('This phone no longer holds the key');
    await page.click('#app-confirm-yes');
    await expect(page.locator('#app-confirm-msg')).toContainText('which has already passed');
    await page.click('#app-confirm-no');
    await expect(page.locator('#app-confirm')).toBeHidden();
    expect(await h.keysHere(page)).toHaveLength(0);
    expect((await h.draftsHere(page))[0]).toMatchObject({ eventKey: first.key, scriptId: first.scriptId });

    await page.locator('#review-event .ev-key').click();
    await loadBackup(page, backup);
    await expect(page.locator('#ek-status')).toContainText('Loaded the key', { timeout: 20000 });
    await page.click('#btn-ek-done');
    await page.click('#btn-copy-code');
    await page.click('#app-confirm-yes'); // the start time only
    await expect.poll(() => page.evaluate(() => window.__clips.length)).toBe(2);
    expect(await h.openShared(page, await page.evaluate(() => window.__clips[1]))).toMatchObject({ key: first.key, scriptId: first.scriptId });
});

test('a key the script cannot be tied to is not used, and nothing goes out', async ({ page }) => {
    await h.newScript(page, { title: 'Full phone' });
    await page.evaluate(() => {
        window.__update = draftManager.updateDrafts;
        draftManager.updateDrafts = async () => { throw new DOMException('full', 'QuotaExceededError'); };
    });
    await page.click('#btn-copy-code');
    await expect(page.locator('#share-feedback')).toContainText('nothing was sent');
    expect(await page.evaluate(() => window.__clips.length)).toBe(0);
    expect(await h.keysHere(page)).toHaveLength(0);

    await page.evaluate(() => { draftManager.updateDrafts = window.__update; });
    expect((await h.openShared(page, await h.copyCode(page))).state).toBe('signed');
    expect(await h.keysHere(page)).toHaveLength(1);
});

test('a key can be kept longer, and deleted', async ({ page }) => {
    await h.newScript(page, { title: 'Yearly' });
    await h.copyCode(page);
    await page.locator('#review-event .ev-key').click();
    await expect(page.locator('#ek-expiry')).toContainText('This key is deleted from this phone on');
    await page.getByLabel('Keep this key longer').check();
    await expect(page.locator('#ek-expiry')).toHaveText('This key stays until you delete it.');
    expect((await h.keysHere(page))[0]).toMatchObject({ keep: true, expiresAt: null });

    await page.click('#btn-ek-delete');
    await expect(page.locator('#app-confirm-msg')).toContainText('The event’s drafts stay on this phone');
    await page.click('#app-confirm-no');
    expect(await h.keysHere(page)).toHaveLength(1);
    await page.click('#btn-ek-delete');
    await page.click('#app-confirm-yes');
    await expect(page.locator('#ek-status')).toHaveText('The key is deleted from this phone.');
    expect(await h.keysHere(page)).toHaveLength(0);
});

// ─── Imported drafts ────────────────────────────────────────────────────────

test('an imported draft without its key starts a new event, and says so', async ({ page, browser }) => {
    await h.newScript(page, { title: 'Travelling' });
    const first = await h.openShared(page, await h.copyCode(page));
    await h.goHome(page);
    const file = await exportDraft(page, 'Travelling');
    expect(JSON.parse(file)).not.toHaveProperty('eventId');

    const phone = await anotherPhone(browser);
    await importDraft(phone, file);
    await h.onScreen(phone, 'screen-editor-info');
    await expect(phone.locator('#ed-event-note')).toContainText('whose key is not on this phone');
    const [saved] = await h.draftsHere(phone);
    expect(saved.title).toBe('Travelling');
    for (const field of ['eventKey', 'scriptId', 'claims']) expect(saved[field], field).toBeFalsy();
    await h.nextToReview(phone);
    const again = await h.openShared(phone, await h.copyCode(phone));
    expect(again.state).toBe('signed');
    expect(again.key).not.toBe(first.key);
    await phone.context().close();
});

test('an expired key goes when the page is looked at again, not only at the next start', async ({ page }) => {
    await h.newScript(page, { title: 'Left open' });
    await h.copyCode(page);
    // The records as stored: list() leaves expired ones out by itself
    const stored = () => page.evaluate(async () => {
        const db = await openKeyDB();
        const rows = await new Promise(r => { const q = db.transaction('keys').objectStore('keys').getAll(); q.onsuccess = () => r(q.result); });
        db.close();
        return rows.length;
    });
    const look = () => page.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); });
    await look();
    await page.waitForTimeout(200);
    expect(await stored()).toBe(1);
    await page.evaluate(() => { const real = Date.now; Date.now = () => real() + 9 * 86400000; });
    expect(await stored()).toBe(1);
    await look();
    await expect.poll(stored).toBe(0);
});

test('a draft with an unknown signing setting counts as one from before signing', async ({ page }) => {
    await importDraft(page, JSON.stringify({
        title: 'Odd one', startDateTime: h.localTime(60), timezone: 'UTC', signing: 'yes', actions: [{ offsetSeconds: 0, action: 'Go' }],
    }));
    await h.onScreen(page, 'screen-editor-info');
    await h.nextToReview(page);
    await expect(page.locator('#review-event .ev-line')).toHaveText('Not signed. This script was made before Conductor signed scripts.');
    await expect(h.unsignedBox(page)).toBeChecked();
    await h.unsignedBox(page).uncheck();
    await expect(page.locator('#review-event .ev-line')).toContainText('Sharing signs this script.');
});

test('a draft imported beside its original becomes a separate script', async ({ page }) => {
    await h.newScript(page, { title: 'Twice' });
    const first = await h.openShared(page, await h.copyCode(page));
    await h.goHome(page);
    const file = await exportDraft(page, 'Twice');
    await importDraft(page, file);
    await h.onScreen(page, 'screen-editor-info');
    await expect(page.locator('#ed-event-note')).toContainText('so this is a separate script');
    await h.nextToReview(page);
    const second = await h.openShared(page, await h.copyCode(page));
    expect(second.key).toBe(first.key);
    expect(second.scriptId).not.toBe(first.scriptId);
});

test('a draft file cannot use up a script\'s revision numbers', async ({ page }) => {
    await h.newScript(page, { title: 'Counted' });
    const first = await h.openShared(page, await h.copyCode(page));
    await h.goHome(page);
    const file = JSON.parse(await exportDraft(page, 'Counted'));
    await page.click('.draft-delete-btn');
    await page.click('#app-confirm-yes');
    await expect(page.locator('.draft-card')).toHaveCount(0);
    await importDraft(page, JSON.stringify({ ...file, description: 'x', revision: 999999 }));
    await h.onScreen(page, 'screen-editor-info');
    await h.nextToReview(page);
    expect(await h.openShared(page, await h.copyCode(page))).toMatchObject({ scriptId: first.scriptId, revision: 2 });
});
