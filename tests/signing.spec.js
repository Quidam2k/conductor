const { test, expect } = require('@playwright/test');
const { loadApp } = require('./fixtures/load-app');
const { script, newSigner, signRaw, ev, b64, START } = require('./fixtures/signing-helpers');

// Sealing a script and opening it again, and everything a stranger could do to
// the text in between. Plain Node with the app's real files, no browser.

const app = loadApp();
const openScript = app('openScript');
const sealText = app('sealText');
const STAMP = { scriptId: 'abcd2345', revision: 3, signedMinutes: 32000000 };
const FACTS = ['key', 'name', 'scriptId', 'revision', 'signedAt', 'hash'];

let cached;
async function sealed() {
    if (!cached) {
        const signer = await newSigner();
        cached = { signer, text: await sealText(JSON.stringify(script()), signer, STAMP) };
    }
    return cached;
}

/** Not signed, no claim passed on, and no exception. */
async function expectRefused(text, state = 'changed') {
    const r = await openScript(text);
    expect(r.state, String(text).slice(-160)).toBe(state);
    for (const f of FACTS) expect(r[f]).toBe(null);
    return r;
}

test('a sealed script opens as signed, with its facts', async () => {
    const { signer, text } = await sealed();
    const r = await openScript(text);
    expect(r.state).toBe('signed');
    expect(r).toMatchObject({ key: signer.key, name: 'Big March', scriptId: 'abcd2345', revision: 3, signedAt: 32000000 * 60000, problem: null });
    expect(r.event.title).toBe('Freeze');
    expect(r.endsAt).toBe(Date.parse(START) + 5000 + 5 * 60000);
    expect(app('originalText')(r.event)).toBe(text);
    expect(text).toMatch(/,"ev":\{[^}]*\},"sig":"[\w-]{86}"\}$/);
});

test('it stays signed through a link, a password link and a paste', async () => {
    const { text } = await sealed();
    const original = app('originalText');
    const code = app('encodeText')(text);
    for (const event of [
        app('decodeEvent')(code),
        app('parseEventInput')(text + '\n'),
        await app('decodeEventEncrypted')(await app('encodeTextEncrypted')(text, 'long password'), 'long password'),
    ]) expect((await openScript(original(event))).state).toBe('signed');
});

test('an unsigned script is unsigned', async () => {
    const r = await expectRefused(JSON.stringify(script()), 'unsigned');
    expect(r.event.title).toBe('Freeze');
    // Words that look like a signature inside the text do not make it signed.
    await expectRefused(JSON.stringify(script({ description: ',"sig":"' + 'A'.repeat(86) + '"}' })), 'unsigned');
    await expectRefused(JSON.stringify(script({ briefing: { sig: 'A'.repeat(86), ev: {} } })), 'unsigned');
});

test('changing any one character breaks it', async () => {
    const { text } = await sealed();
    for (let i = 0; i < text.length; i++) {
        const c = text[i] === 'x' ? 'y' : 'x';
        expect((await openScript(text.slice(0, i) + c + text.slice(i + 1))).state, 'character ' + i).not.toBe('signed');
        // The nearest letter, so base64 spare bits and digits are tried too.
        const near = String.fromCharCode(text.charCodeAt(i) ^ 1);
        expect((await openScript(text.slice(0, i) + near + text.slice(i + 1))).state, 'near ' + i).not.toBe('signed');
        expect((await openScript(text.slice(0, i) + text.slice(i + 1))).state, 'without ' + i).not.toBe('signed');
    }
});

test('sig moved, repeated, renamed or removed', async () => {
    const { text } = await sealed();
    const data = JSON.parse(text);
    const { sig, ...rest } = data;
    await expectRefused(JSON.stringify({ sig, ...rest }));
    await expectRefused(JSON.stringify(rest)); // ev alone still claims a signature
    const { ev: gone, ...noEv } = data;
    await expectRefused(JSON.stringify(noEv));
    const tail = ',"sig":"' + sig + '"}';
    await expectRefused(text.slice(0, -1) + tail);                       // twice
    await expectRefused('{"sig":"' + sig + '",' + text.slice(1));        // first and last
    await expectRefused('{"sig":null,' + text.slice(1));
    await expectRefused(text.replace('"sig"', '"\\u0073ig"'));
    await expectRefused(text.replace(sig, ''));
    await expectRefused(text.replace('"' + sig + '"', 'null'));
    await expectRefused(text.slice(0, -1) + ',"x":1}');
    // Moved inside a string and inside a nested object.
    await expectRefused(JSON.stringify({ ...rest, note: tail }));
    await expectRefused(JSON.stringify({ ...rest, note: { sig } }));
});

test('spaces, a byte order mark, and text that is not a script', async () => {
    const { text } = await sealed();
    for (const t of [text + ' ', text + '\n', ' ' + text, text.replace(/\}$/, ' }'), text.replace('{"title":', '{"title": ')]) await expectRefused(t);
    for (const t of ['\uFEFF' + text, '', 'null', '5', '[]', '[' + text + ']', 'hello', text + text, '['.repeat(200000)]) await expectRefused(t);
    for (const t of [undefined, null, 5, {}, [text], { toString: () => text }]) await expectRefused(t);
});

test('repeated members are refused even when the key holder signed them', async () => {
    const { signer } = await sealed();
    const body = JSON.stringify({ ...script(), ev: ev(signer) });
    expect((await openScript(await signRaw(body, signer))).state).toBe('signed');
    const other = await newSigner('Other');
    const evText = '"ev":' + JSON.stringify(ev(other)) + ',';
    await expectRefused(await signRaw('{' + evText + body.slice(1), signer));
    await expectRefused(await signRaw('{"title":"Shown elsewhere",' + body.slice(1), signer));
    await expectRefused(await signRaw(body.replace('"n":"Big March"', '"n":"X","n":"Big March"'), signer));
    await expectRefused(await signRaw('{"sig":"x",' + body.slice(1), signer));
});

test('a signature moved to another script, key or name', async () => {
    const { signer, text } = await sealed();
    const other = await newSigner();
    const data = JSON.parse(text);
    const swap = (change) => JSON.stringify({ ...data, ev: { ...data.ev, ...change }, sig: data.sig });
    expect((await openScript(swap({}))).state).toBe('signed');
    for (const change of [{ k: other.key }, { n: 'Small March' }, { s: 'other234' }, { r: 4 }, { t: 32000001 }]) await expectRefused(swap(change));
    const second = JSON.parse(await sealText(JSON.stringify(script({ title: 'Walk' })), signer, STAMP));
    await expectRefused(JSON.stringify({ ...data, sig: second.sig }));
});

test('malformed ev, signed by its key holder, is never signed and never throws', async () => {
    const { signer } = await sealed();
    const raw = Buffer.from(signer.key, 'base64url');
    const offCurve = Buffer.from(raw); offCurve[64] ^= 1;
    const spareBits = signer.key.slice(0, -1) + String.fromCharCode(signer.key.charCodeAt(86) + 1);
    const bad = [
        { k: b64(raw.subarray(0, 64)) }, { k: b64(Buffer.concat([raw, Buffer.from([0])])) }, { k: b64(offCurve) },
        { k: b64(Buffer.alloc(65)) }, { k: b64(Buffer.concat([Buffer.from([4]), Buffer.alloc(64)])) },
        { k: b64(raw.subarray(0, 33)) }, { k: '' }, { k: 5 }, { k: null }, { k: [signer.key] }, { k: signer.key + '=' }, { k: spareBits },
        { n: '' }, { n: 5 }, { n: null }, { n: ' x' }, { n: 'a\nb' }, { n: 'a\u202Eb' }, { n: 'a\u200Bb' }, { n: 'x'.repeat(81) }, { n: '\ud800' }, { n: ['x'] },
        { s: '' }, { s: '__proto__' }, { s: 'a b c d' }, { s: 5 }, { s: 'x'.repeat(25) }, { s: 'abcd\n' },
        { r: 0 }, { r: -1 }, { r: 1.5 }, { r: '1' }, { r: 1e300 }, { r: null }, { r: 2 ** 53 }, { r: [1] },
        { t: 0 }, { t: -5 }, { t: 1e9 }, { t: '1' }, { t: 1e400 }, { t: true },
    ];
    for (const change of bad) await expectRefused(await signRaw(JSON.stringify({ ...script(), ev: ev(signer, change) }), signer));
    for (const value of [null, 5, 'x', [], {}, [ev(signer)], true]) await expectRefused(await signRaw(JSON.stringify({ ...script(), ev: value }), signer));
    for (const field of ['k', 'n', 's', 'r', 't']) {
        const e = ev(signer); delete e[field];
        await expectRefused(await signRaw(JSON.stringify({ ...script(), ev: e }), signer));
        // The missing field offered through __proto__ instead.
        const body = JSON.stringify({ ...script(), ev: e }).replace('"ev":{', '"ev":{"__proto__":' + JSON.stringify(ev(signer)) + ',');
        await expectRefused(await signRaw(body, signer));
    }
    const viaProto = JSON.stringify(script()).replace(/^\{/, '{"__proto__":' + JSON.stringify({ ev: ev(signer) }) + ',');
    await expectRefused(await signRaw(viaProto, signer));
    // A member this build does not know may be there; a later build could add one.
    expect((await openScript(await signRaw(JSON.stringify({ ...script(), ev: ev(signer, { p: 'later' }) }), signer))).state).toBe('signed');
});

test('huge numbers and broken characters in the script itself', async () => {
    const { signer } = await sealed();
    const body = JSON.stringify({ ...script(), codaGapSeconds: 7, ev: ev(signer) });
    await expectRefused(await signRaw(body.replace(':7,', ':1e999,'), signer));
    await expectRefused(await signRaw(body.replace(':7,', ':7.0,'), signer));
    // Half a character written raw becomes U+FFFD as bytes, so one signature
    // would cover two texts. Written as an escape it is unambiguous.
    const raw = JSON.stringify({ ...script({ description: '\uFFFD' }), ev: ev(signer) });
    const signed = await signRaw(raw, signer);
    expect((await openScript(signed)).state).toBe('signed');
    await expectRefused(signed.replace('\uFFFD', '\ud800'));
    const escaped = await sealText(JSON.stringify(script({ description: 'a\ud800b' })), signer, STAMP);
    expect((await openScript(escaped)).state).toBe('signed');
    expect((await openScript(app('originalText')(app('decodeEvent')(app('encodeText')(escaped))))).state).toBe('signed');
});

test('a signed text that is not a playable script says so', async () => {
    const { signer } = await sealed();
    const r = await openScript(await signRaw(JSON.stringify({ title: 'x', ev: ev(signer) }), signer));
    expect(r.event).toBe(null);
    expect(r.problem).toContain('missing required fields');
});

test('several scripts are never opened or sealed as one', async () => {
    const { signer } = await sealed();
    await expectRefused(JSON.stringify(script({ scripts: [] })));
    await expectRefused(await signRaw(JSON.stringify({ ...script({ scripts: [] }), ev: ev(signer) }), signer));
    await expect(sealText(JSON.stringify(script({ scripts: [] })), signer, STAMP)).rejects.toThrow('Only one script');
});

test('sealing again replaces the old signature; the hash ignores which signature', async () => {
    const { signer, text } = await sealed();
    const again = await sealText(text, signer, STAMP);
    expect(again).not.toBe(text);
    const [a, b] = [await openScript(text), await openScript(again)];
    expect(b.state).toBe('signed');
    expect(b.hash).toBe(a.hash);
    expect((await openScript(await sealText(text, signer, { ...STAMP, revision: 4 }))).hash).not.toBe(a.hash);
});

test('without WebCrypto a signed script is uncheckable, and a broken one is still changed', async () => {
    const { text } = await sealed();
    for (const crypto of [undefined, {}]) {
        const open = loadApp({ globals: { crypto } })('openScript');
        const r = await open(text);
        expect(r).toMatchObject({ state: 'uncheckable', key: null, name: null });
        expect(r.event.title).toBe('Freeze');
        expect((await open(text + ' ')).state).toBe('changed');
        expect((await open(JSON.stringify(script()))).state).toBe('unsigned');
    }
});

test('event names are cleaned before signing', () => {
    const clean = app('cleanEventName');
    expect(clean('  Big \u202E March\n2 ')).toBe('Big March 2');
    expect(clean('x\ud800y')).toBe('xy');
    expect(clean('')).toBe('Conductor event');
    expect(clean(null)).toBe('Conductor event');
    expect(Array.from(clean('\ud83d\ude00'.repeat(200))).length).toBe(80);
    for (const n of ['a'.repeat(79) + ' b', '\ud83d\ude00 party', 'Marche ete\u0301']) expect(app('isCleanEventName')(clean(n))).toBe(true);
    expect(app('newScriptId')()).toMatch(/^[a-z0-9]{8}$/);
});
