const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { MB, text, buildZip, CUE, manifestOf, packOf } = require('./pack-zip');

// ═════════════════════════════════════════════════════════════════════
// Packs and beams come from strangers. A zip can lie about sizes, name the
// same file many times, or carry a manifest of the wrong shape. Each case
// must end in a plain message with nothing stored, and packs the app has
// always accepted must still import.
// ═════════════════════════════════════════════════════════════════════

/**
 * Import through the app; report the message, what is stored, how long it took
 * and the most any one inflate produced (output thrown away still costs time
 * and memory, so "rejected in the end" is not enough).
 */
async function importZip(page, b64) {
    return page.evaluate(async (b) => {
        let mostInflated = 0;
        const push = pako.Inflate.prototype.push;
        pako.Inflate.prototype.push = function (...args) {
            const ok = push.apply(this, args);
            mostInflated = Math.max(mostInflated, this.strm.total_out);
            return ok;
        };
        const bytes = Uint8Array.from(atob(b), c => c.charCodeAt(0));
        const mgr = createResourcePackManager();
        const out = { error: null };
        const t0 = performance.now();
        try {
            const r = await mgr.importPackWithValidation(bytes.buffer);
            out.manifest = r.manifest;
            out.validation = r.validation;
            out.missingCues = r.missingCues;
            out.badEvents = r.badEvents;
        } catch (e) { out.error = String(e.message); }
        out.ms = performance.now() - t0;
        out.mostInflated = mostInflated;
        pako.Inflate.prototype.push = push;
        const db = await openPackDB();
        out.packs = (await idbGetAll(db, 'manifests')).map(m => m.id);
        out.audioKeys = await new Promise(res => {
            const q = db.transaction('audio').objectStore('audio').getAllKeys();
            q.onsuccess = () => res(q.result);
        });
        out.events = await idbGetAll(db, 'events');
        db.close();
        return out;
    }, b64);
}

test.beforeEach(async ({ page }) => { await page.goto('/'); });

const rejected = {
    'deflate stream bigger than declared': [
        () => packOf(manifestOf(), { name: 'a.mp3', data: Buffer.alloc(60 * MB), deflate: true, declared: 1000 }), /size mismatch/],
    'deflate stream smaller than declared': [
        () => packOf(manifestOf(), { name: 'a.mp3', data: Buffer.alloc(100), deflate: true, declared: 5000 }), /size mismatch/],
    'stored entry with a wrong size': [
        () => packOf(manifestOf(), { ...CUE, declared: 400 }), /size mismatch/],
    'one file over 50 MB': [
        () => packOf(manifestOf(), { name: 'a.mp3', data: Buffer.alloc(51 * MB), deflate: true }), /File too large/],
    'files that add up past 100 MB': [
        () => packOf(manifestOf({ cues: { a: '1', b: '2', c: '3' } }),
            ...['1', '2', '3'].map(name => ({ name, data: Buffer.alloc(40 * MB), deflate: true }))), /too large \(120 MB, max 100 MB\)/],
    'many cues naming one big file': [
        () => packOf(manifestOf({ cues: Object.fromEntries([...Array(50)].map((_, i) => ['c' + i, 'big'])) }),
            { name: 'big', data: Buffer.alloc(10 * MB), deflate: true }), /too large .*max 100 MB/],
    'a manifest over 5 MB': [
        () => buildZip([{ name: 'manifest.json', data: Buffer.alloc(6 * MB, 32), deflate: true }]), /File too large: manifest/],
    'a manifest that is null': [() => packOf('null'), /^Invalid pack/],
    'a manifest that is a list': [() => packOf([]), /^Invalid pack/],
    'cues as a list': [() => packOf(manifestOf({ cues: ['a.mp3'] }), CUE), /missing "cues"/],
    'too many cues': [
        () => packOf(manifestOf({ cues: Object.fromEntries([...Array(5001)].map((_, i) => ['c' + i, 'x'])) })), /too many cues/],
    'a huge cue id': [() => packOf(manifestOf({ cues: { ['x'.repeat(300)]: 'a.mp3' } }), CUE), /cue id is longer/],
    'events that is a number': [() => packOf(manifestOf({ events: 5 }), CUE), /"events" must be a list/],
    'events holding null': [() => packOf(manifestOf({ events: [null] }), CUE), /"events" must be a list/],
    'too many events': [
        () => packOf(manifestOf({ events: Array(501).fill({ file: 'e' }) }), CUE), /too many events/],
    'event files that add up past 100 MB': [
        () => packOf(manifestOf({ events: Array(300).fill({ file: 'e' }) }), CUE,
            { name: 'e', data: Buffer.alloc(4 * MB, 32), deflate: true }), /too large .*max 100 MB/],
    'the built-in voice id': [() => packOf(manifestOf({ id: '__robot' }), CUE), /"id" must be/],
    'the id __proto__': [() => packOf('{"id":"__proto__","name":"x","cues":{}}'), /"id" must be/],
    'an id with a colon': [() => packOf(manifestOf({ id: 'a:b' }), CUE), /"id" must be/],
    'an id over 100 characters': [() => packOf(manifestOf({ id: 'x'.repeat(101) }), CUE), /"id" must be/],
};

for (const [name, [zip, message]] of Object.entries(rejected)) {
    test(`pack rejected, nothing stored: ${name}`, async ({ page }) => {
        const r = await importZip(page, zip());
        expect(r.error).toMatch(message);
        expect(r.error.length).toBeLessThan(200);
        expect(r.packs).toEqual([]);
        expect(r.audioKeys).toEqual([]);
        expect(r.events).toEqual([]);
        expect(r.ms).toBeLessThan(10000);
        // 50 MB file cap, or the declared size plus one 16 KB slice of input
        expect(r.mostInflated).toBeLessThan(name.startsWith('deflate stream bigger') ? 20 * MB : 51 * MB);
    });
}

test('a write that throws halfway stores nothing', async ({ page }) => {
    // Data nested thousands deep makes put() itself throw, after the manifest
    // and audio were already queued.
    await page.evaluate(() => {
        const put = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function (value, ...rest) {
            if (value && value.packId) throw new RangeError('Maximum call stack size exceeded');
            return put.call(this, value, ...rest);
        };
    });
    const r = await importZip(page, packOf(manifestOf({ events: [{ file: 'e.json' }] }), CUE,
        { name: 'e.json', data: text({ title: 'E', timeline: [] }) }));
    expect(r.error).toMatch(/could not be stored/);
    expect(r.packs).toEqual([]);
    expect(r.audioKeys).toEqual([]);
});

test('one damaged bundled event is skipped and named; the pack still imports', async ({ page }) => {
    const r = await importZip(page, packOf(
        manifestOf({ events: [{ file: 'big', name: 'Big' }, { file: 'lies', name: 'Lies' }, { file: 'ok', name: 'Ok' }] }), CUE,
        { name: 'big', data: Buffer.alloc(6 * MB, 32), deflate: true },
        { name: 'lies', data: text('{"title":"x"}'), deflate: true, declared: 5 },
        { name: 'ok', data: text({ title: 'Ok', timeline: [] }) }));
    expect(r.error).toBeNull();
    expect(r.badEvents).toEqual(['Big', 'Lies']);
    expect(r.events.map(e => e.name)).toEqual(['Ok']);
});

test('a cue with no audio file is reported and does not count as covered', async ({ page }) => {
    const step = (extra) => ({ pack: 'probe', action: 'x', ...extra });
    const r = await importZip(page, packOf(
        manifestOf({ cues: { a: 'a.mp3', gone: 'gone.mp3' }, events: [{ file: 'e.json' }] }), CUE,
        { name: 'e.json', data: text({ title: 'E', timeline: [step({ cue: 'a' }), step({ cue: 'gone' }), step({ randomCues: ['gone', 'a'] })] }) }));
    expect(r.missingCues).toEqual(['gone']);
    expect([r.validation.covered, r.validation.total]).toEqual([2, 3]);
    expect(r.validation.uncovered.map(u => u.cue)).toEqual(['gone']);
});

test('updating or deleting a pack leaves nothing of the old copy behind', async ({ page }) => {
    const both = manifestOf({ cues: { a: 'a.mp3', old: 'a.mp3' }, events: [{ file: 'e.json' }] });
    await importZip(page, packOf(manifestOf({ id: 'probe-2' }), CUE)); // a neighbour, never touched
    await importZip(page, packOf(both, CUE, { name: 'e.json', data: text({ title: 'E', timeline: [] }) }));
    const updated = await importZip(page, packOf(manifestOf(), CUE));
    expect(updated.audioKeys).toEqual(['probe-2:a', 'probe:a']);
    expect(updated.events).toEqual([]);

    const left = await page.evaluate(async () => {
        const db = await openPackDB();
        // An orphan from a build that did not clean up
        const tx = db.transaction('audio', 'readwrite');
        const done = idbCommitted(tx);
        tx.objectStore('audio').put(new ArrayBuffer(4), 'probe:orphan');
        await done;
        await packManager.deletePack('probe');
        return new Promise(res => {
            const q = db.transaction('audio').objectStore('audio').getAllKeys();
            q.onsuccess = () => { db.close(); res(q.result); };
        });
    });
    expect(left).toEqual(['probe-2:a']);
});

test('decoded audio has its own limit, and cues with the same audio share it', async ({ page }) => {
    const files = [1, 2, 3, 4, 5, 6].map(n => ({ name: 'f' + n, data: Buffer.alloc(100, n) }));
    const own = packOf(manifestOf({ id: 'many', cues: Object.fromEntries(files.map(f => [f.name, f.name])) }), ...files);
    const same = packOf(manifestOf({ id: 'same', cues: Object.fromEntries([...Array(2000)].map((_, i) => ['c' + i, 'f1'])) }), files[0]);
    const r = await page.evaluate(async (zips) => {
        let decodes = 0;
        window.AudioContext = class {
            async decodeAudioData() { decodes++; return { length: 25 * 1024 * 1024, numberOfChannels: 1 }; } // 100 MB each
        };
        const mgr = createResourcePackManager();
        const out = {};
        for (const [id, b] of Object.entries(zips)) {
            await mgr.importPack(Uint8Array.from(atob(b), c => c.charCodeAt(0)).buffer);
            decodes = 0;
            const first = await mgr.ensurePackLoaded(id);
            const again = await mgr.ensurePackLoaded(id);
            out[id] = { decodes, ok: first.ok, reason: first.reason, decoded: first.decoded, againOk: again.ok };
        }
        return out;
    }, { many: own, same });
    expect(r.many).toEqual({ decodes: 5, ok: false, reason: 'too-much-audio', decoded: 4, againOk: false });
    expect(r.same).toEqual({ decodes: 1, ok: true, decoded: 2000, againOk: true });
});

test('pack ids people already use still import', async ({ page }) => {
    for (const id of ['demo-the-stillness', 'voice-ab12', 'My_Pack 2.0', 'constructor', 'été']) {
        const r = await importZip(page, packOf(manifestOf({ id }), CUE));
        expect(r.error, id).toBeNull();
        expect(r.packs).toContain(id);
        expect(r.audioKeys).toContain(id + ':a');
    }
});

test('odd but harmless packs import with the odd parts tidied', async ({ page }) => {
    const manifest = '{"id":"odd","name":"' + 'N'.repeat(5000) + '","version":{"toString":1},"url":{"toString":1},' +
        '"cues":{"a":"a.mp3","__proto__":"a.mp3","constructor":"a.mp3","num":5,"obj":{},"none":null,"gone":"gone.mp3"},' +
        '"events":[{"file":"e.json"},{"file":"e2.json","name":7},{"name":"no file"},{"file":"null.json"},{"file":"weird.json"}]}';
    const r = await importZip(page, packOf(manifest, CUE,
        { name: 'e.json', data: text({ title: 'One', timeline: [null, 5, { pack: 'odd', cue: 'a' }, { pack: 'odd', cue: 'z' }] }) },
        { name: 'e2.json', data: text({ title: 'Two', timeline: 5 }) },
        { name: 'null.json', data: text('null') },
        { name: 'weird.json', data: text('not json') }));
    expect(r.error).toBeNull();
    expect(r.manifest.name.length).toBe(100);
    expect(r.manifest.version).toBe('1.0.0');
    expect(r.manifest.url).toBeUndefined();
    expect(r.audioKeys.sort()).toEqual(['odd:__proto__', 'odd:a', 'odd:constructor']);
    expect(r.events.map(e => [e.name, e.event.title])).toEqual([['e.json', 'One'], ['e2.json', 'Two']]);
    expect([r.validation.covered, r.validation.total]).toEqual([1, 2]);

    // The Packs screen can still list it, and it survives an export and re-import.
    await page.evaluate(() => transitionTo('packs'));
    await expect(page.locator('#pack-list .pack-card')).toHaveCount(1);
    const again = await page.evaluate(async () => {
        const zip = await packManager.exportPackZip('odd');
        return Object.keys((await packManager.importPack(zip)).cues).length;
    });
    expect(again).toBe(7);
});

test('two bundled events with the same name keep their own content', async ({ page }) => {
    const r = await importZip(page, packOf(
        manifestOf({ events: [{ file: '1.json', name: 'Same' }, { file: '2.json', name: 'Same' }] }), CUE,
        { name: '1.json', data: text({ title: 'First', timeline: [] }) },
        { name: '2.json', data: text({ title: 'Second', timeline: [] }) }));
    expect(r.events.map(e => e.event.title)).toEqual(['First', 'Second']);
});

test('duplicate zip entries: the manifest checked is the manifest stored', async ({ page }) => {
    const zip = buildZip([
        { name: 'manifest.json', data: text(manifestOf({ id: 'first' })) }, CUE,
        { name: 'manifest.json', data: text(manifestOf({ id: 'second' })) },
    ]);
    const peeked = await page.evaluate(async (b) =>
        (await packManager.peekManifest(Uint8Array.from(atob(b), c => c.charCodeAt(0)).buffer)).id, zip);
    const r = await importZip(page, zip);
    expect(peeked).toBe('first');
    expect(r.packs).toEqual(['first']);
});

test('zips with thousands of tiny entries import or fail quickly', async ({ page }) => {
    const files = [...Array(20000)].map((_, i) => ({ name: 'f' + i, data: Buffer.alloc(1) }));
    const cues = Object.fromEntries(files.slice(0, 4000).map(f => [f.name, f.name]));
    const r = await importZip(page, packOf(manifestOf({ cues }), ...files));
    expect(r.error).toBeNull();
    expect(r.ms).toBeLessThan(10000);
});

test('a full disk ends the import with an error instead of hanging', async ({ page }) => {
    const r = await page.evaluate(async (b) => {
        // A quota failure ends the transaction with "abort" and no request error.
        const put = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function (...args) {
            const req = put.apply(this, args);
            this.transaction.abort();
            IDBObjectStore.prototype.put = () => req;
            return req;
        };
        const done = packManager.importPack(Uint8Array.from(atob(b), c => c.charCodeAt(0)).buffer)
            .then(() => 'stored', () => 'rejected');
        return Promise.race([done, new Promise(res => setTimeout(() => res('hung'), 3000))]);
    }, packOf(manifestOf(), CUE));
    expect(r).toBe('rejected');
});

for (const f of fs.readdirSync(path.join(__dirname, '../docs/packs')).filter(f => f.endsWith('.zip'))) {
    test(`shipped pack still imports whole: ${f}`, async ({ page }) => {
        const r = await importZip(page, fs.readFileSync(path.join(__dirname, '../docs/packs', f)).toString('base64'));
        expect(r.error).toBeNull();
        expect(r.audioKeys.length).toBe(Object.keys(r.manifest.cues).length);
        expect(r.events.length).toBe(1);
        expect(r.validation.uncovered).toEqual([]);
    });
}

test('first recording of a step named like a built-in keeps its clip', async ({ page }) => {
    const id = await page.evaluate(() => packManager.generateCueId('__proto__'));
    expect(id).not.toBe('__proto__');
});

// ─── Beams ───────────────────────────────────────────────────────────

/** Page-side source: build one beam frame from a header and a body. */
const beamFrame = `(h, body) => {
    const f = new Uint8Array(18 + body.length), v = new DataView(f.buffer);
    v.setUint8(0, 1); v.setUint8(1, h.type); v.setUint16(2, h.k, true); v.setUint16(4, h.blockSize, true);
    v.setUint32(6, h.length, true); v.setUint32(10, h.crc || 0, true); v.setUint32(14, h.seed || 0, true);
    f.set(body, 18);
    return 'CB1:' + beamBytesToBase64(f);
}`;

test('beam: a payload that unpacks past the cap ends in too-large', async ({ page }) => {
    const r = await page.evaluate(() => ['pack', 'event', 'any'].map((payloadType) => {
        const enc = createBeamEncoder(new Uint8Array(64 * 1024 * 1024), { payloadType });
        const dec = createBeamDecoder();
        let last, inflated = 0;
        const push = pako.Inflate.prototype.push;
        pako.Inflate.prototype.push = function (...args) {
            const ok = push.apply(this, args);
            inflated = this.strm.total_out;
            return ok;
        };
        for (let s = 0; s < enc.k; s++) last = dec.addFrame(enc.frameAt(s));
        pako.Inflate.prototype.push = push;
        return [last.status, last.reason, dec.getPayload(), dec.hasFailed(), inflated > 0 && inflated < 20 * 1024 * 1024];
    }));
    // The last value: it stopped early, not after unpacking all 64 MB
    for (const one of r) expect(one).toEqual(['error', 'too-large', null, true, true]);
});

test('beam: an absurd header is refused before latching, and a real transfer still starts', async ({ page }) => {
    const r = await page.evaluate((src) => {
        const frame = eval(src);
        const dec = createBeamDecoder();
        const why = (h, n) => dec.addFrame(frame(h, new Uint8Array(n))).reason;
        const out = [
            why({ type: 0, k: Math.ceil(3 * 1024 * 1024 / 900), blockSize: 900, length: 3 * 1024 * 1024 }, 900),
            why({ type: 1, k: 60000, blockSize: 100, length: 6000000 }, 100),
            why({ type: 0, k: 65535, blockSize: 1, length: 65535 }, 1),
            why({ type: 0, k: 0, blockSize: 900, length: 0 }, 900),
            why({ type: 0, k: 1, blockSize: 0, length: 0 }, 1),
            why({ type: 9, k: 1, blockSize: 900, length: 10 }, 900),
            why({ type: 0, k: 5, blockSize: 900, length: 0xFFFFFFFF }, 900),
        ];
        const enc = createBeamEncoder(new Uint8Array([1, 2, 3]), { payloadType: 'pack' });
        return { out, after: dec.addFrame(enc.frameAt(0)).status };
    }, beamFrame);
    expect(r.out).toEqual(['too-large', 'too-large', 'too-large', 'bad-header', 'bad-header', 'bad-header', 'bad-header']);
    expect(r.after).toBe('complete');
});
