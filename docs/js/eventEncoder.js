/**
 * Conductor PWA - Event Encoder/Decoder
 * Ported from conductor-mobile/shared/.../EventEncoder.kt
 * (the Kotlin app was removed in v66; see git history before 98c7683)
 *
 * Pipeline:
 *   Encode: Event → EmbeddedEvent → JSON → gzip (pako) → base64url → "v1_" prefix
 *   Decode: strip "v1_" → base64url→standard → base64 decode → gunzip → JSON.parse → validate
 *
 * Requires: pako (loaded globally via <script> before this file)
 * Requires: models.js (eventToEmbeddedEvent, embeddedEventToEvent)
 *
 * Encrypted pipeline (v1f_ prefix; v1e_ still decodes):
 *   Encode: Event → JSON → gzip → AES-GCM encrypt → salt(16)+iv(12)+ciphertext → base64url → "v1f_"
 *   Decode: strip prefix → base64url decode → split salt/iv/ct → PBKDF2 derive → AES-GCM decrypt → gunzip → JSON
 *   The prefix names the PBKDF2 round count: v1e_ = 100,000 (links made by
 *   v75 and earlier), v1f_ = 600,000 (v76 on). The byte layout is the same.
 *   Builds before v76 cannot open v1f_.
 *
 * Signed scripts (eventSigning.js) are signed as an exact JSON text, so the
 * text itself has to survive: every decode remembers it (originalText), and
 * encodeText / encodeTextEncrypted send a text on without re-writing it.
 */

// ─── Encode ─────────────────────────────────────────────────────────────────

/**
 * Encode an Event into a URL-safe compressed string.
 * @param {Event} event - Full event object
 * @returns {string} Encoded string with "v1_" prefix
 */
function encodeEvent(event) {
    const embedded = eventToEmbeddedEvent(event);
    return encodeEmbeddedEvent(embedded);
}

/**
 * Encode an EmbeddedEvent directly (useful when you already have the minimal form).
 * @param {EmbeddedEvent} embedded
 * @returns {string} Encoded string with "v1_" prefix
 */
function encodeEmbeddedEvent(embedded) {
    return encodeText(embeddedToText(embedded));
}

/**
 * The JSON text of an Event as links carry it, not yet compressed.
 * @param {Event} event
 * @returns {string}
 */
function eventToText(event) {
    return embeddedToText(eventToEmbeddedEvent(event));
}

/** The JSON text of an EmbeddedEvent, without empty and computed fields. */
function embeddedToText(embedded) {
    // Strip null/undefined values to minimize JSON size
    const cleaned = stripNulls(embedded);
    // Also strip null fields and computed fields from each timeline action
    if (cleaned.timeline) {
        cleaned.timeline = cleaned.timeline.map(a => {
            const stripped = stripNulls(a);
            delete stripped.timeMs; // Computed field, don't encode
            return stripped;
        });
    }
    return JSON.stringify(cleaned);
}

/**
 * Encode an exact JSON text. A signed script must go out through here (or
 * encodeTextEncrypted): building it again from the event drops the signature.
 * @param {string} jsonText
 * @returns {string} Encoded string with "v1_" prefix
 */
function encodeText(jsonText) {
    return 'v1_' + toUrlSafeBase64(bytesToBase64(gzipText(jsonText)));
}

function gzipText(jsonText) {
    return pako.gzip(new TextEncoder().encode(jsonText));
}

// ─── Decode ─────────────────────────────────────────────────────────────────

/**
 * Decode a URL-safe compressed string back into an EmbeddedEvent.
 * Handles "v1_" prefix and legacy (no prefix).
 *
 * @param {string} encodedString
 * @returns {EmbeddedEvent} Decoded and validated event with defaults filled
 * @throws {Error} If decoding fails or required fields are missing
 */
function decodeEvent(encodedString) {
    let data;
    if (encodedString.startsWith('v1_')) {
        data = encodedString.substring(3);
    } else {
        // Legacy: no prefix, treat as v1
        data = encodedString;
    }

    try {
        const base64 = fromUrlSafeBase64(data);
        const compressed = base64ToBytes(base64);
        const decompressed = safeUngzip(compressed);
        return decodeText(new TextDecoder().decode(decompressed));
    } catch (e) {
        throw new Error('Failed to decode event: ' + e.message);
    }
}

/** Decoded event -> { text, severalScripts }. Beside the event, never a field
 *  on it, so nothing that copies or re-encodes an event can pick it up. */
const decodedFrom = new WeakMap();

/**
 * Read an event from its JSON text and remember that text (see originalText).
 * @param {string} jsonText
 * @returns {EmbeddedEvent} Validated event with defaults filled
 * @throws {Error} If it is not JSON or required fields are missing
 */
function decodeText(jsonText) {
    const eventData = JSON.parse(jsonText);
    const embedded = validateAndComplete(eventData);
    decodedFrom.set(embedded, {
        text: jsonText,
        severalScripts: Object.prototype.hasOwnProperty.call(eventData, 'scripts'),
    });
    return embedded;
}

/**
 * The exact JSON text a decoded event was read from: what to check a signature
 * on, and what to pass on. Only for the very object a decode returned; null
 * for a copy, and for an event typed in the text format.
 * @param {EmbeddedEvent} embedded
 * @returns {string|null}
 */
function originalText(embedded) {
    const from = decodedFrom.get(embedded);
    return from ? from.text : null;
}

/**
 * True when the code holds several scripts. The decoded event is then only the
 * notice for older apps; openCode(originalText(embedded)) gives the scripts.
 * @param {EmbeddedEvent} embedded
 * @returns {boolean}
 */
function holdsSeveralScripts(embedded) {
    const from = decodedFrom.get(embedded);
    return !!from && from.severalScripts;
}

const MAX_EVENT_BYTES = 5 * 1024 * 1024;

/**
 * Gunzip event data, capped at MAX_EVENT_BYTES (see boundedGunzip.js).
 * @param {Uint8Array} bytes
 * @returns {Uint8Array}
 * @throws {Error} If the data is too large or not valid gzip
 */
function safeUngzip(bytes) {
    try {
        return boundedGunzip(bytes, MAX_EVENT_BYTES);
    } catch (e) {
        if (e.tooLarge) throw new Error('Event data too large (possible zip bomb)');
        throw e;
    }
}

// ─── Encryption (AES-256-GCM) ────────────────────────────────────────────────

/** PBKDF2-SHA256 rounds behind each encrypted prefix. */
const KDF_ROUNDS_V1E = 100000;   // decode only: links made by v75 and earlier
const KDF_ROUNDS_V1F = 600000;   // every new link

/**
 * True for a password-protected event code of either generation.
 * @param {*} str
 * @returns {boolean}
 */
function isEncryptedCode(str) {
    return typeof str === 'string' && (str.startsWith('v1e_') || str.startsWith('v1f_'));
}

/**
 * Derive an AES-256-GCM key from a password and salt using PBKDF2.
 * @param {string} password - User-provided password
 * @param {Uint8Array} salt - 16-byte random salt
 * @param {number} iterations - PBKDF2 rounds (KDF_ROUNDS_V1E or KDF_ROUNDS_V1F)
 * @returns {Promise<CryptoKey>}
 */
async function deriveKey(password, salt, iterations) {
    const keyMaterial = await crypto.subtle.importKey(
        'raw',
        new TextEncoder().encode(password),
        'PBKDF2',
        false,
        ['deriveKey']
    );
    return crypto.subtle.deriveKey(
        { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
        keyMaterial,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt']
    );
}

/**
 * Encode an Event into an encrypted URL-safe string.
 * @param {Event} event - Full event object
 * @param {string} password - Encryption password
 * @returns {Promise<string>} Encoded string with "v1f_" prefix
 */
async function encodeEventEncrypted(event, password) {
    return encodeTextEncrypted(eventToText(event), password);
}

/**
 * Lock an exact JSON text with a password; a signed script stays signed inside.
 * @param {string} jsonText
 * @param {string} password
 * @returns {Promise<string>} Encoded string with "v1f_" prefix
 */
async function encodeTextEncrypted(jsonText, password) {
    return 'v1f_' + await lockBytes(gzipText(jsonText), password);
}

/**
 * Encrypt bytes with a password at today's round count.
 * @param {Uint8Array} bytes
 * @param {string} password
 * @returns {Promise<string>} base64url of salt(16) + iv(12) + ciphertext
 */
async function lockBytes(bytes, password) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveKey(password, salt, KDF_ROUNDS_V1F);
    const ciphertext = new Uint8Array(await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv },
        key,
        bytes
    ));

    // Concatenate: salt(16) + iv(12) + ciphertext
    const combined = new Uint8Array(16 + 12 + ciphertext.length);
    combined.set(salt, 0);
    combined.set(iv, 16);
    combined.set(ciphertext, 28);
    return toUrlSafeBase64(bytesToBase64(combined));
}

/**
 * Undo lockBytes.
 * @param {string} locked - base64url of salt + iv + ciphertext
 * @param {string} password
 * @param {number} rounds - KDF_ROUNDS_V1E or KDF_ROUNDS_V1F
 * @returns {Promise<Uint8Array>}
 * @throws {Error} 'Wrong password' on auth tag failure
 */
async function unlockBytes(locked, password, rounds) {
    const combined = base64ToBytes(fromUrlSafeBase64(locked));
    const salt = combined.slice(0, 16);
    const iv = combined.slice(16, 28);
    const ciphertext = combined.slice(28);

    const key = await deriveKey(password, salt, rounds);
    try {
        return new Uint8Array(await crypto.subtle.decrypt(
            { name: 'AES-GCM', iv },
            key,
            ciphertext
        ));
    } catch (e) {
        throw new Error('Wrong password');
    }
}

/**
 * Decode an encrypted event string back into an EmbeddedEvent.
 * @param {string} encoded - Encrypted string: "v1f_", "v1e_", or bare (read as v1e_)
 * @param {string} password - Decryption password
 * @returns {Promise<EmbeddedEvent>} Decoded and validated event
 * @throws {Error} 'Wrong password' on auth tag failure
 */
async function decodeEventEncrypted(encoded, password) {
    let data = encoded;
    let rounds = KDF_ROUNDS_V1E;
    if (data.startsWith('v1f_')) {
        rounds = KDF_ROUNDS_V1F;
        data = data.substring(4);
    } else if (data.startsWith('v1e_')) {
        data = data.substring(4);
    }

    const decrypted = await unlockBytes(data, password, rounds);
    return decodeText(new TextDecoder().decode(safeUngzip(decrypted)));
}

// ─── Base64 URL-safe conversion ─────────────────────────────────────────────

/**
 * Convert standard base64 to URL-safe base64 (RFC 4648 section 5).
 * Replaces + with -, / with _, strips padding.
 * @param {string} base64
 * @returns {string}
 */
function toUrlSafeBase64(base64) {
    return base64
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');
}

/**
 * Convert URL-safe base64 back to standard base64.
 * Restores + and / characters, re-adds padding.
 * @param {string} urlSafe
 * @returns {string}
 */
function fromUrlSafeBase64(urlSafe) {
    let base64 = urlSafe
        .replace(/-/g, '+')
        .replace(/_/g, '/');

    // Re-add padding
    const padding = (4 - (base64.length % 4)) % 4;
    base64 += '='.repeat(padding);

    return base64;
}

// ─── Binary ↔ Base64 (browser-safe for binary data) ─────────────────────────

/**
 * Convert a Uint8Array to a base64 string.
 * Uses btoa with binary string — handles arbitrary bytes correctly.
 * @param {Uint8Array} bytes
 * @returns {string}
 */
function bytesToBase64(bytes) {
    let binary = '';
    for (let i = 0; i < bytes.length; i++) {
        binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary);
}

/**
 * Convert a base64 string to a Uint8Array.
 * @param {string} base64
 * @returns {Uint8Array}
 */
function base64ToBytes(base64) {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
}

// ─── Validation ─────────────────────────────────────────────────────────────

/** Most cycles a repeating event may run (text format rejects more; links clamp). */
const MAX_REPEAT_COUNT = 1000;

/** Longest countdown, in seconds (text format warns and caps; links truncate). */
const MAX_COUNTDOWN_SEC = 10;

/** Vibration patterns audioService.haptic() knows; anything else plays "double". */
const HAPTIC_PATTERNS = ['single', 'double', 'triple'];

/** Values the Haptic: header (defaultHapticMode) takes. */
const HAPTIC_MODES = ['off', 'action', 'countdown'];

/** Step styles the app draws; also the only CSS classes a style may become. */
const ACTION_STYLES = ['normal', 'emphasis', 'alert'];

/** Playback modes (per step and event-level). */
const PLAYBACK_MODES = ['cue', 'clip'];

/** Timeline views. */
const VISUAL_MODES = ['circular', 'vertical'];

/** [field, allowed values, value used when a link carries anything else]. */
const ACTION_ENUMS = [
    ['style', ACTION_STYLES, 'normal'],
    ['hapticPattern', HAPTIC_PATTERNS, 'double'],
    ['mode', PLAYBACK_MODES, null],
];

/** A known value, or the fallback (with a warning) for anything else. */
function pickKnown(value, allowed, fallback, label, warnings) {
    if (value == null) return fallback;
    if (allowed.includes(value)) return value;
    warnings.push('Ignored unknown ' + label + '.');
    return fallback;
}

const KNOWN_TAGS = ['emphasis', 'alert', 'normal', 'clip', 'cue', 'countdown', 'no-countdown', 'no-notify'];

/** True for a row tag the text format understands. */
function isKnownTag(t) {
    return KNOWN_TAGS.includes(t) || /^(notify|countdown|haptic):/.test(t);
}

/** Keep a countdown to the MAX_COUNTDOWN_SEC beats closest to the action. */
function capCountdown(seconds) {
    return [...seconds].sort((a, b) => b - a).slice(-MAX_COUNTDOWN_SEC);
}

// A link is data from anybody, so a field can hold anything JSON can. What the
// app's own links hold passes through untouched. A number where text belongs,
// or the other way round, is read as it always was. Anything else counts as
// missing, so nothing after this has to ask what kind of value it got.

/** Text, or the fallback. */
function textOr(value, fallback = null) {
    if (typeof value === 'string') return value;
    return value && typeof value !== 'object' ? String(value) : fallback;
}

/** A number that can be counted with, or the fallback. */
function numberOr(value, fallback = null) {
    const n = typeof value === 'string' ? Number(value) : value;
    return typeof n === 'number' && isFinite(n) ? n : fallback;
}

/** true or false (0 and 1 count too), or the fallback. */
function yesNoOr(value, fallback) {
    return value == null || typeof value === 'object' ? fallback : !!value;
}

/** A list with only the items `read` accepts, or null if it is no list. */
function listOr(value, read) {
    return Array.isArray(value) ? value.map(v => read(v)).filter(v => v !== null) : null;
}

/** One moment as text, from a date text or a number of milliseconds, or null. */
function momentOr(value) {
    const date = new Date(typeof value === 'number' ? value : textOr(value, ''));
    if (isNaN(date.getTime())) return null;
    return typeof value === 'number' ? date.toISOString() : textOr(value);
}

/** The briefing with only text in it, or null. */
function briefingOr(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    return Object.fromEntries(Object.entries(value).map(([field, v]) => [field, textOr(v)]));
}

/**
 * A pack's name, or null. Names that start with "__" are the app's own (the
 * robot voice keeps its lines under one), and no pack can be installed under
 * them: a step that uses one would play the line of another step.
 */
function packOr(value) {
    const id = textOr(value);
    return id && id.startsWith('__') ? null : id;
}

/** A step's fields, each of the kind the app reads. Fixed choices come after. */
function readStep(step) {
    return {
        ...step,
        id: textOr(step.id),
        time: textOr(step.time),
        relativeTime: numberOr(step.relativeTime),
        action: textOr(step.action),
        audioAnnounce: step.audioAnnounce !== false,
        noticeSeconds: numberOr(step.noticeSeconds),
        countdownSeconds: listOr(step.countdownSeconds, numberOr),
        announceActionName: yesNoOr(step.announceActionName, true),
        color: textOr(step.color),
        icon: textOr(step.icon),
        cue: textOr(step.cue),
        fallbackText: textOr(step.fallbackText),
        pack: packOr(step.pack),
        randomCues: listOr(step.randomCues, textOr),
    };
}

/**
 * Validate required fields and fill defaults.
 * @param {Object} eventData - Raw parsed JSON
 * @returns {EmbeddedEvent} Validated event with defaults filled
 * @throws {Error} If required fields are missing
 */
function validateAndComplete(eventData) {
    const missing = [];
    if (!eventData.title) missing.push('title');
    if (!eventData.startTime) missing.push('startTime');
    if (!eventData.timezone) missing.push('timezone');
    if (!Array.isArray(eventData.timeline) || eventData.timeline.length === 0) missing.push('timeline');

    if (missing.length > 0) {
        throw new Error('Invalid event data: missing required fields: ' + missing.join(', '));
    }

    // Shared links never pass through parseTextFormat, and links already sent
    // must keep opening: out-of-range repeat values are dropped or clamped
    // with a warning here, never thrown.
    const warnings = [];
    let codaGapSeconds = eventData.codaGapSeconds ?? null;
    if (codaGapSeconds !== null && !(typeof codaGapSeconds === 'number' && codaGapSeconds >= 0 && isFinite(codaGapSeconds))) {
        warnings.push('Ignored a rest between repeats that is not a number of seconds: ' + JSON.stringify(codaGapSeconds));
        codaGapSeconds = null;
    }
    let repeatCount = eventData.repeatCount ?? null;
    if (repeatCount !== null && !(typeof repeatCount === 'number' && repeatCount >= 0)) {
        warnings.push('Ignored a repeat count that is not a number: ' + JSON.stringify(repeatCount));
        repeatCount = null;
    } else if (repeatCount > MAX_REPEAT_COUNT) {
        warnings.push('Repeat count ' + repeatCount + ' cut to ' + MAX_REPEAT_COUNT + ' cycles.');
        repeatCount = MAX_REPEAT_COUNT;
    }
    let defaultCountdownSeconds = eventData.defaultCountdownSeconds ?? null;
    if (defaultCountdownSeconds !== null && !(typeof defaultCountdownSeconds === 'number' && defaultCountdownSeconds >= 0)) {
        warnings.push('Ignored a countdown length that is not a number: ' + JSON.stringify(defaultCountdownSeconds));
        defaultCountdownSeconds = null;
    } else if (defaultCountdownSeconds > MAX_COUNTDOWN_SEC) {
        warnings.push('Countdown length ' + defaultCountdownSeconds + ' cut to ' + MAX_COUNTDOWN_SEC + ' seconds.');
        defaultCountdownSeconds = MAX_COUNTDOWN_SEC;
    }

    // The start and every step time are needed to play: those throw.
    const startTime = textOr(eventData.startTime);
    if (isNaN(Date.parse(startTime))) {
        throw new Error('startTime is not a valid date.');
    }
    const timeline = eventData.timeline.map((action, i) => {
        if (!action || isNaN(Date.parse(textOr(action.time)))) {
            throw new Error('Action ' + (i + 1) + ' has no valid time.');
        }
        // timeMs is always worked out from time, never trusted from the input.
        const { timeMs, ...rest } = readStep(action);
        // Fixed-choice fields: a link is data, and a value we don't know is
        // never passed on (style once went raw into the page's HTML).
        for (const [field, allowed, fallback] of ACTION_ENUMS) {
            rest[field] = pickKnown(rest[field], allowed, fallback, 'step ' + (i + 1) + ' ' + field, warnings);
        }
        if (rest.countdownSeconds && rest.countdownSeconds.length > MAX_COUNTDOWN_SEC) {
            warnings.push('Action ' + (i + 1) + ': countdown cut to ' + MAX_COUNTDOWN_SEC + ' seconds.');
            rest.countdownSeconds = capCountdown(rest.countdownSeconds);
        }
        return createTimelineAction(rest);
    });

    const defaultHapticMode = pickKnown(eventData.defaultHapticMode, HAPTIC_MODES, null, 'haptic mode', warnings);
    const defaultMode = pickKnown(eventData.defaultMode, PLAYBACK_MODES, 'cue', 'playback mode', warnings);
    const visualMode = pickKnown(eventData.visualMode, VISUAL_MODES, 'circular', 'timeline view', warnings);

    const leadIn = eventData.leadIn ?? null;
    if (leadIn !== null && typeof leadIn !== 'string') {
        warnings.push('Ignored a warning phrase that is not text.');
    } else if (isLeadInTooLong(leadIn)) {
        warnings.push('Warning phrase cut to ' + MAX_LEAD_IN_CHARS + ' characters.');
    }
    const leadInAlone = eventData.leadInAlone ?? null;
    if (leadInAlone !== null && typeof leadInAlone !== 'boolean') {
        warnings.push('Ignored a lead-in only setting that is not true or false.');
    }

    const repeatUntil = momentOr(eventData.repeatUntil);
    if (eventData.repeatUntil && repeatUntil === null) warnings.push('Ignored an end of the repeats that is not a date.');

    if (warnings.length > 0) console.warn('Event data warnings:', warnings);

    // Fill defaults
    return {
        title: textOr(eventData.title, 'Untitled'),
        description: textOr(eventData.description),
        startTime,
        timezone: textOr(eventData.timezone, 'UTC'),
        timeline,
        defaultNoticeSeconds: numberOr(eventData.defaultNoticeSeconds, 10),
        defaultCountdownSeconds,
        defaultCountdown: yesNoOr(eventData.defaultCountdown, null),
        defaultHapticMode,
        timeWindowSeconds: numberOr(eventData.timeWindowSeconds, 60),
        repeatUntil,
        repeatCount,
        codaGapSeconds,
        defaultMode,
        visualMode,
        briefing: briefingOr(eventData.briefing),
        // null when default, so re-encoding adds nothing to the link.
        leadIn: cleanLeadIn(leadIn),
        leadInAlone: leadInAlone === true ? true : null,
    };
}

/**
 * validateAndComplete for an event that did not arrive as a link (a pack's
 * event, the built-in demo, the editor's result): the same checks, but a
 * missing timeline zoom stays missing so the view still zooms to fit.
 * @param {Object} eventData
 * @returns {EmbeddedEvent}
 * @throws {Error} as validateAndComplete
 */
function validateLocalEvent(eventData) {
    const out = validateAndComplete(eventData);
    out.timeWindowSeconds = numberOr(eventData.timeWindowSeconds);
    return out;
}

/**
 * Check a saved editor draft before it reaches the editor. Drafts are stored
 * on the phone, but they are still data: fixed-choice fields only keep values
 * the app knows, and a field of the wrong type is converted. A field that is
 * missing stays missing, no step and none of the typed text is ever dropped,
 * and fields not listed here pass through, so a draft the editor saved loads
 * exactly as it was.
 * @param {Object} draft - as stored by draftManager
 * @returns {{draft: Object, warnings: string[]}}
 */
function validateDraft(draft) {
    const warnings = [];
    const out = Object.assign({}, draft);
    const asText = (v) => (v == null || typeof v === 'string') ? v : String(v);
    for (const f of ['title', 'description', 'startDateTime', 'timezone', 'repeatUntil']) {
        if (f in out) out[f] = asText(out[f]);
    }

    // A count over MAX_REPEAT_COUNT is kept: the editor's Step 1 says the limit
    // when it is saved, rather than the draft quietly changing on open.
    const count = out.repeatCount;
    if (count != null && !(typeof count === 'number' && count >= 0)) {
        warnings.push('Ignored a repeat count that is not a number.');
        out.repeatCount = null;
    }
    const gap = out.codaGapSeconds;
    if (gap != null && !(typeof gap === 'number' && gap >= 0 && isFinite(gap))) {
        warnings.push('Ignored a rest between repeats that is not a number of seconds.');
        out.codaGapSeconds = null;
    }
    if (out.defaultMode != null && !PLAYBACK_MODES.includes(out.defaultMode)) {
        warnings.push('Ignored unknown playback mode.');
        out.defaultMode = 'cue';
    }

    // 'old' is a draft from before signing: unsigned until the author changes it
    if (out.signing != null && !['on', 'off', 'old'].includes(out.signing)) {
        warnings.push('Ignored an unknown signing setting.');
        out.signing = 'old';
    }

    if (out.leadIn != null && typeof out.leadIn !== 'string') {
        warnings.push('Ignored a warning phrase that is not text.');
        out.leadIn = '';
    } else if (isLeadInTooLong(out.leadIn)) {
        warnings.push('Warning phrase cut to ' + MAX_LEAD_IN_CHARS + ' characters.');
        out.leadIn = cleanLeadIn(out.leadIn) || '';
    }
    if (out.leadInAlone != null && typeof out.leadInAlone !== 'boolean') {
        warnings.push('Ignored a lead-in only setting that is not true or false.');
        out.leadInAlone = false;
    }

    const actions = Array.isArray(out.actions) ? out.actions : [];
    out.actions = actions.filter(a => a && typeof a === 'object').map((src, i) => {
        const a = Object.assign({}, src);
        const label = 'step ' + (i + 1);
        if (typeof a.offsetSeconds !== 'number' || !isFinite(a.offsetSeconds)) {
            const n = parseFloat(a.offsetSeconds);
            if (!isFinite(n)) warnings.push(label + ' had no time; set to 0:00.');
            a.offsetSeconds = isFinite(n) ? n : 0;
        }
        for (const f of ['action', 'pack', 'cue', 'fallbackText', 'recordedFor']) {
            if (f in a) a[f] = asText(a[f]);
        }
        for (const f of ['countdown', 'audioAnnounce', 'freshTake']) {
            if (a[f] != null && typeof a[f] !== 'boolean') a[f] = !!a[f];
        }
        for (const [field, allowed, fallback] of ACTION_ENUMS) {
            if (a[field] != null && !allowed.includes(a[field])) {
                warnings.push('Ignored unknown ' + label + ' ' + field + '.');
                a[field] = fallback;
            }
        }
        return a;
    });
    if (out.actions.length !== actions.length) warnings.push('Skipped saved steps that were not steps.');

    if (warnings.length > 0) console.warn('Draft warnings:', warnings);
    return { draft: out, warnings };
}

// ─── Multi-format input parsing ──────────────────────────────────────────────

// US labels organizers actually type, read as the zone where people live
// (daylight-saving aware). The browser knows "EST" and "MST" only as fixed
// offsets, which are an hour off in summer; "EDT", "PT" etc. it rejects.
const TIMEZONE_ALIASES = {
    'EST': 'America/New_York', 'EDT': 'America/New_York', 'ET': 'America/New_York',
    'EASTERN': 'America/New_York', 'EASTERN TIME': 'America/New_York',
    'CST': 'America/Chicago', 'CDT': 'America/Chicago', 'CT': 'America/Chicago',
    'MST': 'America/Denver', 'MDT': 'America/Denver',
    'PST': 'America/Los_Angeles', 'PDT': 'America/Los_Angeles', 'PT': 'America/Los_Angeles',
};

/**
 * Turn a Timezone: header into a zone name the browser accepts.
 * @param {string} raw
 * @returns {string} IANA zone name
 * @throws {Error} when the label is neither an alias nor a known zone
 */
function resolveTimezoneHeader(raw) {
    const label = String(raw).trim();
    const alias = TIMEZONE_ALIASES[label.toUpperCase().replace(/\s+/g, ' ')];
    if (alias) return alias;
    try {
        new Intl.DateTimeFormat('en-US', { timeZone: label });
        return label;
    } catch (e) {
        throw new Error('Text format: unknown time zone "' + label +
            '". Use an IANA name such as America/New_York.');
    }
}

/**
 * True for a legacy fixed-offset label ("HST", "Etc/GMT+5"): one UTC offset all
 * year. City zones ("Asia/Tokyo", "America/Phoenix") are a deliberate choice
 * and UTC is meant literally, so neither counts.
 */
function isFixedOffsetZone(zone) {
    if (zone.includes('/') && !/^Etc\//i.test(zone)) return false;
    const offsetAt = (iso) => new Intl.DateTimeFormat('en-US', {
        timeZone: zone, timeZoneName: 'shortOffset',
    }).formatToParts(new Date(iso)).find(p => p.type === 'timeZoneName').value;
    try {
        const winter = offsetAt('2026-01-15T12:00:00Z');
        return winter === offsetAt('2026-07-15T12:00:00Z') && winter !== 'GMT'; // GMT = UTC itself
    } catch (e) {
        return false; // no shortOffset support: say nothing rather than guess
    }
}

/**
 * Parse a human-readable text format into an EmbeddedEvent-shaped object.
 *
 * Format:
 *   Title: My Event
 *   Description: Optional description
 *   Start: 2026-03-15 2:00 PM
 *   Timezone: America/New_York
 *
 *   0:00  Get ready
 *   0:15  Wave left  [emphasis]
 *   1:00  Jump!  [alert, countdown, haptic:triple]
 *
 * @param {string} text
 * @returns {Object} EmbeddedEvent-shaped object (needs validateAndComplete)
 */
function parseTextFormat(text) {
    const lines = text.split(/\r?\n/);
    const headers = {};
    const actions = [];
    const warnings = [];
    const skipped = []; // lines not understood, shown on the preview
    const briefingData = {};
    let section = 'header'; // 'header', 'briefing', or 'timeline'

    for (const rawLine of lines) {
        const line = rawLine.trim();

        // Skip blank lines and comments
        if (!line || line.startsWith('#')) continue;

        // Section markers
        if (/^\[BRIEFING\]$/i.test(line)) {
            section = 'briefing';
            continue;
        }
        if (/^\[TIMELINE\]$/i.test(line)) {
            section = 'timeline';
            continue;
        }

        // Briefing section: parse key: value pairs
        if (section === 'briefing') {
            const kvMatch = line.match(/^(\w+(?:_\w+)?)\s*:\s*(.+)$/);
            if (kvMatch) {
                let key = kvMatch[1].toLowerCase();
                // Normalize snake_case to camelCase
                key = key.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
                const validKeys = ['role', 'event', 'exit', 'exitCoords', 'rally', 'rallyCoords', 'abort', 'notes'];
                if (validKeys.includes(key)) {
                    briefingData[key] = kvMatch[2].trim();
                } else {
                    warnings.push('Unknown briefing key: ' + key);
                }
            } else {
                skipped.push(line.substring(0, 60));
            }
            continue;
        }

        // Try header: Key: Value (in 'header' or 'timeline' sections)
        const headerMatch = line.match(/^(title|description|start|timezone|notifywindow|countdownwindow|countdown|haptic|repeatuntil|coda|repeat|mode|lead[- ]?in(?:[- ]?only)?)\s*:\s*(.+)$/i);
        if (headerMatch) {
            // "Lead-in", "Lead in" and "Leadin" are one header.
            headers[headerMatch[1].toLowerCase().replace(/[- ]/g, '')] = headerMatch[2].trim();
            continue;
        }

        // Try timeline action: M:SS or H:MM:SS, whitespace, then text. One
        // space is enough (v68) — it's how people type; two still works.
        // "0:5" and "100:00" are fine; seconds (and minutes in H:MM:SS) must
        // be under 60, or the line is reported as not understood.
        const actionMatch = line.match(/^(\d{1,3}:\d{1,2}(?::\d{1,2})?)\s+(.+)$/);
        if (actionMatch) {
            const timeParts = actionMatch[1].split(':').map(Number);
            if (timeParts[timeParts.length - 1] > 59 || (timeParts.length === 3 && timeParts[1] > 59)) {
                skipped.push(line.substring(0, 60));
                continue;
            }
            let offsetSeconds;
            if (timeParts.length === 3) {
                offsetSeconds = timeParts[0] * 3600 + timeParts[1] * 60 + timeParts[2];
            } else {
                offsetSeconds = timeParts[0] * 60 + timeParts[1];
            }

            let actionText = actionMatch[2].trim();
            let tags = null;

            // Parse optional [tags] — try start first, fallback to end (backward
            // compat). A bracket counts as tags only when every item is a known
            // tag, so "[Sit down] Everyone sits" keeps its words.
            const asTags = (inner) => {
                const items = inner.split(',').map(t => t.trim().toLowerCase());
                return items.some(t => t) && items.every(t => !t || isKnownTag(t)) ? items : null;
            };
            const keptAsText = new Set();
            const keepAsText = (inner) => {
                if (keptAsText.has(inner)) return;
                keptAsText.add(inner);
                warnings.push('Kept "[' + inner + ']" as step text: it is not a known tag.');
            };
            let tagMatch = actionText.match(/^\[([^\]]+)\]\s*/);
            if (tagMatch) {
                tags = asTags(tagMatch[1]);
                if (tags) actionText = actionText.substring(tagMatch[0].length).trim();
                else keepAsText(tagMatch[1]);
            }
            if (!tags) {
                tagMatch = actionText.match(/\[([^\]]+)\]\s*$/);
                if (tagMatch) {
                    tags = asTags(tagMatch[1]);
                    if (tags) {
                        console.warn('Deprecated: [tags] after action text — move tags before the action text');
                        actionText = actionText.substring(0, tagMatch.index).trim();
                    } else {
                        keepAsText(tagMatch[1]);
                    }
                }
            }
            if (!actionText) {
                skipped.push(line.substring(0, 60)); // "0:20 [clip]": tags but nothing to do
                continue;
            }

            let style = 'normal';
            let hapticPattern = 'double';
            let countdown = false;
            let noCountdown = false;
            let noNotify = false;
            let noticeSeconds = null;
            let countdownDuration = null;
            let mode = null; // null = inherit event defaultMode

            if (tags) {
                for (const tag of tags) {
                    if (tag === 'emphasis' || tag === 'alert' || tag === 'normal') style = tag;
                    else if (tag === 'clip' || tag === 'cue') mode = tag;
                    else if (tag === 'countdown') countdown = true;
                    else if (tag === 'no-countdown') noCountdown = true;
                    else if (tag === 'no-notify') noNotify = true;
                    else if (tag.startsWith('notify:')) {
                        const v = parseInt(tag.split(':')[1], 10);
                        if (isNaN(v)) warnings.push('Invalid notify value: ' + tag);
                        else noticeSeconds = v;
                    }
                    else if (tag.startsWith('countdown:')) {
                        const v = parseInt(tag.split(':')[1], 10);
                        if (isNaN(v)) warnings.push('Invalid countdown value: ' + tag);
                        else if (v > MAX_COUNTDOWN_SEC) {
                            warnings.push('Countdown ' + v + ' cut to ' + MAX_COUNTDOWN_SEC + ' seconds: ' + actionText.substring(0, 40));
                            countdownDuration = MAX_COUNTDOWN_SEC;
                        }
                        else countdownDuration = v;
                    }
                    else if (tag.startsWith('haptic:')) {
                        const hp = tag.split(':')[1];
                        if (HAPTIC_PATTERNS.includes(hp)) hapticPattern = hp;
                        else warnings.push('Unknown haptic pattern "' + hp + '" (use single, double or triple); using double.');
                    }
                }
            }

            // Determine countdownSeconds array
            let countdownSeconds = null;
            if (noCountdown) {
                countdownSeconds = []; // explicit off — null would fall through to the event default
            } else if (countdownDuration != null) {
                countdownSeconds = Array.from({length: countdownDuration}, (_, i) => countdownDuration - i);
            } else if (countdown) {
                countdownSeconds = [5, 4, 3, 2, 1];
            }

            actions.push({
                time: null, // will be calculated from offset + startTime
                _offsetSeconds: offsetSeconds,
                action: actionText,
                style,
                hapticPattern,
                countdownSeconds,
                audioAnnounce: !noNotify,
                noticeSeconds: noNotify ? 0 : (noticeSeconds ?? null),
                mode,
            });
            continue;
        }

        // Line didn't match anything — skip, and say so on the preview
        skipped.push(line.substring(0, 60));
    }

    if (!headers.title) throw new Error('Text format: missing required "Title:" header');
    if (!headers.start) throw new Error('Text format: missing required "Start:" header');

    // An unreadable Timezone: stops the paste; EST-style labels become the
    // daylight-saving-aware city zone (TIMEZONE_ALIASES).
    const zone = headers.timezone ? resolveTimezoneHeader(headers.timezone) : undefined;
    if (zone && isFixedOffsetZone(zone)) {
        warnings.push('Timezone "' + headers.timezone + '" has no daylight saving time. ' +
            'Summer events will be an hour off for regions that use it. Arizona is the one ' +
            'common case; use America/Phoenix there if that is what you mean.');
    }

    // Parse start time flexibly. Without an explicit offset the browser reads
    // the string as ITS local time; when a Timezone: header is given, re-read
    // the same wall clock in that zone instead.
    // A date with no clock time would be read as midnight UTC: the evening
    // before in the Americas. Ask for the time instead.
    const needsClock = (name, v) => {
        if (!/\d{1,2}:\d{2}/.test(v)) {
            throw new Error('Text format: ' + name + ' needs a clock time, for example 2026-11-15 7:00 PM.');
        }
    };
    needsClock('Start', headers.start);
    if (headers.repeatuntil) needsClock('RepeatUntil', headers.repeatuntil);
    const startDate = parseWallClock(headers.start, zone);
    if (isNaN(startDate.getTime())) {
        throw new Error('Text format: could not parse start date "' + headers.start + '"');
    }
    const startTime = startDate.toISOString();
    const startMs = startDate.getTime();

    // Optional bounded repeat: two ways to bound the same loop, either or both.
    //   "RepeatUntil:" = wall-clock end;  "Repeat:" = a fixed cycle count.
    //   "Coda:" = the rest between cycles. First bound to fire stops the loop.
    let repeatUntil = null;
    if (headers.repeatuntil) {
        const ru = parseWallClock(headers.repeatuntil, zone);
        if (isNaN(ru.getTime())) {
            throw new Error('Text format: could not parse RepeatUntil "' + headers.repeatuntil + '"');
        }
        if (ru.getTime() > startMs) repeatUntil = ru.toISOString();
        else warnings.push('RepeatUntil is not after Start, so the sequence plays once.');
    }
    let repeatCount = null;
    if (headers.repeat) {
        const rv = headers.repeat.trim();
        if (!/^\d+$/.test(rv)) {
            throw new Error('Text format: Repeat must be a whole number of cycles. Got "' + headers.repeat + '".');
        }
        const n = Number(rv);
        if (n > MAX_REPEAT_COUNT) {
            throw new Error('Text format: Repeat can be at most ' + MAX_REPEAT_COUNT + ' cycles. Got "' + headers.repeat + '".');
        }
        if (n > 1) repeatCount = n; // total cycles including the first
        else warnings.push('Repeat: ' + rv + ' means the sequence plays once (no repeat).');
    }
    let codaGapSeconds;
    if ((repeatUntil || repeatCount) && headers.coda) {
        const cv = headers.coda.trim();
        if (!/^\d+$/.test(cv)) {
            throw new Error('Text format: Coda must be a whole number of seconds, 0 or more. Got "' + headers.coda + '".');
        }
        codaGapSeconds = Number(cv);
    }
    // With no rest and every step at one moment, a cycle takes no time and
    // the player would quietly play it once.
    if ((repeatUntil || repeatCount) && codaGapSeconds === 0) {
        const offs = actions.map(a => a._offsetSeconds);
        if (offs.length > 0 && Math.max(...offs) === Math.min(...offs)) {
            throw new Error('Text format: to repeat with Coda: 0, the sequence needs at least two steps at different times. Or set a Coda above 0.');
        }
    }
    let defaultNoticeSeconds;
    if (headers.notifywindow) {
        const nv = headers.notifywindow.trim();
        if (!/^\d+$/.test(nv)) {
            throw new Error('Text format: NotifyWindow must be a whole number of seconds. Got "' + headers.notifywindow + '".');
        }
        defaultNoticeSeconds = Number(nv);
    }

    // Event-level default playback mode: "Mode: clip" makes every step clip-mode
    // (speaker plays the audio) unless a row overrides with [cue]. Default cue.
    let defaultMode;
    if (headers.mode) {
        const mv = headers.mode.toLowerCase();
        if (mv === 'clip' || mv === 'cue') defaultMode = mv;
        else warnings.push('Unknown Mode value: ' + headers.mode + ' (expected clip or cue)');
    }

    // "Lead-in:" replaces the spoken "Get ready to"; "Lead-in only: yes"
    // leaves the step's name out.
    let leadIn;
    if (headers.leadin) {
        if (isLeadInTooLong(headers.leadin)) {
            warnings.push('Lead-in cut to ' + MAX_LEAD_IN_CHARS + ' characters.');
        }
        leadIn = cleanLeadIn(headers.leadin) || undefined;
    }
    let leadInAlone;
    if (headers.leadinonly) {
        const lv = headers.leadinonly.toLowerCase();
        if (lv === 'yes' || lv === 'true') leadInAlone = true;
        else if (lv !== 'no' && lv !== 'false') {
            warnings.push('Unknown Lead-in only value: ' + headers.leadinonly + ' (expected yes or no)');
        }
    }

    // Default timezone to browser's local timezone
    const timezone = zone || Intl.DateTimeFormat().resolvedOptions().timeZone;

    // Convert action offsets to absolute ISO times
    const timeline = actions.map(a => {
        const actionTime = new Date(startMs + a._offsetSeconds * 1000).toISOString();
        const { _offsetSeconds, ...rest } = a;
        return { ...rest, time: actionTime };
    });

    if (timeline.length === 0) {
        throw new Error('Text format: no timeline actions found');
    }

    // Header values the player cannot use are dropped with a warning (the
    // player then uses its default), not passed through to misbehave.
    let defaultHapticMode;
    if (headers.haptic) {
        const hv = headers.haptic.toLowerCase();
        if (HAPTIC_MODES.includes(hv)) defaultHapticMode = hv;
        else warnings.push('Unknown Haptic value: ' + headers.haptic + ' (expected off, action or countdown)');
    }
    let defaultCountdown;
    if (headers.countdown) {
        const cv = headers.countdown.toLowerCase();
        if (cv === 'true' || cv === 'false') defaultCountdown = cv === 'true';
        else warnings.push('Unknown Countdown value: ' + headers.countdown + ' (expected true or false)');
    }
    let defaultCountdownSeconds;
    if (headers.countdownwindow) {
        const wv = headers.countdownwindow.trim();
        if (!/^\d+$/.test(wv)) {
            warnings.push('Ignored CountdownWindow: ' + headers.countdownwindow + ' (expected whole seconds)');
        } else if (Number(wv) > MAX_COUNTDOWN_SEC) {
            warnings.push('CountdownWindow ' + wv + ' cut to ' + MAX_COUNTDOWN_SEC + ' seconds.');
            defaultCountdownSeconds = MAX_COUNTDOWN_SEC;
        } else {
            defaultCountdownSeconds = Number(wv);
        }
    }

    if (warnings.length > 0) {
        console.warn('Text format parse warnings:', warnings);
    }
    if (skipped.length > 0) {
        console.warn('Text format lines not understood:', skipped);
    }

    return {
        title: headers.title,
        description: headers.description || null,
        startTime,
        timezone,
        timeline,
        // Config headers (undefined so validateAndComplete applies defaults via ??)
        defaultNoticeSeconds,
        defaultCountdownSeconds,
        defaultCountdown,
        defaultHapticMode,
        repeatUntil: repeatUntil || undefined,
        repeatCount: repeatCount || undefined,
        codaGapSeconds,
        defaultMode,
        leadIn,
        leadInAlone,
        briefing: Object.keys(briefingData).length > 0 ? briefingData : null,
        // For the preview only: parseEventInput carries this past
        // validateAndComplete, so it never reaches drafts or shared codes.
        parseWarnings: { skipped, notes: warnings },
    };
}

/**
 * Auto-detect input format and parse into an EmbeddedEvent.
 * Supports: v1_ compressed strings, JSON, and human-readable text format.
 *
 * @param {string} input - Raw input string
 * @returns {EmbeddedEvent} Validated and completed event
 * @throws {Error} If parsing fails
 */
function parseEventInput(input) {
    let trimmed = input.trim();
    if (!trimmed) throw new Error('Empty input');

    // iOS treats copied text that starts "Title:" as a URL and percent-encodes
    // it ("Title:%20Foo%0AStart:%20..."). Real event text has line breaks, so a
    // single line full of %0A / %20 is that mangling — undo it. JSON is left
    // alone: mangled JSON would not start with "{", and a %20 inside it (a map
    // link) is the organizer's own text, which a signature covers.
    if (!/[\r\n]/.test(trimmed) && !trimmed.startsWith('v1') && !trimmed.startsWith('{') && /%(0A|0D|20)/i.test(trimmed)) {
        try { trimmed = decodeURIComponent(trimmed).trim(); } catch (e) { /* leave as is */ }
    }

    // Encrypted format (v1e_/v1f_) — throw sentinel so callers can prompt for password
    if (isEncryptedCode(trimmed)) {
        const err = new Error('ENCRYPTED_EVENT');
        err.data = trimmed;
        throw err;
    }

    // v1_ compressed format or legacy base64
    if (trimmed.startsWith('v1_') || (/^[A-Za-z0-9+/=_-]{30,}$/.test(trimmed) && /[+/=_-]/.test(trimmed))) {
        return decodeEvent(trimmed);
    }

    // JSON format
    if (trimmed.startsWith('{')) {
        try {
            JSON.parse(trimmed);
        } catch (e) {
            throw new Error('Invalid JSON: ' + e.message);
        }
        // Outside the try: its own messages ("Action 2 has no valid time.")
        // name the problem and must not be relabelled as bad JSON.
        return decodeText(trimmed);
    }

    // Text format. The warnings ride on the result for the preview only.
    const parsed = parseTextFormat(trimmed);
    const out = validateAndComplete(parsed);
    out.parseWarnings = parsed.parseWarnings;
    return out;
}

// ─── Compression stats ──────────────────────────────────────────────────────

/**
 * Get compression statistics for debugging.
 * @param {Event} event
 * @returns {{originalSize: number, compressedSize: number, ratio: number, encodedLength: number}}
 */
function getCompressionStats(event) {
    const embedded = eventToEmbeddedEvent(event);
    const jsonString = JSON.stringify(embedded);
    const encoded = encodeEvent(event);

    return {
        originalSize: new TextEncoder().encode(jsonString).length,
        compressedSize: encoded.length,
        ratio: new TextEncoder().encode(jsonString).length / encoded.length,
        encodedLength: encoded.length,
    };
}

// ─── Utility ────────────────────────────────────────────────────────────────

/**
 * Convert a "YYYY-MM-DDTHH:MM" wall-clock time in an IANA timezone to a UTC
 * ISO string. Iterates against Intl so DST offsets resolve correctly.
 * @param {string} localStr - "YYYY-MM-DDTHH:MM"
 * @param {string} timezone - IANA zone, e.g. "America/New_York"
 * @returns {string} UTC ISO 8601
 */
function localDateTimeToUTC(localStr, timezone) {
    const [datePart, timePart] = localStr.split('T');
    const [year, month, day] = datePart.split('-').map(Number);
    const [hour, minute] = timePart.split(':').map(Number);

    // Initial guess: create a Date from UTC and adjust
    let guess = new Date(Date.UTC(year, month - 1, day, hour, minute, 0));

    // Use Intl to find what the local time would be at our guess
    for (let i = 0; i < 4; i++) {
        const fmt = new Intl.DateTimeFormat('en-US', {
            timeZone: timezone,
            year: 'numeric', month: '2-digit', day: '2-digit',
            hour: '2-digit', minute: '2-digit', hour12: false,
        });
        const parts = {};
        for (const p of fmt.formatToParts(guess)) {
            parts[p.type] = parseInt(p.value);
        }
        // hour can be 24 in some locales meaning midnight
        if (parts.hour === 24) parts.hour = 0;

        // Compare full dates — a bare day-of-month diff breaks across month ends
        const diffMs = Date.UTC(year, month - 1, day, hour, minute)
            - Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
        if (diffMs === 0) break;
        guess = new Date(guess.getTime() + diffMs);
    }

    // A spring-forward night skips an hour: 2:30 AM never happens, and the
    // loop above settles on some other wall-clock time. Say so. (A fall-back
    // time happens twice; the loop keeps the first, which is what we want.)
    const back = {};
    for (const p of new Intl.DateTimeFormat('en-US', {
        timeZone: timezone,
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hour12: false,
    }).formatToParts(guess)) back[p.type] = parseInt(p.value);
    if (back.hour === 24) back.hour = 0;
    if (Date.UTC(back.year, back.month - 1, back.day, back.hour, back.minute) !==
        Date.UTC(year, month - 1, day, hour, minute)) {
        throw new Error('That local time does not exist in ' + timezone +
            '; clocks jump forward that night. Pick another time.');
    }

    return guess.toISOString();
}

/**
 * Parse a text-format date. "YYYY-MM-DD HH:MM[:SS]" (T or space, optional
 * AM/PM) is parsed here, not by the browser: Safari rejects the "2:00 PM"
 * form the docs use, and reading the written components directly keeps a
 * time in the BROWSER's DST gap from being normalized. With a timezone the
 * wall clock is read in that zone; without one, in the browser's zone.
 * Anything else ("Z"/offset strings, "March 15, 2026 2:00 PM") goes to the
 * browser parser; an explicit offset is taken exactly as written.
 * @param {string} str
 * @param {string} [timezone]
 * @returns {Date} (Invalid Date if unparseable)
 */
function parseWallClock(str, timezone) {
    const s = str.trim();
    const pad = (n) => String(n).padStart(2, '0');
    let p;
    const m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})[T ](\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AP]M)?$/i);
    if (m) {
        let hour = Number(m[4]);
        const ampm = (m[7] || '').toUpperCase();
        // Feb 30 or 25:00 must not roll over into some other day or hour.
        const bad = () => new Error('Text format: invalid date or time "' + s + '".');
        if (ampm && (hour < 1 || hour > 12)) throw bad();
        if (ampm === 'PM' && hour < 12) hour += 12;
        if (ampm === 'AM' && hour === 12) hour = 0;
        p = { y: +m[1], mo: +m[2], d: +m[3], h: hour, mi: +m[5], sec: Number(m[6] || 0) };
        if (p.mo < 1 || p.mo > 12 || p.d < 1 ||
            new Date(Date.UTC(p.y, p.mo - 1, p.d)).getUTCDate() !== p.d ||
            p.h > 23 || p.mi > 59 || p.sec > 59) throw bad();
    } else {
        const d = new Date(s);
        if (isNaN(d.getTime()) || !timezone || /(Z|[+-]\d{2}:?\d{2})$/i.test(s)) return d;
        p = { y: d.getFullYear(), mo: d.getMonth() + 1, d: d.getDate(),
              h: d.getHours(), mi: d.getMinutes(), sec: d.getSeconds() };
    }
    const browserLocal = () => new Date(p.y, p.mo - 1, p.d, p.h, p.mi, p.sec);
    if (!timezone) return browserLocal();
    // The zone was checked by resolveTimezoneHeader; a bad one throws here
    // rather than quietly reading the time in this phone's zone.
    const local = p.y + '-' + pad(p.mo) + '-' + pad(p.d) + 'T' + pad(p.h) + ':' + pad(p.mi);
    return new Date(new Date(localDateTimeToUTC(local, timezone)).getTime() + p.sec * 1000);
}

/**
 * Remove null/undefined values from an object (shallow).
 * Reduces JSON size by not encoding unnecessary keys.
 * @param {Object} obj
 * @returns {Object}
 */
function stripNulls(obj) {
    const result = {};
    for (const key in obj) {
        if (obj[key] !== null && obj[key] !== undefined) {
            result[key] = obj[key];
        }
    }
    return result;
}
