// ═══════════════════════════════════════════════════════════════════════════
// EDITOR — Event Info (Step 1)
// ═══════════════════════════════════════════════════════════════════════════

const COMMON_TIMEZONES = [
    'Pacific/Honolulu', 'America/Anchorage', 'America/Los_Angeles',
    'America/Denver', 'America/Chicago', 'America/New_York',
    'America/Sao_Paulo', 'Atlantic/Reykjavik', 'Europe/London',
    'Europe/Paris', 'Europe/Berlin', 'Europe/Helsinki',
    'Africa/Cairo', 'Asia/Dubai', 'Asia/Kolkata',
    'Asia/Bangkok', 'Asia/Shanghai', 'Asia/Tokyo',
    'Australia/Sydney', 'Pacific/Auckland',
];

function resetEditorState() {
    state.editor = {
        title: '',
        description: '',
        startDateTime: '',
        timezone: '',
        actions: [],
        editingIndex: -1,
        expandedIndex: -1,
        draftId: null,
        savedAt: null,          // lastModified of the draft as this tab last knew it
        savedEvent: null,       // and its event fields (draftEventText)
        repeatUntil: '',        // "YYYY-MM-DDTHH:MM" local, '' = no time bound
        repeatCount: null,      // total cycles incl. first, null = no count bound
        codaGapSeconds: null,
        defaultMode: 'cue',     // event-level default playback mode ('cue' | 'clip')
        leadIn: '',             // '' = "Get ready to"
        leadInAlone: false,
        // The event this script belongs to, and its signature (app-events.js)
        eventId: null,          // groups drafts on this phone; never leaves it
        eventName: '',          // '' = made from the title at the first share
        eventKey: null,         // public half of the event's key, once there is one
        scriptId: null,
        revision: null,         // of the last signed copy
        signedStart: null,      // start time of the last signed copy
        signing: 'on',          // 'on' | 'off' | 'old' (made before scripts were signed)
        note: '',               // a line shown on Step 1
        badName: null,          // { typed, problem }: an event name that cannot be used
        copiedDescription: '',  // came from another script, so not typed here
    };
}

function getDefaultDateTime() {
    const now = new Date();
    now.setMinutes(Math.ceil(now.getMinutes() / 5) * 5, 0, 0);
    now.setHours(now.getHours() + 1);
    // Format as YYYY-MM-DDTHH:MM in local time
    const y = now.getFullYear();
    const mo = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    const h = String(now.getHours()).padStart(2, '0');
    const mi = String(now.getMinutes()).padStart(2, '0');
    return `${y}-${mo}-${d}T${h}:${mi}`;
}

function populateTimezoneSelect(selected) {
    const sel = $('ed-timezone');
    sel.innerHTML = '';
    for (const tz of COMMON_TIMEZONES) {
        const opt = document.createElement('option');
        opt.value = tz;
        opt.textContent = tz.replace(/_/g, ' ');
        if (tz === selected) opt.selected = true;
        sel.appendChild(opt);
    }
    // If user's timezone isn't in the list, add it
    if (selected && !COMMON_TIMEZONES.includes(selected)) {
        const opt = document.createElement('option');
        opt.value = selected;
        opt.textContent = selected.replace(/_/g, ' ');
        opt.selected = true;
        sel.insertBefore(opt, sel.firstChild);
    }
}

function initEditorInfo() {
    const ed = state.editor;
    $('ed-title').value = ed.title;
    $('ed-description').value = ed.description;
    $('ed-datetime').value = ed.startDateTime || getDefaultDateTime();
    const tz = ed.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone;
    populateTimezoneSelect(tz);
    $('ed-default-mode').value = ed.defaultMode || 'cue';
    $('ed-lead-in').value = ed.leadIn || '';
    $('ed-lead-in-alone').checked = !!ed.leadInAlone;
    const timeWindow = $('ed-time-window');
    timeWindow.querySelectorAll('[data-kept]').forEach(o => o.remove());
    timeWindow.value = ed.timeWindowSeconds || '';
    if (ed.timeWindowSeconds && !timeWindow.value) {
        // A length the list does not have: listed too, or "Next" would drop it
        const kept = document.createElement('option');
        kept.dataset.kept = '';
        kept.value = ed.timeWindowSeconds;
        kept.textContent = ed.timeWindowSeconds + ' seconds';
        timeWindow.appendChild(kept);
        timeWindow.value = kept.value;
    }

    // Repeat ("coda") fields — either bound turns the feature on.
    const countMode = !!ed.repeatCount && !ed.repeatUntil;
    const repeatOn = !!ed.repeatUntil || !!ed.repeatCount;
    $('ed-repeat-toggle').checked = repeatOn;
    $('ed-repeat-fields').style.display = repeatOn ? '' : 'none';
    $('ed-repeat-mode-until').checked = !countMode;
    $('ed-repeat-mode-count').checked = countMode;
    $('ed-repeat-until').value = ed.repeatUntil || '';
    $('ed-repeat-count').value = ed.repeatCount || 3;
    $('ed-coda').value = ed.codaGapSeconds ?? 4; // 0 = no rest
    $('ed-repeat-until-field').style.display = countMode ? 'none' : '';
    $('ed-repeat-count-field').style.display = countMode ? '' : 'none';
    updateRepeatNote();

    $('ed-info-error').textContent = '';
    $('ed-event-note').textContent = ed.note || '';
    $('ed-event-note').style.display = ed.note ? '' : 'none';
}

/**
 * The cue cap in the editor: expandRepeats over the steps so far with this
 * repeat bound ({ repeatCount } or { repeatUntil }). Returns the time the
 * repeats would stop at if MAX_ACTIONS cuts them off, else null.
 */
function editorRepeatCapEnd(startMs, bound) {
    const acts = state.editor.actions || [];
    if (acts.length === 0) return null;
    const coda = parseInt($('ed-coda').value, 10);
    const run = expandRepeats(Object.assign({
        codaGapSeconds: coda >= 0 ? coda : undefined,
        timeline: acts.map(a => ({ timeMs: startMs + (a.offsetSeconds ?? 0) * 1000 })),
    }, bound));
    return run.repeatTruncated ? run.endTime : null;
}

function repeatCapMessage(endTime) {
    return 'This repeat makes more than ' + MAX_ACTIONS.toLocaleString('en-US')
        + ' cues, the limit for one event, so it would stop at '
        + new Date(endTime).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
        + '. Use fewer rounds or an earlier end time.';
}

// Advisory size note for a repeat span. Over the pocket threshold the bake is
// skipped at Go Live, so say that instead of a size.
function repeatSpanNote(mins) {
    if (mins * 60000 > POCKET_MAX_SPAN_MS) return POCKET_OFF_TEXT;
    // ~2.9 MB per minute resident (24 kHz mono 16-bit); the render peaks ~4× that.
    return 'Going live pre-renders the whole run (~' + Math.max(1, Math.round(mins * 2.88)) + ' MB held in memory)'
        + (mins > 30 ? ' — that’s a lot; keep it tight on older phones.' : '.');
}

/**
 * Heads-up for a repeat: a cue count past MAX_ACTIONS is an error (the save
 * refuses it too); a long span gets an advisory size or pocket-off note.
 */
function updateRepeatNote() {
    const note = $('ed-repeat-note');
    if (!note) return;
    if (!$('ed-repeat-toggle').checked) {
        note.textContent = '';
        return;
    }
    const countMode = $('ed-repeat-mode-count').checked;
    try {
        const tz = $('ed-timezone').value;
        const startMs = new Date(localDateTimeToUTC($('ed-datetime').value, tz)).getTime();
        let mins;
        if (countMode) {
            const n = Number($('ed-repeat-count').value); // parseInt read "2e3" as 2
            if (!(n > 1 && Number.isInteger(n))) {
                note.textContent = n > 1 ? 'Repeat count must be a whole number.' : 'Repeat count must be at least 2.';
                note.style.color = 'var(--accent-gold)';
                return;
            }
            // Estimate span = N cycles × (last-action offset + coda). We only know
            // the offset from the actions list; use it if present, else just show N.
            const acts = state.editor.actions || [];
            const codaIn = parseInt($('ed-coda').value, 10);
            const coda = codaIn >= 0 ? codaIn : 4;
            const capEnd = editorRepeatCapEnd(startMs, { repeatCount: n });
            if (capEnd) {
                note.textContent = repeatCapMessage(capEnd);
                note.style.color = 'var(--accent-gold)';
            } else if (acts.length > 0) {
                const offs = acts.map(a => a.offsetSeconds ?? 0);
                const spanSec = Math.max(...offs) - Math.min(...offs);
                const periodSec = spanSec + coda;
                const totalSec = periodSec * (n - 1) + spanSec;
                mins = Math.max(1, Math.round(totalSec / 60));
                note.style.color = mins > 30 ? 'var(--accent-gold)' : 'var(--text-dim)';
                note.textContent = `${n} cycles (~${mins} min). ` + repeatSpanNote(mins);
            } else {
                note.style.color = 'var(--text-dim)';
                note.textContent = `${n} cycles. Add actions to see the length estimate.`;
            }
            return;
        }
        // Until-a-time mode
        if (!$('ed-repeat-until').value) { note.textContent = ''; return; }
        const endMs = new Date(localDateTimeToUTC($('ed-repeat-until').value, tz)).getTime();
        mins = Math.round((endMs - startMs) / 60000);
        if (!(mins > 0)) {
            note.textContent = 'Repeat-until must be after the start time.';
            note.style.color = 'var(--accent-gold)';
            return;
        }
        const capEnd = editorRepeatCapEnd(startMs, { repeatUntil: new Date(endMs).toISOString() });
        if (capEnd) {
            note.textContent = repeatCapMessage(capEnd);
            note.style.color = 'var(--accent-gold)';
            return;
        }
        note.style.color = mins > 30 ? 'var(--accent-gold)' : 'var(--text-dim)';
        note.textContent = `Runs ~${mins} min. ` + repeatSpanNote(mins);
    } catch {
        note.textContent = '';
    }
}

function step1HasText() {
    const description = $('ed-description').value.trim();
    return !!($('ed-title').value.trim() || (description && description !== state.editor.copiedDescription));
}

/** Copy Step 1 as typed, unchecked, into the editor state, for a draft. */
function keepStep1() {
    const ed = state.editor;
    ed.title = $('ed-title').value.trim();
    ed.description = $('ed-description').value.trim();
    ed.startDateTime = $('ed-datetime').value;
    ed.timezone = $('ed-timezone').value;
    ed.defaultMode = ($('ed-default-mode').value === 'clip') ? 'clip' : 'cue';
    ed.leadIn = $('ed-lead-in').value.trim();
    ed.leadInAlone = $('ed-lead-in-alone').checked;
    ed.timeWindowSeconds = parseInt($('ed-time-window').value, 10) || null;

    const repeatOn = $('ed-repeat-toggle').checked;
    const countMode = $('ed-repeat-mode-count').checked;
    const count = Number($('ed-repeat-count').value);
    const coda = parseInt($('ed-coda').value, 10);
    ed.repeatCount = (repeatOn && countMode && count >= 2) ? count : null;
    ed.repeatUntil = (repeatOn && !countMode) ? $('ed-repeat-until').value : '';
    ed.codaGapSeconds = (repeatOn && coda >= 0) ? coda : null;
}

function saveEditorInfo() {
    const title = $('ed-title').value.trim();
    const datetime = $('ed-datetime').value;
    // Reset error state (fixes gold color getting stuck from past-time warning)
    $('ed-info-error').textContent = '';
    $('ed-info-error').style.color = '';
    if (!title) {
        $('ed-info-error').textContent = 'Title is required.';
        return false;
    }
    if (!datetime) {
        $('ed-info-error').textContent = 'Start date/time is required.';
        return false;
    }
    // Old browsers show datetime-local as a plain text box, so check the shape.
    const LOCAL_DT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
    if (!LOCAL_DT.test(datetime)) {
        $('ed-info-error').textContent = 'Start date/time should look like 2026-11-15T19:00.';
        return false;
    }
    const tz = $('ed-timezone').value;
    let startMs;
    try {
        startMs = new Date(localDateTimeToUTC(datetime, tz)).getTime();
    } catch (e) {
        $('ed-info-error').textContent = e.message; // e.g. a daylight-saving gap
        return false;
    }

    // Repeat: a bound that cannot work is an error, not something to drop quietly.
    const repeatOn = $('ed-repeat-toggle').checked;
    const countMode = $('ed-repeat-mode-count').checked;
    const untilVal = $('ed-repeat-until').value;
    const countVal = Number($('ed-repeat-count').value); // parseInt read "2e3" as 2
    if (repeatOn && countMode && !(countVal >= 2)) {
        $('ed-info-error').textContent = 'Repeat count must be 2 or more.';
        return false;
    }
    if (repeatOn && countMode && !Number.isInteger(countVal)) {
        $('ed-info-error').textContent = 'Repeat count must be a whole number.';
        return false;
    }
    if (repeatOn && countMode && countVal > MAX_REPEAT_COUNT) {
        // Links cut longer runs to this many, so say so here instead.
        $('ed-info-error').textContent = 'Repeat count can be at most ' + MAX_REPEAT_COUNT + '.';
        return false;
    }
    if (repeatOn && !countMode) {
        if (!LOCAL_DT.test(untilVal)) {
            $('ed-info-error').textContent = 'Pick a repeat-until time, or turn repeat off.';
            return false;
        }
        let untilMs;
        try {
            untilMs = new Date(localDateTimeToUTC(untilVal, tz)).getTime();
        } catch (e) {
            $('ed-info-error').textContent = 'Repeat until: ' + e.message;
            return false;
        }
        if (!(untilMs > startMs)) {
            $('ed-info-error').textContent = 'Repeat until must be after the start time.';
            return false;
        }
    }
    if (repeatOn) {
        const capEnd = editorRepeatCapEnd(startMs, countMode ? { repeatCount: countVal }
            : { repeatUntil: new Date(localDateTimeToUTC(untilVal, tz)).toISOString() });
        if (capEnd) {
            $('ed-info-error').textContent = repeatCapMessage(capEnd);
            return false;
        }
    }

    // Warn (not block) if start time is in the past
    if (startMs < Date.now()) {
        $('ed-info-error').textContent = 'Note: start time is in the past.';
        $('ed-info-error').style.color = 'var(--accent-gold)';
    }

    state.editor.title = title;
    state.editor.description = $('ed-description').value.trim();
    state.editor.startDateTime = datetime;
    state.editor.timezone = $('ed-timezone').value;
    state.editor.defaultMode = ($('ed-default-mode').value === 'clip') ? 'clip' : 'cue';
    state.editor.leadIn = $('ed-lead-in').value.trim();
    state.editor.leadInAlone = $('ed-lead-in-alone').checked;
    const twVal = $('ed-time-window').value;
    state.editor.timeWindowSeconds = twVal ? parseInt(twVal, 10) : null;

    // Repeat ("coda"): store ONE bound (until-time XOR count) + rest, or clear.
    // The bounds were checked above.
    if (repeatOn && countMode) {
        state.editor.repeatCount = countVal;
        state.editor.repeatUntil = '';
        const coda = parseInt($('ed-coda').value, 10);
        state.editor.codaGapSeconds = (coda >= 0) ? coda : null;
    } else if (repeatOn) {
        state.editor.repeatUntil = untilVal;
        state.editor.repeatCount = null;
        const coda = parseInt($('ed-coda').value, 10);
        state.editor.codaGapSeconds = (coda >= 0) ? coda : null;
    } else {
        state.editor.repeatUntil = '';
        state.editor.repeatCount = null;
        state.editor.codaGapSeconds = null;
    }

    // Auto-save draft silently on Step 1 → Step 2 transition
    saveDraftFromEditor().catch(() => {});

    return true;
}

// ═══════════════════════════════════════════════════════════════════════════
// EDITOR — Timeline Builder (Step 2)
// ═══════════════════════════════════════════════════════════════════════════

function pruneEmptyEditorActions() {
    // Drop textless actions except the one currently being edited.
    // Track by object reference — indices shift as empties are removed.
    const editing = state.editor.editingIndex >= 0 ? state.editor.actions[state.editor.editingIndex] : null;
    const expanded = state.editor.expandedIndex >= 0 ? state.editor.actions[state.editor.expandedIndex] : null;
    state.editor.actions = state.editor.actions.filter(a => (a.action && a.action.trim()) || a === editing);
    state.editor.editingIndex = editing ? state.editor.actions.indexOf(editing) : -1;
    state.editor.expandedIndex = expanded ? state.editor.actions.indexOf(expanded) : -1;
}

function renderEditorTimeline() {
    // Redrawing the list removes the Stop button, so stop listening first
    releaseMicrophone();
    const list = $('ed-action-list');
    list.innerHTML = '';
    $('ed-timeline-error').textContent = '';

    pruneEmptyEditorActions();

    // Sort actions by offset
    state.editor.actions.sort((a, b) => a.offsetSeconds - b.offsetSeconds);

    // One prep lead serves the whole script (v57) — its card sits above the
    // per-action cards rather than repeating inside each one.
    if (isVoiceRecorderSupported() && state.editor.actions.length > 0) {
        list.appendChild(createPrepLeadCard());
    }

    state.editor.actions.forEach((action, index) => {
        const card = createActionCard(action, index);
        list.appendChild(card);
    });

    // Update batch recorder button visibility
    updateBatchRecorderButtonVisibility();
}

/**
 * The standalone "Record the Prep Lead" card. Lives inside #ed-action-list so
 * the shared recording-section click delegation drives its state machine;
 * index -1 keys its recorder state and marks it as not-an-action.
 */
function createPrepLeadCard() {
    const card = document.createElement('div');
    // Deliberately NOT .ed-action-card — nth-action locators and per-action
    // handlers must keep meaning "the Nth action".
    card.className = 'ed-prep-lead-card';
    card.dataset.index = '-1';
    card.innerHTML = recordingBlockHtml(-1, 'prep-lead', null);
    showLeadRecording(card.querySelector('.ed-recording-section'));
    return card;
}

/** Show the prep lead's recording, if there is one, and for which words it is. */
async function showLeadRecording(section) {
    const words = await packManager.getOwnLeadWords().catch(() => null); // no storage: leave idle
    if (!words) return;
    const fits = sameLeadIn(words, state.editor.leadIn);
    section.dataset.titleRecorded = fits ? '🎤 Prep Lead Recorded ✓' : '🎤 Record the Prep Lead again';
    section.querySelector('.ed-recording-state-recorded .ed-recording-hint').textContent = fits
        ? 'Play checks the saved prep lead on this device.'
        : 'Recorded for: “' + words + '”. This event says “' + (cleanLeadIn(state.editor.leadIn) || DEFAULT_LEAD_IN)
            + '”, so the robot voice says it until you record it again.';
    updateRecordingSectionState(section, 'recorded');
}

function formatOffset(totalSec) {
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;
    return m > 0 ? `${m}:${String(s).padStart(2, '0')}` : `${s}s`;
}

function createActionCard(action, index) {
    const card = document.createElement('div');
    card.className = 'ed-action-card';
    card.dataset.index = index;

    const header = document.createElement('div');
    header.className = 'ed-action-header';
    header.innerHTML = `
        <span class="action-dot ${styleClass(action.style)}"></span>
        <span class="action-time">${formatOffset(action.offsetSeconds)}</span>
        <span class="action-name">${escapeHtml(action.action)}</span>
        <button class="ed-btn-icon ed-btn-edit" title="Edit">&#9998;</button>
        <button class="ed-btn-icon ed-btn-duplicate" title="Duplicate">&#9109;</button>
        <button class="ed-btn-icon ed-btn-delete" title="Delete">&#10005;</button>
    `;
    card.appendChild(header);

    if (takeSaysOldWords(action)) {
        const note = document.createElement('div');
        note.className = 'ed-stale-take';
        note.innerHTML = `
            <span>Your recording may still say the old words.</span>
            <button type="button" class="btn-outline btn-small ed-btn-record-again">🎤 Record again</button>
        `;
        card.appendChild(note);
    }

    // Show edit form if this card is being edited
    if (state.editor.editingIndex === index) {
        card.appendChild(createActionEditForm(action, index));
    } else if (state.editor.expandedIndex === index) {
        card.appendChild(createActionDetails(action));
    }

    return card;
}

function createActionDetails(action) {
    const details = document.createElement('div');
    details.className = 'ed-action-details';
    const rows = [
        ['Offset', formatOffset(action.offsetSeconds)],
        ['Style', action.style || 'normal'],
        ['Mode', action.mode ? action.mode : 'default'],
        ['Haptic', action.hapticPattern || 'double'],
        ['Countdown beeps', action.countdown ? 'On' : 'Off'],
    ];
    if (action.pack && action.cue) {
        rows.push(['Pack cue', `${action.pack} / ${action.cue}`]);
        if (action.fallbackText) rows.push(['Spoken if missing', action.fallbackText]);
    }
    details.innerHTML = rows.map(([label, value]) =>
        `<div class="ed-detail-row"><span class="ed-detail-label">${escapeHtml(label)}</span><span class="ed-detail-value">${escapeHtml(String(value))}</span></div>`
    ).join('');
    return details;
}

/**
 * Markup for one recording block. Actions each get one for their cue; the
 * standalone prep-lead card gets one for the pack-wide "Get ready to…" clip.
 *
 * The prep lead is saved under the reserved id `prep-lead` (v57). The bake
 * stitches it in front of each group's member cue clips, so every prep plays
 * in the author's voice in a pocket — one recording covers the whole script.
 * Without one, preps fall back to TTS, which is silent under lock.
 *
 * @param {number} index - Action index (recorder state key; -1 for the lead)
 * @param {'main'|'prep-lead'} kind
 * @param {Object|null} action - null for the prep-lead card
 * @returns {string} HTML
 */
/** The words to record as the prep lead, as set on Step 1. */
function editorLeadInPrompt() {
    return (cleanLeadIn(state.editor.leadIn) || DEFAULT_LEAD_IN) +
        (state.editor.leadInAlone ? '' : '…');
}

function recordingBlockHtml(index, kind, action) {
    const isLead = kind === 'prep-lead';
    const idleTitle = isLead ? '🎤 Record the Prep Lead' : '🎤 Record Your Voice';
    const doneTitle = isLead ? '🎤 Prep Lead Recorded ✓' : '🎤 Recorded ✓';
    // Copy drafts pending the maintainer's review (v57).
    const idleHint = isLead
        ? 'Say &ldquo;' + escapeHtml(editorLeadInPrompt()) + '&rdquo; &mdash; just those words. ' +
          (state.editor.leadInAlone
              ? 'This one clip is the whole heads-up.'
              : 'This one clip opens every heads-up: the app follows it with the cue names in your voice.') +
          ' Without it, heads-ups use the robot voice.'
        : 'Record a cue in your own voice. Keep it short and clear.';
    const recordedHint = isLead
        ? 'Play checks the saved prep lead on this device.'
        : 'Play checks the saved recording on this device.';

    return `
        <div class="ed-recording-section idle" data-action-index="${index}" data-cue-kind="${kind}"
             data-title-idle="${escapeHtml(idleTitle)}" data-title-recorded="${escapeHtml(doneTitle)}">
            <div class="ed-recording-section-title">${escapeHtml(idleTitle)}</div>

            <div class="ed-recording-state-idle">
                <button type="button" class="btn-primary btn-small ed-btn-record">🎤 Record</button>
                <div class="ed-recording-hint">${idleHint}</div>
                <div class="ed-recording-hint">Recordings stay in this browser. A Home Screen app keeps its own, so record where you will use them.</div>
            </div>

            <div class="ed-recording-state-recording">
                <div style="display:flex; align-items:center;">
                    <span class="ed-recording-indicator"></span>
                    <span style="font-size:16px;">Recording...</span>
                </div>
                <div class="ed-recording-buttons">
                    <button type="button" class="btn-primary btn-small ed-btn-stop-record">⏹ Stop</button>
                    <button type="button" class="btn-outline btn-small ed-btn-cancel-record">Cancel</button>
                </div>
            </div>

            <div class="ed-recording-state-preview">
                <div style="font-size:14px; color:var(--text-secondary); margin-bottom:6px;">Your recording:</div>
                <audio class="ed-preview-audio" controls></audio>
                <div class="ed-recording-buttons">
                    <button type="button" class="btn-primary btn-small ed-btn-use-recording">✓ Use This Recording</button>
                    <button type="button" class="btn-outline btn-small ed-btn-rerecord">Re-record</button>
                </div>
                <div class="ed-recording-error-msg" style="display:none;"></div>
            </div>

            <div class="ed-recording-state-unsupported">
                <div style="font-size:14px; color:var(--text-dim);">Recording not supported in this browser.</div>
            </div>

            <div class="ed-recording-state-error">
                <div class="ed-recording-error-msg"></div>
                <div class="ed-recording-buttons" style="margin-top:8px;">
                    <button type="button" class="btn-outline btn-small ed-btn-retry-record">Try Again</button>
                </div>
            </div>

            <div class="ed-recording-state-recorded">
                <div class="ed-recording-buttons">
                    <button type="button" class="btn-primary btn-small ed-btn-play-cue">&#x25b6; Play</button>
                    <button type="button" class="btn-outline btn-small ed-btn-rerecord">Re-record</button>
                </div>
                <div class="ed-recording-hint">${recordedHint}</div>
            </div>
        </div>`;
}

function createActionEditForm(action, index) {
    const form = document.createElement('div');
    form.className = 'ed-action-edit';

    const mins = Math.floor(action.offsetSeconds / 60);
    const secs = action.offsetSeconds % 60;

    // Show the "fresh take" opt-out only when this line repeats elsewhere —
    // by default identical lines share one recording (see buildBatchSteps).
    const thisNorm = normalizeCueText(action.action);
    const hasDuplicate = thisNorm && state.editor.actions.some(
        (a, i) => i !== index && normalizeCueText(a.action) === thisNorm);
    const freshTakeHtml = hasDuplicate ? `
        <div class="ed-checkbox-row">
            <input type="checkbox" id="ed-freshtake-${index}" class="ed-freshtake-check" ${action.freshTake ? 'checked' : ''}>
            <label for="ed-freshtake-${index}" title="This line repeats elsewhere. Leave unchecked to reuse one recording for all of them; check to record a separate take just for this row.">Record a fresh take for this row</label>
        </div>` : '';

    form.innerHTML = `
        <label class="field-label" style="margin-top:8px;">Offset from start</label>
        <div class="ed-offset-row">
            <input type="number" class="ed-offset-min" aria-label="Offset minutes" value="${mins}" min="0" max="999" placeholder="0">
            <span>min</span>
            <input type="number" class="ed-offset-sec" aria-label="Offset seconds" value="${secs}" min="0" max="59" placeholder="0">
            <span>sec</span>
        </div>

        <label class="field-label">Action text *</label>
        <input type="text" class="field-input ed-action-text" aria-label="Action text" list="ed-action-text-options" value="${escapeHtml(action.action)}" placeholder="e.g. Wave left" maxlength="80">

        <label class="field-label">Style</label>
        <div class="ed-toggle-group ed-style-group">
            <button type="button" class="ed-toggle-btn${action.style === 'normal' ? ' selected' : ''}" data-val="normal" data-caption="Standard voice announcement." title="Standard voice announcement">Normal</button>
            <button type="button" class="ed-toggle-btn${action.style === 'emphasis' ? ' selected' : ''}" data-val="emphasis" data-caption="Louder, more urgent." title="Louder, more urgent announcement">Emphasis</button>
            <button type="button" class="ed-toggle-btn${action.style === 'alert' ? ' selected' : ''}" data-val="alert" data-caption="Highest priority — for critical moments." title="Highest priority — for critical moments">Alert</button>
        </div>
        <div class="ed-style-caption" style="font-size:14px; color:var(--text-dim); margin-top:4px;">${action.style === 'emphasis' ? 'Louder, more urgent.' : action.style === 'alert' ? 'Highest priority — for critical moments.' : 'Standard voice announcement.'}</div>

        <label class="field-label" title="Default: use the event's playback mode. Cue: beep prompts a person. Clip: speaker plays the recorded clip (no beep).">Playback mode</label>
        <div class="ed-toggle-group ed-mode-group">
            <button type="button" class="ed-toggle-btn${!action.mode ? ' selected' : ''}" data-val="default" title="Use the event-level playback mode">Default</button>
            <button type="button" class="ed-toggle-btn${action.mode === 'cue' ? ' selected' : ''}" data-val="cue" title="A beep prompts a person to speak or act">Cue</button>
            <button type="button" class="ed-toggle-btn${action.mode === 'clip' ? ' selected' : ''}" data-val="clip" title="The speaker plays the recorded clip — no beep, no human">Clip</button>
        </div>

        <label class="field-label">Haptic</label>
        <div class="ed-toggle-group ed-haptic-group">
            <button type="button" class="ed-toggle-btn${action.hapticPattern === 'single' ? ' selected' : ''}" data-val="single" title="One short vibration">Single</button>
            <button type="button" class="ed-toggle-btn${action.hapticPattern === 'double' ? ' selected' : ''}" data-val="double" title="Two quick vibrations">Double</button>
            <button type="button" class="ed-toggle-btn${action.hapticPattern === 'triple' ? ' selected' : ''}" data-val="triple" title="Three vibrations — strongest alert">Triple</button>
        </div>

        <div class="ed-checkbox-row">
            <input type="checkbox" id="ed-countdown-${index}" class="ed-countdown-check" ${action.countdown ? 'checked' : ''}>
            <label for="ed-countdown-${index}" title="3 ascending tones before this cue triggers">Countdown beeps</label>
        </div>
        ${freshTakeHtml}

        <label class="field-label">Resource Pack</label>
        <div style="font-size:14px; color:var(--text-dim); margin:2px 0 4px;">Pick <strong>My Voice</strong> to record your own cues now, or a pre-made pack for ready audio.</div>
        <select class="field-select ed-pack-select" aria-label="Resource pack">
            <option value="">None (spoken by the phone)</option>
        </select>
        <div class="ed-tts-hint" style="font-size:14px; color:var(--text-dim); margin-top:4px;">With no recording, the phone speaks the action text above.</div>
        <select class="field-select ed-cue-select" aria-label="Cue" style="display:none; margin-top:6px;">
            <option value="">Select a cue...</option>
        </select>
        <input type="text" class="field-input ed-fallback-text" aria-label="Words to speak if the recording is missing" placeholder="Words to speak if the recording is missing" style="display:none; margin-top:6px;" value="${escapeHtml(action.fallbackText || action.action)}" maxlength="80">

        ${recordingBlockHtml(index, 'main', action)}

        <div class="ed-form-actions">
            <button type="button" class="btn-primary btn-small ed-btn-save">Save</button>
            <button type="button" class="btn-outline btn-small ed-btn-form-cancel">Cancel</button>
        </div>
    `;

    // Populate pack dropdown async
    populatePackDropdown(form, action);

    // Initialize the recording section: browser support, then existing cue state
    form.querySelectorAll('.ed-recording-section').forEach(section => {
        if (!isVoiceRecorderSupported()) {
            updateRecordingSectionState(section, 'unsupported');
            return;
        }
        // Recorded state — keeps the full state-machine markup so
        // Re-record works (v49 gutted the innerHTML and killed it).
        const isOwnVoiceCue = !!(action.cue && action.pack === packManager.getSyntheticPackId());
        if (isOwnVoiceCue) updateRecordingSectionState(section, 'recorded');
    });

    return form;
}

/** Fill a select: a first choice with no value, then [value, label] pairs. */
function fillSelect(select, none, choices, chosen) {
    select.innerHTML = '';
    for (const [value, label] of [['', none], ...choices]) {
        const opt = document.createElement('option');
        opt.value = value;
        opt.textContent = label;
        select.appendChild(opt);
    }
    select.value = chosen;
}

/**
 * Show a step's pack and cue in its form, and offer the others. What the step
 * has is there from the start and stays, on this phone or not: Save reads the
 * form, and must not drop it.
 */
async function populatePackDropdown(form, action) {
    const packSelect = form.querySelector('.ed-pack-select');
    const cueSelect = form.querySelector('.ed-cue-select');
    const fallbackInput = form.querySelector('.ed-fallback-text');
    const NO_PACK = 'None (spoken by the phone)';
    const own = action.pack || '';
    fillSelect(packSelect, NO_PACK, own ? [[own, own]] : [], own);
    const ttsHint = form.querySelector('.ed-tts-hint');
    let cues = null;
    if (own) {
        cues = populateCueDropdown(cueSelect, own, action.cue);
        cueSelect.style.display = '';
        fallbackInput.style.display = '';
        if (ttsHint) ttsHint.style.display = 'none';
    }

    // Wire pack change → populate cues
    packSelect.onchange = async () => {
        const packId = packSelect.value;
        if (!packId) {
            cueSelect.style.display = 'none';
            fallbackInput.style.display = 'none';
            fillSelect(cueSelect, 'Select a cue...', [], '');
            cueSelect.dataset.pack = '';
            if (ttsHint) ttsHint.style.display = '';
            return;
        }
        await populateCueDropdown(cueSelect, packId, packId === own ? action.cue : null);
        cueSelect.style.display = '';
        fallbackInput.style.display = '';
        if (ttsHint) ttsHint.style.display = 'none';
    };

    try {
        const packs = await packManager.listPacks();
        const syntheticId = packManager.getSyntheticPackId();
        // U2: "My Voice" isn't a pre-made pack — it's record-on-the-fly. Label it
        // so that's obvious, and float it to the top of the list.
        packs.sort((a, b) => (a.id === syntheticId ? -1 : b.id === syntheticId ? 1 : 0));
        const choices = packs.map(p => [p.id, p.id === syntheticId ? '🎤 My Voice (record your own cues)' : p.name]);
        if (own && !packs.some(p => p.id === own)) choices.unshift([own, 'Voice pack not on this phone (' + own + ')']);
        fillSelect(packSelect, NO_PACK, choices, packSelect.value);
    } catch { /* IDB not available — leave what the step has */ }
    await cues;
}

async function populateCueDropdown(cueSelect, packId, selectedCue) {
    const NO_CUE = 'Select a cue...';
    const own = selectedCue || '';
    cueSelect.dataset.pack = packId;
    fillSelect(cueSelect, NO_CUE, own ? [[own, own]] : [], own);
    const cues = await packManager.getCueList(packId).catch(() => []);
    if (cueSelect.dataset.pack !== packId) return; // another pack was picked meanwhile
    const choices = cues.map(id => [id, id]);
    if (own && !cues.includes(own)) choices.unshift([own, own + ' (not on this phone)']);
    fillSelect(cueSelect, NO_CUE, choices, cueSelect.value);
}

// Per-block recorder state tracking. Keyed by "<actionIndex>:<cueKind>" —
// each action's cue block and the standalone prep-lead card ("-1:prep-lead")
// get their own recorder. Format: { [key]: { recorder, blob, objectUrl } }
const _actionRecorders = {};

/**
 * Initialize or retrieve recorder state for one recording block.
 */
function getActionRecorderState(actionIndex, kind = 'main') {
    const key = actionIndex + ':' + kind;
    if (!_actionRecorders[key]) {
        const recorder = createVoiceRecorder();
        // Another block took the microphone: this one is no longer recording
        recorder.onReplaced = () => {
            const section = $('ed-action-list').querySelector(
                `.ed-recording-section.recording[data-action-index="${actionIndex}"][data-cue-kind="${kind}"]`);
            if (section) updateRecordingSectionState(section, 'idle');
        };
        _actionRecorders[key] = { recorder, blob: null, objectUrl: null };
    }
    return _actionRecorders[key];
}

/** Recorder state for the block a click landed in. */
function getRecorderStateForSection(section) {
    return getActionRecorderState(
        parseInt(section.dataset.actionIndex), section.dataset.cueKind || 'main');
}

/**
 * The cue id a recording block writes to: the reserved `prep-lead` for the
 * standalone lead card, else the action's own cue.
 * Returns null when there's no cue to derive from.
 */
function sectionCueId(section, action) {
    if (section.dataset.cueKind === 'prep-lead') return 'prep-lead';
    if (!action || !action.cue) return null;
    return action.cue;
}

/**
 * Update the recording section UI state.
 */
function updateRecordingSectionState(section, state, errorMsg = '') {
    section.className = `ed-recording-section ${state}`;
    const title = section.querySelector('.ed-recording-section-title');
    if (title) {
        title.textContent = (state === 'recorded')
            ? (section.dataset.titleRecorded || '🎤 Recorded ✓')
            : (section.dataset.titleIdle || '🎤 Record Your Voice');
    }
    if (state === 'error' && errorMsg) {
        // Scope to the error-state block: the preview state has its own
        // (hidden) .ed-recording-error-msg earlier in the DOM.
        const errorEl = section.querySelector('.ed-recording-state-error .ed-recording-error-msg');
        if (errorEl) errorEl.textContent = errorMsg;
    }
}

/** True if a saved draft other than the one being edited plays this My Voice cue. */
async function cueInAnotherDraft(cueId) {
    const editor = state.editor;
    if (editor.saving) await editor.saving.catch(() => {}); // a new draft gets its id
    const packId = packManager.getSyntheticPackId();
    try {
        return (await draftManager.listDrafts()).some(d => d.id !== editor.draftId
            && (d.actions || []).some(a => a && a.pack === packId && a.cue === cueId));
    } catch (e) {
        return true; // cannot tell, so do not replace it
    }
}

/**
 * Store a take for a timeline row and point the row's cue at it. It replaces
 * the recording the row has only if nothing else would lose that one: no row
 * with other words and no other draft plays it, and this is no "fresh take".
 * Otherwise it is stored beside it. Rows with the same words go on sharing.
 * @param {Object} action
 * @param {AudioBuffer} audioBuffer
 * @param {string} [words] - what was said, if the row does not have that text yet
 */
async function saveTake(action, audioBuffer, words = action.action) {
    const packId = packManager.getSyntheticPackId();
    const old = (action.pack === packId && action.cue !== 'prep-lead' && action.cue) || null;
    const elsewhere = !!old && await cueInAnotherDraft(old);
    const sharing = state.editor.actions.filter(a => old && a !== action && a.pack === packId && a.cue === old);
    const sameWords = sharing.filter(a => normalizeCueText(a.action) === normalizeCueText(words));
    const replace = !!old && !action.freshTake && !elsewhere && sameWords.length === sharing.length;
    const { cueId } = await packManager.saveSyntheticCue(
        replace ? old : packManager.generateCueId(words), audioBuffer, { overwrite: replace });
    const follow = sameWords.filter(a => replace || !(action.freshTake || a.freshTake));
    for (const a of [action, ...follow]) Object.assign(a, { pack: packId, cue: cueId, recordedFor: words });
}

/** True if the row was renamed after its own-voice take was made. */
function takeSaysOldWords(action) {
    return !!(action.cue && action.recordedFor && action.pack === packManager.getSyntheticPackId())
        && normalizeCueText(action.recordedFor) !== normalizeCueText(action.action);
}

/**
 * Set the preview audio source and show it.
 */
function showRecordingPreview(section, blob) {
    const audio = section.querySelector('.ed-preview-audio');
    const recorderState = section.dataset.recorderState ? JSON.parse(section.dataset.recorderState) : {};

    // Revoke old URL if it exists
    if (recorderState.objectUrl) {
        URL.revokeObjectURL(recorderState.objectUrl);
    }

    const newUrl = URL.createObjectURL(blob);
    audio.src = newUrl;
    recorderState.objectUrl = newUrl;
    section.dataset.recorderState = JSON.stringify(recorderState);
}
