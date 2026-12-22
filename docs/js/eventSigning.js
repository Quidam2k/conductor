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
const MAX_REVISION = 1e9;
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

/** False on pages without WebCrypto (plain http, very old browsers). */
function canCheckSignatures() {
    return typeof crypto !== 'undefined' && !!crypto && !!crypto.subtle;
}

async function hashText(text) {
    return toCodeText(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))));
}

// ─── Event names ────────────────────────────────────────────────────────────

// Control characters, line breaks, direction marks and invisible spaces.
const HIDDEN_CHARS = '[\\u0000-\\u001F\\u007F-\\u009F\\u061C\\u200B\\u200E\\u200F\\u2028-\\u202E\\u2060-\\u2069\\uFEFF]';

/** An event name ready to sign: one trimmed line with nothing hidden in it. */
function cleanEventName(value) {
    const line = String(value ?? '').normalize('NFC')
        .replace(new RegExp(HIDDEN_CHARS, 'g'), ' ')
        .replace(/[\uD800-\uDFFF]/gu, '') // halves of broken characters
        .replace(/\s+/g, ' ').trim();
    return Array.from(line).slice(0, MAX_EVENT_NAME_CHARS).join('').trim() || 'Conductor event';
}

/** True for a name cleanEventName could have made. */
function isCleanEventName(value) {
    return typeof value === 'string' && value !== '' && value === value.trim() &&
        Array.from(value).length <= MAX_EVENT_NAME_CHARS &&
        !new RegExp(HIDDEN_CHARS).test(value) && !/[\uD800-\uDFFF]/u.test(value);
}

// ─── Seal and open one script ───────────────────────────────────────────────

const SCRIPT_ID = /^[A-Za-z0-9]{4,24}$/;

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
    if (typeof ev.s !== 'string' || !SCRIPT_ID.test(ev.s)) return null;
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
    return ev && { body, sigBytes, ev };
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
 * The signature's own facts (key, name, scriptId, revision, signedAt, hash) are
 * null unless state is 'signed', so an unproved claim cannot be shown by
 * mistake. `event` is null when the script cannot be played; `problem` says why.
 *
 * @param {string} text - exact JSON text (originalText of a decoded event)
 */
async function openScript(text) {
    const result = {
        kind: 'script', state: 'changed', text, event: null, problem: null, endsAt: null,
        key: null, name: null, scriptId: null, revision: null, signedAt: null, hash: null,
    };
    try {
        const data = typeof text === 'string' ? JSON.parse(text) : null;
        if (!isRecord(data)) throw new Error('This is not a script.');
        if (hasOwnField(data, 'scripts')) throw new Error('Several scripts where one was expected.');
        try {
            const event = decodeText(text);
            result.endsAt = new Date(embeddedEventToEvent(event).endTime).getTime();
            result.event = event;
        } catch (e) {
            result.problem = e.message;
        }
        if (!hasOwnField(data, 'sig') && !hasOwnField(data, 'ev')) {
            result.state = 'unsigned';
            return result;
        }
        const signed = splitSigned(text);
        if (!signed) return result;
        const state = canCheckSignatures() ? await checkSignature(signed) : 'uncheckable';
        if (state === 'signed') {
            const { key, name, scriptId, revision, signedMinutes } = signed.ev;
            // The hash leaves the signature out: signing the same words twice
            // gives two signatures, and that is not two versions.
            const hash = await hashText(signed.body);
            Object.assign(result, { key, name, scriptId, revision, signedAt: signedMinutes * MINUTE_MS, hash });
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
