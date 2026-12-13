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
// string concatenation (html += ..., '<dl>' + ...) is reviewed by hand; the
// browser tests above are the real guard.
test('innerHTML templates interpolate only escaped or known-safe values', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'docs', 'index.html'), 'utf8');
    const lineOf = (pos) => src.slice(0, pos).split('\n').length;
    const bad = [];
    const re = /\.innerHTML\s*=\s*`/g;
    let m, templates = 0;
    while ((m = re.exec(src))) {
        templates++;
        const { exprs } = templateExprs(src, m.index + m[0].length - 1);
        for (const { expr, at } of exprs) {
            if (wholeCall(expr, ['escapeHtml', 'styleClass'])) continue;
            if (SAFE_SQUASHED.has(squash(expr))) continue;
            if (literalOnly(expr)) continue;
            bad.push('line ' + lineOf(at) + ': ${' + expr + '}');
        }
    }
    expect(templates).toBeGreaterThanOrEqual(6); // 6 at v81: the scan is really finding them
    expect(bad).toEqual([]);
});
