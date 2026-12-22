// The link decoder of build v82, copied unchanged from commit 1bd902d
// (models.js, eventEncoder.js, boundedGunzip.js), without the parts links do not use. Phones out there
// still run it. Never edit it: it is here to be old.

function encodeEvent(event) {
    const embedded = eventToEmbeddedEvent(event);
    return encodeEmbeddedEvent(embedded);
}

function encodeEmbeddedEvent(embedded) {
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

    const jsonString = JSON.stringify(cleaned);
    const jsonBytes = new TextEncoder().encode(jsonString);
    const compressed = pako.gzip(jsonBytes);
    const base64 = bytesToBase64(compressed);
    return 'v1_' + toUrlSafeBase64(base64);
}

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
        const jsonString = new TextDecoder().decode(decompressed);
        const eventData = JSON.parse(jsonString);
        return validateAndComplete(eventData);
    } catch (e) {
        throw new Error('Failed to decode event: ' + e.message);
    }
}

const MAX_EVENT_BYTES = 5 * 1024 * 1024;

function safeUngzip(bytes) {
    const inflator = new pako.Inflate();
    const chunks = [];
    let total = 0;
    let tooLarge = false;
    inflator.onData = (chunk) => {
        if (tooLarge) return;
        total += chunk.length;
        if (total > MAX_EVENT_BYTES) { tooLarge = true; return; }
        chunks.push(chunk);
    };
    // Feed in small slices so we can stop between them once the cap trips.
    const SLICE = 16 * 1024;
    for (let i = 0; i < bytes.length && !tooLarge; i += SLICE) {
        inflator.push(bytes.subarray(i, i + SLICE), i + SLICE >= bytes.length);
        if (inflator.err) throw new Error(inflator.msg || 'invalid compressed data');
    }
    if (tooLarge) throw new Error('Event data too large (possible zip bomb)');
    if (!inflator.ended) throw new Error('truncated compressed data');
    const out = new Uint8Array(total);
    let off = 0;
    for (const c of chunks) { out.set(c, off); off += c.length; }
    return out;
}

const KDF_ROUNDS_V1E = 100000;

const KDF_ROUNDS_V1F = 600000;

function isEncryptedCode(str) {
    return typeof str === 'string' && (str.startsWith('v1e_') || str.startsWith('v1f_'));
}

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

async function decodeEventEncrypted(encoded, password) {
    let data = encoded;
    let rounds = KDF_ROUNDS_V1E;
    if (data.startsWith('v1f_')) {
        rounds = KDF_ROUNDS_V1F;
        data = data.substring(4);
    } else if (data.startsWith('v1e_')) {
        data = data.substring(4);
    }

    const base64 = fromUrlSafeBase64(data);
    const combined = base64ToBytes(base64);

    const salt = combined.slice(0, 16);
    const iv = combined.slice(16, 28);
    const ciphertext = combined.slice(28);

    const key = await deriveKey(password, salt, rounds);

    let decrypted;
    try {
        decrypted = new Uint8Array(await crypto.subtle.decrypt(
            { name: 'AES-GCM', iv },
            key,
            ciphertext
        ));
    } catch (e) {
        throw new Error('Wrong password');
    }

    const decompressed = safeUngzip(decrypted);
    const jsonString = new TextDecoder().decode(decompressed);
    const eventData = JSON.parse(jsonString);
    return validateAndComplete(eventData);
}

function toUrlSafeBase64(base64) {
    return base64
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');
}

function fromUrlSafeBase64(urlSafe) {
    let base64 = urlSafe
        .replace(/-/g, '+')
        .replace(/_/g, '/');

    // Re-add padding
    const padding = (4 - (base64.length % 4)) % 4;
    base64 += '='.repeat(padding);

    return base64;
}

function bytesToBase64(bytes) {
    let binary = '';
    for (let i = 0; i < bytes.length; i++) {
        binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary);
}

function base64ToBytes(base64) {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
}

const MAX_REPEAT_COUNT = 1000;

const MAX_COUNTDOWN_SEC = 10;

const HAPTIC_PATTERNS = ['single', 'double', 'triple'];

const HAPTIC_MODES = ['off', 'action', 'countdown'];

const ACTION_STYLES = ['normal', 'emphasis', 'alert'];

const PLAYBACK_MODES = ['cue', 'clip'];

const VISUAL_MODES = ['circular', 'vertical'];

const ACTION_ENUMS = [
    ['style', ACTION_STYLES, 'normal'],
    ['hapticPattern', HAPTIC_PATTERNS, 'double'],
    ['mode', PLAYBACK_MODES, null],
];

function pickKnown(value, allowed, fallback, label, warnings) {
    if (value == null) return fallback;
    if (allowed.includes(value)) return value;
    warnings.push('Ignored unknown ' + label + '.');
    return fallback;
}

function capCountdown(seconds) {
    return [...seconds].sort((a, b) => b - a).slice(-MAX_COUNTDOWN_SEC);
}

function validateAndComplete(eventData) {
    const missing = [];
    if (!eventData.title) missing.push('title');
    if (!eventData.startTime) missing.push('startTime');
    if (!eventData.timezone) missing.push('timezone');
    if (!eventData.timeline || eventData.timeline.length === 0) missing.push('timeline');

    if (missing.length > 0) {
        throw new Error('Invalid event data: missing required fields: ' + missing.join(', '));
    }

    // Shared links never pass through parseTextFormat, and links already sent
    // must keep opening: out-of-range repeat values are dropped or clamped
    // with a warning here, never thrown.
    const warnings = [];
    let codaGapSeconds = eventData.codaGapSeconds ?? null;
    if (codaGapSeconds !== null && !(typeof codaGapSeconds === 'number' && codaGapSeconds >= 0 && isFinite(codaGapSeconds))) {
        warnings.push('Ignored a rest between repeats that is not a number of seconds: ' + codaGapSeconds);
        codaGapSeconds = null;
    }
    let repeatCount = eventData.repeatCount ?? null;
    if (repeatCount !== null && !(typeof repeatCount === 'number' && repeatCount >= 0)) {
        warnings.push('Ignored a repeat count that is not a number: ' + repeatCount);
        repeatCount = null;
    } else if (repeatCount > MAX_REPEAT_COUNT) {
        warnings.push('Repeat count ' + repeatCount + ' cut to ' + MAX_REPEAT_COUNT + ' cycles.');
        repeatCount = MAX_REPEAT_COUNT;
    }
    let defaultCountdownSeconds = eventData.defaultCountdownSeconds ?? null;
    if (defaultCountdownSeconds !== null && !(typeof defaultCountdownSeconds === 'number' && defaultCountdownSeconds >= 0)) {
        warnings.push('Ignored a countdown length that is not a number: ' + defaultCountdownSeconds);
        defaultCountdownSeconds = null;
    } else if (defaultCountdownSeconds > MAX_COUNTDOWN_SEC) {
        warnings.push('Countdown length ' + defaultCountdownSeconds + ' cut to ' + MAX_COUNTDOWN_SEC + ' seconds.');
        defaultCountdownSeconds = MAX_COUNTDOWN_SEC;
    }

    // The start and every step time are needed to play: those throw.
    if (isNaN(Date.parse(eventData.startTime))) {
        throw new Error('startTime is not a valid date.');
    }
    const timeline = eventData.timeline.map((action, i) => {
        if (!action || isNaN(Date.parse(action.time))) {
            throw new Error('Action ' + (i + 1) + ' has no valid time.');
        }
        // timeMs is always worked out from time, never trusted from the input.
        const { timeMs, ...rest } = action;
        // Fixed-choice fields: a link is data, and a value we don't know is
        // never passed on (style once went raw into the page's HTML).
        for (const [field, allowed, fallback] of ACTION_ENUMS) {
            rest[field] = pickKnown(rest[field], allowed, fallback, 'step ' + (i + 1) + ' ' + field, warnings);
        }
        if (Array.isArray(rest.countdownSeconds) && rest.countdownSeconds.length > MAX_COUNTDOWN_SEC) {
            warnings.push('Action ' + (i + 1) + ': countdown cut to ' + MAX_COUNTDOWN_SEC + ' seconds.');
            rest.countdownSeconds = capCountdown(rest.countdownSeconds);
        }
        return createTimelineAction(rest);
    });

    const defaultHapticMode = pickKnown(eventData.defaultHapticMode, HAPTIC_MODES, null, 'haptic mode', warnings);
    const defaultMode = pickKnown(eventData.defaultMode, PLAYBACK_MODES, 'cue', 'playback mode', warnings);
    const visualMode = pickKnown(eventData.visualMode, VISUAL_MODES, 'circular', 'timeline view', warnings);

    if (warnings.length > 0) console.warn('Event data warnings:', warnings);

    // Fill defaults
    return {
        title: eventData.title,
        description: eventData.description ?? null,
        startTime: eventData.startTime,
        timezone: eventData.timezone,
        timeline,
        defaultNoticeSeconds: eventData.defaultNoticeSeconds ?? 10,
        defaultCountdownSeconds,
        defaultCountdown: eventData.defaultCountdown ?? null,
        defaultHapticMode,
        timeWindowSeconds: eventData.timeWindowSeconds ?? 60,
        repeatUntil: eventData.repeatUntil ?? null,
        repeatCount,
        codaGapSeconds,
        defaultMode,
        visualMode,
        briefing: eventData.briefing ?? null,
    };
}

function parseEventInput(input) {
    let trimmed = input.trim();
    if (!trimmed) throw new Error('Empty input');

    // iOS treats copied text that starts "Title:" as a URL and percent-encodes
    // it ("Title:%20Foo%0AStart:%20..."). Real event text has line breaks, so a
    // single line full of %0A / %20 is that mangling — undo it.
    if (!/[\r\n]/.test(trimmed) && !trimmed.startsWith('v1') && /%(0A|0D|20)/i.test(trimmed)) {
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
        let eventData;
        try {
            eventData = JSON.parse(trimmed);
        } catch (e) {
            throw new Error('Invalid JSON: ' + e.message);
        }
        // Outside the try: its own messages ("Action 2 has no valid time.")
        // name the problem and must not be relabelled as bad JSON.
        return validateAndComplete(eventData);
    }

    // Text format. The warnings ride on the result for the preview only.
    const parsed = parseTextFormat(trimmed);
    const out = validateAndComplete(parsed);
    out.parseWarnings = parsed.parseWarnings;
    return out;
}

function stripNulls(obj) {
    const result = {};
    for (const key in obj) {
        if (obj[key] !== null && obj[key] !== undefined) {
            result[key] = obj[key];
        }
    }
    return result;
}

function createTimelineAction(overrides = {}) {
    const time = overrides.time ?? new Date().toISOString();
    return {
        id: overrides.id ?? generateId(),
        time: time,
        timeMs: overrides.timeMs ?? new Date(time).getTime(),
        relativeTime: overrides.relativeTime ?? null,
        action: overrides.action ?? '',

        // Audio
        audioAnnounce: overrides.audioAnnounce ?? true,
        noticeSeconds: overrides.noticeSeconds ?? null,
        countdownSeconds: overrides.countdownSeconds ?? null,
        announceActionName: overrides.announceActionName ?? true,

        // Visual
        color: overrides.color ?? null,
        icon: overrides.icon ?? null,
        style: overrides.style ?? 'normal',

        // Haptic
        hapticPattern: overrides.hapticPattern ?? 'double',

        // Playback mode: 'cue' (cue-beep → human speaks) or 'clip' (speaker plays
        // a full clip, human out of the loop). null = inherit the event defaultMode.
        // Effective mode resolves via actionMode(action, event).
        mode: overrides.mode ?? null,

        // Resource pack
        cue: overrides.cue ?? null,
        fallbackText: overrides.fallbackText ?? null,
        pack: overrides.pack ?? null,
        randomCues: overrides.randomCues ?? null,
    };
}

function embeddedEventToEvent(embedded) {
    // Calculate endTime from last action + 5 minute buffer
    let endTime;
    const timeline = embedded.timeline || [];
    if (timeline.length > 0) {
        const sorted = [...timeline].sort((a, b) => {
            return (a.timeMs ?? new Date(a.time).getTime()) - (b.timeMs ?? new Date(b.time).getTime());
        });
        const lastActionTime = sorted[sorted.length - 1].timeMs ?? new Date(sorted[sorted.length - 1].time).getTime();
        endTime = new Date(lastActionTime + 5 * 60 * 1000).toISOString();
    } else {
        endTime = embedded.startTime;
    }

    // Bounded repeat: extend endTime to span every cycle, so the circular
    // timeline and completion detection cover the whole repeated run.
    const repeatUntil = embedded.repeatUntil || null;
    const repeatCount = (embedded.repeatCount && embedded.repeatCount > 1)
        ? embedded.repeatCount : null;
    if (repeatUntil || repeatCount) {
        const startMs = new Date(embedded.startTime).getTime();
        // Each candidate end is an epoch-ms; first-to-fire wins → take the min.
        let endMs = Infinity;
        if (repeatUntil) {
            const ru = new Date(repeatUntil).getTime();
            if (ru > startMs) endMs = Math.min(endMs, ru);
        }
        if (repeatCount && timeline.length > 0) {
            // N times: end = last cue of the Nth cycle
            //        = firstCue + (N-1)*period + span = lastCue + (N-1)*period.
            const times = timeline.map(a => a.timeMs ?? new Date(a.time).getTime());
            const firstMs = Math.min(...times);
            const lastMs = Math.max(...times);
            const periodMs = (lastMs - firstMs) + codaGapMs(embedded.codaGapSeconds);
            endMs = Math.min(endMs, lastMs + (repeatCount - 1) * periodMs);
        }
        // A NaN end (bad data in an old link) keeps the one-cycle endTime.
        if (Number.isFinite(endMs) && endMs > startMs) endTime = new Date(endMs).toISOString();
    }

    const now = new Date().toISOString();

    // Generate unique ID from content hash (matches KMM approach)
    const hashInput = `${embedded.title}_${embedded.startTime}_${timeline.length}`;
    const uniqueId = String(simpleHash(hashInput));

    // Normalize timeline actions: pack events ship raw JSON without runtime
    // defaults like audioAnnounce/announceActionName. Without this, the
    // announceAction guard returns null on every tick and practice is silent.
    const normalizedTimeline = timeline.map(a => createTimelineAction(a));

    return {
        id: uniqueId,
        title: embedded.title,
        description: embedded.description ?? '',
        startTime: embedded.startTime,
        endTime: endTime,
        timezone: embedded.timezone,
        status: 'published',
        creatorId: 'embedded',
        timeline: normalizedTimeline,
        defaultNoticeSeconds: embedded.defaultNoticeSeconds ?? 10,
        defaultCountdownSeconds: embedded.defaultCountdownSeconds ?? null,
        defaultCountdown: embedded.defaultCountdown ?? null,
        defaultHapticMode: embedded.defaultHapticMode ?? null,
        timeWindowSeconds: embedded.timeWindowSeconds ?? null,
        repeatUntil: repeatUntil,
        repeatCount: repeatCount,
        codaGapSeconds: embedded.codaGapSeconds ?? null,
        defaultMode: embedded.defaultMode ?? 'cue',
        visualMode: embedded.visualMode ?? 'circular',
        briefing: embedded.briefing || null,
        createdAt: now,
        updatedAt: now,
    };
}

function eventToEmbeddedEvent(event) {
    return {
        title: event.title,
        description: event.description || null,
        startTime: event.startTime,
        timezone: event.timezone,
        timeline: event.timeline,
        defaultNoticeSeconds: event.defaultNoticeSeconds !== 10 ? event.defaultNoticeSeconds : null,
        defaultCountdownSeconds: event.defaultCountdownSeconds || null,
        defaultCountdown: event.defaultCountdown != null ? event.defaultCountdown : null,
        defaultHapticMode: event.defaultHapticMode || null,
        timeWindowSeconds: event.timeWindowSeconds !== 60 ? event.timeWindowSeconds : null,
        repeatUntil: event.repeatUntil || null,
        repeatCount: (event.repeatCount && event.repeatCount > 1) ? event.repeatCount : null,
        codaGapSeconds: event.codaGapSeconds ?? null, // 0 = no rest, kept
        defaultMode: (event.defaultMode && event.defaultMode !== 'cue') ? event.defaultMode : null,
        visualMode: event.visualMode !== 'circular' ? event.visualMode : null,
        briefing: event.briefing || null,
    };
}

const DEFAULT_CODA_GAP_SEC = 4;

function codaGapMs(codaGapSeconds) {
    const sec = (Number.isFinite(codaGapSeconds) && codaGapSeconds >= 0)
        ? codaGapSeconds : DEFAULT_CODA_GAP_SEC;
    return sec * 1000;
}

function simpleHash(str) {
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
        const char = str.charCodeAt(i);
        hash = ((hash << 5) - hash) + char;
        hash = hash | 0; // Convert to 32bit integer
    }
    return hash;
}

function generateId() {
    return Date.now().toString(36) + Math.random().toString(36).substring(2, 8);
}
