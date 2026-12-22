// Events that hold several scripts, and signing what this phone shares.
//
// A draft belongs to an event through these fields (eventFields below):
//   eventId     groups the drafts of one event on this phone; never leaves it
//   eventName   fixed once there is a key, because the badge comes from both
//   eventKey    public half of the key; the private half stays in eventKeys
//   scriptId, revision, signedStart   from the last signed copy
// and `signing`: 'on', 'off', or missing in a draft from before signing.

// ═══════════════════════════════════════════════════════════════════════════
// What is being shared
// ═══════════════════════════════════════════════════════════════════════════

/** @type {{event: Object, editor: Object, scripts?: Array, cannotSign?: boolean}|null}
 *  What the editor last built. It counts only while its event is state.event. */
let ownShare = null;

/** Which script the share buttons send: kind 'this', 'other' (with id) or
 *  'whole'. Counts only for the event it was chosen for. */
let shareChoice = { event: null, kind: 'this', id: null };

/** About how much longer a signature makes a link. */
const SIGNATURE_LINK_CHARS = 280;

function currentOwnShare() {
    return ownShare && ownShare.event === state.event ? ownShare : null;
}

/** What the share buttons send as the page stands. A share reads this once, when
 *  its button is pressed, and hands it on: it may change while the code is made. */
function currentChoice() {
    return shareChoice.event === state.event ? shareChoice : { event: state.event, kind: 'this', id: null };
}

function signsShare(own) {
    return !!own && own.editor.signing === 'on' && !own.cannotSign && canCheckSignatures();
}

const eventFields = (from) => ({
    eventId: from.eventId || null,
    eventName: from.eventName || '',
    eventKey: from.eventKey || null,
    scriptId: from.scriptId || null,
    revision: from.revision || null,
    signedStart: from.signedStart || null,
});

/** The name a new event gets when nobody typed one. Never refused. */
function eventNameFor(holder) {
    if (holder.eventName) return holder.eventName;
    const seen = cleanEventName(String(holder.title || '').replace(EMOJI_OR_HIDDEN, (m, emoji) => emoji || ''));
    return eventNameProblem(seen) ? 'Event' : seen;
}

/**
 * The scripts that can be sent instead of the one on screen, that one included.
 * Empty when there is no other.
 * @returns {Promise<Array<{id: string, title: string, event: Object|null, isThis: boolean}>>}
 *     event is null for a draft that is not finished
 */
async function shareableScripts() {
    const own = currentOwnShare();
    if (own) {
        own.scripts = await scriptsOfEvent(own);
        return own.scripts.length > 1 ? own.scripts : [];
    }
    const code = currentCode();
    if (!code || !code.whole || code.lockedCode) return [];
    return code.whole.opened.scripts.map((s, i) => ({
        id: String(i), title: s.event ? String(s.event.title) : 'Script ' + (i + 1), event: s.event,
        text: s.text, isThis: i === code.whole.index,
    }));
}

/** Every script of the event being edited, in the order they were made. */
async function scriptsOfEvent(own) {
    const { editor } = own;
    const mine = { id: 'this', title: own.event.title, event: own.event, holder: editor, isThis: true };
    await catchUp(editor);
    if (!editor.eventId) return [mine];
    const drafts = (await draftManager.listDrafts().catch(() => []))
        .filter(d => d.eventId === editor.eventId)
        .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
    const scripts = drafts.map(d => d.id === editor.draftId ? mine : scriptFromDraft(d, editor.ownLead));
    return scripts.includes(mine) ? scripts : [...scripts, mine];
}

function scriptFromDraft(draft, ownLead) {
    let event = null;
    try {
        const fields = editorFromDraft(draft);
        if (fields.actions.length) event = buildEditorEvent({ ...fields, ownLead });
    } catch (e) { /* not finished: listed, but not offered */ }
    return { id: draft.id, title: draft.title || 'Untitled', event, holder: draft, isThis: false };
}

/** The scripts a choice stands for, out of all scripts of the event. */
const pickScripts = (all, { kind, id }) => kind === 'this' ? all.filter(s => s.isThis)
    : kind === 'other' ? all.filter(s => s.id === id && s.event)
    : all.filter(s => s.event);

/** The same, read again from the drafts. */
async function chosenScripts(own, choice) {
    const all = own.scripts = await scriptsOfEvent(own);
    const chosen = pickScripts(all, choice);
    if (!chosen.length) throw new Error('That script is no longer on this phone.');
    return chosen;
}

/** Title and description of what a choice sends, for the share sheet. */
function sharedThing({ event: onScreen, kind, id } = currentChoice()) {
    const own = currentOwnShare();
    const code = currentCode();
    if (kind === 'whole') {
        const name = own ? eventNameFor(own.editor) : code.whole.opened.name;
        return { title: String(name || onScreen.title), description: '' };
    }
    if (kind === 'other') {
        const event = own ? (own.scripts.find(s => s.id === id) || {}).event : code.whole.opened.scripts[id].event;
        if (event) return { title: String(event.title), description: event.description };
    }
    return onScreen;
}

/** Shares run one after another, so two presses cannot make two keys. */
let sharing = Promise.resolve();

/**
 * The exact text to send for a choice. Scripts made on this phone are
 * signed here. Asks nothing: see readyToShare.
 * @returns {Promise<string>}
 */
async function shareText(choice) {
    const own = currentOwnShare();
    if (own) {
        const text = sharing.then(() => ownShareText(own, choice));
        sharing = text.catch(() => {});
        return text;
    }
    // Somebody else's code is passed on as the exact text it came in, never
    // signed with a key of this phone: writing it again would drop the signature.
    const code = currentCode();
    if (code && code.whole) {
        const { kind, id } = choice;
        const { scripts } = code.whole.opened;
        // Rebuilt, so the notice for older apps is this app's own again
        if (kind === 'whole') return buildSeveralText(scripts.map(s => s.text));
        if (kind === 'other') return scripts[id].text;
    }
    if (code && code.opened.state !== 'unsigned') return code.opened.text;
    return eventToText(state.event);
}

async function ownShareText(own, choice) {
    let chosen = await chosenScripts(own, choice);
    let key = null;
    if (signsShare(own)) {
        try {
            key = await eventKeyFor(own.editor);
        } catch (e) {
            if (e.code === 'KEY_NOT_KEPT' || e.code === 'BAD_NAME') throw e;
            // No storage, or no signing in this browser: there is no event key
            // yet to be missed, so it goes out unsigned and the card says so.
            console.warn('Not signed:', e);
            own.cannotSign = true;
        }
    }
    if (key) chosen = await chosenScripts(own, choice); // a new key clears their script ids
    const texts = [];
    for (const script of chosen) texts.push(key ? await signScript(key, script) : eventToText(script.event));
    return choice.kind === 'whole' ? buildSeveralText(texts) : texts[0];
}

/** Lost keys the person said to replace with a new one. */
const newKeyAllowed = new Set();

/** The event's key, made now if this is its first share or its key is lost. */
async function eventKeyFor(editor) {
    await catchUp(editor);
    const lost = newKeyAllowed.has(editor.eventKey) && !(await eventKeys.get(editor.eventKey)) ? editor.eventKey : null;
    const hasKey = (script) => !!script.eventKey && script.eventKey !== lost;
    const withKey = (eventKey, eventName) => ({ eventKey, eventName, scriptId: null, revision: null });
    // Another script of the event may have been shared since this one opened
    const siblingKey = (now, all) => {
        const sibling = !hasKey(now) && now.eventId && all.find(d => d.eventId === now.eventId && hasKey(d));
        return sibling ? withKey(sibling.eventKey, sibling.eventName) : null;
    };
    await updateDraft(editor, (now, all) => siblingKey(now, all) || {});
    if (hasKey(editor)) return editor.eventKey;
    if (editor.badName) throw codedError('BAD_NAME', editor.badName.problem);

    const before = eventFields(editor);
    const { key, name } = await eventKeys.create(eventNameFor(editor));
    const stored = await updateEvent(editor, (now, all) => hasKey(now) ? {} : siblingKey(now, all) || withKey(key, name));
    if (!stored) {
        // A key no draft knows of would mean a second badge after a reload
        Object.assign(editor, before);
        await eventKeys.remove(key).catch(() => {});
        throw codedError('KEY_NOT_KEPT', 'This phone could not save the event’s new key, so nothing was sent. Make some room on it, then share again.');
    }
    if (editor.eventKey !== key) await eventKeys.remove(key); // another tab was faster
    return editor.eventKey;
}

/**
 * Sign one script. Unchanged since the last time: the same signed text again.
 * Changed: the same script id with the next revision number.
 */
async function signScript(key, script) {
    const { holder } = script;
    const words = eventToText(script.event);
    const idBefore = holder.scriptId || null;
    let sealed;
    try {
        sealed = await eventKeys.seal(key, words, {
            scriptId: holder.scriptId || undefined, afterRevision: holder.revision || undefined,
        });
    } catch (e) {
        if (e.code !== 'REVISION_LIMIT') throw e;
        sealed = await eventKeys.seal(key, words); // as a new script
    }
    await updateDraft(holder, now => {
        // Signed in another tab meanwhile: that id, or that higher number, stands
        const signedElsewhere = now.scriptId !== idBefore
            || (now.scriptId === sealed.scriptId && now.revision > sealed.revision);
        return signedElsewhere ? {}
            : { scriptId: sealed.scriptId, revision: sealed.revision, signedStart: script.event.startTime };
    });
    return sealed.text;
}

// ─── Writing event fields to drafts ─────────────────────────────────────────
// `holder` is the editor state (its draft is draftId) or a stored draft (id).
// `fields` is what to set, or a function giving that from a script's event
// fields as they are now and the list of all drafts.

const fieldsFrom = (fields, now, all) => typeof fields === 'function' ? fields(now, all) : fields;

/** Set fields on every script of the holder's event, making it an event first. */
function updateEvent(holder, fields) {
    const newId = newScriptId();
    return updateDraft(holder, (now, all) => ({ eventId: now.eventId || newId, ...fieldsFrom(fields, now, all) }), true);
}

/**
 * Set fields on the holder and its draft. Event fields another tab has written
 * to the draft since are taken over first, in the same transaction, so a tab
 * that does not know of a key never writes it away.
 * @returns {Promise<boolean>} false when it could not be stored; the person was
 *     told, and the holder has the fields all the same
 */
async function updateDraft(holder, fields, wholeEvent = false) {
    if (holder.saving) await holder.saving.catch(() => {});
    const id = holder.draftId || holder.id;
    const withFields = (from, all) => {
        const now = { ...eventFields(from), signing: from.signing };
        return { ...now, ...fieldsFrom(fields, now, all) };
    };
    let mine = null, stored = null, savedEvent = holder.savedEvent, written = true;
    const settle = (all) => {
        stored = all.find(d => d.id === id);
        if (stored) savedEvent = draftEventText(stored);
        mine = withFields(stored && savedEvent !== holder.savedEvent ? stored : holder, all);
    };
    const toStore = (draft, { signing, ...rest }) => {
        if (signing && signing !== 'old') rest.signing = signing;
        return draftEventText({ ...draft, ...rest }) === draftEventText(draft) ? null : rest;
    };
    try {
        await draftManager.updateDrafts((draft, all) => {
            if (!mine) settle(all);
            if (draft.id === id) return toStore(draft, mine);
            return wholeEvent && draft.eventId === mine.eventId ? toStore(draft, withFields(draft, all)) : null;
        });
        if (stored) savedEvent = draftEventText(stored);
    } catch (e) {
        written = false;
        draftNotSaved(e);
    }
    if (!mine) settle([]); // no drafts, or no storage
    Object.assign(holder, mine, { signing: mine.signing || holder.signing, savedEvent });
    return written;
}

/** Take over what another tab has written to the editor's draft since. */
async function catchUp(editor) {
    if (editor.saving) await editor.saving.catch(() => {}); // a new draft gets its id
    if (editor.draftId) await updateDraft(editor, {});
}

// ─── Questions before sharing ───────────────────────────────────────────────

/** Start times of finished events the person already said to share anyway. */
const pastStartsAllowed = new Set();

/**
 * Ask what has to be asked before this phone signs something. Most shares ask
 * nothing. Changes nothing: going back leaves the script and its event as they were.
 * @returns {Promise<boolean>} false when the person wants to go back
 */
async function readyToShare(choice = currentChoice()) {
    const own = currentOwnShare();
    if (own) await catchUp(own.editor);
    if (!signsShare(own)) return true;
    const { editor } = own;

    const lost = editor.eventKey && !(await eventKeys.get(editor.eventKey)) ? editor.eventKey : null;
    if (lost && !(await askConfirm('This phone no longer holds the key for “' + eventNameFor(editor) + '”. '
        + 'Sharing now makes a new key and a new badge. People who joined with the old badge will be told '
        + 'this is not from their event, so announce the new one.', 'Make a new badge', 'Go back', true))) return false;

    // Asked once per start time. Handing a running event to a latecomer signs
    // nothing new, so it asks nothing.
    for (const { title, event, holder } of await chosenScripts(own, choice)) {
        const { startTime, endTime } = event;
        const now = Date.now();
        if (!(new Date(startTime).getTime() < now) || pastStartsAllowed.has(startTime)) continue;
        if (holder.signedStart === startTime && new Date(endTime).getTime() > now) continue;
        if (!(await askConfirm('“' + title + '” starts ' + startDisplay(event)
            + ', which has already passed. Sign and share it anyway?', 'Share anyway', 'Go back', true))) return false;
        pastStartsAllowed.add(startTime);
    }
    if (lost) newKeyAllowed.add(lost);
    return true;
}

// ═══════════════════════════════════════════════════════════════════════════
// Review step and share overlay: what to share, and its signature
// ═══════════════════════════════════════════════════════════════════════════

let partsTurn = 0;

/** Draw the choices and the signature card wherever they show now. */
async function drawEventParts() {
    const turn = ++partsTurn;
    const event = state.event;
    try {
        const scripts = await shareableScripts();
        const own = currentOwnShare();
        const info = own && own.editor.eventKey ? await eventKeys.get(own.editor.eventKey).catch(() => null) : null;
        if (turn !== partsTurn || event !== state.event) return;
        for (const place of ['review', 'share']) {
            drawShareChoices($(place + '-choices'), scripts, place);
            drawSignatureCard($(place + '-event'), own, info);
        }
    } catch (e) {
        console.warn('Event details not drawn:', e);
    }
}

function drawShareChoices(box, scripts, place) {
    box.style.display = scripts.length > 1 ? '' : 'none';
    const list = box.querySelector('.ev-choice-list');
    const hadFocus = list.contains(document.activeElement);
    list.textContent = '';
    if (scripts.length < 2) return;

    const chosen = currentChoice();
    const ready = scripts.filter(s => s.event);
    const startsDiffer = new Set(ready.map(s => s.event.startTime)).size > 1;
    const add = (kind, id, text, enabled = true) => {
        const label = document.createElement('label');
        const radio = document.createElement('input');
        radio.type = 'radio';
        radio.name = place + '-choice';
        radio.dataset.kind = kind;
        radio.dataset.id = id;
        radio.disabled = !enabled;
        radio.checked = kind === chosen.kind && (kind !== 'other' || id === chosen.id);
        const span = document.createElement('span');
        span.textContent = text;
        label.append(radio, span);
        list.appendChild(label);
        if (radio.checked && hadFocus) radio.focus();
    };
    const line = (s) => s.title + (s.event ? (startsDiffer ? ' (starts ' + startDisplay(s.event) + ')' : '') : ' (not finished)');
    const [mine] = scripts.filter(s => s.isThis);
    add('this', mine.id, 'This script: ' + line(mine));
    add('whole', '', ready.length === scripts.length
        ? 'The whole event: ' + scripts.length + ' scripts'
        : 'The whole event: ' + ready.length + ' of ' + scripts.length + ' scripts', ready.length > 1);
    for (const s of scripts) if (!s.isThis) add('other', s.id, 'Only ' + line(s), !!s.event);
}

/** The signature part of a share: what happens, the badge, and the way out. */
function drawSignatureCard(box, own, info) {
    const part = (name) => box.querySelector('.ev-' + name);
    const show = (name, on) => { part(name).style.display = on ? '' : 'none'; };
    const code = currentCode();
    const passedOn = !own && !!code && code.opened.state === 'signed';
    box.style.display = own || passedOn ? '' : 'none';
    if (!own) {
        part('line').textContent = 'Somebody else signed this. It goes out exactly as you got it.';
        ['recordings', 'signed', 'name-field', 'unsigned-row', 'buttons'].forEach(name => show(name, false));
        return;
    }

    const { signing, eventKey } = own.editor;
    const able = canCheckSignatures() && !own.cannotSign;
    const signs = signing === 'on' && able;
    part('line').textContent =
        !able ? 'This page can’t sign scripts, so this goes out unsigned.'
        : signing === 'old' ? 'Not signed. This script was made before Conductor signed scripts.'
        : signing === 'off' ? 'Goes out unsigned: nobody can check who made it. '
            + (info ? 'This phone still holds the event’s key.' : 'This phone keeps no key for it.')
        : info ? 'Scripts you share are signed. This phone keeps a key that shows it made this event.'
        : eventKey ? 'The key for this event is no longer on this phone. Sharing makes a new key and a new badge.'
        : 'Sharing signs this script. This phone then keeps a key that shows it made this event.';

    const voice = packManager.getSyntheticPackId();
    show('recordings', pickScripts(own.scripts, currentChoice()).some(s => s.event.timeline.some(step => step.pack === voice)));

    show('signed', signs && !!info);
    if (signs && info) {
        part('name').textContent = info.name;
        drawBadge(part('badge'), info);
    }
    show('name-field', signs && !eventKey);
    show('name-note', $('chk-encrypt').checked);
    const nameInput = part('name-input');
    const { badName } = own.editor;
    if (document.activeElement !== nameInput) nameInput.value = badName ? badName.typed : eventNameFor(own.editor);
    part('name-error').textContent = badName ? badName.problem : '';
    show('unsigned-row', able);
    part('unsigned').checked = signing !== 'on';
    show('buttons', able);
    show('backup', signs && !!info);
    show('backup-note', signs && !!info);
    show('delete-key', signing === 'off' && !!info);
}

/** Turn signing on or off for this script, and for the rest of its event. */
async function setSigning(editor, signing) {
    if (editor.eventId) await updateEvent(editor, { signing });
    else await updateDraft(editor, { signing });
}

/** After anything that changes what goes out: the card, and the code on show. */
async function refreshShare() {
    if ($('qr-display-overlay').style.display === 'flex') await drawShareCode();
    await drawEventParts();
}

for (const place of ['review', 'share']) {
    $(place + '-choices').addEventListener('change', async (e) => {
        const { kind, id } = e.target.dataset;
        const before = currentChoice();
        shareChoice = { event: state.event, kind, id };
        if (place === 'share') blankShareCode();
        if (place === 'share' && !(await readyToShare().catch(() => true))) shareChoice = before;
        await refreshShare();
    });
    $(place + '-event').addEventListener('change', async (e) => {
        const own = currentOwnShare();
        if (!own) return;
        if (e.target.classList.contains('ev-unsigned')) {
            if (place === 'share') blankShareCode();
            await setSigning(own.editor, e.target.checked ? 'off' : 'on');
            if (place === 'share' && !(await readyToShare().catch(() => true))) await setSigning(own.editor, 'off');
            await refreshShare();
        } else if (e.target.classList.contains('ev-name-input')) {
            const typed = e.target.value;
            const problem = eventNameProblem(typed);
            own.editor.badName = problem ? { typed, problem } : null; // sharing waits until it is fixed
            $(place + '-event').querySelector('.ev-name-error').textContent = problem || '';
            if (!problem && !own.editor.eventKey) {
                const eventName = cleanEventName(typed);
                await updateEvent(own.editor, now => now.eventKey ? {} : { eventName });
            }
        }
    });
    $(place + '-event').addEventListener('click', async (e) => {
        const own = currentOwnShare();
        const button = e.target.closest('button');
        if (!own || !button) return;
        if (button.classList.contains('ev-delete-key')) {
            await deleteEventKey(own.editor.eventKey);
            await drawEventParts();
        } else {
            await openKeyPanel(own.editor.eventKey, own.editor);
            if (button.classList.contains('ev-backup')) await makeBackup();
        }
    });
}

// ─── Share overlay ──────────────────────────────────────────────────────────

/** What had the focus before the overlay opened. */
let shareOpener = null;

/** Open the QR overlay for the current choice. */
async function openShareOverlay(opener) {
    const choice = currentChoice();
    if (!(await encodedToShare(choice))) return;
    shareChoice = choice;
    shareOpener = opener;
    await showQRDisplay();
    await refreshShare();
}

let codeTurn = 0;

/** Take the code on show away while the next one is made: nobody should scan
 *  what is no longer chosen. */
function blankShareCode() {
    codeTurn++;
    $('qr-display-canvas').style.display = 'none';
    $('qr-display-warning').textContent = 'Making the code...';
    $('qr-display-warning').style.display = '';
}

/** Draw the code for the current choice: still, or moving when it is too long. */
async function drawShareCode() {
    blankShareCode();
    const turn = codeTurn;
    const choice = currentChoice();
    const canvas = $('qr-display-canvas');
    const note = $('qr-display-warning');
    let encoded = null;
    try {
        encoded = await getShareEncoded(choice);
    } catch (e) {
        note.textContent = 'Could not make a code. ' + e.message;
    }
    if (turn !== codeTurn) return;
    $('qr-display-title').textContent = sharedThing(choice).title;
    const still = !!encoded && drawShareQR(canvas, shareBaseUrl() + '#' + encoded);
    if (encoded && !still) {
        note.textContent = 'This is too long for a still code, so it moves. The other phone scans it from inside Conductor, with Scan QR Code.';
        playMovingCode(canvas, encoded, () => turn === codeTurn);
    }
    canvas.classList.toggle('moving', !!encoded && !still);
    canvas.style.display = encoded ? '' : 'none';
    note.style.display = still ? 'none' : '';
}

/** Run the animated beam on a canvas until its overlay closes or `wanted` says no. */
function playMovingCode(canvas, encoded, wanted) {
    const frames = createBeamEncoder(new TextEncoder().encode(encoded), { blockSize: beamSender.blockSize, payloadType: 'event' });
    const size = Math.min(Math.floor(window.innerWidth * 0.8), 480);
    canvas.style.width = canvas.style.height = '';
    const draw = () => QrCreator.render({
        text: frames.nextFrame(), radius: 0, ecLevel: 'L', fill: '#000000', background: '#ffffff', size,
    }, canvas);
    draw();
    const timer = setInterval(() => {
        if (wanted() && $('qr-display-overlay').style.display !== 'none') draw();
        else clearInterval(timer);
    }, Math.round(1000 / beamSender.fps));
}

for (const id of ['btn-show-qr', 'btn-share-qr-preview', 'btn-share-qr-practice', 'btn-share-qr-live']) {
    const button = $(id);
    button.addEventListener('click', () => openShareOverlay(button));
}

// ═══════════════════════════════════════════════════════════════════════════
// Several scripts in one event
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Drafts by event, for the list: newest first, an event standing where its
 * newest script does. Keys whose drafts are all gone come last.
 * @returns {Array<{id: string|null, drafts: Object[], key: string|null, info: Object|null}>}
 *     id is null for a draft with no event
 */
function groupByEvent(drafts, keys) {
    const groups = [];
    const byId = new Map();
    for (const draft of drafts) {
        let group = draft.eventId && byId.get(draft.eventId);
        if (!group) {
            group = { id: draft.eventId || null, drafts: [], key: null, info: null };
            groups.push(group);
            if (group.id) byId.set(group.id, group);
        }
        group.drafts.push(draft);
        group.key = group.key || draft.eventKey || null;
    }
    for (const info of keys) {
        const group = groups.find(g => g.id && g.key === info.key);
        if (group) group.info = info;
        else groups.push({ id: eventIdOfKey(info.key), drafts: [], key: info.key, info });
    }
    return groups;
}

/** The event id for a key whose event has no draft on this phone. */
const eventIdOfKey = (key) => 'key:' + key;

function createEventGroup(group, cards) {
    const name = group.info ? group.info.name : eventNameFor(group.drafts[group.drafts.length - 1]);
    const section = document.createElement('section');
    section.className = 'event-group';
    section.setAttribute('aria-label', 'Event: ' + name);
    const head = document.createElement('div');
    head.className = 'event-group-head';
    const title = document.createElement('h4');
    title.textContent = name;
    const meta = document.createElement('div');
    meta.className = 'draft-card-meta';
    const count = group.drafts.length;
    meta.textContent = (count ? count + ' script' + (count === 1 ? '' : 's') : 'No scripts on this phone')
        + (group.key && !group.info ? ', and its key is no longer here' : '');
    const buttons = document.createElement('div');
    buttons.className = 'draft-card-actions';
    const button = (cls, text) => {
        const b = document.createElement('button');
        b.className = 'btn-small btn-outline ' + cls;
        b.textContent = text;
        b.setAttribute('aria-label', text + ': ' + name);
        b.addEventListener('click', () => cls === 'event-add-btn'
            ? addScriptTo(group.drafts[0] || { ...group, eventId: group.id, eventKey: group.key, eventName: name })
            : openKeyPanel(group.key));
        buttons.appendChild(b);
    };
    button('event-add-btn', 'Add a script');
    if (group.key) button('event-key-btn', 'Event key');
    head.append(title, meta, buttons);
    section.append(head, ...cards);
    return section;
}

/**
 * Start another script in the event of this one: a new script id, with the
 * start time, zone and description copied.
 * @param {Object} from - the editor state or a stored draft
 */
async function addScriptTo(from) {
    // Being in an event is a change, so an old draft is signed from now on
    await updateEvent(from, now => ({
        eventName: now.eventName || eventNameFor(from), signing: now.signing === 'off' ? 'off' : 'on',
    }));
    const { signing } = from;
    // By way of the home screen, so "back" does not land on a review of nothing
    if (state.mode !== 'input') transitionTo('input');
    resetEditorState();
    Object.assign(state.editor, {
        eventId: from.eventId, eventName: from.eventName, eventKey: from.eventKey || null, signing,
        startDateTime: from.startDateTime || '', timezone: from.timezone || '',
        description: from.description || '', copiedDescription: from.description || '',
        note: 'Another script for “' + from.eventName + '”.'
            + (from.startDateTime ? ' The start time and description are copied.' : '')
            + ' Give it its own title, such as the role it is for.',
    });
    transitionTo('editor-info');
}

/** Save a copy: a new script in the same event, or a separate one if it has none. */
async function copyDraft(id) {
    const draft = await draftManager.getDraft(id);
    if (!draft) return;
    const { id: oldId, createdAt, lastModified, scriptId, revision, signedStart, claims, ...rest } = draft;
    const saved = await draftManager.saveDraft({ ...rest, title: String(draft.title || 'Untitled').slice(0, 73) + ' (copy)' });
    await renderDraftList();
    const button = Array.from(document.querySelectorAll('.draft-load-btn')).find(b => b.dataset.draftId === saved.id);
    if (button) button.focus();
}

/** Words for the delete question when the event's key stays behind. */
async function keyOutlivesDraft(id) {
    try {
        const drafts = await draftManager.listDrafts();
        const draft = drafts.find(d => d.id === id);
        if (!draft || !draft.eventKey || drafts.some(d => d !== draft && d.eventId === draft.eventId)) return '';
        const info = await eventKeys.get(draft.eventKey);
        return info ? ' The key for “' + info.name + '” stays on this phone '
            + (info.expiresAt ? 'until ' + dayText(info.expiresAt) : 'until you delete it')
            + ', so you can still add a script to that event.' : '';
    } catch (e) {
        return '';
    }
}

/** How far ahead of this phone's own count a draft file may say its script is. */
const MAX_REVISIONS_AHEAD = 2000;

/**
 * Settle which event an imported draft belongs to. It keeps its event only if
 * this phone holds the event's key, and its script id only if no draft here has
 * it already. Otherwise it is a new script.
 * @param {Object} saved - the stored draft. It is changed in the store only, and
 *     only if another tab has not settled it first
 * @returns {Promise<string>} a line for Step 1
 */
async function settleClaims(saved) {
    const { eventKey, scriptId, revision, signedStart } = saved.claims;
    const settled = { claims: null };
    const info = await eventKeys.get(eventKey).catch(() => null);
    let note = 'This script came from an event whose key is not on this phone, so here it is a new event with its own badge. '
        + 'To keep the old badge, load that event’s locked backup first, then import this file again.';
    if (info) {
        const siblings = (await draftManager.listDrafts()).filter(d => d.id !== saved.id && d.eventKey === info.key);
        const [sibling] = siblings;
        const taken = siblings.some(d => d.scriptId && d.scriptId === scriptId);
        Object.assign(settled, {
            eventId: sibling ? sibling.eventId : eventIdOfKey(info.key), eventKey: info.key, eventName: info.name,
        });
        if (isScriptId(scriptId) && !taken) {
            const known = info.scripts.find(s => s.id === scriptId);
            const limit = (known ? known.revision : 0) + MAX_REVISIONS_AHEAD;
            Object.assign(settled, {
                scriptId, revision: isWholeNumber(revision, limit) ? revision : null,
                signedStart: typeof signedStart === 'string' ? signedStart : null,
            });
        }
        note = 'This script is part of “' + info.name + '”.'
            + (taken ? ' The one it was exported from is still on this phone, so this is a separate script.' : '');
    }
    await draftManager.updateDrafts(d => d.id === saved.id && d.claims ? settled : null);
    return note;
}

$('btn-add-script').addEventListener('click', () => addScriptTo(state.editor));
$('draft-list').addEventListener('click', async (e) => {
    const button = e.target.closest('.draft-copy-btn, .draft-add-btn');
    if (!button) return;
    const id = button.dataset.draftId;
    if (button.classList.contains('draft-copy-btn')) { copyDraft(id).catch(draftNotSaved); return; }
    const draft = await draftManager.getDraft(id);
    if (draft) addScriptTo(draft);
});

// ═══════════════════════════════════════════════════════════════════════════
// Event key panel
// ═══════════════════════════════════════════════════════════════════════════

const keyPanel = {
    key: null,      // the event shown, or null
    editor: null,   // set when opened for the script being shared
    backup: null,   // { key, filename, text } until the panel closes; never the passphrase
    fileText: null, // a backup to load that did not come from the file box
    opener: null,
};

const dayText = (ms) => new Date(ms).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });

async function openKeyPanel(key = null, editor = null) {
    Object.assign(keyPanel, { key, editor, backup: null, fileText: null, opener: document.activeElement });
    $('ek-status').textContent = '';
    $('ek-load-passphrase').value = '';
    $('ek-file').value = '';
    $('ek-file-note').textContent = '';
    $('ek-passphrase-box').style.display = 'none';
    await drawKeyPanel();
    $('event-key-overlay').style.display = 'flex';
    $('event-key-body').scrollTop = 0;
    trapFocus($('event-key-overlay'));
}

/** Open the panel on a backup file the person picked somewhere else. */
async function openKeyPanelWithFile(text) {
    await openKeyPanel();
    keyPanel.fileText = text;
    $('ek-file-note').textContent = 'The backup file is ready. Type its passphrase.';
    $('ek-load-passphrase').focus();
}

function closeKeyPanel() {
    $('event-key-overlay').style.display = 'none';
    $('ek-passphrase').textContent = '';
    $('ek-load-passphrase').value = '';
    keyPanel.backup = keyPanel.fileText = null;
    releaseFocus();
    if ($('qr-display-overlay').style.display === 'flex') {
        // Back to the share overlay, whose own focus trap was let go
        if (shareOpener) shareOpener.focus();
        trapFocus($('qr-display-overlay'));
    }
    if (keyPanel.opener && keyPanel.opener.isConnected) keyPanel.opener.focus();
    if (state.mode === 'input') renderDraftList();
    refreshShare();
}

async function drawKeyPanel() {
    const keys = await eventKeys.list().catch(() => []);
    const { key, editor } = keyPanel;
    const info = keys.find(k => k.key === key) || null;
    $('ek-current').style.display = info ? '' : 'none';
    if (info) {
        $('ek-name').textContent = info.name;
        drawBadge($('ek-badge'), info);
        $('ek-expiry').textContent = info.expiresAt
            ? 'This key is deleted from this phone on ' + dayText(info.expiresAt) + '.' : 'This key stays until you delete it.';
        $('ek-keep').checked = info.keep;
        $('ek-backed-up').textContent = info.backedUpAt ? 'Last backup: ' + dayText(info.backedUpAt) + '.' : 'No backup yet.';
    }
    $('ek-missing').style.display = !info && (key || editor) ? '' : 'none';
    $('ek-missing').textContent = key
        ? 'The key for this event is no longer on this phone. Load its backup below, or share again to make a new badge.'
        : 'This event has no key yet. It gets one the first time you share it signed.';
    $('btn-ek-own-event').style.display = editor && editor.eventId ? '' : 'none';

    const others = keys.filter(k => k.key !== key);
    $('ek-others').style.display = others.length ? '' : 'none';
    const list = $('ek-list');
    list.textContent = '';
    for (const other of others) {
        const button = document.createElement('button');
        button.className = 'btn-outline btn-small';
        button.textContent = other.name;
        button.addEventListener('click', () => {
            keyPanel.key = other.key;
            keyPanel.editor = keyPanel.backup = null;
            $('ek-passphrase-box').style.display = 'none';
            $('ek-passphrase').textContent = '';
            drawKeyPanel().then(() => $('ek-name').focus());
        });
        list.appendChild(button);
    }
}

/** Make a locked copy of the key and show its passphrase, once. */
async function makeBackup() {
    try {
        const { key } = keyPanel;
        const { filename, text, passphrase } = await eventKeys.exportLocked(key);
        keyPanel.backup = { key, filename, text };
        $('ek-passphrase').textContent = passphrase;
        $('ek-passphrase-box').style.display = '';
        $('ek-status').textContent = '';
        await drawKeyPanel();
        $('ek-passphrase-title').focus();
    } catch (e) {
        $('ek-status').textContent = 'No backup was made. ' + e.message;
    }
}

async function loadBackup() {
    const status = $('ek-status');
    const button = $('btn-ek-load');
    const file = $('ek-file').files[0];
    if (!file && !keyPanel.fileText) { status.textContent = 'Choose the backup file first.'; return; }
    button.disabled = true;
    status.textContent = 'Opening…';
    try {
        const info = await eventKeys.importLocked(file ? await file.text() : keyPanel.fileText, $('ek-load-passphrase').value);
        $('ek-load-passphrase').value = '';
        if (!keyPanel.editor) keyPanel.key = info.key;
        status.textContent = 'Loaded the key for “' + info.name + '”. Scripts you share for that event carry its badge.';
        await drawKeyPanel();
    } catch (e) {
        status.textContent = e.message;
    } finally {
        button.disabled = false;
    }
}

/** @returns {Promise<boolean>} false when the person kept it */
async function deleteEventKey(key) {
    const info = await eventKeys.get(key);
    if (!info || !(await askConfirm('Delete the key for “' + info.name + '”? This phone can then no longer sign for that event. '
        + 'Only a locked backup brings the badge back. The event’s drafts stay on this phone, and they still name the event’s key.', 'Delete the key', 'Keep it', true))) return false;
    await eventKeys.remove(key);
    return true;
}

$('btn-event-keys').addEventListener('click', () => openKeyPanel());
$('btn-event-key-close').addEventListener('click', closeKeyPanel);
$('btn-ek-done').addEventListener('click', closeKeyPanel);
$('ek-keep').addEventListener('change', async () => {
    await eventKeys.setKeep(keyPanel.key, $('ek-keep').checked);
    await drawKeyPanel();
});
$('btn-ek-backup').addEventListener('click', makeBackup);
$('btn-ek-save-file').addEventListener('click', async () => {
    const { key, filename, text } = keyPanel.backup;
    const how = await shareOrDownload(new File([text], filename, { type: 'text/plain' }));
    if (how === 'cancelled') return;
    if (how === 'downloaded') $('ek-status').textContent = 'Saved as ' + filename + '.';
    await eventKeys.setBackedUp(key);
    await drawKeyPanel();
});
$('btn-ek-load').addEventListener('click', loadBackup);
$('ek-file').addEventListener('change', () => { $('ek-status').textContent = ''; $('ek-file-note').textContent = ''; });
$('btn-ek-delete').addEventListener('click', async () => {
    if (!(await deleteEventKey(keyPanel.key))) return;
    $('ek-passphrase-box').style.display = 'none';
    $('ek-status').textContent = 'The key is deleted from this phone.';
    await drawKeyPanel();
});
$('btn-ek-own-event').addEventListener('click', async () => {
    const { editor } = keyPanel;
    if (!(await askConfirm('Take this script out of “' + eventNameFor(editor) + '”? It becomes an event of its own '
        + 'and gets a new badge when you share it.', 'Take it out', 'Leave it'))) return;
    await updateDraft(editor, eventFields({}));
    shareChoice = { event: null, kind: 'this', id: null }; // there are no others now
    keyPanel.key = null;
    $('ek-status').textContent = 'This script is now an event of its own.';
    await drawKeyPanel();
});
