// The page exactly as it was delivered, taken before anything below renders
// into it. "Share as File", "Download HTML" and "Share This App" build their
// copy from this string, never from the live page: the live page holds
// whatever this phone has shown (event titles, cue text, draft names), and a
// password-protected event must not leave in clear text inside a shared file.
// KEEP THIS THE FIRST STATEMENT of this script, above every render call, and
// this the LAST app file: a copy taken in an earlier one would miss the script
// tags after it. The earlier files may only define things and add listeners;
// a tap must not be able to draw anything until this file has run.
// (Anything after this script in the file, such as a bundle's event auto-load
// line, is not parsed yet and so is not in the snapshot either.)
const PRISTINE_HTML = '<!DOCTYPE html>\n' + document.documentElement.outerHTML;

setHostBanner();

// ═══════════════════════════════════════════════════════════════════════════
// Event Bindings
// ═══════════════════════════════════════════════════════════════════════════

// Input screen
$('btn-load').addEventListener('click', () => loadFromString($('input-paste').value));

function loadDemo() {
    createDemoEvent();
    persistLoadedCode('demo');
    state.previewReturnTo = 'input';
    transitionTo('preview');
}
$('btn-demo').addEventListener('click', loadDemo);
$('btn-demo-fallback').addEventListener('click', loadDemo);

// Text size (font-scale) control — global + persisted, applies across all screens.
// The same control is mirrored on Home, Preview, Practice and Live so text size
// is reachable mid-event; all instances stay in sync.
(function initFontScale() {
    const controls = Array.from(document.querySelectorAll('.fs-control'));
    if (!controls.length) return;
    const buttons = Array.from(document.querySelectorAll('.fs-control .fs-btn'));
    function reflect(step) {
        buttons.forEach(b => b.setAttribute('aria-pressed', b.dataset.fsStep === step ? 'true' : 'false'));
    }
    reflect(document.documentElement.dataset.fs || 'm');
    buttons.forEach(btn => {
        btn.addEventListener('click', () => {
            const step = btn.dataset.fsStep;
            if (step === 'm') delete document.documentElement.dataset.fs;
            else document.documentElement.dataset.fs = step;
            try { localStorage.setItem('conductor-fontscale', step); } catch (e) {}
            reflect(step);
            fitViewport();
        });
    });
})();

// Chromium/Firefox apply html{zoom} to 100dvh too, so at larger text sizes the
// screen ended up taller than the phone and the bottom was unreachable (WebKit
// doesn't). Measure the overshoot and hand the screens a zoom-corrected height.
function fitViewport() {
    const root = document.documentElement;
    root.style.removeProperty('--app-h');
    const h = window.innerHeight;
    const measured = root.getBoundingClientRect().height;
    if (h > 0 && measured > h + 2) root.style.setProperty('--app-h', (h * h / measured) + 'px');
}
window.addEventListener('resize', fitViewport);
fitViewport();

$('btn-import-event').addEventListener('click', () => {
    $('event-file-input').click();
});
$('event-file-input').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (file) {
        file.text().then(async text => {
            if (text.trim().startsWith(KEY_FILE_PREFIX)) { // a locked backup of an event's key
                await openKeyPanelWithFile(text);
                return;
            }
            const draft = parseDraftFile(text);
            if (draft) { // an exported draft goes back to the editor, as a new draft
                await loadDraft((await draftManager.saveDraft(draft)).id);
                return;
            }
            await loadFromString(text);
        }).catch(err => {
            $('input-error').textContent = 'Could not read file: ' + friendlyError(err.message);
        });
        e.target.value = '';
    }
});

$('btn-scan-qr').addEventListener('click', () => openQRScanner());
$('btn-qr-close').addEventListener('click', closeQRScanner);

$('btn-create').addEventListener('click', () => {
    resetEditorState();
    transitionTo('editor-info');
});

// Preview screen
$('btn-start-practice').addEventListener('click', () => {
    transitionTo('practice');
});

$('btn-preview-back').addEventListener('click', () => {
    transitionTo(state.previewReturnTo);
});

// Check a code
$('btn-check-code').addEventListener('click', () => transitionTo('check'));
$('btn-check-scan').addEventListener('click', () => openQRScanner(true));
$('btn-check-paste').addEventListener('click', () => showCheckResult($('check-paste').value));
$('btn-check-show').addEventListener('click', showCheckedEvent);
$('btn-check-back').addEventListener('click', () => transitionTo('input'));

// A code holding several scripts
$('btn-whole-back').addEventListener('click', () => transitionTo('input'));

// The question before going live with a code whose status is a warning
$('btn-code-warning-go').addEventListener('click', () => answerCodeWarning(true));
$('btn-code-warning-back').addEventListener('click', () => answerCodeWarning(false));
$('btn-code-warning-close').addEventListener('click', () => answerCodeWarning(false));

// Practice screen
$('speed-slider').addEventListener('input', (e) => {
    // Re-anchor virtual time before changing speed to prevent time jumps
    const now = Date.now();
    const virtualNow = getPracticeNow(now, state.practiceStartRealMs,
        state.practiceStartEventMs, state.speedMultiplier);
    state.practiceStartRealMs = now;
    state.practiceStartEventMs = virtualNow;
    state.speedMultiplier = parseFloat(e.target.value);
    $('speed-val').textContent = state.speedMultiplier + 'x';
    $('speed-slider').setAttribute('aria-label', `Speed: ${state.speedMultiplier}x`);

    // A baked track is pre-rendered at real speed — it can't be retimed in
    // flight. Moving off 1× drops back to the live audio path and says so,
    // rather than letting the track drift out of sync with the timeline.
    if (state.speedMultiplier !== 1 && state.bakedActive) {
        stopBakedTrack();
        setBakeStatus({ ok: false, reason: 'speed-changed' });
    }
    updatePracticeRehearsalNote();
});

$('btn-audio-toggle').addEventListener('click', toggleMute);

// Go Live — from the preview screen, a peer of Start Practice. Cue times come
// from the expanded timeline (repeats tiled out), the one Live plays, so a
// late joiner to a repeat still running goes straight in. If every cue has
// passed but the event has not ended, it already ran: a late arrival is not
// steered into a solo rerun. Past its end (an old draft), offer a restart on
// this phone only.
const LIVE_OPENS_BEFORE_MS = 20 * 60 * 1000;
$('btn-go-live').addEventListener('click', async () => {
    const evt = state.event;
    if (!evt || evt.timeline.length === 0) return;
    const now = Date.now();
    const run = expandRepeats(evt);
    const cueTimes = run.timeline.map(a => a.timeMs ?? new Date(a.time).getTime());
    const allPast = cueTimes.every(t => t < now);
    if (allPast) {
        // endTime is set by embeddedEventToEvent (last cue + 5 min, or the
        // repeat's end; expandRepeats moves it in when the cue cap cuts the
        // repeats); fall back to that rule if an event arrives without it.
        let endMs = new Date(run.endTime).getTime();
        if (!Number.isFinite(endMs)) endMs = Math.max(...cueTimes) + 5 * 60 * 1000;
        if (now <= endMs) {
            showBanner('preview-banner', 'This event already ran. Start Practice still plays it through.', 'info');
            $('preview-banner').scrollIntoView({ behavior: 'smooth', block: 'center' });
            return;
        }
        if (!(await confirmCodeWarning())) return;
        if (!(await askConfirm('This event was set for ' + startDisplay(evt) + '. '
            + 'Restart it on this phone, 1 minute from now? Other phones are not affected.',
            'Restart in 1 minute', 'Cancel'))) {
            return;
        }
        adoptRestart(rebaseEventToNow(evt));
        state.actionMeta = null; // recompute from the rebased timeline
        renderPreview();
    } else {
        // Going live bakes the whole wait into the audio track (an hour early
        // ≈ 170 MB resident; the render peaks ~11.5 MB per minute) and drains the battery, so Live opens 20 min before the
        // first upcoming cue. Practice is always available.
        const nextMs = Math.min(...cueTimes.filter(t => t >= now));
        const opensMs = nextMs - LIVE_OPENS_BEFORE_MS;
        if (now < opensMs) {
            const opens = new Date(opensMs).toLocaleString([], {
                weekday: 'short', hour: 'numeric', minute: '2-digit' });
            showBanner('preview-banner', 'Live opens at ' + opens + ' your time'
                + ' (20 minutes before the first cue). Try Start Practice in the meantime.', 'info');
            $('preview-banner').scrollIntoView({ behavior: 'smooth', block: 'center' });
            return;
        }
        if (!(await confirmCodeWarning())) return;
    }
    // Phase D: run the "Session Ready?" preflight before entering Live. The
    // confirm tap is a fresh user gesture, so enterLive still unlocks audio.
    const checked = state.event;
    showPreflight(checked, () => {
        // Another code was opened meanwhile: it has not been through these checks
        if (state.event !== checked) return;
        joinCurrentCode();
        transitionTo('live');
    });
});

$('btn-practice-stop').addEventListener('click', () => {
    transitionTo('preview');
});

// Dismiss buttons on info banners
document.querySelectorAll('.info-banner .dismiss').forEach(btn => {
    btn.addEventListener('click', () => { btn.parentElement.style.display = 'none'; });
});

// Audio telemetry rows — tap to copy the full diagnostic JSON
$('audio-debug-practice').addEventListener('click', () => copyAudioDebugJson('practice'));
$('audio-debug-live').addEventListener('click', () => copyAudioDebugJson('live'));

// Error banner — tap copies the captured exceptions. This is the whole point
// of trapping them: a recurrence comes back as evidence, not a shrug.
$('js-error-banner').addEventListener('click', async () => {
    const el = $('js-error-banner');
    const ok = await copyToClipboard(JSON.stringify({
        build: ($('app-version') && $('app-version').textContent) || '?',
        ua: navigator.userAgent,
        copiedAt: new Date().toISOString(),
        mode: state.mode,
        errors: _jsErrors,
    }));
    el.textContent = ok ? 'Copied ✓ — send that to the developer, then reload.' : 'Copy failed — screenshot this instead.';
});

// Live screen
$('btn-audio-toggle-live').addEventListener('click', toggleMute);

$('btn-live-stop').addEventListener('click', async () => {
    if (!(await askConfirm('Stop the live event? This cannot be undone.', 'Stop it', 'Keep going'))) return;
    transitionTo('preview');
});

// Completed screen
$('btn-return').addEventListener('click', () => {
    state.event = null;
    transitionTo('input');
});

// Editor — Step 1
$('btn-ed-next1').addEventListener('click', () => {
    if (saveEditorInfo()) {
        transitionTo('editor-timeline');
    }
});

// Repeat ("coda") controls — show/hide the fields and keep the size note fresh.
$('ed-repeat-toggle').addEventListener('change', () => {
    $('ed-repeat-fields').style.display = $('ed-repeat-toggle').checked ? '' : 'none';
    updateRepeatNote();
});
// Radio: swap which sub-input (until-time vs count) is visible.
function syncRepeatModeInputs() {
    const countMode = $('ed-repeat-mode-count').checked;
    $('ed-repeat-until-field').style.display = countMode ? 'none' : '';
    $('ed-repeat-count-field').style.display = countMode ? '' : 'none';
    updateRepeatNote();
}
['ed-repeat-mode-until', 'ed-repeat-mode-count'].forEach(id => {
    const el = $(id);
    if (el) el.addEventListener('change', syncRepeatModeInputs);
});
['ed-repeat-until', 'ed-repeat-count', 'ed-coda', 'ed-datetime'].forEach(id => {
    const el = $(id);
    if (el) el.addEventListener('change', updateRepeatNote);
});
$('btn-ed-cancel').addEventListener('click', async () => {
    if (step1HasText()) {
        if (!(await askConfirm('Leave the editor? Your work so far is saved in Drafts.', 'Leave', 'Stay'))) return;
        keepStep1();
        try {
            await saveDraftFromEditor();
        } catch (e) {
            if (!(await askConfirm('This phone could not save the draft. Leave and lose what you typed?',
                'Leave', 'Stay'))) return;
        }
    }
    transitionTo('input');
});

// Editor — Step 2
$('btn-add-action').addEventListener('click', addNewAction);
$('btn-ed-next2').addEventListener('click', async () => {
    // An abandoned empty edit form counts as nothing typed — pruned by the redraw
    if (!(await keepOpenStep())) return;
    state.editor.expandedIndex = -1;
    renderEditorTimeline();
    await saveDraftFromEditor().catch(() => {}); // it may have to save under another title
    if (state.editor.actions.length === 0) {
        $('ed-timeline-error').textContent = 'Add at least one action.';
        return;
    }
    $('ed-timeline-error').textContent = '';

    // Auto-sort (kills the out-of-order break) and soft-warn on stacked cues.
    const timing = validateEditorTiming();
    if (timing.reSorted) renderEditorTimeline();
    if (timing.closePairs.length && !(await askConfirm(timingWarningMessage(timing.closePairs), 'Continue anyway', 'Go back'))) {
        return;  // author chose to go back and space them out
    }
    state.editor.ownLead = await packManager.getOwnLeadWords().catch(() => null);
    // Build the event here first so a problem (a daylight-saving gap, a repeat
    // that cannot run) shows on this step instead of a blank review screen.
    try {
        finalizeEditorEvent();
    } catch (e) {
        $('ed-timeline-error').textContent = e.message;
        return;
    }
    transitionTo('editor-review');
});
$('btn-ed-back1').addEventListener('click', async () => {
    if (!(await keepOpenStep())) return;
    state.editor.expandedIndex = -1;
    transitionTo('editor-info');
});

// Editor — Save Draft
$('btn-save-draft').addEventListener('click', async () => {
    if (!(await keepOpenStep())) return;
    renderEditorTimeline();
    saveDraftFromEditor().catch(() => {});
});

// Drafts — click delegation for load/delete
$('draft-list').addEventListener('click', (e) => {
    const loadBtn = e.target.closest('.draft-load-btn');
    if (loadBtn) {
        loadDraft(loadBtn.dataset.draftId);
        return;
    }
    const exportBtn = e.target.closest('.draft-export-btn');
    if (exportBtn) {
        exportDraftUI(exportBtn.dataset.draftId);
        return;
    }
    const delBtn = e.target.closest('.draft-delete-btn');
    if (delBtn) {
        deleteDraftUI(delBtn.dataset.draftId);
    }
});

// QR Display Overlay

// Bytes a QR code holds at error level M, versions 1 to 40
const QR_M_BYTES = [14, 26, 42, 62, 84, 106, 122, 152, 180, 213, 251, 287, 331, 362, 412,
    450, 504, 560, 624, 666, 711, 779, 857, 911, 997, 1059, 1125, 1190, 1264, 1370,
    1452, 1538, 1628, 1722, 1809, 1911, 1989, 2099, 2213, 2331];
const MAX_QR_BYTES = QR_M_BYTES[QR_M_BYTES.length - 1];

/**
 * Draw the share code with a whole number of device pixels per module; a
 * stretched bitmap has lengths that do not scan. Black on white with a white
 * margin: not every scanner looks for light codes on dark, or without one.
 * @returns {boolean} false if the text is too long for a QR code
 */
function drawShareQR(canvas, text) {
    const bytes = new TextEncoder().encode(text).length;
    if (bytes > MAX_QR_BYTES) return false;
    const quiet = 4; // the margin, in modules on each side
    const modules = 21 + 4 * QR_M_BYTES.findIndex(max => bytes <= max) + 2 * quiet;
    const dpr = window.devicePixelRatio || 1;
    // The text size setting zooms the page: the padding beside the code grows
    // with it, and so would the code's own CSS size
    const zoom = parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
    const room = window.innerWidth - 32 * zoom;
    let cell = Math.max(1, Math.floor(Math.min(300, room) * dpr / modules));
    // One screen pixel per module is too small to film; use two if they fit
    if (cell * modules / dpr < 260 && (cell + 1) * modules / dpr <= room) cell++;
    QrCreator.render({
        text,
        radius: 0,
        quiet,
        ecLevel: 'M',
        fill: '#000000',
        background: '#ffffff',
        size: cell * modules,
    }, canvas);
    canvas.style.width = canvas.style.height = (cell * modules / dpr / zoom) + 'px';
    return true;
}

async function showQRDisplay() {
    if (!validateSharePassword()) return;
    const overlay = $('qr-display-overlay');
    const canvas = $('qr-display-canvas');
    const warning = $('qr-display-warning');
    const title = $('qr-display-title');

    title.textContent = state.event ? state.event.title : 'Share Event';

    // Hide web share button if not supported
    const webShareBtn = $('btn-qr-display-web-share');
    webShareBtn.style.display = navigator.share ? '' : 'none';

    // Hide share file button if share API not supported at all
    const shareFileBtn = $('btn-qr-display-share-file');
    shareFileBtn.style.display = (navigator.share || navigator.canShare) ? '' : 'none';

    try {
        const encoded = await getShareEncoded();
        const fullUrl = shareBaseUrl() + '#' + encoded;

        if (drawShareQR(canvas, fullUrl)) {
            warning.style.display = 'none';
            canvas.style.display = '';
        } else {
            warning.textContent = 'Event too large for QR code — use Copy Link or Share instead.';
            warning.style.display = '';
            canvas.style.display = 'none';
        }
    } catch (e) {
        warning.textContent = 'Could not generate QR code.';
        warning.style.display = '';
        canvas.style.display = 'none';
    }

    overlay.style.display = 'flex';
    trapFocus(overlay);
}

function closeQRDisplay() {
    $('qr-display-overlay').style.display = 'none';
    releaseFocus();
}

// ═══════════════════════════════════════════════════════════════════════════
// QR Beam sender (pack transfer over animated QR)
// ═══════════════════════════════════════════════════════════════════════════

// ~1 MB cap: at real-world scan rates (~3 KB/s) that's already minutes of
// holding two phones together. Bigger packs need Phase-3 audio slimming.
const BEAM_MAX_ZIP_BYTES = 1048576;

const beamSender = {
    encoder: null,
    payload: null,      // Uint8Array of the payload (pack zip OR event code) — kept for smaller-frame re-encode
    packName: '',       // display label for the current transfer
    payloadType: 'pack',// 'pack' | 'event'
    noun: 'pack',       // word shown in status/help ("pack" or "event")
    timerId: null,
    repairing: false,   // first pass done, status line says so
    fps: 5,
    blockSize: 900,
};

/** Export a pack and start beaming it in the fullscreen overlay. */
async function startBeam(packId, packName) {
    const overlay = $('qr-beam-overlay');
    stopBeamLoop();
    beamSender.payload = null;
    beamSender.payloadType = 'pack';
    beamSender.noun = 'pack';
    beamSender.blockSize = 900;
    $('qr-beam-title').textContent = 'Beam: ' + packName;
    $('qr-beam-error').textContent = '';
    $('qr-beam-status').textContent = 'Preparing ' + packName + '…';
    $('qr-beam-canvas').style.display = 'none';
    $('qr-beam-progress').style.width = '0%';
    $('qr-beam-controls').style.display = 'none';
    $('btn-qr-beam-smaller').disabled = false;
    overlay.style.display = 'flex';
    trapFocus(overlay);
    requestWakeLock();  // the loop is useless with the screen off

    let zip;
    try {
        zip = await packManager.exportPackZip(packId);
    } catch (e) {
        $('qr-beam-status').textContent = '';
        $('qr-beam-error').textContent = 'Could not export this pack — ' + (e.message || e);
        return;
    }

    if (zip.byteLength > BEAM_MAX_ZIP_BYTES) {
        const mb = (zip.byteLength / 1048576).toFixed(1);
        $('qr-beam-status').textContent = '';
        $('qr-beam-error').textContent =
            'This pack is too big to beam (' + mb + ' MB — limit ~1 MB). Share it as a file instead.';
        return;
    }

    beamSender.payload = new Uint8Array(zip);
    beamSender.packName = packName;
    $('qr-beam-controls').style.display = '';
    startBeamLoop();
}

/**
 * Beam the current event's shareable code (v1_/v1e_/v1f_) via animated QR.
 * Beams the code STRING bytes so the receiver reuses the entire event-load
 * pipeline (including encrypted v1e_/v1f_ password handling) with no new decode path.
 */
async function startBeamEvent() {
    if (!state.event) return;
    const choice = currentChoice();
    closeQRDisplay();
    const overlay = $('qr-beam-overlay');
    stopBeamLoop();
    beamSender.payload = null;
    beamSender.payloadType = 'event';
    beamSender.noun = 'event';
    beamSender.blockSize = 900;
    const label = sharedThing(choice).title || 'event';
    $('qr-beam-title').textContent = 'Beam: ' + label;
    $('qr-beam-error').textContent = '';
    $('qr-beam-status').textContent = 'Preparing ' + label + '…';
    $('qr-beam-canvas').style.display = 'none';
    $('qr-beam-progress').style.width = '0%';
    $('qr-beam-controls').style.display = 'none';
    $('btn-qr-beam-smaller').disabled = false;
    overlay.style.display = 'flex';
    trapFocus(overlay);
    if (!state.wakeLock) requestWakeLock();  // Practice and Live hold it already

    let encoded;
    try {
        encoded = await getShareEncoded(choice);
    } catch (e) {
        $('qr-beam-status').textContent = '';
        $('qr-beam-error').textContent = 'Could not prepare this event — ' + (e.message || e);
        return;
    }
    beamSender.payload = new TextEncoder().encode(encoded);
    beamSender.packName = label;
    $('qr-beam-controls').style.display = '';
    startBeamLoop();
}

/** (Re)build the encoder at the current blockSize and start the frame timer. */
function startBeamLoop() {
    stopBeamLoop();
    if (!beamSender.payload) return;
    const noun = beamSender.noun || 'pack';
    try {
        beamSender.encoder = createBeamEncoder(beamSender.payload, {
            blockSize: beamSender.blockSize,
            payloadType: beamSender.payloadType || 'pack',
        });
    } catch (e) {
        $('qr-beam-status').textContent = '';
        $('qr-beam-error').textContent = 'Could not encode ' + noun + ' — ' + (e.message || e);
        return;
    }
    const kb = Math.max(1, Math.round(beamSender.payload.length / 1024));
    $('qr-beam-status').textContent =
        'Sending ' + beamSender.packName + ' — ' + kb + ' KB in ' + beamSender.encoder.k + ' blocks';
    beamSender.repairing = false;
    $('qr-beam-canvas').style.display = '';
    renderBeamFrame();
    beamSender.timerId = setInterval(renderBeamFrame, Math.round(1000 / beamSender.fps));
}

function stopBeamLoop() {
    if (beamSender.timerId !== null) {
        clearInterval(beamSender.timerId);
        beamSender.timerId = null;
    }
    beamSender.encoder = null;
}

function renderBeamFrame() {
    const enc = beamSender.encoder;
    if (!enc) return;
    // ecLevel L: fountain redundancy replaces QR error correction; sharp
    // corners (radius 0) keep dense codes scannable.
    QrCreator.render({
        text: enc.nextFrame(),
        radius: 0,
        ecLevel: 'L',
        fill: '#000000',
        background: '#ffffff',
        size: Math.min(Math.floor(Math.min(window.innerWidth, window.innerHeight) * 0.9), 480),
    }, $('qr-beam-canvas'));
    // The bar fills over the first pass. After that every frame is a new repair
    // frame, sent until the other phone has enough.
    const sent = enc.cyclePosition();
    $('qr-beam-progress').style.width = Math.round(sent * 100) + '%';
    if (sent === 1 && !beamSender.repairing) {
        beamSender.repairing = true;
        $('qr-beam-status').textContent += '. Sending extra frames until the other phone has it all.';
    }
}

function closeBeamOverlay() {
    stopBeamLoop();
    beamSender.payload = null;
    if (state.mode !== 'practice' && state.mode !== 'live') releaseWakeLock(); // those still need it
    $('qr-beam-overlay').style.display = 'none';
    releaseFocus();
}

$('btn-qr-beam-close').addEventListener('click', closeBeamOverlay);
$('btn-qr-beam-speed').addEventListener('click', () => {
    beamSender.fps = beamSender.fps === 5 ? 10 : 5;
    $('btn-qr-beam-speed').textContent = 'Speed: ' + beamSender.fps + ' fps';
    if (beamSender.timerId !== null) {
        clearInterval(beamSender.timerId);
        beamSender.timerId = setInterval(renderBeamFrame, Math.round(1000 / beamSender.fps));
    }
});
$('btn-qr-beam-smaller').addEventListener('click', () => {
    if (!beamSender.payload || beamSender.blockSize === 500) return;
    // Smaller blocks = a coarser, easier-to-scan QR. It's a NEW transfer
    // (different k/blockSize) — the receiver reopens its scanner to restart.
    beamSender.blockSize = 500;
    $('btn-qr-beam-smaller').disabled = true;
    startBeamLoop();
});

$('btn-qr-display-close').addEventListener('click', closeQRDisplay);
$('btn-qr-display-copy-link').addEventListener('click', async () => {
    const encoded = await getShareEncoded();
    const url = shareBaseUrl() + '#' + encoded;
    const ok = await copyToClipboard(url);
    const btn = $('btn-qr-display-copy-link');
    const orig = btn.textContent;
    btn.textContent = ok ? 'Copied!' : 'Failed';
    setTimeout(() => { btn.textContent = orig; }, 1500);
});
$('btn-qr-display-web-share').addEventListener('click', async () => {
    if (!state.event) return;
    try {
        const choice = currentChoice();
        const encoded = await getShareEncoded(choice);
        const url = shareBaseUrl() + '#' + encoded;
        const meta = shareMeta(choice);
        await navigator.share({ title: meta.title, text: meta.text, url: url });
    } catch (e) {
        // User cancelled or share failed
    }
});
$('btn-qr-display-share-file').addEventListener('click', function() {
    shareBundleFile(true, this);
});
$('btn-qr-display-beam').addEventListener('click', startBeamEvent);
$('chk-encrypt').addEventListener('change', () => {
    const show = $('chk-encrypt').checked;
    $('pwd-fields').style.display = show ? '' : 'none';
    drawEventParts(); // what the password does not hide
    if (!show) {
        clearSharePassword();
        $('ed-pwd').value = '';
        $('ed-pwd-confirm').value = '';
        $('ed-pwd-error').textContent = '';
    }
});
$('btn-copy-code').addEventListener('click', copyEventCode);
$('btn-copy-link').addEventListener('click', copyShareableLink);
$('btn-web-share').addEventListener('click', webShareEvent);
$('btn-download-html').addEventListener('click', function() { shareBundleFile(true, this); });
$('btn-share-voice-pack').addEventListener('click', function() { shareVoicePackZip(this); });
$('btn-beam-voice-pack').addEventListener('click', () => {
    startBeam(packManager.getSyntheticPackId(), 'My Voice');
});
$('btn-preview-from-editor').addEventListener('click', () => {
    clearLoadedCode(); // an earlier paste must not resurface over this one
    state.previewReturnTo = 'editor-review';
    transitionTo('preview');
});
$('btn-ed-back2').addEventListener('click', () => {
    transitionTo('editor-timeline');
});

// Pack Manager
$('btn-manage-packs').addEventListener('click', () => {
    transitionTo('packs');
});
$('btn-share-app').addEventListener('click', function() {
    shareBundleFile(false, this);
});
$('btn-clear-phone').addEventListener('click', clearThisPhone);

// ─── Clear This Phone ────────────────────────────────────────────────────────
// Removes everything the app stored here: the IndexedDB databases (drafts,
// packs, My Voice recordings, event keys) and every localStorage key the app or its test
// pages wrote. Databases go first and settings last, so a wipe that is waiting
// on another tab never leaves settings pointing at missing data.

function deleteAppDatabase(name, onBlocked) {
    return new Promise((resolve, reject) => {
        const req = indexedDB.deleteDatabase(name);
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error || new Error('delete failed'));
        // Blocked is not failure: the delete stays queued and completes as
        // soon as the other tab closes its connection.
        req.onblocked = onBlocked;
    });
}

async function clearThisPhone() {
    const ok = await askConfirm(
        'This deletes everything Conductor has saved here: drafts, imported packs, ' +
        'My Voice recordings, event keys, the events this phone joined, settings and saved test results. ' +
        'Without its key, an event you made can no longer be signed with the same badge. It cannot be undone.\n\n' +
        'Not cleared: browser history, files you downloaded, and Conductor opened another way. ' +
        'A browser tab, a Home Screen icon and a downloaded copy each keep their own data, ' +
        'so clear each one you have used.',
        'Delete everything', 'Cancel');
    if (!ok) return;

    const status = $('clear-phone-status');
    const btn = $('btn-clear-phone');
    btn.disabled = true;
    status.textContent = 'Clearing…';
    try {
        await Promise.all([draftManager.close(), packManager.close(), eventKeys.close()]);
        const blocked = () => {
            status.textContent = 'Not finished yet. Close every other Conductor tab or window; ' +
                'clearing completes as soon as they close.';
        };
        await Promise.all([
            deleteAppDatabase(DRAFT_DB_NAME, blocked),
            deleteAppDatabase(RPM_DB_NAME, blocked),
            deleteAppDatabase(EVENT_KEY_DB_NAME, blocked),
        ]);
    } catch (e) {
        status.textContent = 'Could not clear this phone. Clear this site’s data in your browser settings instead.';
        btn.disabled = false;
        return;
    }
    try {
        for (let i = localStorage.length - 1; i >= 0; i--) {
            const key = localStorage.key(i);
            if (key && key.startsWith('conductor')) localStorage.removeItem(key);
        }
    } catch (e) { /* storage unavailable (private mode): nothing was saved there */ }
    // Reload without the event link so nothing from this session stays in memory.
    location.replace(location.pathname + location.search);
}
$('btn-import-pack').addEventListener('click', () => {
    $('pack-file-input').click();
});
$('pack-file-input').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (file) {
        importPackFromFile(file);
        e.target.value = ''; // reset so same file can be re-imported
    }
});
$('pack-list').addEventListener('click', async (e) => {
    const delBtn = e.target.closest('.pack-delete');
    if (delBtn) {
        deletePackUI(delBtn.dataset.packId);
        return;
    }
    const renameBtn = e.target.closest('.pack-rename');
    if (renameBtn) {
        const current = renameBtn.dataset.packName || 'My Voice';
        const next = prompt('Name this voice pack (e.g. "My Voice"):', current);
        if (next === null) return;
        const clean = next.trim();
        const statusEl = $('import-status');
        if (!clean) {
            statusEl.className = 'import-status error';
            statusEl.textContent = 'Pack name cannot be empty.';
            return;
        }
        try {
            await packManager.renameSyntheticPack(clean);
            await renderPackManager();
            $('import-status').className = 'import-status success';
            $('import-status').textContent = `Renamed to "${clean}".`;
        } catch (err) {
            statusEl.className = 'import-status error';
            statusEl.textContent = 'Rename failed: ' + err.message;
        }
        return;
    }
    const beamBtn = e.target.closest('.pack-beam');
    if (beamBtn) {
        startBeam(beamBtn.dataset.packId, beamBtn.dataset.packName || 'pack');
        return;
    }
    const copyBtn = e.target.closest('.pack-copy-url');
    if (copyBtn) {
        const ok = await copyToClipboard(copyBtn.dataset.url);
        const orig = copyBtn.textContent;
        copyBtn.textContent = ok ? 'Copied!' : 'Failed';
        setTimeout(() => { copyBtn.textContent = orig; }, 1500);
        return;
    }
    const loadBtn = e.target.closest('.pack-event-load');
    if (loadBtn) {
        const eventData = packEventsMap.get(loadBtn.dataset.eventKey);
        if (!eventData) return;
        // A pack's event never went through the link decoder: check it the same way.
        let checked;
        try {
            checked = validateLocalEvent(rebaseEventToNow(eventData));
        } catch (err) {
            showBanner('packs-banner', 'This pack event cannot be loaded. ' + friendlyError(err.message), 'warning');
            return;
        }
        state.event = embeddedEventToEvent(checked);
        clearLoadedCode(); // an earlier paste must not resurface over this one
        state.previewReturnTo = 'packs';
        transitionTo('preview');
    }
});
$('btn-packs-back').addEventListener('click', () => {
    transitionTo('input');
});

// Quick import from getting-started section
$('btn-import-pack-quick').addEventListener('click', () => {
    $('pack-file-input-quick').click();
});
$('pack-file-input-quick').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    e.target.value = ''; // reset so same file can be re-imported
    await importPackFromFile(file, $('import-status-quick'));
    updateInputLayout();
});

// ═══════════════════════════════════════════════════════════════════════════
// Init: check URL hash on load
// ═══════════════════════════════════════════════════════════════════════════

// The hash the page last settled on: put back when a new link is declined
// mid-performance. replaceState fires no hashchange, and the reload key
// (LOADED_KEY) still matches the restored URL. While a question is up, a
// second link supersedes the first but restores to the same settled hash.
let lastHash = location.hash;
let hashAsk = 0, hashRestore = null;
window.addEventListener('hashchange', () => {
    const oldHash = lastHash;
    lastHash = location.hash;
    const mode = state.mode;
    if (mode !== 'live' && mode !== 'practice') { loadFromHash(); return; }
    // Mid-run, only a v1 event link can interrupt (it asks first). Any other
    // hash, an #anchor or an old unprefixed code, is ignored: never swapped in.
    if (!/^#v1[a-z]?_/.test(location.hash)) return;
    if (hashRestore === null) hashRestore = oldHash;
    const turn = ++hashAsk;
    // A new link mid-performance must not swap the event out from under it.
    askConfirm(mode === 'live' ? 'Stop the live event? This cannot be undone.'
        : 'Stop practice and open the new event?', 'Stop it', 'Keep going')
        .then(yes => {
            if (turn !== hashAsk) return; // a later link's question replaced this one
            const restore = hashRestore;
            hashRestore = null;
            if (yes) {
                // Stop first, so a broken link shows its error on Input and a
                // locked one asks for its password with nothing still playing.
                transitionTo('input');
                loadFromHash();
                return;
            }
            try { history.replaceState(history.state, '', restore || (location.pathname + location.search)); } catch (e) {}
            lastHash = restore;
        });
});

// Leaving the page (or its being frozen in the back cache) frees the microphone
// and keeps what was typed.
window.addEventListener('pagehide', () => {
    releaseMicrophone();
    saveDraftOnLeaving();
});

// Back gesture / browser back: walk back one screen instead of leaving the
// app (transitions push history entries — see transitionTo). From the input
// screen, keep unwinding so back exits the app normally.
window.addEventListener('popstate', (e) => {
    // A new #fragment fires popstate before hashchange: leave it to the
    // hashchange handler, which asks first when live or practice is running.
    if (location.hash !== lastHash) return;
    const target = e.state && e.state.screen;
    // Already here (e.g. the duplicate entry a declined link leaves behind):
    // re-entering would restart practice.
    if (target && target === state.mode) return;

    // Mid-performance guard: backing out of live is destructive — confirm,
    // and restore the live entry if declined.
    if (state.mode === 'live') {
        // Put the live entry back at once, then ask in-page (async) — only a
        // yes actually leaves the performance.
        try { history.pushState({ screen: 'live' }, ''); } catch (err) {}
        askConfirm('Stop the live event? This cannot be undone.', 'Stop it', 'Keep going')
            .then(yes => { if (yes && state.mode === 'live') transitionTo('preview'); });
        return;
    }

    if (state.mode === 'input') {
        // Already at the entry screen: stale in-app entries below us should
        // not resurrect screens — keep going back toward app exit.
        if (target) { try { history.back(); } catch (err) {} }
        return;
    }

    historyNavigating = true;
    try {
        // Never walk back INTO a live performance — land on preview instead.
        const safeTarget = (target === 'live') ? 'preview' : target;
        transitionTo(safeTarget && screens[safeTarget] ? safeTarget : 'input');
    } finally {
        historyNavigating = false;
    }
});

// Once this phone holds a pack or a draft, ask the browser to keep it.
Promise.all([packManager.listPacks(), draftManager.listDrafts()])
    .then(([packs, drafts]) => { if (packs.length || drafts.length) ensureDurableStorage(); })
    .catch(() => {}); // storage unavailable: nothing to keep

/**
 * After a reload, put back the event this tab had loaded (see LOADED_KEY) on
 * Preview — never straight into Live. A locked code asks for its password
 * again. A code that no longer parses is dropped with the normal error.
 * Resolves to true if it opened something.
 */
async function restoreLoadedEvent() {
    const saved = readLoadedCode();
    if (!saved) return false;
    if (saved.code === 'demo') {
        loadDemo();
        return true;
    }
    if (await loadFromString(saved.code)) return true;
    // A locked code has its password prompt up over the input screen
    // (unlock navigates, cancel drops the key); anything else is dead.
    if (state.mode === 'input' && $('password-overlay').style.display !== 'flex') clearLoadedCode();
    return false;
}

// Forget joined events and event keys that are past their time.
joined.purge();
const purgeKeys = () => eventKeys.purge().catch(() => {}); // no storage: there are no keys either
purgeKeys();
// A page left open for days starts only once
document.addEventListener('visibilitychange', () => { if (!document.hidden) purgeKeys(); });

// On page load. A code this tab loaded under the current hash is newer than
// the hash itself (see LOADED_KEY), so it skips the hash load.
(async function openAtLaunch() {
    if (!readLoadedCode() && await loadFromHash()) return;
    if (new URLSearchParams(location.search).has('demo')) {
        // Arriving from start.html "Use It Now" — go straight to demo
        loadDemo();
        // Clean URL without reload
        history.replaceState(null, '', location.pathname);
        lastHash = location.hash;
    } else if (!(await restoreLoadedEvent()) && state.mode === 'input') {
        // On input screen by default — render draft list + pack hint
        renderDraftList();
        updateInputLayout();
    }
})();

// From here on a file that fails to load is not one the app needs to start
window.appStarted = true;

// @standalone-strip-begin  (build-standalone.py and buildBundledHTML drop
// everything up to the end marker: a standalone copy has no sw.js beside it)
// Register Service Worker (only works on HTTPS/localhost, silently skips file://)
// updateViaCache:'none' bypasses HTTP cache for sw.js so new versions are discovered
// immediately. controllerchange listener auto-reloads the page when a new SW takes
// over, so users never see a stale HTML shell after a deploy.
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    // Only reload on controllerchange if a SW was already in control at page load.
    // First-ever visits have no prior controller, and clients.claim() would otherwise
    // trigger a spurious reload on initial install.
    const hadController = !!navigator.serviceWorker.controller;
    let reloading = false;
    if (hadController) {
        navigator.serviceWorker.addEventListener('controllerchange', () => {
            if (reloading) return;
            // Never yank the page out from under a running performance —
            // defer the reload until the user is back on a shallow screen.
            // Nor from under an editor with unsaved typing in it, or a preview
            // that would come back empty.
            if (reloadLoses(state.mode)) {
                pendingSwReload = true;
                return;
            }
            reloading = true;
            location.reload();
        });
    }
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' })
        .then(reg => {
            reg.update().catch(() => {});
            // Track a waiting update so the preflight gate can warn "a newer
            // version is ready — refresh before the session" (kills the
            // silent-stale-build repeat). Only meaningful once a SW already
            // controls the page (an initial install is not a stale build).
            const noteWaiting = () => {
                if (reg.waiting && navigator.serviceWorker.controller) state.swUpdateWaiting = true;
            };
            noteWaiting();
            reg.addEventListener('updatefound', () => {
                const nw = reg.installing;
                if (!nw) return;
                nw.addEventListener('statechange', () => {
                    if (nw.state === 'installed' && navigator.serviceWorker.controller) {
                        state.swUpdateWaiting = true;
                    }
                });
            });
        })
        .catch(() => {});
}
// @standalone-strip-end
