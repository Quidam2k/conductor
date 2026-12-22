const { test, expect } = require('@playwright/test');
const { soon, unsigned, quiet, openLink } = require('./fixtures/check-helpers');

// The words under each step on the preview must be the words that are spoken.
// The spoken ones are taken from the live audio path itself, run over the whole
// event on a clock of its own.

test.use({ serviceWorkers: 'block' });
test.beforeEach(({ page }) => quiet(page));

const start = Date.now() + 10 * 60000;
const steps = (...list) => list.map(([sec, action, extra]) => ({ time: new Date(start + sec * 1000).toISOString(), action, ...extra }));
const event = (timeline, extra = {}) => soon({ startTime: new Date(start).toISOString(), timeline, ...extra });

const EVENTS = {
    'plain steps': event(steps([30, 'Freeze'], [60, 'Unfreeze'])),
    'a label that differs from what is said': event(steps([30, 'Wave', { fallbackText: 'RUN to the Gate' }], [60, 'Clip', { fallbackText: 'A long line.', mode: 'clip' }])),
    'steps close together': event(steps([30, 'Left'], [33, 'Right'], [36, 'Up', { fallbackText: 'Jump' }], [90, 'End'])),
    'a warning of its own': event(steps([30, 'Freeze'], [34, 'Hum']), { leadIn: 'Heads up, now' }),
    'only the warning': event(steps([30, 'Freeze'], [34, 'Hum']), { leadIn: 'Heads up', leadInAlone: true }),
    'no warning, no name, silent': event(steps([30, 'A', { noticeSeconds: 0 }], [60, 'B', { announceActionName: false }], [90, 'C', { audioAnnounce: false }])),
    'clips by default': event(steps([30, 'First line'], [60, 'Second', { mode: 'cue' }]), { defaultMode: 'clip' }),
    'repeats that run into each other': event(steps([30, 'Step'], [45, 'Clap']), { repeatCount: 3, codaGapSeconds: 4 }),
    'words with line breaks and hidden marks': event(steps([30, 'Go\nleft\u202E now'])),
};

/** What the live path says for the current event, step by step, in its order. */
const spokenLive = (page) => page.evaluate(() => {
    const evt = expandRepeats(state.event);
    const said = [];
    const live = createAudioService();
    live.setRobotCueId((style, text) => text);
    live.setResourcePackResolver((cueId, packId) => { if (packId === '__robot') said.push(cueId); return packId === '__robot'; });
    const meta = computeActionMeta(evt.timeline, evt.defaultNoticeSeconds);
    const last = Math.max(...evt.timeline.map(a => a.timeMs));
    for (let now = new Date(evt.startTime).getTime(); now < last + 1500; now += 500) {
        for (const a of evt.timeline) {
            const m = meta.get(a.id);
            live.announceAction(a, calculateTimeUntilPrecise(a, now), evt.defaultNoticeSeconds, 1,
                { defaultMode: evt.defaultMode, leadIn: evt.leadIn, leadInAlone: evt.leadInAlone },
                m.gapToNext, m.groupStartFlag, m.gapFromPrev, true, m.groupTexts);
        }
    }
    return said;
});
const plain = (list) => [...new Set(list.map(t => t.replace(/\u202E/g, '').replace(/\s+/g, ' ').trim()))].sort();

test('every kind of step: the words shown are the words the live path says', async ({ page }) => {
    for (const [what, body] of Object.entries(EVENTS)) {
        await openLink(page, unsigned(body));
        const spoken = await spokenLive(page);
        expect(spoken.length, what).toBeGreaterThan(0);
        expect(plain(await page.locator('#preview-actions .said').allTextContents()), what).toEqual(plain(spoken));
    }
});

test('the baked track and the robot voice are given the same words', async ({ page }) => {
    for (const [what, body] of Object.entries(EVENTS)) {
        await openLink(page, unsigned(body));
        const { baked, robot } = await page.evaluate(() => {
            const evt = expandRepeats(state.event);
            const own = createAudioService();
            own.setRobotCueId((style, text) => text);
            const meta = computeActionMeta(evt.timeline, evt.defaultNoticeSeconds);
            const defs = { defaultMode: evt.defaultMode, leadIn: evt.leadIn, leadInAlone: evt.leadInAlone };
            const has = (packId) => packId === '__robot';
            return {
                baked: own.computeCueSchedule(evt.timeline, evt.defaultNoticeSeconds, meta, new Date(evt.startTime).getTime(), defs, has, () => 1)
                    .filter(e => e.kind === 'packCue').map(e => e.cueId),
                robot: own.robotLinesForTimeline(evt.timeline, evt.defaultNoticeSeconds, meta, defs, has).map(l => l.text),
            };
        });
        const shown = plain(await page.locator('#preview-actions .said').allTextContents());
        expect(plain(baked), what).toEqual(shown);
        // Plus the short warning for somebody who joins late, named in the note below the list
        const extra = plain(robot).filter(t => !shown.includes(t));
        for (const t of extra) await expect(page.locator('#preview-words-note'), what).toContainText('“' + t + '”');
    }
});

test('how it reads: times, beeps, later rounds, silent steps and the sentence on top', async ({ page }) => {
    await openLink(page, unsigned(event(steps([30, 'Wave', { fallbackText: 'Run' }], [60, 'Rest', { audioAnnounce: false }]),
        { briefing: { exit: 'Gate', exitCoords: '45.5, -122.6', rally: 'Tree', rallyCoords: 'nowhere' } })));
    const items = page.locator('#preview-actions li');
    await expect(items.nth(0).locator('.action-words')).toHaveText(['About 10 s before: Get ready to run', 'Beeps: 3, 2, 1', 'At 30s: Wave!']);
    await expect(items.nth(1).locator('.action-words')).toHaveText(['Makes no sound: only shown on the screen']);
    await expect(page.locator('#preview-summary')).toHaveText(/^Conductor script: 2 steps, 2 spoken lines, 1 map link\. It starts .+ by this phone's clock\.$/);

    await openLink(page, unsigned(EVENTS['repeats that run into each other']));
    await expect(items.nth(0).locator('.action-words').first()).toHaveText('About 10 s before: Get ready to step');
    await expect(items.nth(0)).toContainText('In a later round.');
    await expect(page.locator('#preview-summary')).toContainText('It repeats.');
});

test('recordings are named as recordings, with the words said without them', async ({ page }) => {
    const take = (extra) => ({ pack: 'mine', ...extra });
    const code = unsigned(event(steps(
        [30, 'Freeze', take({ cue: 'freeze' })],
        [60, 'Hum', take({ randomCues: ['hum-a', 'hum-b', 'hum-c'] })],
        [90, 'Bow', take({ cue: 'bow' })],
        [120, 'Say it', take({ cue: 'line', mode: 'clip', fallbackText: 'Something else entirely' })])));
    await page.goto('/');
    await page.evaluate((c) => {
        packManager.getCueList = async () => ['prep-lead', 'freeze', 'hum-a', 'hum-b', 'line'];
        location.hash = c;
    }, code);
    const items = page.locator('#preview-actions li');
    await expect(items.nth(0).locator('.action-words')).toHaveText([
        'About 10 s before: recordings prep-lead, freeze. If it can\'t play: Get ready to freeze', 'Beeps: 3, 2, 1',
        'At 30s: recording freeze. If it can\'t play: Freeze!']);
    await expect(items.nth(1)).toContainText('one of 2 recordings at random: hum-a, hum-b. If it can\'t play: Hum!');
    await expect(items.nth(2)).toContainText('At 1:30: Bow! (its recording is not on this phone)');
    await expect(items.nth(3).locator('.action-words')).toHaveText(['At 2:00: recording line. If it can\'t play: Something else entirely']);
    await expect(page.locator('#preview-summary')).toContainText('4 steps, 2 spoken lines, 6 recordings');
    await expect(page.locator('#preview-words-note')).toContainText('a signature does not cover them');
    // Looking at the list must not settle which random take the run will play
    const pick = await page.evaluate(() => {
        Math.random = () => 0.99;
        return audio.effectiveCue(state.event.timeline[1]);
    });
    expect(pick).toBe('hum-c');
});
