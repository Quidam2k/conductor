// ═══════════════════════════════════════════════════════════════════════════
// PREVIEW screen logic
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Every phone cues off its own clock — nothing syncs them — so a phone set
 * by hand can be minutes off and act at the wrong moment. When online,
 * compare against the server's Date header (1 s resolution; a HEAD request
 * bypasses the service worker) and warn on a clear disagreement. Once per load.
 */
const CLOCK_SKEW_WARN_SEC = 5;
let _clockChecked = false;
async function checkClockSkew() {
    if (_clockChecked || !/^https?:$/.test(location.protocol) || !navigator.onLine) return;
    _clockChecked = true;
    try {
        const t0 = Date.now();
        const resp = await fetch(location.pathname + '?clock=' + t0, { method: 'HEAD', cache: 'no-store' });
        const t1 = Date.now();
        const server = Date.parse(resp.headers.get('Date') || '');
        if (isNaN(server)) return;
        // The header truncates to the second, so the true server time is ~+0.5 s.
        const skewSec = Math.round(((t0 + t1) / 2 - (server + 500)) / 1000);
        state.clockSkewSec = skewSec;
        if (Math.abs(skewSec) < CLOCK_SKEW_WARN_SEC) return;
        const n = Math.abs(skewSec);
        const amount = n >= 120 ? Math.round(n / 60) + ' minutes' : n + ' seconds';
        showBanner('preview-clock-banner', 'This phone’s clock is about ' + amount +
            (skewSec > 0 ? ' fast' : ' slow') + '. Everyone’s cues follow their own phone’s clock — ' +
            'turn on automatic date & time in Settings to stay in sync.', 'warning');
    } catch (e) { /* offline or blocked — no warning beats a wrong one */ }
}

/** Empty the whole preview, so no word of an earlier event can stay on it. */
function clearPreview() {
    for (const id of ['code-status', 'preview-title', 'preview-desc', 'preview-start', 'preview-count', 'preview-duration',
        'preview-briefing', 'preview-summary', 'preview-actions', 'preview-words-note', 'preview-pack-hint']) $(id).textContent = '';
    for (const id of ['code-status', 'preview-calls-itself', 'preview-briefing', 'preview-pack-hint']) $(id).style.display = 'none';
    for (const id of ['preview-banner', 'preview-parse-banner']) hideBanner(id);
}

/** Practice and Go Live, only for an event that is on screen in full. */
function allowPlaying(on) {
    for (const id of ['btn-start-practice', 'btn-go-live']) $(id).disabled = !on;
}

function previewFailed(e) {
    console.error('Preview failed:', e);
    clearPreview();
    allowPlaying(false);
    showBanner('preview-banner', 'This event can’t be shown, so it can’t be played here either. Ask for a new copy of it.', 'warning');
}

function renderPreview() {
    const evt = state.event;
    if (!evt) return;
    checkClockSkew();

    clearPreview();
    try {
        drawPreview(evt);
        allowPlaying(true);
    } catch (e) {
        previewFailed(e);
        return;
    }
    renderStepsAgain(evt).catch((e) => { if (state.event === evt) previewFailed(e); });

    // Pack hint: check for missing packs
    renderPackHint(evt);

    // Warn about unresolvable cues before the user commits to practice/live.
    updatePreviewCueBanner(evt);
}

function drawPreview(evt) {
    renderCodeStatus();
    $('preview-title').textContent = plainLabel(evt.title);
    $('preview-desc').textContent = evt.description || '';
    $('preview-start').textContent = startDisplay(evt);
    $('preview-count').textContent = evt.timeline.length + ' actions';

    // Duration
    if (evt.timeline.length > 0) {
        const sorted = [...evt.timeline].sort((a, b) =>
            (a.timeMs ?? new Date(a.time).getTime()) - (b.timeMs ?? new Date(b.time).getTime())
        );
        const firstMs = sorted[0].timeMs ?? new Date(sorted[0].time).getTime();
        const lastMs = sorted[sorted.length - 1].timeMs ?? new Date(sorted[sorted.length - 1].time).getTime();
        const durationSec = Math.round((lastMs - firstMs) / 1000);
        const mins = Math.floor(durationSec / 60);
        const secs = durationSec % 60;
        $('preview-duration').textContent = mins > 0
            ? `${mins}m ${secs}s`
            : `${secs}s`;
    } else {
        $('preview-duration').textContent = '0s';
    }

    drawSteps(evt, () => false);

    // Briefing panel
    renderBriefing(evt.briefing, 'preview-briefing', false);

    // Repeats cut off at the cue cap: say when, instead of stopping silently.
    const run = expandRepeats(evt);
    renderParseWarnings(evt.parseWarnings, run.repeatTruncated
        ? 'Repeats stop at ' + new Date(run.endTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
            + ', the limit for this event.'
        : null);
}

/**
 * Manifest-level cue availability check for the preview screen - cheap
 * (no audio decode), so it can run on every preview render. Practice/live
 * do the authoritative buffer-level check in preloadEventPacks.
 */
async function updatePreviewCueBanner(evt) {
    hideBanner('preview-banner');
    const packCues = new Map();
    for (const action of evt.timeline) {
        if (action.pack && action.cue) {
            if (!packCues.has(action.pack)) packCues.set(action.pack, new Set());
            packCues.get(action.pack).add(action.cue);
        }
    }
    if (packCues.size === 0) return;
    const missing = [];
    for (const [packId, cues] of packCues) {
        let listed;
        try {
            listed = new Set(await packManager.getCueList(packId));
        } catch (e) {
            listed = new Set();
        }
        for (const cueId of cues) {
            if (!listed.has(cueId)) missing.push({ packId, cueId });
        }
    }
    if (state.event !== evt) return; // event changed during the await
    const line = missingCueBannerText(missing);
    if (line) showBanner('preview-banner', line, 'warning');
}

// Our own demo packs ship beside the app (docs/packs/), so they can be fetched one-tap.
function isHostedDemoPack(packId) {
    return /^demo-[a-z0-9-]+$/.test(packId) && /^https?:$/.test(location.protocol);
}

async function renderPackHint(evt) {
    const hintEl = $('preview-pack-hint');
    hintEl.style.display = 'none';
    hintEl.innerHTML = '';

    const packIds = new Set();
    for (const action of evt.timeline) {
        if (action.pack) packIds.add(action.pack);
    }
    if (packIds.size === 0) return;

    const missing = [];
    const stale = []; // installed demo packs that lack cues this event uses
    for (const packId of packIds) {
        const has = await packManager.hasPack(packId);
        if (!has) { missing.push(packId); continue; }
        if (isHostedDemoPack(packId)) {
            try {
                const listed = new Set(await packManager.getCueList(packId));
                const needs = evt.timeline.some(a => a.pack === packId && a.cue && !listed.has(a.cue));
                if (needs) stale.push(packId);
            } catch (e) { /* hint only */ }
        }
    }
    if (missing.length === 0 && stale.length === 0) return;

    // Check if any installed pack has a URL matching a missing ID
    const allPacks = await packManager.listPacks();
    if (state.event !== evt) return; // another event was opened during the waits
    const urlMap = new Map();
    for (const m of allPacks) {
        if (m.url) urlMap.set(m.id, m.url);
    }

    let html = '';
    for (const packId of stale) {
        html += `The voices installed on this phone are out of date for this event. ` +
            `<button type="button" class="btn-outline btn-small" data-install-pack="${escapeHtml(packId)}">Update voices</button><br>`;
    }
    for (const packId of missing) {
        const urlForPack = urlMap.get(packId);
        // Our own demo packs ship beside the app — offer them in one tap, so a
        // first-timer's demo gets real recorded voices that work in a pocket.
        if (isHostedDemoPack(packId)) {
            html += `This event has recorded voices that keep playing with the screen locked. ` +
                `<button type="button" class="btn-outline btn-small" data-install-pack="${escapeHtml(packId)}">Install voices</button><br>`;
            continue;
        }
        html += `This event uses pack: <strong>${escapeHtml(packId)}</strong>. It works fine without it — packs add higher-quality audio.`;
        if (urlForPack) {
            if (/^https?:\/\//i.test(urlForPack)) {
                html += ` <a href="${escapeHtml(urlForPack)}" target="_blank" rel="noopener">Get pack</a>`;
            } else {
                html += ` (${escapeHtml(urlForPack)})`;
            }
        }
        html += '<br>';
    }
    hintEl.innerHTML = html;
    hintEl.style.display = '';
    for (const btn of hintEl.querySelectorAll('[data-install-pack]')) {
        btn.addEventListener('click', () => installHostedPack(btn, btn.dataset.installPack));
    }
}

/** Fetch a demo pack from beside the app (docs/packs/) and install it. */
async function installHostedPack(btn, packId) {
    btn.disabled = true;
    btn.textContent = 'Installing…';
    try {
        const resp = await fetch('packs/' + encodeURIComponent(packId) + '.zip', { cache: 'no-cache' });
        if (!resp.ok) throw new Error('HTTP ' + resp.status);
        const buf = await resp.arrayBuffer();
        // Check the zip is the pack this button names before storing anything.
        const peek = await packManager.peekManifest(buf);
        if (!peek || peek.id !== packId) {
            btn.disabled = false;
            btn.textContent = peek ? 'That download is a different pack' : 'Not a valid pack';
            return;
        }
        const { manifest } = await packManager.importPackWithValidation(buf);
        await packManager.ensurePackLoaded(manifest.id);
        hideBanner('preview-banner');
        renderPreview(); // re-runs the pack hint + missing-cue check
    } catch (e) {
        btn.disabled = false;
        btn.textContent = 'Couldn’t download — try again';
    }
}

// ═══════════════════════════════════════════════════════════════════════════
// Info banners (dismissible warnings on practice/live screens)
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Gold notice on the preview for a pasted text event: lines the parser did
 * not understand, then its other warnings (a fixed-offset zone, Repeat: 1,
 * a bracket kept as text). Nothing to say hides it.
 */
function renderParseWarnings(pw, extraNote) {
    const skipped = (pw && pw.skipped) || [];
    const notes = [...((pw && pw.notes) || []), ...(extraNote ? [extraNote] : [])];
    if (skipped.length === 0 && notes.length === 0) {
        hideBanner('preview-parse-banner');
        return;
    }
    const lines = [];
    if (skipped.length > 0) {
        lines.push(skipped.length + (skipped.length === 1 ? ' line' : ' lines') +
            ' not understood: "' + skipped[0] + '"' + (skipped.length > 1 ? ' …' : ''));
    }
    lines.push(...notes.slice(0, 3));
    if (notes.length > 3) lines.push('…and ' + (notes.length - 3) + ' more.');
    showBanner('preview-parse-banner', lines.join('\n'), 'warning');
}

function showBanner(id, text, variant) {
    const el = $(id);
    el.querySelector('span').textContent = text;
    el.className = 'info-banner ' + (variant || 'info');
    el.style.display = 'flex';
}
function hideBanner(id) { $(id).style.display = 'none'; }

// Start time with its zone label ("7:00 PM EDT"); when the event's zone is not
// this phone's, also show the phone-local moment so "7:00 PM" is never ambiguous.
// A zone this browser cannot read (an old shared link) degrades to a UTC time
// with the label shown, so the rest of the preview still draws.
function startDisplay(evt) {
    try {
        const shown = utcToLocalDisplay(evt.startTime, evt.timezone);
        const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
        if (!evt.timezone || evt.timezone === here) return shown;
        return shown + ' — your time: ' + utcToLocalDisplay(evt.startTime, here);
    } catch (e) {
        try {
            return new Date(evt.startTime).toISOString() + ' (' + evt.timezone + ')';
        } catch (e2) {
            return String(evt.startTime) + ' (' + evt.timezone + ')';
        }
    }
}

// Pocket-readiness note on the live screen. The baked note is orientation, so
// it shows once per device (localStorage). The fallback warning is a per-run
// status — this run's screen must stay on — so it shows every time.
function showPocketBanner() {
    if (state.bakedActive && noVoiceText()) {
        showBanner('live-pocket-banner', noVoiceText(), 'warning');
    } else if (state.bakedActive) {
        const key = 'conductor-pocket-banner-baked';
        let seen = false;
        try {
            seen = !!localStorage.getItem(key);
            if (!seen) localStorage.setItem(key, '1');
        } catch (e) { /* private mode etc. — just show it */ }
        if (seen) { hideBanner('live-pocket-banner'); return; }
        showBanner('live-pocket-banner',
            (state.audioDebug && state.audioDebug.robot && state.audioDebug.robot.error)
                ? 'Pocket-ready: beeps & recordings keep playing with the screen off. The robot voice didn’t load, so typed cues need the screen on.'
                : 'Pocket-ready: beeps, recordings and the robot voice keep playing with the screen off.',
            'info');
    } else {
        showBanner('live-pocket-banner', bakeSkippedTooLong() ? POCKET_OFF_TEXT
            : 'Keep your screen on — this browser can’t pre-render audio for locked playback.',
            'warning');
    }
}

// ═══════════════════════════════════════════════════════════════════════════
// PREFLIGHT — "Session Ready?" gate (Phase D)
// ─────────────────────────────────────────────────────────────────────────
// Automates the manual pre-session checks that have bitten real sessions:
// stale cached build, missing voice pack, wrong-zone/wrong-day time, and the
// pathological too-early bake. Shown as a full card before entering Live; a
// lighter version+coverage line rides the Practice screen. Advisory by design:
// every row warns but still lets the user proceed, because the app is built to
// degrade to spoken audio. (Too-early is handled before the card: Live opens
// 20 min before the first cue, LIVE_OPENS_BEFORE_MS. A long event may still
// bake a big file — that's a warning, not a block, or it could never go live.)
// ═══════════════════════════════════════════════════════════════════════════

const BAKE_SOFT_WARN_SEC = 30 * 60;     // > this → warn on bake size (matches audioBake)
const BAKE_BYTES_PER_SEC = 24000 * 2;   // 24 kHz mono 16-bit → 48 KB/s resident (render peak ~4×)

const PF_ICON = { ok: '✓', warn: '⚠', blocker: '✗' };

// Estimate bake length + resident WAV size without preloading buffers. The
// bake runs from its anchor (now when live, the virtual start in practice) to
// the last cue, so that span dominates the size; pack-voice tails add seconds.
function estimateBake(evt, fromMs = Date.now()) {
    let lastMs = 0;
    for (const a of evt.timeline) {
        const t = a.timeMs ?? new Date(a.time).getTime();
        if (t > lastMs) lastMs = t;
    }
    const sec = Math.max(0, (lastMs - fromMs) / 1000);
    return { sec, mb: (sec * BAKE_BYTES_PER_SEC) / (1024 * 1024) };
}

// Past the pocket threshold (POCKET_MAX_SPAN_MS) the bake is skipped: no
// memory spike and no half-working lock screen. The run is screen-on only.
const POCKET_OFF_TEXT = 'Pocket audio is off for this event: it is longer than '
    + Math.round(POCKET_MAX_SPAN_MS / 60000) + ' minutes. Your phone will need its screen on.';
const bakeTooLong = (evt, fromMs) => estimateBake(evt, fromMs).sec * 1000 > POCKET_MAX_SPAN_MS;
const bakeSkippedTooLong = () => !!(state.audioDebug && state.audioDebug.bake
    && state.audioDebug.bake.reason === 'too-long');

function humanizeMinutes(mins) {
    const m = Math.max(0, Math.round(mins));
    if (m < 60) return m + ' min';
    const h = Math.floor(m / 60), mm = m % 60;
    return mm ? h + ' hr ' + mm + ' min' : h + ' hr';
}

/** When the event really begins: at its start time, or with a step before that. */
function beginsAtMs(evt) {
    return evt.timeline.reduce((first, a) => Math.min(first, a.timeMs ?? new Date(a.time).getTime()),
        new Date(evt.startTime).getTime());
}

// When the event begins, in the DEVICE's own zone (+ tz abbreviation) so a
// wrong-zone or wrong-day event is caught by eye. Times are stored absolute
// (UTC), so this is always the true local moment regardless of evt.timezone.
function formatLocalStart(evt) {
    const startMs = beginsAtMs(evt);
    const deltaMin = (startMs - Date.now()) / 60000;
    const timeStr = new Date(startMs).toLocaleString('en-US', {
        weekday: 'short', month: 'short', day: 'numeric',
        hour: 'numeric', minute: '2-digit', hour12: true, timeZoneName: 'short',
    });
    return { deltaMin, timeStr };
}

// Load referenced packs (idempotent/cached — enterLive's later preload is then
// a no-op) and count how many trigger cues actually resolve.
async function collectCueCoverage(evt) {
    await packManager.loadEventPacks(evt.timeline);
    // Distinct recordings, not steps — matches the preview's missing-recording note.
    const keys = new Set();
    for (const a of evt.timeline) if (a.pack && a.cue) keys.add(a.pack + '\n' + a.cue);
    let ready = 0, tooLong = 0;
    for (const k of keys) {
        const [pack, cue] = k.split('\n');
        if (packManager.hasCue(pack, cue)) ready++;
        else if (packManager.isCueTooLong(pack, cue)) tooLong++;
    }
    return { total: keys.size, ready, missing: keys.size - ready, tooLong };
}

/**
 * Run the six checks and return their rows. Each row is
 * { status:'ok'|'warn', label, detail }. Advisory only: nothing blocks.
 */
async function runPreflight(evt) {
    const rows = [];
    const version = ($('app-version') && $('app-version').textContent) || '?';

    // 1. Build version — warn if a newer SW is waiting.
    if (state.swUpdateWaiting) {
        rows.push({ status: 'warn', label: 'Build ' + version + ' — update ready',
            detail: 'A newer version has downloaded. Leave this screen, refresh the page, and re-check the build before the session.' });
    } else {
        rows.push({ status: 'ok', label: 'Build ' + version,
            detail: 'The newest version this phone has downloaded.' });
    }

    // 2. Local start time in the device's own zone.
    const ls = formatLocalStart(evt);
    if (ls.deltaMin > 0) {
        rows.push({ status: 'ok', label: ls.deltaMin < 1 ? 'Starts in under a minute' : 'Starts in ' + humanizeMinutes(ls.deltaMin),
            detail: ls.timeStr + ' by this phone’s clock.' });
    } else {
        rows.push({ status: 'warn', label: 'Already started ' + humanizeMinutes(-ls.deltaMin) + ' ago',
            detail: ls.timeStr + ' — you would join in progress.' });
    }

    // 2b. Phone clock vs the server (checkClockSkew, run on the preview screen).
    if (state.clockSkewSec != null) {
        const off = Math.abs(state.clockSkewSec);
        if (off >= CLOCK_SKEW_WARN_SEC) {
            rows.push({ status: 'warn', label: 'Phone clock is ' + off + ' s ' + (state.clockSkewSec > 0 ? 'fast' : 'slow'),
                detail: 'Cues follow this phone’s clock. Turn on automatic date & time to stay in step with everyone else.' });
        } else {
            rows.push({ status: 'ok', label: 'Phone clock in sync',
                detail: 'Within a few seconds of the server’s time.' });
        }
    }

    // 3. Pack cue coverage.
    const cov = await collectCueCoverage(evt);
    const robotReady = robotVoice.isAvailable();
    if (cov.total === 0) {
        rows.push({ status: 'ok', label: 'No recorded cues',
            detail: robotReady ? 'The built-in robot voice reads every step.'
                : 'Steps are read by the phone’s own voice, which needs the screen on.' });
    } else if (cov.missing === 0) {
        rows.push({ status: 'ok', label: 'All ' + cov.total + ' recordings installed',
            detail: 'Every step has its recorded audio.' });
    } else {
        const absent = cov.missing - cov.tooLong;
        rows.push({ status: 'warn', label: cov.missing + ' of ' + cov.total + ' recordings ' + (absent ? 'missing' : 'too long'),
            detail: (cov.tooLong ? tooLongText(cov.tooLong) + '. ' : '') + (robotReady ? 'The built-in robot voice will read those steps instead.'
                : 'Those steps will be spoken aloud instead, which needs the screen on.')
                + (absent ? ' For the recorded voices, install the voice pack first (Back, then Install voices or Import).' : '')
                + (absent && navigator.standalone ? ' This Home Screen app keeps its own voices, separate from Safari — install them here too.' : '') });
    }

    // 4. Bake-size estimate, over the expanded run Live will bake.
    const est = estimateBake(expandRepeats(evt));
    const tooLong = est.sec * 1000 > POCKET_MAX_SPAN_MS;
    if (!canBake()) {
        rows.push({ status: 'warn', label: 'Screen-on audio only',
            detail: "This browser can't pre-render audio for a locked screen." });
    } else if (tooLong) {
        rows.push({ status: 'warn', label: 'Pocket audio off', detail: POCKET_OFF_TEXT });
    } else if (est.sec > BAKE_SOFT_WARN_SEC) {
        rows.push({ status: 'warn', label: 'Large audio file (~' + est.mb.toFixed(0) + ' MB)',
            detail: 'This event runs ' + humanizeMinutes(est.sec / 60) + ', so the phone prepares a big audio file. Older phones may take a moment; plug in if you can.' });
    } else {
        rows.push({ status: 'ok', label: 'Pocket audio: ~' + Math.max(1, Math.round(est.mb)) + ' MB to prepare',
            detail: 'Beeps, recordings and the robot voice are built into one track that keeps playing with the screen locked.' });
    }

    // 5. Audio unlock — showPreflight already resumed the context in-gesture.
    const ctx = packManager.getAudioContext && packManager.getAudioContext();
    if (ctx && ctx.state === 'running') {
        rows.push({ status: 'ok', label: 'Audio unlocked', detail: 'Sound is ready on this device.' });
    } else {
        rows.push({ status: 'warn', label: 'Audio not yet unlocked',
            detail: 'Tap Enter Live to unlock sound — some browsers need the extra tap.' });
    }

    // 6. Pocket readiness.
    // Missing recordings no longer cost pocket audio: the robot voice reads
    // those steps and is baked into the same track.
    // The bake itself runs when Live opens, so this row is a forecast.
    if (canBake() && !tooLong && (robotReady || cov.missing === 0)) {
        rows.push({ status: 'ok', label: 'Pocket-ready',
            detail: 'You should be able to lock the screen. This will be checked when Live opens.'
                + (cov.missing ? ' Steps without a recording use the robot voice.' : '') });
    } else {
        rows.push({ status: 'warn', label: 'Keep screen on',
            detail: 'Locked-screen audio is not available for this run.' });
    }

    return rows;
}

let preflightRun = 0;

/**
 * Open the full preflight card before entering Live. onConfirm runs only if the
 * user taps "Enter Live" (a fresh gesture that lets enterLive re-unlock audio).
 * The opening gesture already unlocked audio here for the check-5 readout.
 */
function showPreflight(evt, onConfirm) {
    const run = ++preflightRun;
    const overlay = $('preflight-overlay');
    const checkingEl = $('preflight-checking');
    const rowsEl = $('preflight-rows');
    const goBtn = $('btn-preflight-go');
    const footer = $('preflight-footer');

    checkingEl.style.display = '';
    rowsEl.style.display = 'none';
    rowsEl.innerHTML = '';
    goBtn.disabled = true;
    goBtn.textContent = 'Enter Live';
    footer.textContent = '';
    overlay.style.display = 'flex';
    trapFocus(overlay);

    // Unlock audio inside this opening gesture: powers the check-5 readout and
    // primes the context before enterLive.
    unlockSharedAudio();
    if (canBake()) { try { unlockBakedTrack(); } catch (e) { /* best-effort */ } }

    function close() { overlay.style.display = 'none'; releaseFocus(); cleanup(); }
    function confirm() { if (goBtn.disabled) return; close(); onConfirm(); }
    function cancel() { close(); }
    function cleanup() {
        goBtn.removeEventListener('click', confirm);
        $('btn-preflight-cancel').removeEventListener('click', cancel);
        $('btn-preflight-close').removeEventListener('click', cancel);
    }
    cleanup();
    goBtn.addEventListener('click', confirm);
    $('btn-preflight-cancel').addEventListener('click', cancel);
    $('btn-preflight-close').addEventListener('click', cancel);

    runPreflight(evt).then(rows => {
        // Backed out mid-check, perhaps into the card of another event
        if (run !== preflightRun || overlay.style.display === 'none') return;
        checkingEl.style.display = 'none';
        rowsEl.style.display = '';
        rowsEl.innerHTML = rows.map(r =>
            '<div class="preflight-row ' + r.status + '">' +
            '<span class="pf-icon" aria-hidden="true">' + PF_ICON[r.status] + '</span>' +
            '<span class="pf-text"><span class="pf-label">' + escapeHtml(r.label) + '</span>' +
            '<span class="pf-detail">' + escapeHtml(r.detail) + '</span></span></div>'
        ).join('');
        footer.textContent = 'build ' + version() + ' · No telemetry · No tracking';
        goBtn.disabled = false;
        trapFocus(overlay); // re-trap so the now-enabled button joins the order
    });

    function version() { return ($('app-version') && $('app-version').textContent) || '?'; }
}

/**
 * The lighter Practice-screen line: build + cue coverage only. Practice IS the
 * natural "verify cues" step, so it gets a one-liner, not the blocking card.
 * Uses the coverage already computed by enterPractice's preloadEventPacks.
 */
function updatePracticePreflightLine(evt, audioDbg) {
    const el = $('practice-preflight-line');
    if (!el) return;
    const version = ($('app-version') && $('app-version').textContent) || '?';
    const parts = [];
    if (state.swUpdateWaiting) {
        parts.push('<span class="pf-warn">Build ' + version + ' — update ready, refresh before the session</span>');
    } else {
        parts.push('Build ' + version);
    }
    let total = 0;
    for (const a of evt.timeline) if (a.pack && a.cue) total++;
    const missing = (audioDbg && audioDbg.missingCues) ? audioDbg.missingCues.length : 0;
    if (total === 0) {
        parts.push('spoken audio');
    } else if (missing === 0) {
        parts.push(total + '/' + total + ' cues ready');
    } else {
        parts.push('<span class="pf-warn">' + (total - missing) + '/' + total + ' cues ready — ' + missing + ' will speak</span>');
    }
    el.innerHTML = parts.join(' · ');
}
