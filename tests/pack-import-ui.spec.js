const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { text, manifestOf, packOf } = require('./pack-zip');

// ═════════════════════════════════════════════════════════════════════
// Bringing a pack in: one path for the file picker, the home-screen button
// and a beam. Replacing an installed pack asks first; the hosted "Update
// voices" button does not. Also: keeping recordings and drafts (storage
// line, the one-time copy offer, draft files) and pasted event links.
// ═════════════════════════════════════════════════════════════════════

test.use({ serviceWorkers: 'block' });

const DEMO = fs.readFileSync(path.join(__dirname, '../docs/packs/demo-the-stillness.zip'));
/** A short silent WAV, so the cue decodes. */
const WAV = (() => {
    const b = Buffer.alloc(44 + 1600);
    b.write('RIFF', 0); b.writeUInt32LE(36 + 1600, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16);
    b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(8000, 24); b.writeUInt32LE(16000, 28);
    b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(1600, 40);
    return b;
})();
const zipFile = (extra, wav = WAV) => ({
    name: 'p.zip', mimeType: 'application/zip',
    buffer: Buffer.from(packOf(manifestOf({ cues: { a: 'a.wav' }, ...extra }), { name: 'a.wav', data: wav }), 'base64'),
});

const confirmBox = (page) => page.locator('#app-confirm');
const status = (page) => page.locator('#import-status');
const stored = (page) => page.evaluate(async () => {
    const m = (await packManager.listPacks()).find(p => p.id === 'probe');
    return m && { version: m.version, bytes: (await packManager.getCueAudioData('probe', 'a')).byteLength };
});

async function openPacks(page) {
    await page.goto('/');
    await page.click('#btn-manage-packs');
    await expect(page.locator('#screen-packs')).toHaveClass(/active/);
}

test('replacing an installed pack asks first, and Keep existing changes nothing', async ({ page }) => {
    await openPacks(page);
    await page.setInputFiles('#pack-file-input', zipFile());
    await expect(status(page)).toContainText('Imported "Probe" (1 cue');
    await expect(confirmBox(page)).toBeHidden();
    const before = await stored(page);

    const newer = zipFile({ name: 'Other', version: '9.0.0', cues: { a: 'a.wav', b: 'a.wav' } }, Buffer.concat([WAV, Buffer.alloc(10)]));
    await page.setInputFiles('#pack-file-input', newer);
    await expect(page.locator('#app-confirm-msg')).toContainText('Replace "Probe" (1 cue) with "Other" (2 cues)?');
    await page.click('#app-confirm-no');
    await expect(status(page)).toHaveText('Kept the installed copy.');
    expect(await stored(page)).toEqual(before);

    await page.setInputFiles('#pack-file-input', newer);
    await page.click('#app-confirm-yes');
    await expect(status(page)).toContainText('Updated "Other"');
    expect((await stored(page)).version).toBe('9.0.0');
});

test('a copy of my own voice pack warns that my recordings go', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('conductor-voice-pack-id', 'voice-mine'));
    await openPacks(page);
    const mine = (cues) => zipFile({ id: 'voice-mine', name: 'My Voice', cues });
    await page.setInputFiles('#pack-file-input', mine({ wave: 'a.wav', bow: 'a.wav' }));
    await expect(status(page)).toContainText('Imported');
    const cues = () => page.evaluate(() => packManager.getCueList('voice-mine'));

    await page.setInputFiles('#pack-file-input', mine({ old: 'a.wav' }));
    await expect(page.locator('#app-confirm-msg')).toContainText('deletes your recordings on this phone (2 cues)');
    await page.click('#app-confirm-no');
    await expect(status(page)).toHaveText('Kept the installed copy.');
    expect(await cues()).toEqual(['wave', 'bow']);
});

test('Enter in the replace question keeps the recordings', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('conductor-voice-pack-id', 'probe'));
    await openPacks(page);
    await page.setInputFiles('#pack-file-input', zipFile());
    await expect(status(page)).toContainText('Imported');
    const before = await stored(page);
    await page.setInputFiles('#pack-file-input', zipFile({ version: '2.0.0' }));
    await expect(confirmBox(page)).toBeVisible();
    await expect(page.locator('#app-confirm-no')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(status(page)).toHaveText('Kept the installed copy.');
    expect(await stored(page)).toEqual(before);
});

test('an update that lacks its audio is refused without asking, and says which sounds', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('conductor-voice-pack-id', 'probe'));
    await openPacks(page);
    await page.setInputFiles('#pack-file-input', zipFile());
    await expect(status(page)).toContainText('Imported');
    const before = await stored(page);
    await page.evaluate(() => { window.asked = 0; const ask = askConfirm; askConfirm = (...a) => { window.asked++; return ask(...a); }; });
    await page.setInputFiles('#pack-file-input', zipFile({ version: '2.0.0', cues: { a: 'a.wav', b: 'gone.wav' } }));
    await expect(status(page)).toHaveClass(/error/);
    await expect(status(page)).toHaveText('Kept the installed copy. This "Probe" has no audio for 1 of its 2 sounds: b.');
    expect(await page.evaluate(() => window.asked)).toBe(0);
    expect(await stored(page)).toEqual(before);
    await expect(page.locator('.pack-card')).toHaveCount(1);
});

test('a recording too long for memory is called that, never missing', async ({ page }) => {
    // Every sound decodes to 440 MB, over the limit for all of them together
    await page.addInitScript(() => {
        AudioContext.prototype.decodeAudioData = async () => ({ length: 110 * 1024 * 1024, numberOfChannels: 1, duration: 1 });
    });
    await openPacks(page);
    await page.setInputFiles('#pack-file-input', zipFile());
    await expect(status(page)).toHaveClass(/warning/);
    await expect(status(page)).toContainText('more audio than a phone can keep in memory at once: 0 of 1 cues fit');
    const r = await page.evaluate(async () => {
        const at = (s) => new Date(Date.now() + 600000 + s * 1000).toISOString();
        const evt = state.event = embeddedEventToEvent({
            title: 'Long', startTime: at(0), timezone: 'UTC',
            timeline: [createTimelineAction({ time: at(0), action: 'Music', pack: 'probe', cue: 'a' })],
        });
        const coverage = await collectCueCoverage(evt);
        const row = (await runPreflight(evt)).find(x => /recording/.test(x.label));
        transitionTo('preview');
        return { coverage, row };
    });
    expect(r.coverage).toEqual({ total: 1, ready: 0, missing: 1, tooLong: 1 });
    expect(r.row.label).toBe('1 of 1 recordings too long');
    expect(r.row.detail).toContain('1 recording is too long to keep in this phone’s memory');
    expect(r.row.detail).not.toContain('install the voice pack');

    await page.click('#btn-start-practice');
    await expect(page.locator('#practice-banner')).toContainText('1 recording is too long to keep in this phone’s memory');
    await expect(page.locator('#practice-banner')).not.toContainText('on this phone yet');
    await expect(page.locator('#audio-debug-practice')).toContainText('1 recording too long');
});

test('one recording missing and one too long are each named', async ({ page }) => {
    await page.goto('/');
    const text = await page.evaluate(() => missingCueBannerText([
        { packId: 'p', cueId: 'a' }, { packId: 'p', cueId: 'a' },
        { packId: 'p', cueId: 'b', tooLong: true }, { packId: 'p', cueId: 'c', tooLong: true }]));
    expect(text).toBe('1 recording isn’t on this phone yet, and 2 recordings are too long to keep in this phone’s memory, ' +
        'so the built-in robot voice will read those steps instead.');
});

test('an event with odd step values does not turn a stored pack into an error', async ({ page }) => {
    await openPacks(page);
    const step = (extra) => ({ pack: 'probe', cue: 'zz', time: '2026-01-01T00:00:00Z', ...extra });
    const zip = packOf(manifestOf({ cues: { a: 'a.wav' }, events: [{ file: 'e.json', name: 'E' }] }), { name: 'a.wav', data: WAV },
        { name: 'e.json', data: text({ title: 'E', startTime: '2026-01-01T00:00:00Z', timeline: [
            step({ action: { toString: 1 } }), step({ action: 'A'.repeat(100000) }), step({ time: { toString: 1, valueOf: 1 } })] }) });
    await page.setInputFiles('#pack-file-input', { name: 'p.zip', mimeType: 'application/zip', buffer: Buffer.from(zip, 'base64') });
    await expect(status(page)).toHaveClass(/warning/);
    await expect(status(page)).toContainText('3 actions');
    expect((await status(page).textContent()).length).toBeLessThan(500);
});

test('missing audio and unreadable events are named, never "all covered"', async ({ page }) => {
    await openPacks(page);
    const zip = packOf(manifestOf({ cues: { a: 'a.wav', gone: 'gone.wav' }, events: [{ file: 'e.json', name: 'E' }, { file: 'x', name: 'Broken' }] }),
        { name: 'a.wav', data: WAV },
        { name: 'e.json', data: text({ title: 'E', startTime: '2026-01-01T00:00:00Z', timeline: [{ time: '2026-01-01T00:00:00Z', action: 'Go', pack: 'probe', cue: 'a' }] }) });
    await page.setInputFiles('#pack-file-input', { name: 'p.zip', mimeType: 'application/zip', buffer: Buffer.from(zip, 'base64') });
    await expect(status(page)).toHaveClass(/warning/);
    await expect(status(page)).toContainText('1 cue has no audio file in this pack:');
    await expect(status(page)).toContainText('gone');
    await expect(status(page)).toContainText('Broken');
    await expect(status(page)).not.toContainText('actions covered');
});

test('the home-screen button gives the same summary as the Packs screen', async ({ page }) => {
    const step = (cue) => ({ time: '2026-01-01T00:00:00Z', action: 'Go', pack: 'probe', cue });
    const zip = {
        ...zipFile(),
        buffer: Buffer.from(packOf(manifestOf({ cues: { a: 'a.wav' }, events: [{ file: 'e.json', name: 'E' }] }),
            { name: 'a.wav', data: WAV },
            { name: 'e.json', data: text({ title: 'E', startTime: '2026-01-01T00:00:00Z', timeline: [step('a'), step('gone')] }) }), 'base64'),
    };
    await page.goto('/');
    await page.setInputFiles('#pack-file-input-quick', zip);
    const quick = page.locator('#import-status-quick');
    await expect(quick).toHaveClass(/warning/);
    await expect(quick).toContainText('1 events');
    const quickText = await quick.textContent();

    await page.evaluate(() => packManager.deletePack('probe'));
    await page.click('#btn-manage-packs');
    await page.setInputFiles('#pack-file-input', zip);
    await expect(status(page)).toHaveClass(/warning/);
    expect(await status(page).textContent()).toBe(quickText);
});

test('a beamed pack that is installed already asks too', async ({ page }) => {
    await openPacks(page);
    await page.setInputFiles('#pack-file-input', zipFile());
    await expect(status(page)).toContainText('Imported');
    await page.evaluate(async (bytes) => {
        const enc = createBeamEncoder(new Uint8Array(bytes), { payloadType: 'pack' });
        for (let s = 0; s < enc.k; s++) handleBeamFrame(enc.frameAt(s));
    }, [...zipFile({ version: '2.0.0' }).buffer]);
    await expect(confirmBox(page)).toBeVisible();
    await page.click('#app-confirm-no');
    await expect(status(page)).toHaveText('Kept the installed copy.');
    expect((await stored(page)).version).toBe('1.0.0');
});

test('Update voices from beside the app never asks', async ({ page }) => {
    await page.goto('/');
    const r = await page.evaluate(async (b64) => {
        const buf = Uint8Array.from(atob(b64), c => c.charCodeAt(0)).buffer;
        await packManager.importPack(buf);
        createDemoEvent();
        transitionTo('preview');
        let asked = 0;
        askConfirm = async () => { asked++; return false; };
        const btn = document.createElement('button');
        await installHostedPack(btn, 'demo-the-stillness');
        return { asked, text: btn.textContent };
    }, DEMO.toString('base64'));
    expect(r).toEqual({ asked: 0, text: 'Installing…' }); // no error text replaced it
});

test('packs cannot change during a live event', async ({ page }) => {
    await openPacks(page);
    const file = zipFile();
    await page.evaluate(async (bytes) => {
        state.mode = 'live';
        await importPackFromFile(new File([new Uint8Array(bytes)], 'p.zip'));
        state.mode = 'packs';
    }, [...file.buffer]);
    await expect(status(page)).toHaveText('Finish the live event before changing packs.');
    expect(await stored(page)).toBeUndefined();
});

test('an event that starts while a pack unpacks stops the import', async ({ page }) => {
    await openPacks(page);
    await page.evaluate(async (bytes) => {
        const real = packManager.importPackWithValidation;
        packManager.importPackWithValidation = (...args) => { state.mode = 'live'; return real(...args); };
        await importPackFromFile(new File([new Uint8Array(bytes)], 'p.zip'));
        state.mode = 'packs';
    }, [...zipFile().buffer]);
    await expect(status(page)).toHaveText('Finish the live event before changing packs.');
    expect(await stored(page)).toBeUndefined();
});

test('a rejected pack leaves its message up and the list right', async ({ page }) => {
    await openPacks(page);
    await page.setInputFiles('#pack-file-input', zipFile({ events: 5 }));
    await expect(status(page)).toHaveClass(/error/);
    await expect(status(page)).toContainText('"events" must be a list');
    await expect(page.locator('.pack-card')).toHaveCount(0);
    const big = await page.evaluate(async () => {
        await importPackFromFile({ size: 200 * 1024 * 1024, arrayBuffer: () => { throw new Error('was read'); } });
        return document.getElementById('import-status').textContent;
    });
    expect(big).toContain('too large');
});

// ─── Beam receiver ───────────────────────────────────────────────────

test('beam: too big says so and stays said; an exception never escapes', async ({ page }) => {
    await page.goto('/');
    const r = await page.evaluate(() => {
        const status = () => document.getElementById('qr-scan-status').textContent;
        const enc = createBeamEncoder(new Uint8Array(6 * 1024 * 1024), { payloadType: 'pack' });
        for (let s = 0; s < enc.k + 3; s++) handleBeamFrame(enc.frameAt(s));
        const big = status();

        state.beamDecoder = { addFrame() { throw new Error('boom'); } };
        handleBeamFrame(enc.frameAt(0)); // must not throw: the scanner would stop
        return { big, after: status(), fresh: state.beamDecoder.getProgress().received };
    });
    expect(r.big).toContain('too big for this app version');
    expect(r.after).toContain('Transfer failed — restarting');
    expect(r.fresh).toBe(0);
});

// ─── Keeping recordings and drafts ───────────────────────────────────

/** Replace navigator.storage before the app loads. */
const stubStorage = (page, kind) => page.addInitScript((k) => {
    window.__persistCalls = 0;
    const storage = k === 'missing' ? undefined : {
        persisted: async () => false,
        persist: async () => { window.__persistCalls++; return true; },
    };
    Object.defineProperty(navigator, 'storage', { value: storage, configurable: true });
}, kind);

test('storage is asked for once there is something to keep, not before', async ({ page }) => {
    await stubStorage(page, 'ok');
    await openPacks(page);
    await expect(page.locator('#storage-status')).toContainText('not guaranteed');
    expect(await page.evaluate(() => window.__persistCalls)).toBe(0);
    await page.evaluate(() => draftManager.saveDraft({ title: 'Keep me', actions: [] }));
    await page.reload();
    await expect.poll(() => page.evaluate(() => window.__persistCalls)).toBe(1);
});

test('a browser that cannot say is never called safe', async ({ page }) => {
    await stubStorage(page, 'missing');
    await openPacks(page);
    await expect(page.locator('#storage-status')).toContainText('does not say');
    await expect(page.locator('#storage-status')).not.toContainText('has agreed');
});

test('the offer to save a copy of recordings comes once', async ({ page }) => {
    await stubStorage(page, 'ok');
    await page.goto('/');
    await page.evaluate(() => { window.__shared = 0; shareVoicePackZip = async () => { window.__shared++; }; protectRecordings(); });
    await expect(page.locator('#app-confirm-msg')).toContainText('Save a copy of your voice pack');
    await page.click('#app-confirm-yes');
    await expect.poll(() => page.evaluate(() => window.__shared)).toBe(1);
    expect(await page.evaluate(() => window.__persistCalls)).toBe(1);
    await page.evaluate(() => protectRecordings());
    await expect(confirmBox(page)).toBeHidden();
});

test('a draft exports to a file, and importing it makes a second draft', async ({ page }) => {
    await page.addInitScript(() => { navigator.canShare = undefined; }); // download path
    await page.goto('/');
    await page.evaluate(async () => {
        await draftManager.saveDraft({
            title: 'My Plan', startDateTime: '2030-01-01T12:00', timezone: 'UTC',
            actions: [{ offsetSeconds: 0, action: 'One' }, { offsetSeconds: 20, action: 'Two' }],
        });
        await renderDraftList();
    });
    const download = page.waitForEvent('download');
    await page.click('.draft-export-btn');
    const file = await download;
    expect(file.suggestedFilename()).toBe('My-Plan-draft.json');
    const json = fs.readFileSync(await file.path());
    expect(JSON.parse(json).title).toBe('My Plan');
    expect(JSON.parse(json).actions).toHaveLength(2);

    await page.setInputFiles('#event-file-input', { name: 'My-Plan-draft.json', mimeType: 'application/json', buffer: json });
    await expect(page.locator('#screen-editor-info')).toHaveClass(/active/);
    await expect(page.locator('#ed-title')).toHaveValue('My Plan');
    expect(await page.evaluate(async () => (await draftManager.listDrafts()).length)).toBe(2);
});

// ─── Pasted links ────────────────────────────────────────────────────

test('a full event link pasted into the box opens the event', async ({ page }) => {
    await page.goto('/');
    const code = await page.evaluate(() => encodeEvent(embeddedEventToEvent({
        title: 'From a link', startTime: new Date(Date.now() + 600000).toISOString(), timezone: 'UTC',
        timeline: [createTimelineAction({ time: new Date(Date.now() + 600000).toISOString(), action: 'Begin' })],
    })));
    await page.fill('#input-paste', '  https://example.com/conductor/#' + code + '\n');
    await page.click('#btn-load');
    await expect(page.locator('#screen-preview')).toHaveClass(/active/);
    await expect(page.locator('#preview-title')).toHaveText('From a link');
});

test('codeFromLink takes only a lone link apart', async ({ page }) => {
    await page.goto('/');
    const r = await page.evaluate(() => [
        'https://a.example/x/#v1_abc', 'HTTP://a.example#v1e_abc', 'https://a.example/?q=1#v1f_abc', 'file:///x/conductor.html#v1_abc',
        'v1_abc', 'https://a.example/', 'Title: Party #5', 'https://a.example/ 0:30 Wave #5',
    ].map(codeFromLink));
    expect(r).toEqual(['v1_abc', 'v1e_abc', 'v1f_abc', 'v1_abc',
        'v1_abc', 'https://a.example/', 'Title: Party #5', 'https://a.example/ 0:30 Wave #5']);
});

test('a pasted locked link asks for its password', async ({ page }) => {
    await page.goto('/');
    await page.fill('#input-paste', 'https://example.com/#v1f_' + 'A'.repeat(80));
    await page.click('#btn-load');
    await expect(page.locator('#password-overlay')).toBeVisible();
});
