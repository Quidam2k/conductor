const { test, expect } = require('@playwright/test');
const { loadApp } = require('./fixtures/load-app');
const { fakeIndexedDB } = require('./fixtures/fake-idb');
const { script, newSigner, b64, START } = require('./fixtures/signing-helpers');

// Event keys on the organizer's phone: storing, signing, expiring, backing up.
// Plain Node with a stand-in database, no browser.

const DAY = 24 * 3600 * 1000;
const END = Date.parse(START) + 5000 + 5 * 60000; // of helpers' script()

/** A phone: its database, a clock the test moves, and the app on it. Two with
 *  one database are two tabs on one phone. */
function phone({ now = Date.parse(START) - DAY, indexedDB = fakeIndexedDB(), crypto = globalThis.crypto } = {}) {
    const clock = { now, persistAsked: 0 };
    class FakeDate extends Date {
        constructor(...a) { super(...(a.length ? a : [clock.now])); }
        static now() { return clock.now; }
    }
    // persist() never answers, like a browser waiting for the person.
    const navigator = { storage: { persist: () => { clock.persistAsked++; return new Promise(() => {}); } } };
    const app = loadApp({ globals: { indexedDB, navigator, crypto, Date: FakeDate } });
    const rows = () => [...(indexedDB.databases.get('conductor-event-keys')?.get('keys')?.rows.values() || [])];
    return { app, keys: app('createEventKeys')(), clock, indexedDB, rows };
}
const text = (change) => JSON.stringify(script(change));

/** A key file with any content, locked with the passphrase PASS. */
const lockFile = async (app, inside) => 'conductor-key1_' + await app('lockBytes')(new TextEncoder().encode(typeof inside === 'string' ? inside : JSON.stringify(inside)), 'PASS');
/** What is inside a file made by exportLocked. */
const unlockFile = async (app, file) => JSON.parse(new TextDecoder().decode(
    await app('unlockBytes')(file.text.slice(15), app('tidyPassphrase')(file.passphrase), app('KDF_ROUNDS_V1F'))));

/** Every byte string and text in a value, however deep, bytes as hex: what
 *  JSON.stringify would show of a buffer is only {}. */
function everythingIn(value, seen = new Set()) {
    if (value === null || typeof value !== 'object') return String(value);
    if (seen.has(value)) return '';
    seen.add(value);
    const kind = Object.prototype.toString.call(value);
    if (kind.endsWith('ArrayBuffer]')) return Buffer.from(value).toString('hex');
    if (ArrayBuffer.isView(value)) return Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString('hex');
    if (kind === '[object Map]' || kind === '[object Set]') return everythingIn([...value], seen);
    return Reflect.ownKeys(value).map(k => String(k) + ' ' + everythingIn(value[k], seen)).join('\n');
}
/** The spellings a secret could turn up in. */
const spellings = (secret) => ['hex', 'base64', 'base64url', 'latin1'].map(f => Buffer.from(secret).toString(f).replace(/=+$/, ''))
    .concat([...Buffer.from(secret)].join(','));

/** After a backup is read in, the next number is 101 to 1,000 above the last. */
function expectSkipped(revision, from) {
    expect(revision).toBeGreaterThanOrEqual(from + 101);
    expect(revision).toBeLessThanOrEqual(from + 1000);
}

test('create, look up, sign, delete', async () => {
    const { app, keys, clock } = phone();
    const info = await keys.create('  Big\nMarch ');
    expect(info).toMatchObject({ name: 'Big March', keep: false, backedUpAt: null, scripts: [] });
    expect(clock.persistAsked).toBe(1);
    expect(await keys.get(info.key)).toEqual(info);
    expect(await keys.list()).toEqual([info]);

    const sealed = await keys.seal(info.key, text());
    const opened = await app('openCode')(sealed.text);
    expect(opened).toMatchObject({ state: 'signed', key: info.key, name: 'Big March', scriptId: sealed.scriptId, revision: 1, signedAt: Math.floor(clock.now / 60000) * 60000 });

    await keys.remove(info.key);
    expect(await keys.get(info.key)).toBe(null);
    await expect(keys.seal(info.key, text())).rejects.toMatchObject({ code: 'NO_KEY' });
});

test('sharing the same words again gives the same text; new words the next revision', async () => {
    const { keys, clock } = phone();
    const { key } = await keys.create('E');
    const first = await keys.seal(key, text());
    clock.now += 3600000;
    const id = { scriptId: first.scriptId };
    expect(await keys.seal(key, text(), id)).toEqual(first);
    expect(await keys.seal(key, first.text, id)).toEqual(first);
    const edited = await keys.seal(key, text({ title: 'Run' }), id);
    expect(edited.revision).toBe(2);
    expect((await keys.seal(key, text(), id)).revision).toBe(3); // changed back is still newer
    expect((await keys.seal(key, text(), { ...id, afterRevision: 7 })).revision).toBe(8);
    expect((await keys.seal(key, text())).scriptId).not.toBe(first.scriptId);
    expect((await keys.get(key)).scripts).toHaveLength(2);
});

test('two presses at once make one code', async () => {
    const { keys, clock } = phone();
    const { key } = await keys.create('E');
    const opts = { scriptId: 'abcd2345' };
    const [a, b] = await Promise.all([keys.seal(key, text(), opts), (clock.now += 60000, keys.seal(key, text(), opts))]);
    expect(b).toEqual(a);
    // One that fails does not block the next.
    await expect(keys.seal(key, '{}', opts)).rejects.toThrow('missing required fields');
    await expect(keys.seal(key, '{bad', opts)).rejects.toThrow();
    expect((await keys.seal(key, text(), opts)).text).toBe(a.text);
});

test('the private key appears nowhere but the locked file', async () => {
    const { app, keys, rows } = phone();
    const { key } = await keys.create('E');
    const sealed = await keys.seal(key, text());
    const secret = Buffer.from(rows()[0].secret);
    expect(secret.length).toBe(32);
    const file = await keys.exportLocked(key);
    const code = app('encodeText')(sealed.text);
    const imported = await keys.importLocked(file.text, file.passphrase);
    const failures = [];
    for (const attempt of [
        () => keys.seal(key, '{bad'), () => keys.seal(key, '{}'), () => keys.seal(key, text(), { scriptId: '!' }),
        () => keys.importLocked(file.text, 'x'), () => keys.importLocked(file.text.slice(0, -4), file.passphrase), () => keys.importLocked('conductor-key1_AAAA', 'x'),
    ]) await attempt().then(() => { throw new Error('should have failed'); }, e => failures.push(e));
    // A file that unlocks but is no good: its bytes are the key.
    const inside = await unlockFile(app, file);
    for (const bad of [{ ...inside, name: '' }, { ...inside, scripts: 5 }, JSON.stringify(inside) + 'x']) {
        await keys.importLocked(await lockFile(app, bad), 'pass').then(() => { throw new Error('should have failed'); }, e => failures.push(e));
    }
    const everything = everythingIn([
        await keys.list(), await keys.get(key), imported, sealed, file, code, failures, keys,
        app('encodeEvent')(app('embeddedEventToEvent')(app('decodeEvent')(code))), await app('openCode')(sealed.text),
    ]);
    for (const form of spellings(secret)) expect(everything).not.toContain(form);
    expect(JSON.stringify(rows())).not.toContain(secret.toString('base64url'));
    // The search does find it where it is.
    expect(everythingIn(rows())).toContain(secret.toString('hex'));
});

test('the key used for signing cannot be read out again', async () => {
    const { app, keys, rows } = phone();
    await keys.create('E');
    const { privateKey } = await app('signerFor')(rows()[0]);
    expect(privateKey.extractable).toBe(false);
    await expect(crypto.subtle.exportKey('jwk', privateKey)).rejects.toThrow();
});

test('gone 7 days after the event ends, unless kept', async () => {
    const { keys, clock, rows } = phone();
    const { key } = await keys.create('E');
    await keys.seal(key, text());
    expect((await keys.get(key)).expiresAt).toBe(END + 7 * DAY);
    clock.now = END + 7 * DAY - 1;
    await keys.purge();
    expect(await keys.get(key)).not.toBe(null);
    await keys.setKeep(key, true);
    expect((await keys.get(key)).expiresAt).toBe(null);
    clock.now = END + 400 * DAY;
    await keys.purge();
    expect(await keys.list()).toHaveLength(1);
    await keys.setKeep(key, false);
    expect(await keys.get(key)).toBe(null); // not usable even before the purge
    await expect(keys.seal(key, text())).rejects.toMatchObject({ code: 'NO_KEY' });
    await keys.purge();
    expect(rows()).toEqual([]);
});

test('the latest script decides the end; moving it earlier counts; no end has a limit', async () => {
    const { keys, clock } = phone();
    const { key } = await keys.create('E');
    expect((await keys.get(key)).expiresAt).toBe(clock.now + 30 * DAY);
    const a = await keys.seal(key, text());
    const later = await keys.seal(key, text({ repeatUntil: '2031-01-05T00:00:00.000Z' }));
    expect((await keys.get(key)).expiresAt).toBe(Date.parse('2031-01-05T00:00:00.000Z') + 7 * DAY);
    await keys.seal(key, text(), { scriptId: later.scriptId });
    expect((await keys.get(key)).expiresAt).toBe(END + 7 * DAY);
    await keys.seal(key, text({ repeatUntil: '9999-01-01T00:00:00.000Z' }), { scriptId: a.scriptId });
    expect((await keys.get(key)).expiresAt).toBe(clock.now + 365 * DAY);
});

test('a locked key file moves the key to another phone', async () => {
    const [one, two] = [phone(), phone()];
    const { key } = await one.keys.create('Big March');
    const sealed = await one.keys.seal(key, text());
    const file = await one.keys.exportLocked(key);
    expect((await one.keys.get(key)).backedUpAt).toBe(null); // not until the file has left the app
    await one.keys.setBackedUp(key);
    expect((await one.keys.get(key)).backedUpAt).toBe(one.clock.now);
    expect(file.passphrase).toMatch(/^([A-HJKMNP-TV-Z0-9]{4}-){3}[A-HJKMNP-TV-Z0-9]{4}$/);
    expect(file.filename + file.text).not.toMatch(/march/i);
    expect((await one.keys.exportLocked(key)).passphrase).not.toBe(file.passphrase);

    await expect(two.keys.importLocked(file.text, 'AAAA-AAAA-AAAA-AAAA')).rejects.toThrow('Wrong passphrase');
    // Typed in lower case, with spaces and look-alike letters.
    const typed = ' ' + file.passphrase.toLowerCase().replace(/-/g, ' ').replace(/0/g, 'o').replace(/1/g, 'l');
    const info = await two.keys.importLocked('\n' + file.text + '\n', typed);
    expect(info).toMatchObject({ key, name: 'Big March', keep: false, scripts: [{ id: sealed.scriptId, revision: 1 }] });
    expect(await two.keys.seal(key, text(), { scriptId: sealed.scriptId })).toEqual(sealed);
    const next = await two.keys.seal(key, text({ title: 'Run' }), { scriptId: sealed.scriptId });
    expect(await two.app('openCode')(next.text)).toMatchObject({ state: 'signed', key, revision: next.revision });
    expectSkipped(next.revision, 1);

    // An old backup never takes this phone back to an earlier revision.
    await two.keys.setKeep(key, true);
    await two.keys.importLocked(file.text, file.passphrase);
    expect(await two.keys.get(key)).toMatchObject({ keep: true, scripts: [{ id: sealed.scriptId, revision: next.revision }] });
});

test('a key file that is wrong, damaged, forged or too old', async () => {
    const { app, keys, clock, rows } = phone();
    for (const bad of ['', 'hello', 'v1f_AAAA', 'conductor-key1_', 'conductor-key1_%%%', 'conductor-key1_AAAA', null]) {
        await expect(keys.importLocked(bad, 'x')).rejects.toThrow(/not a Conductor event key file|damaged|passphrase/);
    }
    // Too long to be one: refused before the slow unlocking.
    await expect(keys.importLocked('conductor-key1_' + 'A'.repeat(300000), 'x')).rejects.toThrow('not a Conductor event key file');
    const [a, b] = [await newSigner(), await newSigner()];
    const secretOf = async (s) => (await globalThis.crypto.subtle.exportKey('jwk', s.privateKey)).d;
    const lock = (inside) => lockFile(app, inside);
    const good = { key: a.key, name: 'E', secret: await secretOf(a), createdAt: 1, scripts: [] };
    for (const inside of ['{', 'null', '{}', { ...good, key: b.key }, { ...good, secret: await secretOf(b) }, { ...good, secret: b64(Buffer.alloc(32)) },
        { ...good, name: 'a\u202Eb' }, { ...good, scripts: 5 }, { ...good, scripts: [null] }]) {
        await expect(keys.importLocked(await lock(inside), 'pass'), JSON.stringify(inside).slice(0, 80)).rejects.toThrow('damaged');
    }
    expect(rows()).toEqual([]);
    const odd = await keys.importLocked(await lock({ ...good, createdAt: 'x', extra: 1, scripts: [{ id: '__proto__' }, { id: 'abcd2345', revision: -1 },
        { revision: 1, signedMinutes: 1, sig: 'A'.repeat(86), endsAt: 1 }, { id: 'abcd2345', revision: 1000001, signedMinutes: 1, sig: 'A'.repeat(86), endsAt: 1 },
        { id: 'abcd2345', revision: 1, signedMinutes: 1, sig: 'short', endsAt: 1 }] }), 'pass');
    expect(odd).toMatchObject({ key: a.key, createdAt: clock.now, scripts: [] });

    const { key } = await keys.create('Old');
    await keys.seal(key, text());
    const file = await keys.exportLocked(key);
    clock.now = END + 8 * DAY;
    await expect(keys.importLocked(file.text, file.passphrase)).rejects.toThrow('expired');
    expect(rows().map(r => r.key)).not.toContain(key);
});

test('close lets the database be deleted, and a cleared key does not come back', async () => {
    const { app, keys, indexedDB, rows } = phone();
    const { key } = await keys.create('E');
    await keys.close();
    await new Promise(resolve => { indexedDB.deleteDatabase(app('EVENT_KEY_DB_NAME')).onsuccess = resolve; });
    expect(await keys.get(key)).toBe(null);
    await keys.setKeep(key, true);
    expect(rows()).toEqual([]);
    await keys.close();
});

test('no database: every call rejects, so the page can share unsigned', async () => {
    const keys = loadApp()('createEventKeys')();
    await expect(keys.create('E')).rejects.toThrow();
    await expect(keys.list()).rejects.toThrow();
    await keys.close();
});

test('a name that is blank or hides something makes no key', async () => {
    const { keys, rows } = phone();
    await expect(keys.create(' ')).rejects.toMatchObject({ code: 'BAD_NAME', message: 'Please give the event a name.' });
    await expect(keys.create('Big\u200CMarch')).rejects.toMatchObject({ code: 'BAD_NAME' });
    expect(rows()).toEqual([]);
});

test('a wrong date in the past can be put right with the same key', async () => {
    const { app, keys, clock } = phone();
    const { key } = await keys.create('E');
    const past = '2030-01-01T12:00:00.000Z';
    const wrong = await keys.seal(key, text({ startTime: past, timeline: [{ time: past, action: 'x' }] }));
    expect(wrong.alreadyOver).toBe(true);
    const signedAt = Math.floor(clock.now / 60000) * 60000;
    expect((await keys.get(key)).expiresAt).toBe(signedAt + 7 * DAY);
    clock.now = signedAt + 7 * DAY - 1;
    await keys.purge();
    const right = await keys.seal(key, text({ repeatUntil: '2031-03-01T00:00:00.000Z' }), { scriptId: wrong.scriptId });
    expect(right).toMatchObject({ revision: 2, alreadyOver: false });
    expect((await app('openCode')(right.text)).key).toBe(key);
    clock.now = Date.parse('2031-03-01T00:00:00.000Z');
    expect((await keys.seal(key, text({ repeatUntil: '2031-03-01T00:00:00.000Z' }), { scriptId: wrong.scriptId }))).toEqual({ ...right, alreadyOver: true });
});

test('two tabs never sign different words under one number', async () => {
    const one = phone();
    const two = phone({ indexedDB: one.indexedDB });
    const { key } = await one.keys.create('E');
    const id = { scriptId: 'abcd2345' };
    await one.keys.seal(key, text(), id);
    const sealed = await Promise.all([one, two, one, two].map((tab, i) => tab.keys.seal(key, text({ title: 'Gate ' + i }), id)));
    expect(sealed.map(s => s.revision).sort()).toEqual([2, 3, 4, 5]);
    // The last number wins, whichever tab finished last.
    expect((await one.keys.get(key)).scripts).toEqual([{ id: 'abcd2345', revision: 5 }]);
    expect((await two.keys.seal(key, text({ title: 'After' }), id)).revision).toBe(6);
});

test('a slower tab does not put an older copy back', async () => {
    let hold = null; // when set, signing waits for it
    const subtle = new Proxy(crypto.subtle, { get: (t, name) => name === 'sign'
        ? async (...a) => { const wait = hold; hold = null; if (wait) await wait; return t.sign(...a); } : t[name].bind(t) });
    const one = phone();
    const slow = phone({ indexedDB: one.indexedDB, crypto: { subtle, getRandomValues: (a) => crypto.getRandomValues(a) } });
    const { key } = await one.keys.create('E');
    const id = { scriptId: 'abcd2345' };
    let release;
    hold = new Promise(resolve => { release = resolve; });
    const late = slow.keys.seal(key, text({ title: 'Slow' }), id);
    while (hold) await new Promise(setImmediate); // it has its number and is signing
    const quick = await one.keys.seal(key, text({ title: 'Quick' }), id);
    release();
    expect([(await late).revision, quick.revision]).toEqual([1, 2]);
    expect(await one.keys.seal(key, text({ title: 'Quick' }), id)).toEqual(quick);
});

test('after a backup is read in, each script skips ahead once', async () => {
    const [one, two] = [phone(), phone()];
    const { key } = await one.keys.create('E');
    const [a, b] = [{ scriptId: 'aaaa2345' }, { scriptId: 'bbbb2345' }];
    await one.keys.seal(key, text(), a);
    const file = await one.keys.exportLocked(key);
    // Sent out after the backup was made: a second and third copy, a new script.
    await one.keys.seal(key, text({ title: 'v2' }), a);
    const v3 = await one.keys.seal(key, text({ title: 'v3' }), a);
    const newer = await one.keys.seal(key, text(), b);
    await two.keys.importLocked(file.text, file.passphrase);
    const joined = two.app('createJoinedEvents')(null);
    joined.join(await two.app('openCode')(v3.text), null, two.clock.now);
    joined.noteSeen(await two.app('openCode')(newer.text), two.clock.now);

    const [v4, b2] = [await two.keys.seal(key, text({ title: 'v4' }), a), await two.keys.seal(key, text({ title: 'b2' }), b)];
    expectSkipped(v4.revision, 1);
    expectSkipped(b2.revision, 0);
    for (const s of [v4, b2]) expect(two.app('codeStatus')(await two.app('openCode')(s.text), joined.list(two.clock.now)).code).toBe('same-event');
    expect((await two.keys.seal(key, text({ title: 'v5' }), a)).revision).toBe(v4.revision + 1); // once
    expect((await two.keys.seal(key, text())).revision).toBe(1); // a brand new script has nothing to be behind
    expect((await two.keys.seal(key, text({ title: 'x' }), { ...a, afterRevision: 5000 })).revision).toBe(5001);
    // Once more for the next file, and the revision being edited still wins when higher.
    await two.keys.importLocked(file.text, file.passphrase);
    expect((await two.keys.seal(key, text({ title: 'y' }), { ...a, afterRevision: 9000 })).revision).toBe(9001);
    await two.keys.importLocked(file.text, file.passphrase);
    expectSkipped((await two.keys.seal(key, text({ title: 'z' }), { ...a, afterRevision: 9001 })).revision, 9001);
});

test('two phones that start from one backup do not give out the same number', async () => {
    const one = phone();
    const { key } = await one.keys.create('E');
    const id = { scriptId: 'aaaa2345' };
    await one.keys.seal(key, text(), id);
    const file = await one.keys.exportLocked(key);
    const seen = new Set();
    for (const random of [0, 7, 899]) { // what the phone's random numbers say
        const crypto = { subtle: globalThis.crypto.subtle, getRandomValues: (a) => a.BYTES_PER_ELEMENT === 2 ? a.fill(random) : globalThis.crypto.getRandomValues(a) };
        const other = phone({ crypto });
        await other.keys.importLocked(file.text, file.passphrase);
        seen.add((await other.keys.seal(key, text({ title: 'mine' }), id)).revision);
    }
    expect([...seen]).toEqual([102, 109, 1001]);
});

test('opening a co-organizer\'s code makes the next copy from this phone the newer one', async () => {
    const [one, two] = [phone(), phone()];
    const { key } = await one.keys.create('E');
    const id = { scriptId: 'aaaa2345' };
    await one.keys.seal(key, text(), id);
    const file = await one.keys.exportLocked(key);
    await two.keys.importLocked(file.text, file.passphrase);
    const theirs = await two.keys.seal(key, text({ title: 'theirs' }), id);
    const open = one.app('openCode');

    // A changed text says nothing about numbers, and neither does another event's code
    await one.keys.noteSeen(await open(theirs.text.replace('theirs', 'forged')));
    const stranger = phone();
    const other = await stranger.keys.create('E');
    await one.keys.noteSeen(await open((await stranger.keys.seal(other.key, text(), { ...id, afterRevision: 70000 })).text));
    expect((await one.keys.seal(key, text({ title: 'second' }), id)).revision).toBe(2);
    expect(await one.keys.list()).toHaveLength(1);

    await one.keys.noteSeen(await open(theirs.text));
    const third = await one.keys.seal(key, text({ title: 'third' }), id);
    expect(third.revision).toBe(theirs.revision + 1);
    // An older code never lowers it
    await one.keys.noteSeen(await open(theirs.text));
    expect((await one.keys.seal(key, text({ title: 'fourth' }), id)).revision).toBe(third.revision + 1);
});

test('a key file never removes a key, shortens it or stops it signing', async () => {
    const { app, keys, clock, rows } = phone();
    const { key } = await keys.create('E');
    const id = { scriptId: 'abcd2345' };
    const empty = await unlockFile(app, await keys.exportLocked(key));
    const claim = (revision, endsAt, scriptId = 'abcd2345') => ({ id: scriptId, revision, signedMinutes: 1, sig: 'A'.repeat(86), endsAt });
    const read = async (scripts) => keys.importLocked(await lockFile(app, { ...empty, scripts }), 'pass');

    // Nothing signed here yet: 30 days, whatever the file says.
    const unused = (await keys.get(key)).expiresAt;
    expect((await read([claim(1, 1, 'other234')])).expiresAt).toBe(unused);

    await keys.seal(key, text({ repeatUntil: '2031-03-01T00:00:00.000Z' }), id);
    const before = (await keys.get(key)).expiresAt;
    expect(before).toBe(Date.parse('2031-03-01T00:00:00.000Z') + 7 * DAY);
    // 5000: above any number the seal can have skipped to after the read above
    expect(await read([claim(5000, 1)])).toMatchObject({ expiresAt: before, scripts: [{ id: 'other234' }, { id: 'abcd2345', revision: 5000 }] });
    // Signing something else does not let the false end through either.
    await keys.seal(key, text());
    expect((await keys.get(key)).expiresAt).toBe(before);

    // Numbers beyond the limit are not taken over; at the limit, a new script still works.
    await read([claim(1e9, END), claim(1000001, END)]);
    expectSkipped((await keys.seal(key, text({ title: 'z' }), id)).revision, 5000);
    await read([claim(1000000, END)]);
    await expect(keys.seal(key, text({ title: 'z2' }), id)).rejects.toMatchObject({ code: 'REVISION_LIMIT' });
    await expect(keys.seal(key, text({ title: 'z2' }), { scriptId: 'fresh234', afterRevision: 1e9 })).rejects.toMatchObject({ code: 'REVISION_LIMIT' });
    expect((await keys.seal(key, text({ title: 'z2' }))).revision).toBe(1);

    // Kept by choice stays kept, and an expired key does not come back.
    await keys.setKeep(key, true);
    expect(await read([claim(1, 1)])).toMatchObject({ keep: true, expiresAt: null });
    await keys.setKeep(key, false);
    clock.now = before + 400 * DAY;
    await expect(read([claim(2, 1)])).rejects.toThrow('expired');
    expect(rows()).toEqual([]);
});

test('only what the app writes and shows is signed', async () => {
    const { app, keys } = phone();
    const { key } = await keys.create('E');
    const odd = { mysteryField: 'unseen', repeatCount: 99999, timeline: [{ time: START, action: 'Go', secretStep: 'unseen', cue: 'go' }] };
    const sealed = await keys.seal(key, text(odd));
    expect(sealed.text).not.toContain('unseen');
    const data = JSON.parse(sealed.text);
    expect(data.repeatCount).toBe(1000);
    expect(data.timeline[0]).toMatchObject({ id: 's1', action: 'Go', cue: 'go' });

    // Everything the app does write is signed as eventToText writes it.
    const full = app('embeddedEventToEvent')(app('decodeText')(text({
        description: 'd', defaultNoticeSeconds: 5, defaultCountdownSeconds: 4, defaultCountdown: true, defaultHapticMode: 'off',
        timeWindowSeconds: 30, repeatUntil: '2031-01-01T13:00:00.000Z', repeatCount: 3, codaGapSeconds: 0, defaultMode: 'clip',
        visualMode: 'vertical', briefing: { role: 'Lead' }, leadIn: 'Now', leadInAlone: true,
        timeline: [{ id: 'q', time: START, action: 'Go', fallbackText: 'go', pack: 'p', randomCues: ['a'], style: 'alert', noticeSeconds: 3, countdownSeconds: [3, 2, 1] }],
    })));
    const words = app('eventToText')(full);
    const { ev, sig, ...rest } = JSON.parse((await keys.seal(key, words)).text);
    expect(JSON.stringify(rest)).toBe(words);
    for (const field of ['description', 'codaGapSeconds', 'leadInAlone', 'briefing', 'visualMode', 'defaultHapticMode']) expect(rest).toHaveProperty(field);
});
