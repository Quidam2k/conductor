// ═══════════════════════════════════════════════════════════════════════════
// Global Error Handlers
// ═══════════════════════════════════════════════════════════════════════════

// A script error thrown while an app file is still wiring listeners takes
// every listener after it in that file down with it — which is exactly the
// shape of "Create new event does nothing until I refresh" (both of Teafaerie's
// devices, 2026-07-22). We can't fix a bug we can't see, so every error is
// captured here, surfaced as a banner, and folded into the diagnostics JSON.
const _jsErrors = [];

function recordJsError(kind, message, source) {
    try {
        _jsErrors.push({
            at: new Date().toISOString(),
            kind,
            message: String(message == null ? '(none)' : message).slice(0, 400),
            source: source || '',
        });
        if (_jsErrors.length > 20) _jsErrors.shift();
        showErrorBanner();
    } catch (e) { /* never let the error handler throw */ }
}

/** Make a swallowed exception visible — and tappable, so it comes back as data. */
function showErrorBanner() {
    const el = document.getElementById('js-error-banner');
    if (!el) return;
    const n = _jsErrors.length;
    el.textContent = n === 1
        ? 'Something went wrong — tap to copy the details, then reload.'
        : n + ' errors — tap to copy the details, then reload.';
    el.style.display = 'block';
}

window.addEventListener('error', (e) => {
    console.error('Conductor error:', e.error);
    recordJsError('error', (e.error && e.error.stack) || e.message,
        (e.filename || '') + (e.lineno ? ':' + e.lineno : ''));
});
window.addEventListener('unhandledrejection', (e) => {
    console.error('Conductor unhandled promise:', e.reason);
    recordJsError('unhandledrejection',
        (e.reason && e.reason.stack) || e.reason, '');
});

// ═══════════════════════════════════════════════════════════════════════════
// App State
// ═══════════════════════════════════════════════════════════════════════════

const state = {
    mode: 'input',              // 'input' | 'preview' | 'practice' | 'live' | 'completed' | 'editor-info' | 'editor-timeline' | 'editor-review' | 'packs'
    event: null,                // Full Event object
    speedMultiplier: 1,         // 1-5x (practice only)
    audioMuted: false,
    practiceStartRealMs: 0,     // Wall clock when practice started
    practiceStartEventMs: 0,    // Event time practice started from
    wakeLock: null,             // Wake Lock sentinel
    bakedActive: false,         // True while the pre-baked <audio> track is driving cues (iOS lock)
    bakedTrackUrl: null,        // Object URL for the current baked WAV (revoked on exit)
    bakedStartWallMs: 0,        // Wall clock the baked schedule is anchored to (for resync seeks)
    bakedDurationSec: 0,        // Baked WAV length in seconds
    previewReturnTo: 'input',   // Where preview "Back" returns to
    qrScanner: null,            // QrScanner instance when scanning
    beamDecoder: null,          // QR Beam decoder while receiving a pack transfer
    sharePassword: null,        // Set when password-protect checkbox is checked
    passwordFor: null,          // The editor state of the script the password box was filled in for
    weakPasswordAck: null,      // The short password the author pressed past the warning for
    shareCache: null,           // { plain, password, promise }: the locked code last made (getShareEncoded)
    wholeCode: null,            // { opened, lockedCode }: a code holding several scripts, while one is being picked
    scanToCheck: false,         // The camera is open for "Check a code": explain what it reads, open nothing
    codeSource: null,           // { event, opened, lockedCode, whole }: the code state.event came from (adoptCode; read it with currentCode)
    swUpdateWaiting: false,      // True once a newer Service Worker has installed and is waiting (preflight "refresh" warning)
    editor: {
        title: '',
        description: '',
        startDateTime: '',      // "YYYY-MM-DDTHH:MM" for datetime-local input
        timezone: '',           // IANA timezone string
        actions: [],            // Array of { offsetSeconds, action, style, hapticPattern, countdown, audioAnnounce }
        editingIndex: -1,       // Which action card has edit form open (-1 = none)
        expandedIndex: -1,      // Which action card shows read-only details (-1 = none)
    },
};

// ═══════════════════════════════════════════════════════════════════════════
// Services (created once)
// ═══════════════════════════════════════════════════════════════════════════

const audio = createAudioService();
const packManager = createResourcePackManager();
// Built-in robot voice: typed cues are synthesised into AudioBuffers under the
// reserved pack id "__robot", so they play (and bake into the locked-screen
// track) exactly like recorded clips. Phone speech is only the fallback.
const robotVoice = createRobotVoice({
    getAudioContext: () => packManager.getAudioContext(),
    registerBuffer: (key, buf) => packManager.registerBuffer(key, buf),
    hasBuffer: (key) => !!packManager.getBuffer(key),
});
audio.setRobotCueId((style, text) => robotVoice.cueId(style, text));
const draftManager = createDraftManager();
const joined = createJoinedEvents();     // events this phone has joined, by the key that signed them
const eventKeys = createEventKeys();     // keys of the events made on this phone
let timelinePractice = null;    // CircularTimeline for practice canvas
let timelineLive = null;        // CircularTimeline for live canvas

// The OS "reduce motion" setting, followed while the app is open.
const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
function applyReducedMotion() {
    for (const t of [timelinePractice, timelineLive]) t?.setReducedMotion(reducedMotionQuery.matches);
}
if (reducedMotionQuery.addEventListener) reducedMotionQuery.addEventListener('change', applyReducedMotion);
else reducedMotionQuery.addListener(applyReducedMotion); // older iOS Safari

// Wire resource pack resolver into audio service
audio.setResourcePackResolver(packManager.getResolver());
// Existence check (no playback) — lets baked mode know which pack clips are
// already in the baked track so the live path doesn't double them.
audio.setResourcePackHasCue((cueId, packId) => packManager.hasCue(packId, cueId));
// A recorded lead-in plays only for an event that asks for the words it says.
audio.setLeadWordsProvider((packId) => packManager.getLeadWords(packId));
// Share the pack manager's AudioContext for tone beeps so iOS sees a single
// unlocked context across BufferSource + OscillatorNode playback.
audio.setAudioContextProvider(() => packManager.getAudioContext());
// Wire the same AudioContext to voice recorder for recording/processing
setAudioContextProvider(() => packManager.getAudioContext());
// Beep-fired indicator: flash the dot beside the active screen's mute button
// whenever a beep is actually scheduled. Lets a tester tell "beep scheduled
// but inaudible" (flash, no sound) apart from "beep never fired" (no flash).
audio.setOnBeep((entry) => {
    if (entry.outcome !== 'scheduled') return;
    const dot = document.getElementById(
        state.mode === 'live' ? 'beep-dot-live' : 'beep-dot-practice');
    if (!dot) return;
    dot.classList.remove('flash');
    void dot.offsetWidth; // restart the animation if a beep is already flashing
    dot.classList.add('flash');
});

// Dev hook for console testing: window.importPack(arrayBuffer). Only on a
// local copy or a dev server, never on a hosted mirror.
if (location.protocol === 'file:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1') {
    window.importPack = async (arrayBuffer) => {
        const manifest = await packManager.importPack(arrayBuffer);
        await packManager.ensurePackLoaded(manifest.id);
        return manifest;
    };
}

// Loop handles
let rafId = null;
let audioIntervalId = null;

// ═══════════════════════════════════════════════════════════════════════════
// Focus Trap (for modal overlays)
// ═══════════════════════════════════════════════════════════════════════════

// In-page replacement for window.confirm(). iOS Safari / Home Screen apps can
// suppress native dialogs, which made confirm() return false and left buttons
// (Go Live on a past event) looking dead.
let _askResolve = null;
// Answer a pending askConfirm with "no" and hide it. A screen change calls
// this, so a question never outlives the screen that asked it.
function dismissConfirm() {
    if (_askResolve) _askResolve(false);
}
function askConfirm(message, yesLabel = 'OK', noLabel = 'Cancel', focusNo = false) {
    dismissConfirm();
    const box = $('app-confirm');
    $('app-confirm-msg').textContent = message;
    $('app-confirm-yes').textContent = yesLabel;
    $('app-confirm-no').textContent = noLabel;
    box.style.display = 'flex';
    $(focusNo ? 'app-confirm-no' : 'app-confirm-yes').focus();
    return new Promise(resolve => {
        const done = (v) => {
            box.style.display = 'none';
            $('app-confirm-yes').onclick = $('app-confirm-no').onclick = null;
            _askResolve = null;
            resolve(v);
        };
        _askResolve = done;
        $('app-confirm-yes').onclick = () => done(true);
        $('app-confirm-no').onclick = () => done(false);
    });
}

let _noticeTimer = null;
/** Say something that happened, over any screen, for a while. Asks nothing. */
function showNotice(message) {
    const el = $('app-notice');
    el.textContent = message;
    clearTimeout(_noticeTimer);
    _noticeTimer = setTimeout(() => { el.textContent = ''; }, 12000);
}

let _focusTrapCleanup = null;

function trapFocus(overlayEl) {
    releaseFocus();  // Clean up any existing trap
    const opener = document.activeElement;
    const focusable = overlayEl.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    first.focus();

    function onKeyDown(e) {
        if (e.key === 'Escape') {
            e.preventDefault();
            // Find and click the close button
            const closeBtn = overlayEl.querySelector('.qr-close-btn');
            if (closeBtn) closeBtn.click();
            return;
        }
        if (e.key !== 'Tab') return;
        if (e.shiftKey) {
            if (document.activeElement === first) { e.preventDefault(); last.focus(); }
        } else {
            if (document.activeElement === last) { e.preventDefault(); first.focus(); }
        }
    }

    overlayEl.addEventListener('keydown', onKeyDown);
    _focusTrapCleanup = () => {
        overlayEl.removeEventListener('keydown', onKeyDown);
        if (opener && opener.focus) opener.focus();
        _focusTrapCleanup = null;
    };
}

function releaseFocus() {
    if (_focusTrapCleanup) _focusTrapCleanup();
}

// ═══════════════════════════════════════════════════════════════════════════
// DOM references
// ═══════════════════════════════════════════════════════════════════════════

const $ = (id) => document.getElementById(id);
const screens = {
    'input':           $('screen-input'),
    'check':           $('screen-check'),
    'whole':           $('screen-whole'),
    'preview':         $('screen-preview'),
    'practice':        $('screen-practice'),
    'live':            $('screen-live'),
    'completed':       $('screen-completed'),
    'editor-info':     $('screen-editor-info'),
    'editor-timeline': $('screen-editor-timeline'),
    'editor-review':   $('screen-editor-review'),
    'packs':           $('screen-packs'),
};

// ═══════════════════════════════════════════════════════════════════════════
// Screen transitions
// ═══════════════════════════════════════════════════════════════════════════

const screenDepth = { 'input': 0, 'packs': 1, 'check': 1, 'whole': 0.5, 'preview': 1, 'practice': 2, 'live': 3, 'completed': 4, 'editor-info': 1, 'editor-timeline': 2, 'editor-review': 3 };

// Generation counter for async enter continuations. enterPractice/enterLive
// await mid-flight (pack preload, bake); if the user leaves the mode during
// that await, the stale continuation must not keep mutating state or start
// a ghost baked track. Every transition bumps the generation; continuations
// bail when their captured generation is no longer current.
let enterGen = 0;

// Set when a new Service Worker takes over while the user is mid-performance
// (practice/live) — reloading then would kill the show. The reload is deferred
// until the next transition to a shallow screen.
let pendingSwReload = false;

const isEditorScreen = (mode) => String(mode).startsWith('editor-');

/** True if a reload on this screen would lose something: a run, typing in the
 *  editor, or a previewed event that no code brings back. */
function reloadLoses(mode) {
    const code = currentCode();
    const comesBack = (code && code.opened.origin !== 'pack') || readLoadedCode();
    return mode === 'live' || mode === 'practice' || isEditorScreen(mode)
        || (mode === 'preview' && !!state.event && !comesBack);
}

// Back-swipe guard: each screen transition pushes a history entry, so the
// browser/OS back gesture walks back one screen instead of leaving the app.
// Set while handling popstate so that navigation doesn't push again.
let historyNavigating = false;

function transitionTo(newMode) {
    enterGen++;
    const isBack = (screenDepth[newMode] || 0) < (screenDepth[state.mode] || 0);

    // Record the screen change in session history. The URL is untouched, so
    // #v1_ fragment loading (hashchange / loadFromHash) is unaffected.
    if (!historyNavigating && newMode !== state.mode) {
        try { history.pushState({ screen: newMode }, ''); } catch (e) { /* file:// edge cases */ }
    }
    if (newMode !== state.mode) { dismissConfirm(); answerCodeWarning(false); }

    // No recording outlives the screen it was started on
    if (newMode !== state.mode) {
        releaseMicrophone();
        if (_batchRecorderState.isActive) closeBatchRecorder();
    }

    // Step 1 is only saved by "Next". However else it is left (Cancel, Back,
    // a link), keep what was typed as a draft.
    if (state.mode === 'editor-info' && !isEditorScreen(newMode) && step1HasText()) {
        keepStep1();
        saveDraftFromEditor()
            // The draft list may already be drawn without it
            .then(() => { if (state.mode === 'input') renderDraftList(); })
            .catch((e) => console.warn('Draft not saved:', e));
    }

    // The same for a step form left open. (The buttons that leave this step
    // have been through keepOpenStep already.)
    if (state.mode === 'editor-timeline' && newMode !== state.mode) saveStepForm();

    // 1. Stop any running loops
    stopLoops();
    showNowNext('practice', '');
    showNowNext('live', '');

    // 2. Release wake lock + stop the baked track if leaving practice/live
    if (state.mode === 'practice' || state.mode === 'live') {
        releaseWakeLock();
        stopBakedTrack();
    }

    // 3. Hide all screens
    for (const s of Object.values(screens)) {
        s.classList.remove('active');
    }

    // 4. Show target + animate
    screens[newMode].classList.add('active');
    const content = screens[newMode].querySelector('.content') || screens[newMode];
    content.style.animation = 'none';
    void content.offsetHeight;
    content.style.animation = isBack ? 'screen-slide-in-back 0.25s ease-out' : 'screen-slide-in 0.25s ease-out';
    state.mode = newMode;

    // Back on the input screen: the loaded event is put down, so a reload
    // shouldn't bring it back. (Before the deferred reload just below.)
    if (newMode === 'input') clearLoadedCode();

    // Deferred SW-update reload: safe now that we're on a shallow screen
    // (input/preview/packs) — nothing time-critical is running.
    if (pendingSwReload && (screenDepth[newMode] || 0) <= 1 && !reloadLoses(newMode)) {
        // Let a draft that is being written finish first
        const reload = () => location.reload();
        Promise.resolve(state.editor && state.editor.saving).then(reload, reload);
        return;
    }

    // 5. Focus management — announce new screen to assistive tech
    const heading = screens[newMode].querySelector('h1');
    if (heading) {
        heading.setAttribute('tabindex', '-1');
        heading.focus();
    }

    // 6. Initialize mode-specific state
    switch (newMode) {
        case 'input':
            $('input-paste').value = '';
            $('input-error').textContent = '';
            state.wholeCode = null;
            renderDraftList();
            updateInputLayout();
            break;

        case 'check':
            clearCheckResult();
            break;

        case 'whole':
            renderWhole();
            break;

        case 'preview':
            renderPreview();
            break;

        case 'practice':
            enterPractice();
            break;

        case 'live':
            enterLive();
            break;

        case 'completed':
            renderCompleted();
            break;

        case 'editor-info':
            initEditorInfo();
            break;

        case 'editor-timeline':
            renderEditorTimeline();
            break;

        case 'editor-review':
            finalizeEditorEvent();
            renderEditorReview();
            break;

        case 'packs':
            renderPackManager();
            break;
    }
}
