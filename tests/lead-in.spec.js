const { test, expect } = require('@playwright/test');

// ═════════════════════════════════════════════════════════════════════
// The spoken warning before each step. An event may replace "Get ready
// to" (leadIn) or say only those words (leadInAlone). Defaults add
// nothing to the link.
// ═════════════════════════════════════════════════════════════════════

test.use({ serviceWorkers: 'block' });

test.beforeEach(async ({ page }) => {
    await page.goto('/');
});

// Encoded by the app before leadIn existed, from the event in the first test.
const OLD_LINK = 'v1_H4sIAAAAAAAAA32PwUoDMRCGX6Xk3MpsxSJ7K56tgisFxcOYTOlANiPZyYqWvruTuu5RyCVfvv-fyckpayTXuocYFjRSUrd0g2LWjvvK17DerOB61dx0zW0LYOcKAF5MUzO-JVXrububQOQKXk-Og3Gc6P9F6JUlmbPHkRaRDnUJLIFlm5KU5C2vuZDB6b69JHbYzy-Dfl3-kST3GC1_xA9l_4iqlGt3kPJuxvlt6QIdsETdiQn0RF5SGFzbwO-ue05BPme8gTlwL6GO8IWsf-ShYPxDnH2JmN35B2KRqq1SAQAA';

test('an event without a custom warning encodes and reads as before', async ({ page }) => {
    const r = await page.evaluate((link) => {
        const base = {
            title: 'Old event', startTime: '2026-03-15T18:00:00.000Z', timezone: 'UTC',
            timeline: [{ id: 'a', time: '2026-03-15T18:00:00.000Z', action: 'Wave left' }],
        };
        const defaults = { ...base, leadIn: 'Get ready to', leadInAlone: false };
        const ev = embeddedEventToEvent(decodeEvent(link));
        return {
            plain: encodeEmbeddedEvent(validateAndComplete(base)),
            defaults: encodeEmbeddedEvent(validateAndComplete(defaults)),
            reshared: encodeEvent(ev) === encodeEvent(embeddedEventToEvent(validateAndComplete(defaults))),
            leadIn: ev.leadIn, alone: ev.leadInAlone,
        };
    }, OLD_LINK);
    expect(r.plain).toBe(OLD_LINK);
    expect(r.defaults).toBe(OLD_LINK);
    expect(r.reshared).toBe(true);
    expect(r.leadIn).toBe(null);
    expect(r.alone).toBe(false);
});

test('a custom warning survives the link, conversions, repeats and drafts', async ({ page }) => {
    const r = await page.evaluate(() => {
        const src = {
            title: 'T', startTime: '2026-03-15T18:00:00.000Z', timezone: 'UTC',
            timeline: [{ time: '2026-03-15T18:00:00.000Z', action: 'Wave' }],
            repeatCount: 3, leadIn: '  Hup\n', leadInAlone: true,
        };
        const ev = embeddedEventToEvent(validateLocalEvent(src));
        const back = embeddedEventToEvent(decodeEvent(encodeEvent(ev)));
        const run = expandRepeats(back);
        const draft = validateDraft({ leadIn: 'Hup', leadInAlone: true, actions: [] });
        const bad = validateDraft({ leadIn: 7, leadInAlone: 'yes', actions: [] });
        const long = validateDraft({ leadIn: 'x'.repeat(50), actions: [] });
        return {
            back: [back.leadIn, back.leadInAlone], run: [run.leadIn, run.leadInAlone, run.timeline.length],
            draft: [draft.draft.leadIn, draft.draft.leadInAlone, draft.warnings.length],
            bad: [bad.draft.leadIn, bad.draft.leadInAlone, bad.warnings.length],
            long: [long.draft.leadIn.length, long.warnings.length],
        };
    });
    expect(r.back).toEqual(['Hup', true]);
    expect(r.run).toEqual(['Hup', true, 3]);
    expect(r.draft).toEqual(['Hup', true, 0]);
    expect(r.bad).toEqual(['', false, 2]);
    expect(r.long).toEqual([40, 1]);
});

test('a link with a wrong or overlong value still opens', async ({ page }) => {
    const r = await page.evaluate(() => {
        const open = (extra) => {
            const out = decodeEvent(encodeEmbeddedEvent({
                title: 'T', startTime: '2026-03-15T18:00:00.000Z', timezone: 'UTC',
                timeline: [{ time: '2026-03-15T18:00:00.000Z', action: 'Wave' }], ...extra,
            }));
            return [out.leadIn, out.leadInAlone];
        };
        return {
            wrong: open({ leadIn: { a: 1 }, leadInAlone: 'false' }),
            long: open({ leadIn: 'a\u0007b ' + 'c'.repeat(60) }),
            empty: open({ leadIn: ' \r\n ' }),
            silent: open({ leadIn: '\u200b \u2800' }),
        };
    });
    expect(r.wrong).toEqual([null, null]);
    expect(r.long).toEqual(['a b ' + 'c'.repeat(36), null]);
    expect(r.empty).toEqual([null, null]);
    expect(r.silent).toEqual([null, null]);
});

test('text format headers set the warning', async ({ page }) => {
    const r = await page.evaluate(() => {
        const parse = (headers) => {
            const out = parseEventInput('Title: T\nStart: 2026-03-15 2:00 PM\n' + headers + '\n0:10 Wave left');
            return { leadIn: out.leadIn, alone: out.leadInAlone,
                notes: out.parseWarnings.notes, skipped: out.parseWarnings.skipped };
        };
        return {
            set: parse('Lead-in: Hup\nLead-in only: yes'),
            alias: parse('lead in: Hup\nLeadin only: no'),
            bad: parse('Lead-in: ' + 'x'.repeat(41) + '\nLead-in only: maybe'),
        };
    });
    expect(r.set).toEqual({ leadIn: 'Hup', alone: true, notes: [], skipped: [] });
    expect(r.alias).toEqual({ leadIn: 'Hup', alone: null, notes: [], skipped: [] });
    expect(r.bad.leadIn).toBe('x'.repeat(40));
    expect(r.bad.alone).toBe(null);
    expect(r.bad.notes.length).toBe(2);
});

test('typed warnings are the same words when listed, baked and spoken', async ({ page }) => {
    const r = await page.evaluate(() => {
        const start = 1000000000000;
        const run = (defs) => {
            const svc = createAudioService();
            const id = (style, text) => style + ':' + text;
            svc.setRobotCueId(id);
            svc.setMuted(true);
            const timeline = [createTimelineAction({ id: 'a', timeMs: start + 30000,
                time: new Date(start + 30000).toISOString(), action: 'Wave left' })];
            const meta = new Map([['a', { gapFromPrev: Infinity, groupStartFlag: true,
                groupTexts: ['Wave left', 'Jump', 'Sit'] }]]);
            const notice = (list) => list.filter(c => c.startsWith('notice:'));
            const bake = (from) => notice(svc.computeCueSchedule(timeline, 10, meta, from, defs,
                () => true, (pack, cue) => cue.includes(',') ? 3 : 0.5).filter(e => e.kind === 'packCue').map(e => e.cueId));
            const listed = svc.robotLinesForTimeline(timeline, 10, meta, defs)
                .filter(l => l.style === 'notice').map(l => l.text);
            // The live path with no pack and no prepared lines: phone speech.
            svc.setRobotCueId(null);
            const spoken = svc.announceAction(timeline[0], 10, 10, 1, defs, Infinity, true,
                Infinity, false, ['Wave left', 'Jump']);
            svc.setRobotCueId(id);
            // Joining 0.8 s before the trigger leaves room for the short line only.
            return { listed, baked: bake(start), late: bake(start + 29200), spoken };
        };
        return { plain: run({}), hup: run({ leadIn: 'Hup' }), alone: run({ leadIn: 'Hup', leadInAlone: true }) };
    });
    expect(r.plain).toEqual({
        listed: ['Get ready to wave left, jump and sit', 'Get ready'],
        baked: ['notice:Get ready to wave left, jump and sit'],
        late: ['notice:Get ready'],
        spoken: 'notice: "Get ready to wave left and jump"',
    });
    expect(r.hup).toEqual({
        listed: ['Hup wave left, jump and sit', 'Hup'],
        baked: ['notice:Hup wave left, jump and sit'],
        late: ['notice:Hup'],
        spoken: 'notice: "Hup wave left and jump"',
    });
    expect(r.alone).toEqual({
        listed: ['Hup', 'Hup'], baked: ['notice:Hup'], late: ['notice:Hup'], spoken: 'notice: "Hup"',
    });
});

test('a recorded lead-in plays for its own words, and alone plays without the step clips', async ({ page }) => {
    const r = await page.evaluate(() => {
        const start = 1000000000000;
        const svc = createAudioService();
        svc.setRobotCueId((style, text) => style + ':' + text);
        const played = [];
        const step = (extra) => createTimelineAction({ id: 'a', timeMs: start + 30000,
            time: new Date(start + 30000).toISOString(), action: 'Wave', pack: 'p', cue: 'wave', ...extra });
        const has = (recorded) => (pack, cue) => pack === '__robot' || recorded.includes(cue);
        const bake = (action, defs, recorded) => svc.computeCueSchedule([action], 10, null, start, defs,
            has(recorded), () => 0.5).filter(e => e.offsetSec < 30 && e.kind === 'packCue').map(e => e.cueId);
        const speak = (defs) => {
            svc.reset();
            svc.setResourcePackResolver((cue) => { played.push(cue); return !cue.includes(':'); });
            return svc.announceAction(step(), 10, 10, 1, defs);
        };
        const both = ['prep-lead', 'wave'];
        const otherWords = { baked: bake(step(), { leadIn: 'Hup' }, both), alone: bake(step(), { leadIn: 'Hup', leadInAlone: true }, both) };
        svc.setLeadWordsProvider(() => 'Hup');
        const ownWords = { baked: bake(step(), { leadIn: 'hup' }, both), usual: bake(step(), {}, both) };
        svc.setLeadWordsProvider(() => null);
        const result = {
            otherWords, ownWords,
            stitched: bake(step(), {}, both),
            alone: bake(step(), { leadInAlone: true }, ['prep-lead', 'wave']),
            leadOnly: bake(step({ cue: null }), { leadInAlone: true }, ['prep-lead']),
            clip: bake(step({ mode: 'clip' }), { leadInAlone: true }, ['prep-lead', 'wave']),
            live: speak({ leadInAlone: true }),
            played: played.slice(),
        };
        speak({ leadIn: 'Hup', leadInAlone: true });
        return { ...result, playedForOtherWords: played.slice(result.played.length) };
    });
    expect(r.otherWords).toEqual({ baked: ['notice:Hup wave'], alone: ['notice:Hup'] });
    expect(r.ownWords).toEqual({ baked: ['prep-lead', 'wave'], usual: ['notice:Get ready to wave'] });
    expect(r.playedForOtherWords).toEqual(['notice:Hup']);
    expect(r.stitched).toEqual(['prep-lead', 'wave']);
    expect(r.alone).toEqual(['prep-lead']);
    expect(r.leadOnly).toEqual(['prep-lead']);
    expect(r.clip).toEqual([]);
    expect(r.live).toBe('notice-pack: "wave"');
    expect(r.played).toEqual(['prep-lead']);
});
