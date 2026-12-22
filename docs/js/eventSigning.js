/**
 * Conductor PWA - Signed scripts
 *
 * A signature shows that two codes were made with the same event key. It says
 * nothing about who holds the key or what they intend, and nothing here may
 * claim more than that. No DOM code: the page asks, this file answers.
 *
 * Requires: models.js, eventEncoder.js, badgeWords.js (for badges only)
 *
 * One signed script is the usual event JSON with two members added at the end:
 *   {title, startTime, ..., "ev":{k,n,s,r,t}, "sig":"..."}
 *     k = event public key    n = event name       s = script id
 *     r = revision number     t = signed at, in minutes since 1970
 * sig is ECDSA P-256 / SHA-256 over the exact text without the sig member.
 * Always check a text and then use what openScript/openCode parsed from it.
 */

// ─── Limits ─────────────────────────────────────────────────────────────────

const MAX_EVENT_NAME_CHARS = 80;
const MAX_REVISION = 1000000;
const MAX_SIGNED_MINUTES = 1e8; // the year 2160

const MINUTE_MS = 60 * 1000;

const SIGN_KEY_TYPE = { name: 'ECDSA', namedCurve: 'P-256' };
const SIGN_METHOD = { name: 'ECDSA', hash: 'SHA-256' };

// ─── Small helpers ──────────────────────────────────────────────────────────

function hasOwnField(obj, field) {
    return Object.prototype.hasOwnProperty.call(obj, field);
}

function isRecord(v) {
    return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function isWholeNumber(v, max) {
    return Number.isInteger(v) && v >= 1 && v <= max;
}

function toCodeText(bytes) {
    return toUrlSafeBase64(bytesToBase64(bytes));
}

/**
 * Bytes from url-safe base64, or null unless it is the one spelling of exactly
 * that many bytes. The spare bits of the last letter are otherwise free, and
 * one key or signature could be written several ways.
 */
function fromCodeText(value, length) {
    if (typeof value !== 'string' || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
    if (value.length !== Math.ceil(length * 4 / 3)) return null;
    const bytes = base64ToBytes(fromUrlSafeBase64(value));
    return toCodeText(bytes) === value ? bytes : null;
}

/** An error the page can tell apart by its code. */
function codedError(code, message) {
    return Object.assign(new Error(message), { code });
}

/** False on pages without WebCrypto (plain http, very old browsers). */
function canCheckSignatures() {
    return typeof crypto !== 'undefined' && !!crypto && !!crypto.subtle;
}

async function hashText(text) {
    return toCodeText(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))));
}

// ─── Event names ────────────────────────────────────────────────────────────

function hasHiddenChars(value) {
    return Array.from(value.matchAll(EMOJI_OR_HIDDEN)).some(m => !m[1]);
}

/** A typed event name on one line, with plain single spaces and one spelling of
 *  accents. It can still be unusable: ask eventNameProblem. */
function cleanEventName(value) {
    const line = String(value ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
    return Array.from(line).slice(0, MAX_EVENT_NAME_CHARS).join('').replace(/[\u200D ]+$/, '');
}

/**
 * True for a name that could be taken for a badge: two pairs of badge words in
 * it. Such a name costs nothing to make up, a real badge costs years. Either
 * list will do for either word: nobody knows which list "harbor" is in.
 */
function looksLikeBadge(name) {
    if (typeof BADGE_ADJECTIVES === 'undefined' || typeof BADGE_NOUNS === 'undefined') return false;
    const words = name.normalize('NFKD').replace(/\p{M}/gu, '').replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2')
        .toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    const isBadgeWord = (word) => BADGE_ADJECTIVES.includes(word) || BADGE_NOUNS.includes(word);
    let pairs = 0;
    for (let i = 0; i + 1 < words.length; i++) {
        if (isBadgeWord(words[i]) && isBadgeWord(words[i + 1])) { pairs++; i++; }
    }
    return pairs >= 2;
}

/** Why a typed name cannot be used, as a sentence for the person, or null. */
function eventNameProblem(value) {
    const name = cleanEventName(value);
    return unreadableName(name)
        || (looksLikeBadge(name) ? 'That name reads like a badge, and people could mix the two up. Please choose another.' : null);
}

function unreadableName(name) {
    if (/[\uD800-\uDFFF]/u.test(name) || hasHiddenChars(name)) return 'The event name has characters that can\'t be seen. Please type it again.';
    if (!/[\p{L}\p{N}\p{P}\p{S}]/u.test(name)) return 'Please give the event a name.';
    return null;
}

/** True for a name in the one spelling this app signs. One that looks like a
 *  badge counts too: its code opens, and the page leaves the name out. */
function isCleanEventName(value) {
    return typeof value === 'string' && value === cleanEventName(value) && unreadableName(value) === null;
}

// ─── Seal and open one script ───────────────────────────────────────────────

const SCRIPT_ID = /^[A-Za-z0-9]{4,24}$/;

/** Only a string counts: test() alone would read undefined as "undefined". */
function isScriptId(v) {
    return typeof v === 'string' && SCRIPT_ID.test(v);
}

/** A new id for a script; it only has to be unique inside one event. */
function newScriptId() {
    const letters = 'abcdefghjkmnpqrstuvwxyz023456789'; // 32
    return Array.from(crypto.getRandomValues(new Uint8Array(8)), b => letters[b & 31]).join('');
}

/** The `ev` member if every field is well formed, else null. Members this
 *  build does not know are left alone, so a later build may add some. */
function readEv(ev) {
    if (!isRecord(ev) || !['k', 'n', 's', 'r', 't'].every(f => hasOwnField(ev, f))) return null;
    const keyBytes = fromCodeText(ev.k, 65);
    if (!keyBytes || keyBytes[0] !== 4) return null;
    if (!isCleanEventName(ev.n)) return null;
    if (!isScriptId(ev.s)) return null;
    if (!isWholeNumber(ev.r, MAX_REVISION) || !isWholeNumber(ev.t, MAX_SIGNED_MINUTES)) return null;
    return { keyBytes, key: ev.k, name: ev.n, scriptId: ev.s, revision: ev.r, signedMinutes: ev.t };
}

const SIG_TAIL = /^,"sig":"([A-Za-z0-9_-]{86})"\}$/;
const SIG_TAIL_CHARS = 96;

/**
 * Split a signed text into what was signed and the signature. Null unless the
 * text ends in exactly one top-level `sig` and is written the one way
 * JSON.stringify writes it: a repeated member, stray spaces or an odd escape
 * would let two readers see two different scripts in one signed text.
 * @param {string} text - already known to be a JSON object
 */
function splitSigned(text) {
    const tail = text.slice(-SIG_TAIL_CHARS).match(SIG_TAIL);
    const sigBytes = tail && fromCodeText(tail[1], 64);
    if (!sigBytes) return null;
    const body = text.slice(0, -SIG_TAIL_CHARS) + '}';
    const data = JSON.parse(body);
    if (hasOwnField(data, 'sig') || JSON.stringify(data) !== body) return null;
    const ev = readEv(data.ev);
    return ev && { body, sigBytes, ev, data };
}

/** Fingerprint of a signed script's words. Leaves out the signature and the
 *  signed time: signing the same words again does not make another version. */
function hashWords(data) {
    const { t, ...ev } = data.ev;
    return hashText(JSON.stringify({ ...data, ev }));
}

/** Fingerprint of an event's name, so the name itself need not be kept. */
function hashName(key, name) {
    return hashText(key + '\n' + name);
}

/** @returns {Promise<'signed'|'changed'|'uncheckable'>} */
async function checkSignature({ body, sigBytes, ev }) {
    try {
        const key = await crypto.subtle.importKey('raw', ev.keyBytes, SIGN_KEY_TYPE, false, ['verify']);
        const ok = await crypto.subtle.verify(SIGN_METHOD, key, sigBytes, new TextEncoder().encode(body));
        return ok ? 'signed' : 'changed';
    } catch (e) {
        // A browser without P-256 is not the code's fault; a bad key is.
        return e && e.name === 'NotSupportedError' ? 'uncheckable' : 'changed';
    }
}

/**
 * Open the text of one script and check its signature. Never throws.
 *
 * state: 'signed'      the text is what the event key signed
 *        'unsigned'    no signature at all, like every link before signing
 *        'changed'     claims a signature that does not hold, in any way
 *        'uncheckable' has one, but this page has no WebCrypto
 *        'not-script'  claims no signature, and is no script this app can play
 * The signature's own facts (key, name, nameHash, scriptId, revision, signedAt,
 * hash) are null unless state is 'signed', so an unproved claim cannot be shown
 * by mistake. `event` is null when the script cannot be played, which a signed
 * one can be too; `problem` says why.
 *
 * @param {string} text - exact JSON text (originalText of a decoded event)
 */
async function openScript(text) {
    const result = {
        kind: 'script', state: 'not-script', text, event: null, problem: null, endsAt: null,
        key: null, name: null, nameHash: null, scriptId: null, revision: null, signedAt: null, hash: null,
    };
    try {
        const data = typeof text === 'string' ? JSON.parse(text) : null;
        if (!isRecord(data)) throw new Error('This is not a script.');
        const claimsSignature = hasOwnField(data, 'sig') || hasOwnField(data, 'ev');
        if (claimsSignature) result.state = 'changed'; // until shown otherwise
        if (hasOwnField(data, 'scripts')) throw new Error('Several scripts where one was expected.');
        try {
            const event = decodeText(text);
            result.endsAt = new Date(embeddedEventToEvent(event).endTime).getTime();
            result.event = event;
        } catch (e) {
            result.problem = e.message;
        }
        if (!claimsSignature) {
            if (result.event) result.state = 'unsigned';
            return result;
        }
        const signed = splitSigned(text);
        if (!signed) return result;
        const state = canCheckSignatures() ? await checkSignature(signed) : 'uncheckable';
        if (state === 'signed') {
            const { key, name, scriptId, revision, signedMinutes } = signed.ev;
            const [hash, nameHash] = await Promise.all([hashWords(signed.data), hashName(key, name)]);
            Object.assign(result, { key, name, nameHash, scriptId, revision, signedAt: signedMinutes * MINUTE_MS, hash });
        }
        result.state = state;
    } catch (e) {
        result.problem = result.problem || e.message;
    }
    return result;
}

/**
 * Sign a script. The page uses an event key store's seal(), which looks after
 * the key and the revision numbers.
 * @param {string} text - the script's JSON (eventToText); an old signature is replaced
 * @param {{key: string, name: string, privateKey: CryptoKey}} signer
 * @param {{scriptId: string, revision: number, signedMinutes: number}} stamp
 * @returns {Promise<string>} The signed text. Send it with encodeText or
 *   encodeTextEncrypted, never by encoding the event again.
 */
async function sealText(text, signer, stamp) {
    const body = bodyToSign(text, signer, stamp);
    const sig = new Uint8Array(await crypto.subtle.sign(SIGN_METHOD, signer.privateKey, new TextEncoder().encode(body)));
    const sealed = joinSigned(body, toCodeText(sig));
    if ((await openScript(sealed)).state !== 'signed') throw new Error('Signing this script failed.');
    return sealed;
}

function bodyToSign(text, signer, stamp) {
    const data = JSON.parse(text);
    if (!isRecord(data) || hasOwnField(data, 'scripts')) throw new Error('Only one script at a time can be signed.');
    delete data.sig;
    delete data.ev; // so the new one goes last
    data.ev = { k: signer.key, n: signer.name, s: stamp.scriptId, r: stamp.revision, t: stamp.signedMinutes };
    return JSON.stringify(data);
}

function joinSigned(body, sig) {
    return body.slice(0, -1) + ',"sig":"' + sig + '"}';
}

// ─── A code that holds several scripts ──────────────────────────────────────
//
// {title, description, startTime, timezone, timeline: [one step],
//  scripts: ["<exact text>", ...]}
// Everything before `scripts` is a notice that older apps play as a one-step
// event. It is not signed and says nothing about the scripts, so this app never
// shows it and it never changes the verdict. Always share a whole event by
// building it again from its scripts: that puts this build's own notice on it,
// and words a stranger wrote for old apps go no further.

const MAX_SCRIPTS_PER_CODE = 30;
const MAX_SEVERAL_CHARS = 1000000;

/**
 * Notice wordings, newest first. Codes are made with the first. To change the
 * words ADD one on top: a code with a wording not in this list opens the same,
 * but carries a remark that this version does not know it.
 */
const OLD_APP_NOTICES = [{
    before: 'This code holds ',
    after: '. This copy of Conductor is too old to open them. To update it, open Conductor while online, '
        + 'close it, and open it again. If you were sent Conductor as a file, ask for a new one. '
        + 'Or ask for the link to your own script.',
    step: 'This copy of Conductor is too old for this code',
}];

function countOfScripts(n) {
    return n === 1 ? '1 script' : n + ' scripts';
}

/** The whole code as text: notice plus scripts. Same scripts, same text. */
function joinScripts(texts, notice) {
    const all = texts.map(t => JSON.parse(t));
    // Only claims at this point, but the notice is not evidence of anything.
    const evs = all.map(data => readEv(data.ev));
    const sameName = evs.every(ev => ev && ev.key === evs[0].key && ev.name === evs[0].name);
    const count = countOfScripts(texts.length);
    const { startTime, timezone } = all[0];
    return JSON.stringify({
        title: (sameName ? evs[0].name : 'Conductor event') + ' (' + count + ')',
        description: notice.before + count + notice.after,
        startTime,
        timezone,
        timeline: [{ time: startTime, action: notice.step }],
        scripts: texts,
    });
}

/** What rules out a list of scripts before any is opened, or null. */
function problemWithScriptList(texts) {
    if (!Array.isArray(texts) || texts.length === 0) return 'This code holds no scripts.';
    if (texts.length > MAX_SCRIPTS_PER_CODE) return 'This code holds too many scripts. The most is ' + MAX_SCRIPTS_PER_CODE + '.';
    if (!texts.every(t => typeof t === 'string')) return 'This code holds something that is not a script.';
    return null;
}

/** True for each script that shares its key and script id with another one. */
function markRepeatedIds(scripts) {
    const idOf = (s) => s.key + ' ' + s.scriptId;
    return scripts.map((s, i) => s.state === 'signed' &&
        scripts.some((o, j) => j !== i && o.state === 'signed' && idOf(o) === idOf(s)));
}

/**
 * Put several scripts in one code, signed or not. Each goes in as the exact
 * text given and stays signed on its own. Send the result with encodeText or
 * encodeTextEncrypted.
 * @param {string[]} texts
 * @returns {Promise<string>}
 * @throws {Error} with a plain sentence when they cannot go in one code
 */
async function buildSeveralText(texts) {
    const problem = problemWithScriptList(texts);
    if (problem) throw new Error(problem);
    const scripts = await Promise.all(texts.map(openScript));
    const bad = scripts.findIndex(s => s.state === 'changed' || !s.event);
    if (bad >= 0) throw new Error('Script ' + (bad + 1) + ' cannot be shared: it is damaged, or its signature does not check out.');
    if (markRepeatedIds(scripts).includes(true)) throw new Error('The same script is in the list twice.');
    const text = joinScripts(texts, OLD_APP_NOTICES[0]);
    if (text.length > MAX_SEVERAL_CHARS) throw new Error('These scripts are too big for one code.');
    return text;
}

/**
 * Open a code that holds several scripts. Never throws.
 *
 * state: 'signed'      every script checks out, under one key and one name
 *        'unsigned'    no script carries a signature
 *        'mixed'       anything else; each script's own state says more
 *        'changed'     claims a signature of its own, which this app never makes
 *        'uncheckable' this page has no WebCrypto
 *        'not-script'  the list of scripts cannot be used; `problem` says why
 * `scripts` holds an openScript result for each, plus `repeated` (another one
 * has the same id). It is empty when the list itself was refused. `key` and
 * `name` are for the whole code and only set when state is 'signed'.
 * `knownNotice` is false when the unsigned notice for older apps is not one this
 * build could have written.
 * @param {string} text
 */
async function openSeveral(text) {
    const result = { kind: 'several', state: 'not-script', text, problem: null, key: null, name: null, scripts: [], knownNotice: true };
    try {
        const data = JSON.parse(text);
        if (hasOwnField(data, 'sig') || hasOwnField(data, 'ev')) {
            result.state = 'changed';
            result.problem = 'A code with several scripts cannot carry its own signature.';
            return result;
        }
        result.problem = text.length > MAX_SEVERAL_CHARS ? 'This code is too big.' : problemWithScriptList(data.scripts);
        if (result.problem) return result;

        const opened = await Promise.all(data.scripts.map(openScript));
        const repeated = markRepeatedIds(opened);
        result.scripts = opened.map((s, i) => ({ ...s, repeated: repeated[i] }));
        result.knownNotice = isOwnNotice(text, data.scripts);
        const [first] = opened;
        const all = (test) => opened.every(test);
        if (all(s => s.state === 'signed' && s.event && s.key === first.key && s.name === first.name) && !repeated.includes(true)) {
            Object.assign(result, { state: 'signed', key: first.key, name: first.name });
        } else if (all(s => s.state === 'unsigned')) {
            result.state = 'unsigned';
        } else {
            result.state = opened.some(s => s.state === 'uncheckable') ? 'uncheckable' : 'mixed';
        }
    } catch (e) {
        result.problem = result.problem || e.message;
    }
    return result;
}

function isOwnNotice(text, scripts) {
    try {
        return OLD_APP_NOTICES.some(notice => joinScripts(scripts, notice) === text);
    } catch (e) {
        return false; // a script that is not even JSON
    }
}

/**
 * Open the original text of any decoded code: one script or several.
 * @param {string} text - originalText() of a decoded event
 * @returns {Promise<Object>} see openScript (kind 'script') and openSeveral (kind 'several')
 */
async function openCode(text) {
    let several = false;
    try {
        const data = JSON.parse(text);
        several = typeof text === 'string' && isRecord(data) && hasOwnField(data, 'scripts');
    } catch (e) { /* openScript reports it */ }
    return several ? openSeveral(text) : openScript(text);
}

// ─── Events this copy of the app has joined ─────────────────────────────────
//
// localStorage, one JSON list, newest join first:
//   {key, nameHash, joinedAt, badge: [4 word numbers] | null,
//    scripts: [{id, revision, signedAt, hash, endsAt}]}
// The event's name is never kept, only a fingerprint of it. The name starts with "conductor", so Clear
// This Phone removes it with the rest.

const JOINED_STORAGE_KEY = 'conductor-joined-events';
const MAX_JOINED_EVENTS = 20;
const MAX_JOINED_SCRIPTS = 60;

const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const FORGET_AFTER_END_MS = DAY_MS;
const FORGET_LATEST_AFTER_END_MS = 7 * DAY_MS;
/** The event's own end is a claim in the code; this is not. */
const FORGET_AFTER_JOINING_MS = 400 * DAY_MS;

/** When a joined event is forgotten: a day after it ends (or after joining, if
 *  that was later), at most 7 days after the end and 400 after joining. */
function forgetJoinedAt(event) {
    const joinedAt = event.joinedAt;
    const ends = event.scripts.map(s => s.endsAt).filter(Number.isFinite);
    const end = ends.length ? Math.max(...ends) : joinedAt;
    return Math.min(
        Math.max(end, joinedAt) + FORGET_AFTER_END_MS,
        end + FORGET_LATEST_AFTER_END_MS,
        joinedAt + FORGET_AFTER_JOINING_MS
    );
}

/** A stored entry with only known, well-formed fields, or null. */
function readJoined(entry) {
    if (!isRecord(entry) || !fromCodeText(entry.key, 65) || !Number.isFinite(entry.joinedAt)) return null;
    const scripts = (Array.isArray(entry.scripts) ? entry.scripts : []).filter(s => isRecord(s) &&
        isScriptId(s.id) && isWholeNumber(s.revision, MAX_REVISION) &&
        isWholeNumber(s.signedAt, MAX_SIGNED_MINUTES * MINUTE_MS) && typeof s.hash === 'string');
    const nameHash = typeof entry.nameHash === 'string' ? entry.nameHash : null;
    return { key: entry.key, nameHash, joinedAt: entry.joinedAt, badge: isBadgeNumbers(entry.badge) ? entry.badge : null, scripts };
}

/** The signed scripts in an openCode result: itself, or the ones it holds. */
function signedScriptsIn(opened) {
    if (!opened || opened.state !== 'signed') return [];
    return opened.kind === 'several' ? opened.scripts : [opened];
}

/** True when a code signed with a joined event's key gives another event name. */
function hasOtherName(event, opened) {
    const [script] = signedScriptsIn(opened);
    return event.nameHash !== null && event.nameHash !== script.nameHash;
}

/** Add what a script shows to a joined event. A revision already on record
 *  keeps its first text: a second text under the same number stays a conflict
 *  however often it is opened. */
function recordScript(event, script) {
    const known = event.scripts.find(s => s.id === script.scriptId);
    if (known && script.revision <= known.revision) return;
    event.scripts = event.scripts.filter(s => s !== known);
    event.scripts.push({
        id: script.scriptId, revision: script.revision, signedAt: script.signedAt,
        hash: script.hash, endsAt: script.endsAt,
    });
    event.scripts = event.scripts.slice(-MAX_JOINED_SCRIPTS);
}

/**
 * The events this copy of the app has joined. Works without storage, or with
 * storage that is full: it then remembers until the page closes.
 * @param {Storage|null} [storage] - localStorage by default
 */
function createJoinedEvents(storage) {
    if (storage === undefined) {
        try { storage = localStorage; } catch (e) { storage = null; } // blocked by the browser
    }
    /** The list, when it could not be stored. */
    let unsaved = null;

    function read() {
        if (unsaved) return unsaved;
        try {
            const list = JSON.parse(storage.getItem(JOINED_STORAGE_KEY));
            return Array.isArray(list) ? list.map(readJoined).filter(Boolean) : [];
        } catch (e) {
            return [];
        }
    }

    function write(events) {
        const store = () => {
            if (events.length) storage.setItem(JOINED_STORAGE_KEY, JSON.stringify(events));
            else storage.removeItem(JOINED_STORAGE_KEY);
        };
        unsaved = null;
        try { store(); } catch (e) {
            // Full. The old list must not outlive a "forget", so clear it first.
            try { storage.removeItem(JOINED_STORAGE_KEY); store(); } catch (e2) { unsaved = events; }
        }
    }

    /** Joined events that are not yet due to be forgotten, newest join first. */
    function list(now = Date.now()) {
        return read().filter(e => forgetJoinedAt(e) > now);
    }

    /** Drop what is due. Call at launch. */
    function purge(now = Date.now()) {
        write(list(now));
    }

    /**
     * Remember a signed script's event (or a whole signed event) as joined. Only
     * for Go Live and an explicit "This is my event": never for opening a code.
     * A code with the joined event's key but another event name leaves that event
     * as it is; only switchTo takes on the other name.
     * @param {Object} opened - openCode result
     * @param {number[]|null} [badge] - badge.numbers, if worked out by now
     * @returns {boolean} false when there is no signature to remember it by
     */
    function join(opened, badge = null, now = Date.now()) {
        const scripts = signedScriptsIn(opened);
        if (!scripts.length) return false;
        const events = list(now);
        const known = events.find(e => e.key === opened.key);
        if (known && hasOtherName(known, opened)) return true;
        const event = known || { key: opened.key, badge: null, scripts: [] };
        event.nameHash = scripts[0].nameHash;
        event.joinedAt = now;
        if (isBadgeNumbers(badge)) event.badge = badge;
        scripts.forEach(s => recordScript(event, s));
        write([event, ...events.filter(e => e !== event)].slice(0, MAX_JOINED_EVENTS));
        return true;
    }

    /** Change the joined event this signed code belongs to, if there is one. */
    function update(opened, change, now) {
        const events = list(now);
        const event = signedScriptsIn(opened).length ? events.find(e => e.key === opened.key) : null;
        if (!event || hasOtherName(event, opened)) return;
        change(event);
        write(events);
    }

    /**
     * Note newer copies of an event already joined, so an older one is
     * recognised later. Joins nothing. Call after the status has been shown.
     */
    function noteSeen(opened, now = Date.now()) {
        update(opened, event => signedScriptsIn(opened).forEach(s => recordScript(event, s)), now);
    }

    /** Add the badge of a joined code once it is worked out; joining does not
     *  wait for it. Does nothing for a code that is not joined. */
    function setBadge(opened, badge, now = Date.now()) {
        if (isBadgeNumbers(badge)) update(opened, event => { event.badge = badge; }, now);
    }

    function forget(key) {
        write(read().filter(e => e.key !== key));
    }

    /**
     * "I joined the wrong one": forget the event the warning named and join
     * this one instead. For status 'other-name' both have the same key, and the
     * event starts again under this name.
     * @param {Object} opened - openCode result, state 'signed'
     * @param {string} wrongKey - facts.joined.key from the warning on screen
     * @returns {boolean} false, with nothing forgotten, when `opened` is not signed
     */
    function switchTo(opened, wrongKey, badge = null, now = Date.now()) {
        if (!signedScriptsIn(opened).length) return false;
        const joined = list(now).find(e => e.key === opened.key);
        if (wrongKey !== opened.key) forget(wrongKey);
        if (joined && hasOtherName(joined, opened)) forget(opened.key);
        return join(opened, badge, now);
    }

    return { list, purge, join, noteSeen, setBadge, forget, switchTo };
}

/** Four word numbers, 0 to 1023 each. */
function isBadgeNumbers(v) {
    return Array.isArray(v) && v.length === 4 && v.every(n => Number.isInteger(n) && n >= 0 && n < 1024);
}

// ─── What to tell the person ────────────────────────────────────────────────

/**
 * Every status, in plain words: one sentence to say first, then the details,
 * and whether going live needs a second, explicit press. `several` replaces the
 * sentence for a code that holds several scripts. Nothing from the code itself
 * may ever go in here, and nothing that promises good intent.
 */
const CODE_STATUS = {
    'first-seen': { secondTap: false,
        line: 'Signed. New to this copy of the app.',
        detail: 'Check all four badge words against what the organizer announced. Don\'t go by a badge printed next to the code.' },
    'same-event': { secondTap: false,
        line: 'Signed by the same event you joined.',
        detail: 'It was signed with the same key as the event you joined on this phone.' },
    'other-event': { secondTap: true,
        line: 'NOT from the event you joined.',
        detail: 'It is signed, but with a different key. Compare both badges with the one your organizer announced. If the one you joined was the wrong one, you can switch.' },
    'other-name': { secondTap: true,
        line: 'Made with your event\'s key, but it calls itself something else.',
        detail: 'Compare both badges with the one your organizer announced, and ask your organizer about this copy.' },
    'unsigned-first': { secondTap: false,
        line: 'Not signed: this code can\'t show who made it.',
        detail: 'If your organizer announced a badge, this copy can\'t show it came from your organizer. Ask for one with the badge.' },
    'unsigned-after-joined': { secondTap: true,
        line: 'Not signed. It does not carry your event\'s badge.',
        detail: 'This copy can\'t show it came from your organizer. Ask for one with the badge.' },
    'changed': { secondTap: true,
        line: 'The signature does not check out.',
        detail: 'This code claims a signature that this app can\'t accept, so there is no badge to show. Ask your organizer for a new copy.' },
    'not-script': { secondTap: true,
        line: 'This is not a script this app can play.',
        detail: 'It may be damaged or incomplete, or made for something else. Ask for a new copy.' },
    'uncheckable': { secondTap: false,
        line: 'This page can\'t check signatures.',
        detail: 'This code carries a signature, but this browser or page has no way to check it, so there is no badge to show.' },
    'older-copy': { secondTap: true,
        line: 'Older copy. This phone has seen a newer one.',
        several: 'At least one script here is an older copy. This phone has seen a newer one.',
        detail: 'Both were signed by the event you joined. Ask for the newest copy.' },
    'same-revision-different-text': { secondTap: true,
        line: 'Two different copies have the same version number.',
        several: 'At least one script here differs from the copy this phone saw, with the same version number.',
        detail: 'Both were signed by the event you joined, and this is not the one this phone saw first. Ask your organizer which one to use.' },
    'mixed': { secondTap: true,
        line: 'The scripts in this code do not all check out as one event.',
        detail: 'Each script is checked on its own. Look at what it says for the one you pick.' },
};

/** Said after the sentence for a whole signed event: anyone can leave a script
 *  out, or put in an old one, without breaking a signature. */
const SEVERAL_SIGNED_LINE = 'Each script is signed on its own, so this copy may leave some out.';

const UNKNOWN_NOTICE_NOTE = 'The note older copies of Conductor show was not one this version knows.';
const REPEATED_SCRIPT_NOTE = 'This code holds another copy of the same script.';

/** "This copy holds 3 scripts; there may be others." */
function severalScriptsNote(count) {
    return 'This copy holds ' + countOfScripts(count) + '; there may be others.';
}

/** What a signed script can be, worst first. */
const WORST_FIRST = ['other-event', 'other-name', 'same-revision-different-text', 'older-copy', 'same-event', 'first-seen'];

/** Status code of one signed script, beside the joined event with its key. */
function signedScriptStatus(script, match, anyJoined) {
    if (!match) return anyJoined ? 'other-event' : 'first-seen';
    if (hasOtherName(match, script)) return 'other-name';
    const seen = match.scripts.find(s => s.id === script.scriptId);
    if (seen && script.revision < seen.revision) return 'older-copy';
    if (seen && script.revision === seen.revision && script.hash !== seen.hash) return 'same-revision-different-text';
    return 'same-event';
}

/**
 * Work out what to say about an opened code, given what this copy of the app
 * remembers. Changes nothing. For a whole signed event it is the status of the
 * worst script in it.
 *
 * @param {Object} opened - openCode result, or one of the `scripts` in it: ask
 *   again for the script the person picks
 * @param {Array} joinedEvents - createJoinedEvents().list()
 * @returns {{code: string, line: string, detail: string, note: string|null, needsSecondTap: boolean, facts: Object}}
 *   note: one more plain sentence that changes nothing about the verdict, or null
 *   facts, null where there is nothing proved to show:
 *     key, name     for this code's badge: await getBadge(name, key)
 *     signedAt      ms, by the organizer's clock; show it, never compare it
 *     revision
 *     scriptIndex   which script of a whole event is the older or differing
 *                   copy; signedAt and revision are then of that script
 *     joined        {key, badge, signedAt, revision} the joined event to set
 *                   beside this code; signedAt and revision are of the copy of
 *                   this script seen before, null when it is a new script
 *     joinedCount   how many events are joined
 */
function codeStatus(opened, joinedEvents) {
    const events = Array.isArray(joinedEvents) ? joinedEvents : [];
    const state = opened ? opened.state : null;
    const several = !!opened && opened.kind === 'several';
    const scripts = signedScriptsIn(opened);
    const match = scripts.length ? events.find(e => e.key === opened.key) : null;
    const beside = match || events[0] || null;

    let code;
    let script = null;
    if (scripts.length) {
        const codes = scripts.map(s => signedScriptStatus(s, match, events.length > 0));
        code = WORST_FIRST.find(c => codes.includes(c));
        script = scripts[codes.indexOf(code)];
    } else if (state === 'unsigned') code = events.length ? 'unsigned-after-joined' : 'unsigned-first';
    else if (state === 'changed' || state === 'uncheckable' || state === 'mixed') code = state;
    else code = 'not-script'; // and anything unknown

    const text = CODE_STATUS[code];
    // The dates of a whole event's scripts differ: give them only when the
    // status is about one of them.
    const about = !several || code === 'older-copy' || code === 'same-revision-different-text' ? script : null;
    const seen = match && about && match.scripts.find(s => s.id === about.scriptId);
    return {
        code,
        line: several ? (text.several || text.line) + (script ? ' ' + SEVERAL_SIGNED_LINE : '') : text.line,
        detail: text.detail,
        note: several && !opened.knownNotice ? UNKNOWN_NOTICE_NOTE
            : opened && opened.repeated ? REPEATED_SCRIPT_NOTE : null,
        // A page that cannot check cannot tell this from another event's code.
        needsSecondTap: text.secondTap || (code === 'uncheckable' && events.length > 0),
        facts: {
            key: script ? script.key : null,
            name: script ? script.name : null,
            signedAt: about ? about.signedAt : null,
            revision: about ? about.revision : null,
            scriptIndex: about && several ? scripts.indexOf(about) : null,
            joined: beside && {
                key: beside.key, badge: beside.badge,
                signedAt: seen ? seen.signedAt : null, revision: seen ? seen.revision : null,
            },
            joinedCount: events.length,
        },
    };
}

// ─── Badge ──────────────────────────────────────────────────────────────────

/** PROVISIONAL until timed on a mid-range phone. Changing it changes every
 *  badge, so settle it before the first release that shows one. */
const BADGE_ROUNDS = 600000;

/** Text on a badge colour, or the page behind it: the dark theme's background. */
const BADGE_INK = '#0f0f1a';

/** All at least 7:1 against BADGE_INK, either way round. A memory aid only: a
 *  colour follows from its words and adds nothing to check. */
const BADGE_COLORS = [
    ['red', '#ff9a9a'], ['orange', '#ffb066'], ['yellow', '#ffe066'], ['lime', '#c5e866'],
    ['green', '#7ddc8a'], ['teal', '#5fd9c4'], ['sky blue', '#7cc8ff'], ['lavender', '#b9b4ff'],
    ['pink', '#ff9fd6'], ['tan', '#d9bf99'], ['silver', '#c3c9d4'], ['white', '#ffffff'],
];

const badgeCache = new Map();
const MAX_CACHED_BADGES = 100;

/**
 * The badge for an event: slow on purpose, so a matching one is costly to
 * find. Never make the page wait for it.
 * @param {string} name - event name, as signed
 * @param {string} key - event public key
 * @returns {Promise<Object>} see badgeFromNumbers
 */
function getBadge(name, key) {
    const id = key + ' ' + name;
    let badge = badgeCache.get(id);
    if (!badge) {
        badge = workOutBadge(name, key).then(badgeFromNumbers);
        if (badgeCache.size >= MAX_CACHED_BADGES) badgeCache.delete(badgeCache.keys().next().value);
        badgeCache.set(id, badge);
        badge.catch(() => badgeCache.delete(id));
    }
    return badge;
}

/** 40 bits of PBKDF2-SHA-512 as four word numbers. */
async function workOutBadge(name, key) {
    const utf8 = new TextEncoder();
    const keyBytes = fromCodeText(key, 65);
    if (!keyBytes) throw new Error('Not an event key.');
    const material = await crypto.subtle.importKey('raw', keyBytes, 'PBKDF2', false, ['deriveBits']);
    const bits = new Uint8Array(await crypto.subtle.deriveBits(
        { name: 'PBKDF2', hash: 'SHA-512', salt: utf8.encode('conductor badge 1\n' + name), iterations: BADGE_ROUNDS },
        material, 40));
    const all = bits.reduce((n, b) => n * 256 + b, 0); // 40 bits fit a number exactly
    return [30, 20, 10, 0].map(shift => Math.floor(all / 2 ** shift) % 1024);
}

/**
 * Words and colours for four word numbers (as kept for a joined event).
 * @param {number[]} numbers
 * @returns {{numbers: number[], text: string, pairs: {text: string, color: string, colorName: string}[]}}
 *   text is "Crimson Falcon, Quiet Harbor"
 */
function badgeFromNumbers(numbers) {
    if (typeof BADGE_ADJECTIVES === 'undefined' || typeof BADGE_NOUNS === 'undefined' ||
        BADGE_ADJECTIVES.length !== 1024 || BADGE_NOUNS.length !== 1024) throw new Error('The badge words are missing.');
    if (!isBadgeNumbers(numbers)) throw new Error('Not a badge.');
    const capital = (word) => word[0].toUpperCase() + word.slice(1);
    const pair = (adjective, noun) => {
        const [colorName, color] = BADGE_COLORS[(adjective + noun) % BADGE_COLORS.length];
        return { text: capital(BADGE_ADJECTIVES[adjective]) + ' ' + capital(BADGE_NOUNS[noun]), color, colorName };
    };
    const pairs = [pair(numbers[0], numbers[1]), pair(numbers[2], numbers[3])];
    return { numbers, text: pairs[0].text + ', ' + pairs[1].text, pairs };
}

// ─── Event keys (organizer's phone) ─────────────────────────────────────────
//
// One key per event, in its own database. The private half leaves this file
// only inside the locked backup (exportLocked). It is stored as raw bytes, so
// even a whole record run through JSON.stringify shows nothing of it.
//
// A record: {key, name, secret, createdAt, usedAt, keep, backedUpAt, scripts,
// taken, sealedSinceImport, heldUntil}
//   scripts   [{id, revision, signedMinutes, sig, endsAt}], the last signed copy
//   taken     Map of script id to the highest revision number given out, which
//             is ahead of `scripts` while a signature is being made
//   sealedSinceImport   script ids sealed since a key file was read in, or null
//             when none ever was
//   heldUntil a key file may not make a key already here expire before this

const EVENT_KEY_DB_NAME = 'conductor-event-keys';
const EVENT_KEY_DB_VERSION = 1;
const EVENT_KEY_STORE = 'keys';

const KEY_KEPT_AFTER_END_MS = 7 * DAY_MS;       // or after the last signing, if later
const KEY_KEPT_UNUSED_MS = 30 * DAY_MS;         // nothing signed yet, so no end known
const KEY_KEPT_AFTER_USE_MS = 365 * DAY_MS;     // whatever end the scripts claim

/** Passphrase letters: 32, without I, L, O and U, which are read as others. */
const PASSPHRASE_LETTERS = 'ABCDEFGHJKMNPQRSTVWXYZ0123456789';
const KEY_FILE_PREFIX = 'conductor-key1_';
const MAX_KEY_FILE_CHARS = 200000;

/** A backup may be older than codes already sent out. The next copy of each
 *  script skips this many revision numbers, so it does not look like an old one,
 *  and some more at random: two phones may start from the same backup. */
const REVISIONS_SKIPPED_AFTER_IMPORT = 100;
const MORE_REVISIONS_SKIPPED = 900;

/** When a stored key is deleted, or null for one the organizer chose to keep. */
function keyExpiresAt(record) {
    if (record.keep) return null;
    const times = record.scripts.flatMap(s => [s.endsAt, s.signedMinutes * MINUTE_MS]).filter(Number.isFinite);
    const at = times.length
        ? Math.min(Math.max(...times) + KEY_KEPT_AFTER_END_MS, record.usedAt + KEY_KEPT_AFTER_USE_MS)
        : record.usedAt + KEY_KEPT_UNUSED_MS;
    return Math.max(at, record.heldUntil);
}

function isKeyExpired(record, now) {
    const at = keyExpiresAt(record);
    return at !== null && at <= now;
}

/**
 * A key read from a file, added to what this phone holds under the same key.
 * The file may be old, or made by someone who means harm: nothing already here
 * is removed, taken back to an earlier revision or made to expire sooner.
 */
function mergeImportedKey(here, incoming) {
    if (!here) return incoming;
    const scripts = here.scripts.slice();
    for (const s of incoming.scripts) {
        const i = scripts.findIndex(o => o.id === s.id);
        if (i < 0) scripts.push(s);
        else if (s.revision > scripts[i].revision) scripts[i] = { ...s, endsAt: Math.max(s.endsAt, scripts[i].endsAt) };
    }
    return { ...here, usedAt: incoming.usedAt, scripts, sealedSinceImport: [], heldUntil: keyExpiresAt({ ...here, keep: false }) };
}

/**
 * The script as eventToText writes it: only what the app knows and can show.
 * Steps without an id get one from their place, so the same words always give
 * the same text.
 * @throws {Error} when it is not a script that can be played
 */
function textToSign(text) {
    const data = JSON.parse(text);
    if (!isRecord(data) || hasOwnField(data, 'scripts')) throw new Error('Only one script at a time can be signed.');
    if (Array.isArray(data.timeline)) {
        data.timeline = data.timeline.map((step, i) => isRecord(step) ? { ...step, id: step.id ?? 's' + (i + 1) } : step);
    }
    return eventToText(embeddedEventToEvent(validateAndComplete(data)));
}

/** What the page may see of a stored key: never the private half. */
function publicKeyInfo(record) {
    return {
        key: record.key, name: record.name, createdAt: record.createdAt, keep: record.keep,
        expiresAt: keyExpiresAt(record), backedUpAt: record.backedUpAt,
        scripts: record.scripts.map(s => ({ id: s.id, revision: s.revision })),
    };
}

/** @returns {Promise<{key, name, privateKey}>} signer for sealText */
async function signerFor(record) {
    const point = fromCodeText(record.key, 65);
    const privateKey = await crypto.subtle.importKey('jwk', {
        kty: 'EC', crv: 'P-256',
        x: toCodeText(point.slice(1, 33)), y: toCodeText(point.slice(33)), d: toCodeText(new Uint8Array(record.secret)),
    }, SIGN_KEY_TYPE, false, ['sign']);
    return { key: record.key, name: record.name, privateKey };
}

/** Four groups of four letters: 80 bits. */
function newPassphrase() {
    const letters = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => PASSPHRASE_LETTERS[b & 31]).join('');
    return letters.match(/.{4}/g).join('-');
}

/** Forgive case, spaces, dashes and look-alike letters when it is typed in. */
function tidyPassphrase(typed) {
    return String(typed).toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
}

/** Ask the browser not to clear this app's storage by itself. Some browsers ask
 *  the person, so nothing may wait for the answer. */
async function askToKeepStorage() {
    try { return await navigator.storage.persist(); } catch (e) { return false; }
}

function openKeyDB() {
    return new Promise((resolve, reject) => {
        const req = indexedDB.open(EVENT_KEY_DB_NAME, EVENT_KEY_DB_VERSION);
        req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(EVENT_KEY_STORE)) db.createObjectStore(EVENT_KEY_STORE, { keyPath: 'key' });
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

/**
 * The event keys held on this phone. Every method rejects when the browser
 * offers no storage or no WebCrypto: the page then shares unsigned.
 */
function createEventKeys() {
    /** @type {IDBDatabase|null} */
    let db = null;
    /** @type {Promise<IDBDatabase>|null} */
    let opening = null;
    /** Seals run one after another, or two presses at once would make two
     *  different texts with one revision number. */
    let sealing = Promise.resolve();

    function ensureDB() {
        if (db) return Promise.resolve(db);
        if (!opening) {
            opening = openKeyDB().then((d) => {
                // Another tab clearing this phone must not wait for us.
                d.onversionchange = () => { d.close(); if (db === d) db = null; };
                db = d;
                opening = null;
                return d;
            }, (e) => { opening = null; throw e; });
        }
        return opening;
    }

    /** Close the connection so the database can be deleted. Reopens on next use. */
    async function close() {
        if (opening) { try { await opening; } catch (e) { /* nothing to close */ } }
        if (db) { db.close(); db = null; }
    }

    /** One transaction: `work` gets the store and may return a request whose
     *  result is wanted. */
    async function inStore(mode, work) {
        const database = await ensureDB();
        return new Promise((resolve, reject) => {
            const tx = database.transaction(EVENT_KEY_STORE, mode);
            const req = work(tx.objectStore(EVENT_KEY_STORE));
            tx.oncomplete = () => resolve(req ? req.result : undefined);
            tx.onerror = tx.onabort = () => reject(tx.error);
        });
    }

    const noKeyError = () => codedError('NO_KEY', 'This phone no longer holds the key for this event.');

    async function load(key) {
        const record = await inStore('readonly', store => store.get(key));
        if (!record || isKeyExpired(record, Date.now())) throw noKeyError();
        return record;
    }

    /** Change a stored key in one transaction; does nothing if it is gone by now.
     *  @returns {Promise<any>} what `edit` returned */
    async function change(key, edit) {
        let answer;
        await inStore('readwrite', store => {
            const req = store.get(key);
            req.onsuccess = () => { if (req.result) { answer = edit(req.result); store.put(req.result); } };
        });
        return answer;
    }

    /**
     * Make a key for a new event. The name is part of the badge, so it stays
     * with the key for good.
     * @param {string} name
     * @returns {Promise<Object>} see publicKeyInfo
     * @throws {Error} err.code 'BAD_NAME', with a sentence for the person
     */
    async function create(name) {
        const problem = eventNameProblem(name);
        if (problem) throw codedError('BAD_NAME', problem);
        const pair = await crypto.subtle.generateKey(SIGN_KEY_TYPE, true, ['sign', 'verify']);
        const { d } = await crypto.subtle.exportKey('jwk', pair.privateKey);
        const now = Date.now();
        const record = {
            key: toCodeText(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))),
            name: cleanEventName(name),
            secret: fromCodeText(d, 32).buffer,
            createdAt: now, usedAt: now, keep: false, backedUpAt: null, scripts: [],
            taken: new Map(), sealedSinceImport: null, heldUntil: 0,
        };
        await inStore('readwrite', store => { store.put(record); });
        askToKeepStorage(); // not awaited
        return publicKeyInfo(record);
    }

    /** @returns {Promise<Object|null>} null when missing or expired */
    async function get(key) {
        const record = await inStore('readonly', store => store.get(key));
        return record && !isKeyExpired(record, Date.now()) ? publicKeyInfo(record) : null;
    }

    async function list() {
        const all = await inStore('readonly', store => store.getAll());
        return all.filter(r => !isKeyExpired(r, Date.now())).map(publicKeyInfo);
    }

    /** Keep a key after its event, or let it expire again. */
    function setKeep(key, keep) {
        return change(key, record => { record.keep = !!keep; });
    }

    function remove(key) {
        return inStore('readwrite', store => { store.delete(key); });
    }

    /** Delete expired keys. Call at launch. */
    function purge(now = Date.now()) {
        return inStore('readwrite', store => {
            const req = store.getAll();
            req.onsuccess = () => req.result.filter(r => isKeyExpired(r, now)).forEach(r => store.delete(r.key));
        });
    }

    /**
     * Sign a script with an event's key. Sharing the same words again gives the
     * very same text back; changed words get a higher revision number. Signs
     * only what eventToText writes, whatever else the text holds.
     * @param {string} key
     * @param {string} text - eventToText(event)
     * @param {{scriptId?: string, afterRevision?: number}} [opts] - scriptId
     *   from an earlier seal of this script; afterRevision: the revision being
     *   edited, when that copy came from a co-organizer
     * @returns {Promise<{text: string, scriptId: string, revision: number, alreadyOver: boolean}>}
     *   alreadyOver: the script has ended by this phone's clock, perhaps a wrong
     *   date; ask before sharing it
     * @throws {Error} err.code 'NO_KEY' when the key is gone or expired;
     *   'REVISION_LIMIT' when this script id has no numbers left: seal it
     *   without a scriptId
     */
    function seal(key, text, opts = {}) {
        const result = sealing.then(() => sealNow(key, text, opts));
        sealing = result.catch(() => {});
        return result;
    }

    async function sealNow(key, text, { scriptId, afterRevision }) {
        const isNew = !scriptId;
        scriptId = scriptId || newScriptId();
        if (!isScriptId(scriptId)) throw new Error('Not a script id.');
        const after = Number.isInteger(afterRevision) && afterRevision > 0 ? afterRevision : 0;
        const words = textToSign(text);
        const record = await load(key);
        const signer = await signerFor(record);
        const answer = (sealedText, revision, endsAt) => ({ text: sealedText, scriptId, revision, alreadyOver: endsAt <= Date.now() });

        const last = record.scripts.find(s => s.id === scriptId);
        if (last && last.revision >= after) {
            const again = joinSigned(bodyToSign(words, signer, { scriptId, ...last }), last.sig);
            const opened = await openScript(again);
            if (opened.state === 'signed') return answer(again, last.revision, opened.endsAt);
        }
        const revision = await takeRevision(key, scriptId, after, isNew);
        const signedMinutes = Math.floor(Date.now() / MINUTE_MS);
        const sealed = await sealText(words, signer, { scriptId, revision, signedMinutes });
        const { endsAt } = await openScript(sealed);
        await change(key, r => {
            r.usedAt = Date.now();
            r.heldUntil = 0; // the organizer's own signing decides again
            const known = r.scripts.find(s => s.id === scriptId);
            if (known && known.revision > revision) return; // another tab was faster
            r.scripts = r.scripts.filter(s => s !== known);
            r.scripts.push({ id: scriptId, revision, signedMinutes, sig: sealed.slice(-88, -2), endsAt });
        });
        return answer(sealed, revision, endsAt);
    }

    /**
     * Take note of the revision numbers in a code signed with a key held here,
     * so the next copy from this phone counts as newer than a co-organizer's.
     * Never lowers a number.
     * @param {Object} opened - openCode result; anything not 'signed' is ignored
     */
    async function noteSeen(opened) {
        const scripts = signedScriptsIn(opened);
        if (scripts.length) await change(opened.key, r => {
            for (const { scriptId, revision } of scripts) {
                if (revision > (r.taken.get(scriptId) || 0)) r.taken.set(scriptId, revision);
            }
        });
    }

    /** Give out the next revision number. Read and written in one transaction,
     *  so two tabs can never sign different words under one number. */
    async function takeRevision(key, scriptId, after, isNew) {
        const revision = await change(key, r => {
            const last = r.scripts.find(s => s.id === scriptId);
            const highest = Math.max(last ? last.revision : 0, r.taken.get(scriptId) || 0);
            const skips = !isNew && r.sealedSinceImport && !r.sealedSinceImport.includes(scriptId);
            const skipped = skips ? REVISIONS_SKIPPED_AFTER_IMPORT + crypto.getRandomValues(new Uint16Array(1))[0] % MORE_REVISIONS_SKIPPED : 0;
            const next = Math.max(highest + skipped, after) + 1;
            if (next > MAX_REVISION) return 0;
            r.taken.set(scriptId, next);
            if (r.sealedSinceImport) r.sealedSinceImport.push(scriptId);
            return next;
        });
        if (revision === undefined) throw noKeyError();
        if (revision === 0) throw codedError('REVISION_LIMIT', 'This script has no version numbers left. Share it as a new script.');
        return revision;
    }

    /**
     * A locked copy of the key, to back up or to let a co-organizer sign too.
     * Show the passphrase; it is not stored and cannot be recovered.
     * @returns {Promise<{filename: string, text: string, passphrase: string}>}
     */
    async function exportLocked(key) {
        const record = await load(key);
        const passphrase = newPassphrase();
        const inside = JSON.stringify({
            key: record.key, name: record.name, secret: toCodeText(new Uint8Array(record.secret)),
            createdAt: record.createdAt, scripts: record.scripts,
        });
        const text = KEY_FILE_PREFIX + await lockBytes(new TextEncoder().encode(inside), tidyPassphrase(passphrase));
        return { filename: 'conductor-event-key.txt', text, passphrase };
    }

    /** Note that a file made by exportLocked has left the app, today. */
    function setBackedUp(key) {
        return change(key, record => { record.backedUpAt = Date.now(); });
    }

    /**
     * Take in a file made by exportLocked. A key already here only ever gains by it.
     * @returns {Promise<Object>} see publicKeyInfo
     * @throws {Error} with a plain sentence
     */
    async function importLocked(text, passphrase) {
        const file = String(text).trim();
        if (!file.startsWith(KEY_FILE_PREFIX) || file.length > MAX_KEY_FILE_CHARS) throw new Error('This is not a Conductor event key file.');
        let bytes;
        try {
            bytes = await unlockBytes(file.slice(KEY_FILE_PREFIX.length), tidyPassphrase(passphrase), KDF_ROUNDS_V1F);
        } catch (e) {
            throw new Error(e.message === 'Wrong password' ? 'Wrong passphrase, or the file is damaged.' : 'This key file is damaged.');
        }
        const incoming = await readKeyFile(bytes);
        const now = Date.now();
        await inStore('readwrite', store => {
            const req = store.get(incoming.key);
            req.onsuccess = () => {
                const merged = mergeImportedKey(req.result, incoming);
                // Expired: then so is a copy still lying here.
                if (isKeyExpired(merged, now)) store.delete(merged.key); else store.put(merged);
            };
        });
        const info = await get(incoming.key);
        if (!info) throw new Error('This key has expired: its event ended more than 7 days ago.');
        askToKeepStorage(); // not awaited
        return info;
    }

    return { create, get, list, seal, noteSeen, setKeep, remove, purge, exportLocked, setBackedUp, importLocked, close };
}

/** Check an unlocked key file field by field; it may come from anyone. */
async function readKeyFile(bytes) {
    try {
        const data = JSON.parse(new TextDecoder().decode(bytes));
        const secret = fromCodeText(data.secret, 32);
        if (!fromCodeText(data.key, 65) || !secret) throw new Error('bad field');
        const now = Date.now();
        const record = {
            key: data.key, name: data.name, secret: secret.buffer,
            createdAt: Number.isFinite(data.createdAt) ? data.createdAt : now,
            usedAt: now, keep: false, backedUpAt: now,
            scripts: data.scripts.filter(s => isScriptId(s.id) && isWholeNumber(s.revision, MAX_REVISION) &&
                isWholeNumber(s.signedMinutes, MAX_SIGNED_MINUTES) && fromCodeText(s.sig, 64) && Number.isFinite(s.endsAt))
                .map(({ id, revision, signedMinutes, sig, endsAt }) => ({ id, revision, signedMinutes, sig, endsAt })),
            taken: new Map(), sealedSinceImport: [], heldUntil: 0,
        };
        // Sign something and open it again: both halves must belong together and
        // the name be one this app signs, or its codes would not check out.
        const probe = '{"title":"","ev":{}}';
        await sealText(probe, await signerFor(record), { scriptId: 'probe', revision: 1, signedMinutes: 1 });
        return record;
    } catch (e) {
        throw new Error('This key file is damaged.');
    }
}
