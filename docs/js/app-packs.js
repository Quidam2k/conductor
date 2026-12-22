// ═══════════════════════════════════════════════════════════════════════════
// PACK MANAGER screen
// ═══════════════════════════════════════════════════════════════════════════

async function updateInputLayout() {
    const section = $('getting-started-section');
    const fallback = $('demo-fallback');
    if (!section) return;
    const packs = await packManager.listPacks();
    // Hosted version is the showcase: always show prominent demo so first-time
    // visitors see it regardless of what packs they've installed across sessions.
    // Local file copy assumes the user knows what they're doing once they have packs.
    const isHosted = location.protocol !== 'file:';
    const showProminent = isHosted || packs.length === 0;
    section.style.display = showProminent ? '' : 'none';
    if (fallback) fallback.style.display = showProminent ? 'none' : '';
}

function setHostBanner() {
    const banner = $('host-banner');
    const hostedLink = $('hosted-link-section');
    if (!banner) return;
    const isHosted = location.protocol !== 'file:';
    if (isHosted) {
        banner.className = 'host-banner hosted';
        banner.textContent = 'From GitHub';
        if (hostedLink) hostedLink.style.display = 'none';
    } else {
        banner.className = 'host-banner local';
        banner.textContent = 'From your files';
        if (hostedLink) hostedLink.style.display = 'block';
    }
}

/** Map of "packId:idx" → event object, rebuilt each render */
const packEventsMap = new Map();

async function renderPackManager() {
    const listEl = $('pack-list');
    const emptyEl = $('pack-empty');
    const statusEl = $('import-status');
    statusEl.textContent = '';
    statusEl.className = 'import-status';

    listEl.innerHTML = '';
    packEventsMap.clear();
    hideBanner('packs-banner');
    ensureDurableStorage(false).then(kept => {
        $('storage-status').textContent = kept ? 'Storage: this browser has agreed to keep your packs and recordings.'
            : (kept === null ? 'Storage: this browser does not say if it keeps recordings.' : 'Storage: not guaranteed.') +
              ' Save a copy of your voice pack from the editor’s Review step.';
    });

    const packs = await packManager.listPacks();

    if (packs.length === 0) {
        emptyEl.style.display = '';
        return;
    }

    emptyEl.style.display = 'none';

    // Fetch events for all packs in parallel
    const allPackEvents = await Promise.all(packs.map(m => packManager.getPackEvents(m.id)));

    // The device's own recording pack is named "My Voice" at creation — once two
    // people swap recordings both rows read the same. Only that pack gets Rename.
    const syntheticPackId = packManager.getSyntheticPackId();

    for (let p = 0; p < packs.length; p++) {
        const manifest = packs[p];
        const events = allPackEvents[p];
        const cueCount = manifest.cues ? Object.keys(manifest.cues).length : 0;
        const card = document.createElement('div');
        card.className = 'pack-card';
        const safeUrl = manifest.url && /^https?:\/\//i.test(manifest.url) ? manifest.url : null;
        const urlHtml = safeUrl
            ? `<div class="pack-url"><a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener">Download link</a> <button class="pack-copy-url" data-url="${escapeHtml(safeUrl)}">Copy</button></div>`
            : '';

        let eventsHtml = '';
        if (events.length > 0) {
            let items = '';
            for (let i = 0; i < events.length; i++) {
                const mapKey = manifest.id + ':' + i;
                packEventsMap.set(mapKey, events[i].event);
                items += `<div class="pack-event-item">
                    <span class="pack-event-name">${escapeHtml(events[i].name)}</span>
                    <button class="pack-event-load" data-event-key="${escapeHtml(mapKey)}">Load</button>
                </div>`;
            }
            eventsHtml = `<div class="pack-events">${items}</div>`;
        }

        card.innerHTML = `
            <div class="pack-header">
                <div class="pack-info">
                    <div class="pack-name">${escapeHtml(manifest.name)}</div>
                    <div class="pack-meta">v${escapeHtml(manifest.version || '1.0.0')} &middot; ${cueCount} cue${cueCount !== 1 ? 's' : ''}${events.length > 0 ? ' &middot; ' + events.length + ' event' + (events.length !== 1 ? 's' : '') : ''}</div>
                    ${urlHtml}
                </div>
                ${manifest.id === syntheticPackId ? `<button class="pack-rename" data-pack-name="${escapeHtml(manifest.name)}">Rename</button>` : ''}
                <button class="pack-beam" data-pack-id="${escapeHtml(manifest.id)}" data-pack-name="${escapeHtml(manifest.name)}">Beam</button>
                <button class="pack-delete" data-pack-id="${escapeHtml(manifest.id)}">Delete</button>
            </div>
            ${eventsHtml}
        `;
        listEl.appendChild(card);
    }
}

/**
 * The one way in for a pack a person picked or received. Replacing an installed
 * pack asks first; Update voices (installHostedPack) does not, on purpose.
 */
async function importPackFromFile(file, statusEl = $('import-status')) {
    statusEl.className = 'import-status progress';
    statusEl.textContent = 'Reading file...';

    // The locked-screen track was made from the packs as they were at the start.
    const refuseWhileLive = () => {
        if (state.mode === 'live') throw new Error('Finish the live event before changing packs.');
    };

    try {
        refuseWhileLive();
        if (file.size > RPM_MAX_PACK_BYTES) {
            throw new Error('This file is too large to be a resource pack (max 100 MB).');
        }
        const arrayBuffer = await file.arrayBuffer();

        const peek = await packManager.peekPack(arrayBuffer);
        const incoming = peek && peek.manifest;
        const wasInstalled = incoming && await packManager.getPackInfo(incoming.id);
        if (wasInstalled) {
            if (peek.missingCues.length > 0) {
                throw new Error(incompleteUpdateMessage(incoming, peek.missingCues));
            }
            const cues = (n) => n + (n === 1 ? ' cue' : ' cues');
            const had = cues(wasInstalled.cueCount);
            const gets = cues(Object.keys(incoming.cues).length);
            // Every shared voice pack carries its maker's id, so an old copy of
            // your own can come back from a friend.
            const mine = incoming.id === packManager.getSyntheticPackId();
            const yes = await askConfirm(mine
                ? `This is a copy of your own voice pack. Replacing deletes your recordings on this phone (${had}) ` +
                  `and puts this copy (${gets}) in their place.`
                : `Replace "${wasInstalled.name}" (${had}) with "${incoming.name}" (${gets})? ` +
                  'Its sounds will change for every event that uses it.',
            mine ? 'Delete mine' : 'Replace', mine ? 'Keep mine' : 'Keep existing', true);
            if (!yes) {
                statusEl.className = 'import-status';
                statusEl.textContent = 'Kept the installed copy.';
                return;
            }
            refuseWhileLive();
        }

        const { manifest, validation, missingCues, badEvents } =
            await packManager.importPackWithValidation(arrayBuffer, (msg) => {
                refuseWhileLive(); // unpacking takes a while: an event may have started
                statusEl.textContent = msg;
            });
        const loaded = await packManager.ensurePackLoaded(manifest.id);

        const cueCount = Object.keys(manifest.cues).length;
        let summary = wasInstalled
            ? `Updated "${manifest.name}" (${cueCount} cues`
            : `Imported "${manifest.name}" (${cueCount} cues`;
        if (manifest.events && manifest.events.length > 0) summary += `, ${manifest.events.length} events`;
        summary += ')';

        renderPackManager();

        // The first few of a list, one per line
        const some = (items) => items.slice(0, 5).map(t => `  \u2022 ${t}\n`).join('') +
            (items.length > 5 ? `  ... and ${items.length - 5} more\n` : '');
        let problems = '';
        if (missingCues.length > 0) {
            problems += `\u26A0 ${missingCues.length} cue${missingCues.length === 1 ? ' has' : 's have'} no audio file in this pack:\n` + some(missingCues);
        }
        if (loaded.reason === 'too-much-audio') {
            problems += `\u26A0 This pack holds more audio than a phone can keep in memory at once: ${loaded.decoded} of ${cueCount} cues fit. An event loads the cues it uses first.\n`;
        } else if (loaded.failed > 0) {
            problems += `\u26A0 ${loaded.failed} audio file${loaded.failed === 1 ? '' : 's'} could not be played on this phone.\n`;
        }
        if (badEvents.length > 0) {
            problems += `\u26A0 ${badEvents.length} bundled event${badEvents.length === 1 ? ' was' : 's were'} left out (damaged or too large):\n` + some(badEvents);
        }
        if (validation && validation.uncovered.length > 0) {
            const warns = validation.uncovered;
            problems += `\u26A0 ${warns.length} action${warns.length === 1 ? '' : 's'} will be spoken by the phone instead:\n` +
                some(warns.map(w => `"${w.action}" (${w.event} @ ${w.time})`));
        }

        statusEl.className = 'import-status ' + (problems ? 'warning' : 'success');
        statusEl.style.whiteSpace = 'pre-wrap';
        statusEl.textContent = problems
            ? summary + '\n\n' + problems.trimEnd()
            : summary + (validation ? ` \u2014 all ${validation.total} actions covered` : '');
    } catch (e) {
        renderPackManager().catch(() => {}); // the list as it is, whatever failed
        statusEl.className = 'import-status error';
        statusEl.textContent = (e && e.name === 'QuotaExceededError')
            ? 'Storage full — delete a resource pack or an old draft to free space, then try again.'
            : (e.message || 'Import failed.');
    }
}

async function deletePackUI(packId) {
    try {
        // My Voice is the one pack that may exist nowhere else
        const recordings = packId === packManager.getSyntheticPackId()
            ? await packManager.getSyntheticCueCount() : 0;
        const ok = recordings
            ? await askConfirm('Delete ' + recordings + ' recorded cue' + (recordings === 1 ? '' : 's')
                + '? This cannot be undone. Share your voice pack first if you want a copy.', 'Delete', 'Keep', true)
            : await askConfirm('Delete this resource pack?', 'Delete');
        if (!ok) return;
        await packManager.deletePack(packId);
        renderPackManager();
    } catch (e) {
        const statusEl = $('import-status');
        statusEl.className = 'import-status error';
        statusEl.textContent = 'Delete failed: ' + (e.message || 'unknown error');
    }
}

// ═══════════════════════════════════════════════════════════════════════════
// DRAFTS — Save / Load / Delete / Auto-save
// ═══════════════════════════════════════════════════════════════════════════

async function renderDraftList() {
    const section = $('drafts-section');
    const listEl = $('draft-list');
    try {
        const [drafts, keys] = await Promise.all([
            draftManager.listDrafts(),
            eventKeys.list().catch(() => []), // no key storage: the drafts still show
        ]);
        listEl.innerHTML = '';
        for (const group of groupByEvent(drafts, keys)) {
            const cards = group.drafts.map(d => createDraftCard(d, !!group.id));
            listEl.append(...(group.id ? [createEventGroup(group, cards)] : cards));
        }
        section.style.display = (drafts.length || keys.length) ? '' : 'none';
    } catch {
        section.style.display = 'none';
    }
}

/** @param {boolean} inEvent - its event's own card has the "Add a script" button */
function createDraftCard(draft, inEvent) {
    const card = document.createElement('div');
    card.className = 'draft-card';
    const modified = draft.lastModified
        ? new Date(draft.lastModified).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
        : '';
    const actionCount = Array.isArray(draft.actions) ? draft.actions.length : 0; // always a number
    const title = draft.title || 'Untitled';
    card.innerHTML = `
        <div class="draft-card-info">
            <div class="draft-card-title">${escapeHtml(title)}</div>
            <div class="draft-card-meta">${actionCount} action${actionCount !== 1 ? 's' : ''} &middot; ${escapeHtml(modified)}</div>
        </div>
        <div class="draft-card-actions"></div>
    `;
    const button = (name, cls, label, does) => {
        const btn = document.createElement('button');
        btn.className = `btn-small ${cls} draft-${name}-btn`;
        btn.dataset.draftId = draft.id;
        btn.setAttribute('aria-label', `${label}: ${does} ${title}`);
        btn.textContent = label;
        card.querySelector('.draft-card-actions').append(btn);
    };
    button('load', 'btn-primary', 'Load', 'open');
    if (!inEvent) button('add', 'btn-outline', 'Add a script', 'to the event of');
    button('copy', 'btn-outline', 'Copy', 'save a copy of');
    button('export', 'btn-outline', 'Export', 'save as a file');
    button('delete', 'btn-outline btn-warn', 'Del', 'delete');
    return card;
}

async function loadDraft(id) {
    let saved = await draftManager.getDraft(id);
    if (!saved) return;
    let note = '';
    if (saved.claims) {
        note = await settleClaims(saved);
        saved = await draftManager.getDraft(id);
    }
    resetEditorState(); // nothing carries over from the last event edited
    Object.assign(state.editor, editorFromDraft(saved), { note });
    transitionTo('editor-info');
    // Step 1 is filled in now: what "unchanged" means for a draft from before
    // scripts were signed
    if (state.editor.signing === 'old') state.editor.oldContent = draftContent(collectDraftFromEditor());
    state.editor.savedText = draftText(collectDraftFromEditor());
}

/** The editor fields a saved draft fills in. */
function editorFromDraft(saved) {
    // Same allowlist a link gets: unknown fixed-choice values become defaults.
    const { draft } = validateDraft(saved);
    return {
        timeWindowSeconds: Number(draft.timeWindowSeconds) > 0 ? Number(draft.timeWindowSeconds) : null,
        draftId: draft.id,
        savedAt: draft.lastModified || null,
        savedEvent: draftEventText(saved),
        title: draft.title || '',
        description: draft.description || '',
        startDateTime: draft.startDateTime || '',
        timezone: draft.timezone || '',
        actions: (draft.actions || [])
            .filter(a => a.action && a.action.trim())
            .map(a => Object.assign({}, a)),
        repeatUntil: draft.repeatUntil || '',
        repeatCount: draft.repeatCount || null,
        codaGapSeconds: draft.codaGapSeconds ?? null,
        defaultMode: (draft.defaultMode === 'clip') ? 'clip' : 'cue',
        leadIn: draft.leadIn || '',
        leadInAlone: !!draft.leadInAlone,
        ...eventFields(draft),
        signing: draft.signing || 'old',
    };
}

function collectDraftFromEditor() {
    const draft = {
        id: state.editor.draftId || null,
        title: $('ed-title') ? $('ed-title').value.trim() : state.editor.title,
        description: $('ed-description') ? $('ed-description').value.trim() : state.editor.description,
        startDateTime: $('ed-datetime') ? $('ed-datetime').value : state.editor.startDateTime,
        timezone: $('ed-timezone') ? $('ed-timezone').value : state.editor.timezone,
        actions: state.editor.actions
            .filter(a => a.action && a.action.trim())
            .map(a => Object.assign({}, a)),
        repeatUntil: state.editor.repeatUntil || '',
        repeatCount: state.editor.repeatCount || null,
        codaGapSeconds: state.editor.codaGapSeconds ?? null,
        timeWindowSeconds: state.editor.timeWindowSeconds || null,
        defaultMode: $('ed-default-mode')
            ? (($('ed-default-mode').value === 'clip') ? 'clip' : 'cue')
            : (state.editor.defaultMode || 'cue'),
        leadIn: $('ed-lead-in') ? $('ed-lead-in').value.trim() : (state.editor.leadIn || ''),
        leadInAlone: $('ed-lead-in-alone') ? $('ed-lead-in-alone').checked : !!state.editor.leadInAlone,
    };
    // An old draft is signed like any other once something in it changes
    const { signing, oldContent } = state.editor;
    if (signing === 'old' && oldContent && draftContent(draft) !== oldContent) state.editor.signing = 'on';
    return draft;
}

/** Everything in a draft that a participant would notice, for comparing. */
function draftContent(draft) {
    const repeats = !!(draft.repeatUntil || draft.repeatCount);
    return JSON.stringify([
        draft.title, draft.description, draft.startDateTime, draft.timezone,
        draft.repeatUntil, draft.repeatCount, repeats ? draft.codaGapSeconds ?? DEFAULT_CODA_GAP_SEC : null,
        draft.timeWindowSeconds, draft.defaultMode, draft.leadIn, draft.leadInAlone,
        draft.actions.map(({ recordedFor, ...step }) => step).sort((a, b) => a.offsetSeconds - b.offsetSeconds),
    ]);
}

function saveDraftFromEditor() {
    const editor = state.editor;
    const draft = collectDraftFromEditor();
    const draftIdThen = editor.draftId;
    const text = draftText(draft);
    // One at a time, so two quick saves of a new event cannot make two drafts,
    // and a slow one cannot give its id to the next event being edited.
    const write = async () => {
        draft.id = editor.draftId || null;
        // The save before this one had to become a copy: go on with its title
        if (draftIdThen && draftIdThen !== draft.id) draft.title = editor.title;
        // As they are now: sharing may have signed it while this save waited
        Object.assign(draft, eventFields(editor));
        if (editor.signing !== 'old') draft.signing = editor.signing;
        const mine = draftEventText(draft);
        const saved = await draftManager.saveDraft(draft, editor.savedAt, editor.savedEvent);
        editor.draftId = saved.id;
        editor.savedAt = saved.lastModified;
        editor.savedEvent = draftEventText(saved);
        if (editor.savedEvent !== mine) { // shared in another tab: go on with its key
            Object.assign(editor, eventFields(saved), { signing: saved.signing || editor.signing });
        }
        editor.savedText = text;
        showDraftSavedIndicator();
        if (draft.id && saved.id !== draft.id) {
            editor.title = saved.title;
            if (state.editor === editor) $('ed-title').value = saved.title;
            showNotice('This script was changed in another tab, so this version is saved as its own script: “' + saved.title + '”.');
        }
        return saved;
    };
    editor.saving = (editor.saving || Promise.resolve()).then(write, write);
    editor.saving.catch(draftNotSaved);
    return editor.saving;
}

/** A draft's contents, to tell whether anything changed since it was saved. */
const draftText = (draft) => JSON.stringify({ ...draft, id: null });

/** The page is going away: keep what is typed, if it is not in the draft yet. */
function saveDraftOnLeaving() {
    if (state.mode === 'editor-info') {
        if (!state.editor.draftId && !step1HasText()) return;
        keepStep1();
    } else if (state.mode !== 'editor-timeline') {
        return;
    } else if (openStepForm()) {
        saveStepForm(); // saves the draft too
        return;
    }
    if (draftText(collectDraftFromEditor()) !== state.editor.savedText) saveDraftFromEditor().catch(() => {});
}

/** Say that a draft could not be stored, whatever screen is up. */
function draftNotSaved(e) {
    const why = (e && e.name === 'QuotaExceededError')
        ? 'Storage full — delete a resource pack or an old draft.'
        : 'Could not save draft.';
    showDraftSavedIndicator(why);
    showNotice(why);
}

function showDraftSavedIndicator(errorMsg) {
    const el = $('draft-saved-indicator');
    if (!el) return;
    el.textContent = errorMsg || 'Draft saved';
    el.style.color = errorMsg ? 'var(--accent-red)' : '';
    el.classList.add('visible');
    setTimeout(() => el.classList.remove('visible'), errorMsg ? 4000 : 1500);
}

async function exportDraftUI(id) {
    const text = await draftManager.exportDraft(id);
    if (!text) return;
    const name = sanitizeFilename(String(JSON.parse(text).title || 'draft')) + '-draft.json';
    await shareOrDownload(new File([text], name, { type: 'application/json' }));
}

async function deleteDraftUI(id) {
    if (!(await askConfirm('Delete this draft?' + await keyOutlivesDraft(id), 'Delete'))) return;
    await draftManager.deleteDraft(id);
    await renderDraftList();
}
