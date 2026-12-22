// The link decoder of build v60, copied unchanged from commit 3de9897
// (models.js, eventEncoder.js), without the parts links do not use. Phones out there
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
        const decompressed = pako.ungzip(compressed);
        if (decompressed.length > 5 * 1024 * 1024) {
            throw new Error('Event data too large (possible zip bomb)');
        }
        const jsonString = new TextDecoder().decode(decompressed);
        const eventData = JSON.parse(jsonString);
        return validateAndComplete(eventData);
    } catch (e) {
        throw new Error('Failed to decode event: ' + e.message);
    }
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

function validateAndComplete(eventData) {
    const missing = [];
    if (!eventData.title) missing.push('title');
    if (!eventData.startTime) missing.push('startTime');
    if (!eventData.timezone) missing.push('timezone');
    if (!eventData.timeline || eventData.timeline.length === 0) missing.push('timeline');

    if (missing.length > 0) {
        throw new Error('Invalid event data: missing required fields: ' + missing.join(', '));
    }

    // Fill defaults
    return {
        title: eventData.title,
        description: eventData.description ?? null,
        startTime: eventData.startTime,
        timezone: eventData.timezone,
        timeline: eventData.timeline.map(action => createTimelineAction(action)),
        defaultNoticeSeconds: eventData.defaultNoticeSeconds ?? 10,
        defaultCountdownSeconds: eventData.defaultCountdownSeconds ?? null,
        defaultCountdown: eventData.defaultCountdown ?? null,
        defaultHapticMode: eventData.defaultHapticMode ?? null,
        timeWindowSeconds: eventData.timeWindowSeconds ?? 60,
        repeatUntil: eventData.repeatUntil ?? null,
        codaGapSeconds: eventData.codaGapSeconds ?? null,
        visualMode: eventData.visualMode ?? 'circular',
        briefing: eventData.briefing ?? null,
    };
}

function parseEventInput(input) {
    const trimmed = input.trim();
    if (!trimmed) throw new Error('Empty input');

    // v1e_ encrypted format — throw sentinel so callers can prompt for password
    if (trimmed.startsWith('v1e_')) {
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
            const eventData = JSON.parse(trimmed);
            return validateAndComplete(eventData);
        } catch (e) {
            throw new Error('Invalid JSON: ' + e.message);
        }
    }

    // Text format
    const parsed = parseTextFormat(trimmed);
    return validateAndComplete(parsed);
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

    // Bounded repeat: the event runs until repeatUntil, so that's the end.
    const repeatUntil = embedded.repeatUntil || null;
    if (repeatUntil) {
        const ru = new Date(repeatUntil).getTime();
        const startMs = new Date(embedded.startTime).getTime();
        if (ru > startMs) endTime = repeatUntil;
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
        codaGapSeconds: embedded.codaGapSeconds ?? null,
        visualMode: embedded.visualMode ?? 'circular',
        briefing: embedded.briefing || null,
        emergencyMode: false,
        emergencyMessage: null,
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
        codaGapSeconds: event.codaGapSeconds || null,
        visualMode: event.visualMode !== 'circular' ? event.visualMode : null,
        briefing: event.briefing || null,
    };
}

const DEFAULT_CODA_GAP_SEC = 4;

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
