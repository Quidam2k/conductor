// ═══════════════════════════════════════════════════════════════════════════
// EDITOR — Review & Share (Step 3)
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Base URL for links we hand to other people. From a downloaded file:// copy,
 * location.origin is "null" and the path is the sender's disk — useless to a
 * recipient — so point at the public mirror instead.
 * @returns {string}
 */
function shareBaseUrl() {
    if (location.protocol === 'file:') return 'https://quidam2k.github.io/conductor/';
    return location.origin + location.pathname;
}

// localDateTimeToUTC() lives in js/eventEncoder.js (shared with the text parser).

/**
 * Guard the timeline before it leaves the editor. Two problems can be authored
 * on Step 2 that the runtime assumes away: out-of-order offsets (grouping and
 * countdown-beep fitting both assume a sorted timeline) and cues stacked at the
 * same instant. This auto-SORTS (fixing out-of-order outright) and reports any
 * near-zero gaps so the author can be warned — never blocked; rapid intended
 * bursts are handled fine downstream.
 * @returns {{reSorted: boolean, closePairs: Array<[Object,Object,number]>}}
 */
const TIMING_CLOSE_GAP_SEC = 0.3;
function validateEditorTiming() {
    const acts = state.editor.actions;
    let reSorted = false;
    for (let i = 1; i < acts.length; i++) {
        if (acts[i].offsetSeconds < acts[i - 1].offsetSeconds) { reSorted = true; break; }
    }
    if (reSorted) acts.sort((a, b) => a.offsetSeconds - b.offsetSeconds);

    const closePairs = [];
    for (let i = 1; i < acts.length; i++) {
        const gap = acts[i].offsetSeconds - acts[i - 1].offsetSeconds;
        if (gap < TIMING_CLOSE_GAP_SEC) closePairs.push([acts[i - 1], acts[i], gap]);
    }
    return { reSorted, closePairs };
}

/** Human-readable soft warning for near-zero cue gaps (see validateEditorTiming). */
function timingWarningMessage(pairs) {
    const lines = pairs.slice(0, 6).map(([a, b, gap]) => (gap <= 0)
        ? `• "${a.action}" and "${b.action}" both fire at ${formatOffset(a.offsetSeconds)}`
        : `• "${a.action}" → "${b.action}" only ${gap.toFixed(1)}s apart`);
    const more = pairs.length > 6 ? `\n…and ${pairs.length - 6} more.` : '';
    return `Some cues land on top of each other:\n\n${lines.join('\n')}${more}\n\n`
        + `That's fine for a deliberate rapid burst — the app groups them under one `
        + `"get ready" and fits the beeps. But if it wasn't intended, you may want to `
        + `space them out.\n\nContinue anyway?`;
}

/** True if "Say only this" can play the author's own recording of those words. */
function ownLeadPlays(ed) {
    return !!(ed.leadInAlone && ed.ownLead) && sameLeadIn(ed.ownLead, ed.leadIn);
}

/** Build state.event from the editor, and remember that this phone made it. */
function finalizeEditorEvent() {
    state.event = buildEditorEvent(state.editor);
    ownShare = { event: state.event, editor: state.editor };
}

/**
 * The event an editor state describes. The same content always gives the same
 * event, so sharing it again unchanged is not a new version of it.
 * @throws {Error} with a sentence for the author when it cannot be played
 */
function buildEditorEvent(ed) {
    // Defensive: the runtime maps actions in array order and assumes sorted.
    ed.actions.sort((a, b) => a.offsetSeconds - b.offsetSeconds);
    const startUTC = localDateTimeToUTC(ed.startDateTime, ed.timezone);
    const startMs = new Date(startUTC).getTime();

    const timeline = ed.actions.map((a, i) => createTimelineAction({
        id: 's' + (i + 1),
        time: new Date(startMs + a.offsetSeconds * 1000).toISOString(),
        action: a.action,
        style: a.style,
        hapticPattern: a.hapticPattern,
        countdownSeconds: a.countdown ? [3, 2, 1] : null,
        audioAnnounce: a.audioAnnounce,
        noticeSeconds: EDITOR_NOTICE_SECONDS,
        pack: a.pack || null,
        cue: a.cue || null,
        fallbackText: a.fallbackText || null,
        mode: (a.mode === 'cue' || a.mode === 'clip') ? a.mode : null,
    }));

    const embedded = {
        title: ed.title,
        description: ed.description || null,
        startTime: startUTC,
        timezone: ed.timezone,
        timeline: timeline,
        timeWindowSeconds: ed.timeWindowSeconds || undefined,
        defaultMode: (ed.defaultMode === 'clip') ? 'clip' : undefined,
        leadIn: ed.leadIn || undefined,
        leadInAlone: ed.leadInAlone || undefined,
    };

    // "Say only this": a step with no recording still has to name the voice
    // pack, or the recorded lead-in would not be found for it
    if (ownLeadPlays(ed)) {
        for (const step of timeline) {
            if (!step.pack) step.pack = packManager.getSyntheticPackId();
        }
    }

    // Bounded repeat ("coda"): one bound only — until-a-time XOR a cycle count.
    if (ed.repeatUntil) {
        const ru = localDateTimeToUTC(ed.repeatUntil, ed.timezone);
        if (new Date(ru).getTime() > startMs) {
            embedded.repeatUntil = ru;
            embedded.codaGapSeconds = ed.codaGapSeconds ?? undefined;
        }
    } else if (ed.repeatCount && ed.repeatCount > 1) {
        embedded.repeatCount = ed.repeatCount;
        embedded.codaGapSeconds = ed.codaGapSeconds ?? undefined;
    }

    // Coda 0 with every step at one moment: a cycle takes no time, and the
    // player would quietly play it once.
    if ((embedded.repeatUntil || embedded.repeatCount) && embedded.codaGapSeconds === 0) {
        const offs = ed.actions.map(a => a.offsetSeconds);
        if (Math.max(...offs) === Math.min(...offs)) {
            throw new Error('To repeat with no rest between rounds, add a second step at a different time, or set the rest above 0 in Step 1.');
        }
    }

    const evt = embeddedEventToEvent(validateLocalEvent(embedded));
    const run = expandRepeats(evt);
    if (run.repeatTruncated) throw new Error(repeatCapMessage(run.endTime));
    return evt;
}

function renderEditorReview() {
    const evt = state.event;
    if (!evt) return;

    // The password box stays as it is for the script it was filled in for, and
    // starts empty for any other
    if (state.passwordFor !== state.editor) {
        state.passwordFor = state.editor;
        $('chk-encrypt').checked = false;
        $('pwd-fields').style.display = 'none';
        $('ed-pwd').value = '';
        $('ed-pwd-confirm').value = '';
        $('ed-pwd-error').textContent = '';
        clearSharePassword();
    }

    $('review-title').textContent = evt.title;
    $('review-desc').textContent = evt.description || '';
    $('review-start').textContent = startDisplay(evt);
    $('review-count').textContent = evt.timeline.length + ' actions';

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
        $('review-duration').textContent = mins > 0 ? `${mins}m ${secs}s` : `${secs}s`;
    } else {
        $('review-duration').textContent = '0s';
    }

    // Action list
    const list = $('review-actions');
    list.innerHTML = '';
    const startMs = new Date(evt.startTime).getTime();

    for (const action of evt.timeline) {
        const actionMs = action.timeMs ?? new Date(action.time).getTime();
        const offsetSec = Math.round((actionMs - startMs) / 1000);
        const mins = Math.floor(offsetSec / 60);
        const secs = offsetSec % 60;

        const li = document.createElement('li');
        const borderColors = { normal: 'var(--accent-blue)', emphasis: 'var(--accent-gold)', alert: 'var(--accent-red)' };
        li.style.borderLeftColor = borderColors[action.style] || borderColors.normal;
        li.innerHTML = `
            <span class="action-dot ${styleClass(action.style)}"></span>
            <span class="action-time">${mins > 0 ? mins + ':' + String(secs).padStart(2, '0') : secs + 's'}</span>
            <span>${escapeHtml(action.action)}</span>
        `;
        list.appendChild(li);
    }

    drawEventParts();

    // Show/hide Web Share button
    if (navigator.share) {
        $('btn-web-share').style.display = '';
    }

    // Voice pack share card: count used cues from synthetic pack
    const syntheticPackId = packManager.getSyntheticPackId();
    const usedVoiceCues = new Set();
    for (const action of evt.timeline) {
        if (action.pack === syntheticPackId && action.cue) {
            usedVoiceCues.add(action.cue);
        }
    }
    // With "Say only this", the lead-in alone makes the voice pack needed
    if (ownLeadPlays(state.editor)) usedVoiceCues.add('prep-lead');
    const voiceCard = $('ed-voice-share-card');
    if (usedVoiceCues.size > 0) {
        $('ed-voice-share-count').textContent = usedVoiceCues.size + ' recorded ' +
            (usedVoiceCues.size === 1 ? 'cue' : 'cues');
        voiceCard.style.display = '';
    } else {
        voiceCard.style.display = 'none';
    }

    // URL length warning
    try {
        const encoded = encodeEvent(evt);
        const length = (shareBaseUrl() + '#' + encoded).length + (signsShare(ownShare) ? SIGNATURE_LINK_CHARS : 0);
        if (length > 2000) {
            $('share-feedback').textContent = length > MAX_QR_BYTES
                ? 'This link is too long for a still QR code. Share QR Code shows a moving one instead.'
                : 'Long URL — "Copy Event Code" recommended over link sharing.';
            $('share-feedback').style.color = 'var(--accent-gold)';
            $('share-feedback').style.opacity = '1';
            return;
        }
    } catch { /* encoding can fail on edge cases */ }

    $('share-feedback').textContent = '';
}

// ═══════════════════════════════════════════════════════════════════════════
// Sharing Functions
// ═══════════════════════════════════════════════════════════════════════════

function showShareFeedback(msg, ms = 2500) {
    const el = $('share-feedback');
    el.style.color = '';
    el.textContent = msg;
    el.style.opacity = '1';
    setTimeout(() => { el.style.opacity = '0'; }, ms);
}

function sanitizeFilename(name) {
    return name.replace(/[^a-zA-Z0-9_\- ]/g, '').trim().replace(/\s+/g, '-').substring(0, 50) || 'conductor-event';
}

/** Shorter than this, a password gets the easy-to-guess warning. */
const MIN_PASSWORD_LENGTH = 8;

/** Forget the share password and everything made from it. */
function clearSharePassword() {
    state.sharePassword = null;
    state.weakPasswordAck = null;
    state.shareCache = null;
}

/**
 * Show a problem with the password box. The box lives on the editor's share
 * step; a share pressed from Preview or Practice cannot see it, so there the
 * message also goes in a dialog (otherwise the button just looks dead).
 */
function sharePasswordProblem(msg, focusEl) {
    $('ed-pwd-error').textContent = msg;
    if (state.mode === 'editor-review') {
        if (focusEl) focusEl.focus();
        return;
    }
    tellPerson('Password protect is on for this event. ' + msg);
}

/** A dialog with nothing to choose. */
function tellPerson(msg) {
    const no = $('app-confirm-no');
    no.style.display = 'none';
    return askConfirm(msg).then(() => { no.style.display = ''; });
}

/**
 * Validate password fields if encryption checkbox is checked.
 * Sets state.sharePassword on success. A short password is refused once
 * with a warning; pressing again with the same text uses it.
 * @returns {boolean} true if valid (or unchecked), false if validation error shown
 */
function validateSharePassword() {
    // An unlocked protected event goes out as its own locked code; the
    // password box (left over from an editor session) plays no part.
    if (isUnlockedProtectedEvent()) return true;
    // Nor does it for an event somebody else made, or another script.
    const own = currentOwnShare();
    const chk = $('chk-encrypt');
    if (!chk || !chk.checked || !own || own.editor !== state.passwordFor) {
        clearSharePassword();
        return true;
    }
    const pwd = $('ed-pwd').value;
    const confirm = $('ed-pwd-confirm').value;
    if (!pwd) {
        sharePasswordProblem('Password required.', $('ed-pwd'));
        return false;
    }
    if (pwd !== confirm) {
        sharePasswordProblem('Passwords don\'t match.', $('ed-pwd-confirm'));
        return false;
    }
    if (Array.from(pwd).length < MIN_PASSWORD_LENGTH && state.weakPasswordAck !== pwd) {
        state.weakPasswordAck = pwd;
        sharePasswordProblem('Under ' + MIN_PASSWORD_LENGTH + ' characters is easy to guess. Press again to use it anyway.');
        return false;
    }
    $('ed-pwd-error').textContent = '';
    state.sharePassword = pwd;
    return true;
}

/**
 * Get the encoded event string, encrypted if password is set.
 * @param {Object} [choice] - what to send, as it was when the button was pressed
 * @returns {Promise<string>} Encoded event string (v1_, or v1f_/v1e_ when locked)
 */
async function getShareEncoded(choice = currentChoice(), password = state.sharePassword) {
    // An event this phone unlocked travels on as the identical locked code.
    // Checked first: it wins over a password box left ticked from an earlier
    // editor session, which belongs to a different event.
    if (isUnlockedProtectedEvent()) return state.codeSource.lockedCode;
    const plain = await shareText(choice);
    if (!password) return encodeText(plain);
    // Locking takes a noticeable moment and gives a different code each time,
    // so one event + password is locked once: the QR, the link and the file
    // then all carry the same code, and presses made at once share the work.
    const cached = state.shareCache;
    if (cached && cached.plain === plain && cached.password === password) return cached.promise;
    const entry = { plain, password, promise: encodeTextEncrypted(plain, password) };
    state.shareCache = entry;
    entry.promise.catch(() => { if (state.shareCache === entry) state.shareCache = null; });
    return entry.promise;
}

/**
 * True while the current event came from a locked code (or is the restarted
 * copy of one). An event built in the editor never does: it is protected only
 * if its author ticks the password box on the review step.
 */
function isUnlockedProtectedEvent() {
    const code = currentCode();
    return !!(code && code.lockedCode);
}

/** True when what the share buttons send right now is password-protected. */
function isProtectedShare() {
    return !!state.sharePassword || isUnlockedProtectedEvent();
}

/**
 * Title, text and file name handed to the share sheet. They travel outside
 * the locked code (message previews, file lists, AirDrop banners), so a
 * protected event gets neutral ones.
 */
function shareMeta(choice = currentChoice()) {
    if (isProtectedShare()) {
        return {
            title: 'Conductor event',
            text: 'Open this link in Conductor to join. Password needed.',
            filename: 'conductor-event.html',
        };
    }
    const { title, description } = sharedThing(choice);
    return {
        title,
        text: description || 'Join this Conductor event!',
        filename: sanitizeFilename(title) + '.html',
    };
}

/**
 * What every share button starts with: any question first (readyToShare), then
 * the code. Null when the person went back or it cannot be shared; they know.
 * @returns {Promise<string|null>}
 */
async function encodedToShare(choice = currentChoice()) {
    if (!state.event || !validateSharePassword()) return null;
    const password = state.sharePassword; // the one in force at the press, too
    try {
        if (!(await readyToShare(choice)) || choice.event !== state.event) return null;
        return await getShareEncoded(choice, password);
    } catch (e) {
        const msg = 'Could not share this. ' + e.message;
        if (state.mode === 'editor-review') showShareFeedback(msg, 8000);
        else tellPerson(msg);
        return null;
    } finally {
        drawEventParts();
    }
}

async function copyEventCode() {
    const encoded = await encodedToShare();
    if (!encoded) return;
    const ok = await copyToClipboard(encoded);
    showShareFeedback(ok ? 'Event code copied!' : 'Copy failed — try again.');
}

async function copyShareableLink() {
    const encoded = await encodedToShare();
    if (!encoded) return;
    const url = shareBaseUrl() + '#' + encoded;
    const ok = await copyToClipboard(url);
    showShareFeedback(ok ? 'Link copied!' : 'Copy failed — try again.');
}

async function webShareEvent() {
    const choice = currentChoice();
    const encoded = await encodedToShare(choice);
    if (!encoded) return;
    try {
        const url = shareBaseUrl() + '#' + encoded;
        const meta = shareMeta(choice);
        await navigator.share({ title: meta.title, text: meta.text, url: url });
    } catch (e) {
        // User cancelled or share failed — no feedback needed
    }
}

async function buildBundledHTML(encoded) {
    // Fetch all script files
    const scriptTags = document.querySelectorAll('script[src]');
    const scriptContents = new Map();

    for (const tag of scriptTags) {
        const resp = await fetch(tag.getAttribute('src'));
        if (!resp.ok) throw new Error('Could not fetch ' + tag.getAttribute('src'));
        scriptContents.set(tag.getAttribute('src'), await resp.text());
    }

    // Start from the page as delivered (see PRISTINE_HTML), not the live DOM.
    // The head script has already put this phone's text size and iPhone tab
    // spacing on <html>; the recipient's copy sets its own.
    let html = PRISTINE_HTML.replace(/<html[^>]*>/, '<html lang="en">');

    // Replace script src tags with inline content
    const closeTag = '<' + '/script>';
    for (const [src, content] of scriptContents) {
        // Escape closing script tags in inlined content to prevent HTML parser breakage
        const closeScriptRe = new RegExp('<' + '/script', 'gi');
        const safeContent = content.replace(closeScriptRe, '<\\/script');
        html = html.replace(
            new RegExp('<script\\s+src=["\']' + src.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '["\']\\s*>' + closeTag, 'i'),
            // Function replacement: a string would expand "$&", "$'" etc.
            // that minified libraries contain, corrupting the bundle.
            () => '<script>/* ' + src + ' */\n' + safeContent + '\n' + closeTag
        );
    }

    // Remove manifest link (separate file, not bundled)
    html = html.replace(/<link[^>]*rel="manifest"[^>]*>\s*/i, '');

    // Remove SW registration (doesn't work on file://). Marker strings are
    // split so this code never matches itself.
    const stripBegin = '// @standalone-strip-' + 'begin';
    const stripEnd = '// @standalone-strip-' + 'end';
    const b0 = html.indexOf(stripBegin);
    const b1 = b0 < 0 ? -1 : html.indexOf(stripEnd, b0);
    if (b1 > b0) html = html.slice(0, b0) + html.slice(b1 + stripEnd.length);

    // Inject event auto-load before closing body tag (only if encoded provided)
    if (encoded) {
        // The code goes inside a script: only share-code characters (line breaks from a paste dropped).
        encoded = encoded.replace(/\s+/g, '');
        if (!/^[A-Za-z0-9_-]+$/.test(encoded)) throw new Error('This event code cannot be put in a file.');
        const closeBody = '<' + '/body>';
        const autoLoadScript = '<script>if(!location.hash)location.hash=\'' + encoded + '\';<' + '/script>';
        html = html.replace(closeBody, autoLoadScript + '\n' + closeBody);
    }

    return html;
}

/**
 * Offer a file to the share sheet, or download it.
 * @returns {Promise<'shared'|'cancelled'|'downloaded'>}
 */
async function shareOrDownload(file) {
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
        try {
            await navigator.share({ files: [file] });
            return 'shared';
        } catch (e) {
            if (e.name === 'AbortError') return 'cancelled'; // closed the share sheet
            // Refused, e.g. preparing the file outlasted the tap: download it
        }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file);
    a.download = file.name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(a.href);
    return 'downloaded';
}

async function shareVoicePackZip(triggerBtn) {
    const origText = triggerBtn ? triggerBtn.textContent : '';
    if (triggerBtn) { triggerBtn.disabled = true; triggerBtn.textContent = 'Preparing...'; }
    try {
        const zipBuffer = await packManager.exportSyntheticPackZip();
        const file = new File([zipBuffer], 'my-voice-pack.zip', { type: 'application/zip' });
        if (await shareOrDownload(file) === 'downloaded') showShareFeedback('Download started!');
    } catch (e) {
        showShareFeedback('Share failed — ' + (e.message || 'could not export pack.'));
    } finally {
        if (triggerBtn) { triggerBtn.disabled = false; triggerBtn.textContent = origText; }
    }
}

/**
 * A shared file is this page plus the stored scripts. Once an update is in,
 * those are the next build's, so the two must not go into one file.
 * @returns {boolean} true if the person was told to load the update first
 */
function updateBlocksFile() {
    if (!pendingSwReload && !state.swUpdateWaiting) return false;
    pendingSwReload = true; // Home then loads it
    tellPerson('Conductor has an update waiting. '
        + (state.mode === 'input' ? 'Reload this page first' : 'Go to Home first') + ', then share the file.');
    return true;
}

async function shareBundleFile(includeEvent, triggerBtn) {
    if (updateBlocksFile()) return;
    const choice = currentChoice();
    const encoded = includeEvent ? await encodedToShare(choice) : null;
    if (includeEvent && !encoded) return;
    const filename = includeEvent && state.event ? shareMeta(choice).filename : 'conductor.html';
    const origText = triggerBtn ? triggerBtn.textContent : '';
    if (triggerBtn) { triggerBtn.disabled = true; triggerBtn.textContent = 'Preparing...'; }
    try {
        const html = await buildBundledHTML(encoded);
        if (updateBlocksFile()) return; // it came in meanwhile
        const file = new File([html], filename, { type: 'text/html' });

        // Try native file sharing
        if (navigator.canShare && navigator.canShare({ files: [file] })) {
            await navigator.share({ files: [file] });
            return;
        }

        // Fallback: blob download
        const blob = new Blob([html], { type: 'text/html' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(a.href);
        showShareFeedback('Download started!');
    } catch (e) {
        if (e.name !== 'AbortError') {
            showShareFeedback('Share failed — only works from hosted version.');
        }
    } finally {
        if (triggerBtn) { triggerBtn.disabled = false; triggerBtn.textContent = origText; }
    }
}
