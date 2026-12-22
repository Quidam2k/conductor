const { test, expect } = require('@playwright/test');
const { loadApp } = require('./fixtures/load-app');
const { fakeIndexedDB } = require('./fixtures/fake-idb');
const { script, newSigner, b64, START } = require('./fixtures/signing-helpers');

// Event keys on the organizer's phone: storing, signing, expiring, backing up.
// Plain Node with a stand-in database, no browser.

const DAY = 24 * 3600 * 1000;
const END = Date.parse(START) + 5000 + 5 * 60000; // of helpers' script()

/** A phone: its own database, a clock the test moves, and the app on it. */
function phone(now = Date.parse(START) - DAY) {
    const indexedDB = fakeIndexedDB();
    const clock = { now, persistAsked: 0 };
    class FakeDate extends Date {
        constructor(...a) { super(...(a.length ? a : [clock.now])); }
        static now() { return clock.now; }
    }
    // persist() never answers, like a browser waiting for the person.
    const navigator = { storage: { persist: () => { clock.persistAsked++; return new Promise(() => {}); } } };
    const app = loadApp({ globals: { indexedDB, navigator, Date: FakeDate } });
    const rows = () => [...(indexedDB.databases.get('conductor-event-keys')?.get('keys')?.rows.values() || [])];
    return { app, keys: app('createEventKeys')(), clock, indexedDB, rows };
}
const text = (change) => JSON.stringify(script(change));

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
    const everything = JSON.stringify([
        await keys.list(), await keys.get(key), sealed, file, code, rows(),
        app('encodeEvent')(app('embeddedEventToEvent')(app('decodeEvent')(code))),
        await app('openCode')(sealed.text), Object.keys(keys),
    ]);
    for (const form of ['base64url', 'base64', 'hex']) expect(everything).not.toContain(secret.toString(form).replace(/=+$/, ''));
    expect(everything).not.toContain([...secret].join(','));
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
    expect(await two.app('openCode')(next.text)).toMatchObject({ state: 'signed', key, revision: 2 });

    // An old backup never takes this phone back to an earlier revision.
    await two.keys.setKeep(key, true);
    await two.keys.importLocked(file.text, file.passphrase);
    expect(await two.keys.get(key)).toMatchObject({ keep: true, scripts: [{ id: sealed.scriptId, revision: 2 }] });
});

test('a key file that is wrong, damaged, forged or too old', async () => {
    const { app, keys, clock, rows } = phone();
    for (const bad of ['', 'hello', 'v1f_AAAA', 'conductor-key1_', 'conductor-key1_%%%', 'conductor-key1_AAAA', 'conductor-key1_' + 'A'.repeat(300000), null]) {
        await expect(keys.importLocked(bad, 'x')).rejects.toThrow(/not a Conductor event key file|damaged|passphrase/);
    }
    const [a, b] = [await newSigner(), await newSigner()];
    const secretOf = async (s) => (await globalThis.crypto.subtle.exportKey('jwk', s.privateKey)).d;
    const lock = async (inside) => 'conductor-key1_' + await app('lockBytes')(new TextEncoder().encode(typeof inside === 'string' ? inside : JSON.stringify(inside)), 'PASS');
    const good = { key: a.key, name: 'E', secret: await secretOf(a), createdAt: 1, scripts: [] };
    for (const inside of ['{', 'null', '{}', { ...good, key: b.key }, { ...good, secret: await secretOf(b) }, { ...good, secret: b64(Buffer.alloc(32)) },
        { ...good, name: 'a\u202Eb' }, { ...good, scripts: 5 }, { ...good, scripts: [null] }]) {
        await expect(keys.importLocked(await lock(inside), 'pass'), JSON.stringify(inside).slice(0, 80)).rejects.toThrow('damaged');
    }
    expect(rows()).toEqual([]);
    const odd = await keys.importLocked(await lock({ ...good, createdAt: 'x', extra: 1, scripts: [{ id: '__proto__' }, { id: 'abcd2345', revision: -1 }] }), 'pass');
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
