// What a code is, who signed it, and the exact words it will speak.

// ═══════════════════════════════════════════════════════════════════════════
// The code the current event came from
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Make an opened code the current event. Every way in ends here: link, paste,
 * camera, file, beam, unlocked code, demo.
 * @param {Object} opened - one script from openCode, or unsignedCopy()
 * @param {Object} [from]
 * @param {string|null} [from.lockedCode] - the v1e_/v1f_ code it was unlocked from
 * @param {{opened: Object, index: number}|null} [from.whole] - the code holding
 *     several scripts that it was picked from
 */
function adoptCode(opened, { lockedCode = null, whole = null } = {}) {
    state.event = embeddedEventToEvent(opened.event);
    // Text-format warnings, for the preview notice (never shared or saved)
    if (opened.event.parseWarnings) state.event.parseWarnings = opened.event.parseWarnings;
    state.codeSource = { event: state.event, opened, lockedCode, whole };
}

/**
 * The code state.event came from, or null for an event built in the editor or
 * taken from a pack: those are other objects, so they never inherit a badge.
 */
function currentCode() {
    return state.event && state.codeSource && state.codeSource.event === state.event ? state.codeSource : null;
}

/**
 * Stands in for an openCode result where there is no code text to check.
 * @param {EmbeddedEvent|null} event
 * @param {string|null} [origin] - 'demo' or 'restarted': made by this phone, so
 *     nobody's signature is missing from it. Null for typed text, which can
 *     come from anybody.
 */
function unsignedCopy(event, origin = null) {
    return { kind: 'script', state: 'unsigned', text: null, event, problem: null, origin };
}

/**
 * Swap in the copy restarted "1 minute from now". It is another script than
 * the one that was signed, so it carries no badge. It stays tied to its locked
 * code: sharing it sends the original, never a plain copy.
 */
function adoptRestart(event) {
    const code = currentCode();
    state.event = event;
    state.codeSource = {
        event, opened: unsignedCopy(null, 'restarted'), lockedCode: code ? code.lockedCode : null, whole: null,
    };
}

/** Goes up with every code opened: a slower earlier one then gives way. */
let openTurn = 0;

/**
 * Check a decoded code and show it on Preview.
 * @param {EmbeddedEvent} embedded - what a decode or parseEventInput returned
 * @param {Object} [from]
 * @param {string|null} [from.lockedCode]
 * @param {string|null} [from.reloadAs] - text that brings it back after a
 *     reload; null when the page's address already does
 * @returns {Promise<boolean>} false when it cannot be played, or the person
 *     moved on while it was being checked
 */
async function showDecoded(embedded, { lockedCode = null, reloadAs = null } = {}) {
    const turn = ++openTurn;
    const gen = enterGen;
    const text = originalText(embedded);
    const opened = text === null ? unsignedCopy(embedded) : await openCode(text);
    if (turn !== openTurn || gen !== enterGen) return false;

    if (!opened.event) {
        if (state.mode !== 'input') transitionTo('input');
        $('input-error').textContent = friendlyError(opened.problem || '');
        return false;
    }
    if (reloadAs) persistLoadedCode(reloadAs);
    else clearLoadedCode();
    adoptCode(opened, { lockedCode });
    state.previewReturnTo = 'input';
    transitionTo('preview');
    return true;
}
