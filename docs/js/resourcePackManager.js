/**
 * Conductor PWA - Resource Pack Manager
 *
 * Handles resource pack import, storage, and playback:
 * - Zip file parsing (central directory, size-capped inflate)
 * - IndexedDB: store manifests + audio ArrayBuffers persistently
 * - AudioBuffer cache: decode on demand for low-latency playback
 * - Resolver: synchronous (cueId, packId) → boolean for audioService integration
 *
 * Packs come from strangers (a file, a beam), so a zip's own size fields are
 * never trusted and nothing is stored until the whole pack has been checked.
 *
 * Requires: pako.min.js, boundedGunzip.js
 */

// ─── Constants ──────────────────────────────────────────────────────────────

const RPM_DB_NAME = 'conductor-packs';
const RPM_DB_VERSION = 2;
const RPM_STORE_MANIFESTS = 'manifests';
const RPM_STORE_AUDIO = 'audio';
const RPM_STORE_EVENTS = 'events';

const RPM_MAX_PACK_BYTES = 100 * 1024 * 1024; // everything one pack unpacks to
const RPM_MAX_FILE_BYTES = 50 * 1024 * 1024;  // one audio file
const RPM_MAX_TEXT_BYTES = 5 * 1024 * 1024;   // manifest.json, or all event scripts together
const RPM_MAX_DECODED_BYTES = 400 * 1024 * 1024; // all sounds held ready to play, any pack: about 35 min of mono
const RPM_MAX_CUES = 5000;
const RPM_MAX_EVENTS = 500;

// ─── Durable storage ────────────────────────────────────────────────────────

/**
 * Has the browser promised not to clear our storage when space runs low?
 * Never throws. With ask, requests it, which in Firefox shows a question and
 * settles only once it is answered, so do not hold up a tap waiting for it.
 * @param {boolean} [ask=true] - false: only report the current state
 * @returns {Promise<boolean|null>} null when the browser cannot say
 */
async function ensureDurableStorage(ask = true) {
    const storage = navigator.storage;
    try {
        if (storage && storage.persisted && await storage.persisted()) return true;
        if (!storage || !storage.persist) return null;
        return ask ? await storage.persist() : false;
    } catch (e) {
        return null;
    }
}

// ─── Zip parsing helpers ────────────────────────────────────────────────────

/**
 * Parse a zip file's central directory and extract file entries.
 * @param {ArrayBuffer} buffer - The zip file contents
 * @returns {Array<{name: string, compressedSize: number, uncompressedSize: number, compressionMethod: number, offset: number}>}
 */
function parseZipCentralDirectory(buffer) {
    const view = new DataView(buffer);
    const bytes = new Uint8Array(buffer);

    // Find End of Central Directory record (scan backward)
    let eocdOffset = -1;
    for (let i = bytes.length - 22; i >= 0; i--) {
        if (view.getUint32(i, true) === 0x06054b50) {
            eocdOffset = i;
            break;
        }
    }
    if (eocdOffset === -1) throw new Error('Invalid zip: EOCD not found');

    const centralDirOffset = view.getUint32(eocdOffset + 16, true);
    const entryCount = view.getUint16(eocdOffset + 10, true);
    const bufLen = buffer.byteLength;

    if (centralDirOffset >= bufLen) {
        throw new Error('Invalid zip: central directory offset out of bounds');
    }

    const entries = [];
    let pos = centralDirOffset;

    for (let i = 0; i < entryCount; i++) {
        if (pos + 46 > bufLen) {
            throw new Error('Invalid zip: central directory entry ' + i + ' exceeds file bounds');
        }
        if (view.getUint32(pos, true) !== 0x02014b50) {
            throw new Error('Invalid zip: bad central directory entry');
        }

        const compressionMethod = view.getUint16(pos + 10, true);
        const compressedSize = view.getUint32(pos + 20, true);
        const uncompressedSize = view.getUint32(pos + 24, true);
        const nameLen = view.getUint16(pos + 28, true);
        const extraLen = view.getUint16(pos + 30, true);
        const commentLen = view.getUint16(pos + 32, true);
        const localHeaderOffset = view.getUint32(pos + 42, true);

        const entryEnd = pos + 46 + nameLen + extraLen + commentLen;
        if (entryEnd > bufLen) {
            throw new Error('Invalid zip: entry "' + i + '" header extends past end of file');
        }
        if (localHeaderOffset >= bufLen) {
            throw new Error('Invalid zip: local header offset out of bounds for entry ' + i);
        }

        const nameBytes = bytes.slice(pos + 46, pos + 46 + nameLen);
        const name = new TextDecoder().decode(nameBytes);

        entries.push({
            name,
            compressedSize,
            uncompressedSize,
            compressionMethod,
            offset: localHeaderOffset,
        });

        pos = entryEnd;
    }

    return entries;
}

/**
 * Extract raw file data from a zip entry (reads local file header to find data start).
 * @param {ArrayBuffer} buffer - The zip file
 * @param {{name: string, compressedSize: number, compressionMethod: number, offset: number}} entry
 * @returns {Uint8Array} Compressed (or stored) file data
 */
function extractZipEntryData(buffer, entry) {
    const view = new DataView(buffer);
    const bufLen = buffer.byteLength;
    const pos = entry.offset;

    if (pos + 30 > bufLen) {
        throw new Error('Invalid zip: local file header out of bounds for ' + entry.name);
    }
    if (view.getUint32(pos, true) !== 0x04034b50) {
        throw new Error('Invalid zip: bad local file header for ' + entry.name);
    }

    const nameLen = view.getUint16(pos + 26, true);
    const extraLen = view.getUint16(pos + 28, true);
    const dataStart = pos + 30 + nameLen + extraLen;
    const dataEnd = dataStart + entry.compressedSize;

    if (dataEnd > bufLen) {
        throw new Error('Invalid zip: file data extends past end of archive for ' + entry.name);
    }

    return new Uint8Array(buffer, dataStart, entry.compressedSize);
}

/**
 * Extract a file from a zip as Uint8Array. The inflate stops at the size the
 * zip declares, so a small file cannot unpack to more than it says.
 * @param {ArrayBuffer} zipBuffer
 * @param {{name: string, compressedSize: number, uncompressedSize: number, compressionMethod: number, offset: number}} entry
 * @param {number} [maxBytes] - Largest declared size to accept
 * @returns {Promise<Uint8Array>}
 */
async function extractZipFile(zipBuffer, entry, maxBytes = RPM_MAX_FILE_BYTES) {
    const label = entry.name.slice(0, 80);
    if (entry.uncompressedSize > maxBytes) {
        throw new Error('File too large: ' + label + ' (' +
            Math.round(entry.uncompressedSize / 1024 / 1024) + ' MB, max ' +
            Math.round(maxBytes / 1024 / 1024) + ' MB)');
    }

    let data = extractZipEntryData(zipBuffer, entry);
    const sizeMismatch = () => new Error('Invalid zip: size mismatch for ' + label);

    if (entry.compressionMethod === 8) {
        try {
            data = boundedGunzip(data, entry.uncompressedSize, { raw: true });
        } catch (e) {
            throw e.tooLarge ? sizeMismatch() : new Error('Invalid zip: could not unpack ' + label);
        }
    } else if (entry.compressionMethod !== 0) {
        throw new Error('Unsupported compression method: ' + entry.compressionMethod);
    }

    if (data.length !== entry.uncompressedSize) throw sizeMismatch();
    return data;
}

/**
 * The files of a zip by name. The last of two with one name wins, and an
 * empty file counts as absent.
 * @param {Array<{name: string, uncompressedSize: number}>} entries
 * @returns {Map<string, Object>} name → entry
 */
function zipFilesByName(entries) {
    const files = new Map(entries.map(entry => [entry.name, entry]));
    for (const [name, entry] of files) if (!entry.uncompressedSize) files.delete(name);
    return files;
}

/**
 * Why an update that lacks some of its own audio is refused: it would erase
 * sounds that are on this phone and put nothing in their place.
 * @param {Object} manifest - The incoming pack's
 * @param {string[]} missingCues
 * @returns {string}
 */
function incompleteUpdateMessage(manifest, missingCues) {
    return `Kept the installed copy. This "${manifest.name}" has no audio for ${missingCues.length} of its ` +
        `${Object.keys(manifest.cues).length} sounds: ` + missingCues.slice(0, 5).map(id => id.slice(0, 40)).join(', ') +
        (missingCues.length > 5 ? ` and ${missingCues.length - 5} more` : '') + '.';
}

/**
 * Check an untrusted manifest and tidy its display fields in place.
 * Pack ids may be anything a person would type, except a colon (audio is
 * stored under "packId:cueId") or a leading "__" (built-in voices). Older
 * builds took a colon, so a pack installed under such an id can be updated.
 * @param {*} manifest - Parsed manifest.json
 * @param {string[]} [installedIds]
 * @returns {Object} The same manifest
 * @throws {Error} "Invalid pack: ..."
 */
function checkPackManifest(manifest, installedIds = []) {
    const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
    const bad = (why) => new Error('Invalid pack: ' + why);

    if (!isObject(manifest)) throw bad('manifest.json is not an object');
    if (!manifest.id || typeof manifest.id !== 'string') throw bad('manifest missing "id"');
    if (manifest.id.length > 100 || /[\u0000-\u001f]/.test(manifest.id) || manifest.id.startsWith('__') ||
        (manifest.id.includes(':') && !installedIds.includes(manifest.id))) {
        throw bad('"id" must be 100 characters or less, with no colon and no leading "__"');
    }
    if (!manifest.name || typeof manifest.name !== 'string') throw bad('manifest missing "name"');
    if (!isObject(manifest.cues)) throw bad('manifest missing "cues" map');

    const cueIds = Object.keys(manifest.cues);
    if (cueIds.length > RPM_MAX_CUES) {
        throw bad('too many cues (' + cueIds.length + ', max ' + RPM_MAX_CUES + ')');
    }
    if (cueIds.some(id => id.length > 200)) throw bad('a cue id is longer than 200 characters');

    if (manifest.events != null) {
        if (!Array.isArray(manifest.events) || !manifest.events.every(isObject)) {
            throw bad('"events" must be a list of event entries');
        }
        if (manifest.events.length > RPM_MAX_EVENTS) {
            throw bad('too many events (' + manifest.events.length + ', max ' + RPM_MAX_EVENTS + ')');
        }
        manifest.events = manifest.events.filter(ref => typeof ref.file === 'string');
        for (const ref of manifest.events) {
            ref.name = (ref.name && typeof ref.name === 'string' ? ref.name : ref.file).slice(0, 100);
        }
    }

    // Shown on the Packs screen, where a value of the wrong type could break the list
    manifest.name = manifest.name.slice(0, 100);
    manifest.version = /^(string|number)$/.test(typeof manifest.version) && manifest.version
        ? String(manifest.version).slice(0, 40) : '1.0.0';
    for (const field of ['description', 'url']) {
        if (field in manifest && typeof manifest[field] !== 'string') delete manifest[field];
    }
    setLeadWords(manifest, manifest.leadIn);
    return manifest;
}

/** Keep the words of a manifest's `prep-lead` recording; none kept = "Get ready to". */
function setLeadWords(manifest, words) {
    const leadIn = cleanLeadIn(words);
    if (leadIn) manifest.leadIn = leadIn;
    else delete manifest.leadIn;
}

// ─── IndexedDB helpers ──────────────────────────────────────────────────────

/**
 * Open the resource pack database.
 * @returns {Promise<IDBDatabase>}
 */
function openPackDB() {
    return new Promise((resolve, reject) => {
        const req = indexedDB.open(RPM_DB_NAME, RPM_DB_VERSION);
        req.onupgradeneeded = (e) => {
            const db = e.target.result;
            if (!db.objectStoreNames.contains(RPM_STORE_MANIFESTS)) {
                db.createObjectStore(RPM_STORE_MANIFESTS, { keyPath: 'id' });
            }
            if (!db.objectStoreNames.contains(RPM_STORE_AUDIO)) {
                db.createObjectStore(RPM_STORE_AUDIO);
            }
            if (!db.objectStoreNames.contains(RPM_STORE_EVENTS)) {
                db.createObjectStore(RPM_STORE_EVENTS, { keyPath: 'key' });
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
 * Get a value from IDB.
 * @param {IDBDatabase} db
 * @param {string} store
 * @param {*} key
 * @returns {Promise<*>}
 */
function idbGet(db, store, key) {
    return new Promise((resolve, reject) => {
        const tx = db.transaction(store, 'readonly');
        const req = tx.objectStore(store).get(key);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

/**
 * Get all values from an IDB store.
 * @param {IDBDatabase} db
 * @param {string} store
 * @param {IDBKeyRange} [range] - Only these keys
 * @returns {Promise<Array>}
 */
function idbGetAll(db, store, range) {
    return new Promise((resolve, reject) => {
        const tx = db.transaction(store, 'readonly');
        const req = tx.objectStore(store).getAll(range);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

/**
 * Get all keys from an IDB store.
 * @param {IDBDatabase} db
 * @param {string} store
 * @returns {Promise<Array>}
 */
function idbGetAllKeys(db, store) {
    return new Promise((resolve, reject) => {
        const tx = db.transaction(store, 'readonly');
        const req = tx.objectStore(store).getAllKeys();
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

/**
 * Resolve when a write transaction commits. Listens for "abort", not "error":
 * a full disk can end a transaction with no "error" event, and tx.error is not
 * set yet when one does fire.
 * @param {IDBTransaction} tx
 * @returns {Promise<void>}
 */
function idbCommitted(tx) {
    return new Promise((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error || new Error('Could not save on this phone'));
    });
}

/**
 * Every key that starts "packId:" in the audio or events store.
 * @param {string} packId
 * @returns {IDBKeyRange}
 */
function packKeyRange(packId) {
    return IDBKeyRange.bound(packId + ':', packId + ';', false, true); // ";" follows ":"
}

/**
 * Delete a pack's audio and events, sparing any installed pack whose own id
 * starts "packId:" (older builds allowed a colon), since its keys do too.
 * @param {IDBTransaction} tx
 * @param {string} packId
 * @param {string[]} installedIds
 */
function deletePackRecords(tx, packId, installedIds) {
    const spared = installedIds.map(id => id + ':').filter(p => p.startsWith(packId + ':') && p !== packId + ':').sort();
    for (const name of [RPM_STORE_AUDIO, RPM_STORE_EVENTS]) {
        const store = tx.objectStore(name);
        let from = packId + ':';
        for (const prefix of spared) {
            if (prefix < from) continue; // inside the one before it
            store.delete(IDBKeyRange.bound(from, prefix, false, true));
            from = prefix.slice(0, -1) + ';';
        }
        store.delete(IDBKeyRange.bound(from, packId + ';', false, true));
    }
}

// ─── Resource Pack Manager ──────────────────────────────────────────────────

/**
 * Create a ResourcePackManager instance.
 * @returns {ResourcePackManager}
 */
function createResourcePackManager() {
    /** @type {IDBDatabase|null} */
    let db = null;

    /** @type {AudioContext|null} */
    let audioCtx = null;

    /** @type {Map<string, AudioBuffer>} key = "packId:cueId" */
    const bufferCache = new Map();

    /** @type {Map<string, Object>} Packs loaded into bufferCache → their load report */
    const loadedPacks = new Map();

    /** @type {Map<string, {length: number, numberOfChannels: number}|null>} Cues with no room in memory → their size, once measured */
    const leftOut = new Map();

    /** @type {Map<string, string|null>} Pack → the words its `prep-lead` was recorded for, once read */
    const leadWords = new Map();

    /** Goes up whenever a pack's stored copy changes, so a load under way can tell */
    let generation = 0;

    /** @type {Promise} One load at a time, so together they keep to one limit */
    let loadQueue = Promise.resolve();

    // ─── DB lifecycle ────────────────────────────────────────────

    /** @type {Promise<IDBDatabase>|null} */
    let opening = null;

    function ensureDB() {
        if (db) return Promise.resolve(db);
        if (!opening) {
            opening = openPackDB().then((d) => {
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

    // ─── AudioContext ────────────────────────────────────────────

    function getAudioContext() {
        if (!audioCtx) {
            const Ctor = window.AudioContext || window.webkitAudioContext;
            if (!Ctor) return null;
            audioCtx = new Ctor();
        }
        return audioCtx;
    }

    // ─── Import pipeline ─────────────────────────────────────────

    /** First "manifest.json" of a parsed zip, checked. */
    async function readManifest(arrayBuffer, entries) {
        const manifestEntry = entries.find(e => e.name === 'manifest.json');
        if (!manifestEntry) {
            throw new Error('Invalid pack: missing manifest.json');
        }
        const bytes = await extractZipFile(arrayBuffer, manifestEntry, RPM_MAX_TEXT_BYTES);
        let manifest;
        try {
            manifest = JSON.parse(new TextDecoder().decode(bytes));
        } catch (e) {
            throw new Error('Invalid pack: manifest.json is not valid JSON');
        }
        const hasColon = manifest && typeof manifest.id === 'string' && manifest.id.includes(':');
        return checkPackManifest(manifest, hasColon ? await idbGetAllKeys(await ensureDB(), RPM_STORE_MANIFESTS) : []);
    }

    /**
     * Read a zip's manifest, and which of its cues have no audio, without
     * importing. Returns null if the zip or its manifest would not import.
     * @returns {Promise<{manifest: Object, missingCues: string[]}|null>}
     */
    async function peekPack(arrayBuffer) {
        try {
            const entries = parseZipCentralDirectory(arrayBuffer);
            const manifest = await readManifest(arrayBuffer, entries);
            const files = zipFilesByName(entries);
            return { manifest, missingCues: Object.keys(manifest.cues).filter(id => !files.has(manifest.cues[id])) };
        } catch (e) {
            return null;
        }
    }

    /** Just the manifest from a zip, or null if it would not import. */
    async function peekManifest(arrayBuffer) {
        const peek = await peekPack(arrayBuffer);
        return peek && peek.manifest;
    }

    /**
     * Import a resource pack from a zip ArrayBuffer.
     * @param {ArrayBuffer} arrayBuffer - The zip file contents
     * @param {function(string): void} [onProgress] - Progress callback
     * @returns {Promise<Object>} The pack manifest
     */
    async function importPack(arrayBuffer, onProgress) {
        return (await importPackWithValidation(arrayBuffer, onProgress)).manifest;
    }

    /**
     * Import a pack: check the zip and manifest, extract audio and bundled
     * events, then store it all in one transaction, so a pack that fails any
     * check leaves nothing behind. An update must hold all of its audio; a
     * first import may lack some.
     *
     * @param {ArrayBuffer} arrayBuffer - The zip file contents
     * @param {function(string): void} [onProgress] - Throw from it to stop the import
     * @returns {Promise<{manifest: Object, validation: Object|null, missingCues: string[], badEvents: string[]}>}
     *          validation: event coverage, or null when no events are bundled;
     *          missingCues: cues whose audio file is not in the zip;
     *          badEvents: bundled events left out, damaged or past the size limit
     */
    async function importPackWithValidation(arrayBuffer, onProgress) {
        const progress = onProgress || (() => {});

        // 1. Parse zip
        progress('Parsing zip...');
        const entries = parseZipCentralDirectory(arrayBuffer);

        // 2. Manifest
        const manifest = await readManifest(arrayBuffer, entries);
        await ensureDB(); // Validate DB access before extracting
        const entryMap = zipFilesByName(entries);

        // Only files a cue or event names are unpacked, so only they count.
        // Each naming counts, even when many share one file: every cue stores
        // a copy. The packed size counts too, because entries can overlap in
        // the zip and unpack megabytes of padding to almost nothing.
        const used = Object.values(manifest.cues).concat((manifest.events || []).map(ref => ref.file))
            .map(file => entryMap.get(file)).filter(Boolean);
        for (const size of ['uncompressedSize', 'compressedSize']) {
            const total = used.reduce((sum, entry) => sum + entry[size], 0);
            if (total > RPM_MAX_PACK_BYTES) {
                throw new Error('Invalid pack: too large (' + Math.round(total / 1024 / 1024) +
                    ' MB, max ' + RPM_MAX_PACK_BYTES / 1024 / 1024 + ' MB)');
            }
        }

        // 3. Extract everything first (IDB transactions auto-commit on idle,
        //    so nothing may be awaited once the write transaction is open)
        progress('Extracting audio...');
        const cueIds = Object.keys(manifest.cues);
        const audioData = new Map(); // cueId → ArrayBuffer
        const missingCues = [];
        const extracted = new Map(); // zip entry → ArrayBuffer, so a shared file is unpacked once

        // Unpacking blocks the page, so let it draw and answer taps now and then
        let lastPause = performance.now();
        const breathe = async () => {
            if (performance.now() - lastPause < 50) return;
            await new Promise(resolve => setTimeout(resolve, 0));
            lastPause = performance.now();
        };

        for (const cueId of cueIds) {
            const filePath = manifest.cues[cueId];
            const entry = entryMap.get(filePath);
            if (!entry) {
                console.warn(`Pack ${manifest.id}: cue "${cueId}" references a missing file`);
                missingCues.push(cueId);
                continue;
            }

            if (!extracted.has(entry)) {
                await breathe();
                const data = await extractZipFile(arrayBuffer, entry);
                // A stored entry is a view into the zip: copy it out
                extracted.set(entry, data.length === data.buffer.byteLength
                    ? data.buffer
                    : data.buffer.slice(data.byteOffset, data.byteOffset + data.length));
            }
            audioData.set(cueId, extracted.get(entry));

            progress(`Extracting: ${audioData.size}/${cueIds.length} cues`);
        }

        const events = [];
        const badEvents = [];
        let eventText = 0; // parsed events take many times their size in memory
        for (const ref of manifest.events || []) {
            const entry = entryMap.get(ref.file);
            let event = null;
            if (entry && eventText + entry.uncompressedSize <= RPM_MAX_TEXT_BYTES) {
                eventText += entry.uncompressedSize;
                await breathe();
                try {
                    event = JSON.parse(new TextDecoder().decode(
                        await extractZipFile(arrayBuffer, entry)));
                } catch (e) { /* one bad event does not spoil the pack */ }
            }
            if (!event || typeof event !== 'object') {
                console.warn(`Pack ${manifest.id}: event "${ref.name}" could not be read`);
                badEvents.push(ref.name);
                continue;
            }
            events.push({ name: ref.name, file: ref.file, event });
        }

        const validation = events.length > 0
            ? validatePackEvents(manifest, events, new Set(audioData.keys()))
            : null;

        // 4. Store it all in one transaction
        progress('Storing in database...');
        const database = await ensureDB();
        const installedIds = await idbGetAllKeys(database, RPM_STORE_MANIFESTS);
        if (missingCues.length > 0 && installedIds.includes(manifest.id)) {
            throw new Error(incompleteUpdateMessage(manifest, missingCues));
        }
        const tx = database.transaction(
            [RPM_STORE_MANIFESTS, RPM_STORE_AUDIO, RPM_STORE_EVENTS],
            'readwrite'
        );
        const committed = idbCommitted(tx);
        try {
            // Out with everything the old copy had, or cues and events the new
            // one dropped would linger
            deletePackRecords(tx, manifest.id, installedIds);

            tx.objectStore(RPM_STORE_MANIFESTS).put(manifest);
            for (const [cueId, buffer] of audioData) {
                tx.objectStore(RPM_STORE_AUDIO).put(buffer, manifest.id + ':' + cueId);
            }
            for (const { name, file, event } of events) {
                tx.objectStore(RPM_STORE_EVENTS).put({
                    key: manifest.id + ':' + file,
                    packId: manifest.id,
                    name,
                    file,
                    event,
                });
            }
        } catch (e) {
            // put() itself can throw, e.g. on data nested thousands deep. The
            // transaction would still commit whatever came before it.
            tx.abort();
            await committed.catch(() => {});
            throw new Error('Invalid pack: its contents could not be stored');
        }
        await committed;
        forgetPack(manifest.id, manifest);

        progress('Import complete!');
        return { manifest, validation, missingCues, badEvents };
    }

    /** Drop what memory holds of a pack whose stored copy changed. */
    function forgetPack(packId, manifest) {
        generation++;
        // Also a neighbour "packId:more" from an older build: it just loads again
        for (const map of [bufferCache, loadedPacks]) {
            for (const key of map.keys()) {
                if (key === packId || key.startsWith(packId + ':')) map.delete(key);
            }
        }
        if (_lastSyntheticManifest && _lastSyntheticManifest.id === packId) {
            _lastSyntheticManifest = manifest;
        }
    }

    /**
     * Delete a resource pack and all its audio data.
     * @param {string} packId
     * @returns {Promise<void>}
     */
    async function deletePack(packId) {
        const database = await ensureDB();
        const installedIds = await idbGetAllKeys(database, RPM_STORE_MANIFESTS);
        const tx = database.transaction(
            [RPM_STORE_MANIFESTS, RPM_STORE_AUDIO, RPM_STORE_EVENTS],
            'readwrite'
        );
        const committed = idbCommitted(tx);
        tx.objectStore(RPM_STORE_MANIFESTS).delete(packId);
        deletePackRecords(tx, packId, installedIds);
        await committed;
        forgetPack(packId, null);
    }

    /**
     * List all installed pack manifests.
     * @returns {Promise<Object[]>}
     */
    async function listPacks() {
        const database = await ensureDB();
        return idbGetAll(database, RPM_STORE_MANIFESTS);
    }

    /**
     * Check if a pack is installed.
     * @param {string} packId
     * @returns {Promise<boolean>}
     */
    async function hasPack(packId) {
        const database = await ensureDB();
        const manifest = await idbGet(database, RPM_STORE_MANIFESTS, packId);
        return !!manifest;
    }

    // ─── Audio loading ───────────────────────────────────────────

    /**
     * Pre-load all audio from a pack into AudioBuffer cache.
     * Call this before playback starts (e.g. entering practice/live mode).
     *
     * Never fails silently: the returned report says whether the pack could
     * be loaded and why not — a missing manifest ("old draft" referencing a
     * voice pack this device never had) previously no-op'd here and degraded
     * to TTS with no trace (2026-07-28 session).
     *
     * @param {string} packId
     * @returns {Promise<{packId: string, ok: boolean, reason?: string, cueCount?: number, decoded?: number, failed?: number, missing?: number, cached?: boolean}>}
     *          reason 'too-much-audio': cues past the memory limit were not loaded
     */
    function ensurePackLoaded(packId) {
        return queueLoad(() => loadPack(startLoad([packId], () => true), packId, false));
    }

    /**
     * Pre-load every pack an event uses. The cues it plays go in first, so when
     * the packs hold more than fits in memory, what is left out is not needed.
     * @param {Array<Object>} timeline - The event's actions
     * @returns {Promise<Object[]>} One ensurePackLoaded report per pack
     *          (reason 'error' if loading it threw)
     */
    function loadEventPacks(timeline) {
        const packIds = new Set();
        const needed = new Set();
        for (const { pack, cue, randomCues } of timeline) {
            if (!pack) continue;
            packIds.add(pack);
            for (const id of [cue, 'prep-lead'].concat(Array.isArray(randomCues) ? randomCues : [])) {
                needed.add(pack + ':' + id);
            }
        }
        return queueLoad(async () => {
            const load = startLoad([...packIds], (key) => needed.has(key));
            const reports = new Map();
            for (const neededOnly of [true, false]) {
                for (const id of packIds) {
                    reports.set(id, await loadPack(load, id, neededOnly).catch(e =>
                        ({ packId: id, ok: false, reason: 'error', error: String((e && e.message) || e) })));
                }
            }
            return [...reports.values()];
        });
    }

    function queueLoad(run) {
        const result = loadQueue.then(run);
        loadQueue = result.catch(() => {});
        return result;
    }

    /**
     * What one load works with.
     * @param {string[]} packIds - Packs to keep; any other makes room when needed
     * @param {function(string): boolean} isNeeded - Cache keys to keep above the rest
     */
    function startLoad(packIds, isNeeded) {
        for (const key of leftOut.keys()) {
            // A pack to load afresh may have new audio under an old name
            if (packIds.some(id => key.startsWith(id + ':') && !loadedPacks.has(id))) leftOut.delete(key);
        }
        return {
            isSpare: (key) => !packIds.some(id => key.startsWith(id + ':')),
            isNeeded,
            // A small file can decode to gigabytes, so the work has a limit
            // too, and cues with the same audio share one buffer.
            decodedBytes: 0,
            byContent: new Map(), // size + checksum → AudioBuffer, or only its size if left out
        };
    }

    const bufferBytes = (buffer) => buffer.length * buffer.numberOfChannels * 4;

    /**
     * Make room for a cue: first out are packs not in use, then, for a cue the
     * event needs, cues it does not. Drops nothing if that would not be enough.
     * @param {Object} load - From startLoad
     * @param {string} key - "packId:cueId"
     * @param {{length: number, numberOfChannels: number}} buffer - The cue's audio, or just its size
     * @returns {boolean} true if it fits now
     */
    function makeRoom(load, key, buffer) {
        const fits = (keys) => {
            let bytes = 0;
            for (const b of new Set(keys.map(k => bufferCache.get(k)).concat(buffer))) bytes += bufferBytes(b);
            return bytes <= RPM_MAX_DECODED_BYTES;
        };
        const all = [...bufferCache.keys()];
        if (fits(all)) return true;

        const spare = all.filter(load.isSpare);
        const unneeded = load.isNeeded(key) ? all.filter(k => !load.isSpare(k) && !load.isNeeded(k)) : [];
        const goFirst = spare.concat(unneeded);
        const going = new Set(goFirst);
        const kept = all.filter(k => !going.has(k));
        if (!fits(kept)) return false;

        // Drop as few as it takes
        let low = 1, high = goFirst.length;
        while (low < high) {
            const mid = (low + high) >> 1;
            if (fits(goFirst.slice(mid).concat(kept))) high = mid; else low = mid + 1;
        }
        goFirst.slice(0, low).forEach((k, i) => {
            if (i >= spare.length) leftOut.set(k, sizeOf(bufferCache.get(k)));
            bufferCache.delete(k);
            for (const id of loadedPacks.keys()) if (k.startsWith(id + ':')) loadedPacks.delete(id);
        });
        return true;
    }

    const sizeOf = ({ length, numberOfChannels }) => ({ length, numberOfChannels });

    /** Load one pack, again if a stored copy is replaced or deleted meanwhile. */
    async function loadPack(load, packId, neededOnly) {
        for (;;) {
            const started = generation;
            const report = await loadPackOnce(load, packId, neededOnly, () => generation !== started);
            if (report) return report;
        }
    }

    /** @returns {Promise<Object|null>} The load report, or null once isStale() */
    async function loadPackOnce(load, packId, neededOnly, isStale) {
        const prefix = packId + ':';
        if (loadedPacks.has(packId)) {
            const retry = neededOnly && [...leftOut.keys()].some(k => k.startsWith(prefix) && load.isNeeded(k));
            if (!retry) return Object.assign({ cached: true }, loadedPacks.get(packId));
            loadedPacks.delete(packId);
        }

        const database = await ensureDB();
        const manifest = await idbGet(database, RPM_STORE_MANIFESTS, packId);
        if (!manifest) {
            return { packId, ok: false, reason: 'not-installed' };
        }
        leadWords.set(packId, manifest.leadIn || null);

        const ctx = getAudioContext();
        if (!ctx) {
            return { packId, ok: false, reason: 'no-audio-context' };
        }
        const cueIds = Object.keys(manifest.cues);
        let decoded = 0, failed = 0, missing = 0, noRoom = 0;

        for (const cueId of cueIds) {
            const key = prefix + cueId;
            if (neededOnly && !load.isNeeded(key)) continue;
            if (bufferCache.has(key)) { decoded++; continue; }

            // Known not to fit, or too much decoded already to try another
            const size = leftOut.get(key);
            if (size ? !makeRoom(load, key, size) : load.decodedBytes > 2 * RPM_MAX_DECODED_BYTES) {
                leftOut.set(key, size || null);
                noRoom++;
                continue;
            }

            const arrayBuffer = await idbGet(database, RPM_STORE_AUDIO, key);
            if (!arrayBuffer) { missing++; continue; }

            const content = arrayBuffer.byteLength + ':' + calculateCrc32(new Uint8Array(arrayBuffer));
            let audioBuffer = load.byContent.get(content);
            if (!audioBuffer) {
                try {
                    audioBuffer = await ctx.decodeAudioData(arrayBuffer.slice(0));
                } catch (e) {
                    console.warn(`Failed to decode audio: ${key}`, e);
                    failed++;
                    continue;
                }
                load.decodedBytes += bufferBytes(audioBuffer);
            }
            if (isStale()) return null;
            if (makeRoom(load, key, audioBuffer)) {
                bufferCache.set(key, audioBuffer);
                leftOut.delete(key);
                decoded++;
            } else {
                audioBuffer = sizeOf(audioBuffer); // lets go of the sound itself
                leftOut.set(key, audioBuffer);
                noRoom++;
            }
            load.byContent.set(content, audioBuffer);
        }

        if (isStale()) return null;
        const ok = decoded === cueIds.length;
        const report = {
            packId,
            ok,
            reason: ok ? undefined : (noRoom ? 'too-much-audio' : 'cue-load-failures'),
            cueCount: cueIds.length,
            decoded, failed, missing,
        };
        if (!neededOnly) loadedPacks.set(packId, report);
        return report;
    }

    /** True if a cue is installed but was left out of memory for its size. */
    function isCueTooLong(packId, cueId) {
        return leftOut.has(packId + ':' + cueId);
    }

    // ─── Playback ────────────────────────────────────────────────

    /**
     * Play an AudioBuffer from the cache.
     * @param {string} cacheKey - "packId:cueId"
     * @param {number} [playbackRate=1] - Playback speed (e.g. 2 = double speed)
     * @returns {boolean} true if played
     */
    async function playBuffer(cacheKey, playbackRate = 1) {
        const buffer = bufferCache.get(cacheKey);
        if (!buffer) return false;

        try {
            const ctx = getAudioContext();
            // Resume if suspended (iOS requires user gesture)
            if (ctx.state === 'suspended') {
                await ctx.resume();
            }
            const source = ctx.createBufferSource();
            source.buffer = buffer;
            source.playbackRate.value = playbackRate;
            source.connect(ctx.destination);
            source.start(0);
            return true;
        } catch (e) {
            console.warn('Pack audio playback failed:', e);
            return false;
        }
    }

    // ─── Resolver ────────────────────────────────────────────────

    /**
     * Get a synchronous resolver function for use with audioService.
     * The resolver checks the AudioBuffer cache and plays if available.
     *
     * @returns {function(string, string, number=): boolean} (cueId, packId, speed?) → true if played
     */
    function getResolver() {
        return function resolvePackCue(cueId, packId, speed) {
            const key = packId + ':' + cueId;
            if (!bufferCache.has(key)) return false;
            playBuffer(key, speed || 1); // fire-and-forget async playback
            return true;
        };
    }

    /**
     * True if a decoded buffer for (packId, cueId) is loaded — checks existence
     * without playing. Used by baked mode and the offline bake's cue schedule.
     * @returns {boolean}
     */
    function hasCue(packId, cueId) {
        return bufferCache.has(packId + ':' + cueId);
    }

    /**
     * Return the decoded AudioBuffer for a "packId:cueId" key, or undefined.
     * Consumed by audioBake's offline render (getBuffer callback).
     * @param {string} key - "packId:cueId"
     * @returns {AudioBuffer|undefined}
     */
    function getBuffer(key) {
        return bufferCache.get(key);
    }

    /**
     * Put an AudioBuffer made in memory straight into the cache — used by the
     * built-in robot voice (robotVoice.js), whose lines live under the reserved
     * pack id "__robot". Nothing is stored in IndexedDB, so the robot "pack"
     * never shows in Manage Packs, listPacks() or pack validation; it is just
     * cache entries that pack playback and the offline bake already know how
     * to play.
     * @param {string} key - "packId:cueId"
     * @param {AudioBuffer} audioBuffer
     */
    function registerBuffer(key, audioBuffer) {
        bufferCache.set(key, audioBuffer);
    }

    /**
     * Read a cue's raw audio bytes straight from IndexedDB (no decode, no
     * cache). Used by the editor's "Play" button for saved recordings — it
     * doubles as the on-device diagnostic that the stored WAV is intact.
     * @param {string} packId
     * @param {string} cueId
     * @returns {Promise<ArrayBuffer|null>}
     */
    async function getCueAudioData(packId, cueId) {
        const database = await ensureDB();
        const data = await idbGet(database, RPM_STORE_AUDIO, packId + ':' + cueId);
        return data || null;
    }

    // ─── Public API ──────────────────────────────────────────────

    /**
     * Get pack manifest + cue count for UI display.
     * @param {string} packId
     * @returns {Promise<{id: string, name: string, version: string, cueCount: number}|null>}
     */
    async function getPackInfo(packId) {
        const database = await ensureDB();
        const manifest = await idbGet(database, RPM_STORE_MANIFESTS, packId);
        if (!manifest) return null;
        return {
            id: manifest.id,
            name: manifest.name,
            version: manifest.version || '1.0.0',
            cueCount: manifest.cues ? Object.keys(manifest.cues).length : 0,
            url: manifest.url || null,
        };
    }

    /**
     * Get array of cue IDs from a pack's manifest (for Plan 10 dropdowns).
     * @param {string} packId
     * @returns {Promise<string[]>}
     */
    async function getCueList(packId) {
        const database = await ensureDB();
        const manifest = await idbGet(database, RPM_STORE_MANIFESTS, packId);
        if (!manifest || !manifest.cues) return [];
        leadWords.set(packId, manifest.leadIn || null);
        return Object.keys(manifest.cues);
    }

    /**
     * The words a pack's `prep-lead` was recorded for, or null for "Get ready
     * to". Known once the pack is loaded or its cues are listed.
     */
    function getLeadWords(packId) {
        return leadWords.get(packId) || null;
    }

    /**
     * The words My Voice's `prep-lead` was recorded for.
     * @returns {Promise<string|null>} null when there is no such recording
     */
    async function getOwnLeadWords() {
        const database = await ensureDB();
        const manifest = await idbGet(database, RPM_STORE_MANIFESTS, getSyntheticPackId());
        if (!manifest || !manifest.cues || !('prep-lead' in manifest.cues)) return null;
        return manifest.leadIn || DEFAULT_LEAD_IN;
    }

    /**
     * Get stored events for a pack.
     * @param {string} packId
     * @returns {Promise<Array<{name: string, file: string, event: Object}>>}
     */
    async function getPackEvents(packId) {
        const database = await ensureDB();
        const all = await idbGetAll(database, RPM_STORE_EVENTS, packKeyRange(packId));
        return all
            .filter(e => e.packId === packId)
            .map(e => ({ name: e.name, file: e.file, event: e.event }));
    }

    // ─── Pack validation ────────────────────────────────────────

    /**
     * Validate event coverage against a pack manifest.
     * Checks which actions have full cues or no coverage (TTS fallback).
     *
     * @param {Object} manifest - Pack manifest with cues
     * @param {Array<{name: string, event: Object}>} events - Parsed event objects
     * @param {Set<string>} [cueSet] - Cues that have audio (default: all the manifest lists)
     * @returns {{covered: number, uncovered: Array, total: number}}
     */
    function validatePackEvents(manifest, events, cueSet = new Set(Object.keys(manifest.cues || {}))) {

        let covered = 0;
        const uncovered = [];
        let total = 0;
        // The event is a stranger's: only text is shown, and not much of it
        const shown = (v, max) => typeof v !== 'string' ? '' : v.length > max ? v.slice(0, max) + '…' : v;
        const ms = (v) => v && /^(string|number)$/.test(typeof v) ? new Date(v).getTime() : NaN;

        for (const { name, event } of events) {
            if (!Array.isArray(event.timeline)) continue;

            for (const action of event.timeline) {
                if (!action || typeof action !== 'object') continue;
                // Only check actions that reference this pack
                if (action.pack !== manifest.id) continue;
                total++;

                const cueId = action.cue;

                // Full cue match, or any one of the random takes
                if ((cueId && cueSet.has(cueId)) ||
                    (Array.isArray(action.randomCues) && action.randomCues.some(id => cueSet.has(id)))) {
                    covered++;
                    continue;
                }

                // Uncovered — will fall back to TTS
                // Compute relative timestamp for display
                let timeLabel = '';
                const secs = Math.round((ms(action.time) - ms(event.startTime)) / 1000);
                if (!isNaN(secs)) {
                    const m = Math.floor(secs / 60);
                    const s = secs % 60;
                    timeLabel = m + ':' + String(s).padStart(2, '0');
                }

                uncovered.push({
                    event: name,
                    time: timeLabel,
                    action: shown(action.action, 80),
                    cue: shown(cueId, 80) || '(none)',
                });
            }
        }

        return { covered, uncovered, total };
    }

    // ─── Synthetic Pack API (My Voice) ────────────────────────────────

    /**
     * Get or create the per-device synthetic pack ID (e.g. "voice-xxxx").
     * Persisted in localStorage so the same ID is reused across sessions.
     * @returns {string}
     */
    function getSyntheticPackId() {
        const STORAGE_KEY = 'conductor-voice-pack-id';
        let packId = localStorage.getItem(STORAGE_KEY);
        if (!packId) {
            // Generate a unique ID: "voice-" + 4 random base36 chars
            const chars = '0123456789abcdefghijklmnopqrstuvwxyz';
            let suffix = '';
            for (let i = 0; i < 4; i++) {
                suffix += chars.charAt(Math.floor(Math.random() * 36));
            }
            packId = 'voice-' + suffix;
            localStorage.setItem(STORAGE_KEY, packId);
        }
        return packId;
    }

    /**
     * Generate a cue ID from action text: lowercase, strip punctuation,
     * spaces → hyphens, ≤30 chars, with deduplication via -2, -3, etc.
     * @param {string} actionText
     * @returns {string}
     */
    function generateCueId(actionText) {
        // Lowercase, strip punctuation, spaces → hyphens
        let slug = actionText
            .toLowerCase()
            .replace(/[^\w\s-]/g, '')  // Remove non-word/space/hyphen
            .replace(/\s+/g, '-')       // Spaces → hyphens
            .replace(/-+/g, '-')        // Collapse multiple hyphens
            .replace(/^-+|-+$/g, '');   // Trim hyphens

        // Clamp to 30 chars
        if (slug.length > 30) {
            slug = slug.substring(0, 30);
        }

        // Nothing left (text in a non-Latin script): a random name, so two
        // different lines do not share one
        if (!slug) slug = 'cue-' + Math.random().toString(36).slice(2, 6);

        // Deduplicate against existing cues in the synthetic pack
        const packId = getSyntheticPackId();
        const syncManifest = bufferCache.get(packId + ':_manifest_') ||
                              (_lastSyntheticManifest);  // Check in-memory cache

        // "in" also skips names every object has, like "constructor"
        const cues = (syncManifest && syncManifest.cues) || {};

        let candidate = slug;
        let suffix = 2;
        while (candidate in cues) {
            candidate = slug + '-' + suffix;
            suffix++;
        }

        return candidate;
    }

    /** @type {Object|null} In-memory cache for synthetic manifest (faster than IDB for immediate re-records) */
    let _lastSyntheticManifest = null;

    /**
     * Save a recorded cue into the synthetic pack.
     * WAV-encodes the AudioBuffer, stores it in IDB, updates/creates the "My Voice" manifest.
     * @param {string} cueId - Suggested id
     * @param {AudioBuffer} audioBuffer
     * @param {{overwrite?: boolean, leadIn?: string}} [options] - overwrite replaces
     *        a recording this caller already owns. Otherwise a taken id (and the prep
     *        lead's) gets -2, -3, ... so no recording is ever replaced by a new one.
     *        leadIn: for the prep lead, the words it says (default "Get ready to").
     * @returns {Promise<{manifest: Object, cueId: string}>} cueId is the id the
     *          recording was stored under.
     * @throws {Error} If encoding fails or no encodeAudioBufferToWav available.
     */
    async function saveSyntheticCue(cueId, audioBuffer, { overwrite = false, leadIn } = {}) {
        if (typeof encodeAudioBufferToWav === 'undefined') {
            throw new Error('saveSyntheticCue: encodeAudioBufferToWav not available (audioBake.js must load first)');
        }

        const packId = getSyntheticPackId();
        const database = await ensureDB();

        // WAV-encode the AudioBuffer
        const wavBytes = encodeAudioBufferToWav(audioBuffer);

        // Read, decide the id and write in one transaction, so overlapping
        // saves (or a second tab) cannot lose each other's cue
        const tx = database.transaction(
            [RPM_STORE_MANIFESTS, RPM_STORE_AUDIO],
            'readwrite'
        );
        const committed = idbCommitted(tx);
        const manifests = tx.objectStore(RPM_STORE_MANIFESTS);

        let manifest;
        let finalId = cueId;
        const read = manifests.get(packId);
        read.onsuccess = () => {
            manifest = read.result || {
                id: packId,
                name: 'My Voice',
                version: '1.0.0',
                cues: {},
            };
            // "in" also skips names every object has, like "constructor"
            if (!overwrite) {
                for (let n = 2; finalId in manifest.cues || finalId === 'prep-lead'; n++) {
                    finalId = cueId + '-' + n;
                }
            }
            manifest.cues[finalId] = 'voices/' + finalId + '.wav';
            if (finalId === 'prep-lead') setLeadWords(manifest, leadIn);

            // Bump patch version
            const versionParts = (manifest.version || '1.0.0').split('.');
            const patch = parseInt(versionParts[2] || 0) + 1;
            manifest.version = versionParts[0] + '.' + versionParts[1] + '.' + patch;

            manifests.put(manifest);
            tx.objectStore(RPM_STORE_AUDIO).put(wavBytes, packId + ':' + finalId);
        };
        await committed;
        generation++; // a load under way must not bring the old sound back
        leadWords.set(packId, manifest.leadIn || null);

        // Update cache
        _lastSyntheticManifest = JSON.parse(JSON.stringify(manifest));  // Deep copy
        loadedPacks.delete(packId);  // Invalidate cache so re-records refresh
        bufferCache.delete(packId + ':' + finalId);

        return { manifest, cueId: finalId };
    }

    /**
     * How many recordings My Voice holds, as stored on this phone.
     * @returns {Promise<number>}
     */
    async function getSyntheticCueCount() {
        const database = await ensureDB();
        const manifest = await idbGet(database, RPM_STORE_MANIFESTS, getSyntheticPackId());
        return Object.keys((manifest && manifest.cues) || {}).length;
    }

    /**
     * Delete a cue from the synthetic pack.
     * Removes audio record + manifest entry + cache entries.
     * If last cue removed, manifest is kept (empty cues object).
     * @param {string} cueId
     * @returns {Promise<void>}
     */
    async function deleteSyntheticCue(cueId) {
        const packId = getSyntheticPackId();
        const database = await ensureDB();

        const tx = database.transaction(
            [RPM_STORE_MANIFESTS, RPM_STORE_AUDIO],
            'readwrite'
        );
        const committed = idbCommitted(tx);
        const manifests = tx.objectStore(RPM_STORE_MANIFESTS);

        let manifest;
        const read = manifests.get(packId);
        read.onsuccess = () => {
            manifest = read.result;
            if (!manifest) return;
            delete manifest.cues[cueId];
            manifests.put(manifest);
            tx.objectStore(RPM_STORE_AUDIO).delete(packId + ':' + cueId);
        };
        await committed;
        generation++; // a load under way must not bring the old sound back
        if (!manifest) return;

        // Update cache
        _lastSyntheticManifest = JSON.parse(JSON.stringify(manifest));
        bufferCache.delete(packId + ':' + cueId);
    }

    /**
     * Transcode one cue's stored bytes for export. WAVs become 32 kbps mono
     * MP3 (≈1/12 the size — recordings are what push a pack past the ~1 MB
     * QR-beam cap). Anything that isn't a WAV, or any decode/encode failure,
     * passes through unchanged: one stubborn cue must never fail an export,
     * and webkit-headless (no AudioContext) exports still work.
     * @param {ArrayBuffer} bytes - Stored cue audio
     * @returns {Promise<{data: Uint8Array, isMp3: boolean}>}
     */
    async function slimAudioForExport(bytes) {
        const raw = new Uint8Array(bytes);
        const isWav = raw.length > 12 &&
            raw[0] === 0x52 && raw[1] === 0x49 && raw[2] === 0x46 && raw[3] === 0x46; // "RIFF"
        const ctx = getAudioContext();
        if (!isWav || !ctx || typeof encodeAudioBufferToMp3 === 'undefined' ||
            typeof lamejs === 'undefined') {
            return { data: raw, isMp3: false };
        }
        try {
            const audioBuffer = await ctx.decodeAudioData(bytes.slice(0));
            return { data: encodeAudioBufferToMp3(audioBuffer), isMp3: true };
        } catch (e) {
            console.warn('Export transcode failed, keeping WAV:', e);
            return { data: raw, isMp3: false };
        }
    }

    /**
     * Export any installed pack as a valid zip file (ArrayBuffer).
     * Rebuilds the archive from IndexedDB — imported packs only exist as
     * extracted entries, not original zips. Includes manifest.json, every
     * cue's audio at its manifest path, and re-serialized bundled events so
     * manifest.events round-trips through importPackWithValidation.
     *
     * Audio is slimmed at export time only (WAV → 32 kbps mono MP3 via
     * slimAudioForExport); the exported manifest copy gets the rewritten
     * .mp3 paths while the stored manifest — and the stored full-quality
     * WAVs used for playback and the locked-screen bake — stay untouched.
     * Text and passthrough entries are DEFLATE'd; MP3s ship STORE'd.
     * @param {string} packId
     * @returns {Promise<ArrayBuffer>}
     * @throws {Error} If the pack is not installed.
     */
    async function exportPackZip(packId) {
        const database = await ensureDB();

        const manifest = await idbGet(database, RPM_STORE_MANIFESTS, packId);
        if (!manifest) {
            throw new Error('Pack not installed: ' + packId);
        }

        // Export works on a copy: cue paths may be rewritten to .mp3
        const exportManifest = JSON.parse(JSON.stringify(manifest));

        const files = [];
        const audioFiles = [];
        // go.wav and go.mp3 must not both become go.mp3
        const taken = new Set(Object.values(exportManifest.cues || {}));
        const renamed = new Map(); // WAV path → its MP3 path

        // Slim audio files first — the manifest copy must be serialized after
        // its paths are final.
        for (const cueId of Object.keys(exportManifest.cues || {})) {
            const key = packId + ':' + cueId;
            const audioArrayBuffer = await idbGet(database, RPM_STORE_AUDIO, key);
            if (!audioArrayBuffer) continue;

            const { data, isMp3 } = await slimAudioForExport(audioArrayBuffer);
            let path = exportManifest.cues[cueId];
            if (isMp3) {
                let mp3 = renamed.get(path);
                if (!mp3) {
                    const base = path.replace(/\.[^./]+$/, '');
                    mp3 = base + '.mp3';
                    for (let n = 2; mp3 !== path && taken.has(mp3); n++) mp3 = `${base}-${n}.mp3`;
                    taken.add(mp3);
                    renamed.set(path, mp3);
                }
                path = mp3;
                exportManifest.cues[cueId] = path;
            }
            // MP3 is already compressed; deflating passthrough WAVs still helps
            audioFiles.push({ name: path, data, compress: !isMp3 });
        }

        // manifest.json leads the archive, as import expects to find it
        const manifestBytes = new TextEncoder().encode(
            JSON.stringify(exportManifest, null, 2));
        files.push({ name: 'manifest.json', data: manifestBytes, compress: true });
        files.push(...audioFiles);

        // Add bundled event files (stored parsed at import; re-serialize)
        if (exportManifest.events && exportManifest.events.length > 0) {
            const packEvents = await idbGetAll(database, RPM_STORE_EVENTS, packKeyRange(packId));
            for (const rec of packEvents) {
                if (rec.packId === packId && rec.file && rec.event) {
                    files.push({
                        name: rec.file,
                        data: new TextEncoder().encode(JSON.stringify(rec.event, null, 2)),
                        compress: true,
                    });
                }
            }
        }

        // Build zip with CRC32
        return buildZipWithCrc32(files);
    }

    /**
     * Export the synthetic ("My Voice") pack as a zip file (ArrayBuffer).
     * Thin wrapper over exportPackZip with the empty-pack guard the editor
     * share card relies on.
     * @returns {Promise<ArrayBuffer>}
     * @throws {Error} If pack is empty or export fails.
     */
    async function exportSyntheticPackZip() {
        const packId = getSyntheticPackId();
        const database = await ensureDB();

        const manifest = await idbGet(database, RPM_STORE_MANIFESTS, packId);
        if (!manifest || Object.keys(manifest.cues || {}).length === 0) {
            throw new Error('No synthetic cues to export');
        }

        return exportPackZip(packId);
    }

    /**
     * Rename the synthetic pack. The name is stamped at creation time ("My
     * Voice"), so two people who swap recordings both end up with a row they
     * can't tell apart — this is the only way to relabel one. exportSyntheticPackZip
     * builds from the stored manifest, so the new name travels with the zip.
     * @param {string} name - New display name (trimmed, ≤60 chars).
     * @returns {Promise<Object|null>} Updated manifest, or null if no synthetic pack exists.
     */
    async function renameSyntheticPack(name) {
        const clean = String(name || '').trim().slice(0, 60);
        if (!clean) throw new Error('renameSyntheticPack: name cannot be empty');

        const packId = getSyntheticPackId();
        const database = await ensureDB();

        const tx = database.transaction([RPM_STORE_MANIFESTS], 'readwrite');
        const committed = idbCommitted(tx);
        const manifests = tx.objectStore(RPM_STORE_MANIFESTS);

        let manifest;
        const read = manifests.get(packId);
        read.onsuccess = () => {
            manifest = read.result;
            if (!manifest) return;
            manifest.name = clean;
            manifests.put(manifest);
        };
        await committed;
        if (!manifest) return null;

        _lastSyntheticManifest = JSON.parse(JSON.stringify(manifest));
        loadedPacks.delete(packId);  // force a reload so cached manifest copies refresh

        return manifest;
    }

    // ─── Zip building ────────────────────────────────────────────────────

    /**
     * Build a zip file from files, with real CRC32 checksums.
     * Entries with compress: true are DEFLATE'd (method 8) via pako when
     * that actually shrinks them; everything else is STORE'd. CRC32 is
     * always over the uncompressed data (zip spec) — extractZipFile
     * handles method 8 on the way back in.
     * @param {Array<{name: string, data: Uint8Array, compress?: boolean}>} files
     * @returns {ArrayBuffer}
     */
    function buildZipWithCrc32(files) {
        const localHeaders = [];
        const centralHeaders = [];
        let offset = 0;

        for (const file of files) {
            const nameBytes = new TextEncoder().encode(file.name);
            const crc32 = calculateCrc32(file.data);

            let payload = file.data;
            let method = 0;  // stored
            if (file.compress && typeof pako !== 'undefined' && pako.deflateRaw) {
                const deflated = pako.deflateRaw(file.data);
                if (deflated.length < file.data.length) {
                    payload = deflated;
                    method = 8;  // deflate
                }
            }

            // Local file header (30 bytes + name + payload)
            const localHeader = new Uint8Array(30 + nameBytes.length + payload.length);
            const lhView = new DataView(localHeader.buffer);

            lhView.setUint32(0, 0x04034b50, true);    // signature
            lhView.setUint16(4, 20, true);            // version needed
            lhView.setUint16(6, 0, true);             // flags
            lhView.setUint16(8, method, true);        // compression method
            lhView.setUint16(10, 0, true);            // mod time
            lhView.setUint16(12, 0, true);            // mod date
            lhView.setUint32(14, crc32, true);        // CRC32 (uncompressed data)
            lhView.setUint32(18, payload.length, true);    // compressed size
            lhView.setUint32(22, file.data.length, true);  // uncompressed size
            lhView.setUint16(26, nameBytes.length, true);  // name length
            lhView.setUint16(28, 0, true);            // extra length

            localHeader.set(nameBytes, 30);
            localHeader.set(payload, 30 + nameBytes.length);

            localHeaders.push(localHeader);

            // Central directory entry (46 bytes + name)
            const centralEntry = new Uint8Array(46 + nameBytes.length);
            const ceView = new DataView(centralEntry.buffer);

            ceView.setUint32(0, 0x02014b50, true);    // signature
            ceView.setUint16(4, 20, true);            // version made by
            ceView.setUint16(6, 20, true);            // version needed
            ceView.setUint16(8, 0, true);             // flags
            ceView.setUint16(10, method, true);       // compression method
            ceView.setUint16(12, 0, true);            // mod time
            ceView.setUint16(14, 0, true);            // mod date
            ceView.setUint32(16, crc32, true);        // CRC32 (uncompressed data)
            ceView.setUint32(20, payload.length, true);    // compressed
            ceView.setUint32(24, file.data.length, true);  // uncompressed
            ceView.setUint16(28, nameBytes.length, true);  // name length
            ceView.setUint16(30, 0, true);            // extra length
            ceView.setUint16(32, 0, true);            // comment length
            ceView.setUint16(34, 0, true);            // disk start
            ceView.setUint16(36, 0, true);            // internal attrs
            ceView.setUint32(38, 0, true);            // external attrs
            ceView.setUint32(42, offset, true);       // local header offset

            centralEntry.set(nameBytes, 46);
            centralHeaders.push(centralEntry);

            offset += localHeader.length;
        }

        // Assemble: local headers + central directory + EOCD
        const centralDirOffset = offset;
        let centralDirSize = 0;
        for (const ch of centralHeaders) centralDirSize += ch.length;

        // End of Central Directory (22 bytes)
        const eocd = new Uint8Array(22);
        const eocdView = new DataView(eocd.buffer);
        eocdView.setUint32(0, 0x06054b50, true);     // signature
        eocdView.setUint16(4, 0, true);               // disk number
        eocdView.setUint16(6, 0, true);               // central dir disk
        eocdView.setUint16(8, files.length, true);    // entries on disk
        eocdView.setUint16(10, files.length, true);   // total entries
        eocdView.setUint32(12, centralDirSize, true); // central dir size
        eocdView.setUint32(16, centralDirOffset, true); // central dir offset
        eocdView.setUint16(20, 0, true);              // comment length

        // Concatenate
        const totalSize = offset + centralDirSize + 22;
        const result = new Uint8Array(totalSize);
        let pos = 0;

        for (const lh of localHeaders) {
            result.set(lh, pos);
            pos += lh.length;
        }
        for (const ch of centralHeaders) {
            result.set(ch, pos);
            pos += ch.length;
        }
        result.set(eocd, pos);

        return result.buffer;
    }

    /**
     * Calculate CRC32 of a byte array using a lookup table.
     * Vector: CRC32("123456789") = 0xCBF43926
     * @param {Uint8Array} data
     * @returns {number}
     */
    function calculateCrc32(data) {
        const table = makeCrc32Table();
        let crc = 0xFFFFFFFF;
        for (let i = 0; i < data.length; i++) {
            const byte = data[i];
            crc = (crc >>> 8) ^ table[(crc ^ byte) & 0xFF];
        }
        return (crc ^ 0xFFFFFFFF) >>> 0;  // Unsigned
    }

    /**
     * Build a CRC32 lookup table (256 entries).
     * @returns {Uint32Array}
     */
    function makeCrc32Table() {
        const table = new Uint32Array(256);
        for (let i = 0; i < 256; i++) {
            let c = i;
            for (let k = 0; k < 8; k++) {
                c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
            }
            table[i] = c >>> 0;
        }
        return table;
    }

    return {
        peekPack,
        peekManifest,
        importPack,
        importPackWithValidation,
        validatePackEvents,
        deletePack,
        listPacks,
        hasPack,
        ensurePackLoaded,
        loadEventPacks,
        isCueTooLong,
        getResolver,
        hasCue,
        getBuffer,
        registerBuffer,
        getCueAudioData,
        getAudioContext,
        getPackInfo,
        getCueList,
        getLeadWords,
        getPackEvents,

        // Pack export (any installed pack → zip)
        exportPackZip,

        // Synthetic pack API
        getSyntheticPackId,
        getSyntheticCueCount,
        getOwnLeadWords,
        generateCueId,
        saveSyntheticCue,
        deleteSyntheticCue,
        exportSyntheticPackZip,
        renameSyntheticPack,

        close,

        // For testing/debugging
        getBufferCache: () => bufferCache,
        getLoadedPacks: () => loadedPacks,
    };
}
