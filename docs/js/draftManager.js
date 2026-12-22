/**
 * Conductor PWA - Draft Manager
 *
 * Handles event draft persistence in IndexedDB:
 * - Save/update drafts (upsert with auto-generated IDs)
 * - List all drafts sorted by lastModified (newest first)
 * - Get/delete individual drafts
 * - Export a draft as text and read one back
 *
 * Draft data stores editor state format (not EmbeddedEvent),
 * so loading a draft populates the editor directly.
 */

// ─── Constants ──────────────────────────────────────────────────────────────

const DRAFT_DB_NAME = 'conductor-drafts';
const DRAFT_DB_VERSION = 1;
const DRAFT_STORE = 'drafts';

// ─── IndexedDB helpers ──────────────────────────────────────────────────────

/**
 * Open the drafts database.
 * @returns {Promise<IDBDatabase>}
 */
function openDraftDB() {
    return new Promise((resolve, reject) => {
        const req = indexedDB.open(DRAFT_DB_NAME, DRAFT_DB_VERSION);
        req.onupgradeneeded = (e) => {
            const db = e.target.result;
            if (!db.objectStoreNames.contains(DRAFT_STORE)) {
                db.createObjectStore(DRAFT_STORE, { keyPath: 'id' });
            }
        };
        // Another tab still holds an older version of the database open
        let blocked = false;
        req.onblocked = () => {
            blocked = true;
            reject(new Error('Close other Conductor tabs, then reload.'));
        };
        req.onsuccess = () => { if (blocked) req.result.close(); else resolve(req.result); };
        req.onerror = () => reject(req.error);
    });
}

/**
 * Get a value from the drafts IDB store.
 * @param {IDBDatabase} db
 * @param {string} key
 * @returns {Promise<*>}
 */
function draftIdbGet(db, key) {
    return new Promise((resolve, reject) => {
        const tx = db.transaction(DRAFT_STORE, 'readonly');
        const req = tx.objectStore(DRAFT_STORE).get(key);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
    });
}

/**
 * Get all values from the drafts IDB store.
 * @param {IDBDatabase} db
 * @returns {Promise<Array>}
 */
function draftIdbGetAll(db) {
    return new Promise((resolve, reject) => {
        const tx = db.transaction(DRAFT_STORE, 'readonly');
        const req = tx.objectStore(DRAFT_STORE).getAll();
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

/**
 * Read an exported draft file.
 * @param {string} text
 * @returns {Object|null} A checked draft with no id, so saving it never replaces
 *          one already on this phone; null if the text is not a draft file.
 *          The event it says it belongs to is moved to `claims`: a file can say
 *          anything, so it counts only once this phone turns out to hold the key.
 */
function parseDraftFile(text) {
    let raw;
    try { raw = JSON.parse(text); } catch (e) { return null; }
    if (!raw || !Array.isArray(raw.actions) || raw.timeline) return null;
    const { id, createdAt, lastModified, eventId, eventName, eventKey, scriptId, revision, signedStart, claims, ...rest } = raw;
    if (typeof eventKey === 'string') rest.claims = { eventKey, scriptId, revision, signedStart };
    return validateDraft(rest).draft;
}

/** What says which event a draft belongs to and what of it was signed. */
const DRAFT_EVENT_FIELDS = ['eventId', 'eventName', 'eventKey', 'scriptId', 'revision', 'signedStart', 'signing'];

/** Those fields as one text, to tell whether another tab changed them. */
const draftEventText = (draft) => JSON.stringify(DRAFT_EVENT_FIELDS.map(f => draft[f] || null));

/** What a copy of a draft changes: its title, and what only signed copies have. */
function draftAsCopy(draft) {
    const title = String(draft.title || 'Untitled');
    return { title: title.slice(0, 73) + ' (copy)', scriptId: null, revision: null, signedStart: null };
}

// ─── Draft Manager ──────────────────────────────────────────────────────────

/**
 * Create a DraftManager instance.
 * @returns {DraftManager}
 */
function createDraftManager() {
    /** @type {IDBDatabase|null} */
    let db = null;

    /** @type {Promise<IDBDatabase>|null} */
    let opening = null;

    function ensureDB() {
        if (db) return Promise.resolve(db);
        if (!opening) {
            opening = openDraftDB().then((d) => {
                // A delete request from another tab (Clear This Phone) must not
                // be blocked by this idle connection.
                d.onversionchange = () => { d.close(); if (db === d) db = null; };
                db = d;
                opening = null;
                return d;
            }, (e) => { opening = null; throw e; });
        }
        return opening;
    }

    /**
     * Close the connection so the database can be deleted. Reopens on next use.
     * @returns {Promise<void>}
     */
    async function close() {
        if (opening) { try { await opening; } catch (e) { /* nothing to close */ } }
        if (db) { db.close(); db = null; }
    }

    /**
     * Generate a unique ID for a draft.
     * @returns {string}
     */
    function generateId() {
        if (typeof crypto !== 'undefined' && crypto.randomUUID) {
            return crypto.randomUUID();
        }
        // Fallback for older browsers
        return 'draft-' + Date.now() + '-' + Math.random().toString(36).substring(2, 9);
    }

    /**
     * Save (upsert) a draft. Generates id if missing, sets lastModified.
     * @param {Object} draft
     * @param {string|null} [seen] - the stored lastModified this draft was made
     *     from. If the stored copy has been saved since (in another tab), it is
     *     left alone and this one becomes a separate script: "(copy)" after the
     *     title, in the same event, with no signed copies of its own yet.
     * @param {string|null} [seenEvent] - draftEventText of the stored draft as
     *     last seen. If another tab has shared the script or changed its event
     *     since, the stored event fields stand and the draft's own are dropped.
     * @returns {Promise<Object>} The saved draft with id, createdAt, lastModified
     */
    async function saveDraft(draft, seen = null, seenEvent = null) {
        const database = await ensureDB();
        const now = new Date().toISOString();

        let toSave = Object.assign({}, draft);
        if (!toSave.id) {
            toSave.id = generateId();
            toSave.createdAt = now;
        }
        if (!toSave.createdAt) {
            toSave.createdAt = now;
        }
        toSave.lastModified = now;

        return new Promise((resolve, reject) => {
            const tx = database.transaction(DRAFT_STORE, 'readwrite');
            tx.oncomplete = () => resolve(toSave);
            // "abort", not "error": a full disk may only fire the first
            tx.onabort = () => reject(tx.error || new Error('Could not save on this phone'));
            const store = tx.objectStore(DRAFT_STORE);
            const read = store.get(toSave.id);
            read.onsuccess = () => {
                const stored = read.result;
                // The editor does not carry the date along; an event's scripts are listed by it
                if (stored && stored.createdAt && !draft.createdAt) toSave.createdAt = stored.createdAt;
                if (stored && seenEvent && draftEventText(stored) !== seenEvent) {
                    for (const f of DRAFT_EVENT_FIELDS) {
                        // No `signing` means a draft from before signing: nobody chose that
                        if (stored[f] || f !== 'signing') toSave[f] = stored[f] || null;
                    }
                }
                if (seen && stored && stored.lastModified !== seen) {
                    toSave = { ...toSave, ...draftAsCopy(toSave), id: generateId(), createdAt: now };
                }
                store.put(toSave);
            };
        });
    }

    /**
     * List all drafts, sorted newest-first by lastModified.
     * @returns {Promise<Object[]>}
     */
    async function listDrafts() {
        const database = await ensureDB();
        const all = await draftIdbGetAll(database);
        all.sort((a, b) => (b.lastModified || '').localeCompare(a.lastModified || ''));
        return all;
    }

    /**
     * Get a single draft by ID.
     * @param {string} id
     * @returns {Promise<Object|null>}
     */
    async function getDraft(id) {
        const database = await ensureDB();
        return draftIdbGet(database, id);
    }

    /**
     * Change several drafts in one go, without touching their "last modified".
     * @param {function(Object, Object[]): (Object|null)} change - given a draft
     *     and all of them: fields to set, or null
     * @returns {Promise<void>}
     */
    async function updateDrafts(change) {
        const database = await ensureDB();
        return new Promise((resolve, reject) => {
            const tx = database.transaction(DRAFT_STORE, 'readwrite');
            tx.oncomplete = () => resolve();
            tx.onabort = () => reject(tx.error || new Error('Could not save on this phone'));
            const store = tx.objectStore(DRAFT_STORE);
            const req = store.getAll();
            req.onsuccess = () => {
                for (const draft of req.result) {
                    const fields = change(draft, req.result);
                    if (fields) store.put(Object.assign(draft, fields));
                }
            };
        });
    }

    /**
     * A saved draft as JSON text, in the shape it is stored, less what only
     * means something on this phone.
     * @param {string} id
     * @returns {Promise<string|null>}
     */
    async function exportDraft(id) {
        const draft = await getDraft(id);
        if (!draft) return null;
        const { eventId, claims, ...rest } = draft;
        return JSON.stringify(rest, null, 2);
    }

    /**
     * Delete a draft by ID. Does not throw if the draft doesn't exist.
     * @param {string} id
     * @returns {Promise<void>}
     */
    async function deleteDraft(id) {
        const database = await ensureDB();
        return new Promise((resolve, reject) => {
            const tx = database.transaction(DRAFT_STORE, 'readwrite');
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
            tx.objectStore(DRAFT_STORE).delete(id);
        });
    }

    return {
        saveDraft,
        listDrafts,
        getDraft,
        exportDraft,
        updateDrafts,
        deleteDraft,
        close,
    };
}
