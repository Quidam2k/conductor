// ═══════════════════════════════════════════════════════════════════════════
// Batch Voice Recorder Flow
// ═══════════════════════════════════════════════════════════════════════════

let _batchRecorderState = {
    isActive: false,
    steps: [],
    currentIdx: 0,
    recorder: null,
    blob: null,
    objectUrl: null,
};

/**
 * Find all actions that don't have a cue.
 * (Note: async validation skipped for sync iteration; hasCue check happens at use time)
 */
function findUncuedActions() {
    const uncued = [];
    state.editor.actions.forEach((action, index) => {
        // Simple check: no cue at all
        if (!action.cue) {
            uncued.push(index);
        }
    });
    return uncued;
}

/**
 * Normalized cue text — the key we treat two lines as "the same" by, so a script
 * that repeats "Freeze" three times records it once and reuses the take.
 * Blank text normalizes to '' and never matches (each blank keeps its own step).
 */
function normalizeCueText(t) {
    return (t || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * An existing action whose own-voice (synthetic pack) recording another row can
 * reuse — same normalized text, has a cue, not the excluded row. Used to auto-
 * fill an identical new/edited row so you don't re-record the same line.
 */
function findReusableSyntheticCue(text, excludeIndex) {
    const norm = normalizeCueText(text);
    if (!norm) return null;
    const syntheticPackId = packManager.getSyntheticPackId();
    for (let i = 0; i < state.editor.actions.length; i++) {
        if (i === excludeIndex) continue;
        const a = state.editor.actions[i];
        if (a.cue && a.pack === syntheticPackId && normalizeCueText(a.action) === norm && !takeSaysOldWords(a)) {
            return { pack: a.pack, cue: a.cue, fallbackText: a.fallbackText, recordedFor: a.recordedFor };
        }
    }
    return null;
}

/**
 * Give every uncued, non-freshTake row an identical earlier line's own-voice
 * recording. Called before a batch pass so the pass only records new cues.
 */
function inheritExistingCues() {
    state.editor.actions.forEach((a, i) => {
        if (a.cue || a.freshTake) return;
        const reuse = findReusableSyntheticCue(a.action, i);
        if (reuse) {
            a.pack = reuse.pack;
            a.cue = reuse.cue;
            a.recordedFor = reuse.recordedFor;
            a.fallbackText = a.fallbackText || reuse.fallbackText || a.action;
        }
    });
}

/**
 * After recording (or assigning) a cue for one action, give every later,
 * still-uncued action with the same normalized text the same cue — the "record
 * once, reuse the take" payoff. Rows flagged freshTake are left alone.
 */
function propagateCueToDuplicates(sourceIndex) {
    const src = state.editor.actions[sourceIndex];
    if (!src || !src.cue) return;
    const norm = normalizeCueText(src.action);
    if (!norm) return;
    state.editor.actions.forEach((a, i) => {
        if (i === sourceIndex || a.cue || a.freshTake) return;
        if (normalizeCueText(a.action) === norm) {
            a.pack = src.pack;
            a.cue = src.cue;
            a.recordedFor = src.recordedFor;
            a.fallbackText = a.fallbackText || src.fallbackText || a.action;
        }
    });
}

/**
 * The teleprompter steps for a batch pass: the one reusable "Get ready to…"
 * prep lead first (v57 — it opens every prep in the bake), then each action's
 * cue in timeline order. Repair passes (onlyIndices) skip the lead: they exist
 * to fill cue gaps, and the lead card covers re-recording it.
 *
 * Identical lines record ONCE: only the first occurrence of a given normalized
 * text gets a record step; later duplicates inherit that take (see
 * propagateCueToDuplicates, called when the first take is saved). A row flagged
 * freshTake opts out — it always gets its own step and its own distinct cue.
 * @param {number[]|null} onlyIndices - Restrict to these action indices (repair pass).
 * @returns {Array<{index?: number, kind: 'main'|'prep-lead'}>}
 */
function buildBatchSteps(onlyIndices) {
    const steps = [];
    if (!onlyIndices) steps.push({ kind: 'prep-lead' });
    const firstSeen = new Set();
    state.editor.actions.forEach((action, index) => {
        if (onlyIndices && !onlyIndices.includes(index)) return;
        const norm = normalizeCueText(action.action);
        if (norm && !action.freshTake) {
            if (firstSeen.has(norm)) return;  // a later duplicate — it will inherit
            firstSeen.add(norm);
        }
        steps.push({ index, kind: 'main' });
    });
    return steps;
}

/** The prep lead the editor stamps on every action (see finalizeEditorEvent). */
const EDITOR_NOTICE_SECONDS = 10;

/** Actions that already have a recording in the user's own voice. */
function ownVoiceActions() {
    const syntheticPackId = packManager.getSyntheticPackId();
    return state.editor.actions.filter(a => a.cue && a.pack === syntheticPackId);
}

/**
 * Update the batch recorder / play-all button visibility and state.
 */
function updateBatchRecorderButtonVisibility() {
    const btn = $('btn-record-batch');
    if (!btn) return;

    const isSupported = isVoiceRecorderSupported();
    const total = state.editor.actions.length;
    const uncued = findUncuedActions();
    const missingBtn = $('btn-record-missing');
    const hint = $('record-batch-hint');
    $('record-batch-lead').textContent = '“' + editorLeadInPrompt() + '”';
    $('record-batch-glue').textContent = state.editor.leadInAlone
        ? 'Each heads-up is just the lead.'
        : 'The app glues the lead to your cue names for each heads-up.';

    // Headline pass covers everything and stays available once cues exist —
    // re-recording the whole script is a normal thing to want.
    if (isSupported && total > 0) {
        btn.style.display = '';
        btn.title = `Record the prep lead and every cue (${total} action${total !== 1 ? 's' : ''})`;
        if (hint) hint.style.display = '';
    } else {
        btn.style.display = 'none';
        if (hint) hint.style.display = 'none';
    }

    // Repair pass — only when some, but not all, actions still need a cue.
    if (missingBtn) {
        if (isSupported && uncued.length > 0 && uncued.length < total) {
            missingBtn.style.display = '';
            missingBtn.textContent = `🎤 Record the ${uncued.length} missing`;
        } else {
            missingBtn.style.display = 'none';
        }
    }

    const playAllBtn = $('btn-play-all-cues');
    if (playAllBtn) {
        playAllBtn.style.display = state.editor.actions.some(a => a.pack && a.cue) ? '' : 'none';
    }

    updateActionTextOptions();
}

/**
 * Keep the repeat-text dropdown in sync with the script. Scripts reuse the same
 * cue text a lot ("Freeze", "Freeze", "Freeze"), and retyping it by hand is how
 * you end up with two near-identical cues and two separate recordings.
 */
function updateActionTextOptions() {
    const list = $('ed-action-text-options');
    if (!list) return;
    const seen = [];
    for (const a of state.editor.actions) {
        const t = (a.action || '').trim();
        if (t && !seen.includes(t)) seen.push(t);
    }
    list.innerHTML = seen.map(t => `<option value="${escapeHtml(t)}"></option>`).join('');
}

/**
 * Start the batch recorder flow.
 * @param {'all'|'missing'} [mode='all']
 */
function startBatchRecorder(mode = 'all') {
    // First let any uncued row adopt an identical line's existing recording, so
    // the pass only asks for genuinely new cues.
    inheritExistingCues();
    const steps = buildBatchSteps(mode === 'missing' ? findUncuedActions() : null);
    if (steps.length === 0) return;

    _batchRecorderState = {
        isActive: true,
        steps,
        currentIdx: 0,
        recorder: createVoiceRecorder(),
        blob: null,
        objectUrl: null,
    };
    _batchRecorderState.recorder.onReplaced = () => setBatchRecorderRecording(false);
    setBatchRecorderRecording(false);

    showBatchRecorderUI();
}

/**
 * Show the batch recorder overlay and initialize the first step.
 */
function showBatchRecorderUI() {
    const overlay = $('batch-recorder-overlay');
    overlay.style.display = 'flex';
    trapFocus(overlay);
    showBatchRecorderAction();
}

/** Can this step be recorded right now? The lead always can; cues need their action. */
function batchStepIsRecordable(step) {
    if (step.kind === 'prep-lead') return true;
    return !!state.editor.actions[step.index];
}

/**
 * Display the current step in the batch recorder, skipping any that are no
 * longer recordable (their action vanished mid-pass).
 */
function showBatchRecorderAction() {
    const state_local = _batchRecorderState;

    while (state_local.currentIdx < state_local.steps.length &&
           !batchStepIsRecordable(state_local.steps[state_local.currentIdx])) {
        state_local.currentIdx++;
    }
    if (state_local.currentIdx >= state_local.steps.length) {
        showBatchRecorderComplete();
        return;
    }

    const step = state_local.steps[state_local.currentIdx];
    const isLead = step.kind === 'prep-lead';
    const action = isLead ? null : state.editor.actions[step.index];

    $('batch-step-label').textContent = isLead ? 'Prep lead' : 'Cue';
    $('batch-cue-text').textContent = isLead ? editorLeadInPrompt() : action.action;
    $('batch-progress').textContent = `${state_local.currentIdx + 1} of ${state_local.steps.length}`;

    // Reset UI to idle (record button visible, preview hidden)
    $('btn-batch-record').style.display = '';
    $('batch-preview-audio').style.display = 'none';
    $('batch-action-buttons').style.display = 'none';
    $('batch-complete-buttons').style.display = 'none';
    $('batch-complete-status').style.display = 'none';
    $('batch-error-msg').style.display = 'none';

    // Reset state
    state_local.blob = null;
    if (state_local.objectUrl) {
        URL.revokeObjectURL(state_local.objectUrl);
        state_local.objectUrl = null;
    }
}

/**
 * End of the pass: offer to hear the whole script back before leaving.
 */
function showBatchRecorderComplete() {
    $('batch-step-label').textContent = '';
    $('batch-cue-text').textContent = 'That’s the whole script.';
    $('batch-progress').textContent = '';
    $('btn-batch-record').style.display = 'none';
    $('batch-preview-audio').style.display = 'none';
    $('batch-action-buttons').style.display = 'none';
    $('batch-error-msg').style.display = 'none';
    $('batch-complete-status').style.display = 'none';
    $('batch-complete-buttons').style.display = 'flex';
    saveDraftFromEditor().catch(() => {});
}

/** Advance one step and render, or land on the completion panel. */
function advanceBatchRecorder() {
    _batchRecorderState.currentIdx++;
    showBatchRecorderAction();
}

/**
 * Update batch recorder button UI for recording state.
 */
function setBatchRecorderRecording(isRecording) {
    const btn = $('btn-batch-record');
    if (isRecording) {
        btn.textContent = '⏹ Stop';
        btn.classList.remove('btn-primary');
        btn.classList.add('btn-outline');
    } else {
        btn.textContent = '🎤 Record';
        btn.classList.remove('btn-outline');
        btn.classList.add('btn-primary');
    }
}

/**
 * Recordings live only in this browser's storage. Once there is one, ask the
 * browser to keep it and, once per phone, offer to save a copy.
 */
async function protectRecordings() {
    ensureDurableStorage();
    const KEY = 'conductor-voice-copy-offered';
    try {
        if (localStorage.getItem(KEY)) return;
        localStorage.setItem(KEY, '1');
    } catch (e) { return; } // cannot remember the answer, so do not nag
    if (await askConfirm('Save a copy of your voice pack now? Your recordings are only in this browser, ' +
        'and it can clear them. You can do this later from the Review step.', 'Share', 'Later')) {
        await shareVoicePackZip();
    }
}

/**
 * Close the batch recorder overlay and return to editor.
 */
function closeBatchRecorder() {
    const saved = _batchRecorderState.saved;
    const overlay = $('batch-recorder-overlay');
    overlay.style.display = 'none';
    releaseFocus();

    stopPlayAllCues();

    if (_batchRecorderState.recorder) {
        _batchRecorderState.recorder.cancel();
    }
    if (_batchRecorderState.objectUrl) {
        URL.revokeObjectURL(_batchRecorderState.objectUrl);
    }

    _batchRecorderState = {
        isActive: false,
        steps: [],
        currentIdx: 0,
        recorder: null,
        blob: null,
        objectUrl: null,
    };

    // Re-render to update UI
    renderEditorTimeline();
    if (saved) protectRecordings();
}

// Wire batch recorder buttons — the whole script, or just the actions that
// still have no cue.
async function openBatchRecorder(mode) {
    if (!(await keepOpenStep())) return;
    renderEditorTimeline();
    startBatchRecorder(mode);
}
$('btn-record-batch').addEventListener('click', () => openBatchRecorder('all'));
$('btn-record-missing').addEventListener('click', () => openBatchRecorder('missing'));

// Wire batch overlay close button
$('btn-batch-close').addEventListener('click', () => {
    closeBatchRecorder();
});

// Wire batch record button
$('btn-batch-record').addEventListener('click', async () => {
    const state_local = _batchRecorderState;
    if (!state_local.isActive) return;

    const btn = $('btn-batch-record');
    if (btn.textContent.includes('Record')) {
        // Start recording
        try {
            setBatchRecorderRecording(true);
            await state_local.recorder.start();
        } catch (err) {
            if (err.name === 'AbortError') return; // cancelled, nothing to report
            setBatchRecorderRecording(false);
            $('batch-error-msg').textContent = err.message;
            $('batch-error-msg').style.display = '';
        }
    } else {
        // Stop recording
        try {
            const blob = await state_local.recorder.stop();
            state_local.blob = blob;
            setBatchRecorderRecording(false);

            // Show preview and action buttons
            const audio = $('batch-preview-audio');
            const newUrl = URL.createObjectURL(blob);
            audio.src = newUrl;
            state_local.objectUrl = newUrl;
            audio.style.display = '';
            $('batch-action-buttons').style.display = 'flex';
        } catch (err) {
            setBatchRecorderRecording(false);
            if (err.name === 'AbortError') return;
            $('batch-error-msg').textContent = err.message;
            $('batch-error-msg').style.display = '';
        }
    }
});

// Wire batch use button
$('btn-batch-use').addEventListener('click', async () => {
    const state_local = _batchRecorderState;
    if (!state_local.isActive || !state_local.blob || state_local.storing) return;
    state_local.storing = true; // a second tap must not skip the next cue

    const step = state_local.steps[state_local.currentIdx];
    const action = state.editor.actions[step.index];

    try {
        const processed = await processRecording(state_local.blob);

        if (step.kind === 'prep-lead') {
            // The one reusable lead — saved under the reserved id, no action involved.
            await packManager.saveSyntheticCue('prep-lead', processed.audioBuffer,
                { overwrite: true, leadIn: state.editor.leadIn });
        } else {
            await saveTake(action, processed.audioBuffer);
            action.fallbackText = action.fallbackText || action.action;

            // Record once, reuse the take: hand this cue to identical later rows.
            if (!action.freshTake) propagateCueToDuplicates(step.index);
        }

        state_local.saved = true;
        saveDraftFromEditor().catch(() => {}); // the pass can end here any way it likes
        if (_batchRecorderState === state_local) advanceBatchRecorder();
        else updateBatchRecorderButtonVisibility(); // closed while this was being stored
    } catch (err) {
        $('batch-error-msg').textContent = err.message;
        $('batch-error-msg').style.display = '';
    } finally {
        state_local.storing = false;
    }
});

// Wire batch skip button
$('btn-batch-skip').addEventListener('click', () => {
    if (!_batchRecorderState.isActive || _batchRecorderState.storing) return;
    advanceBatchRecorder();
});

// Wire batch re-record button
$('btn-batch-rerecord').addEventListener('click', () => {
    const state_local = _batchRecorderState;
    if (!state_local.objectUrl || state_local.storing) return;

    URL.revokeObjectURL(state_local.objectUrl);
    state_local.objectUrl = null;
    state_local.blob = null;
    showBatchRecorderAction();
});

// Wire batch done button
$('btn-batch-done').addEventListener('click', () => {
    const state_local = _batchRecorderState;
    if (!state_local.isActive) return;

    closeBatchRecorder();
    saveDraftFromEditor().catch(() => {});
});

// Wire the end-of-pass buttons
$('btn-batch-finish').addEventListener('click', () => {
    closeBatchRecorder();
    saveDraftFromEditor().catch(() => {});
});
$('btn-batch-play-all').addEventListener('click', () => {
    togglePlayAllCues($('btn-batch-play-all'), $('batch-complete-status'), '▶ Play all cues');
});

// ═══════════════════════════════════════════════════════════════════════════
// Play all cues — hear the recorded script back as one piece
// ═══════════════════════════════════════════════════════════════════════════

/** @type {{cancelled: boolean, player: HTMLAudioElement|null}|null} */
let _playAllToken = null;

/** Play one stored WAV to completion (or until cancelled). */
function playStoredCue(buf, token) {
    return new Promise((resolve) => {
        const url = URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
        const player = new Audio(url);
        token.player = player;
        let settled = false;
        const done = () => {
            if (settled) return;
            settled = true;
            URL.revokeObjectURL(url);
            if (token.player === player) token.player = null;
            resolve();
        };
        player.addEventListener('ended', done);
        player.addEventListener('error', done);
        const started = player.play();
        if (started && typeof started.catch === 'function') started.catch(done);
    });
}

function sleepCancellable(ms, token) {
    return new Promise(resolve => setTimeout(resolve, token.cancelled ? 0 : ms));
}

/** Stop an in-flight play-all run. Safe to call when nothing is playing. */
function stopPlayAllCues() {
    if (!_playAllToken) return;
    _playAllToken.cancelled = true;
    if (_playAllToken.player) {
        try { _playAllToken.player.pause(); } catch (e) { /* already gone */ }
    }
    _playAllToken = null;
}

/**
 * Play every saved cue in timeline order — the prep lead first (if recorded),
 * then each action's cue, with a short gap. Tapping again stops.
 * @param {HTMLElement} btn - Button to flip between play/stop
 * @param {HTMLElement} statusEl - Line to report progress on
 * @param {string} label - The button's resting label
 */
async function togglePlayAllCues(btn, statusEl, label) {
    if (_playAllToken) {
        stopPlayAllCues();
        btn.textContent = label;
        statusEl.style.display = 'none';
        return;
    }

    const actions = state.editor.actions.filter(a => a.pack && a.cue);
    if (actions.length === 0) return;

    const token = { cancelled: false, player: null };
    _playAllToken = token;
    btn.textContent = '⏹ Stop';
    statusEl.style.display = '';

    let played = 0;
    try {
        // The prep lead opens the playback — the same way it opens every
        // baked prep — so the author hears the glue clip in context.
        try {
            const words = await packManager.getOwnLeadWords();
            const leadBuf = words && sameLeadIn(words, state.editor.leadIn) && await packManager.getCueAudioData(
                packManager.getSyntheticPackId(), 'prep-lead');
            if (leadBuf && !token.cancelled) {
                statusEl.textContent = 'Playing the prep lead';
                await playStoredCue(leadBuf, token);
                played++;
                await sleepCancellable(350, token);
            }
        } catch (e) { /* no lead recorded */ }

        for (let i = 0; i < actions.length; i++) {
            if (token.cancelled) break;
            const action = actions[i];
            statusEl.textContent = `Playing ${i + 1} of ${actions.length}: ${action.action}`;

            let buf = null;
            try {
                buf = await packManager.getCueAudioData(action.pack, action.cue);
            } catch (e) { buf = null; }
            if (!buf) continue; // cue lives in an imported pack
            await playStoredCue(buf, token);
            played++;
            await sleepCancellable(350, token);
        }
    } finally {
        const wasCancelled = token.cancelled;
        if (_playAllToken === token) _playAllToken = null;
        btn.textContent = label;
        if (wasCancelled) {
            statusEl.style.display = 'none';
        } else if (played === 0) {
            statusEl.textContent = 'No recordings found on this device.';
        } else {
            statusEl.textContent = `Played ${played} recording${played !== 1 ? 's' : ''}.`;
        }
    }
}

$('btn-play-all-cues').addEventListener('click', () => {
    togglePlayAllCues($('btn-play-all-cues'), $('play-all-status'), '▶ Play all cues');
});

// ═══════════════════════════════════════════════════════════════════════════
// The open step form: using a take, and keeping what was typed
// ═══════════════════════════════════════════════════════════════════════════

/** The last "Use This Recording", so nothing reads the form before it is done. */
let _takeBeingStored = Promise.resolve();

/**
 * Store the take a recording block is previewing and give it to its step (or
 * to the prep lead: one clip per pack, no step involved).
 * @param {HTMLElement} section
 * @returns {Promise<boolean>} false if it failed; the block then says why
 */
async function useTake(section) {
    const recState = getRecorderStateForSection(section);
    if (!recState.blob) {
        updateRecordingSectionState(section, 'error', 'No recording to save');
        return false;
    }
    recState.storing = true;
    try {
        if (section.dataset.cueKind === 'prep-lead') {
            const processed = await processRecording(recState.blob);
            await packManager.saveSyntheticCue('prep-lead', processed.audioBuffer,
                { overwrite: true, leadIn: state.editor.leadIn });
            await showLeadRecording(section);
        } else {
            const action = state.editor.actions[parseInt(section.dataset.actionIndex)];
            // The form may hold newer text, and a newer tick, than the saved row
            const editForm = section.closest('.ed-action-edit');
            const freshCheck = editForm && editForm.querySelector('.ed-freshtake-check');
            if (freshCheck) action.freshTake = freshCheck.checked;
            const words = (editForm && editForm.querySelector('.ed-action-text').value.trim()) || action.action;

            const processed = await processRecording(recState.blob);
            await saveTake(action, processed.audioBuffer, words);
            action.fallbackText = action.fallbackText || action.action;
            if (editForm) {
                await populatePackDropdown(editForm, action);
                editForm.querySelector('.ed-fallback-text').value = action.fallbackText;
                section.closest('.ed-action-card')?.querySelector('.ed-stale-take')?.remove();
            }
            // Play + Re-record: the full markup stays in place, so both keep working
            updateRecordingSectionState(section, 'recorded');
        }
        recState.blob = null;
        saveDraftFromEditor().catch(() => {});
        return true;
    } catch (err) {
        updateRecordingSectionState(section, 'error', err.message);
        return false;
    } finally {
        recState.storing = false;
    }
}

/** The open step form, or null. */
function openStepForm() {
    return state.editor.editingIndex >= 0 ? $('ed-action-list').querySelector('.ed-action-edit') : null;
}

function askForStepText(editForm) {
    $('ed-timeline-error').textContent = 'This step has no action text. Type it, or press Cancel.';
    editForm.querySelector('.ed-action-text').focus();
}

/**
 * Write a step form to its row, and the draft. The form stays on screen.
 * @returns {boolean} false if it cannot be saved; the timeline step says why.
 *     A new form with nothing in it is nothing to save.
 */
function saveStepForm(editForm = openStepForm(), index = state.editor.editingIndex) {
    if (!editForm || !editForm.isConnected) return true;
    const actionText = editForm.querySelector('.ed-action-text').value.trim();
    const before = state.editor.actions[index] || {};
    if (!actionText) {
        if (!before.action && !before.cue) return true;
        askForStepText(editForm);
        return false;
    }

    const minVal = parseInt(editForm.querySelector('.ed-offset-min').value) || 0;
    const secVal = parseInt(editForm.querySelector('.ed-offset-sec').value) || 0;
    const offset = Math.max(0, minVal * 60 + secVal);

    const styleBtn = editForm.querySelector('.ed-style-group .ed-toggle-btn.selected');
    const hapticBtn = editForm.querySelector('.ed-haptic-group .ed-toggle-btn.selected');
    const modeBtn = editForm.querySelector('.ed-mode-group .ed-toggle-btn.selected');
    const countdownCheck = editForm.querySelector('.ed-countdown-check');

    const packSelect = editForm.querySelector('.ed-pack-select');
    const cueSelect = editForm.querySelector('.ed-cue-select');
    const fallbackInput = editForm.querySelector('.ed-fallback-text');

    const packId = packSelect ? packSelect.value : '';
    const cueId = cueSelect ? cueSelect.value : '';
    let fallbackText = fallbackInput ? fallbackInput.value.trim() : '';

    // A renamed step: its fallback words follow, unless they were set apart
    const renamed = !!before.action && before.action !== actionText;
    if (renamed && normalizeCueText(fallbackText) === normalizeCueText(before.action)) fallbackText = actionText;

    const freshCheck = editForm.querySelector('.ed-freshtake-check');
    const freshTake = freshCheck ? freshCheck.checked : !!before.freshTake;

    const newAction = {
        offsetSeconds: offset,
        action: actionText,
        style: styleBtn ? styleBtn.dataset.val : 'normal',
        hapticPattern: hapticBtn ? hapticBtn.dataset.val : 'double',
        mode: (modeBtn && (modeBtn.dataset.val === 'cue' || modeBtn.dataset.val === 'clip')) ? modeBtn.dataset.val : null,
        countdown: countdownCheck.checked,
        audioAnnounce: true,
        pack: packId || null,
        cue: cueId || null,
        fallbackText: (packId && cueId && fallbackText) ? fallbackText : null,
        freshTake: freshTake,
    };
    // The words its take was recorded for (only the editor uses this)
    if (packId === before.pack && cueId && cueId === before.cue) {
        newAction.recordedFor = before.recordedFor || (renamed ? before.action : undefined);
    }

    // If this line already exists with its own recording and this row has no
    // cue of its own, reuse that take (unless the author opted for a fresh one).
    if (!newAction.pack && !newAction.cue && !freshTake) {
        const reuse = findReusableSyntheticCue(actionText, index);
        if (reuse) {
            newAction.pack = reuse.pack;
            newAction.cue = reuse.cue;
            newAction.recordedFor = reuse.recordedFor;
            newAction.fallbackText = newAction.fallbackText || reuse.fallbackText || actionText;
        }
    }

    state.editor.actions[index] = newAction;
    saveDraftFromEditor().catch(() => {});
    return true;
}

/**
 * Before anything redraws or leaves the list: save the open form as if Save was
 * pressed. A take nobody has pressed "Use" on would be lost, so ask about it.
 * @returns {Promise<boolean>} false when the person has to look at the form
 *     first, or went to another screen while being asked
 */
async function keepOpenStep(editForm = openStepForm(), index = state.editor.editingIndex) {
    await _takeBeingStored;
    for (const section of $('ed-action-list').querySelectorAll('.ed-recording-section.preview')) {
        if (await askConfirm('You have not used your new recording yet. Use it?', 'Use it', 'Throw it away')) {
            if (!(await useTake(section))) return false;
        } else {
            getRecorderStateForSection(section).blob = null;
            updateRecordingSectionState(section, 'idle');
        }
    }
    if (state.mode !== 'editor-timeline' || !saveStepForm(editForm, index)) return false;
    state.editor.editingIndex = -1;
    return true;
}

// Event delegation for timeline editor actions
$('ed-action-list').addEventListener('click', async (e) => {
    const card = e.target.closest('.ed-action-card, .ed-prep-lead-card');
    if (!card) return;
    const index = parseInt(card.dataset.index);

    // ═══════════════════════════════════════════════════════════════
    // Recording Section Handlers
    // ═══════════════════════════════════════════════════════════════

    // Record button (start recording)
    if (e.target.closest('.ed-btn-record')) {
        const section = e.target.closest('.ed-recording-section');
        const recState = getRecorderStateForSection(section);

        (async () => {
            try {
                updateRecordingSectionState(section, 'recording');
                await recState.recorder.start();
            } catch (err) {
                if (err.name === 'AbortError') return; // cancelled, nothing to report
                updateRecordingSectionState(section, 'error', err.message);
            }
        })();
        return;
    }

    // Stop recording button
    if (e.target.closest('.ed-btn-stop-record')) {
        const section = e.target.closest('.ed-recording-section');
        const recState = getRecorderStateForSection(section);

        (async () => {
            try {
                const blob = await recState.recorder.stop();
                recState.blob = blob;
                showRecordingPreview(section, blob);
                updateRecordingSectionState(section, 'preview');
            } catch (err) {
                if (err.name === 'AbortError') updateRecordingSectionState(section, 'idle');
                else updateRecordingSectionState(section, 'error', err.message);
            }
        })();
        return;
    }

    // Cancel recording button
    if (e.target.closest('.ed-btn-cancel-record')) {
        const section = e.target.closest('.ed-recording-section');
        const recState = getRecorderStateForSection(section);
        recState.recorder.cancel();
        updateRecordingSectionState(section, 'idle');
        return;
    }

    // Use this recording button
    if (e.target.closest('.ed-btn-use-recording')) {
        const section = e.target.closest('.ed-recording-section');
        if (getRecorderStateForSection(section).storing) return; // a second tap
        _takeBeingStored = useTake(section);
        _takeBeingStored.then(used => { if (used) protectRecordings(); });
        return;
    }

    // Play saved cue button (recorded state) — pulls the stored WAV from
    // IndexedDB, so hearing it proves the recording is intact on this device.
    if (e.target.closest('.ed-btn-play-cue')) {
        const section = e.target.closest('.ed-recording-section');
        const actionIndex = parseInt(section.dataset.actionIndex);
        const action = state.editor.actions[actionIndex];
        const cueId = sectionCueId(section, action);
        // The lead card has no action — its clip lives in the My Voice pack.
        const packId = (section.dataset.cueKind === 'prep-lead')
            ? packManager.getSyntheticPackId()
            : (action && action.pack);
        if (!packId || !cueId) return;
        (async () => {
            try {
                const buf = await packManager.getCueAudioData(packId, cueId);
                if (!buf) throw new Error('Recording not found on this device.');
                const url = URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
                const player = new Audio(url);
                const cleanup = () => URL.revokeObjectURL(url);
                player.addEventListener('ended', cleanup);
                player.addEventListener('error', cleanup);
                await player.play();
            } catch (err) {
                updateRecordingSectionState(section, 'error', err.message || 'Playback failed.');
            }
        })();
        return;
    }

    // Re-record button
    if (e.target.closest('.ed-btn-rerecord')) {
        const section = e.target.closest('.ed-recording-section');
        const recState = getRecorderStateForSection(section);

        // Revoke old URL
        if (recState.objectUrl) {
            URL.revokeObjectURL(recState.objectUrl);
            recState.objectUrl = null;
        }
        recState.blob = null;

        updateRecordingSectionState(section, 'idle');
        return;
    }

    // Retry button (from error state)
    if (e.target.closest('.ed-btn-retry-record')) {
        const section = e.target.closest('.ed-recording-section');
        updateRecordingSectionState(section, 'idle');
        return;
    }

    // Toggle buttons (style / haptic)
    if (e.target.classList.contains('ed-toggle-btn')) {
        const group = e.target.closest('.ed-toggle-group');
        group.querySelectorAll('.ed-toggle-btn').forEach(b => b.classList.remove('selected'));
        e.target.classList.add('selected');
        // U1: touch devices can't see hover tooltips — mirror the style
        // description into a live caption under the buttons.
        if (group.classList.contains('ed-style-group') && e.target.dataset.caption) {
            const caption = group.parentElement.querySelector('.ed-style-caption');
            if (caption) caption.textContent = e.target.dataset.caption;
        }
        return;
    }

    // What follows redraws the list, so the open form is kept first
    const editing = state.editor.editingIndex;
    const redraws = (editing === index) ? '.ed-btn-edit, .ed-btn-duplicate' : '.ed-action-header, .ed-btn-record-again';
    if (e.target.closest(redraws) && !(await keepOpenStep())) return;

    // Edit button
    if (e.target.closest('.ed-btn-edit')) {
        state.editor.editingIndex = (editing === index) ? -1 : index;
        state.editor.expandedIndex = -1;
        renderEditorTimeline();
        return;
    }

    // "Record again" on a renamed row: its form, ready to record
    if (e.target.closest('.ed-btn-record-again')) {
        if (state.editor.editingIndex !== index) {
            state.editor.editingIndex = index;
            state.editor.expandedIndex = -1;
            renderEditorTimeline();
        }
        const section = $('ed-action-list').querySelector('.ed-action-edit .ed-recording-section');
        if (isVoiceRecorderSupported()) {
            updateRecordingSectionState(section, 'idle');
            section.querySelector('.ed-btn-record').focus();
        }
        return;
    }

    // Duplicate button — clones text, cue, pack and style so a repeated beat
    // keeps its recording instead of being retyped and re-recorded. Lands 10s
    // after the source and opens for editing with the seconds field focused,
    // since the offset is the one thing that always has to change.
    if (e.target.closest('.ed-btn-duplicate')) {
        const source = state.editor.actions[index];
        if (!source) return;
        const clone = { ...source, offsetSeconds: source.offsetSeconds + 10 };
        state.editor.actions.push(clone);
        state.editor.expandedIndex = -1;
        // renderEditorTimeline re-sorts by offset, so locate the clone by
        // object reference afterwards — indices shift (see pruneEmptyEditorActions).
        state.editor.actions.sort((a, b) => a.offsetSeconds - b.offsetSeconds);
        state.editor.editingIndex = state.editor.actions.indexOf(clone);
        renderEditorTimeline();

        const form = $('ed-action-list').querySelector('.ed-action-edit');
        const secField = form && form.querySelector('.ed-offset-sec');
        if (secField) { secField.focus(); secField.select(); }

        saveDraftFromEditor().catch(() => {});
        return;
    }

    // Delete button
    if (e.target.closest('.ed-btn-delete')) {
        state.editor.actions.splice(index, 1);
        if (state.editor.editingIndex === index) state.editor.editingIndex = -1;
        else if (state.editor.editingIndex > index) state.editor.editingIndex--;
        if (state.editor.expandedIndex === index) state.editor.expandedIndex = -1;
        else if (state.editor.expandedIndex > index) state.editor.expandedIndex--;
        renderEditorTimeline();
        saveDraftFromEditor().catch(() => {});
        return;
    }

    // Save action form
    if (e.target.closest('.ed-btn-save')) {
        const editForm = card.querySelector('.ed-action-edit');
        if (!editForm.querySelector('.ed-action-text').value.trim()) { askForStepText(editForm); return; }
        if (!(await keepOpenStep(editForm, index))) return;
        renderEditorTimeline();
        return;
    }

    // Cancel edit form
    if (e.target.closest('.ed-btn-form-cancel')) {
        // If this was a new empty action, remove it
        if (!state.editor.actions[index].action) {
            state.editor.actions.splice(index, 1);
        }
        state.editor.editingIndex = -1;
        renderEditorTimeline();
        return;
    }

    // Tap on the card header → toggle read-only details
    if (e.target.closest('.ed-action-header') && state.editor.editingIndex !== index) {
        state.editor.expandedIndex = (state.editor.expandedIndex === index) ? -1 : index;
        renderEditorTimeline();
        return;
    }
});

async function addNewAction() {
    if (!(await keepOpenStep())) return;
    state.editor.actions.sort((a, b) => a.offsetSeconds - b.offsetSeconds);
    const lastOffset = state.editor.actions.length > 0
        ? state.editor.actions[state.editor.actions.length - 1].offsetSeconds + 15
        : 0;
    const newAction = {
        offsetSeconds: lastOffset,
        action: '',
        style: 'normal',
        hapticPattern: 'double',
        countdown: false,
        audioAnnounce: true,
    };
    state.editor.actions.push(newAction);
    state.editor.actions.sort((a, b) => a.offsetSeconds - b.offsetSeconds);
    // Find by object reference — safe even with multiple empty actions
    const newIndex = state.editor.actions.indexOf(newAction);
    state.editor.editingIndex = newIndex >= 0 ? newIndex : state.editor.actions.length - 1;
    renderEditorTimeline();
}
