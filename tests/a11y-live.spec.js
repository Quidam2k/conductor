const { test, expect } = require('@playwright/test');

// The timeline in words, reduced motion, and the sound-help tap target.

test.use({ serviceWorkers: 'block' });

test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
        // A movable wall clock, for stepping past cues.
        const realNow = Date.now.bind(Date);
        window.__skewMs = 0;
        Date.now = () => realNow() + window.__skewMs;
        if (!window.speechSynthesis) return;
        const mute = {
            speaking: false, pending: false, paused: false,
            speak() {}, cancel() {}, pause() {}, resume() {},
            getVoices() { return []; },
            addEventListener() {}, removeEventListener() {},
            onvoiceschanged: null,
        };
        try { Object.defineProperty(window, 'speechSynthesis', { value: mute, configurable: true }); } catch (e) {}
    });
});

async function waitForScreen(page, screenId) {
    await expect(page.locator(`#${screenId}`)).toHaveClass(/active/, { timeout: 10000 });
}

/** Open a preview for cues given as [secondsFromNow, name]. */
async function openEvent(page, cues) {
    await page.goto('/');
    await waitForScreen(page, 'screen-input');
    const code = await page.evaluate((list) => {
        const at = (s) => new Date(Date.now() + s * 1000).toISOString();
        return encodeEvent(embeddedEventToEvent({
            title: 'Spoken timeline',
            startTime: at(list[0][0]),
            timezone: 'UTC',
            timeline: list.map(([s, action]) => createTimelineAction({ time: at(s), action })),
        }));
    }, cues);
    await page.evaluate((c) => { location.hash = c; }, code);
    await waitForScreen(page, 'screen-preview');
}

async function goLive(page) {
    await page.click('#btn-go-live');
    await page.click('#btn-preflight-go');
    await waitForScreen(page, 'screen-live');
}

/** Move the clock to `offsetMs` after the loaded event's first cue. */
const jumpTo = (page, offsetMs) => page.evaluate((ms) => {
    const first = new Date(state.event.timeline[0].time).getTime();
    window.__skewMs += first + ms - Date.now();
}, offsetMs);

test('live screen says what is now and next, and only on change', async ({ page }) => {
    await openEvent(page, [[60, 'Wave <b>left</b>'], [90, 'Freeze'], [90, 'Hum'], [200, 'Bow']]);
    await goLive(page);
    const line = page.locator('#live-now-next');
    const canvas = page.locator('#canvas-live');
    await expect(line).toHaveAttribute('aria-live', 'polite');
    await expect(line).toBeVisible();
    await expect(line).toHaveText('Next: Wave <b>left</b>.'); // text, not markup

    await jumpTo(page, 500);
    await expect(line).toHaveText('Now: Wave <b>left</b>. Next: Freeze, Hum.');
    await expect(canvas).toHaveAttribute('aria-label', 'Timeline. Now: Wave <b>left</b>. Next: Freeze, Hum.');

    await jumpTo(page, 10000);
    await expect(line).toHaveText('Next: Freeze, Hum.');
    const writes = await line.evaluate((el) => new Promise((resolve) => {
        let n = 0;
        const seen = new MutationObserver((m) => { n += m.length; });
        seen.observe(el, { childList: true, characterData: true, subtree: true });
        setTimeout(() => { seen.disconnect(); resolve(n); }, 1500);
    }));
    expect(writes).toBe(0);

    await page.click('#btn-live-stop');
    const confirm = page.locator('#app-confirm-yes');
    if (await confirm.isVisible()) await confirm.click();
    await expect(line).toHaveText('');
    await expect(canvas).toHaveAttribute('aria-label', 'Timeline');
});

test('practice screen has the same line', async ({ page }) => {
    await openEvent(page, [[60, 'Wave'], [90, 'Freeze']]);
    await page.click('#btn-start-practice');
    await waitForScreen(page, 'screen-practice');
    await expect(page.locator('#practice-now-next')).toHaveText('Now: Wave. Next: Freeze.'); // practice starts at the start time
});

/** How far the pulse moved over a few hundred ms of the live loop. */
const pulseMoved = (page) => page.evaluate(async () => {
    const before = timelineLive.getPulsePhase();
    await new Promise((r) => setTimeout(r, 300));
    return timelineLive.getPulsePhase() !== before;
});

test('reduced motion holds the pulse, including when switched while live', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openEvent(page, [[60, 'Wave']]);
    await goLive(page);
    await expect(page.locator('#live-now-next')).toHaveText('Next: Wave.'); // the loop is running
    expect(await pulseMoved(page)).toBe(false);

    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await expect.poll(() => pulseMoved(page)).toBe(true);

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect.poll(() => pulseMoved(page)).toBe(false);
});

test('reduced motion still reports countdown ticks', async ({ page }) => {
    await page.goto('/');
    const ticks = await page.evaluate(() => {
        const t = createCircularTimeline(document.createElement('canvas'));
        t.setReducedMotion(true);
        const start = Date.now();
        t.setEvent({ timeline: [createTimelineAction({ time: new Date(start + 3000).toISOString(), action: 'Go' })] });
        const seen = [];
        t.setOnCountdownTick((s) => seen.push(s));
        for (const ms of [100, 1100, 2100]) { t.setNowMs(start + ms); t.render(); }
        return seen;
    });
    expect(ticks).toEqual([3, 2, 1]);
});

test('the sound help link is tall enough to tap', async ({ page }) => {
    await page.goto('/');
    const box = await page.locator('#app-version + a').boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
});

test('a step repeating every few seconds is written afresh each time', async ({ page }) => {
    await page.goto('/');
    const lines = await page.evaluate(() => {
        const timeline = [0, 1, 2, 3].map(i => ({ timeMs: 100000 + i * 3000, action: 'Clap' }));
        const seen = [];
        for (let t = 100000; t < 109000; t += 100) {
            const text = nowNextText(timeline, t, NOW_HOLD_MS);
            if (text !== seen[seen.length - 1]) seen.push(text);
        }
        return seen;
    });
    const both = 'Now: Clap. Next: Clap.';
    expect(lines).toEqual([both, 'Next: Clap.', both, 'Next: Clap.', both, 'Next: Clap.']);
});
