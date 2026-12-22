/**
 * Conductor PWA - Data Models
 * Ported from conductor-mobile/shared/.../Event.kt
 * (the Kotlin app was removed in v66; see git history before 98c7683)
 *
 * Types: TimelineAction, EmbeddedEvent, Event
 * Helpers: createTimelineAction, embeddedEventToEvent, eventToEmbeddedEvent
 */

// ─── TimelineAction ─────────────────────────────────────────────────────────

/**
 * @typedef {Object} TimelineAction
 * @property {string} id - Unique identifier
 * @property {string} time - ISO 8601 UTC timestamp
 * @property {number|null} [relativeTime] - Seconds from event start (for templates)
 * @property {string} action - Text description of what happens
 *
 * Audio configuration:
 * @property {boolean} [audioAnnounce=true] - Whether to announce this action via TTS
 * @property {number|null} [noticeSeconds] - Seconds before action to give initial notice
 * @property {number[]|null} [countdownSeconds] - Specific seconds to announce countdown (e.g. [5,4,3,2,1])
 * @property {boolean} [announceActionName=true] - Whether to speak the action name
 *
 * Visual configuration:
 * @property {string|null} [color] - Hex color (e.g. "#FF0000")
 * @property {string|null} [icon] - Emoji or icon identifier
 * @property {string} [style="normal"] - "normal", "emphasis", or "alert"
 *
 * Haptic configuration:
 * @property {string} [hapticPattern="double"] - "single", "double", or "triple"
 *
 * Resource pack fields (future-proofed — events created now auto-upgrade when packs land):
 * @property {string|null} [cue] - Resource pack audio cue ID (e.g. "countdown-5")
 * @property {string|null} [fallbackText] - TTS text if cue unavailable
 * @property {string|null} [pack] - Resource pack ID (e.g. "my-flash-mob-pack")
 * @property {string[]|null} [randomCues] - Array of cue IDs — pick one at random (emergent harmony)
 */

/**
 * Create a TimelineAction with sensible defaults.
 * @param {Partial<TimelineAction>} [overrides={}]
 * @returns {TimelineAction}
 */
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

// ─── EmbeddedEvent ──────────────────────────────────────────────────────────

/**
 * Minimal event structure for URL embedding. Excludes server-only fields.
 *
 * @typedef {Object} EmbeddedEvent
 * @property {string} title
 * @property {string|null} [description]
 * @property {string} startTime - ISO 8601 UTC
 * @property {string} timezone - IANA timezone (e.g. "America/New_York")
 * @property {TimelineAction[]} timeline
 * @property {number|null} [defaultNoticeSeconds] - Default notice for actions (default 10)
 * @property {number|null} [defaultCountdownSeconds] - Default countdown duration
 * @property {boolean|null} [defaultCountdown] - Whether countdown is on by default
 * @property {string|null} [defaultHapticMode] - 'action', 'countdown', or 'off'
 * @property {number|null} [timeWindowSeconds] - Window size in seconds (default 60)
 * @property {string|null} [repeatUntil] - ISO 8601 UTC. When set, the whole cue
 *   cycle repeats (with a coda rest between cycles) from start until this moment,
 *   and endTime becomes this value. Absent = play once (default).
 * @property {number|null} [repeatCount] - Total cycles including the first (N=2 =
 *   original + 1 more). A second way to bound the same repeat engine: repeat a
 *   fixed number of times instead of until a wall-clock instant. Either bound may
 *   be set, or both — when both are set, whichever fires first stops the loop.
 * @property {number|null} [codaGapSeconds] - Rest between repeated cycles (the
 *   "coda" breath). Meaningful whenever either bound (repeatUntil or repeatCount)
 *   is set. Default DEFAULT_CODA_GAP_SEC.
 * @property {string|null} [visualMode] - "circular" or "vertical" (default "circular")
 * @property {string|null} [leadIn] - Spoken warning before each step, max
 *   MAX_LEAD_IN_CHARS. Absent = DEFAULT_LEAD_IN.
 * @property {boolean|null} [leadInAlone] - Say only the warning, without the
 *   step's name. Absent = false.
 * @property {Object|null} [briefing] - Persistent reference info displayed during event
 *   @property {string|null} [briefing.role] - Participant role description
 *   @property {string|null} [briefing.event] - Event-level description/context
 *   @property {string|null} [briefing.exit] - Exit route description
 *   @property {string|null} [briefing.exitCoords] - Exit GPS coords "LAT, LNG"
 *   @property {string|null} [briefing.rally] - Rally point description
 *   @property {string|null} [briefing.rallyCoords] - Rally GPS coords "LAT, LNG"
 *   @property {string|null} [briefing.abort] - Abort instructions
 *   @property {string|null} [briefing.notes] - Additional notes
 */

// ─── Event ──────────────────────────────────────────────────────────────────

/**
 * Full event with all metadata — the runtime model.
 *
 * @typedef {Object} Event
 * @property {string} id
 * @property {string} title
 * @property {string} description
 * @property {string} startTime - ISO 8601 UTC
 * @property {string} endTime - ISO 8601 UTC
 * @property {string} timezone - IANA timezone
 * @property {string} status - "draft", "published", "active", "completed"
 * @property {string} creatorId
 * @property {TimelineAction[]} timeline
 * @property {number} defaultNoticeSeconds
 * @property {number} timeWindowSeconds
 * @property {string} visualMode - "circular" or "vertical"
 * @property {string} createdAt - ISO 8601
 * @property {string} updatedAt - ISO 8601
 */

// ─── Text as it is shown and said ───────────────────────────────────────────

// Finds everything that cannot be seen: control characters, direction marks,
// blank letters, joiners. An emoji matches whole first (group 1), because the
// joiners inside a family emoji are ordinary.
const EMOJI_OR_HIDDEN = new RegExp(
    '(\\p{Extended_Pictographic}(?:\\p{Emoji_Modifier}|[\\uFE0E\\uFE0F]|\\u200D(?=\\p{Extended_Pictographic}))*|[0-9#*]\\uFE0F?\\u20E3)' +
    '|[\\p{Cc}\\p{Default_Ignorable_Code_Point}\\u2028\\u2029\\u2800\\uFFF9-\\uFFFB]', 'gu');

/** Any text as one line with single spaces and nothing hidden in it. */
function oneLine(value) {
    return String(value ?? '').replace(/\s+/g, ' ')
        .replace(EMOJI_OR_HIDDEN, (c, emoji) => emoji || '').replace(/ +/g, ' ').trim();
}

// ─── Spoken warning ("lead-in") ─────────────────────────────────────────────

/** What is said before a step's name unless the event sets its own words. */
const DEFAULT_LEAD_IN = 'Get ready to';

/** Longest custom warning, in characters. */
const MAX_LEAD_IN_CHARS = 40;

/** One trimmed line: control characters and line breaks removed. */
function tidyLeadIn(value) {
    if (typeof value !== 'string') return '';
    return value.replace(/[\u0000-\u001F\u007F-\u009F\u2028\u2029]+/g, ' ').trim();
}

function isLeadInTooLong(value) {
    return Array.from(tidyLeadIn(value)).length > MAX_LEAD_IN_CHARS;
}

/**
 * A custom warning ready to store or speak, or null for the default (missing,
 * empty, nothing to say, not text, or the default words themselves).
 * @param {*} value
 * @returns {string|null}
 */
function cleanLeadIn(value) {
    const text = Array.from(tidyLeadIn(value)).slice(0, MAX_LEAD_IN_CHARS).join('').trim();
    return (oneLine(text) && text !== DEFAULT_LEAD_IN) ? text : null;
}

/** True if two warnings are the same words when spoken (missing = the default). */
function sameLeadIn(a, b) {
    const spoken = (v) => (cleanLeadIn(v) || DEFAULT_LEAD_IN).toLowerCase().replace(/\s+/g, ' ');
    return spoken(a) === spoken(b);
}

// ─── Spoken lines ───────────────────────────────────────────────────────────

/**
 * Longest line a phone is asked to say, in characters: over three minutes of
 * speech. The robot voice makes a line in one go, and tens of thousands of
 * letters, which fit in a short link, would freeze the page. The longest line
 * in our own guides, a warning that names 122 steps, has 2,684.
 */
const MAX_SPOKEN_CHARS = 3000;

function isTooLongToSay(value) {
    return oneLine(value).length > MAX_SPOKEN_CHARS;
}

/**
 * A line exactly as it is said, and as the preview shows it: every voice gets
 * its words from here, so what cannot be seen is not said either. A line that is too long ends at the last whole word.
 */
function spokenLine(value) {
    const line = oneLine(value);
    if (line.length <= MAX_SPOKEN_CHARS) return line;
    const start = line.slice(0, MAX_SPOKEN_CHARS + 1);
    const lastSpace = start.lastIndexOf(' ');
    if (lastSpace > 0) return start.slice(0, lastSpace);
    return line.slice(0, MAX_SPOKEN_CHARS).replace(/[\uD800-\uDBFF]$/, '');
}

// ─── Conversion helpers ─────────────────────────────────────────────────────

/**
 * Convert EmbeddedEvent to full Event for use in the app.
 * Generates a unique ID from content, calculates endTime, fills defaults.
 *
 * @param {EmbeddedEvent} embedded
 * @returns {Event}
 */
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
    // Everything that plays keeps track of steps by id, so each needs its own:
    // a second step with an id already used would go unsaid.
    const usedIds = new Set();
    const normalizedTimeline = timeline.map(a => {
        const step = createTimelineAction(a);
        if (usedIds.has(step.id)) step.id = generateId();
        usedIds.add(step.id);
        return step;
    });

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
        leadIn: cleanLeadIn(embedded.leadIn),
        leadInAlone: embedded.leadInAlone === true,
        createdAt: now,
        updatedAt: now,
    };
}

/**
 * Strip Event to minimal EmbeddedEvent for encoding.
 * Omits default values to save bytes.
 *
 * @param {Event} event
 * @returns {EmbeddedEvent}
 */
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
        leadIn: cleanLeadIn(event.leadIn),
        leadInAlone: event.leadInAlone === true ? true : null,
    };
}

// ─── Bounded repeat ("coda") ─────────────────────────────────────────────────

/** Default rest between repeated cycles, in seconds (a musical breath). */
const DEFAULT_CODA_GAP_SEC = 4;

// Hard cap on the cues one event can generate (bake/perf backstop). The editor
// refuses a repeat that would pass it; at runtime expandRepeats stops tiling and
// flags repeatTruncated so the preview can say when the repeats stop.
const MAX_ACTIONS = 5000;

// Pocket threshold: past this bake span (track start to the last cue), Live and
// Practice skip the bake and run screen-on only, so there is no memory spike.
// The render's transient peak is ~11.5 MB per minute of span (resident WAV
// ~2.9 MB/min). PROVISIONAL at 60 min until a device test sets it.
const POCKET_MAX_SPAN_MS = 60 * 60 * 1000;

/** Rest between cycles in ms; anything not a finite number ≥ 0 gets the default. */
function codaGapMs(codaGapSeconds) {
    const sec = (Number.isFinite(codaGapSeconds) && codaGapSeconds >= 0)
        ? codaGapSeconds : DEFAULT_CODA_GAP_SEC;
    return sec * 1000;
}

/**
 * Expand a repeating event into a flat, one-shot runtime timeline: the authored
 * cycle tiled from start to repeatUntil, each cycle offset by
 * (last-first action span + coda rest). Returns the event UNCHANGED when it
 * doesn't repeat, so the normal (play-once) path pays nothing.
 *
 * This is a RUNTIME transform only — the canonical/encoded event keeps its one
 * cycle plus repeatUntil. All playback consumers (visual timeline, audio loop,
 * the offline bake, completion) then see the full schedule through one flat
 * timeline, no special-casing required. The WAV simply ends at repeatUntil, so
 * the exact stop survives a locked screen for free (no JS timer under lock).
 *
 * @param {Event} event - a runtime Event (normalized timeline with timeMs)
 * @returns {Event} the same event, or a shallow clone with an expanded timeline
 */
function expandRepeats(event) {
    if (!event || (!event.repeatUntil && !event.repeatCount)) return event;
    const timeline = event.timeline || [];
    if (timeline.length === 0) return event;

    // Two independent break conditions; whichever fires first stops the tiling.
    const untilMs = event.repeatUntil ? new Date(event.repeatUntil).getTime() : Infinity;
    if (!(untilMs > 0)) return event;
    const maxCycles = (event.repeatCount && event.repeatCount > 1) ? event.repeatCount : Infinity;
    if (untilMs === Infinity && maxCycles === Infinity) return event;

    const sorted = [...timeline].sort((a, b) =>
        (a.timeMs ?? new Date(a.time).getTime()) - (b.timeMs ?? new Date(b.time).getTime()));
    const firstMs = sorted[0].timeMs ?? new Date(sorted[0].time).getTime();
    const lastMs = sorted[sorted.length - 1].timeMs ?? new Date(sorted[sorted.length - 1].time).getTime();
    const periodMs = (lastMs - firstMs) + codaGapMs(event.codaGapSeconds);

    // Refuse to tile absurdly fast (would mint thousands of cues) or backwards.
    if (periodMs < 1000) return event;

    const expanded = [...timeline];
    let lastGenMs = lastMs;
    for (let k = 1; k < maxCycles; k++) { // maxCycles counts the first cycle
        const shift = k * periodMs;
        if (firstMs + shift > untilMs) break; // whole cycle now past the window
        for (const a of sorted) {
            const t = a.timeMs ?? new Date(a.time).getTime();
            const newMs = t + shift;
            if (newMs > untilMs) continue;
            if (expanded.length >= MAX_ACTIONS) {
                // The cap, not the event's own bound, stopped the repeats: end
                // the run after the last cue (+ 5 min, as for a play-once event,
                // so a long last clip finishes) instead of running on in silence.
                const endMs = Math.min(lastGenMs + 5 * 60 * 1000, untilMs);
                return { ...event, timeline: expanded, repeatTruncated: true,
                    endTime: new Date(endMs).toISOString() };
            }
            expanded.push(createTimelineAction({
                ...a,
                id: generateId(),
                time: new Date(newMs).toISOString(),
                timeMs: newMs,
                relativeTime: null,
            }));
            lastGenMs = newMs;
        }
    }
    return { ...event, timeline: expanded };
}

// ─── Playback mode ────────────────────────────────────────────────────────────

/**
 * Resolve an action's effective playback mode. Per-action `mode` wins; otherwise
 * the event's `defaultMode`; otherwise 'cue' (today's behavior). Any value other
 * than 'clip' resolves to 'cue' so an unknown/garbage value degrades safely to
 * the fully-supported cue path.
 *
 * @param {TimelineAction} action
 * @param {{defaultMode?: string}|null} [event]
 * @returns {'cue'|'clip'}
 */
function actionMode(action, event) {
    const m = (action && action.mode) || (event && event.defaultMode) || 'cue';
    return m === 'clip' ? 'clip' : 'cue';
}

// ─── Utilities ──────────────────────────────────────────────────────────────

/**
 * Simple hash function (matches Kotlin's String.hashCode()).
 * @param {string} str
 * @returns {number}
 */
function simpleHash(str) {
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
        const char = str.charCodeAt(i);
        hash = ((hash << 5) - hash) + char;
        hash = hash | 0; // Convert to 32bit integer
    }
    return hash;
}

/**
 * Generate a simple unique ID.
 * @returns {string}
 */
function generateId() {
    return Date.now().toString(36) + Math.random().toString(36).substring(2, 8);
}
