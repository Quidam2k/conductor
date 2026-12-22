const { test, expect } = require('@playwright/test');
const { loadApp } = require('./fixtures/load-app');
const { script, newSigner, signRaw, ev, START } = require('./fixtures/signing-helpers');

// What the app remembers about joined events, and what it says about a code.
// Plain Node, no browser.

const app = loadApp();
const openCode = app('openCode');
const codeStatus = app('codeStatus');
const createJoinedEvents = app('createJoinedEvents');
const CODE_STATUS = app('CODE_STATUS');
const DAY = 24 * 3600 * 1000;
const END = Date.parse(START) + 5000 + 5 * 60000; // of helpers' script()
const BEFORE = Date.parse(START) - 3600000;
const KEY = 'conductor-joined-events';
const BADGE = [1, 2, 3, 1023];

function fakeStorage({ full = false } = {}) {
    const data = new Map();
    return {
        data, full,
        getItem: (k) => data.has(k) ? data.get(k) : null,
        setItem(k, v) { if (this.full) throw new Error('QuotaExceededError'); data.set(k, String(v)); },
        removeItem: (k) => { data.delete(k); },
    };
}
const make = async (signer, evChange = {}, change = {}) =>
    openCode(await signRaw(JSON.stringify({ ...script(change), ev: ev(signer, evChange) }), signer));
const unsigned = () => openCode(JSON.stringify(script()));

test('each status, from the first code to the conflicts', async () => {
    const [mine, theirs] = [await newSigner(), await newSigner('Other name')];
    const joined = createJoinedEvents(fakeStorage());
    const says = (opened) => codeStatus(opened, joined.list(BEFORE));

    const r2 = await make(mine, { r: 2, t: 32000000 });
    expect(says(r2)).toMatchObject({ code: 'first-seen', needsSecondTap: false, facts: { key: mine.key, name: 'Big March', signedAt: 32000000 * 60000, revision: 2, joined: null } });
    expect(says(await unsigned())).toMatchObject({ code: 'unsigned-first', needsSecondTap: false, facts: { key: null, joined: null } });

    expect(joined.join(r2, BADGE, BEFORE)).toBe(true);
    expect(says(r2)).toMatchObject({ code: 'same-event', needsSecondTap: false, facts: { joined: { key: mine.key, badge: BADGE } } });
    expect(says(await make(mine, { s: 'other234' }))).toMatchObject({ code: 'same-event', facts: { joined: { revision: null } } });
    expect(says(await make(mine, { r: 3 }))).toMatchObject({ code: 'same-event', needsSecondTap: false });
    expect(says(await make(theirs))).toMatchObject({ code: 'other-event', needsSecondTap: true, facts: { key: theirs.key, joined: { key: mine.key, badge: BADGE } } });
    expect(says(await unsigned())).toMatchObject({ code: 'unsigned-after-joined', needsSecondTap: true, facts: { key: null, joined: { key: mine.key } } });

    // Older by revision, even with a later signed time.
    expect(says(await make(mine, { r: 1, t: 33000000 }))).toMatchObject({
        code: 'older-copy', needsSecondTap: true, facts: { signedAt: 33000000 * 60000, joined: { signedAt: 32000000 * 60000, revision: 2 } } });
    // Same number, other words: a conflict, and still one after it was seen or joined.
    const twin = await make(mine, { r: 2, t: 32000005 }, { title: 'Run' });
    for (const step of [() => {}, () => joined.noteSeen(twin, BEFORE), () => joined.join(twin, null, BEFORE)]) {
        step();
        expect(says(twin)).toMatchObject({ code: 'same-revision-different-text', needsSecondTap: true, facts: { signedAt: 32000005 * 60000, joined: { signedAt: 32000000 * 60000 } } });
        expect(says(r2).code).toBe('same-event');
    }
    const changed = await openCode(r2.text.replace('Freeze', 'Frozen'));
    expect(says(changed)).toMatchObject({ code: 'changed', needsSecondTap: true, facts: { key: null, name: null, signedAt: null } });
});

test('uncheckable, whole events, and nonsense', async () => {
    const mine = await newSigner();
    const signed = await make(mine);
    const cant = await loadApp({ globals: { crypto: undefined } })('openCode')(signed.text);
    expect(codeStatus(cant, [])).toMatchObject({ code: 'uncheckable', needsSecondTap: false });
    const joined = createJoinedEvents(fakeStorage());
    joined.join(signed, null, BEFORE);
    expect(codeStatus(cant, joined.list(BEFORE))).toMatchObject({ code: 'uncheckable', needsSecondTap: true });

    const several = await openCode(await app('buildSeveralText')([signed.text, (await make(mine, { s: 'other234' })).text]));
    expect(codeStatus(several, [])).toMatchObject({ code: 'first-seen', facts: { key: mine.key, name: 'Big March', signedAt: null, scriptIndex: null } });
    expect(codeStatus(several, joined.list(BEFORE)).code).toBe('same-event');
    const mixed = await openCode(await app('buildSeveralText')([signed.text, JSON.stringify(script())]));
    expect(codeStatus(mixed, [])).toMatchObject({ code: 'mixed', needsSecondTap: true, facts: { key: null } });
    for (const odd of [null, undefined, {}, { state: 'great' }, { state: 'toString' }]) expect(codeStatus(odd, null)).toMatchObject({ code: 'not-script', needsSecondTap: true });
    // Nothing that was never signed is said to have a bad signature.
    for (const t of ['hello', '{}', '[]', JSON.stringify(script({ scripts: [] })), JSON.stringify(script({ timeline: [] }))]) {
        expect(codeStatus(await openCode(t), []), t).toMatchObject({ code: 'not-script', line: 'This is not a script this app can play.' });
    }
});

test('the sentences promise nothing and quote nothing', async () => {
    for (const [code, s] of Object.entries(CODE_STATUS)) {
        expect(s.line + ' ' + s.detail, code).not.toMatch(/\b(safe|trust\w*|verif\w*|official|genuine|authentic)\b/i);
        expect(s.line, code).toMatch(/\.$/);
        expect(typeof s.secondTap).toBe('boolean');
        if (s.several) expect(s.several).toMatch(/^At least one script here .*\.$/);
    }
    expect(CODE_STATUS['unsigned-first'].detail).not.toMatch(/not their code/i);
    const signer = await newSigner('ZQXNAME');
    const r = await make(signer, {}, { title: 'ZQXTITLE' });
    const s = codeStatus(r, []);
    expect(s.line + s.detail).not.toContain('ZQX');
    expect(app('severalScriptsNote')(3)).toBe('This copy holds 3 scripts; there may be others.');
});

test('joining keeps the key and script facts, and not a word of the event', async () => {
    const signer = await newSigner('ZQXNAME');
    const storage = fakeStorage();
    const joined = createJoinedEvents(storage);
    const r = await make(signer, {}, { title: 'ZQXTITLE', description: 'ZQXDESC' });
    joined.join(r, BADGE, BEFORE);
    expect(storage.data.get(KEY)).not.toContain('ZQX');
    expect(JSON.parse(storage.data.get(KEY))).toEqual([{ key: signer.key, nameHash: r.nameHash, badge: BADGE, joinedAt: BEFORE,
        scripts: [{ id: 'abcd2345', revision: 1, signedAt: 32000000 * 60000, hash: r.hash, endsAt: END }] }]);
    // Nothing without a signature is joined, and opening is not joining.
    const empty = createJoinedEvents(fakeStorage());
    expect(empty.join(await unsigned(), null, BEFORE)).toBe(false);
    expect(empty.join(await openCode('{}'), null, BEFORE)).toBe(false);
    empty.noteSeen(r, BEFORE);
    empty.setBadge(r, BADGE, BEFORE);
    expect(empty.list(BEFORE)).toEqual([]);
});

test('a newer copy seen later makes the first one older', async () => {
    const signer = await newSigner();
    const joined = createJoinedEvents(fakeStorage());
    const [r1, r2] = [await make(signer, { r: 1 }), await make(signer, { r: 2 })];
    joined.join(r1, null, BEFORE);
    joined.noteSeen(r2, BEFORE);
    joined.setBadge(r1, BADGE, BEFORE);
    joined.setBadge(r1, ['x'], BEFORE);
    expect(codeStatus(r1, joined.list(BEFORE)).code).toBe('older-copy');
    expect(joined.list(BEFORE)[0]).toMatchObject({ joinedAt: BEFORE, badge: BADGE });
    joined.join(r1, null, BEFORE); // going live with it anyway does not hide the newer one
    expect(codeStatus(r1, joined.list(BEFORE)).code).toBe('older-copy');
});

test('forgotten a day after the end, and a claimed end cannot stretch it', async () => {
    const signer = await newSigner();
    const storage = fakeStorage();
    const joined = createJoinedEvents(storage);
    joined.join(await make(signer), null, BEFORE);
    joined.purge(END + DAY - 1);
    expect(joined.list(END + DAY - 1)).toHaveLength(1);
    expect(joined.list(END + DAY)).toEqual([]); // not used even before a purge
    joined.purge(END + DAY);
    expect(storage.data.size).toBe(0);

    // Ends in the year 9999.
    const far = await make(signer, {}, { repeatUntil: '9999-01-01T00:00:00.000Z' });
    expect(far.endsAt).toBeGreaterThan(END + 1000 * DAY);
    joined.join(far, null, BEFORE);
    joined.noteSeen(far, BEFORE + 390 * DAY); // looking again does not restart the clock
    expect(joined.list(BEFORE + 400 * DAY - 1)).toHaveLength(1);
    expect(joined.list(BEFORE + 400 * DAY)).toEqual([]);

    // Joined long before: kept until a day after the end all the same.
    joined.forget(signer.key);
    joined.join(await make(signer), null, END - 200 * DAY);
    expect(joined.list(END + DAY - 1)).toHaveLength(1);
    expect(joined.list(END + DAY)).toEqual([]);

    // Joined after the end (a replay): a day from joining, 7 days at most.
    joined.forget(signer.key);
    joined.join(await make(signer), null, END + 6.5 * DAY);
    expect(joined.list(END + 7 * DAY - 1)).toHaveLength(1);
    expect(joined.list(END + 7 * DAY)).toEqual([]);
});

test('an event that moves earlier is forgotten earlier', async () => {
    const signer = await newSigner();
    const joined = createJoinedEvents(fakeStorage());
    joined.join(await make(signer, { r: 1 }, { repeatUntil: '2031-01-20T00:00:00.000Z' }), null, BEFORE);
    joined.noteSeen(await make(signer, { r: 2 }), BEFORE);
    expect(joined.list(END + DAY)).toEqual([]);
});

test('the wrong one first: switching forgets it and joins the other', async () => {
    const [wrong, right] = [await newSigner('Wrong'), await newSigner('Right')];
    const joined = createJoinedEvents(fakeStorage());
    joined.join(await make(wrong), BADGE, BEFORE);
    const r = await make(right);
    const warning = codeStatus(r, joined.list(BEFORE));
    expect(warning.code).toBe('other-event');
    // A code that is not signed can never make it forget anything.
    expect(joined.switchTo(await unsigned(), warning.facts.joined.key, null, BEFORE)).toBe(false);
    expect(joined.list(BEFORE)).toHaveLength(1);
    expect(joined.switchTo(r, warning.facts.joined.key, [4, 5, 6, 7], BEFORE)).toBe(true);
    expect(joined.list(BEFORE).map(e => e.key)).toEqual([right.key]);
    expect(codeStatus(r, joined.list(BEFORE)).code).toBe('same-event');
    expect(codeStatus(await make(wrong), joined.list(BEFORE)).code).toBe('other-event');
    // Switching to the event already joined must not lose it.
    expect(joined.switchTo(r, right.key, null, BEFORE)).toBe(true);
    expect(joined.list(BEFORE)).toHaveLength(1);
});

test('several events, newest first, and a limit', async () => {
    const joined = createJoinedEvents(fakeStorage());
    const signers = await Promise.all(Array.from({ length: 21 }, () => newSigner()));
    const opened = await Promise.all(signers.map(s => make(s)));
    opened.forEach((o, i) => joined.join(o, null, BEFORE + i));
    const list = joined.list(BEFORE + 21);
    expect(list).toHaveLength(20);
    expect(list[0].key).toBe(signers[20].key);
    expect(codeStatus(opened[5], list).code).toBe('same-event');
    expect(codeStatus(opened[0], list)).toMatchObject({ code: 'other-event', facts: { joinedCount: 20, joined: { key: signers[20].key } } });
    joined.forget(signers[20].key);
    expect(joined.list(BEFORE + 21)[0].key).toBe(signers[19].key);
});

test('a whole event joins all its scripts', async () => {
    const signer = await newSigner();
    const [a, b, a2] = [await make(signer), await make(signer, { s: 'other234', r: 4 }), await make(signer, { s: 'other234', r: 3 })];
    const joined = createJoinedEvents(fakeStorage());
    joined.join(await openCode(await app('buildSeveralText')([a.text, b.text])), null, BEFORE);
    expect(joined.list(BEFORE)[0].scripts.map(s => s.id)).toEqual(['abcd2345', 'other234']);
    expect(codeStatus(a2, joined.list(BEFORE)).code).toBe('older-copy');
});

test('storage missing, full or damaged', async () => {
    const signer = await newSigner();
    const r = await make(signer);
    for (const storage of [null, undefined, fakeStorage({ full: true }), { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); }, removeItem() { throw new Error('blocked'); } }]) {
        const joined = createJoinedEvents(storage); // undefined: no localStorage in this scope at all
        joined.purge(BEFORE);
        expect(joined.join(r, null, BEFORE)).toBe(true);
        expect(joined.list(BEFORE)).toHaveLength(1);
        joined.forget(signer.key);
        expect(joined.list(BEFORE)).toEqual([]);
    }
    for (const bad of ['', '{', 'null', '5', '{}', '[null,5,{}]', '[{"key":"x","joinedAt":' + BEFORE + '}]', JSON.stringify([{ key: signer.key }]), JSON.stringify([{ key: signer.key, joinedAt: '1' }])]) {
        const storage = fakeStorage(); storage.data.set(KEY, bad);
        const joined = createJoinedEvents(storage);
        expect(joined.list(BEFORE), bad).toEqual([]);
        joined.join(r, null, BEFORE);
        expect(joined.list(BEFORE)).toHaveLength(1);
    }
    const storage = fakeStorage();
    storage.data.set(KEY, JSON.stringify([{ key: signer.key, joinedAt: BEFORE, badge: [1, 2, 3, 4000], scripts: [null, { id: '__proto__' }, { id: 'abcd2345', revision: 'x' },
        { revision: 5, signedAt: 1, hash: 'x' }, { id: 'abcd2345', revision: 5, signedAt: 1e300, hash: 'x' }] }]));
    expect(createJoinedEvents(storage).list(BEFORE)).toEqual([{ key: signer.key, nameHash: null, joinedAt: BEFORE, badge: null, scripts: [] }]);
});

test('a forgotten event does not stay on the phone when storage fills up', async () => {
    const [a, b] = [await newSigner(), await newSigner()];
    const storage = fakeStorage();
    const joined = createJoinedEvents(storage);
    joined.join(await make(a), null, BEFORE);
    joined.join(await make(b), null, BEFORE);
    storage.full = true;
    joined.forget(a.key);
    expect([...storage.data.values()].join()).not.toContain(a.key);
    expect(joined.list(BEFORE).map(e => e.key)).toEqual([b.key]);
});

test('a whole event says what its worst script is', async () => {
    const [signer, stranger] = [await newSigner(), await newSigner()];
    const joined = createJoinedEvents(fakeStorage());
    const whole = async (...scripts) => openCode(await app('buildSeveralText')(scripts.map(s => s.text)));
    const says = (opened) => codeStatus(opened, joined.list(BEFORE));
    const LEAVES_OUT = 'Each script is signed on its own, so this copy may leave some out.';
    const [a1, a2, b, c] = [await make(signer, { r: 1, t: 31000000 }), await make(signer, { r: 2 }), await make(signer, { s: 'other234' }), await make(signer, { s: 'third234' })];

    expect(says(await whole(a1, b)).line).toBe(CODE_STATUS['first-seen'].line + ' ' + LEAVES_OUT);
    joined.join(await whole(a2, b, c), null, BEFORE);
    expect(says(await whole(b, a2))).toMatchObject({ code: 'same-event', needsSecondTap: false, line: 'Signed by the same event you joined. ' + LEAVES_OUT });

    // Put together by a stranger from signed parts: one left out, one old.
    const forged = await whole(c, a1);
    expect(forged.state).toBe('signed');
    expect(says(forged)).toMatchObject({ code: 'older-copy', needsSecondTap: true,
        line: 'At least one script here is an older copy. This phone has seen a newer one. ' + LEAVES_OUT,
        facts: { scriptIndex: 1, revision: 1, signedAt: 31000000 * 60000, joined: { revision: 2, signedAt: 32000000 * 60000 } } });
    expect(says(forged.scripts[1])).toMatchObject({ code: 'older-copy', line: CODE_STATUS['older-copy'].line, facts: { scriptIndex: null } });

    const twin = await make(signer, { r: 2 }, { title: 'Run' });
    expect(says(await whole(twin, b))).toMatchObject({ code: 'same-revision-different-text', needsSecondTap: true, facts: { scriptIndex: 0 } });
    const [newer, olderB] = [await make(signer, { r: 9 }), await make(signer, { s: 'other234', r: 5 })];
    joined.noteSeen(olderB, BEFORE);
    expect(says(await whole(newer, b, c)).code).toBe('older-copy'); // b, though the first is new
    expect(says(await whole(await make(stranger), await make(stranger, { s: 'other234' })))).toMatchObject({ code: 'other-event', needsSecondTap: true });
    // Nothing signed: the sentence about signing is not said.
    expect(says(await whole(await unsigned())).line).toBe(CODE_STATUS['unsigned-after-joined'].line);
});

test('the same words signed again are the same copy', async () => {
    const signer = await newSigner();
    const joined = createJoinedEvents(fakeStorage());
    joined.join(await make(signer, { t: 32000000 }), null, BEFORE);
    expect(codeStatus(await make(signer, { t: 32000001 }), joined.list(BEFORE)).code).toBe('same-event');
});

test('the event\'s key under another name', async () => {
    const signer = await newSigner('Big March');
    const joined = createJoinedEvents(fakeStorage());
    const real = await make(signer);
    joined.join(real, BADGE, BEFORE);
    const other = await make(signer, { n: 'Small March', r: 5 });
    const says = (opened) => codeStatus(opened, joined.list(BEFORE));
    expect(says(other)).toMatchObject({ code: 'other-name', needsSecondTap: true,
        line: 'Made with your event\'s key, but it calls itself something else.', facts: { name: 'Small March', joined: { key: signer.key, badge: BADGE } } });
    // Seeing it, going live with it or its badge leave the joined event as it was.
    joined.noteSeen(other, BEFORE);
    joined.setBadge(other, [9, 9, 9, 9], BEFORE);
    expect(joined.join(other, [9, 9, 9, 9], BEFORE)).toBe(true);
    expect(says(other).code).toBe('other-name');
    expect(says(real)).toMatchObject({ code: 'same-event', facts: { joined: { badge: BADGE } } });
    // Only the explicit switch takes the other name.
    expect(joined.switchTo(other, says(other).facts.joined.key, [4, 5, 6, 7], BEFORE)).toBe(true);
    expect(says(other)).toMatchObject({ code: 'same-event', facts: { joined: { badge: [4, 5, 6, 7] } } });
    expect(says(real).code).toBe('other-name');
    expect(joined.list(BEFORE)).toHaveLength(1);
});

test('no more than 60 scripts are remembered for one event', async () => {
    const signer = await newSigner();
    const storage = fakeStorage();
    const joined = createJoinedEvents(storage);
    for (let i = 0; i < 62; i++) joined.join(await make(signer, { s: 'role' + (1000 + i) }), null, BEFORE);
    const ids = JSON.parse(storage.data.get(KEY))[0].scripts.map(s => s.id);
    expect(ids).toHaveLength(60);
    expect(ids[59]).toBe('role1061');
});
