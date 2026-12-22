// What a code is, who signed it, and the exact words it will speak.

// ═══════════════════════════════════════════════════════════════════════════
// The code the current event came from
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Make an opened code the current event. Every way in ends here: link, paste,
 * camera, file, beam, unlocked code, demo.
 * @param {Object} opened - one script from openCode, or unsignedCopy()
 * @param {Object} [from]
 * @param {string|null} [from.lockedCode] - the v1e_/v1f_ code it was unlocked from
 * @param {{opened: Object, index: number}|null} [from.whole] - the code holding
 *     several scripts that it was picked from
 */
function adoptCode(opened, { lockedCode = null, whole = null } = {}) {
    endQuestions();
    state.event = embeddedEventToEvent(opened.event);
    // Text-format warnings, for the preview notice (never shared or saved)
    if (opened.event.parseWarnings) state.event.parseWarnings = opened.event.parseWarnings;
    state.codeSource = { event: state.event, opened, lockedCode, whole };
}

/** Another code is here: whatever is still being asked was about the one before. */
function endQuestions() {
    dismissConfirm();
    answerCodeWarning(false);
    endPasswordPrompt();
}

/**
 * The code state.event came from, or null for an event built in the editor:
 * that is another object, so it never inherits a badge.
 */
function currentCode() {
    return state.event && state.codeSource && state.codeSource.event === state.event ? state.codeSource : null;
}

/**
 * Stands in for an openCode result where there is no code text to check.
 * @param {EmbeddedEvent|null} event
 * @param {string|null} [origin] - 'demo' or 'restarted': made by this phone, so
 *     nobody's signature is missing from it. 'pack': from a voice pack. Null
 *     for typed text. Those two can come from anybody.
 */
function unsignedCopy(event, origin = null) {
    return { kind: 'script', state: 'unsigned', text: null, event, problem: null, origin };
}

/**
 * Swap in the copy restarted "1 minute from now". It is another script than
 * the one that was signed, so it carries no badge. It stays tied to its locked
 * code: sharing it sends the original, never a plain copy.
 */
function adoptRestart(event) {
    const code = currentCode();
    state.event = event;
    state.codeSource = {
        event, opened: unsignedCopy(null, 'restarted'), lockedCode: code ? code.lockedCode : null, whole: null,
    };
}

/** Goes up with every code opened: a slower earlier one then gives way. */
let openTurn = 0;

/**
 * Check a decoded code and show it on Preview.
 * @param {EmbeddedEvent} embedded - what a decode or parseEventInput returned
 * @param {Object} [from]
 * @param {string|null} [from.lockedCode]
 * @param {string|null} [from.reloadAs] - text that brings it back after a
 *     reload; null when the page's address already does
 * @returns {Promise<boolean>} false when it cannot be played, or the person
 *     moved on while it was being checked
 */
async function showDecoded(embedded, { lockedCode = null, reloadAs = null } = {}) {
    const turn = ++openTurn;
    const gen = enterGen;
    const text = originalText(embedded);
    const opened = text === null ? unsignedCopy(embedded) : await openCode(text);
    eventKeys.noteSeen(opened).catch(() => {}); // no storage: there are no keys either
    if (turn !== openTurn || gen !== enterGen) return false;

    endQuestions();
    if (opened.kind === 'several') {
        if (reloadAs) persistLoadedCode(reloadAs);
        else clearLoadedCode();
        state.wholeCode = { opened, lockedCode };
        transitionTo('whole');
        return true;
    }
    if (!opened.event) {
        if (state.mode !== 'input') transitionTo('input');
        $('input-error').textContent = friendlyError(opened.problem || '');
        return false;
    }
    if (reloadAs) persistLoadedCode(reloadAs);
    else clearLoadedCode();
    adoptCode(opened, { lockedCode });
    state.previewReturnTo = 'input';
    transitionTo('preview');
    return true;
}

// ═══════════════════════════════════════════════════════════════════════════
// Saying where a code comes from
// ═══════════════════════════════════════════════════════════════════════════
//
// The words are codeStatus()'s own (eventSigning.js). Of the code itself only
// the event's name may appear in here, and always beside its badge: a name is
// whatever the code's maker typed. Everything goes in with textContent.

/** A new element with a class and plain text. */
function make(tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text != null) el.textContent = text;
    return el;
}

/** Text from a code, fit to show as a label: on one line, nothing hidden or
 *  turned around in it, and not endless. */
function plainLabel(value, max = 200) {
    const chars = Array.from(oneLine(value));
    return chars.length > max ? chars.slice(0, max).join('') + '…' : chars.join('');
}

/** Badges worked out so far, by key and name, to draw them at once next time. */
const readyBadges = new Map();
const badgeId = (facts) => facts.key + ' ' + facts.name;

/** The badge of a signed code if it is worked out by now, else null. */
function readyBadge(opened) {
    return (opened && opened.key && readyBadges.get(badgeId(opened))) || null;
}

/** Fill an element with two word pairs on their colours, read out as plain words. */
function showBadge(el, badge) {
    el.textContent = '';
    badge.pairs.forEach((pair, i) => {
        if (i) el.append(make('span', 'sr-only', ', '));
        const span = make('span', 'code-badge-pair', pair.text);
        span.style.background = pair.color;
        span.style.color = BADGE_INK;
        el.append(span);
    });
}

/**
 * Show the badge of a name and key in a .code-badge element. Slow to work out,
 * so the element says so and fills in later; nothing waits for it.
 * @param {function(Object)} [onReady] - called with the badge once it is known
 */
function drawBadge(el, facts, onReady = () => {}) {
    const id = badgeId(facts);
    if (el.badgeOf === id) return;
    el.badgeOf = id;
    const show = (badge) => {
        onReady(badge);
        if (el.badgeOf === id) showBadge(el, badge);
    };
    const ready = readyBadges.get(id);
    if (ready) { show(ready); return; }
    el.textContent = 'Working out the badge...';
    getBadge(facts.name, facts.key).then((badge) => {
        readyBadges.set(id, badge);
        show(badge);
    }, () => {
        if (el.badgeOf !== id) return;
        el.badgeOf = null; // so the next drawing tries again
        el.textContent = 'This phone could not work out the badge.';
    });
}

/** A badge with its label. The event's name comes beside it once the badge is
 *  there, never before: a stranger may have made it look like one. */
function badgeBlock(label, opened) {
    const box = make('div', 'code-badge-block');
    box.append(make('p', 'code-small', label));
    const badge = make('p', 'code-badge');
    box.append(badge);
    drawBadge(badge, opened, ({ numbers }) => {
        joined.setBadge(opened, numbers);
        const posing = looksLikeBadge(opened.name);
        const name = make('p', 'code-small', posing ? 'The name this code gives its event looks like a badge, so it is not shown.'
            : 'This code calls its event: ');
        if (!posing) name.append(make('strong', 'code-name', opened.name));
        box.append(name);
    });
    return box;
}

/** The joined event a warning compares with. Its name was never kept. */
function joinedBadgeBlock(facts) {
    const box = make('div', 'code-badge-block');
    box.append(make('p', 'code-small', facts.joinedCount > 1 ? 'The event you joined last:' : 'The event you joined:'));
    const badge = make('p', facts.joined.badge ? 'code-badge' : '', 'This phone did not keep its badge.');
    if (facts.joined.badge) showBadge(badge, badgeFromNumbers(facts.joined.badge));
    box.append(badge);
    return box;
}

/** "Signed Thu, Dec 24, 3:10 PM, version 2": the organizer's clock, not ours. */
function signedText(signedAt, revision) {
    const at = new Date(signedAt);
    const year = at.getFullYear() === new Date().getFullYear() ? undefined : 'numeric'; // said when it is another one
    return 'signed ' + at.toLocaleString('en-US',
        { weekday: 'short', month: 'short', day: 'numeric', year, hour: 'numeric', minute: '2-digit' }) + ', version ' + revision;
}

/** codeStatus for anything adoptCode or the picker holds, or null when there
 *  is nothing to say: the built-in demo, and an event from a voice pack on a
 *  phone that has joined no event it could be mistaken for. */
function statusOf(opened) {
    if (opened.origin === 'demo') return null;
    if (opened.origin === 'pack' && !joined.list().length) return null;
    if (opened.origin === 'restarted') {
        return {
            code: 'restarted', needsSecondTap: false, note: null, facts: {},
            line: 'Restarted copy, on this phone only. It carries no badge.',
            detail: 'Its times were moved, so it is no longer the script that was shared. Other phones keep the original times.',
        };
    }
    return codeStatus(opened, joined.list());
}

/**
 * Fill a box with a code's status.
 * @param {HTMLElement} box
 * @param {Object} opened
 * @param {Object} status - statusOf(opened)
 * @param {function(): void} redraw - after "This is my event" or a switch
 */
function drawStatus(box, opened, status, redraw) {
    const { code, facts, needsSecondTap: loud } = status;
    const twoBadges = code === 'other-event' || code === 'other-name';
    box.textContent = '';
    box.className = 'code-status' + (loud ? ' loud' : facts.key ? ' signed' : '');
    box.dataset.status = code;

    const line = make('p', 'code-line');
    line.tabIndex = -1;
    if (loud) {
        const sign = make('span', '', '⚠ ');
        sign.setAttribute('aria-hidden', 'true');
        line.append(sign);
    }
    line.append(status.line);
    box.append(line);

    // What to do about it stays in sight; what is only good to know folds away
    const more = [];
    const detail = make('p', '', status.detail);
    if (loud || code === 'first-seen') box.append(detail);
    else more.push(detail);

    if (facts.key) box.append(badgeBlock(twoBadges ? 'This code\'s badge:' : 'Badge:', opened));
    if (twoBadges) box.append(joinedBadgeBlock(facts));

    if (facts.signedAt !== null && facts.signedAt !== undefined) {
        const compared = code === 'older-copy' || code === 'same-revision-different-text';
        const which = facts.scriptIndex === null ? 'This copy: ' : 'Script ' + (facts.scriptIndex + 1) + ' here: ';
        const text = signedText(facts.signedAt, facts.revision);
        if (compared) {
            box.append(make('p', 'code-signed', which + text + '.'));
            box.append(make('p', 'code-signed', 'The copy this phone saw: ' + signedText(facts.joined.signedAt, facts.joined.revision) + '.'));
        } else {
            box.append(make('p', 'code-small code-signed', text[0].toUpperCase() + text.slice(1) + '.'));
        }
    }

    if (code === 'first-seen') {
        const mine = make('button', 'btn-primary btn-small', 'This Is My Event');
        mine.type = 'button';
        mine.addEventListener('click', () => {
            joinCode(opened);
            redraw();
            focusStatus(box);
        });
        box.append(mine);
    }
    if (twoBadges) {
        const change = make('button', 'btn-outline btn-small', 'I joined the wrong one: switch to this badge');
        change.type = 'button';
        change.addEventListener('click', () => switchEvent(opened, facts.joined.key, redraw));
        box.append(change);
    }

    if (status.note) more.push(make('p', '', status.note));
    if (opened.problem) more.push(make('p', '', 'What went wrong: ' + plainLabel(opened.problem)));
    if (more.length) {
        const details = make('details');
        details.append(make('summary', '', 'Details'), ...more);
        box.append(details);
    }
}

/** After a tap that changed the status: the focus reads it, so it is not also announced. */
function focusStatus(box) {
    clearTimeout(announceTimer);
    const line = box.querySelector('.code-line');
    if (line) line.focus();
}

/** Say a status aloud once its screen has been announced. Emptied again, so
 *  that swiping through the page does not meet it twice. */
let announceTimer = null;
function announceStatus(status) {
    const region = $('code-announce');
    clearTimeout(announceTimer);
    region.textContent = '';
    region.setAttribute('role', status.needsSecondTap ? 'alert' : 'status');
    announceTimer = setTimeout(() => {
        region.textContent = status.line + (status.needsSecondTap ? ' ' + status.detail : '');
        announceTimer = setTimeout(() => { region.textContent = ''; }, 10000);
    }, 300);
}

/** Run once what was just drawn has really been painted. Never, while the page
 *  is hidden: nobody has seen it then. */
function whenShown(fn) {
    requestAnimationFrame(() => requestAnimationFrame(fn));
}

/** Remember a signed code's event as joined. False when it is not signed. */
function joinCode(opened) {
    const badge = readyBadge(opened);
    return joined.join(opened, badge && badge.numbers);
}

/** Going live joins the event the current code belongs to. */
function joinCurrentCode() {
    const code = currentCode();
    if (code) joinCode(code.opened);
}

/** "I joined the wrong one": forget the joined event, take this one instead. */
async function switchEvent(opened, wrongKey, redraw) {
    const mode = state.mode;
    const badge = readyBadge(opened);
    const yes = await askConfirm((badge ? 'This code\'s badge is ' + badge.text + '.' : 'This code\'s badge is not worked out yet.')
        + '\n\nSwitch only if your organizer announced exactly these four words. This phone then forgets the event it joined before.',
        'Switch', 'Cancel', true);
    if (!yes || state.mode !== mode) return;
    joined.switchTo(opened, wrongKey, badge && badge.numbers);
    answerCodeWarning(false);
    redraw();
    focusStatus($(state.mode === 'whole' ? 'whole-status' : 'code-status'));
}

// ─── On Preview ─────────────────────────────────────────────────────────────

/** The status strip above the event. Nothing for an event made on this phone. */
function renderCodeStatus() {
    const box = $('code-status');
    const code = currentCode();
    const status = code && statusOf(code.opened);
    // The words a code gives for itself are labelled as its own
    $('preview-calls-itself').style.display = status ? '' : 'none';
    box.style.display = status ? '' : 'none';
    box.textContent = '';
    delete box.dataset.status;
    if (!status) return;

    drawStatus(box, code.opened, status, renderCodeStatus);
    // A long warning must not push the start time out of sight
    if (status.needsSecondTap) box.querySelector('.code-line').after(make('p', '', 'Starts ' + formatLocalStart(state.event).timeStr + '.'));
    if (code.whole) {
        const several = code.whole.opened.scripts.length;
        box.append(make('p', 'code-small', 'Script ' + (code.whole.index + 1) + ' of ' + several + ' in the code you opened. Go Back to pick another.'));
    }
    announceStatus(status);
    whenShown(() => {
        if (state.mode === 'preview' && currentCode() === code) joined.noteSeen(code.opened);
    });
}

// ─── Before going live with a warning ───────────────────────────────────────

let _warningResolve = null;
let _warningTimer = null;

/** "Starts in 4 min 12 s (Thu, Dec 24, 4:00 PM PST)", by this phone's clock. */
function startsText(evt) {
    const { timeStr } = formatLocalStart(evt);
    const sec = Math.round((beginsAtMs(evt) - Date.now()) / 1000);
    if (sec <= 0) return 'Started ' + humanizeMinutes(-sec / 60) + ' ago (' + timeStr + ')';
    const left = sec < 3600 ? (sec >= 60 ? Math.floor(sec / 60) + ' min ' : '') + sec % 60 + ' s' : humanizeMinutes(sec / 60);
    return 'Starts in ' + left + ' (' + timeStr + ')';
}

/**
 * The second, explicit tap a warning needs before Go Live. The start time stays
 * in sight on it.
 * @returns {Promise<boolean>} true to carry on
 */
function confirmCodeWarning() {
    const code = currentCode();
    const status = code && statusOf(code.opened);
    if (!status || !status.needsSecondTap) return Promise.resolve(true);
    answerCodeWarning(false);

    const panel = $('code-warning');
    const evt = state.event;
    drawStatus($('code-warning-status'), code.opened, status, renderCodeStatus);
    const starts = panel.querySelector('.code-starts');
    const tick = () => { starts.textContent = startsText(evt); };
    tick();
    _warningTimer = setInterval(tick, 1000);
    panel.style.display = 'flex';
    trapFocus(panel);
    $('btn-code-warning-back').focus();
    return new Promise(resolve => { _warningResolve = resolve; });
}

/** Close the panel with an answer. Does nothing when it is not open. */
function answerCodeWarning(goOn) {
    if (!_warningResolve) return;
    const resolve = _warningResolve;
    _warningResolve = null;
    clearInterval(_warningTimer);
    $('code-warning').style.display = 'none';
    releaseFocus();
    resolve(goOn);
}

// ═══════════════════════════════════════════════════════════════════════════
// The exact words
// ═══════════════════════════════════════════════════════════════════════════
//
// audio.describeTimeline() uses the functions the robot voice and the baked
// track use, on the same expanded timeline Practice and Live play.

/** @param {function(string, string): boolean} hasCue - (packId, cueId) → on this phone */
function describeEvent(evt, hasCue) {
    const run = expandRepeats(evt);
    const all = audio.describeTimeline(run.timeline, run.defaultNoticeSeconds,
        computeActionMeta(run.timeline, run.defaultNoticeSeconds),
        { defaultCountdown: evt.defaultCountdown, defaultCountdownSeconds: evt.defaultCountdownSeconds,
          defaultMode: evt.defaultMode, leadIn: evt.leadIn, leadInAlone: evt.leadInAlone }, hasCue);
    const steps = evt.timeline.map((action, i) => ({ action, says: all[i], later: [] }));
    if (run.timeline.length === steps.length) return steps;

    // Repeats follow the first round in time order. A step can be warned about
    // differently in them, because another step now comes right before it.
    const at = (s) => s.action.timeMs ?? new Date(s.action.time).getTime();
    const inOrder = [...steps].sort((a, b) => at(a) - at(b));
    const seen = new Map(steps.map(s => [s, new Set([JSON.stringify(s.says)])]));
    for (let i = steps.length; i < all.length; i++) {
        const step = inOrder[(i - steps.length) % steps.length];
        const words = JSON.stringify(all[i]);
        if (seen.get(step).has(words)) continue;
        seen.get(step).add(words);
        step.later.push(all[i]);
    }
    return steps;
}

/** Words exactly as spoken, marked off from ours. */
function said(text) {
    return make('q', 'said', plainLabel(text, Infinity));
}

/** The recording that plays, or what is said without it. */
function recordingOr(names, words, lead = names.length > 1 ? 'recordings ' : 'recording ') {
    const parts = [lead];
    names.forEach((name, i) => {
        if (i) parts.push(', ');
        parts.push(make('bdi', 'said', plainLabel(name, 60)));
    });
    return [...parts, '. If it can\'t play: ', words ? said(words) : 'nothing'];
}

/** One step's sounds in the order they come, as lines of text and elements. */
function linesOfStep(says, time) {
    if (!says) return [['Makes no sound: only shown on the screen']];
    const lines = [];
    if (says.notice !== null) {
        const before = 'About ' + says.noticeSeconds + ' s before: ';
        lines.push(says.noticeClips ? [before, ...recordingOr(says.noticeClips.map(c => c.cueId), says.notice)] : [before, said(says.notice)]);
    }
    if (says.beeps) lines.push(['Beeps: ' + says.beeps.join(', ')]);
    const now = 'At ' + time + ': ';
    if (says.here.length > 1) lines.push([now, ...recordingOr(says.here, says.line, 'one of ' + says.here.length + ' recordings at random: ')]);
    else if (says.here.length) lines.push([now, ...recordingOr(says.here, says.line)]);
    else {
        lines.push([now, says.line ? said(says.line) : 'nothing',
            says.takes.length ? ' (its recording is not on this phone)' : '']);
    }
    return lines;
}

/** "2 min", "1 hr 5 min 10 s". */
function spanText(sec) {
    const parts = [[Math.floor(sec / 3600), 'hr'], [Math.floor(sec / 60) % 60, 'min'], [sec % 60, 's']];
    return parts.filter(([n]) => n).map(([n, unit]) => n.toLocaleString('en-US') + ' ' + unit).join(' ');
}

/** Offset from the start time, as shown in the step list. */
function stepTime(sec) {
    if (sec < 0) return spanText(-sec) + ' before the start';
    const mins = Math.floor(sec / 60);
    return mins > 0 ? mins + ':' + String(sec % 60).padStart(2, '0') : sec % 60 + 's';
}

const countOf = (n, one, many = one + 's') => n + ' ' + (n === 1 ? one : many);

/** "Conductor script: 12 steps, 9 spoken lines, 3 recordings, 1 map link. It
 *  starts Sat, Dec 26, 4:00 PM PST by this phone's clock." */
function summaryText(evt, steps) {
    const all = steps.filter(s => s.says);
    const spoken = all.reduce((n, { says }) =>
        n + (says.notice !== null && !says.noticeClips ? 1 : 0) + (!says.here.length && says.line ? 1 : 0), 0);
    const recordings = new Set(all.flatMap(({ action, says }) => says.takes.map(cue => action.pack + '\n' + cue)));
    const b = evt.briefing || {};
    const maps = [b.exit && b.exitCoords, b.rally && b.rallyCoords].filter(c => c && parseCoordPair(c)).length;
    const parts = [countOf(steps.length, 'step'), countOf(spoken, 'spoken line')];
    if (recordings.size) parts.push(countOf(recordings.size, 'recording'));
    if (maps) parts.push(countOf(maps, 'map link'));
    const early = Math.round((new Date(evt.startTime).getTime() - beginsAtMs(evt)) / 1000);
    return 'Conductor script: ' + parts.join(', ') + '. ' + (evt.repeatUntil || evt.repeatCount ? 'It repeats. ' : '')
        + 'It starts ' + formatLocalStart(evt).timeStr + ' by this phone\'s clock'
        + (early > 0 ? ', ' + spanText(early) + ' before the start time given above.' : '.');
}

/** Draw the step list with the words under each step. */
function drawSteps(evt, hasCue) {
    const steps = describeEvent(evt, hasCue);
    const list = $('preview-actions');
    const startMs = new Date(evt.startTime).getTime();
    const borders = { normal: 'var(--accent-blue)', emphasis: 'var(--accent-gold)', alert: 'var(--accent-red)' };
    list.textContent = '';
    for (const { action, says, later } of steps) {
        const time = stepTime(Math.round(((action.timeMs ?? new Date(action.time).getTime()) - startMs) / 1000));
        const li = make('li');
        li.style.borderLeftColor = borders[action.style] || borders.normal;
        const body = make('div', 'action-body');
        body.append(make('bdi', '', plainLabel(action.action, Infinity)));
        const addLines = (lines, prefix) => lines.forEach((parts) => {
            const line = make('span', 'action-words');
            line.append(prefix, ...parts);
            body.append(line);
        });
        addLines(linesOfStep(says, time), '');
        later.forEach(l => addLines(linesOfStep(l, 'its time'), 'In a later round. '));
        li.append(make('span', 'action-dot ' + styleClass(action.style)), make('span', 'action-time', time), body);
        list.append(li);
    }
    $('preview-summary').textContent = summaryText(evt, steps);

    const notes = [];
    if (steps.some(s => [s.says, ...s.later].some(l => l && l.cut))) {
        notes.push('A step here has a line that is too long. Only its first ' + MAX_SPOKEN_CHARS.toLocaleString('en-US')
            + ' characters or so are said, as shown.');
    }
    if (steps.some(s => s.says && s.says.notice !== null)) {
        notes.push('If you join late, a warning may be cut to “' + plainLabel(audio.shortNoticeText({ leadIn: evt.leadIn })) + '”.');
    }
    if (steps.some(s => s.says && s.says.takes.length)) {
        notes.push('Recordings come from a voice pack, not from this code: their words can\'t be shown here, and a signature does not cover them.');
    }
    $('preview-words-note').textContent = notes.join(' ');
}

/** The step list, again once it is known which recordings are on this phone. */
async function renderStepsAgain(evt) {
    const packs = [...new Set(evt.timeline.filter(a => a.pack).map(a => a.pack))];
    if (!packs.length) return;
    const cues = new Map();
    for (const id of packs) cues.set(id, new Set(await packManager.getCueList(id).catch(() => [])));
    if (state.event === evt) drawSteps(evt, (packId, cueId) => !!cues.get(packId) && cues.get(packId).has(cueId));
}

// ═══════════════════════════════════════════════════════════════════════════
// A code holding several scripts
// ═══════════════════════════════════════════════════════════════════════════

function renderWhole() {
    const whole = state.wholeCode;
    if (!whole) { transitionTo('input'); return; }
    const { opened } = whole;
    const status = statusOf(opened);
    drawStatus($('whole-status'), opened, status, renderWhole);
    announceStatus(status);

    const list = $('whole-list');
    list.textContent = '';
    $('whole-count').textContent = opened.scripts.length ? severalScriptsNote(opened.scripts.length) + ' What each one calls itself:' : '';
    opened.scripts.forEach((script, index) => {
        const li = make('li');
        li.append(wholeRow(script, index));
        list.append(li);
    });
    whenShown(() => {
        if (state.mode === 'whole' && state.wholeCode === whole) joined.noteSeen(opened);
    });
}

/** One script to pick, with its own status. */
function wholeRow(script, index) {
    const status = statusOf(script);
    const btn = make('button', status.needsSecondTap ? 'loud' : '');
    btn.type = 'button';
    btn.dataset.status = status.code;
    btn.append(make('strong', 'code-name', script.event ? plainLabel(script.event.title) || 'No title' : 'Script ' + (index + 1)));
    if (script.event) {
        const evt = embeddedEventToEvent(script.event);
        btn.append(make('span', '', formatLocalStart(evt).timeStr + ', ' + countOf(evt.timeline.length, 'step')));
    }
    btn.append(make('span', 'code-small', (status.needsSecondTap ? '⚠ ' : '') + status.line + (status.note ? ' ' + status.note : '')));
    if (script.event) btn.addEventListener('click', () => pickScript(index));
    else btn.disabled = true;
    return btn;
}

function pickScript(index) {
    const { opened, lockedCode } = state.wholeCode;
    adoptCode(opened.scripts[index], { lockedCode, whole: { opened, index } });
    state.previewReturnTo = 'whole';
    transitionTo('preview');
}

// ═══════════════════════════════════════════════════════════════════════════
// CHECK A CODE: say what any text is, and open nothing
// ═══════════════════════════════════════════════════════════════════════════

/** What was checked last, for "Show This Event". */
let checkedText = '';

function clearCheckResult() {
    checkedText = '';
    $('check-paste').value = '';
    $('check-result').style.display = 'none';
    for (const id of ['check-sentence', 'check-facts', 'check-plain']) $(id).textContent = '';
}

function showCheckResult(text) {
    const found = explainCode(text);
    checkedText = String(text);
    $('check-sentence').textContent = found.sentence;
    const facts = $('check-facts');
    facts.textContent = '';
    for (const { label, value } of found.facts) facts.append(make('dt', '', label), make('dd', '', value));
    $('check-plain').textContent = found.display;
    $('btn-check-show').style.display = found.kind === 'conductor' || found.kind === 'conductor-locked' ? '' : 'none';
    $('check-result').style.display = '';
    $('check-sentence').focus();
    $('check-sentence').scrollIntoView({ block: 'start' });
}

/** Open the checked Conductor code the way a pasted one is opened. */
function showCheckedEvent() {
    const text = checkedText;
    transitionTo('input');
    loadFromString(text);
}
