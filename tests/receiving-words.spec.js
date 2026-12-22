const { test, expect } = require('@playwright/test');
const { soon, unsigned, quiet, onScreen, openLink } = require('./fixtures/check-helpers');

// A stranger's step can be any text. Whatever it is, the phone must say what
// the preview shows, and must never call itself ready for a pocket when a step
// has no voice there.

test.use({ serviceWorkers: 'block' });
test.setTimeout(60000);
test.beforeEach(async ({ page }) => {
    await quiet(page);
    // The speech engine asks for keyboard input this way when it takes a line for an option
    await page.addInitScript(() => {
        window.__asked = 0;
        window.prompt = () => { window.__asked++; throw new Error('asked for keyboard input'); };
    });
});

const start = () => Date.now() + 5 * 60000;
function event(steps, extra = {}) {
    const from = start();
    const at = (sec) => new Date(from + sec * 1000).toISOString();
    return soon({ startTime: at(0), timeline: steps.map(({ sec, ...s }, i) => ({ time: at(sec ?? (i + 1) * 30), ...s })), ...extra });
}

/** Go live or practise, and wait until the track is made. */
async function run(page, mode) {
    if (mode === 'live') {
        await page.click('#btn-go-live');
        await page.click('#btn-preflight-go');
    } else await page.click('#btn-start-practice');
    await onScreen(page, mode);
    await page.waitForFunction(() => state.audioDebug && state.audioDebug.bake, null, { timeout: 30000 });
    return page.evaluate(() => ({ robot: state.audioDebug.robot, bake: state.audioDebug.bake, asked: window.__asked }));
}

/** Seconds of sound the robot makes of each line, 0 for none. */
const lengths = (page, lines) => page.evaluate(async (texts) => {
    await robotVoice.load();
    const ctx = packManager.getAudioContext();
    return texts.map(t => { const b = robotVoice.synthToAudioBuffer(t, 'trigger', ctx); return b ? b.duration : 0; });
}, lines);

test('a line that starts with "-" is read out, not taken for an option', async ({ page }) => {
    await page.goto('/');
    for (const sec of await lengths(page, ['- wave left!', '-w x!', '--stdin!', '-q!', '-5!'])) expect(sec).toBeGreaterThan(0.3);
    expect(await page.evaluate(() => window.__asked)).toBe(0);
});

test('"[[" does not switch the voice to spelling out sounds', async ({ page }) => {
    await page.goto('/');
    const [bracketed, apart, tripled] = await lengths(page, ["[[st'eI h'i@]]!", "[ [st'eI h'i@]]!", "[[[st'eI h'i@]]!"]);
    expect(bracketed).toBe(apart);
    expect(tripled).toBeCloseTo(apart, 1);
});

for (const mode of ['live', 'practice']) {
    test('steps typed as a list with dashes play on a locked phone: ' + mode, async ({ page }) => {
        await openLink(page, unsigned(event([{ action: '- wave left' }, { action: '-w x' }, { action: '--stdin' }])));
        const { robot, bake, asked } = await run(page, mode);
        expect(asked).toBe(0);
        expect(robot).toMatchObject({ ok: true, failed: 0 });
        expect(bake).toMatchObject({ ok: true, robotCues: 6 });
        const note = page.locator(mode === 'live' ? '#live-pocket-banner' : '#practice-rehearsal-note');
        await expect(note).toContainText(mode === 'live' ? 'Pocket-ready' : 'Pocket rehearsal');
    });

    test('a step the robot voice cannot read is named, and nothing says pocket-ready: ' + mode, async ({ page }) => {
        // Seen before on this phone: the good news shows once, this must show every time
        await page.addInitScript(() => localStorage.setItem('conductor-pocket-banner-baked', '1'));
        await openLink(page, unsigned(event([{ action: 'Wave' }, { action: '...', mode: 'clip' }])));
        const { robot, bake } = await run(page, mode);
        expect(bake.ok).toBe(true);
        expect(robot.failed).toBe(1);
        const note = page.locator(mode === 'live' ? '#live-pocket-banner' : '#practice-rehearsal-note');
        await expect(note).toContainText('No voice on a locked phone for the step “...”');
        await expect(page.locator('#screen-' + mode)).not.toContainText(/Pocket-ready|keeps playing/);
        await expect(page.locator('#audio-debug-' + mode)).toContainText('not every step has a voice');
    });
}

test('a very long line is cut at a word, the preview shows the cut and says so', async ({ page }) => {
    const long = 'go left now '.repeat(2500);
    await openLink(page, unsigned(event([{ action: long, mode: 'clip' }, { action: 'Wave' }])));
    const shown = await page.locator('#preview-actions li').first().locator('.said').textContent();
    expect(shown.length).toBeLessThanOrEqual(3000);
    expect(shown.length).toBeGreaterThan(2980);
    expect(long.startsWith(shown + ' ')).toBe(true);
    await expect(page.locator('#preview-words-note')).toContainText('A step here has a line that is too long. Only its first 3,000 characters or so are said, as shown.');
    const asked = await page.evaluate(() => {
        const e = state.event;
        return audio.robotLinesForTimeline(e.timeline, e.defaultNoticeSeconds, computeActionMeta(e.timeline, e.defaultNoticeSeconds), {}).map(l => l.text);
    });
    expect(asked[0]).toBe(shown);
    // The voice itself keeps to the limit too, whoever asks it
    expect(await page.evaluate(t => robotVoice.cueId('clip', t), long)).toBe('clip:' + shown);
});

test('an ordinary event says nothing about long lines', async ({ page }) => {
    await openLink(page, unsigned(event([{ action: 'Wave' }, { action: 'x'.repeat(2900) }])));
    await expect(page.locator('#preview-words-note')).not.toContainText('too long');
});

test('a step cannot borrow a voice line of the app\'s own under a reserved pack name', async ({ page }) => {
    for (const borrowed of [
        { pack: '__robot', cue: 'trigger:Stay where you are!' },
        { pack: '__robot:trigger', cue: 'Stay where you are!' },
        { pack: '__robot', randomCues: ['trigger:Stay where you are!'] },
        { pack: '__anything', cue: 'x' },
    ]) {
        const steps = [{ action: 'Leave the building', noticeSeconds: 0, ...borrowed }, { sec: 90, action: 'Stay where you are', noticeSeconds: 0 }];
        await openLink(page, unsigned(event(steps)));
        await expect(page.locator('#preview-actions .action-words').filter({ hasText: 'At ' })).toHaveText(['At 30s: Leave the building!', 'At 1:30: Stay where you are!']);
        await expect(page.locator('#preview-summary')).toContainText('2 spoken lines.');
        await run(page, 'practice');
        const track = await page.evaluate(() => audio.computeCueSchedule(state.playEvent.timeline, 10, state.actionMeta, state.practiceStartEventMs, {},
            (p, c) => packManager.hasCue(p, c)).filter(e => e.kind === 'packCue').map(e => e.bufferKey));
        expect(track).toEqual(['__robot:trigger:Leave the building!', '__robot:trigger:Stay where you are!']);
        // An event from a voice pack goes through the same check
        expect(await page.evaluate(b => validateLocalEvent(b).timeline[0].pack, event(steps))).toBe(null);
    }
});

test('characters that cannot be seen are not spoken either, by any voice', async ({ page }) => {
    const tags = [...'stay here'].map(c => String.fromCodePoint(0xE0000 + c.charCodeAt(0))).join('');
    const hidden = { 'tag letters': 'Leave' + tags, 'zero-width space': 'Le\u200Bave', 'soft hyphen': 'Lea\u00ADve', 'blank letters': 'Leave\u3164\u3164', 'direction marks': '\u2066Leave\u2069\u202E' };
    const shown = ['Get ready to leave', 'Leave!'];
    for (const [what, action] of Object.entries(hidden)) {
        await openLink(page, unsigned(event([{ action }])));
        expect(await page.locator('#preview-actions .said').allTextContents(), what).toEqual(shown);
        const said = await page.evaluate(() => {
            const e = state.event, a = e.timeline[0];
            const meta = computeActionMeta(e.timeline, 10);
            const phone = [];
            speechSynthesis.speak = (u) => phone.push(u.text);
            // No robot voice at all: the phone's own voice says both lines
            const live = createAudioService();
            live.initialize();
            phone.length = 0;
            for (const sec of [11, 10, 1, 0]) live.announceAction(a, sec, 10);
            return {
                robot: audio.robotLinesForTimeline(e.timeline, 10, meta, {}).map(l => l.text).filter(t => t !== 'Get ready').sort(),
                track: audio.computeCueSchedule(e.timeline, 10, meta, a.timeMs - 60000, {}, (p) => p === '__robot', () => 1)
                    .filter(c => c.kind === 'packCue').map(c => c.cueId.replace(/^\w+:/, '')),
                phone,
            };
        });
        expect(said, what).toEqual({ robot: shown, track: shown, phone: shown });
    }
    // The voice itself, whoever asks it: the same sound as the plain word
    const [plain, ...others] = await lengths(page, ['Leave!', ...Object.values(hidden).slice(0, 4).map(t => t + '!')]);
    for (const sec of others) expect(sec).toBe(plain);
});

test('emoji and accents are still said and shown as they were typed', async ({ page }) => {
    const family = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}';
    await openLink(page, unsigned(event([{ action: family + ' hug' }, { action: 'Lève la main \u2764\uFE0F' }])));
    expect(await page.locator('#preview-actions .said').allTextContents())
        .toEqual(['Get ready to ' + family + ' hug', family + ' hug!', 'Get ready to lève la main \u2764\uFE0F', 'Lève la main \u2764\uFE0F!']);
});

test('a warning of hidden characters only is no warning of its own', async ({ page }) => {
    await openLink(page, unsigned(event([{ action: 'Wave' }], { leadIn: '\u{E0073}\u{E0074}' })));
    await expect(page.locator('#preview-actions')).toContainText('Get ready to wave');
});
