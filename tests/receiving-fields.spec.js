const { test, expect } = require('@playwright/test');
const { quiet, onScreen, sign, newSigner } = require('./fixtures/check-helpers');

// A link can hold any value in any field. The preview must then show that
// event in full or say that it cannot, never the words of the one before it,
// and a field that is only a little odd must not stop an event from opening.

test.use({ serviceWorkers: 'block' });
test.setTimeout(60000);
let errors;
test.beforeEach(async ({ page }) => {
    errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await quiet(page);
    await page.goto('/');
    await onScreen(page, 'input');
});
test.afterEach(() => expect(errors).toEqual([]));

const start = Date.now() + 5 * 60000;
const at = (sec) => new Date(start + sec * 1000).toISOString();
const event = (top = {}, steps = [{}, {}]) => ({
    title: 'Second', startTime: at(0), timezone: 'UTC',
    timeline: steps.map((s, i) => ({ time: at(30 + 30 * i), action: 'Step ' + (i + 1), ...s })), ...top,
});
const FIRST = event({ title: 'First', description: 'first words', briefing: { role: 'first role', exit: 'first gate' } },
    [{ action: 'First wave' }, { action: 'First bow' }]);

/** Paste an event and read what is on screen, and every line it would say. */
const open = (page, body) => page.evaluate(async (text) => {
    if (state.mode !== 'input') transitionTo('input');
    await loadFromString(text);
    const words = (id) => $(id).textContent;
    const e = state.event;
    return {
        mode: state.mode, inputError: words('input-error'),
        all: $('screen-preview').textContent,
        title: words('preview-title'), start: words('preview-start'), count: words('preview-count'),
        summary: words('preview-summary'), steps: $('preview-actions').children.length,
        canPlay: !$('btn-go-live').disabled && !$('btn-start-practice').disabled,
        lines: state.mode !== 'preview' ? [] : audio.robotLinesForTimeline(e.timeline, e.defaultNoticeSeconds,
            computeActionMeta(e.timeline, e.defaultNoticeSeconds), { defaultMode: e.defaultMode, leadIn: e.leadIn, leadInAlone: e.leadInAlone }).map(l => l.text),
        event: JSON.parse(JSON.stringify(e)),
    };
}, JSON.stringify(body));

const JUNK = { trap: { toString: 1, valueOf: 1 }, object: { a: 1 }, number: 5, list: ['a', 'b'], nested: [[1], { b: 2 }], text: 'abc', zero: 0, yes: true, no: false, negative: -3, huge: 1e300, empty: '' };
const TOP = ['title', 'description', 'timezone', 'briefing', 'defaultNoticeSeconds', 'defaultCountdown', 'defaultCountdownSeconds', 'defaultHapticMode',
    'defaultMode', 'visualMode', 'timeWindowSeconds', 'repeatUntil', 'repeatCount', 'codaGapSeconds', 'leadIn', 'leadInAlone'];
const BRIEFING = ['role', 'event', 'exit', 'exitCoords', 'rally', 'rallyCoords', 'abort', 'notes'];
const STEP = ['id', 'action', 'fallbackText', 'pack', 'cue', 'randomCues', 'countdownSeconds', 'noticeSeconds', 'audioAnnounce', 'announceActionName',
    'relativeTime', 'color', 'icon', 'style', 'hapticPattern', 'mode'];

test('any value in any field: the preview is that event, whole, with nothing left of the one before', async ({ page }) => {
    const cases = [];
    for (const [kind, junk] of Object.entries(JUNK)) {
        for (const f of TOP) cases.push([f + ': ' + kind, event({ [f]: junk })]);
        for (const f of BRIEFING) cases.push(['briefing ' + f + ': ' + kind, event({ briefing: { exit: 'Gate', rally: 'Tree', [f]: junk } })]);
        for (const f of STEP) cases.push(['step ' + f + ': ' + kind, event({}, [{ pack: 'p', [f]: junk }, {}])]);
    }
    for (const [what, body] of cases) {
        expect((await open(page, FIRST)).title).toBe('First');
        const r = await open(page, body);
        if (r.mode === 'input') { // only a title or zone that is empty: those were always needed
            expect(what).toMatch(/^(title|timezone): (zero|no|empty)$/);
            expect(r.inputError, what).toContain('missing required fields');
            continue;
        }
        expect(r.all, what).not.toMatch(/first/i);
        expect(r.steps, what).toBe(2);
        expect(r.count, what).toBe('2 actions');
        expect(r.start, what).not.toBe('');
        expect(r.summary, what).toContain('Conductor script: 2 steps');
        expect(r.canPlay, what).toBe(true);
        expect(r.lines.length, what).toBeGreaterThan(0);
        for (const line of r.lines) expect(line, what).not.toMatch(/undefined|null|\[object/);
    }
});

test('times and steps that cannot be read are refused with a sentence', async ({ page }) => {
    for (const [what, body, says] of [
        ['start', event({ startTime: { toString: 1 } }), 'startTime is not a valid date'],
        ['step time', event({}, [{}, { time: { toString: 1 } }]), 'Action 2 has no valid time'],
        ['steps', event({ timeline: 'abc' }), 'missing required fields: timeline'],
        ['steps as an object', event({ timeline: { length: 2 } }), 'missing required fields: timeline'],
        ['a step', event({ timeline: [null] }), 'Action 1 has no valid time'],
    ]) {
        await open(page, FIRST);
        const r = await open(page, body);
        expect(r.mode, what).toBe('input');
        expect(r.inputError, what).toContain(says);
    }
});

test('an odd but harmless field: it opens and says what it always said', async ({ page }) => {
    const says = async (top, steps) => (await open(page, event(top, steps))).lines.filter(l => l !== 'Get ready');
    expect(await says({ title: 2027, extra: { deep: [1] } }, [{ action: 5, id: 7 }, { action: 'Go', unknown: true }]))
        .toEqual(['5!', 'Get ready to 5', 'Go!', 'Get ready to go']);
    await expect(page.locator('#preview-title')).toHaveText('2027');
    expect(await says({}, [{ noticeSeconds: '20' }, { noticeSeconds: '' }])).toEqual(['Step 1!', 'Get ready to step 1', 'Step 2!']);
    await expect(page.locator('#preview-actions li').first()).toContainText('About 20 s before');
    expect(await says({}, [{ countdownSeconds: ['5', '4'] }, { announceActionName: 0 }])).toEqual(['Step 1!', 'Get ready to step 1', 'Step 2!']);
    await expect(page.locator('#preview-actions li').first()).toContainText('Beeps: 5, 4');
    expect(await says({ defaultMode: 'clip' }, [{ fallbackText: 10 }, { fallbackText: 0 }])).toEqual(['10', 'Step 2']);

    const until = await open(page, event({ repeatUntil: Date.parse(at(200)) }));
    expect(until.summary).toContain('It repeats.');
    expect(until.event.endTime).toBe(at(200));
    // A date that is none used to stop "Restart" with an error
    const noDate = await open(page, event({ repeatUntil: 'later' }));
    expect(noDate.event.repeatUntil).toBe(null);
});

test('if drawing fails all the same, it says so, shows nothing old, and cannot be played', async ({ page }) => {
    await open(page, FIRST);
    await page.evaluate(() => { window.__real = summaryText; summaryText = () => { throw new Error('made to fail'); }; });
    const r = await open(page, event());
    expect(r.mode).toBe('preview');
    expect(r.all).not.toMatch(/first|Second|Step 1/i);
    expect(r.canPlay).toBe(false);
    await expect(page.locator('#preview-banner')).toContainText('This event can’t be shown');
    await expect(page.locator('#btn-go-live')).toBeDisabled();
    await page.evaluate(() => { summaryText = window.__real; });
    expect((await open(page, FIRST)).canPlay).toBe(true);
    await expect(page.locator('#preview-banner')).toBeHidden();
});

test('the role on the Live and Practice briefing is this event\'s, not the last one\'s', async ({ page }) => {
    const practise = async (body) => {
        await open(page, body);
        await page.click('#btn-start-practice');
        await onScreen(page, 'practice');
        return page.locator('#practice-briefing').textContent();
    };
    expect(await practise(FIRST)).toContain('first role');
    expect(await practise(event({ briefing: { exit: 'Gate' } }))).not.toContain('first role');
});

test('steps that share an id are all said, and the code itself goes on unchanged', async ({ page }) => {
    const body = event({}, [{ id: 'dup', action: 'Wave' }, { id: 'dup', action: 'Bow' }, { id: 'own', action: 'Clap' }, { id: 'dup', action: 'Leave' }]);
    await open(page, body);
    const r = await page.evaluate(async () => {
        const e = state.event;
        const said = [];
        const live = createAudioService();
        live.setRobotCueId((style, text) => text);
        live.setResourcePackResolver((cueId) => { said.push(cueId); return true; });
        const meta = computeActionMeta(e.timeline, 10);
        for (let now = e.timeline[0].timeMs - 15000; now < e.timeline[3].timeMs + 1000; now += 100) {
            for (const a of e.timeline) live.announceAction(a, calculateTimeUntilPrecise(a, now), 10, 1, {}, 0, meta.get(a.id).groupStartFlag);
        }
        return { said, ids: e.timeline.map(a => a.id) };
    });
    expect(r.said).toEqual(['Get ready to wave', 'Wave!', 'Get ready to bow', 'Bow!', 'Get ready to clap', 'Clap!', 'Get ready to leave', 'Leave!']);
    expect(new Set(r.ids).size).toBe(4);
    expect([r.ids[0], r.ids[2]]).toEqual(['dup', 'own']);

    // A signed text keeps its ids, and its signature
    const mine = await newSigner();
    const { text, code } = await sign(mine, {}, body);
    await page.evaluate((c) => { location.hash = c; }, code);
    await expect(page.locator('#code-status')).toHaveAttribute('data-status', 'first-seen');
    expect(await page.evaluate(async () => originalText(decodeEvent(await getShareEncoded())))).toBe(text);
});
