// ═══════════════════════════════════════════════════════════════════════════
// INPUT screen logic
// ═══════════════════════════════════════════════════════════════════════════

function friendlyError(msg) {
    if (/incorrect header check|invalid stored block|buffer error/i.test(msg))
        return 'Could not read this event code. It may be corrupted or incomplete.';
    if (/Failed to decode event/i.test(msg))
        return 'Could not read this event code. It may be corrupted or incomplete.';
    if (/Invalid JSON/i.test(msg))
        return 'This doesn\'t look like a valid event. Check the format and try again.';
    if (/^Text format:/i.test(msg))
        return msg; // The parser's own messages name the line to fix
    if (/Invalid event data: missing/i.test(msg))
        return msg; // Already clear
    if (/Empty input/i.test(msg))
        return msg; // Already clear
    if (/clocks jump forward/i.test(msg))
        return msg; // A daylight-saving gap: the message names the zone
    if (/^(Action \d+ has no valid time|startTime is not a valid date)/.test(msg))
        return 'This event is missing a time it needs to play: ' + msg;
    return 'Something went wrong. Check that the event data is complete.';
}

// An event loaded by paste / file / QR / beam / demo lives only in memory, so a
// reload (a discarded iOS tab, the service-worker update reload) would drop the
// person back on the input screen with it gone. Keep the code for this tab.
// Never the password: a locked event is kept as its locked code and asks again.
// Hash links need none of this (the URL carries them); 'demo' means rebuild it.
// The URL's hash is stored with the code: in-app navigation leaves an old
// link's hash in the URL, so a stored code saved under that same hash is newer
// than it and wins on reload, while a different hash means a new link opened.
const LOADED_KEY = 'conductor-loaded-code';
function persistLoadedCode(raw) {
    try {
        sessionStorage.setItem(LOADED_KEY, JSON.stringify({ code: raw, hash: location.hash }));
    } catch (e) { /* file://, private mode, quota */ }
}
function clearLoadedCode() {
    try { sessionStorage.removeItem(LOADED_KEY); } catch (e) {}
}
/** {code, hash} saved for this tab, or null. Only a restore under the same hash. */
function readLoadedCode() {
    try {
        const v = JSON.parse(sessionStorage.getItem(LOADED_KEY));
        return v && typeof v.code === 'string' && v.hash === location.hash ? v : null;
    } catch (e) { return null; }
}

/** The event code in a shared link (all after its #); other text is unchanged. */
function codeFromLink(text) {
    const link = /^\s*(?:https?|file):\/\/[^\s#]*#(\S+)\s*$/i.exec(text);
    return link ? link[1] : text;
}

/**
 * Open pasted or imported text: an event code or link, JSON, or the text
 * format. Says what is wrong on the input screen, or asks for a password.
 * @returns {Promise<boolean>} true once it is on screen
 */
async function loadFromString(input) {
    endPasswordPrompt(); // about a code from before this one
    const trimmed = codeFromLink(input).trim();
    if (!trimmed) {
        $('input-error').textContent = 'Please paste an event code, JSON, or text-format event.';
        return false;
    }
    try {
        return await showDecoded(parseEventInput(trimmed), { reloadAs: trimmed });
    } catch (e) {
        if (e.message === 'ENCRYPTED_EVENT') {
            showPasswordPrompt(e.data, (embedded, code) => {
                showDecoded(embedded, { lockedCode: code, reloadAs: trimmed });
            }, () => {
                $('input-error').textContent = '';
                clearLoadedCode(); // also ends a reload-restore the person backed out of
            });
            return false; // Navigation handled in callback
        }
        $('input-error').textContent = friendlyError(e.message);
        return false;
    }
}

/** Open the event code in this page's own address. Resolves like loadFromString. */
async function loadFromHash() {
    const hash = location.hash.substring(1); // strip '#'
    if (!hash) return false;

    // Encrypted hash — show password prompt, handle async
    if (isEncryptedCode(hash)) {
        showPasswordPrompt(hash, (embedded, code) => {
            showDecoded(embedded, { lockedCode: code });
        }, () => {
            // User cancelled — stay on input screen
        });
        return false; // Navigation handled in callback
    }

    try {
        return await showDecoded(parseEventInput(hash));
    } catch (e) {
        // A broken event link says so; ordinary #anchors stay quiet. (In live
        // or practice the hashchange handler has already asked to stop.)
        if (hash.startsWith('v1_')) {
            endPasswordPrompt();
            if (state.mode !== 'input') transitionTo('input');
            $('input-error').textContent = friendlyError(e.message);
        }
        return false;
    }
}

function rebaseEventToNow(embeddedEvent) {
    const originalStart = new Date(embeddedEvent.startTime).getTime();
    const newStart = Date.now() + 60 * 1000; // 60 seconds from now
    const delta = newStart - originalStart;

    const rebased = structuredClone(embeddedEvent);
    rebased.startTime = new Date(newStart).toISOString();
    rebased.timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;

    // Full Event objects carry endTime (embedded events don't) — shift it too,
    // or the rebased event completes instantly.
    if (rebased.endTime) {
        rebased.endTime = new Date(new Date(embeddedEvent.endTime).getTime() + delta).toISOString();
    }
    // A repeat-until bound is wall-clock too — left alone, it would sit in the
    // past and the restarted loop would stop after one cycle (or never start).
    if (rebased.repeatUntil) {
        rebased.repeatUntil = new Date(new Date(embeddedEvent.repeatUntil).getTime() + delta).toISOString();
    }

    if (rebased.timeline) {
        for (const action of rebased.timeline) {
            if (action.time) {
                action.time = new Date(new Date(action.time).getTime() + delta).toISOString();
            }
            if (action.timeMs != null) {
                action.timeMs += delta;
            }
        }
    }

    return rebased;
}

function createDemoEvent() {
    const now = Date.now();
    const startMs = now + 10 * 1000; // 10 seconds from now
    const startTime = new Date(startMs).toISOString();

    const actions = [
        { offset: 30,  action: 'Get in position',    cue: 'in-position' },
        { offset: 60,  action: 'Freeze',             cue: 'freeze',
          countdownSeconds: [3, 2, 1], hapticPattern: 'triple' },
        { offset: 65,  action: 'Hold your position', cue: 'hold',       noticeOff: true },
        { offset: 120, action: 'Unfreeze',           cue: 'unfreeze' },
        { offset: 150, action: 'Freeze',             cue: 'freeze',
          countdownSeconds: [3, 2, 1], hapticPattern: 'triple' },
        { offset: 155, action: 'Hold your position', cue: 'hold',       noticeOff: true },
        { offset: 180, action: 'Unfreeze',           cue: 'unfreeze' },
        { offset: 190, action: 'Disperse',           cue: 'disperse',   noticeOff: true },
        { offset: 210, action: 'Done',               cue: 'done',       noticeOff: true },
    ];

    const timeline = actions.map(a => createTimelineAction({
        time: new Date(startMs + a.offset * 1000).toISOString(),
        action: a.action,
        hapticPattern: a.hapticPattern || 'double',
        countdownSeconds: a.countdownSeconds || null,
        noticeSeconds: a.noticeOff ? 0 : 10,
        cue: a.cue,
        pack: 'demo-the-stillness',
    }));

    const embedded = {
        title: 'The Stillness',
        description: 'Freeze mob — sudden stillness in a public space. Two freeze cycles with different countdowns. Nothing plays by itself: tap Start Practice to rehearse it now, or Go Live to pocket the phone.',
        startTime: startTime,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        timeline: timeline,
        briefing: {
            role: 'The Stillness — freeze mob',
            exit: 'West side, near the bookstore',
            exitCoords: '45.5235, -122.6780',
            rally: 'Library courtyard, south benches',
            rallyCoords: '45.5248, -122.6760',
            abort: 'Unfreeze. Walk to exit. Normal pace.',
        },
    };

    adoptCode(unsignedCopy(validateLocalEvent(embedded), 'demo'));
}

// ═══════════════════════════════════════════════════════════════════════════
// QR Scanner
// ═══════════════════════════════════════════════════════════════════════════

/** @param {boolean} [toCheck] - explain what is scanned ("Check a code") instead of opening it */
function openQRScanner(toCheck = false) {
    state.scanToCheck = toCheck;
    // Check for camera support
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        $('qr-error').textContent = 'Camera access requires HTTPS or localhost. Cannot scan from file:// URLs.';
        $('qr-overlay').style.display = 'flex';
        trapFocus($('qr-overlay'));
        return;
    }

    $('qr-error').textContent = '';
    $('qr-scan-title').textContent = toCheck ? 'Check a Code' : 'Scan QR Code';
    $('qr-scan-status').textContent = toCheck ? 'Point camera at any QR code. Nothing gets opened.' : 'Point camera at a QR code';
    state.beamDecoder = null;
    $('qr-overlay').style.display = 'flex';
    trapFocus($('qr-overlay'));

    try {
        state.qrScanner = createAppQrScanner(5);
        state.qrScanner.start().catch(err => {
            const msg = err && err.name === 'NotAllowedError'
                ? 'Camera permission denied. Please allow camera access and try again.'
                : err && err.name === 'NotFoundError'
                    ? 'No camera found on this device.'
                    : 'Could not start camera: ' + (err.message || err);
            $('qr-scan-status').textContent = '';
            $('qr-error').textContent = msg;
        });
    } catch (err) {
        $('qr-scan-status').textContent = '';
        $('qr-error').textContent = 'QR scanner not available: ' + (err.message || err);
    }
}

/**
 * Construct the camera QrScanner. maxScansPerSecond is constructor-only, so
 * beam mode rebuilds the scanner at a higher rate instead of adjusting it.
 */
function createAppQrScanner(maxScansPerSecond) {
    const scanner = new QrScanner(
        $('qr-video'),
        result => handleQRResult(result.data),
        {
            returnDetailedScanResult: true,
            preferredCamera: 'environment',
            maxScansPerSecond: maxScansPerSecond,
            onDecodeError: () => {},  // Suppress "no QR found" noise
        }
    );
    // Dark on light first, then light on dark: older copies of this app draw
    // their share codes that way, and by default the scanner misses them
    scanner.setInversionMode('both');
    return scanner;
}

function closeQRScanner() {
    if (state.qrScanner) {
        state.qrScanner.stop();
        state.qrScanner.destroy();
        state.qrScanner = null;
    }
    state.beamDecoder = null;  // abort any in-flight beam transfer cleanly
    state.scanToCheck = false;
    $('qr-overlay').style.display = 'none';
    releaseFocus();
}

// ═══════════════════════════════════════════════════════════════════════════
// Password Prompt (encrypted events)
// ═══════════════════════════════════════════════════════════════════════════

/** Ends the prompt that is up, if any. */
let _endPrompt = null;

/** Take the password question down. An unlock still running comes to nothing. */
function endPasswordPrompt() {
    if (_endPrompt) _endPrompt();
}

/**
 * One prompt at a time: a cancel, a newer prompt or any other code that is
 * opened ends this one, also while it is unlocking.
 * onSuccess(embedded, encryptedData) gets the locked code back with the event:
 * sharing it on sends that same code (see getShareEncoded) instead of a plain
 * one. The password itself is not kept.
 */
function showPasswordPrompt(encryptedData, onSuccess, onCancel) {
    const overlay = $('password-overlay');
    const input = $('pwd-input');
    const error = $('pwd-error');
    const unlock = $('btn-pwd-unlock');
    let ended = false;

    endPasswordPrompt();
    openTurn++; // a code still being checked is older than this one
    _endPrompt = end;
    unlock.disabled = false;
    input.value = '';
    error.textContent = '';
    overlay.style.display = 'flex';
    trapFocus(overlay);
    // Auto-focus after a tick so trapFocus doesn't override
    setTimeout(() => input.focus(), 50);

    function end() {
        ended = true;
        _endPrompt = null;
        overlay.style.display = 'none';
        releaseFocus();
        unlock.removeEventListener('click', tryUnlock);
        $('btn-pwd-cancel').removeEventListener('click', cancel);
        $('btn-pwd-close').removeEventListener('click', cancel);
        input.removeEventListener('keydown', onKeyDown);
    }

    async function tryUnlock() {
        if (unlock.disabled) return; // Enter pressed again while it works
        const password = input.value;
        if (!password) {
            error.textContent = 'Enter a password.';
            input.focus();
            return;
        }
        error.textContent = 'Decrypting...';
        unlock.disabled = true;
        try {
            const embedded = await decodeEventEncrypted(encryptedData, password);
            if (ended) return;
            end();
            onSuccess(embedded, encryptedData);
        } catch (e) {
            if (ended) return;
            error.textContent = e.message === 'Wrong password' ? 'Wrong password — try again.' : e.message;
            input.value = '';
            input.focus();
            unlock.disabled = false;
        }
    }

    function cancel() {
        end();
        if (onCancel) onCancel();
    }

    function onKeyDown(e) {
        if (e.key === 'Enter') { e.preventDefault(); tryUnlock(); }
    }

    unlock.addEventListener('click', tryUnlock);
    $('btn-pwd-cancel').addEventListener('click', cancel);
    $('btn-pwd-close').addEventListener('click', cancel);
    input.addEventListener('keydown', onKeyDown);
}

// ═══════════════════════════════════════════════════════════════════════════
// QR Beam receiver (pack transfer over animated QR — accumulate mode)
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Feed one scanned beam frame to the decoder, driving the scan overlay's
 * status line. First frame flips the scanner into accumulate mode.
 */
function handleBeamFrame(data) {
    if (!state.beamDecoder) {
        state.beamDecoder = createBeamDecoder();
        $('qr-scan-title').textContent = 'Receiving…';
        $('qr-scan-status').textContent = 'Receiving…';
        // Rebuild the scanner at a higher scan rate — frames arrive at 5-10
        // fps and every miss costs another frame; 5 scans/s can't keep up.
        if (state.qrScanner) {
            try {
                state.qrScanner.stop();
                state.qrScanner.destroy();
            } catch (e) { /* already stopped */ }
            state.qrScanner = null;
            try {
                state.qrScanner = createAppQrScanner(15);
                state.qrScanner.start().catch(() => {});
            } catch (e) { /* scanner gone — decoder still accepts frames */ }
        }
    }

    // Nothing may throw out of here: the scanner stops for good if it does.
    try {
        takeBeamFrame(data);
    } catch (e) {
        restartBeamReceive(e);
    }
}

function restartBeamReceive(err) {
    if (err) console.warn('Beam receive failed:', err);
    $('qr-scan-status').textContent = 'Transfer failed — restarting. Keep the camera steady.';
    state.beamDecoder = createBeamDecoder();
}

function takeBeamFrame(data) {
    const r = state.beamDecoder.addFrame(data);

    if (r.status === 'accepted' || r.status === 'duplicate') {
        const pct = Math.floor(r.ratio * 100);
        const filled = Math.round(r.ratio * 10);
        const bar = '▓'.repeat(filled) + '░'.repeat(10 - filled);
        $('qr-scan-status').textContent =
            'Receiving… ' + bar + ' ' + r.decoded + '/' + r.k + ' blocks (' + pct + '%)';
    } else if (r.status === 'rejected' && r.reason === 'mixed-payload') {
        $('qr-scan-status').textContent = 'Seeing two transfers — point at ONE phone’s screen';
    } else if (r.reason === 'too-large') {
        // Not restarted: the same transfer would only fail again
        $('qr-scan-status').textContent =
            'This transfer is too big for this app version. To receive another, close this and scan again.';
    } else if (r.status === 'error') {
        // Terminal decoder state (corrupted reassembly) — start over, keep scanning
        restartBeamReceive();
    } else if (r.status === 'complete') {
        finishBeamReceive().catch(restartBeamReceive);
    }
    // other rejects (bad-header etc.): stray frame noise — keep the status as is
}

/** Transfer complete: hand the payload to the right import pipeline. */
async function finishBeamReceive() {
    const payload = state.beamDecoder ? state.beamDecoder.getPayload() : null;
    if (!payload) return;

    if (payload.type === 'event') {
        // Beamed event: the payload IS the shareable code string (v1_/v1e_/v1f_).
        // Reuse the normal QR event-load path so encrypted events prompt for a
        // password and everything lands on Preview.
        state.beamDecoder = null;
        $('qr-scan-title').textContent = 'Scan QR Code';
        const code = new TextDecoder().decode(payload.bytes);
        handleQRResult(code);
        return;
    }

    if (payload.type !== 'pack') {
        // Unknown future payload type — sender is on a newer build than us
        $('qr-scan-status').textContent =
            'Received a transfer this version can’t open — ask the sender to update their Conductor.';
        state.beamDecoder = null;
        $('qr-scan-title').textContent = 'Scan QR Code';
        return;
    }

    closeQRScanner();
    // Land on the pack manager first so the import status is visible there
    transitionTo('packs');
    const file = new File([payload.bytes], 'beamed-pack.zip', { type: 'application/zip' });
    await importPackFromFile(file);
}

function handleQRResult(data) {
    if (state.scanToCheck) {
        closeQRScanner();
        showCheckResult(data);
        return;
    }

    // Beam frames are raw "CB1:" strings, never URLs — check before URL parsing
    if (isBeamFrame(data)) {
        handleBeamFrame(data);
        return;
    }

    const code = codeFromLink(data);

    // Encrypted event — close scanner, show password prompt
    if (isEncryptedCode(code)) {
        closeQRScanner();
        showPasswordPrompt(code, (embedded, lockedCode) => {
            showDecoded(embedded, { lockedCode, reloadAs: code });
        }, () => {
            // User cancelled — stay on input screen
        });
        return;
    }

    try {
        const embedded = parseEventInput(code);
        closeQRScanner();
        showDecoded(embedded, { reloadAs: code });
    } catch {
        // Mid-beam, a stray non-beam QR shouldn't clobber the progress line
        if (state.beamDecoder) return;
        // Not a valid Conductor event — show error briefly, keep scanning
        $('qr-scan-status').textContent = 'Not a Conductor event — keep scanning';
        setTimeout(() => {
            if ($('qr-overlay').style.display !== 'none') {
                $('qr-scan-status').textContent = 'Point camera at a QR code';
            }
        }, 2000);
    }
}

// ═══════════════════════════════════════════════════════════════════════════
// BRIEFING panel
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Render briefing info into a container.
 * @param {Object|null} briefing - Briefing data object
 * @param {string} containerId - ID of the container element
 * @param {boolean} collapsible - If true, container is a <details> element
 */
function renderBriefing(briefing, containerId, collapsible) {
    const container = $(containerId);
    if (!container) return;

    // Nothing of the event before this one may stay behind
    const panel = collapsible ? container.querySelector('.briefing-panel') : container;
    panel.textContent = '';
    if (collapsible) container.querySelector('summary').textContent = 'Briefing';
    if (!briefing || !Object.values(briefing).some(Boolean)) {
        container.style.display = 'none';
        return;
    }

    let html = '<dl>';

    if (briefing.role) {
        html += '<dt>Role</dt><dd class="briefing-role">' + escapeHtml(briefing.role) + '</dd>';
    }
    if (briefing.event) {
        html += '<dt>Event</dt><dd>' + escapeHtml(briefing.event) + '</dd>';
    }
    if (briefing.exit) {
        html += '<dt>Exit</dt><dd>' + escapeHtml(briefing.exit) +
            briefingNavHtml(briefing.exitCoords, briefing.exit) + '</dd>';
    }
    if (briefing.rally) {
        html += '<dt>Rally</dt><dd>' + escapeHtml(briefing.rally) +
            briefingNavHtml(briefing.rallyCoords, briefing.rally) + '</dd>';
    }
    if (briefing.abort) {
        html += '<dt>Abort</dt><dd>' + escapeHtml(briefing.abort) + '</dd>';
    }
    if (briefing.notes) {
        html += '<dt>Notes</dt><dd>' + escapeHtml(briefing.notes) + '</dd>';
    }

    html += '</dl>';
    panel.innerHTML = html;

    // Wire up navigation buttons via event delegation (avoids inline onclick injection)
    panel.querySelectorAll('.briefing-nav-btn[data-coords]').forEach(btn => {
        btn.addEventListener('click', () => {
            openNavigation(btn.dataset.coords, btn.dataset.label);
        });
    });

    // Update summary text for collapsible
    if (collapsible && briefing.role) {
        container.querySelector('summary').textContent = 'Briefing — ' + briefing.role;
    }

    container.style.display = '';
}

/**
 * Parse "LAT, LNG" in plain decimal degrees. Event data is untrusted, so
 * anything else (missing part, exponent or hex notation, out of range) is
 * rejected and the Navigate button is not offered.
 * @param {*} str
 * @returns {{lat: number, lng: number}|null}
 */
function parseCoordPair(str) {
    if (typeof str !== 'string') return null;
    const parts = str.split(',').map(s => s.trim());
    if (parts.length !== 2) return null;
    const decimal = /^[+-]?\d{1,3}(\.\d+)?$/;
    if (!decimal.test(parts[0]) || !decimal.test(parts[1])) return null;
    const lat = Number(parts[0]), lng = Number(parts[1]);
    if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
    return { lat, lng };
}

/**
 * Navigate button plus the coordinates it will open, shown as text so the
 * destination is never hidden. Invalid coordinates get a note and no button.
 * @param {*} coordsStr
 * @param {string} label
 * @returns {string} HTML
 */
function briefingNavHtml(coordsStr, label) {
    if (!coordsStr) return '';
    const c = parseCoordPair(coordsStr);
    if (!c) return ' <span class="briefing-coords">Map link unavailable: coordinates are not valid.</span>';
    return ' <button class="briefing-nav-btn" data-coords="' + c.lat + ',' + c.lng +
        '" data-label="' + escapeHtml(label) + '">Navigate</button>' +
        ' <span class="briefing-coords">' + c.lat + ', ' + c.lng + '</span>';
}

/**
 * Open navigation to coordinates using platform-appropriate URL.
 * @param {string} coordsStr - "LAT, LNG" string
 * @param {string} label - Destination label
 */
function openNavigation(coordsStr, label) {
    const c = parseCoordPair(coordsStr);
    if (!c) return;
    const lat = String(c.lat), lng = String(c.lng);
    const encodedLabel = encodeURIComponent(label);

    const ua = navigator.userAgent;
    let url;
    if (/android/i.test(ua)) {
        // Android: geo URI triggers OS app chooser
        url = 'geo:' + lat + ',' + lng + '?q=' + lat + ',' + lng + '(' + encodedLabel + ')';
    } else if (/iPad|iPhone|iPod/.test(ua)) {
        // iOS: Apple Maps walking directions
        url = 'maps://?daddr=' + lat + ',' + lng + '&dirflg=w';
    } else {
        // Fallback: Google Maps web with walking directions
        url = 'https://www.google.com/maps/dir/?api=1&destination=' + lat + ',' + lng + '&travelmode=walking';
    }
    window.open(url, '_blank');
}
