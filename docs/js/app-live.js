// ═══════════════════════════════════════════════════════════════════════════
// PRACTICE mode
// ═══════════════════════════════════════════════════════════════════════════

async function enterPractice() {
    const gen = enterGen;
    // playEvent = the flattened runtime timeline (repeats expanded). For a
    // play-once event it's just state.event; the encoded event stays one cycle.
    const evt = state.playEvent = expandRepeats(state.event);
    if (!evt || evt.timeline.length === 0) return;

    $('practice-title').textContent = evt.title;
    renderBriefing(evt.briefing, 'practice-briefing', true);

    // Every practice run starts at 1× so a rehearsal is a faithful one by
    // default — the baked track can only be pre-rendered at real speed, and a
    // slider left at 3× from a previous run would silently cost the user the
    // pocket path with no way to tell why. Set before any await so the clock
    // never holds a stale multiplier.
    $('speed-slider').value = '1';
    $('speed-val').textContent = '1x';
    $('speed-slider').setAttribute('aria-label', 'Speed: 1x');
    state.speedMultiplier = 1;

    // Initialize audio on first user gesture
    if (!audio.isInitialized()) {
        audio.initialize();
    }
    audio.reset();
    audio.setMuted(state.audioMuted);

    // Unlock the shared AudioContext NOW, synchronously in the entering
    // gesture (before any await) - beeps and pack cues die silently in a
    // suspended context while TTS keeps working.
    unlockSharedAudio();

    // Pre-load resource packs referenced by event actions (wait for audio buffers)
    const audioDbg = await preloadEventPacks(evt, 'practice');
    if (gen !== enterGen) return; // user left practice during the await

    // Banner: speech unavailable and/or unresolvable cues - never silent.
    const practiceLines = [];
    if (audio.getMode() === 'VISUAL_ONLY') practiceLines.push('Audio unavailable \u2014 visual cues only.');
    const missingLine = missingCueBannerText(audioDbg.missingCues, audioDbg.robot);
    if (missingLine) practiceLines.push(missingLine);
    if (practiceLines.length) {
        showBanner('practice-banner', practiceLines.join(' '), 'warning');
    } else {
        hideBanner('practice-banner');
    }

    // Lighter preflight line: build + cue coverage (Practice is the verify step).
    updatePracticePreflightLine(evt, audioDbg);

    // Set practice start: begin 15s before first action, but never before event start
    const sorted = [...evt.timeline].sort((a, b) =>
        (a.timeMs ?? new Date(a.time).getTime()) - (b.timeMs ?? new Date(b.time).getTime())
    );
    const firstActionMs = sorted[0].timeMs ?? new Date(sorted[0].time).getTime();
    const eventStartMs = new Date(evt.startTime).getTime();
    state.practiceStartRealMs = Date.now();
    state.practiceStartEventMs = Math.max(eventStartMs, firstActionMs - 15000);

    // Precompute per-action gaps + grouping for countdown capping
    state.actionMeta = computeActionMeta(evt.timeline, evt.defaultNoticeSeconds);

    // Create timeline renderer
    const canvas = $('canvas-practice');
    timelinePractice = createCircularTimeline(canvas);
    applyReducedMotion();
    timelinePractice.setEvent(evt);
    timelinePractice.resize();

    // RAF-synced countdown beeps — fires when the displayed number transitions
    const evtDefs = {
        defaultCountdownSeconds: evt.defaultCountdownSeconds,
        defaultCountdown: evt.defaultCountdown,
        defaultMode: evt.defaultMode,
        leadIn: evt.leadIn,
        leadInAlone: evt.leadInAlone,
    };
    timelinePractice.setOnCountdownTick((seconds, action) => {
        if (state.bakedActive) return; // beeps come from the baked track
        if (!action.audioAnnounce) return;
        if (actionMode(action, evt) === 'clip') return; // clip mode has no cue-beep
        const m = state.actionMeta?.get(action.id);
        const beeps = audio.resolveCountdownBeeps(action, evt.defaultNoticeSeconds, evtDefs, m?.gapFromPrev ?? Infinity);
        if (beeps && beeps.includes(seconds)) {
            audio.playCountdownBeep(seconds);
        }
    });

    // Rehearse through the same channel the real thing uses: bake the whole
    // script to one WAV and play it from the hidden <audio>. Anchored at the
    // practice start instead of the wall clock, so the offsets the bake sees are
    // the same ones live sees. Without this, practice exercises the live TTS /
    // Web Audio path — which is the one that does NOT survive a locked screen —
    // so a script could rehearse perfectly and go silent in a pocket.
    if (canBake() && bakeTooLong(evt, state.practiceStartEventMs)) {
        setBakeStatus({ ok: false, reason: 'too-long' }); // screen-on only, no render
    } else if (canBake()) {
        const tookOver = await startBakedTrack(evt, evtDefs, {
            anchorMs: state.practiceStartEventMs,
            startWallMs: state.practiceStartRealMs,
            gen,
        });
        if (gen !== enterGen) {
            // Left practice while baking. A stale bake leaves the element alone
            // (it may hold a newer track); only stop a track this call started.
            if (tookOver) stopBakedTrack();
            return;
        }
        // Slider moved while the WAV was still rendering: the finished track is
        // pre-rendered at 1× and would run against a faster timeline. The input
        // handler couldn't drop a track that didn't exist yet, so drop it here.
        if (state.speedMultiplier !== 1) {
            stopBakedTrack();
            setBakeStatus({ ok: false, reason: 'speed-changed' });
        }
    } else {
        setBakeStatus({ ok: false, reason: 'unsupported' });
    }
    updatePracticeRehearsalNote();

    // Start loops
    startPracticeLoop();
    startAudioLoop('practice');
    requestWakeLock();
}

/**
 * Tell the user whether this practice run is a true pocket rehearsal. Unlike
 * the live pocket banner this is per-run, not one-shot: it also has to explain
 * the moment the speed slider drops them off the baked path.
 */
function updatePracticeRehearsalNote() {
    const el = $('practice-rehearsal-note');
    if (!el) return;
    if (state.bakedActive && noVoiceText()) {
        el.textContent = noVoiceText();
        el.className = 'practice-rehearsal-note plain';
    } else if (state.bakedActive) {
        el.textContent = 'Pocket rehearsal — same audio the live event uses. Lock the screen and it keeps playing.';
        el.className = 'practice-rehearsal-note baked';
    } else if (bakeSkippedTooLong()) {
        el.textContent = POCKET_OFF_TEXT;
        el.className = 'practice-rehearsal-note plain';
    } else if (state.speedMultiplier !== 1) {
        el.textContent = 'Speed is off 1× — practising through spoken audio, which stops when the screen locks.';
        el.className = 'practice-rehearsal-note plain';
    } else {
        el.textContent = 'This browser can’t pre-render audio, so a locked screen will go quiet.';
        el.className = 'practice-rehearsal-note plain';
    }
}

/**
 * The timeline in words: what just fired and what comes next. Cues sharing a
 * second are listed together. "Now" stays for NOW_HOLD_MS so it can be read,
 * but ends a little before the next cue: a screen reader only speaks when the
 * line changes, and a step that repeats would otherwise read the same forever.
 */
const NOW_HOLD_MS = 5000;
function nowNextText(timeline, nowMs, holdMs) {
    let nowSec = -Infinity, nextSec = Infinity;
    let now = [], next = [];
    let nowMsAt = 0, nextMsAt = Infinity;
    for (const a of timeline) {
        if (!a.action) continue;
        const ms = a.timeMs ?? new Date(a.time).getTime();
        const sec = Math.floor(ms / 1000);
        if (ms > nowMs) {
            nextMsAt = Math.min(nextMsAt, ms);
            if (sec < nextSec) { nextSec = sec; next = []; }
            if (sec === nextSec) next.push(a.action);
        } else if (nowMs - ms < holdMs) {
            nowMsAt = Math.max(nowMsAt, ms);
            if (sec > nowSec) { nowSec = sec; now = []; }
            if (sec === nowSec) now.push(a.action);
        }
    }
    if (nextMsAt - nowMs <= Math.min(holdMs / 5, (nextMsAt - nowMsAt) / 2)) now = [];
    return [['Now', now], ['Next', next]]
        .filter(([, names]) => names.length)
        .map(([label, names]) => `${label}: ${names.join(', ')}.`)
        .join(' ');
}

/** Write only on change, so a screen reader speaks when the action changes. */
function showNowNext(screen, text) {
    const el = $(`${screen}-now-next`);
    if (el.textContent === text) return;
    el.textContent = text;
    $(`canvas-${screen}`).setAttribute('aria-label', text ? `Timeline. ${text}` : 'Timeline');
}

function startPracticeLoop() {
    const endMs = new Date((state.playEvent || state.event).endTime).getTime();
    function frame() {
        if (state.mode !== 'practice') return;
        const virtualNow = getPracticeNow(
            Date.now(),
            state.practiceStartRealMs,
            state.practiceStartEventMs,
            state.speedMultiplier
        );
        timelinePractice.setNowMs(virtualNow);
        timelinePractice.render();
        showNowNext('practice', nowNextText(state.playEvent.timeline, virtualNow, NOW_HOLD_MS * state.speedMultiplier));

        // Auto-complete on the virtual clock, mirroring live's checkCompletion
        if (endMs && virtualNow > endMs) {
            transitionTo('completed');
            return;
        }

        rafId = requestAnimationFrame(frame);
    }
    rafId = requestAnimationFrame(frame);
}

// ═══════════════════════════════════════════════════════════════════════════
// LIVE mode
// ═══════════════════════════════════════════════════════════════════════════

async function enterLive() {
    const gen = enterGen;
    // playEvent = the flattened runtime timeline (repeats expanded). For a
    // play-once event it's just state.event; the encoded event stays one cycle.
    const evt = state.playEvent = expandRepeats(state.event);
    if (!evt || evt.timeline.length === 0) return;

    // If all actions are >5 minutes past, go straight to completed
    const now = Date.now();
    const allPast = evt.timeline.every(a => (now - (a.timeMs ?? new Date(a.time).getTime())) > 5 * 60 * 1000);
    if (allPast) {
        transitionTo('completed');
        return;
    }

    $('live-title').textContent = evt.title;
    renderBriefing(evt.briefing, 'live-briefing', true);

    // Initialize audio on first user gesture
    if (!audio.isInitialized()) {
        audio.initialize();
    }
    audio.reset();
    audio.setMuted(state.audioMuted);

    // Unlock the baked-track <audio> NOW, while we're still inside the
    // entering user gesture (before any await), so the post-bake programmatic
    // .play() is permitted by the autoplay policy.
    if (canBake()) {
        unlockBakedTrack();
    }

    // Unlock the shared AudioContext synchronously in the entering gesture -
    // the unbaked live fallback path needs it just like practice does.
    unlockSharedAudio();

    const speechUnavailable = audio.getMode() === 'VISUAL_ONLY';
    const pastCount = evt.timeline.filter(a => (a.timeMs ?? new Date(a.time).getTime()) < now).length;
    const lateJoiner = pastCount > 0 && pastCount < evt.timeline.length;

    // Pre-load resource packs referenced by event actions (wait for audio buffers)
    const liveAudioDbg = await preloadEventPacks(evt, 'live');
    if (gen !== enterGen) return; // user left live during the await

    // Banner: speech unavailable / late joiner / unresolvable cues - never silent.
    const lines = [];
    if (speechUnavailable) lines.push('Audio unavailable \u2014 visual cues only.');
    if (lateJoiner) lines.push('Event in progress \u2014 ' + pastCount + ' of ' + evt.timeline.length + ' cues already passed.');
    const liveMissingLine = missingCueBannerText(liveAudioDbg.missingCues, liveAudioDbg.robot);
    if (liveMissingLine) lines.push(liveMissingLine);
    if (lines.length) {
        showBanner('live-banner', lines.join(' '), (speechUnavailable || liveMissingLine) ? 'warning' : 'info');
    } else {
        hideBanner('live-banner');
    }

    // Cache endTime for per-frame completion check
    state.liveEndMs = new Date(evt.endTime).getTime();

    // Precompute per-action gaps + grouping. Always recompute: a cached map
    // from practicing a different event would mis-group this one.
    state.actionMeta = computeActionMeta(evt.timeline, evt.defaultNoticeSeconds);

    // Create timeline renderer
    const canvas = $('canvas-live');
    timelineLive = createCircularTimeline(canvas);
    applyReducedMotion();
    timelineLive.setEvent(evt);
    timelineLive.resize();

    // RAF-synced countdown beeps
    const evtDefs = {
        defaultCountdownSeconds: evt.defaultCountdownSeconds,
        defaultCountdown: evt.defaultCountdown,
        defaultMode: evt.defaultMode,
        leadIn: evt.leadIn,
        leadInAlone: evt.leadInAlone,
    };
    timelineLive.setOnCountdownTick((seconds, action) => {
        if (state.bakedActive) return; // beeps come from the baked track
        if (!action.audioAnnounce) return;
        if (actionMode(action, evt) === 'clip') return; // clip mode has no cue-beep
        const m = state.actionMeta?.get(action.id);
        const beeps = audio.resolveCountdownBeeps(action, evt.defaultNoticeSeconds, evtDefs, m?.gapFromPrev ?? Infinity);
        if (beeps && beeps.includes(seconds)) {
            audio.playCountdownBeep(seconds);
        }
    });

    // Bake the whole event's beeps + pack voice into one continuous WAV and
    // play it from the hidden <audio>. A decoded media file is the only audio
    // channel proven to survive iOS screen lock (test 11); live Web Audio is
    // throttled under multi-minute lock (tests 14/15). As of v46 the bake runs
    // on every platform that can — Android/desktop background-timer throttling
    // is sidestepped the same way. Falls back to live if the bake fails.
    // (Design record: the 2026-06-23 locked-screen bake plan, kept privately.)
    if (canBake() && bakeTooLong(evt)) {
        setBakeStatus({ ok: false, reason: 'too-long' }); // screen-on only, no render
    } else if (canBake()) {
        const tookOver = await startBakedTrack(evt, evtDefs, { gen });
        if (gen !== enterGen) {
            // User left live while baking — the transition's stopBakedTrack ran
            // before the bake finished. Stop the ghost track only if this call
            // started one: a stale bake never touches the element, which may
            // already hold the NEXT entry's track.
            if (tookOver) stopBakedTrack();
            return;
        }
    } else {
        setBakeStatus({ ok: false, reason: 'unsupported' });
    }
    showPocketBanner();

    // Start loops
    startLiveLoop();
    startAudioLoop('live');
    requestWakeLock();
}

function startLiveLoop() {
    function frame() {
        if (state.mode !== 'live') return;
        const now = Date.now();
        timelineLive.setNowMs(now);
        timelineLive.render();
        showNowNext('live', nowNextText(state.playEvent.timeline, now, NOW_HOLD_MS));

        // Auto-complete: check if all actions are past
        checkCompletion(now);

        rafId = requestAnimationFrame(frame);
    }
    rafId = requestAnimationFrame(frame);
}

function checkCompletion(nowMs) {
    if (state.liveEndMs && nowMs > state.liveEndMs) {
        transitionTo('completed');
    }
}

// ═══════════════════════════════════════════════════════════════════════════
// Audio loop (shared by practice + live)
// ═══════════════════════════════════════════════════════════════════════════

// Pre-pass: derive per-action gapToNext, gapFromPrev, groupStartFlag,
// groupTexts, and groupMembers from the timeline. Grouping rule: cues closer
// together than the prep lead share the group's first prep. The leader's
// groupMembers (ordered action refs, leader first) drive the stitched baked
// prep (v57: pack `prep-lead` clip + each member's own cue clip); groupTexts
// (uncapped) drive the TTS fallback ("Get ready to a, b and c").
//
// The window IS the notice lead (v55, was a hardcoded 5s). A prep fires
// `noticeSeconds` before its cue, so anything nearer than that to the previous
// cue would have its prep land on top of the previous cue's trigger — the
// demo's Disperse (10s after Unfreeze) is the live example. Tying the window
// to the lead means "too close to announce separately" and "close enough to
// merge" are the same question, answered once.
function computeActionMeta(timeline, defaultNoticeSeconds = 10) {
    const windowMs = (defaultNoticeSeconds ?? 10) * 1000;
    const tsOf = (a) => a.timeMs ?? new Date(a.time).getTime();
    const sorted = [...timeline].sort((a, b) => tsOf(a) - tsOf(b));
    const meta = new Map();
    for (let i = 0; i < sorted.length; i++) {
        const cur = sorted[i];
        const curMs = tsOf(cur);
        const gapToNext = (i + 1 < sorted.length) ? (tsOf(sorted[i + 1]) - curMs) : Infinity;
        const gapFromPrev = (i > 0) ? (curMs - tsOf(sorted[i - 1])) : Infinity;
        const groupStartFlag = gapFromPrev > windowMs;
        let groupTexts = null;
        let groupMembers = null;
        if (groupStartFlag) {
            const members = [cur];
            for (let j = i + 1; j < sorted.length; j++) {
                if (tsOf(sorted[j]) - tsOf(sorted[j - 1]) > windowMs) break;
                members.push(sorted[j]);
            }
            groupMembers = members;
            if (members.length >= 2) groupTexts = members.map(a => a.action);
        }
        meta.set(cur.id, { gapToNext, gapFromPrev, groupStartFlag, groupTexts, groupMembers });
    }
    return meta;
}

// ─── Audio telemetry row (practice/live) ────────────────────────────────────
// One-line health readout, e.g. "audio: packs 1/1 · cues 3/3 · beeps 7 · bake 62s OK".
// Tap copies the full diagnostic JSON (build, UA, pack report, beep log, cue
// log, bake result) — the paste-back channel for remote testers.

const _audioDebugLastText = { practice: '', live: '' };

function audioDebugSummary(mode) {
    const dbg = state.audioDebug;
    if (!dbg) return '';
    const parts = [];
    if (dbg.packReport.length) {
        parts.push('packs ' + dbg.packReport.filter(p => p.ok).length + '/' + dbg.packReport.length);
    }
    const evt = state.event;
    const totalCues = evt ? evt.timeline.filter(a => a.pack && a.cue).length : 0;
    if (totalCues) {
        parts.push('cues ' + (totalCues - dbg.missingCues.length) + '/' + totalCues);
    }
    const beeps = audio.getBeepLog().filter(b => b.outcome === 'scheduled' && b.at >= dbg.at).length;
    parts.push('beeps ' + beeps);
    // Bake status matters on both screens now — practice rehearses through the
    // same baked track, so "did it bake?" is a practice question too.
    const r = dbg.robot;
    if (r && r.total) {
        parts.push(r.ok ? 'robot ' + r.total + ' lines'
            : 'robot FAILED (' + (r.error || (r.failed + ' lines')) + ') - phone speech');
    }
    const b = dbg.bake;
    if (!b) parts.push('bake …');
    else if (b.ok) parts.push('bake ' + Math.round(b.durationSec) + 's OK');
    else if (b.reason === 'unsupported') parts.push('bake n/a');
    else if (b.reason === 'speed-changed') parts.push('bake off (speed)');
    else parts.push('bake FAILED');
    return 'audio: ' + parts.join(' · ');
}

/**
 * The plain-language face of the telemetry row. Strangers see "Sound check ✓";
 * the raw numbers ride along in the title/data-detail and the tap-to-copy
 * JSON. The "tap for details" hint is not decoration: this row is the ONLY
 * channel that gets real data off a tester's phone, and the maintainer couldn't find
 * it on a Pixel (2026-08-04). It has to announce itself as a control.
 */
function audioDebugFriendly(mode) {
    const dbg = state.audioDebug;
    if (!dbg) return '';
    const missing = new Set(dbg.missingCues.map(m => m.packId + ':' + m.cueId)).size;
    const b = dbg.bake;
    let status;
    if (missing) status = missing + (missing === 1 ? ' recording' : ' recordings') +
        (dbg.missingCues.every(m => m.tooLong) ? ' too long' : ' missing');
    else if (!b) status = 'getting audio ready…';
    else if (b.ok && noVoiceText()) status = 'not every step has a voice on a locked phone';
    else if (b.ok) status = '✓';
    else if (b.reason === 'unsupported') status = 'keep the screen on';
    else if (b.reason === 'speed-changed') status = 'pocket audio off at this speed';
    else status = 'pocket audio didn’t start, so keep the screen on';
    return 'Sound check ' + (status === '✓' ? '✓' : '· ' + status) + ' · tap for details';
}

function updateAudioDebugRow(mode) {
    const el = document.getElementById('audio-debug-' + mode);
    if (!el) return;
    const text = audioDebugFriendly(mode);
    if (text !== _audioDebugLastText[mode]) {
        _audioDebugLastText[mode] = text;
        el.textContent = text;
    }
    const detail = audioDebugSummary(mode);
    if (el.dataset.detail !== detail) {
        el.dataset.detail = detail;
        el.title = detail + ' (tap to copy full diagnostics)';
    }
}

async function copyAudioDebugJson(mode) {
    let ctxState = null;
    try {
        const ctx = packManager.getAudioContext();
        ctxState = ctx ? ctx.state : 'unavailable';
    } catch (e) { ctxState = 'error'; }
    const payload = {
        build: ($('app-version') && $('app-version').textContent) || '?',
        ua: navigator.userAgent,
        copiedAt: new Date().toISOString(),
        mode: state.mode,
        muted: state.audioMuted,
        speedMultiplier: state.speedMultiplier,
        audioMode: audio.getMode(),
        ctxState,
        audioDebug: state.audioDebug,
        clockSkewSec: state.clockSkewSec ?? null,
        beepLog: audio.getBeepLog(),
        cueLog: audio.getCueLog(),
        baked: { active: state.bakedActive, durationSec: state.bakedDurationSec || 0 },
        jsErrors: _jsErrors,
    };
    const ok = await copyToClipboard(JSON.stringify(payload));
    const el = document.getElementById('audio-debug-' + mode);
    if (el) {
        el.textContent = ok ? 'diagnostics copied ✓' : 'copy failed';
        setTimeout(() => { _audioDebugLastText[mode] = ''; updateAudioDebugRow(mode); }, 1500);
    }
}

function startAudioLoop(mode) {
    updateAudioDebugRow(mode);
    audioIntervalId = setInterval(() => {
        if (state.mode !== mode) return;

        const evt = state.playEvent || state.event;
        if (!evt) return;

        updateAudioDebugRow(mode);

        const nowMs = (mode === 'practice')
            ? getPracticeNow(Date.now(), state.practiceStartRealMs,
                             state.practiceStartEventMs, state.speedMultiplier)
            : Date.now();

        const speedMult = (mode === 'practice') ? state.speedMultiplier : 1;

        const meta = computeActionMeta(evt.timeline, evt.defaultNoticeSeconds);

        // Suppress countdown beeps from audio loop when tab is visible —
        // the RAF-driven visual callback handles playback for precise sync.
        // When the tab is hidden (no RAF), let the audio loop play beeps.
        const suppressBeeps = !document.hidden;

        for (const action of evt.timeline) {
            const secUntil = calculateTimeUntilPrecise(action, nowMs);

            // Only process actions within announcement range
            if (secUntil < -2 || secUntil > Math.max(evt.defaultNoticeSeconds, action.noticeSeconds ?? 0) * speedMult + 2) continue;

            const m = meta.get(action.id) || { gapToNext: Infinity, gapFromPrev: Infinity, groupStartFlag: true, groupTexts: null };

            const result = audio.announceAction(
                action, secUntil, evt.defaultNoticeSeconds, speedMult,
                {
                    defaultCountdownSeconds: evt.defaultCountdownSeconds,
                    defaultCountdown: evt.defaultCountdown,
                    defaultHapticMode: evt.defaultHapticMode,
                    defaultMode: evt.defaultMode,
                    leadIn: evt.leadIn,
                    leadInAlone: evt.leadInAlone,
                },
                m.gapToNext,
                m.groupStartFlag,
                m.gapFromPrev,
                suppressBeeps,
                m.groupTexts
            );

            // Haptic feedback — respects event-level haptic mode
            const hapticMode = evt.defaultHapticMode || 'action';
            if (result && hapticMode !== 'off') {
                if (result.startsWith('trigger') || result.startsWith('clip')) {
                    audio.haptic(action.hapticPattern || 'double');
                } else if (result.startsWith('countdown') && hapticMode === 'countdown') {
                    audio.haptic('single');
                }
            }
        }
    }, 100); // 10Hz
}

// ═══════════════════════════════════════════════════════════════════════════
// COMPLETED screen
// ═══════════════════════════════════════════════════════════════════════════

function renderCompleted() {
    const evt = state.event;
    if (!evt) return;
    $('done-summary').textContent = `"${evt.title}" — ${evt.timeline.length} actions completed.`;
}

// ═══════════════════════════════════════════════════════════════════════════
// Loop management
// ═══════════════════════════════════════════════════════════════════════════

function stopLoops() {
    if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = null;
    }
    if (audioIntervalId) {
        clearInterval(audioIntervalId);
        audioIntervalId = null;
    }
    // Stop any speech in progress
    if (window.speechSynthesis) {
        speechSynthesis.cancel();
    }
}

// ═══════════════════════════════════════════════════════════════════════════
// Baked audio track (iOS lock-screen survival)
// ═══════════════════════════════════════════════════════════════════════════

/** @returns {boolean} iOS Safari (incl. iPadOS reporting as MacIntel). */
function isIOS() {
    return /iPad|iPhone|iPod/.test(navigator.userAgent) ||
        (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

// A tiny silent WAV, built once at load, used to "unlock" the baked-track
// element inside the entering gesture so its later programmatic .play() is
// allowed by iOS autoplay policy.
const SILENT_WAV_URL = (function makeSilentWavUrl() {
    try {
        const sr = 8000, secs = 0.1, n = Math.floor(sr * secs);
        const buf = new ArrayBuffer(44 + n * 2);
        const v = new DataView(buf);
        v.setUint32(0, 0x52494646, false);  v.setUint32(4, 36 + n * 2, true);
        v.setUint32(8, 0x57415645, false);  v.setUint32(12, 0x666d7420, false);
        v.setUint32(16, 16, true);          v.setUint16(20, 1, true);
        v.setUint16(22, 1, true);           v.setUint32(24, sr, true);
        v.setUint32(28, sr * 2, true);      v.setUint16(32, 2, true);
        v.setUint16(34, 16, true);          v.setUint32(36, 0x64617461, false);
        v.setUint32(40, n * 2, true);       // data already zeroed = silence
        return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
    } catch (e) {
        return null;
    }
})();

/** Play the silent clip to unlock the element for later programmatic playback. */
function unlockBakedTrack() {
    const el = document.getElementById('baked-track');
    if (!el || !SILENT_WAV_URL) return;
    try {
        el.src = SILENT_WAV_URL;
        const p = el.play();
        if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch (e) { /* unlock is best-effort */ }
}

/**
 * Render the event's bakeable cues (beeps + pack voice) to one WAV and play it
 * from the hidden <audio>. Returns true if the baked track took over.
 * @param {Event} evt
 * @param {{defaultCountdownSeconds:number, defaultCountdown:boolean}} evtDefs
 * opts.gen: the enterGen of the screen entry this bake belongs to. A bake that
 * finishes after its screen was left (a newer entry may be baking or playing)
 * returns false without touching the element.
 * @returns {Promise<boolean>}
 */
async function startBakedTrack(evt, evtDefs, opts = {}) {
    const el = document.getElementById('baked-track');
    if (!el) { setBakeStatus({ ok: false, reason: 'no-element' }); return false; }
    const stale = () => opts.gen != null && opts.gen !== enterGen;
    try {
        // Two separate clocks. anchorMs is the event-time the track's t=0 maps
        // to — wall-clock now when going live, but practice's virtual start when
        // rehearsing. startWallMs is the real moment that anchor corresponds to,
        // used only to skip the head that elapses while baking.
        const startWallMs = opts.startWallMs ?? Date.now();
        const anchorMs = opts.anchorMs ?? startWallMs;
        const schedule = audio.computeCueSchedule(
            evt.timeline, evt.defaultNoticeSeconds, state.actionMeta,
            anchorMs, evtDefs,
            (packId, cueId) => packManager.hasCue(packId, cueId),
            (packId, cueId) => {
                const b = packManager.getBuffer(packId + ':' + cueId);
                return b ? b.duration : 0;
            });
        const baked = await bakeScheduleToWavBlob(
            schedule, (key) => packManager.getBuffer(key));
        if (!baked) { // OfflineAudioContext unavailable → live path
            setBakeStatus({ ok: false, reason: 'unsupported' });
            return false;
        }
        if (stale()) return false; // left during the render: the element isn't ours

        if (state.bakedTrackUrl) URL.revokeObjectURL(state.bakedTrackUrl);
        state.bakedTrackUrl = URL.createObjectURL(baked.blob);
        el.src = state.bakedTrackUrl;

        // Wait for metadata so currentTime is settable, then skip the head that
        // already elapsed while baking — keeps cues aligned to the wall clock.
        // A bad blob fires error/abort instead — reject (or time out) so the
        // catch below falls back to live audio rather than hanging Go Live.
        await new Promise((resolve, reject) => {
            let timer = null;
            const done = (err) => {
                clearTimeout(timer);
                el.removeEventListener('loadedmetadata', onReady);
                el.removeEventListener('error', onFail);
                el.removeEventListener('abort', onFail);
                err ? reject(err) : resolve();
            };
            const onReady = () => done();
            const onFail = (e) => done(new Error('baked track ' + e.type));
            el.addEventListener('loadedmetadata', onReady);
            el.addEventListener('error', onFail);
            el.addEventListener('abort', onFail);
            timer = setTimeout(() => done(new Error('baked track metadata timeout')), 10000);
            el.load();
        });
        // Left while loading: the transition already stopped and cleared the
        // element, which may now be loading the next entry's track. Hands off.
        if (stale()) return false;
        const elapsed = (Date.now() - startWallMs) / 1000;
        try { el.currentTime = Math.max(0, Math.min(elapsed, baked.durationSec || 0)); } catch (e) {}

        el.muted = state.audioMuted;
        state.bakedStartWallMs = startWallMs;
        state.bakedDurationSec = baked.durationSec || 0;
        await el.play();
        if (stale()) return false; // left during play(): already stopped, hands off
        state.bakedActive = true;
        audio.setBakedActive(true);
        setBakeStatus({
            ok: true,
            durationSec: baked.durationSec || 0,
            bakeMs: Date.now() - startWallMs,
            scheduleCount: schedule.length,
            robotCues: schedule.filter(e => e.packId === audio.ROBOT_PACK_ID).length,
        });
        return true;
    } catch (e) {
        // Left mid-load (the transition's stop aborted it): nothing to fall back
        // from, and stopping now could kill a newer entry's track.
        if (stale()) return false;
        console.warn('Baked track failed; falling back to live audio:', e);
        setBakeStatus({ ok: false, reason: 'error', error: String((e && e.message) || e) });
        stopBakedTrack();
        return false;
    }
}

/** Record the bake outcome on the audio debug report (telemetry channel). */
function setBakeStatus(bake) {
    if (state.audioDebug) state.audioDebug.bake = bake;
}

/** Stop and tear down the baked track; return to the live audio path. */
function stopBakedTrack() {
    // Clear bakedActive BEFORE pausing — the element's 'pause' listener
    // (resyncBakedTrack) uses it to tell interruptions from intentional stops.
    state.bakedActive = false;
    audio.setBakedActive(false);
    cancelBakedRetry();
    const el = document.getElementById('baked-track');
    if (el) { try { el.pause(); } catch (e) {} }
    if (state.bakedTrackUrl) {
        URL.revokeObjectURL(state.bakedTrackUrl);
        state.bakedTrackUrl = null;
    }
    // Drop the dead blob URL from the element too, so nothing (a resume, a
    // media key) can try to play it. A bake still waiting on loadedmetadata
    // gets 'abort' and falls back.
    if (el) { el.removeAttribute('src'); try { el.load(); } catch (e) {} }
}

/**
 * Recover from an external interruption (phone call, Siri, another app taking
 * the audio session) that paused the baked track. A naive resume would replay
 * from the pause point and run late by the interruption's length — instead,
 * re-seek to where the wall clock says we should be, then resume. No-op for
 * intentional stops (bakedActive already false) and natural track end.
 */
function resyncBakedTrack() {
    const el = document.getElementById('baked-track');
    if (!el) return Promise.resolve(false);
    if (!state.bakedActive || (state.mode !== 'live' && state.mode !== 'practice') ||
        el.ended) return Promise.resolve(false);
    if (!el.paused) return Promise.resolve(true);
    const elapsed = (Date.now() - state.bakedStartWallMs) / 1000;
    if (elapsed >= state.bakedDurationSec) return Promise.resolve(false); // audio's over anyway
    try { el.currentTime = elapsed; } catch (e) {}
    // iOS may refuse play() mid-call or just after. A locked phone may never
    // see a visibilitychange, so retry on a timer, then offer a tap.
    const url = state.bakedTrackUrl;
    let p;
    bakedResumeInFlight = true;
    try { p = el.play(); } catch (e) { p = Promise.reject(e); }
    return Promise.resolve(p).then(() => { bakedResumeInFlight = false; return true; }, () => {
        bakedResumeInFlight = false;
        // Stopped or replaced meanwhile: this refusal is not the current track's
        if (state.bakedActive && state.bakedTrackUrl === url) scheduleBakedRetry();
        return false;
    });
}

// Retry a refused resume every 2 s, at most 3 times (one timer at a time); each
// try re-checks everything resyncBakedTrack checks. After that, Live shows a
// tap-to-resume control (a tap is a user gesture, which play() may need).
// Practice gets the retries but no control: a rehearsal can just be restarted.
const BAKED_RETRY_MS = 2000;
const BAKED_RETRY_MAX = 3;
let bakedRetryTimer = null;
let bakedRetryCount = 0;
let bakedResumeInFlight = false; // a resume's play() hasn't settled yet
function scheduleBakedRetry() {
    if (bakedRetryTimer) return;
    if (bakedRetryCount >= BAKED_RETRY_MAX) {
        if (state.mode === 'live' && state.bakedActive) $('live-resume-track').style.display = 'flex';
        return;
    }
    bakedRetryTimer = setTimeout(() => {
        bakedRetryTimer = null;
        bakedRetryCount++;
        resyncBakedTrack();
    }, BAKED_RETRY_MS);
}
function cancelBakedRetry() {
    clearTimeout(bakedRetryTimer);
    bakedRetryTimer = null;
    bakedRetryCount = 0;
    const btn = document.getElementById('live-resume-track');
    if (btn) btn.style.display = 'none';
}

// Any pause while the baked track should be driving cues is an interruption.
(function wireBakedTrackRecovery() {
    const el = document.getElementById('baked-track');
    if (!el) return;
    // A pause while a resume is pending, a retry waits, or the retries ran out
    // is the same interruption still going: leave it to the timer / the tap. A
    // browser that aborts a pending play() fires 'pause' before rejecting it,
    // which would otherwise call play() again at once and skip the 2 s spacing
    // and the 3-try limit.
    el.addEventListener('pause', () => {
        if (bakedResumeInFlight || bakedRetryTimer || bakedRetryCount >= BAKED_RETRY_MAX) return;
        resyncBakedTrack();
    });
    el.addEventListener('playing', cancelBakedRetry); // back on: no retry, no control
    // Called straight from the click so play() runs inside the user gesture.
    // Hide at once: a refusal shows it again (retries are used up), and a
    // track that already ran out has nothing left to resume.
    $('live-resume-track').addEventListener('click', () => {
        $('live-resume-track').style.display = 'none';
        resyncBakedTrack();
    });
})();

// ═══════════════════════════════════════════════════════════════════════════
// Wake Lock
// ═══════════════════════════════════════════════════════════════════════════

async function requestWakeLock() {
    try {
        if ('wakeLock' in navigator) {
            state.wakeLock = await navigator.wakeLock.request('screen');
        }
    } catch (e) {
        // Wake lock can fail (e.g. low battery, not visible)
    }
}

function releaseWakeLock() {
    if (state.wakeLock) {
        state.wakeLock.release().catch(() => {});
        state.wakeLock = null;
    }
}

// ═══════════════════════════════════════════════════════════════════════════
// Page Visibility (re-acquire wake lock, pause/resume audio)
// ═══════════════════════════════════════════════════════════════════════════

document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
        // Re-request wake lock (released on page hide)
        if (state.mode === 'practice' || state.mode === 'live') {
            requestWakeLock();
        }
        // If an interruption paused the baked track and the mid-call play()
        // was rejected, retry now that we're back in the foreground.
        resyncBakedTrack();
    }
});

// ═══════════════════════════════════════════════════════════════════════════
// Resize handling
// ═══════════════════════════════════════════════════════════════════════════

window.addEventListener('resize', () => {
    if (state.mode === 'practice' && timelinePractice) {
        timelinePractice.resize();
    }
    if (state.mode === 'live' && timelineLive) {
        timelineLive.resize();
    }
});

// ═══════════════════════════════════════════════════════════════════════════
// Audio mute toggle
// ═══════════════════════════════════════════════════════════════════════════

function updateMuteButtons() {
    const icon = state.audioMuted ? '\u{1F507}' : '\u{1F50A}';
    const cls = state.audioMuted ? 'icon-btn muted' : 'icon-btn';
    $('btn-audio-toggle').textContent = icon;
    $('btn-audio-toggle').className = cls;
    $('btn-audio-toggle').setAttribute('aria-pressed', String(state.audioMuted));
    $('btn-audio-toggle-live').textContent = icon;
    $('btn-audio-toggle-live').className = cls;
    $('btn-audio-toggle-live').setAttribute('aria-pressed', String(state.audioMuted));
}

function toggleMute() {
    state.audioMuted = !state.audioMuted;
    audio.setMuted(state.audioMuted);
    const bakedEl = document.getElementById('baked-track');
    if (bakedEl) bakedEl.muted = state.audioMuted;
    updateMuteButtons();
}

// ═══════════════════════════════════════════════════════════════════════════
// Utility
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Resume (creating if needed) the shared AudioContext. MUST be called
 * synchronously inside a user-gesture handler — mobile browsers create
 * contexts outside a gesture in the 'suspended' state and may refuse a
 * later programmatic resume, which silences beeps AND pack cues while TTS
 * (a separate pipeline) keeps working. That silent split is the leading
 * suspect for the 2026-07-28 practice failures; go-live never showed it
 * because the baked <audio> element gets its own in-gesture unlock.
 */
function unlockSharedAudio() {
    try {
        const ctx = packManager.getAudioContext();
        if (ctx && ctx.state === 'suspended') {
            const p = ctx.resume();
            if (p && typeof p.catch === 'function') p.catch(() => {});
        }
    } catch (e) { /* best-effort — telemetry records the resulting ctx state */ }
}

/**
 * Pre-load resource packs referenced by event actions and record an honest
 * per-pack report on state.audioDebug — the "never fail silent again" rule.
 * @param {Event} evt
 * @param {string} context - 'practice' | 'live' (telemetry label)
 * @returns {Promise<{packReport: Array, missingCues: Array}>}
 */
async function preloadEventPacks(evt, context) {
    const packReport = await packManager.loadEventPacks(evt.timeline);

    // Per-action trigger-cue check (notice cues are optional by design).
    const missingCues = [];
    for (const action of evt.timeline) {
        if (action.pack && action.cue && !packManager.hasCue(action.pack, action.cue)) {
            missingCues.push({ packId: action.pack, cueId: action.cue, actionText: action.action,
                tooLong: packManager.isCueTooLong(action.pack, action.cue) });
        }
    }

    // Robot voice: synthesise every typed line this event needs (after packs,
    // so lines a recording already covers are skipped). Never throws — on
    // failure those lines fall back to phone speech, and the reason lands in
    // the Sound check details.
    let robot;
    try {
        const meta = computeActionMeta(evt.timeline, evt.defaultNoticeSeconds);
        const linesOf = (steps) => audio.robotLinesForTimeline(
            steps, evt.defaultNoticeSeconds, meta,
            { defaultCountdown: evt.defaultCountdown,
              defaultCountdownSeconds: evt.defaultCountdownSeconds,
              defaultMode: evt.defaultMode, leadIn: evt.leadIn, leadInAlone: evt.leadInAlone },
            (packId, cueId) => packManager.hasCue(packId, cueId));
        const lines = linesOf(evt.timeline);
        robot = lines.length ? await robotVoice.prepare(lines) : { ok: true, total: 0 };
        if (robot.failed) {
            const lineId = (l) => robotVoice.cueId(l.style, l.text);
            const failed = new Set(robot.failedLines.map(lineId));
            robot.stepsWithoutVoice = [...new Set(evt.timeline
                .filter(a => linesOf([a]).some(l => failed.has(lineId(l)))).map(a => a.action))];
        }
        if (robotVoice.getLoadMs() !== null) robot.loadMs = robotVoice.getLoadMs();
    } catch (e) {
        robot = { ok: false, error: String((e && e.message) || e) };
    }

    state.audioDebug = {
        context: context || state.mode,
        at: Date.now(),
        packReport,
        missingCues,
        robot,
    };
    return state.audioDebug;
}

/** "2 recordings are too long to keep in this phone's memory", no full stop. */
function tooLongText(n) {
    return n + (n === 1 ? ' recording is' : ' recordings are') + ' too long to keep in this phone’s memory';
}

/**
 * Which steps the robot voice could not read, for a run that plays the prepared
 * track. Null when it read them all (or did not load at all: said elsewhere).
 */
function noVoiceText() {
    const steps = (state.audioDebug && state.audioDebug.robot && state.audioDebug.robot.stepsWithoutVoice) || [];
    if (!steps.length) return null;
    const names = steps.slice(0, 3).map(name => '“' + (plainLabel(name, 40) || 'no name') + '”').join(', ');
    return 'No voice on a locked phone for ' + (steps.length === 1 ? 'the step ' : 'the steps ') + names
        + (steps.length > 3 ? ' and ' + (steps.length - 3) + ' more' : '')
        + ': the robot voice can’t read ' + (steps.length === 1 ? 'it' : 'them')
        + '. Keep the screen on to hear the phone’s own voice instead.';
}

/** Shared banner line for unresolvable cues. Returns null when all resolve. */
function missingCueBannerText(missingCues, robot = null) {
    if (!missingCues || missingCues.length === 0) return null;
    // Count distinct recordings, not steps — a cue used twice is one missing
    // file (preview and practice used to disagree, "6" vs "9", for one event).
    const count = (list) => new Set(list.map(m => m.packId + ':' + m.cueId)).size;
    const absent = count(missingCues.filter(m => !m.tooLong));
    const tooLong = count(missingCues.filter(m => m.tooLong));
    const why = [];
    if (absent) why.push(absent + (absent === 1 ? ' recording isn’t' : ' recordings aren’t') + ' on this phone yet');
    if (tooLong) why.push(tooLongText(tooLong));
    return why.join(', and ') +
        (robot && robot.error
            ? ', and the robot voice didn’t load, so those steps will be spoken aloud instead (screen on only).'
            : ', so the built-in robot voice will read those steps instead.');
}

/** The CSS class for a step style: only a known style, never raw input. */
function styleClass(style) {
    return ACTION_STYLES.includes(style) ? style : 'normal';
}

function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML.replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

async function copyToClipboard(text) {
    try {
        await navigator.clipboard.writeText(text);
        return true;
    } catch {
        // Fallback for HTTP / older browsers / file:// context
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.cssText = 'position:fixed;left:-9999px';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        document.body.removeChild(ta);
        return ok;
    }
}
