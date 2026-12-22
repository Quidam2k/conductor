const { test, expect } = require('@playwright/test');
const { loadApp } = require('./fixtures/load-app');
const { script, newSigner, signRaw, ev } = require('./fixtures/signing-helpers');

// Codes that hold several scripts. Plain Node, no browser.

const app = loadApp();
const openCode = app('openCode');
const build = app('buildSeveralText');
const plain = (title) => JSON.stringify(script({ title }));

/** `n` scripts signed with one key, ids role0001, role0002, ... */
async function signedScripts(n, signer, change = {}) {
    return Promise.all(Array.from({ length: n }, (_, i) => signRaw(JSON.stringify({
        ...script({ title: 'Role ' + (i + 1) }), ev: ev(signer, { s: 'role' + String(i + 1).padStart(4, '0'), ...change }),
    }), signer)));
}
const states = (r) => r.scripts.map(s => s.state);

test('three signed scripts open as one signed event', async () => {
    const signer = await newSigner();
    const texts = await signedScripts(3, signer);
    const text = await build(texts);
    const event = app('decodeEvent')(app('encodeText')(text));
    expect(app('holdsSeveralScripts')(event)).toBe(true);
    expect(event.title).toBe('Big March (3 scripts)');
    const r = await openCode(app('originalText')(event));
    expect(r).toMatchObject({ kind: 'several', state: 'signed', key: signer.key, name: 'Big March', problem: null });
    expect(r.scripts.map(s => s.text)).toEqual(texts);
    expect(r.scripts.map(s => s.event.title)).toEqual(['Role 1', 'Role 2', 'Role 3']);
    // One picked out is a whole signed code of its own.
    expect((await openCode(r.scripts[1].text)).state).toBe('signed');
});

test('none, one, the most, and one too many', async () => {
    const signer = await newSigner();
    await expect(build([])).rejects.toThrow('no scripts');
    const [one] = await signedScripts(1, signer);
    const r = await openCode(await build([one]));
    expect(r.state).toBe('signed');
    expect(JSON.parse(r.text).title).toBe('Big March (1 script)');
    const many = await signedScripts(31, signer);
    expect((await openCode(await build(many.slice(0, 30)))).state).toBe('signed');
    await expect(build(many)).rejects.toThrow('too many');
    const forged = JSON.stringify({ ...JSON.parse(await build(many.slice(0, 30))), scripts: many });
    expect(await openCode(forged)).toMatchObject({ state: 'not-script', scripts: [] });
    for (const scripts of [[], {}, null, 'x', 5, [5], [null], [JSON.parse(one)]]) {
        const got = await openCode(JSON.stringify(script({ scripts })));
        expect(got).toMatchObject({ kind: 'several', state: 'not-script', scripts: [], key: null });
        expect(got.problem).toBeTruthy();
    }
});

test('too big is refused both ways', async () => {
    const big = (i) => JSON.stringify(script({ title: 'T' + i, description: 'x'.repeat(400000) }));
    await expect(build([big(1), big(2), big(3)])).rejects.toThrow('too big');
    const wrapped = JSON.parse(await build([plain('a')]));
    expect(await openCode(JSON.stringify({ ...wrapped, scripts: [big(1), big(2), big(3)] }))).toMatchObject({ state: 'not-script', scripts: [], problem: 'This code is too big.' });
});

test('the notice for older copies never changes the verdict, and goes no further', async () => {
    const signer = await newSigner();
    const good = JSON.parse(await build(await signedScripts(2, signer)));
    const altered = [
        { title: 'Go to the river now' }, { description: 'x' }, { startTime: '2031-01-01T13:00:00.000Z' }, { timezone: 'Asia/Tokyo' },
        { timeline: [{ time: good.startTime, action: 'Run' }] }, { extra: 1 }, { leadIn: 'x' }, { title: undefined, timeline: undefined },
    ].map(change => JSON.stringify({ ...good, ...change }));
    altered.push(JSON.stringify(good) + ' ', '{"__proto__":{"a":1},' + JSON.stringify(good).slice(1), '{"title":"x",' + JSON.stringify(good).slice(1));
    for (const text of altered) {
        const r = await openCode(text);
        expect(r, text.slice(0, 60)).toMatchObject({ state: 'signed', key: signer.key, name: 'Big March', problem: null, knownNotice: false });
        const status = app('codeStatus')(r, []);
        expect(status).toMatchObject({ code: 'first-seen', needsSecondTap: false, note: 'The note older copies of Conductor show was not one this version knows.' });
        // Shared on, it carries this build's own notice again.
        expect(await build(r.scripts.map(s => s.text))).toBe(JSON.stringify(good));
    }
    const same = await openCode(JSON.stringify(good));
    expect(same.knownNotice).toBe(true);
    expect(app('codeStatus')(same, []).note).toBe(null);
});

test('a wording from a later build changes nothing either', async () => {
    const later = loadApp();
    later('OLD_APP_NOTICES').unshift({ before: 'Has ', after: '. Update.', step: 'Update' });
    const signer = await newSigner();
    const plainOnes = [plain('a'), plain('b')];
    expect(await openCode(await later('buildSeveralText')(await signedScripts(2, signer)))).toMatchObject({ state: 'signed', knownNotice: false });
    expect(await openCode(await later('buildSeveralText')(plainOnes))).toMatchObject({ state: 'unsigned', knownNotice: false });
});

test('a signature on the whole code is refused, however good it is', async () => {
    const signer = await newSigner();
    const text = await build(await signedScripts(2, signer));
    const wrapped = JSON.parse(text);
    for (const t of [
        await signRaw(JSON.stringify({ ...wrapped, ev: ev(signer) }), signer),
        await signRaw(text, signer),
        JSON.stringify({ ...wrapped, ev: ev(signer) }),
        JSON.stringify({ ...wrapped, sig: null }),
    ]) expect(await openCode(t)).toMatchObject({ kind: 'several', state: 'changed', scripts: [], key: null });
});

test('one code inside another is refused', async () => {
    const signer = await newSigner();
    const inner = await build(await signedScripts(2, signer));
    await expect(build([inner])).rejects.toThrow('Script 1 cannot be shared');
    const outer = JSON.stringify({ ...JSON.parse(inner), scripts: [inner, plain('a')] });
    const r = await openCode(outer);
    expect(r.state).toBe('mixed');
    expect(states(r)).toEqual(['not-script', 'unsigned']);
});

test('a bad, foreign or unsigned script marks its own row only', async () => {
    const signer = await newSigner();
    const stranger = await newSigner();
    const [a, b] = await signedScripts(2, signer);
    const [foreign] = await signedScripts(1, stranger, { s: 'other234' });
    const mixed = await openCode(await build([a, foreign, plain('c')]));
    expect(mixed).toMatchObject({ state: 'mixed', key: null, name: null });
    expect(states(mixed)).toEqual(['signed', 'signed', 'unsigned']);
    expect(mixed.scripts[1].key).toBe(stranger.key);
    expect(JSON.parse(mixed.text).title).toBe('Conductor event (3 scripts)');

    // Same key, two names: no single badge fits.
    const [renamed] = await signedScripts(1, { ...signer, name: 'Small March' }, { n: 'Small March', s: 'renamed2' });
    expect((await openCode(await build([a, renamed]))).state).toBe('mixed');

    const tampered = b.replace('Role 2', 'Role 9');
    await expect(build([a, tampered])).rejects.toThrow('Script 2');
    // Built by hand, with a notice that matches.
    const r = await openCode(app('joinScripts')([a, tampered], app('OLD_APP_NOTICES')[0]));
    expect(r.state).toBe('mixed');
    expect(states(r)).toEqual(['signed', 'changed']);

    expect((await openCode(await build([plain('a'), plain('b')]))).state).toBe('unsigned');
});

test('the same script id twice', async () => {
    const signer = await newSigner();
    const [a] = await signedScripts(1, signer);
    const [older] = await signedScripts(1, signer, { s: 'role0001', r: 2 });
    await expect(build([a, older])).rejects.toThrow('twice');
    const r = await openCode(app('joinScripts')([a, older], app('OLD_APP_NOTICES')[0]));
    expect(r.state).toBe('mixed');
    expect(r.scripts.map(s => s.repeated)).toEqual([true, true]);
    expect(app('codeStatus')(r.scripts[0], []).note).toBe('This code holds another copy of the same script.');
    // The same id under another key is another event's business.
    const [other] = await signedScripts(1, await newSigner());
    expect((await openCode(await build([a, other]))).scripts.map(s => s.repeated)).toEqual([false, false]);
});

test('without WebCrypto the scripts still open, with no badge', async () => {
    const signer = await newSigner();
    const text = await build(await signedScripts(2, signer));
    const r = await loadApp({ globals: { crypto: undefined } })('openCode')(text);
    expect(r).toMatchObject({ state: 'uncheckable', key: null });
    expect(r.scripts.every(s => s.event && s.state === 'uncheckable')).toBe(true);
});

test('codes sent with an earlier notice wording are still known', async () => {
    // The first wording, frozen here. If this fails, a notice was edited.
    const text = JSON.stringify({
        title: 'Conductor event (1 script)',
        description: 'This code holds 1 script. This copy of Conductor is too old to open them. To update it, open Conductor while online, close it, and open it again. If you were sent Conductor as a file, ask for a new one. Or ask for the link to your own script.',
        startTime: '2031-01-01T12:00:00.000Z', timezone: 'UTC',
        timeline: [{ time: '2031-01-01T12:00:00.000Z', action: 'This copy of Conductor is too old for this code' }],
        scripts: [plain('a')],
    });
    expect(await openCode(text)).toMatchObject({ state: 'unsigned', knownNotice: true });
});

test('a signed script that cannot be played spoils a whole event', async () => {
    const signer = await newSigner();
    const [a] = await signedScripts(1, signer);
    const broken = await signRaw(JSON.stringify({ ...script({ title: '' }), ev: ev(signer, { s: 'broken23' }) }), signer);
    await expect(build([a, broken])).rejects.toThrow('Script 2 cannot be shared');
    const r = await openCode(app('joinScripts')([a, broken], app('OLD_APP_NOTICES')[0]));
    expect(states(r)).toEqual(['signed', 'signed']);
    expect(r).toMatchObject({ state: 'mixed', key: null });
    expect(r.scripts[1].event).toBe(null);
});
