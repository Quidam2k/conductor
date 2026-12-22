const { test, expect } = require('@playwright/test');

// Mute real TTS in all tests -- headless chromium/firefox route speechSynthesis to
// the OS voice engine, which plays audibly on the dev machine. The replacement
// keeps feature detection truthy; tests needing their own stub redefine it
// (property stays configurable).
test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
        if (!window.speechSynthesis) return;
        const mute = {
            speaking: false, pending: false, paused: false,
            speak() {}, cancel() {}, pause() {}, resume() {},
            getVoices() { return []; },
            addEventListener() {}, removeEventListener() {},
            onvoiceschanged: null,
        };
        try {
            Object.defineProperty(window, 'speechSynthesis', { value: mute, configurable: true });
        } catch (e) { /* keep real TTS if the platform refuses the redefine */ }
    });
});

// ═════════════════════════════════════════════════════════════════════
// Voice Recording Integration Tests (v47) — chromium only
//
// Drives the R2 editor UI end-to-end with getUserMedia/MediaRecorder
// stubbed via addInitScript. The fake recorder emits a REAL synthesized
// WAV (0.5s 440Hz sine, PCM16 mono 24kHz), so the blob flows through the
// genuine processRecording pipeline: decodeAudioData → trimSilence →
// OfflineAudioContext resample → encodeAudioBufferToWav.
// Recording-module mechanics are unit-tested in test-voicerecorder.html.
// ═════════════════════════════════════════════════════════════════════

async function waitForScreen(page, screenId) {
    await expect(page.locator(`#${screenId}`)).toHaveClass(/active/, { timeout: 5000 });
}

/**
 * Install media stubs. MUST run as an init script (before app scripts).
 * navigator.mediaDevices is a getter-only accessor on Navigator.prototype,
 * so plain assignment silently no-ops — Object.defineProperty is required.
 */
async function addMediaStub(page, { deny = false } = {}) {
    await page.addInitScript((shouldDeny) => {
        // The one-time "save a copy" offer has its own spec (pack-import-ui)
        localStorage.setItem('conductor-voice-copy-offered', '1');
        function buildTestWav() {
            const sampleRate = 24000;
            const samples = Math.floor(sampleRate * 0.5);
            const buf = new ArrayBuffer(44 + samples * 2);
            const v = new DataView(buf);
            v.setUint32(0, 0x46464952, true);              // "RIFF"
            v.setUint32(4, 36 + samples * 2, true);
            v.setUint32(8, 0x45564157, true);              // "WAVE"
            v.setUint32(12, 0x20746d66, true);             // "fmt "
            v.setUint32(16, 16, true);
            v.setUint16(20, 1, true);                      // PCM
            v.setUint16(22, 1, true);                      // mono
            v.setUint32(24, sampleRate, true);
            v.setUint32(28, sampleRate * 2, true);
            v.setUint16(32, 2, true);
            v.setUint16(34, 16, true);
            v.setUint32(36, 0x61746164, true);             // "data"
            v.setUint32(40, samples * 2, true);
            for (let i = 0; i < samples; i++) {
                const s = Math.sin(2 * Math.PI * 440 * i / sampleRate) * 30000;
                v.setInt16(44 + i * 2, Math.round(s), true);
            }
            return buf;
        }
        const wavBytes = buildTestWav();

        Object.defineProperty(navigator, 'mediaDevices', {
            configurable: true,
            value: {
                getUserMedia: async () => {
                    if (shouldDeny) {
                        throw new DOMException('Permission denied', 'NotAllowedError');
                    }
                    return {
                        getTracks: () => [{ stop() {} }],
                        getAudioTracks: () => [{ stop() {} }],
                    };
                },
            },
        });

        window.MediaRecorder = class MediaRecorder {
            constructor(stream, options) {
                this.stream = stream;
                this.mimeType = (options && options.mimeType) || 'audio/webm';
                this.state = 'inactive';
                this.ondataavailable = null;
                this.onstop = null;
                this.onerror = null;
            }
            static isTypeSupported() { return true; }
            start() { this.state = 'recording'; }
            stop() {
                this.state = 'inactive';
                // Handlers are assigned before stop() is called (voiceRecorder.js),
                // but defer to a tick to mimic the real event loop ordering.
                setTimeout(() => {
                    if (this.ondataavailable) {
                        this.ondataavailable({ data: new Blob([wavBytes], { type: this.mimeType }) });
                    }
                    if (this.onstop) this.onstop();
                }, 0);
            }
        };
    }, deny);
}

/** Editor: create a new event (title only; optional start datetime) → Step 2. */
async function createEventToTimeline(page, title, startInMs = null) {
    await page.goto('/');
    await waitForScreen(page, 'screen-input');
    await page.click('#btn-create');
    await waitForScreen(page, 'screen-editor-info');
    await page.fill('#ed-title', title);
    if (startInMs !== null) {
        const d = new Date(Date.now() + startInMs);
        d.setSeconds(0, 0);
        const pad = (n) => String(n).padStart(2, '0');
        const val = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
        await page.fill('#ed-datetime', val);
    }
    await page.click('#btn-ed-next1');
    await waitForScreen(page, 'screen-editor-timeline');
}

/** Editor Step 2: add an action with the given text and save it. */
async function addSavedAction(page, text) {
    await page.click('#btn-add-action');
    const form = page.locator('.ed-action-edit').last();
    await form.locator('.ed-action-text').fill(text);
    await form.locator('.ed-btn-save').click();
    await expect(page.locator('.ed-action-edit')).toHaveCount(0);
}

/** Reopen a saved action's edit form and drive record → stop → use. */
async function recordCueForCard(page, cardIndex) {
    const card = page.locator('.ed-action-card').nth(cardIndex);
    await card.locator('.ed-btn-edit').click();
    const section = card.locator('.ed-recording-section[data-cue-kind="main"]');
    await expect(section).toHaveClass(/idle/);

    await section.locator('.ed-btn-record').click();
    await expect(section).toHaveClass(/recording/);

    await section.locator('.ed-btn-stop-record').click();
    await expect(section).toHaveClass(/preview/, { timeout: 10000 });
    await expect(section.locator('.ed-preview-audio')).toHaveAttribute('src', /^blob:/);

    // "Use" runs the full decode → trim → resample → WAV-encode → IDB save chain.
    await section.locator('.ed-btn-use-recording').click();
    await expect(section.locator('.ed-recording-section-title')).toContainText('Recorded', { timeout: 15000 });
}

/** Drive the standalone prep-lead card through record → stop → use. */
async function recordPrepLead(page) {
    const section = page.locator('.ed-prep-lead-card .ed-recording-section');
    await expect(section).toHaveClass(/idle/);
    await section.locator('.ed-btn-record').click();
    await expect(section).toHaveClass(/recording/);
    await section.locator('.ed-btn-stop-record').click();
    await expect(section).toHaveClass(/preview/, { timeout: 10000 });
    await section.locator('.ed-btn-use-recording').click();
    await expect(section).toHaveClass(/recorded/, { timeout: 15000 });
}

// ─────────────────────────────────────────────────────────────────────
// 1. Per-action record flow, entirely through the UI
// ─────────────────────────────────────────────────────────────────────
test('voice recording: per-action record flow through the UI', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Voice recording driven on chromium only');
    await addMediaStub(page);

    await createEventToTimeline(page, 'Record Flow Test');
    await addSavedAction(page, 'Wave left and hold');
    await recordCueForCard(page, 0);

    const r = await page.evaluate(() => {
        const pid = packManager.getSyntheticPackId();
        const a = state.editor.actions[0];
        const form = document.querySelector('.ed-action-edit');
        const packSel = form.querySelector('.ed-pack-select');
        const cueSel = form.querySelector('.ed-cue-select');
        return {
            pid,
            pack: a.pack,
            cue: a.cue,
            fallbackText: a.fallbackText,
            packValue: packSel.value,
            packLabel: packSel.selectedOptions[0] ? packSel.selectedOptions[0].textContent : '',
            cueValue: cueSel.value,
        };
    });
    expect(r.pack).toBe(r.pid);
    expect(r.cue).toBe('wave-left-and-hold');
    expect(r.fallbackText).toBe('Wave left and hold');
    expect(r.packValue).toBe(r.pid);
    expect(r.packLabel).toContain('My Voice'); // v65 U2: label is "🎤 My Voice (record your own cues)"
    expect(r.cueValue).toBe(r.cue);
});

// ─────────────────────────────────────────────────────────────────────
// 2. Recorded cue persists across a page reload (IndexedDB)
// ─────────────────────────────────────────────────────────────────────
test('voice recording: recorded cue persists across reload', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Voice recording driven on chromium only');
    await addMediaStub(page);

    await createEventToTimeline(page, 'Persistence Test');
    await addSavedAction(page, 'Freeze in place');
    await recordCueForCard(page, 0);

    const before = await page.evaluate(() => ({
        pid: packManager.getSyntheticPackId(),
        cue: state.editor.actions[0].cue,
    }));
    expect(before.cue).toBeTruthy();

    await page.reload();
    await waitForScreen(page, 'screen-input');

    const after = await page.evaluate(async (b) => {
        await packManager.ensurePackLoaded(b.pid);
        const cueList = await packManager.getCueList(b.pid);
        return {
            samePid: packManager.getSyntheticPackId() === b.pid,
            hasCue: packManager.hasCue(b.pid, b.cue),
            inCueList: cueList.includes(b.cue),
        };
    }, before);
    expect(after.samePid).toBe(true);
    expect(after.hasCue).toBe(true);
    expect(after.inCueList).toBe(true);
});

// ─────────────────────────────────────────────────────────────────────
// 3. Batch teleprompter: prep lead first, then every cue, auto-advance
// ─────────────────────────────────────────────────────────────────────
test('voice recording: batch teleprompter records the prep lead then all cues', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Voice recording driven on chromium only');
    await addMediaStub(page);

    await createEventToTimeline(page, 'Batch Test');
    await addSavedAction(page, 'Raise your hand');
    await addSavedAction(page, 'Turn around slowly');

    const batchBtn = page.locator('#btn-record-batch');
    await expect(batchBtn).toBeVisible();
    await batchBtn.click();

    // v57: the pass opens with the ONE reusable "Get ready to…" prep lead,
    // then one step per action's cue — two actions is a three-step pass.
    const overlay = page.locator('#batch-recorder-overlay');
    await expect(overlay).toBeVisible();
    await expect(page.locator('#batch-progress')).toHaveText('1 of 3');
    await expect(page.locator('#batch-step-label')).toHaveText('Prep lead');
    await expect(page.locator('#batch-cue-text')).toHaveText('Get ready to…');

    async function recordStep() {
        await page.click('#btn-batch-record');
        await expect(page.locator('#btn-batch-record')).toContainText('Stop');
        await page.click('#btn-batch-record');
        await expect(page.locator('#batch-action-buttons')).toBeVisible({ timeout: 10000 });
        await page.click('#btn-batch-use');
    }

    // Step 1: the lead → advances to the first action's cue
    await recordStep();
    await expect(page.locator('#batch-progress')).toHaveText('2 of 3', { timeout: 15000 });
    await expect(page.locator('#batch-step-label')).toHaveText('Cue');
    await expect(page.locator('#batch-cue-text')).toHaveText('Raise your hand');

    // Step 2: first cue → second cue
    await recordStep();
    await expect(page.locator('#batch-progress')).toHaveText('3 of 3', { timeout: 15000 });
    await expect(page.locator('#batch-step-label')).toHaveText('Cue');
    await expect(page.locator('#batch-cue-text')).toHaveText('Turn around slowly');

    // Step 3 → the pass ends on the completion panel, not by closing
    await recordStep();
    await expect(page.locator('#batch-complete-buttons')).toBeVisible({ timeout: 15000 });
    await expect(page.locator('#btn-batch-play-all')).toBeVisible();
    await page.click('#btn-batch-finish');
    await expect(overlay).toBeHidden({ timeout: 15000 });

    const r = await page.evaluate(async () => {
        const pid = packManager.getSyntheticPackId();
        const actions = state.editor.actions.map(a => ({ pack: a.pack, cue: a.cue }));
        // The lead lands under the reserved id; nothing notice-prefixed exists.
        const hasLead = !!(await packManager.getCueAudioData(pid, 'prep-lead'));
        const notices = [];
        for (const a of actions) {
            notices.push(!!(await packManager.getCueAudioData(pid, 'notice-' + a.cue)));
        }
        return {
            pid, actions, hasLead, notices,
            batchBtnVisible: document.getElementById('btn-record-batch').style.display !== 'none',
            missingBtnVisible: document.getElementById('btn-record-missing').style.display !== 'none',
        };
    });
    expect(r.actions).toHaveLength(2);
    for (const a of r.actions) {
        expect(a.pack).toBe(r.pid);
        expect(a.cue).toBeTruthy();
    }
    expect(r.actions[0].cue).not.toBe(r.actions[1].cue);
    // The lead saved under prep-lead; the dead notice- ids were never written
    expect(r.hasLead).toBe(true);
    expect(r.notices).toEqual([false, false]);
    // The headline pass stays available (re-recording a script is normal);
    // the "missing ones" repair button hides once nothing is uncued.
    expect(r.batchBtnVisible).toBe(true);
    expect(r.missingBtnVisible).toBe(false);
});

// ─────────────────────────────────────────────────────────────────────
// 4. Export → delete → re-import round-trip with real recorded audio
// ─────────────────────────────────────────────────────────────────────
test('voice recording: export zip round-trips through importPack', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Voice recording driven on chromium only');
    await addMediaStub(page);

    await createEventToTimeline(page, 'Round Trip Test');
    await addSavedAction(page, 'Sit down together');
    await recordCueForCard(page, 0);

    const r = await page.evaluate(async () => {
        const pid = packManager.getSyntheticPackId();
        const cue = state.editor.actions[0].cue;

        const buf = await packManager.exportSyntheticPackZip();
        const magicOk = new Uint8Array(buf)[0] === 0x50 && new Uint8Array(buf)[1] === 0x4b; // "PK"

        // Wipe the pack, then re-import the exported zip from scratch
        await packManager.deletePack(pid);
        const manifest = await packManager.importPack(buf.slice(0));

        // Force a cold load so hasCue reflects a real decode of the zip audio
        const loaded = packManager.getLoadedPacks();
        if (loaded && typeof loaded.delete === 'function') loaded.delete(pid);
        await packManager.ensurePackLoaded(pid);

        const cueList = await packManager.getCueList(pid);
        return {
            magicOk,
            manifestId: manifest.id,
            manifestName: manifest.name,
            pid,
            cue,
            inCueList: cueList.includes(cue),
            hasCue: packManager.hasCue(pid, cue),
        };
    });
    expect(r.magicOk).toBe(true);
    expect(r.manifestId).toBe(r.pid);
    expect(r.manifestName).toBe('My Voice');
    expect(r.inCueList).toBe(true);
    expect(r.hasCue).toBe(true);
});

// ─────────────────────────────────────────────────────────────────────
// 5. Permission denied → inline error, recoverable via Try Again
// ─────────────────────────────────────────────────────────────────────
test('voice recording: permission denied shows inline error and recovers', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Voice recording driven on chromium only');
    await addMediaStub(page, { deny: true });

    await createEventToTimeline(page, 'Denied Test');
    await addSavedAction(page, 'Look up');

    const card = page.locator('.ed-action-card').first();
    await card.locator('.ed-btn-edit').click();
    const section = card.locator('.ed-recording-section[data-cue-kind="main"]');
    await section.locator('.ed-btn-record').click();

    await expect(section).toHaveClass(/error/, { timeout: 10000 });
    const errorMsg = section.locator('.ed-recording-state-error .ed-recording-error-msg');
    await expect(errorMsg).toBeVisible();
    await expect(errorMsg).toContainText('Permission denied');

    // Recoverable: Try Again returns to idle, page still functional
    await section.locator('.ed-btn-retry-record').click();
    await expect(section).toHaveClass(/idle/);
    await expect(section.locator('.ed-btn-record')).toBeVisible();
});

// ─────────────────────────────────────────────────────────────────────
// 6. Bake integration: recorded cue lands in the live baked schedule,
//    and the recorded prep lead stitches in front of it (v57)
// ─────────────────────────────────────────────────────────────────────
test('voice recording: recorded cue and stitched prep are baked into the live track schedule', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'baked <audio> playback asserted on chromium only');
    await addMediaStub(page);

    // Event starting ~2-3 min out keeps the baked WAV small.
    await createEventToTimeline(page, 'Bake Test', 3 * 60 * 1000);
    await addSavedAction(page, 'Freeze now');
    await recordPrepLead(page);
    await recordCueForCard(page, 0);

    // Hand the editor event to the player via its own URL encoding.
    // (Step 3 builds state.event, which encodeEvent serializes.)
    await page.click('#btn-ed-next2');
    await waitForScreen(page, 'screen-editor-review');
    const encoded = await page.evaluate(() => encodeEvent(state.event));
    await page.goto('/#' + encoded);
    await waitForScreen(page, 'screen-preview');
    await page.click('#btn-go-live');
    await page.click('#btn-preflight-go'); // pass the Session-Ready preflight (auto-waits for enabled)
    await waitForScreen(page, 'screen-live');

    // Bake happens async inside enterLive — poll until it takes over (spec 55 pattern).
    await expect.poll(
        () => page.evaluate(() => state.bakedActive),
        { timeout: 15000 }
    ).toBe(true);

    const r = await page.evaluate(() => {
        const pid = packManager.getSyntheticPackId();
        const evt = state.event;
        // Recompute the schedule exactly as startBakedTrack did, anchored to the
        // same wall-clock start the bake used.
        const schedule = audio.computeCueSchedule(
            evt.timeline, evt.defaultNoticeSeconds, state.actionMeta,
            state.bakedStartWallMs, {},
            (p, c) => packManager.hasCue(p, c),
            (p, c) => {
                const b = packManager.getBuffer(p + ':' + c);
                return b ? b.duration : 0;
            });
        const el = document.getElementById('baked-track');
        return {
            pid,
            actionCue: evt.timeline[0].cue,
            packCues: schedule.filter(e => e.kind === 'packCue')
                .map(e => ({ packId: e.packId, cueId: e.cueId, offsetSec: e.offsetSec })),
            src: el ? el.src : '',
            durationSec: state.bakedDurationSec,
        };
    });
    expect(r.src).toMatch(/^blob:/);
    expect(r.durationSec).toBeGreaterThan(0);

    // The trigger clip is in the schedule…
    const cueEvents = r.packCues.filter(e => e.packId === r.pid && e.cueId === r.actionCue);
    expect(cueEvents.length).toBe(2); // stitched prep member + the trigger itself
    const triggerAt = Math.max(...cueEvents.map(e => e.offsetSec));

    // …and so is the stitched prep: the lead at the prep moment (10s before
    // the trigger), then the cue-name clip after the lead's duration + gap.
    const lead = r.packCues.find(e => e.cueId === 'prep-lead');
    expect(lead).toBeTruthy();
    expect(lead.offsetSec).toBeCloseTo(triggerAt - 10, 1);
    const member = cueEvents.find(e => e.offsetSec < triggerAt);
    expect(member.offsetSec).toBeGreaterThan(lead.offsetSec);
    expect(member.offsetSec).toBeLessThan(triggerAt);
    // Nothing notice-prefixed survives anywhere in the schedule
    expect(r.packCues.some(e => e.cueId.startsWith('notice-'))).toBe(false);
});

// ─────────────────────────────────────────────────────────────────────
// 7. Share card visible on Step 3 when the event uses recorded cues
// ─────────────────────────────────────────────────────────────────────
test('voice recording: share card appears with count when event uses recorded cues', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Voice recording driven on chromium only');
    await addMediaStub(page);

    await createEventToTimeline(page, 'Share Card Test');
    await addSavedAction(page, 'Clap twice');
    await recordCueForCard(page, 0);

    await page.click('#btn-ed-next2');
    await waitForScreen(page, 'screen-editor-review');

    await expect(page.locator('#ed-voice-share-card')).toBeVisible();
    await expect(page.locator('#ed-voice-share-count')).toContainText('1 recorded cue');
    await expect(page.locator('#btn-share-voice-pack')).toBeVisible();
});

// ─────────────────────────────────────────────────────────────────────
// 8. Share card hidden when no recorded cues are used
// ─────────────────────────────────────────────────────────────────────
test('voice recording: share card hidden when no recorded cues used', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Voice recording driven on chromium only');
    await addMediaStub(page);

    await createEventToTimeline(page, 'TTS Only Event');
    await addSavedAction(page, 'Wave');

    await page.click('#btn-ed-next2');
    await waitForScreen(page, 'screen-editor-review');

    await expect(page.locator('#ed-voice-share-card')).toBeHidden();
});

// ─────────────────────────────────────────────────────────────────────
// 9b. Recorded state: Play + Re-record actually work (v50 — the v49
//     "Recorded ✓" variant gutted the state markup, leaving a dead
//     Re-record button and no way to hear the saved cue)
// ─────────────────────────────────────────────────────────────────────
test('voice recording: Recorded state supports Play and Re-record', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Voice recording driven on chromium only');
    await addMediaStub(page);

    await createEventToTimeline(page, 'Rerecord Test');
    await addSavedAction(page, 'Spin around');
    await recordCueForCard(page, 0);

    const section = page.locator('.ed-action-card').first().locator('.ed-recording-section[data-cue-kind="main"]');
    await expect(section).toHaveClass(/recorded/);

    // Play pulls the WAV straight from IndexedDB — must not error.
    await section.locator('.ed-btn-play-cue').click();
    await page.waitForTimeout(600);
    await expect(section).not.toHaveClass(/error/);

    // Re-record returns to a working idle state…
    await section.locator('.ed-recording-state-recorded .ed-btn-rerecord').click();
    await expect(section).toHaveClass(/idle/);
    await expect(section.locator('.ed-btn-record')).toBeVisible();

    // …and a second take round-trips back to Recorded.
    await section.locator('.ed-btn-record').click();
    await expect(section).toHaveClass(/recording/);
    await section.locator('.ed-btn-stop-record').click();
    await expect(section).toHaveClass(/preview/, { timeout: 10000 });
    await section.locator('.ed-btn-use-recording').click();
    await expect(section).toHaveClass(/recorded/, { timeout: 15000 });
    await expect(section.locator('.ed-recording-section-title')).toContainText('Recorded');
});

// ─────────────────────────────────────────────────────────────────────
// 9. Unit harness wrapper (module mechanics: trim, slug, WAV, zip, CRC32)
// ─────────────────────────────────────────────────────────────────────
test('voice recording: voicerecorder unit harness passes', async ({ page, browserName }) => {
    test.skip(browserName === 'webkit', 'WebKit headless lacks AudioContext.decodeAudioData');

    await page.goto('/test-voicerecorder.html');
    await page.waitForFunction(() => {
        const el = document.getElementById('summary');
        return el && (el.classList.contains('pass') || el.classList.contains('fail'));
    }, { timeout: 15000 });

    const result = await page.evaluate(() => {
        const el = document.getElementById('summary');
        return { text: el.textContent.trim(), passed: el.classList.contains('pass') };
    });
    expect(result.passed, `voicerecorder unit tests: ${result.text}`).toBe(true);
});

// ─────────────────────────────────────────────────────────────────────
// 11. Renaming the recording pack (v55). The name is stamped "My Voice"
//     at creation, so as soon as two people swap recordings both of them
//     have two rows they can't tell apart. Rename is on the synthetic
//     pack's card only, and the new name has to reach the exported zip —
//     otherwise the swap re-creates the collision on the other phone.
// ─────────────────────────────────────────────────────────────────────
test('voice recording: My Voice pack can be renamed and the name reaches the zip', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Voice recording driven on chromium only');
    await addMediaStub(page);

    await createEventToTimeline(page, 'Rename Test');
    await addSavedAction(page, 'Stand up slowly');
    await recordCueForCard(page, 0);

    await page.goto('/');
    await waitForScreen(page, 'screen-input');
    await page.click('#btn-manage-packs');
    await waitForScreen(page, 'screen-packs');

    // Only the device's own recording pack offers Rename
    await expect(page.locator('.pack-card')).toHaveCount(1);
    await expect(page.locator('.pack-rename')).toHaveCount(1);

    page.once('dialog', d => d.accept('Teafaerie’s Voice'));
    await page.click('.pack-rename');

    await expect(page.locator('.pack-name')).toHaveText('Teafaerie’s Voice');
    await expect(page.locator('#import-status')).toContainText('Renamed');

    // exportSyntheticPackZip builds from the stored manifest, so the rename
    // travels with the file the other tester imports.
    const r = await page.evaluate(async () => {
        const pid = packManager.getSyntheticPackId();
        const buf = await packManager.exportSyntheticPackZip();
        const fromZip = await packManager.peekManifest(buf.slice(0));
        const installed = (await packManager.listPacks()).find(m => m.id === pid);
        return { zipName: fromZip.name, storedName: installed ? installed.name : null };
    });
    expect(r.storedName).toBe('Teafaerie’s Voice');
    expect(r.zipName).toBe('Teafaerie’s Voice');
});

// ─────────────────────────────────────────────────────────────────────
// 12. Batch step composition (v57): a full pass opens with the one
//     reusable prep lead; repair passes ("record the missing") exist to
//     fill cue gaps and skip it — the lead card covers re-recording it.
//     Per-cue prep steps are gone entirely: the bake stitches the lead
//     to each group's cue-name clips, so no per-action take is needed.
// ─────────────────────────────────────────────────────────────────────
test('voice recording: full batch pass opens with the prep lead; repair passes skip it', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Voice recording driven on chromium only');
    await addMediaStub(page);

    await createEventToTimeline(page, 'Lead Step Test');
    await addSavedAction(page, 'Freeze');
    await addSavedAction(page, 'Hold your position');

    const steps = (only) => page.evaluate((o) =>
        buildBatchSteps(o).map(s => s.kind === 'prep-lead' ? 'lead' : s.index + ':' + s.kind), only);

    // Full pass: the lead first, then one step per cue — never a prep step.
    expect(await steps(null)).toEqual(['lead', '0:main', '1:main']);

    // Repair pass: just the named cues, no lead.
    expect(await steps([1])).toEqual(['1:main']);
    expect(await steps([0, 1])).toEqual(['0:main', '1:main']);
});

// ─────────────────────────────────────────────────────────────────────
// 13. Card layout (v57): one standalone prep-lead card above the action
//     cards; per-action edit forms carry ONE recording block (the cue) —
//     the per-cue prep block is gone.
// ─────────────────────────────────────────────────────────────────────
test('voice recording: one prep-lead card above the action cards, no per-action prep blocks', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Voice recording driven on chromium only');
    await addMediaStub(page);

    await createEventToTimeline(page, 'Card Layout Test');
    await addSavedAction(page, 'Freeze');
    await addSavedAction(page, 'Disperse');

    // Exactly one lead card, sitting above the (unshifted) action cards.
    await expect(page.locator('.ed-prep-lead-card')).toHaveCount(1);
    await expect(page.locator('.ed-action-card')).toHaveCount(2);
    const firstIsLead = await page.evaluate(() => {
        const list = document.getElementById('ed-action-list');
        return list.firstElementChild.classList.contains('ed-prep-lead-card');
    });
    expect(firstIsLead).toBe(true);
    await expect(page.locator('.ed-prep-lead-card .ed-recording-section-title'))
        .toContainText('Prep Lead');

    // An open edit form has exactly one recording block: the cue.
    await page.locator('.ed-action-card').nth(0).locator('.ed-btn-edit').click();
    const form = page.locator('.ed-action-edit');
    await expect(form.locator('.ed-recording-section')).toHaveCount(1);
    await expect(form.locator('.ed-recording-section[data-cue-kind="main"]')).toHaveCount(1);
    await expect(page.locator('.ed-recording-section[data-cue-kind="notice"]')).toHaveCount(0);

    // The lead records and saves through the shared state machine.
    await recordPrepLead(page);
    const saved = await page.evaluate(async () =>
        !!(await packManager.getCueAudioData(packManager.getSyntheticPackId(), 'prep-lead')));
    expect(saved).toBe(true);
});
