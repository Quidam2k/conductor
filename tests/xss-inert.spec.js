const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

// ═════════════════════════════════════════════════════════════════════
// Hostile links render inert (v81). An event is data: nothing in a link,
// a pack event or a draft may become markup or code. The bug: a step's
// `style` went raw into `class="action-dot ${style}"` inside innerHTML,
// so a link a stranger made could run script on the recipient's phone.
// ═════════════════════════════════════════════════════════════════════

const P = '"><img src=x onerror="window.__pwned++;alert(1)">';
const S = '<script>window.__pwned++<\/script>';
const J = 'javascript:window.__pwned++';  // in fields shown as text and a pack fallback
const SVG = '<svg onload="window.__pwned++">';

test.use({ serviceWorkers: 'block' });

let dialogs;
test.beforeEach(async ({ page }) => {
    dialogs = [];
    page.on('dialog', d => { dialogs.push(d.message()); d.dismiss().catch(() => {}); });
    await page.addInitScript(() => {
        if (window.speechSynthesis) {
            const mute = {
                speaking: false, pending: false, paused: false,
                speak() {}, cancel() {}, pause() {}, resume() {},
                getVoices() { return []; },
                addEventListener() {}, removeEventListener() {},
                onvoiceschanged: null,
            };
            try { Object.defineProperty(window, 'speechSynthesis', { value: mute, configurable: true }); } catch (e) {}
        }
        window.__pwned = 0;
    });
});

async function waitForScreen(page, id) {
    await expect(page.locator('#' + id)).toHaveClass(/active/, { timeout: 5000 });
}

/** A raw event object whose every free-text and fixed-choice field is hostile. */
function hostileEvent(startMs) {
    const t = (s) => new Date(startMs + s * 1000).toISOString();
    return {
        title: 'T' + P + S,
        description: 'D' + P,
        startTime: t(0),
        timezone: 'UTC',
        briefing: { role: P, event: S, exit: P, exitCoords: P, rally: S, rallyCoords: '1,2', abort: J, notes: S },
        defaultMode: P,
        defaultHapticMode: P,
        visualMode: P,
        timeline: [
            { time: t(0), action: 'A1' + P, style: P, hapticPattern: P, mode: P, pack: P, cue: S, fallbackText: J },
            { time: t(30), action: 'A2' + S, style: SVG, color: P, icon: S },
        ],
    };
}

/** Encode a raw object the way the app does (v1_ + base64url(gzip(json))), skipping any model cleanup. */
function rawCode(page, obj) {
    return page.evaluate((o) => {
        const bytes = pako.gzip(JSON.stringify(o));
        let bin = '';
        for (const b of bytes) bin += String.fromCharCode(b);
        return 'v1_' + btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    }, obj);
}

/** The pack hint renders after an async pack lookup; it shows the hostile pack name as text. */
async function waitForPackHint(page) {
    await expect(page.locator('#preview-pack-hint')).toBeVisible({ timeout: 5000 });
    await expect(page.locator('#preview-pack-hint')).toContainText('<img src=x');
}

async function expectInert(page) {
    await page.waitForTimeout(300); // an onerror/onload would have fired by now
    const r = await page.evaluate(() => ({
        pwned: window.__pwned,
        injected: document.body.querySelectorAll('img[src="x"], [onerror], [onload], svg[onload]').length,
        scripts: [...document.querySelectorAll('script')].filter(s => s.textContent.includes('__pwned')).length,
        dots: [...document.querySelectorAll('.action-dot')].map(d => d.className),
    }));
    expect(r.pwned).toBe(0);
    expect(dialogs).toEqual([]);
    expect(r.injected).toBe(0);
    expect(r.scripts).toBe(0);
    for (const c of r.dots) expect(c).toMatch(/^action-dot (normal|emphasis|alert)$/);
}

test('hostile link: preview shows the text and runs nothing', async ({ page }) => {
    await page.goto('/');
    const code = await rawCode(page, hostileEvent(Date.now() + 3600000));
    await page.goto('/#' + code);
    await waitForScreen(page, 'screen-preview');
    await waitForPackHint(page);
    await expectInert(page);
    await expect(page.locator('#preview-title')).toContainText('<img src=x');
    await expect(page.locator('#preview-actions')).toContainText('A1"><img');
    await expect(page.locator('#preview-actions .action-dot')).toHaveCount(2);
});

test('decoder drops unknown fixed-choice values, keeps text verbatim', async ({ page }) => {
    await page.goto('/');
    const code = await rawCode(page, hostileEvent(Date.now() + 3600000));
    const evt = await page.evaluate((c) => decodeEvent(c), code);
    for (const a of evt.timeline) {
        expect(['normal', 'emphasis', 'alert']).toContain(a.style);
        expect(['single', 'double', 'triple']).toContain(a.hapticPattern);
        expect(['cue', 'clip', null]).toContain(a.mode);
    }
    expect(evt.defaultMode).toBe('cue');
    expect(evt.defaultHapticMode).toBeNull();
    expect(evt.visualMode).toBe('circular');
    expect(evt.title).toBe('T' + P + S);
    expect(evt.timeline[0].action).toBe('A1' + P);
});

test('links already shared open the same', async ({ page }) => {
    await page.goto('/');
    const { code, back } = await page.evaluate(() => {
        const start = Date.now() + 3600000;
        const t = (s) => new Date(start + s * 1000).toISOString();
        const event = embeddedEventToEvent({
            title: 'Legit', startTime: t(0), timezone: 'UTC',
            defaultMode: 'clip', defaultHapticMode: 'countdown',
            timeline: [
                createTimelineAction({ time: t(0), action: 'One', style: 'emphasis', hapticPattern: 'triple', mode: 'clip' }),
                createTimelineAction({ time: t(20), action: 'Two', style: 'alert', hapticPattern: 'single', mode: null }),
            ],
        });
        const code = encodeEvent(event);
        return { code, back: decodeEvent(code) };
    });
    expect(back.defaultMode).toBe('clip');
    expect(back.defaultHapticMode).toBe('countdown');
    expect(back.timeline.map(a => [a.style, a.hapticPattern, a.mode]))
        .toEqual([['emphasis', 'triple', 'clip'], ['alert', 'single', null]]);

    await page.goto('/#' + code);
    await waitForScreen(page, 'screen-preview');
    const dots = await page.locator('#preview-actions .action-dot').evaluateAll(els => els.map(e => e.className));
    expect(dots).toEqual(['action-dot emphasis', 'action-dot alert']);
});

// Made by v80 (the encoder this fix leaves alone): every fixed-choice value
// the editor and text format can write. It must decode to the same values.
const V80_LINK = 'v1_H4sIAAAAAAAAA6WQMU_EMAyF_wrKXFBakJBuO7GwHDCUBcRgkkCtS5Mqce4Ep_53nCqcDlF1AMmLn59fvvggCMkasRL3Vp9ZdFtRiUgQqMU-y41srs9lzdXWzUpKrgsp5RPbiB2f3mXXY3tTBI5g4fkgULMOdZGXk0ARepcheJnbpNGvnfPJKd6kkAyLpV9P3jvoj5NIH9MPTD90EDFyQgcDoXoAIhNyLgUcbI7uvc5WZXEQY_VN2SxQNr8p273_OyVYE2gGMaJ7_4GYzAnh5QLh1QxhF8w_Lul86MHOQGqfXtkxvlRCmzdIlm4nx6Ywcy5pv3fiON-cHLwSO4wJbNF2fAhU_M74BTQwgJuGAgAA';

test('a link made by v80 decodes to the same values', async ({ page }) => {
    await page.goto('/');
    const evt = await page.evaluate((c) => decodeEvent(c), V80_LINK);
    expect(evt.defaultMode).toBe('clip');
    expect(evt.defaultHapticMode).toBe('countdown');
    expect(evt.visualMode).toBe('vertical');
    expect(evt.timeline.map(a => [a.action, a.style, a.hapticPattern, a.mode])).toEqual([
        ['One', 'emphasis', 'triple', 'clip'],
        ['Two', 'alert', 'single', 'cue'],
        ['Three', 'normal', 'double', null],
    ]);
});

test('pack event that skips the link decoder is inert in preview', async ({ page }) => {
    await page.goto('/');
    await page.evaluate((raw) => {
        state.event = embeddedEventToEvent(raw);
        transitionTo('preview');
    }, hostileEvent(Date.now() + 3600000));
    await waitForScreen(page, 'screen-preview');
    await expect(page.locator('#preview-actions .action-dot')).toHaveCount(2);
    await expect(page.locator('#preview-actions')).toContainText('A1"><img');
    await expect(page.locator('#preview-actions')).toContainText('A2<script>');
    await waitForPackHint(page);
    await expectInert(page);
});

test('hostile draft is inert in the editor timeline and review', async ({ page }) => {
    await page.goto('/');
    await page.evaluate(({ P, S, SVG }) => {
        const d = new Date(Date.now() + 3600000);
        const pad = (n) => String(n).padStart(2, '0');
        state.editor.title = 'T' + P;
        state.editor.description = S;
        state.editor.timezone = 'UTC';
        state.editor.startDateTime = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate())
            + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes());
        state.editor.actions = [
            { offsetSeconds: 0, action: 'A1' + P, style: P, hapticPattern: P, mode: P },
            { offsetSeconds: 30, action: 'A2' + S, style: SVG },
        ];
        state.editor.editingIndex = -1;
        state.editor.expandedIndex = 0; // also renders the details rows
        transitionTo('editor-timeline');
    }, { P, S, SVG });
    await waitForScreen(page, 'screen-editor-timeline');
    await expect(page.locator('#ed-action-list .action-dot')).toHaveCount(2);
    await expectInert(page);

    await page.evaluate(() => transitionTo('editor-review'));
    await waitForScreen(page, 'screen-editor-review');
    await expect(page.locator('#review-actions .action-dot')).toHaveCount(2);
    await expectInert(page);
});

// ── v82: every way in is normalized, not just rendered safely ────────

/** A minimal stored (uncompressed) zip, for importing a test pack the real way. */
function storedZip(files) {
    const zlib = require('zlib');
    const locals = [], centrals = [];
    let offset = 0;
    for (const [name, text] of Object.entries(files)) {
        const nameBuf = Buffer.from(name), data = Buffer.from(text);
        const crc = zlib.crc32(data);
        const head = Buffer.alloc(30);
        head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4);
        head.writeUInt32LE(crc, 14); head.writeUInt32LE(data.length, 18); head.writeUInt32LE(data.length, 22);
        head.writeUInt16LE(nameBuf.length, 26);
        const cen = Buffer.alloc(46);
        cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6);
        cen.writeUInt32LE(crc, 16); cen.writeUInt32LE(data.length, 20); cen.writeUInt32LE(data.length, 24);
        cen.writeUInt16LE(nameBuf.length, 28); cen.writeUInt32LE(offset, 42);
        locals.push(head, nameBuf, data);
        centrals.push(cen, nameBuf);
        offset += 30 + nameBuf.length + data.length;
    }
    const cd = Buffer.concat(centrals);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(centrals.length / 2, 8); end.writeUInt16LE(centrals.length / 2, 10);
    end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
    return [...Buffer.concat([...locals, cd, end])];
}

test('hostile pack event is normalized when loaded from the pack list', async ({ page }) => {
    const broken = { title: 'No steps', startTime: new Date().toISOString(), timezone: 'UTC', timeline: [] };
    const zip = storedZip({
        'manifest.json': JSON.stringify({
            id: 'c2-hostile', name: 'C2 hostile', cues: {},
            events: [{ name: 'Hostile', file: 'events/h.json' }, { name: 'Broken', file: 'events/b.json' }],
        }),
        'events/h.json': JSON.stringify(hostileEvent(Date.now() + 3600000)),
        'events/b.json': JSON.stringify(broken),
    });
    await page.goto('/');
    await page.evaluate(async (bytes) => {
        await packManager.importPackWithValidation(new Uint8Array(bytes).buffer);
        transitionTo('packs');
    }, zip);
    await waitForScreen(page, 'screen-packs');

    // An event the app cannot play says so and stays on the pack list.
    await page.locator('.pack-event-item', { hasText: 'Broken' }).locator('.pack-event-load').click();
    await expect(page.locator('#packs-banner')).toBeVisible();
    await expect(page.locator('#packs-banner')).toContainText('cannot be loaded');
    await waitForScreen(page, 'screen-packs');

    await page.locator('.pack-event-item', { hasText: 'Hostile' }).locator('.pack-event-load').click();
    await waitForScreen(page, 'screen-preview');
    const ev = await page.evaluate(() => ({
        steps: state.event.timeline.map(a => [a.action, a.style, a.hapticPattern, a.mode, a.fallbackText]),
        modes: [state.event.defaultMode, state.event.defaultHapticMode, state.event.visualMode],
        title: state.event.title,
        zoom: state.event.timeWindowSeconds,
    }));
    expect(ev.steps).toEqual([
        ['A1' + P, 'normal', 'double', null, J],
        ['A2' + S, 'normal', 'double', null, null],
    ]);
    expect(ev.modes).toEqual(['cue', null, 'circular']);
    expect(ev.title).toBe('T' + P + S); // text is kept exactly, only shown as text
    expect(ev.zoom).toBe(null);          // no zoom in the pack: still zooms to fit
    await expectInert(page);

    // Back on the pack list, the earlier error is gone.
    await page.evaluate(() => transitionTo('packs'));
    await waitForScreen(page, 'screen-packs');
    await expect(page.locator('#packs-banner')).toBeHidden();
});

test('hostile saved draft is normalized when opened, text kept', async ({ page }) => {
    await page.goto('/');
    const ed = await page.evaluate(async ({ P, S }) => {
        const saved = await draftManager.saveDraft({
            title: 'T' + P, description: S, startDateTime: '2030-01-01T12:00', timezone: 'UTC',
            repeatCount: 'lots', codaGapSeconds: -5, defaultMode: P,
            actions: [
                { offsetSeconds: 0, action: 'A1' + P, style: P, hapticPattern: P, mode: P, countdown: 'yes', pack: 7, cue: S },
                { offsetSeconds: 'x', action: 'A2' + S, style: 'alert', hapticPattern: 'triple', mode: 'clip', recordingNote: 'kept' },
                null,
            ],
        });
        await loadDraft(saved.id);
        return JSON.parse(JSON.stringify(state.editor));
    }, { P, S });
    expect(ed.title).toBe('T' + P);
    expect(ed.description).toBe(S);
    expect(ed.repeatCount).toBe(null);
    expect(ed.codaGapSeconds).toBe(null);
    expect(ed.defaultMode).toBe('cue');
    expect(ed.actions).toEqual([
        { offsetSeconds: 0, action: 'A1' + P, style: 'normal', hapticPattern: 'double', mode: null, countdown: true, pack: '7', cue: S },
        { offsetSeconds: 0, action: 'A2' + S, style: 'alert', hapticPattern: 'triple', mode: 'clip', recordingNote: 'kept' },
    ]);
    await waitForScreen(page, 'screen-editor-info');
    await expectInert(page);
});

test('drafts the editor saved open exactly as before', async ({ page }) => {
    await page.goto('/');
    const r = await page.evaluate(async () => {
        // Shapes the editor writes (collectDraftFromEditor is unchanged since v80),
        // plus an older one from before repeats, playback modes and fresh takes.
        const current = {
            title: 'Wave practice', description: 'Meet at the fountain', startDateTime: '2030-03-15T14:00',
            timezone: 'America/New_York', repeatUntil: '', repeatCount: 1200, codaGapSeconds: 5, defaultMode: 'clip',
            actions: [
                { offsetSeconds: 0, action: 'Get ready', style: 'normal', hapticPattern: 'double', countdown: false, audioAnnounce: true },
                { offsetSeconds: 15, action: 'Wave left', style: 'emphasis', hapticPattern: 'single', mode: 'cue',
                  countdown: true, audioAnnounce: true, pack: 'my-voice', cue: 'wave-left', fallbackText: 'Wave left', freshTake: false },
                { offsetSeconds: 42.5, action: 'Jump!', style: 'alert', hapticPattern: 'triple', mode: null,
                  countdown: true, audioAnnounce: true, pack: null, cue: null, fallbackText: null, freshTake: true },
            ],
        };
        const older = {
            title: 'Old draft', description: '', startDateTime: '2026-02-20T19:30', timezone: 'UTC',
            actions: [{ offsetSeconds: 0, action: 'Freeze', style: 'normal', hapticPattern: 'double', countdown: false, audioAnnounce: true }],
        };
        const out = [];
        for (const d of [current, older]) {
            const before = JSON.stringify(d); // snapshot first: validateDraft must not touch its input either
            const v = validateDraft(d);
            const saved = await draftManager.saveDraft(d);
            await loadDraft(saved.id);
            out.push({ same: JSON.stringify(v.draft) === before && JSON.stringify(d) === before, warnings: v.warnings,
                       actions: JSON.parse(JSON.stringify(state.editor.actions)), expected: JSON.parse(before).actions });
        }
        return out;
    });
    // 1200 cycles opens as 1200 (kept, not cut); Step 1 names the limit on save.
    for (const x of r) {
        expect(x.same).toBe(true);
        expect(x.warnings).toEqual([]);
        expect(x.actions).toEqual(x.expected);
    }
});

test('a draft over the repeat limit opens as saved, and Step 1 names the limit', async ({ page }) => {
    await page.goto('/');
    const r = await page.evaluate(async () => {
        const saved = await draftManager.saveDraft({
            title: 'Long loop', description: '', startDateTime: '2030-03-15T14:00', timezone: 'UTC',
            repeatUntil: '', repeatCount: 1200, codaGapSeconds: 0, defaultMode: 'cue',
            actions: [{ offsetSeconds: 0, action: 'Step', style: 'normal', hapticPattern: 'double', countdown: false, audioAnnounce: true }],
        });
        await loadDraft(saved.id);
        await new Promise(res => setTimeout(res, 50));
        return { shown: $('ed-repeat-count').value, ok: saveEditorInfo(), error: $('ed-info-error').textContent };
    });
    expect(r.shown).toBe('1200');
    expect(r.ok).toBe(false);
    expect(r.error).toBe('Repeat count can be at most 1000.');

    // A count is read as the number typed, never cut short ("2e3" is 2000, not 2).
    const typed = await page.evaluate(() => {
        const out = {};
        for (const v of ['2e3', '1000.5', '7']) {
            $('ed-repeat-count').value = v;
            out[v] = [saveEditorInfo(), $('ed-info-error').textContent];
        }
        return out;
    });
    expect(typed['2e3']).toEqual([false, 'Repeat count can be at most 1000.']);
    expect(typed['1000.5']).toEqual([false, 'Repeat count must be a whole number.']);
    expect(typed['7'][0]).not.toBe(false);
});

test('an editor-made event plays with the same defaults as before', async ({ page }) => {
    await page.goto('/');
    const r = await page.evaluate(() => {
        const d = new Date(Date.now() + 3600000);
        const pad = (n) => String(n).padStart(2, '0');
        Object.assign(state.editor, {
            title: 'Defaults', description: '', timezone: 'UTC', timeWindowSeconds: null,
            startDateTime: d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate())
                + 'T' + pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()),
            repeatUntil: '', repeatCount: null, codaGapSeconds: null, defaultMode: 'cue',
            actions: [
                { offsetSeconds: 0, action: 'One', style: 'emphasis', hapticPattern: 'single', countdown: true, audioAnnounce: true },
                { offsetSeconds: 20, action: 'Two', style: 'normal', hapticPattern: 'double', mode: 'clip', countdown: false, audioAnnounce: true },
            ],
        });
        finalizeEditorEvent();
        const e = state.event;
        return {
            top: [e.timeWindowSeconds, e.defaultNoticeSeconds, e.defaultMode, e.visualMode, e.description, e.briefing, e.repeatCount],
            steps: e.timeline.map(a => [a.action, a.style, a.hapticPattern, a.mode, a.countdownSeconds, a.noticeSeconds]),
        };
    });
    expect(r.top).toEqual([null, 10, 'cue', 'circular', '', null, null]);
    expect(r.steps).toEqual([
        ['One', 'emphasis', 'single', null, [3, 2, 1], 10],
        ['Two', 'normal', 'double', 'clip', null, 10],
    ]);
});

test('a shared file only ever carries share-code characters', async ({ page }) => {
    await page.goto('/');
    const r = await page.evaluate(async () => {
        let refused = null;
        try { await buildBundledHTML("v1f_abc';window.__pwned++;'"); } catch (e) { refused = e.message; }
        const html = await buildBundledHTML('v1_ab\ncd');
        return { refused, ok: html.includes("location.hash='v1_abcd'") };
    });
    expect(r.refused).toBe('This event code cannot be put in a file.');
    expect(r.ok).toBe(true);
});

// ── Static lint ──────────────────────────────────────────────────────
// Every ${...} inside a template literal assigned to .innerHTML must be
// escaped, a known style class, or on this short list of values that are
// numbers or markup the app wrote itself.
const SAFE = new Map([
    ['index', 'action index, a number'],
    ['kind', "'main' | 'prep-lead', set by the app"],
    ['mins', 'a number'],
    ['secs', 'a number'],
    ['cueCount', 'a number'],
    ['actionCount', 'a number'],
    ['formatOffset(action.offsetSeconds)', 'formats a number'],
    ['idleHint', 'fixed app copy'],
    ['recordedHint', 'fixed app copy'],
    ['urlHtml', 'built above from escapeHtml, https-only'],
    ['eventsHtml', 'built above from escapeHtml'],
    ['freshTakeHtml', 'fixed app markup'],
    ["recordingBlockHtml(index, 'main', action)", 'fixed app markup, escapes its own values'],
    ["mins > 0 ? mins + ':' + String(secs).padStart(2,'0') : secs + 's'", 'step time from numbers'],
    ["events.length > 0 ? ' &middot; ' + events.length + ' event' + (events.length !== 1 ? 's' : '') : ''", 'a count'],
    ["manifest.id === syntheticPackId ? `<button class=\"pack-rename\" data-pack-name=\"${escapeHtml(manifest.name)}\">Rename</button>` : ''", 'app markup, name escaped'],
]);
const squash = (s) => s.replace(/\s+/g, '');
const SAFE_SQUASHED = new Set([...SAFE.keys()].map(squash));

/**
 * True when every value the expression can output is a quoted literal or a
 * number: a ternary whose branches are all literals, or plain arithmetic.
 */
function literalOnly(expr) {
    const lit = /^\s*(?:'(?:[^'\\]|\\.)*'|\d+)\s*$/;
    const q = expr.indexOf('?');
    if (q < 0) return /^[\d\s+\-*/%().]+$/.test(expr);
    // cond ? A : B, where B may itself be a ternary
    const rest = expr.slice(q + 1);
    const c = rest.indexOf(':');
    if (c < 0) return false;
    const a = rest.slice(0, c), b = rest.slice(c + 1);
    return lit.test(a) && (lit.test(b) || literalOnly(b));
}

/** Top-level ${...} expressions of the template literal starting at src[i] (a backtick). */
function templateExprs(src, i) {
    const out = [];
    let j = i + 1;
    while (j < src.length) {
        const ch = src[j];
        if (ch === '\\') { j += 2; continue; }
        if (ch === '`') return { exprs: out, end: j };
        if (ch === '$' && src[j + 1] === '{') {
            let depth = 1, k = j + 2;
            while (k < src.length && depth > 0) {
                const c = src[k];
                if (c === '`') { k = templateExprs(src, k).end + 1; continue; }
                if (c === "'" || c === '"') {
                    const q = c; k++;
                    while (k < src.length && src[k] !== q) k += src[k] === '\\' ? 2 : 1;
                    k++; continue;
                }
                if (c === '{') depth++;
                else if (c === '}') depth--;
                k++;
            }
            out.push({ expr: src.slice(j + 2, k - 1).trim(), at: j });
            j = k;
            continue;
        }
        j++;
    }
    return { exprs: out, end: j };
}

/** True when expr is exactly one call to an allowed helper, e.g. escapeHtml(x), with nothing after it. */
function wholeCall(expr, names) {
    const m = /^(\w+)\(/.exec(expr);
    if (!m || !names.includes(m[1])) return false;
    let depth = 0;
    for (let i = m[0].length - 1; i < expr.length; i++) {
        const c = expr[i];
        if (c === "'" || c === '"' || c === '`') {
            const q = c; i++;
            while (i < expr.length && expr[i] !== q) i += expr[i] === '\\' ? 2 : 1;
            continue;
        }
        if (c === '(') depth++;
        else if (c === ')' && --depth === 0) return i === expr.length - 1;
    }
    return false;
}

// Scope: template literals assigned straight to .innerHTML. Markup built by
// string concatenation is covered by the next lint.
test('innerHTML templates interpolate only escaped or known-safe values', () => {
    const docs = path.join(__dirname, '..', 'docs');
    const files = ['index.html', ...fs.readdirSync(path.join(docs, 'js')).filter(f => /^app-.*\.js$/.test(f)).map(f => 'js/' + f)];
    expect(files.length).toBeGreaterThan(1);
    const bad = [];
    let templates = 0;
    for (const file of files) {
        const src = fs.readFileSync(path.join(docs, file), 'utf8');
        const lineOf = (pos) => src.slice(0, pos).split('\n').length;
        const re = /\.innerHTML\s*=\s*`/g;
        let m;
        while ((m = re.exec(src))) {
            templates++;
            const { exprs } = templateExprs(src, m.index + m[0].length - 1);
            for (const { expr, at } of exprs) {
                if (wholeCall(expr, ['escapeHtml', 'styleClass'])) continue;
                if (SAFE_SQUASHED.has(squash(expr))) continue;
                if (literalOnly(expr)) continue;
                bad.push(file + ' line ' + lineOf(at) + ': ${' + expr + '}');
            }
        }
    }
    expect(templates).toBeGreaterThanOrEqual(6); // 6 at v81: the scan is really finding them
    expect(bad).toEqual([]);
});

// ── Concatenation lint ───────────────────────────────────────────────
// Every value that reaches an HTML sink (innerHTML / outerHTML assignment,
// insertAdjacentHTML) is followed back through `+`, ternaries, builder
// variables (html += ...), push-and-join arrays, map(...).join(...) and
// *Html() helpers, and must end in a literal, an escape call, or a value on
// SAFE_CONCAT. A plain name is only trusted inside the function named with
// it ('fn:name'), so the same name elsewhere is still checked. Builders
// (urlHtml, eventsHtml...) are traced, not trusted.
const SAFE_CONCAT = new Map([
    ['showPreflight:r.status', "preflight status: 'ok' | 'warn' | 'fail', set by runPreflight"],
    ['showPreflight:PF_ICON[r.status]', 'fixed icon characters'],
    ['updatePracticePreflightLine:version', 'build label read from the page itself'],
    ['updatePracticePreflightLine:total', 'a count'],
    ['updatePracticePreflightLine:missing', 'a count'],
    ['updatePracticePreflightLine:total - missing', 'a count'],
    ['briefingNavHtml:c.lat', 'a number: parseCoordPair matches digits, then range-checks'],
    ['briefingNavHtml:c.lng', 'a number: parseCoordPair matches digits, then range-checks'],
    ['recordingBlockHtml:index', 'parameter: callers pass -1 or a row index'],
    ['recordingBlockHtml:kind', "parameter: callers pass 'main' or 'prep-lead'"],
    ['createActionEditForm:index', 'parameter: the row index'],
    ['renderPackManager:Object.keys(manifest.cues).length', 'a count'],
    ['createDraftCard:draft.actions.length', 'a count: guarded by Array.isArray'],
]);
const SAFE_CONCAT_SQ = new Set([...SAFE_CONCAT.keys()].map(squash));
// From SAFE, only whole expressions; its bare names must be scoped above.
const SAFE_ALL = new Set([...SAFE.keys()].filter(k => !/^[A-Za-z_$][\w$]*$/.test(k)).map(squash));

/** Index just past the quoted string or template literal starting at src[i]. */
function skipQuoted(src, i) {
    if (src[i] === '`') return templateExprs(src, i).end + 1;
    let j = i + 1;
    while (j < src.length && src[j] !== src[i]) j += src[j] === '\\' ? 2 : 1;
    return j + 1;
}

/**
 * Walk src from i at bracket depth 0, skipping strings. visit(j) returns a
 * number to stop there, or undefined to go on. Stops early when a closing
 * bracket would take the depth below 0.
 */
function walkTop(src, i, visit) {
    let depth = 0;
    for (let j = i; j < src.length;) {
        const c = src[j];
        if (c === "'" || c === '"' || c === '`') { j = skipQuoted(src, j); continue; }
        if (c === '/' && src[j + 1] === '/') { j = src.indexOf('\n', j); if (j < 0) break; continue; }
        if ('([{'.includes(c)) depth++;
        else if (')]}'.includes(c) && --depth < 0) return j;
        else if (depth === 0) { const r = visit(j); if (r !== undefined) return r; }
        j++;
    }
    return src.length;
}

/** End of the statement starting at i (the ';' at depth 0). */
const stmtEnd = (src, i) => walkTop(src, i, j => (src[j] === ';' ? j : undefined));

/** Split src[from, to) at top-level separator characters; returns [{text, at}]. */
function splitTop(src, from, to, sep) {
    const seg = src.slice(0, to);
    const parts = [];
    let start = from;
    walkTop(seg, from, (j) => {
        if (src[j] !== sep) return undefined;
        if (sep === '+' && (src[j + 1] === '+' || src[j - 1] === '+')) return undefined;
        parts.push({ text: src.slice(start, j), at: start });
        start = j + 1;
        return undefined;
    });
    parts.push({ text: src.slice(start, to), at: start });
    return parts;
}

/** Index of the bracket matching the opener at src[i]. */
const matchClose = (src, i) => walkTop(src, i + 1, () => undefined);

function makeScanner(src) {
    const lineOf = (pos) => src.slice(0, pos).split('\n').length;
    const bad = [];
    const visited = new Set();

    /** Name of the innermost `function NAME(` whose body contains pos, or ''. */
    function enclosingFn(pos) {
        const re = /\bfunction\s+([A-Za-z_$][\w$]*)\s*\(/g;
        const found = [];
        let m;
        while ((m = re.exec(src)) && m.index < pos) found.push(m);
        for (let k = found.length - 1; k >= 0; k--) {
            const open = src.indexOf('{', matchClose(src, found[k].index + found[k][0].length - 1));
            if (open >= 0 && open < pos && matchClose(src, open) > pos) return found[k][1];
        }
        return '';
    }

    /** Nearest `let|const|var name =` before pos: {at, init: [start, end)} or null. */
    function findDecl(name, pos) {
        const re = new RegExp('\\b(?:let|const|var)\\s+' + name + '\\s*=\\s*', 'g');
        let m, found = null;
        while ((m = re.exec(src)) && m.index < pos) found = m;
        if (!found) return null;
        const s = found.index + found[0].length;
        return { at: found.index, start: s, end: stmtEnd(src, s) };
    }

    /** Every `<re>` match in [from, to): the index just past the match. */
    function matchesIn(re, from, to) {
        const out = [];
        re.lastIndex = from;
        let m;
        while ((m = re.exec(src)) && m.index < to) out.push(m.index + m[0].length);
        return out;
    }

    function check(from, to) {
        // Trim, keeping absolute offsets.
        while (from < to && /\s/.test(src[from])) from++;
        while (to > from && /\s/.test(src[to - 1])) to--;
        const expr = src.slice(from, to);
        if (!expr) return;
        if (SAFE_ALL.has(squash(expr)) || SAFE_CONCAT_SQ.has(squash(enclosingFn(from) + ':' + expr))
            || literalOnly(expr) || wholeCall(expr, ['escapeHtml', 'styleClass'])) return;
        if (/^(?:'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|\d+(?:\.\d+)?)$/.test(expr)) return;
        // Math.*(...) and - * / % always give a number.
        const mathCall = /^Math\.\w+\(/.exec(expr);
        if (mathCall && matchClose(src, from + mathCall[0].length - 1) === to - 1) return;

        // Ternary at the top: only the two results are output.
        let q = -1;
        walkTop(src.slice(0, to), from, (j) => {
            if (src[j] === '?' && src[j + 1] !== '.' && src[j + 1] !== '?' && src[j - 1] !== '?') { q = j; return j; }
            return undefined;
        });
        if (q >= 0) {
            let nest = 0, c = -1;
            walkTop(src.slice(0, to), q + 1, (j) => {
                if (src[j] === '?' && src[j + 1] !== '.' && src[j + 1] !== '?' && src[j - 1] !== '?') nest++;
                else if (src[j] === ':') { if (nest === 0) { c = j; return j; } nest--; }
                return undefined;
            });
            if (c >= 0) { check(q + 1, c); check(c + 1, to); return; }
        }

        const parts = splitTop(src, from, to, '+');
        if (parts.length > 1) { for (const p of parts) check(p.at, p.at + p.text.length); return; }
        let arithmetic = false;
        walkTop(src.slice(0, to), from, (j) => {
            const c = src[j], prev = src.slice(from, j).trimEnd().slice(-1);
            if ('*/%'.includes(c) || (c === '-' && src[j + 1] !== '-' && /[\w)\]]/.test(prev))) { arithmetic = true; return j; }
            return undefined;
        });
        if (arithmetic) return;

        // A whole template literal: check each ${...}.
        if (expr[0] === '`' && skipQuoted(src, from) === to) {
            for (const { expr: e, at } of templateExprs(src, from).exprs) {
                const s = src.indexOf(e, at);
                check(s, s + e.length);
            }
            return;
        }
        // (inside)
        if (expr[0] === '(' && matchClose(src, from) === to - 1) { check(from + 1, to - 1); return; }

        // X.map(arrow).join('...')
        const mm = /^[\w$.[\]]+\.map\(/.exec(expr);
        if (mm) {
            const open = from + mm[0].length - 1, close = matchClose(src, open);
            if (/^\.join\((?:'[^']*'|"[^"]*")?\)$/.test(src.slice(close + 1, to))) {
                let arrow = -1;
                walkTop(src.slice(0, close), open + 1, j => (src.startsWith('=>', j) ? (arrow = j) : undefined));
                const body = arrow < 0 ? -1 : src.slice(arrow + 2, close).search(/\S/) + arrow + 2;
                if (body >= 0 && src[body] !== '{') { check(body, close); return; }
            }
        }

        // NAME.join('...'): every push into NAME, and its initial value.
        const jm = /^([A-Za-z_$][\w$]*)\.join\((?:'[^']*'|"[^"]*")?\)$/.exec(expr);
        if (jm && checkBuilder(jm[1], from, true)) return;
        // NAME: a builder variable.
        if (/^[A-Za-z_$][\w$]*$/.test(expr) && checkBuilder(expr, from, false)) return;

        // fooHtml(...): every value it returns.
        const fm = /^([A-Za-z_$][\w$]*Html)\(/.exec(expr);
        if (fm && matchClose(src, from + fm[0].length - 1) === to - 1) {
            const def = src.indexOf('function ' + fm[1] + '(');
            if (def >= 0 && !visited.has('fn:' + fm[1])) {
                visited.add('fn:' + fm[1]);
                const bodyOpen = src.indexOf('{', matchClose(src, def + ('function ' + fm[1]).length));
                const bodyEnd = matchClose(src, bodyOpen);
                for (const r of matchesIn(/\breturn\b\s*/g, bodyOpen, bodyEnd)) check(r, stmtEnd(src, r));
                return;
            }
            if (def >= 0) return; // already checked
        }
        bad.push('line ' + lineOf(from) + ' (' + (enclosingFn(from) || 'top') + '): ' + expr.replace(/\s+/g, ' ').slice(0, 120));
    }

    /** Check the declaration and every += / push of a builder; false when there is no declaration. */
    function checkBuilder(name, pos, isArray) {
        const decl = findDecl(name, pos);
        if (!decl) return false;
        const key = name + '@' + decl.at;
        if (visited.has(key)) return true;
        visited.add(key);
        const init = src.slice(decl.start, decl.end).trim();
        if (isArray && init.startsWith('[')) {
            const close = matchClose(src, decl.start + src.slice(decl.start).indexOf('['));
            for (const p of splitTop(src, src.indexOf('[', decl.start) + 1, close, ',')) check(p.at, p.at + p.text.length);
        } else {
            check(decl.start, decl.end);
        }
        const esc = name.replace(/\$/g, '\\$');
        if (isArray) {
            for (const open of matchesIn(new RegExp('(?<![\\w$.])' + esc + '\\.push\\(', 'g'), decl.end, pos)) {
                for (const p of splitTop(src, open, matchClose(src, open - 1), ',')) check(p.at, p.at + p.text.length);
            }
        } else {
            for (const r of matchesIn(new RegExp('(?<![\\w$.])' + esc + '\\s*\\+=\\s*', 'g'), decl.end, pos)) check(r, stmtEnd(src, r));
        }
        return true;
    }

    return { check, bad };
}

/** Scan one source for HTML sinks: {sinks, concatChecked, bad}. */
function scanHtmlSinks(src) {
    const { check, bad } = makeScanner(src);
    let sinks = 0, concatChecked = 0;
    const re = /\.(?:innerHTML|outerHTML)\s*\+?=(?!=)\s*|\binsertAdjacentHTML\(/g;
    let m;
    while ((m = re.exec(src))) {
        sinks++;
        let from = m.index + m[0].length, to;
        if (m[0].startsWith('insertAdjacentHTML')) {
            const args = splitTop(src, from, matchClose(src, from - 1), ',');
            if (args.length < 2) continue;
            from = args[1].at; to = args[1].at + args[1].text.length;
        } else {
            to = stmtEnd(src, from);
        }
        const rhs = src.slice(from, to).trim();
        const plain = /^(?:'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")$/.test(rhs)
            || (rhs[0] === '`' && skipQuoted(rhs, 0) === rhs.length);
        if (!plain) concatChecked++;
        check(from, to);
    }
    return { sinks, concatChecked, bad };
}

test('the concatenation lint catches what it should', () => {
    const scan = (s) => scanHtmlSinks(s).bad.map(b => b.replace(/^line \d+ \([^)]*\): /, ''));
    expect(scan("let h = '<b>'; h += name; el.innerHTML = h;")).toEqual(['name']);
    expect(scan("el.innerHTML = rows.map(r => '<i>' + r.x + '</i>').join('');")).toEqual(['r.x']);
    expect(scan("el.innerHTML = rows.map(r => '<i>' + escapeHtml(r.x) + '</i>').join('');")).toEqual([]);
    expect(scan("const p = []; p.push('<i>' + bad); el.innerHTML = p.join(' ');")).toEqual(['bad']);
    expect(scan("el.innerHTML = ok ? `<i>${escapeHtml(a)}</i>` : `<b>${b}</b>`;")).toEqual(['b']);
    expect(scan("function rowHtml(x) { return '<i>' + x + '</i>'; } el.innerHTML = rowHtml(1);")).toEqual(['x']);
    expect(scan("el.insertAdjacentHTML('beforeend', '<i>' + y);")).toEqual(['y']);
    // A trusted name is trusted only in its own function.
    expect(scan("function f(d) { const total = d.name; el.innerHTML = '<i>' + total; }")).toEqual(['d.name']); // traced to its source
    expect(scan("function updatePracticePreflightLine() { el.innerHTML = '<i>' + total; }")).toEqual([]);
    expect(scan("el.innerHTML = '<i>' + Math.floor(a / 60) + ':' + (b % 60) + (c - d) + '</i>';")).toEqual([]);
    expect(scan("el.innerHTML = '<i>' + Math.floor(a) + e.name + '</i>';")).toEqual(['e.name']);
});

test('innerHTML built by concatenation uses only escaped or known-safe values', () => {
    const docs = path.join(__dirname, '..', 'docs');
    const files = ['index.html', ...fs.readdirSync(path.join(docs, 'js')).filter(f => f.endsWith('.js')).map(f => 'js/' + f)];
    let sinks = 0, concatChecked = 0;
    const bad = [];
    for (const f of files) {
        const r = scanHtmlSinks(fs.readFileSync(path.join(docs, f), 'utf8'));
        sinks += r.sinks;
        concatChecked += r.concatChecked;
        bad.push(...r.bad.map(b => f + ' ' + b));
    }
    expect(sinks).toBeGreaterThanOrEqual(20); // 26 at v82: the scan really finds them
    expect(concatChecked).toBeGreaterThanOrEqual(5);
    expect(bad).toEqual([]);
});
