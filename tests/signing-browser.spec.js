const { test, expect } = require('@playwright/test');

// The same signing code in real browsers: their own WebCrypto, IndexedDB and
// localStorage. The logic itself is tested in the other signing*.spec.js files.

test.use({ serviceWorkers: 'block' });

test.beforeEach(async ({ page }) => {
    await page.goto('/test-encoder.html'); // loads pako, models.js and eventEncoder.js
    // Function declarations and top-level consts, so already-loaded is an error.
    if (await page.evaluate(() => typeof openCode === 'undefined')) await page.addScriptTag({ url: '/js/eventSigning.js' });
    if (await page.evaluate(() => typeof BADGE_NOUNS === 'undefined')) await page.addScriptTag({ url: '/js/badgeWords.js' });
});

const EVENT = {
    title: 'Freeze', startTime: '2031-01-01T12:00:00.000Z', timezone: 'UTC',
    timeline: [{ time: '2031-01-01T12:00:00.000Z', action: 'Freeze' }],
};

test('make a key, sign, share, open, lose the key', async ({ page }) => {
    const r = await page.evaluate(async (event) => {
        const text = JSON.stringify(event);
        const keys = createEventKeys();
        const { key } = await keys.create('Big March');
        const sealed = await keys.seal(key, text);
        await keys.close();
        const again = await createEventKeys().seal(key, text, { scriptId: sealed.scriptId });
        const opened = await openCode(originalText(decodeEvent(encodeText(sealed.text))));
        const tampered = await openCode(sealed.text.replace('Freeze', 'Frozen'));
        const file = await keys.exportLocked(key);
        await keys.remove(key);
        const gone = await keys.get(key);
        const back = await keys.importLocked(file.text, file.passphrase);
        await keys.close();
        const deleted = await new Promise(resolve => {
            const req = indexedDB.deleteDatabase(EVENT_KEY_DB_NAME);
            req.onsuccess = () => resolve('deleted');
            req.onblocked = () => resolve('blocked');
        });
        return { same: again.text === sealed.text, state: opened.state, tampered: tampered.state, gone, back: back.key === key, deleted };
    }, EVENT);
    expect(r).toEqual({ same: true, state: 'signed', tampered: 'changed', gone: null, back: true, deleted: 'deleted' });
});

test('two tabs signing at once never share a number', async ({ page, context }) => {
    const other = await context.newPage();
    await other.goto('/test-encoder.html');
    if (await other.evaluate(() => typeof openCode === 'undefined')) await other.addScriptTag({ url: '/js/eventSigning.js' });
    const key = await page.evaluate(async () => (await createEventKeys().create('Big March')).key);
    const sealMany = ([key, event, name]) => {
        const keys = createEventKeys();
        return Promise.all(Array.from({ length: 5 }, (_, i) =>
            keys.seal(key, JSON.stringify({ ...event, title: name + i }), { scriptId: 'abcd2345' }).then(s => s.revision)));
    };
    const all = (await Promise.all([page.evaluate(sealMany, [key, EVENT, 'North ']), other.evaluate(sealMany, [key, EVENT, 'South '])])).flat();
    expect(all.sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
});

test('names are judged the same in every browser', async ({ page }) => {
    const problems = await page.evaluate(() => ['Big March', '\u{1F468}\u200D\u{1F469}\u200D\u{1F467} walk', '\u2764\uFE0F', '\u3164', 'Big\u00ADMarch', 'Big\u200CMarch', ' ']
        .map(n => eventNameProblem(n) !== null));
    expect(problems).toEqual([false, false, false, true, true, true, true]);
});

test('a key that is not a point on the curve is refused, not an error', async ({ page }) => {
    const state = await page.evaluate(async (event) => {
        const pair = await crypto.subtle.generateKey(SIGN_KEY_TYPE, true, ['sign', 'verify']);
        const raw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
        raw[64] ^= 1;
        const signer = { key: toCodeText(raw), name: 'E', privateKey: pair.privateKey };
        const body = bodyToSign(JSON.stringify(event), signer, { scriptId: 'abcd2345', revision: 1, signedMinutes: 1 });
        const sig = await crypto.subtle.sign(SIGN_METHOD, pair.privateKey, new TextEncoder().encode(body));
        return (await openCode(joinSigned(body, toCodeText(new Uint8Array(sig))))).state;
    }, EVENT);
    expect(state).toBe('changed');
});

test('the badge is the same in every browser', async ({ page }) => {
    const numbers = await page.evaluate(async () => (await getBadge('Big March',
        // The curve's own base point: a fixed, valid key.
        'BGsX0fLhLEJH-Lzm5WOkQPJ3A32BLeszoPShOUXYmMKWT-NC4v4af5uO5-tKfA-eFivOM1drMV7Oy7ZAaDe_UfU')).numbers);
    expect(numbers).toEqual([736, 347, 697, 23]); // worked out separately with Node's own pbkdf2
});

test('a joined event is kept, without its name', async ({ page }) => {
    const code = await page.evaluate(async (event) => {
        const keys = createEventKeys();
        const { key } = await keys.create('Big March');
        const opened = await openCode((await keys.seal(key, JSON.stringify(event))).text);
        createJoinedEvents().join(opened);
        return codeStatus(opened, createJoinedEvents().list()).code + ' ' + key;
    }, EVENT);
    expect(code).toMatch(/^same-event /);
    const stored = await page.evaluate(() => localStorage.getItem('conductor-joined-events'));
    expect(stored).toContain(code.split(' ')[1]);
    expect(stored).not.toContain('Big March');
});

test('a scanned code is explained the same in every browser', async ({ page }) => {
    if (await page.evaluate(() => typeof explainCode === 'undefined')) await page.addScriptTag({ url: '/js/codeExplain.js' });
    const kinds = await page.evaluate(() => ['bit.ly/3xyz', 'java\tscript:alert(1)', 'https://evil.com/#v1_AAAA', 'sgnl://linkdevice?uuid=a', 'https://xn--pple-43d.com/', 'hello', 'https://' + 'a.'.repeat(40000) + 'com']
        .map(t => explainCode(t).kind));
    expect(kinds).toEqual(['web', 'script', 'conductor', 'account-link', 'web', 'text', 'text']);
    const mail = await page.evaluate(() => explainCode('mailto:%E2%80%AEa@x.example?bcc=b@x.example'));
    expect(mail.sentence).toBe('Your phone would start an email to “a@x.example”, with a copy to someone else.');
    expect(mail.facts.map(f => f.label)).toEqual(['Invisible characters', 'To', 'Hidden copy to']);
});
