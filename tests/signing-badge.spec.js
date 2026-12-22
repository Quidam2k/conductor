const { test, expect } = require('@playwright/test');
const crypto = require('crypto');
const { loadApp } = require('./fixtures/load-app');
const { newSigner } = require('./fixtures/signing-helpers');

// The four-word badge. Plain Node, no browser.

const app = loadApp();
const getBadge = app('getBadge');
const adj = (i) => 'Adj' + i.toString(36);
const noun = (i) => 'Noun' + i.toString(36);

test('four words from a slow hash of name and key', async () => {
    const { key } = await newSigner();
    const badge = await getBadge('Big March', key);
    // Worked out a second way, so an accidental change to the recipe shows.
    const bits = crypto.pbkdf2Sync(Buffer.from(key, 'base64url'), 'conductor badge 1\nBig March', 600000, 5, 'sha512');
    const all = BigInt('0x' + bits.toString('hex'));
    const n = [30n, 20n, 10n, 0n].map(s => Number((all >> s) & 1023n));
    expect(badge.numbers).toEqual(n);
    expect(badge.text).toBe(`${adj(n[0])} ${noun(n[1])}, ${adj(n[2])} ${noun(n[3])}`);
    expect(badge.pairs.map(p => p.text).join(', ')).toBe(badge.text);
    expect(app('badgeFromNumbers')(badge.numbers)).toEqual(badge);
});

test('another name or key gives another badge; the same is worked out once', async () => {
    const [a, b] = [await newSigner(), await newSigner()];
    const first = getBadge('Big March', a.key);
    expect(getBadge('Big March', a.key)).toBe(first);
    const texts = new Set((await Promise.all([first, getBadge('Big march', a.key), getBadge('Big March', b.key)])).map(x => x.text));
    expect(texts.size).toBe(3);
});

test('a failure is not remembered, and names what is missing', async () => {
    const { key } = await newSigner();
    await expect(getBadge('x', 'nonsense')).rejects.toThrow('Not an event key');
    let broken = true;
    const flaky = { ...globalThis.crypto, subtle: {
        importKey: (...a) => broken ? Promise.reject(new Error('busy')) : globalThis.crypto.subtle.importKey(...a),
        deriveBits: (...a) => globalThis.crypto.subtle.deriveBits(...a),
    } };
    const get = loadApp({ globals: { crypto: flaky } })('getBadge');
    await expect(get('x', key)).rejects.toThrow('busy');
    broken = false;
    expect((await get('x', key)).numbers).toHaveLength(4);
    for (const bad of [null, [], [1, 2, 3], [1, 2, 3, 1024], [1, 2, 3, -1], [1, 2, 3, 1.5], 'abcd']) expect(() => app('badgeFromNumbers')(bad)).toThrow('Not a badge');
});

test('every badge colour reads clearly on the dark background and has a name', () => {
    const light = (hex) => {
        const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
            .map(c => c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const ink = light(app('BADGE_INK'));
    const colors = app('BADGE_COLORS');
    expect(new Set(colors.map(c => c[0])).size).toBe(colors.length);
    for (const [name, hex] of colors) expect((light(hex) + 0.05) / (ink + 0.05), name).toBeGreaterThanOrEqual(7);
});

test('only the last hundred badges are kept in memory', async () => {
    let worked = 0;
    const subtle = { importKey: async () => ({}), deriveBits: async () => { worked++; return new ArrayBuffer(5); } };
    const quick = loadApp({ globals: { crypto: { subtle } } });
    const key = Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 7)]).toString('base64url');
    for (let i = 0; i < 101; i++) await quick('getBadge')('Event ' + i, key);
    expect(quick('badgeCache').size).toBe(100);
    await quick('getBadge')('Event 100', key);
    expect(worked).toBe(101);
    await quick('getBadge')('Event 0', key); // the oldest made room
    expect(worked).toBe(102);
});
