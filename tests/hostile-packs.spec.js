const { test, expect } = require('@playwright/test');
const zlib = require('zlib');
const fs = require('fs');
const path = require('path');

// ═════════════════════════════════════════════════════════════════════
// Packs and beams come from strangers. A zip can lie about sizes, name the
// same file many times, or carry a manifest of the wrong shape. Each case
// must end in a plain message with nothing stored, and packs the app has
// always accepted must still import.
// ═════════════════════════════════════════════════════════════════════

const MB = 1024 * 1024;
const text = (v) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v));

/**
 * Zip builder that can lie. file: { name, data, deflate, declared }
 * declared = the uncompressed size written in the headers.
 */
function buildZip(files) {
    const locals = [], centrals = [];
    let offset = 0;
    for (const f of files) {
        const name = Buffer.from(f.name);
        const body = f.deflate ? zlib.deflateRawSync(f.data) : f.data;
        const declared = f.declared === undefined ? f.data.length : f.declared;
        const lh = Buffer.alloc(30);
        lh.writeUInt32LE(0x04034b50, 0);
        lh.writeUInt16LE(f.deflate ? 8 : 0, 8);
        lh.writeUInt32LE(body.length, 18);
        lh.writeUInt32LE(declared, 22);
        lh.writeUInt16LE(name.length, 26);
        const ce = Buffer.alloc(46);
        ce.writeUInt32LE(0x02014b50, 0);
        ce.writeUInt16LE(f.deflate ? 8 : 0, 10);
        ce.writeUInt32LE(body.length, 20);
        ce.writeUInt32LE(declared, 24);
        ce.writeUInt16LE(name.length, 28);
        ce.writeUInt32LE(offset, 42);
        locals.push(lh, name, body);
        centrals.push(ce, name);
        offset += 30 + name.length + body.length;
    }
    const cd = Buffer.concat(centrals);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(files.length, 8);
    eocd.writeUInt16LE(files.length, 10);
    eocd.writeUInt32LE(cd.length, 12);
    eocd.writeUInt32LE(offset, 16);
    return Buffer.concat([...locals, cd, eocd]).toString('base64');
}

const CUE = { name: 'a.mp3', data: Buffer.alloc(500, 7) };
const manifestOf = (extra) => ({ id: 'probe', name: 'Probe', version: '1.0.0', cues: { a: 'a.mp3' }, ...extra });
const packOf = (manifest, ...files) => buildZip([{ name: 'manifest.json', data: text(manifest) }, ...files]);

/** Import through the app; report the message, what is stored, and how long it took. */
async function importZip(page, b64) {
    return page.evaluate(async (b) => {
        const bytes = Uint8Array.from(atob(b), c => c.charCodeAt(0));
        const mgr = createResourcePackManager();
        const out = { error: null };
        const t0 = performance.now();
        try {
            const r = await mgr.importPackWithValidation(bytes.buffer);
            out.manifest = r.manifest;
            out.validation = r.validation;
        } catch (e) { out.error = String(e.message); }
        out.ms = performance.now() - t0;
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

test.beforeEach(async ({ page }) => { await page.goto('/test-qrbeam.html'); await page.goto('/'); });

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
    'an event file over 5 MB': [
        () => packOf(manifestOf({ events: [{ file: 'e' }] }), CUE, { name: 'e', data: Buffer.alloc(6 * MB, 32), deflate: true }), /File too large: e /],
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
        expect(r.ms).toBeLessThan(10000);
    });
}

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

/** Feed frames built in the page to a fresh decoder; returns the statuses. */
const beamFrame = `(h, body) => {
    const f = new Uint8Array(18 + body.length), v = new DataView(f.buffer);
    v.setUint8(0, 1); v.setUint8(1, h.type); v.setUint16(2, h.k, true); v.setUint16(4, h.blockSize, true);
    v.setUint32(6, h.length, true); v.setUint32(10, h.crc || 0, true); v.setUint32(14, h.seed || 0, true);
    f.set(body, 18);
    return 'CB1:' + beamBytesToBase64(f);
}`;

test('beam: a payload that unpacks past the cap ends in too-large', async ({ page }) => {
    const r = await page.evaluate(() => ['pack', 'event', 'any'].map((payloadType) => {
        const enc = createBeamEncoder(new Uint8Array(6 * 1024 * 1024), { payloadType });
        const dec = createBeamDecoder();
        let last;
        for (let s = 0; s < enc.k; s++) last = dec.addFrame(enc.frameAt(s));
        return [last.status, last.reason, dec.getPayload(), dec.hasFailed()];
    }));
    for (const one of r) expect(one).toEqual(['error', 'too-large', null, true]);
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
