const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { MB, text, buildZip, paddedByte, CUE, manifestOf, packOf } = require('./pack-zip');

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

/** n files over the same 1.7 MB of packed bytes, each unpacking to one byte */
const sharing = (n) => [...Array(n)].map((_, i) => i
    ? { name: 'f' + i, sharesWith: 'f0', deflate: true, declared: 1 }
    : { name: 'f0', packed: paddedByte(1.7 * MB), deflate: true, declared: 1 });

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
    'cues that share packed bytes adding up past 100 MB': [
        () => packOf(manifestOf({ cues: Object.fromEntries([...Array(60)].map((_, i) => ['c' + i, 'f' + i])) }),
            ...sharing(60)), /too large .*max 100 MB/],
    'event files that share packed bytes adding up past 100 MB': [
        () => packOf(manifestOf({ events: [...Array(60)].map((_, i) => ({ file: 'f' + i })) }), CUE,
            ...sharing(60)), /too large .*max 100 MB/],
    'the built-in voice id': [() => packOf(manifestOf({ id: '__robot' }), CUE), /"id" must be/],
    'the id __proto__': [() => packOf('{"id":"__proto__","name":"x","cues":{}}'), /"id" must be/],
    'an id with a colon': [() => packOf(manifestOf({ id: 'a:b' }), CUE), /"id" must be/],
    'an id with a line break': [() => packOf(manifestOf({ id: 'a\nb' }), CUE), /"id" must be/],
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
        { name: 'big', data: text({ title: 'x'.repeat(6 * MB), timeline: [] }), deflate: true },
        { name: 'lies', data: text('{"title":"x"}'), deflate: true, declared: 5 },
        { name: 'ok', data: text({ title: 'Ok', timeline: [] }) }));
    expect(r.error).toBeNull();
    expect(r.badEvents).toEqual(['Big', 'Lies']);
    expect(r.events.map(e => e.name)).toEqual(['Ok']);
});

test('bundled events past 5 MB in all are left out and named', async ({ page }) => {
    const two = (name) => ({ name, data: text({ title: 'x'.repeat(2 * MB), timeline: [] }), deflate: true });
    const r = await importZip(page, packOf(manifestOf({ events: ['A', 'B', 'C', 'D'].map(name => ({ file: name, name })) }), CUE,
        two('A'), two('B'), two('C'), { name: 'D', data: text({ title: 'small', timeline: [] }) }));
    expect(r.error).toBeNull();
    expect(r.badEvents).toEqual(['C']);
    expect(r.events.map(e => e.name)).toEqual(['A', 'B', 'D']);
});

test('files no cue or event names are not unpacked and do not count', async ({ page }) => {
    const r = await importZip(page, packOf(manifestOf(), { ...CUE, deflate: true },
        ...['1', '2', '3'].map(name => ({ name: 'master' + name, data: Buffer.alloc(60 * MB), deflate: true }))));
    expect(r.error).toBeNull();
    expect(r.audioKeys).toEqual(['probe:a']);
    expect(r.mostInflated).toBe(CUE.data.length);
});

test('a file many cues share is unpacked once', async ({ page }) => {
    const zip = packOf(manifestOf({ cues: Object.fromEntries([...Array(50)].map((_, i) => ['c' + i, 'a.mp3'])) }),
        { ...CUE, deflate: true });
    const r = await page.evaluate(async (b) => {
        let streams = 0;
        const push = pako.Inflate.prototype.push;
        pako.Inflate.prototype.push = function (...args) { streams++; return push.apply(this, args); };
        await packManager.importPack(Uint8Array.from(atob(b), c => c.charCodeAt(0)).buffer);
        pako.Inflate.prototype.push = push;
        return streams;
    }, zip);
    expect(r).toBe(1); // the manifest is not packed
});

test('the page gets turns while a pack unpacks, and never sees half of it', async ({ page }) => {
    const files = [...Array(200)].map((_, i) => ({ name: 'f' + i, data: Buffer.alloc(10, i) }));
    const zip = packOf(manifestOf({ cues: Object.fromEntries(files.map(f => [f.name, f.name])) }), ...files);
    const r = await page.evaluate(async (b) => {
        const mgr = createResourcePackManager();
        const db = await openPackDB();
        const now = performance.now.bind(performance);
        let t = 0, turns = 0, done = false;
        const seen = new Set();
        performance.now = () => t += 100; // as if every file took 100 ms
        const watch = (async () => {
            while (!done) {
                await new Promise(res => setTimeout(res, 0));
                if (done) break;
                turns++;
                const [packs, audio] = [await idbGetAllKeys(db, 'manifests'), await idbGetAllKeys(db, 'audio')];
                if (!done) seen.add(packs.length + '/' + audio.length);
            }
        })();
        await mgr.importPack(Uint8Array.from(atob(b), c => c.charCodeAt(0)).buffer);
        done = true;
        performance.now = now;
        await watch;
        db.close();
        return { turns, seen: [...seen].filter(s => s !== '0/0' && s !== '1/200' && s !== '0/200') };
    }, zip);
    expect(r.turns).toBeGreaterThan(15);
    expect(r.seen).toEqual([]);
});

test('an update that lacks its own audio is refused and keeps what is installed', async ({ page }) => {
    const manifest = manifestOf({ cues: { wave: '1', bow: '2', nod: '3' } });
    const file = (name, byte) => ({ name, data: Buffer.alloc(100, byte) });
    const full = (byte) => [file('1', byte), file('2', byte), file('3', byte)];
    const stored = () => page.evaluate(async () => {
        const bytes = [];
        for (const id of ['wave', 'bow', 'nod']) bytes.push(new Uint8Array(await packManager.getCueAudioData('probe', id) || [0])[0]);
        return bytes;
    });
    await importZip(page, packOf(manifest, ...full(1)));

    // An empty file is as good as none
    const lacking = packOf(manifest, file('1', 2), { name: '2', data: Buffer.alloc(0) });
    const r = await importZip(page, lacking);
    expect(r.error).toMatch(/^Kept the installed copy\..* no audio for 2 of its 3 sounds: bow, nod\.$/);
    expect(await stored()).toEqual([1, 1, 1]);
    const peek = await page.evaluate(async (b) =>
        packManager.peekPack(Uint8Array.from(atob(b), c => c.charCodeAt(0)).buffer), lacking);
    expect(peek.missingCues).toEqual(['bow', 'nod']); // known before anyone is asked

    expect((await importZip(page, packOf(manifest, ...full(3)))).error).toBeNull();
    expect(await stored()).toEqual([3, 3, 3]);

    // With nothing installed there is nothing to lose
    await page.evaluate(() => packManager.deletePack('probe'));
    const first = await importZip(page, lacking);
    expect([first.error, first.missingCues, first.audioKeys]).toEqual([null, ['bow', 'nod'], ['probe:wave']]);
});

test('a throw from the progress callback stops the import', async ({ page }) => {
    const r = await page.evaluate(async (b) => {
        const error = await packManager.importPackWithValidation(Uint8Array.from(atob(b), c => c.charCodeAt(0)).buffer,
            (msg) => { if (/^Storing/.test(msg)) throw new Error('stop'); }).then(() => null, e => e.message);
        return { error, packs: (await packManager.listPacks()).length };
    }, packOf(manifestOf(), CUE));
    expect(r).toEqual({ error: 'stop', packs: 0 });
});

test('steps with odd values are reported as short text', async ({ page }) => {
    const odd = { toString: 1, valueOf: 1 };
    const step = (extra) => ({ pack: 'probe', cue: 'zz', action: 'x', time: '2026-01-01T00:01:05Z', ...extra });
    const event = (name, startTime, ...timeline) => ({ name, data: text({ title: name, startTime, timeline }) });
    const r = await importZip(page, packOf(manifestOf({ events: [{ file: 'e' }, { file: 'f' }] }), CUE,
        event('e', '2026-01-01T00:00:00Z', step(), step({ time: odd }), step({ time: 'nope' }),
            step({ action: odd }), step({ action: 'A'.repeat(100000) }), step({ cue: odd })),
        event('f', odd, step())));
    expect(r.error).toBeNull();
    const [normal, oddTime, badTime, oddText, long, oddCue, oddStart] = r.validation.uncovered;
    expect(normal).toEqual({ event: 'e', time: '1:05', action: 'x', cue: 'zz' });
    expect([oddTime.time, badTime.time, oddStart.time]).toEqual(['', '', '']);
    expect([oddText.action, oddCue.cue]).toEqual(['', '(none)']);
    expect(long.action.length).toBe(81);
});

test('a link or description that is not text is dropped', async ({ page }) => {
    const r = await importZip(page, packOf(manifestOf({ url: { toString: 1 }, description: 5 }), CUE));
    expect(r.error).toBeNull();
    expect(['url' in r.manifest, 'description' in r.manifest]).toEqual([false, false]);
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
    // Neighbours, never touched: one id sorts before "probe:", one after
    for (const id of ['probe-2', 'probeA']) {
        await importZip(page, packOf(manifestOf({ id, events: [{ file: 'n.json' }] }), CUE, { name: 'n.json', data: text({ title: 'N', timeline: [] }) }));
    }
    const neighbours = ['probe-2:n.json', 'probeA:n.json'];
    await importZip(page, packOf(both, CUE, { name: 'e.json', data: text({ title: 'E', timeline: [] }) }));
    const updated = await importZip(page, packOf(manifestOf(), CUE));
    expect(updated.audioKeys).toEqual(['probe-2:a', 'probe:a', 'probeA:a']);
    expect(updated.events.map(e => e.key)).toEqual(neighbours);

    const left = await page.evaluate(async () => {
        const db = await openPackDB();
        // An orphan from a build that did not clean up
        const tx = db.transaction(['audio', 'events'], 'readwrite');
        const done = idbCommitted(tx);
        tx.objectStore('audio').put(new ArrayBuffer(4), 'probe:orphan');
        tx.objectStore('events').put({ key: 'probe:e.json', packId: 'probe', name: 'E', file: 'e.json', event: {} });
        await done;
        await packManager.deletePack('probe');
        const left = [await idbGetAllKeys(db, 'audio'), await idbGetAllKeys(db, 'events')];
        db.close();
        return left;
    });
    expect(left).toEqual([['probe-2:a', 'probeA:a'], neighbours]);
});

test('listing the events of a pack reads only that pack', async ({ page }) => {
    for (const id of ['one', 'oneA']) {
        await importZip(page, packOf(manifestOf({ id, events: [{ file: 'e' }] }), CUE, { name: 'e', data: text({ title: id, timeline: [] }) }));
    }
    const r = await page.evaluate(async () => {
        const read = [];
        const getAll = IDBObjectStore.prototype.getAll;
        IDBObjectStore.prototype.getAll = function (...args) {
            const req = getAll.apply(this, args);
            const name = this.name;
            setTimeout(() => { if (name === 'events') read.push(...req.result.map(e => e.packId)); }, 100);
            return req;
        };
        const events = await packManager.getPackEvents('one');
        await new Promise(res => setTimeout(res, 150));
        IDBObjectStore.prototype.getAll = getAll;
        return { read, titles: events.map(e => e.event.title) };
    });
    expect(r).toEqual({ read: ['one'], titles: ['one'] });
});

test('a pack stored under a name with a colon survives its neighbours, updates and deletes', async ({ page }) => {
    // Older builds took such names. Stored here the way they stored them.
    await page.evaluate(async () => {
        const db = await openPackDB();
        const tx = db.transaction(['manifests', 'audio', 'events'], 'readwrite');
        const done = idbCommitted(tx);
        for (const id of ['crew:west', 'crew:west:2']) {
            tx.objectStore('manifests').put({ id, name: 'West', version: '1.0.0', cues: { a: 'a.mp3', old: 'a.mp3' } });
            for (const cue of ['a', 'old']) tx.objectStore('audio').put(new ArrayBuffer(4), id + ':' + cue);
            tx.objectStore('events').put({ key: id + ':e', packId: id, name: 'E', file: 'e', event: {} });
        }
        tx.objectStore('audio').put(new ArrayBuffer(4), 'crew:orphan');
        tx.objectStore('audio').put(new ArrayBuffer(4), 'crew:zulu');
        await done;
        db.close();
    });
    const west2 = ['crew:west:2:a', 'crew:west:2:old'];
    const r = await importZip(page, packOf(manifestOf({ id: 'crew' }), CUE));
    expect(r.error).toBeNull();
    expect(r.audioKeys.sort()).toEqual(['crew:a', ...west2, 'crew:west:a', 'crew:west:old']);
    expect(r.events.map(e => e.packId).sort()).toEqual(['crew:west', 'crew:west:2']);

    const updated = await importZip(page, packOf(manifestOf({ id: 'crew:west' }), CUE));
    expect(updated.error).toBeNull();
    expect(updated.audioKeys.sort()).toEqual(['crew:a', ...west2, 'crew:west:a']);

    const left = await page.evaluate(async () => {
        await packManager.deletePack('crew:west');
        const db = await openPackDB();
        const keys = await idbGetAllKeys(db, 'audio');
        db.close();
        return keys;
    });
    expect(left.sort()).toEqual(['crew:a', ...west2]);
});

/**
 * A pack manager whose decoder makes up sizes: the first byte of a file, times
 * 10 MB. Runs `steps` in the page with it and a helper that imports a zip.
 */
const withFakeDecoder = (page, zips, steps) => page.evaluate(`(async (zips) => {
    const log = [];
    let gate = null;
    window.AudioContext = class {
        async decodeAudioData(buf) {
            const byte = new Uint8Array(buf)[0];
            log.push(byte);
            if (gate) await gate;
            return { length: byte * 10 * 1024 * 1024 / 4, numberOfChannels: 1, byte };
        }
    };
    const mgr = createResourcePackManager();
    const put = (name) => mgr.importPack(Uint8Array.from(atob(zips[name]), c => c.charCodeAt(0)).buffer);
    const has = (pack, ...cues) => cues.filter(c => mgr.hasCue(pack, c));
    const heldMB = () => [...new Set(mgr.getBufferCache().values())].reduce((mb, b) => mb + b.length * 4 / 1024 / 1024, 0);
    return (${steps})({ mgr, put, has, heldMB, log, setGate: (g) => { gate = g; } });
})(${JSON.stringify(zips)})`);

/** sizes: cue id → tens of MB its audio takes in memory */
const sized = (id, sizes) => packOf(manifestOf({ id, cues: Object.fromEntries(Object.keys(sizes).map(c => [c, c])) }),
    ...Object.entries(sizes).map(([name, size], i) => ({ name, data: Buffer.concat([Buffer.from([size]), Buffer.alloc(100, i)]) })));

test('decoded audio has its own limit, and cues with the same audio share it', async ({ page }) => {
    const r = await withFakeDecoder(page, {
        many: sized('many', { a: 10, b: 10, c: 10, huge: 41, d: 10, e: 10, f: 10 }),
        same: packOf(manifestOf({ id: 'same', cues: Object.fromEntries([...Array(2000)].map((_, i) => ['c' + i, 'x'])) }),
            { name: 'x', data: Buffer.alloc(100, 10) }),
        tooLong: packOf(manifestOf({ id: 'tooLong', cues: Object.fromEntries([...Array(50)].map((_, i) => ['c' + i, 'x'])) }),
            { name: 'x', data: Buffer.alloc(100, 41) }),
    }, async ({ mgr, put, has, log }) => {
        const out = {};
        for (const id of ['many', 'same', 'tooLong']) {
            await put(id);
            log.length = 0;
            const first = await mgr.ensurePackLoaded(id);
            const again = await mgr.ensurePackLoaded(id);
            out[id] = { decodes: log.length, ok: first.ok, reason: first.reason, decoded: first.decoded, againOk: again.ok };
            if (id === 'many') out.have = has('many', 'a', 'b', 'c', 'huge', 'd', 'e', 'f');
        }
        return out;
    });
    // One that does not fit is passed over, and a smaller one after it still loads
    expect(r.have).toEqual(['a', 'b', 'c', 'd']);
    expect(r.many).toEqual({ decodes: 5, ok: false, reason: 'too-much-audio', decoded: 4, againOk: false });
    expect(r.same).toEqual({ decodes: 1, ok: true, decoded: 2000, againOk: true });
    expect(r.tooLong).toEqual({ decodes: 1, ok: false, reason: 'too-much-audio', decoded: 0, againOk: false });
});

test('decoding stops after twice the limit, however many files there are', async ({ page }) => {
    const r = await withFakeDecoder(page, { bomb: sized('bomb', Object.fromEntries([...Array(30)].map((_, i) => ['c' + i, 100]))) },
        async ({ mgr, put, log }) => {
            await put('bomb');
            const { reason } = await mgr.ensurePackLoaded('bomb');
            return { reason, decodes: log.length, lastTooLong: mgr.isCueTooLong('bomb', 'c29') };
        });
    expect(r).toEqual({ reason: 'too-much-audio', decodes: 1, lastTooLong: true });
});

test('all packs share one memory limit, and packs not in use go first', async ({ page }) => {
    const r = await withFakeDecoder(page, Object.fromEntries(['p1', 'p2', 'p3', 'p4', 'p5', 'p6'].map(id => [id, sized(id, { a: 15 })])),
        async ({ mgr, put, has, heldMB }) => {
            let most = 0;
            for (const id of ['p1', 'p2', 'p3', 'p4', 'p5', 'p6']) {
                await put(id);
                const r = await mgr.ensurePackLoaded(id);
                if (!r.ok) return id + ' did not load';
                most = Math.max(most, heldMB());
            }
            // Now an event that uses the first and the last
            const reports = await mgr.loadEventPacks([{ pack: 'p1', cue: 'a' }, { pack: 'p6', cue: 'a' }, { cue: 'none' }]);
            most = Math.max(most, heldMB());
            return { most, ok: reports.map(r => r.packId + r.ok), event: has('p1', 'a').length + has('p6', 'a').length };
        });
    expect(r).toEqual({ most: 300, ok: ['p1true', 'p6true'], event: 2 });
});

test('the cues an event uses load first, and one left out says so', async ({ page }) => {
    const r = await withFakeDecoder(page, {
        music: sized('music', { 'prep-lead': 1, t1: 12, t2: 12, t3: 12, t4: 12, t5: 12, epic: 41 }),
        other: sized('other', { x: 12 }),
    }, async ({ mgr, put, has, log }) => {
        const all = ['t1', 't2', 't3', 't4', 't5', 'epic', 'prep-lead'];
        const out = {};
        await put('music');
        await put('other');
        await mgr.ensurePackLoaded('music');
        out.plain = has('music', ...all);
        const event = [{ pack: 'music', cue: 'epic' }, { pack: 'music', randomCues: ['t4', 't5'] }];
        log.length = 0;
        await mgr.loadEventPacks(event);
        out.alone = has('music', ...all);
        out.decodes = log.length; // t4 and t5: the others are known not to fit
        event.push({ pack: 'other', cue: 'x' });
        await mgr.loadEventPacks(event);
        out.event = has('music', ...all).concat(has('other', 'x'));
        out.tooLong = all.filter(c => mgr.isCueTooLong('music', c));
        out.absentIsNotTooLong = mgr.isCueTooLong('music', 'nope');
        log.length = 0;
        await mgr.loadEventPacks(event);
        out.again = log.length;
        out.stillThere = has('music', 't4', 't5').length;
        return out;
    });
    expect(r).toEqual({
        plain: ['t1', 't2', 't3', 'prep-lead'],
        alone: ['t3', 't4', 't5', 'prep-lead'],
        decodes: 2,
        event: ['t4', 't5', 'prep-lead', 'x'],
        tooLong: ['t1', 't2', 't3', 'epic'],
        absentIsNotTooLong: false,
        again: 0,
        stillThere: 2,
    });
});

test('a load still running does not push out the event that is opened next', async ({ page }) => {
    const r = await withFakeDecoder(page, { slow: sized('slow', { a: 15, b: 15 }), mine: sized('mine', { a: 15, b: 15 }) },
        async ({ mgr, put, has, log, setGate }) => {
            await put('slow');
            await put('mine');
            let open;
            setGate(new Promise(res => { open = res; }));
            const slow = mgr.ensurePackLoaded('slow');
            while (!log.length) await new Promise(res => setTimeout(res, 1));
            setGate(null);
            const event = mgr.loadEventPacks([{ pack: 'mine', cue: 'a' }, { pack: 'mine', cue: 'b' }]);
            await new Promise(res => setTimeout(res, 100));
            open();
            await Promise.all([slow, event]);
            return has('mine', 'a', 'b');
        });
    expect(r).toEqual(['a', 'b']);
});

test('a recording made again shorter is no longer too long', async ({ page }) => {
    const r = await withFakeDecoder(page, { voice: sized('voice-test', { shout: 41 }) }, async ({ mgr, put }) => {
        localStorage.setItem('conductor-voice-pack-id', 'voice-test');
        window.encodeAudioBufferToWav = () => new Uint8Array([2, 0, 0]).buffer;
        await put('voice');
        await mgr.ensurePackLoaded('voice-test');
        const before = mgr.isCueTooLong('voice-test', 'shout');
        await mgr.saveSyntheticCue('shout', {}, { overwrite: true });
        await mgr.ensurePackLoaded('voice-test');
        const after = [mgr.isCueTooLong('voice-test', 'shout'), mgr.hasCue('voice-test', 'shout')];
        await mgr.deletePack('voice-test');
        return [before, ...after, mgr.generateCueId('shout')]; // the name is free again
    });
    expect(r).toEqual([true, false, true, 'shout']);
});

test('replacing or deleting a pack drops its loaded audio, also in the middle of loading', async ({ page }) => {
    const zips = { old: sized('probe', { a: 1, b: 1 }), new: sized('probe', { a: 2, b: 2 }), short: sized('probe', { b: 2 }),
        many: sized('probe', Object.fromEntries([...Array(30)].map((_, i) => ['c' + i, 1]))) };
    const r = await withFakeDecoder(page, zips, async ({ mgr, put, log, setGate }) => {
        const versions = () => ['a', 'b'].map(c => (mgr.getBuffer('probe:' + c) || {}).byte || 0);
        const out = {};
        await put('old');
        await mgr.ensurePackLoaded('probe');
        await put('short');
        out.replaced = versions();
        await mgr.ensurePackLoaded('probe');
        out.reloaded = versions();
        await mgr.deletePack('probe');
        out.deleted = versions();
        out.deletedReport = (await mgr.ensurePackLoaded('probe')).reason;

        for (const change of ['new', null]) {
            await put('old');
            log.length = 0;
            let open;
            setGate(new Promise(res => { open = res; }));
            const loading = mgr.ensurePackLoaded('probe');
            for (let i = 0; !log.length && i < 500; i++) await new Promise(res => setTimeout(res, 1)); // decoding the old "a"
            setGate(null);
            if (change) await put(change); else await mgr.deletePack('probe');
            open();
            const report = await loading;
            out[change || 'gone'] = { versions: versions(), ok: report.ok, reason: report.reason || null };
        }

        // Deleted while its audio is being read
        await put('many');
        const [report] = await Promise.all([mgr.ensurePackLoaded('probe'), mgr.deletePack('probe')]);
        out.midRead = [report.reason, mgr.getLoadedPacks().has('probe')];
        return out;
    });
    expect(r).toEqual({
        replaced: [0, 0], reloaded: [0, 2], deleted: [0, 0], deletedReport: 'not-installed',
        new: { versions: [2, 2], ok: true, reason: null },
        gone: { versions: [0, 0], ok: false, reason: 'not-installed' },
        midRead: ['not-installed', false],
    });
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
    // Deleted in between: a copy with sounds missing never replaces an installed one.
    await page.evaluate(() => transitionTo('packs'));
    await expect(page.locator('#pack-list .pack-card')).toHaveCount(1);
    const again = await page.evaluate(async () => {
        const zip = await packManager.exportPackZip('odd');
        await packManager.deletePack('odd');
        return Object.keys((await packManager.importPack(zip)).cues).length;
    });
    expect(again).toBe(7);
});

test('a WAV and an MP3 with the same name keep their own sound in an exported zip', async ({ page }) => {
    // A real WAV (which export turns into MP3) beside a file already called go.mp3.
    const wav = Buffer.from(await page.evaluate(async () => {
        const buf = new AudioBuffer({ length: 4410, sampleRate: 44100 });
        buf.getChannelData(0).fill(0.1);
        return [...new Uint8Array(encodeAudioBufferToWav(buf))];
    }));
    await importZip(page, packOf(manifestOf({ cues: { a: 'go.wav', b: 'go.mp3', c: 'go.wav' } }),
        { name: 'go.wav', data: wav }, { name: 'go.mp3', data: Buffer.alloc(500, 7) }));
    const r = await page.evaluate(async () => {
        const [{ id }] = await packManager.listPacks();
        const { cues } = (await packManager.peekPack(await packManager.exportPackZip(id))).manifest;
        await packManager.importPack(await packManager.exportPackZip(id));
        const db = await openPackDB();
        const size = async (cue) => (await idbGet(db, 'audio', id + ':' + cue)).byteLength;
        const sizes = { a: await size('a'), b: await size('b'), c: await size('c') };
        db.close();
        return { cues, sizes };
    });
    expect(r.cues.b).toBe('go.mp3');
    expect(r.cues.a).toBe('go-2.mp3');
    expect(r.cues.c).toBe('go-2.mp3');
    expect(r.sizes.b).toBe(500);
    expect(r.sizes.a).not.toBe(500);
    expect(r.sizes.c).toBe(r.sizes.a);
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
