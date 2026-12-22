const { test, expect } = require('@playwright/test');
const { soon, sign, unsigned, several, encode, quiet, onScreen, openLink, hasStatus, join, newSigner } = require('./fixtures/check-helpers');

// "Check a Code": any text explained, nothing opened. And the ways into the
// app that were there before signing.

test.use({ serviceWorkers: 'block' });
test.beforeEach(({ page }) => quiet(page));

async function check(page, text) {
    if (!(await page.locator('#screen-check').evaluate(el => el.classList.contains('active')))) await page.click('#btn-check-code');
    await page.fill('#check-paste', text);
    await page.getByRole('button', { name: 'Check This Text' }).click();
}

const HOSTILE = {
    'markup': ['<img src=x onerror="window.__hit=1"><a href="https://evil.example/">tap</a>', /does not recognise/],
    'a direction character': ['https://example.com/\u202Egnp.exe', /web address/i],
    'a look-alike address': ['https://xn--pple-43d.com/login', /xn--pple-43d\.com/],
    'a user@host trick': ['https://bank.example@evil.example/', /evil\.example/],
    'a script address': ['javascript:window.__hit=1', /script|program/i],
    'a phone number': ['tel:+15035550100', /phone/i],
};
test('hostile texts are explained as text: no link, no markup, nothing opened', async ({ page }) => {
    const asked = [];
    await page.goto('/');
    page.on('request', r => asked.push(r.url()));
    for (const [what, [text, sentence]] of Object.entries(HOSTILE)) {
        await check(page, text);
        await expect(page.locator('#check-sentence'), what).toHaveText(sentence);
        await expect(page.locator('#check-sentence'), what).toBeFocused();
        expect(await page.locator('#check-result').evaluate(el => el.querySelectorAll('a, img, script, iframe').length), what).toBe(0);
        await expect(page.locator('#btn-check-show'), what).toBeHidden();
        const shown = await page.locator('#check-result').innerText();
        expect(shown, what).not.toMatch(/[\u202A-\u202E\u2066-\u2069]/);
    }
    await check(page, HOSTILE['a look-alike address'][0]);
    await expect(page.locator('#check-facts')).toContainText('uses letters from outside plain English');
    await check(page, HOSTILE.markup[0]);
    await expect(page.locator('#check-plain')).toHaveText(HOSTILE.markup[0]);
    expect(await page.evaluate(() => window.__hit)).toBeUndefined();
    expect(asked.filter(u => !u.startsWith(new URL(page.url()).origin))).toEqual([]);
    expect(await page.evaluate(() => state.event)).toBeNull();
    await expect(page.locator('meta[name="format-detection"]')).toHaveAttribute('content', /telephone=no/);
});

test('a scanned code is explained, not opened; "Show This Event" then opens it', async ({ page }) => {
    const { code } = await sign(await newSigner());
    await page.goto('/');
    await page.click('#btn-check-code');
    await onScreen(page, 'check');
    await page.click('#btn-check-scan');
    await expect(page.locator('#qr-scan-title')).toHaveText('Check a Code');
    await page.evaluate((c) => handleQRResult('https://other.example/page#' + c), code); // inside somebody else's address
    await expect(page.locator('#qr-overlay')).toBeHidden();
    await onScreen(page, 'check');
    await expect(page.locator('#check-sentence')).toContainText('other.example');
    expect(await page.evaluate(() => state.event)).toBeNull();
    await page.getByRole('button', { name: 'Show This Event' }).click();
    await onScreen(page, 'preview');
    await hasStatus(page, 'first-seen');

    // The normal scanner is back to opening what it reads
    await page.click('#btn-preview-back');
    await page.click('#btn-scan-qr');
    await expect(page.locator('#qr-scan-title')).toHaveText('Scan QR Code');
    await page.evaluate((c) => handleQRResult(c), unsigned());
    await onScreen(page, 'preview');
});

test('a locked code asks for its password only once it is to be shown', async ({ page }) => {
    await page.goto('/');
    const locked = await page.evaluate((t) => encodeTextEncrypted(t, 'long enough'), JSON.stringify(soon()));
    await check(page, locked);
    await expect(page.locator('#check-sentence')).toContainText('locked Conductor code');
    await expect(page.locator('#password-overlay')).toBeHidden();
    await page.click('#btn-check-show');
    await page.fill('#pwd-input', 'long enough');
    await page.click('#btn-pwd-unlock');
    await onScreen(page, 'preview');
    await hasStatus(page, 'unsigned-first');
});

test('leaving Check a Code leaves nothing on it', async ({ page }) => {
    await page.goto('/');
    await check(page, 'tel:+15035550100');
    await page.click('#btn-check-back');
    await page.click('#btn-check-code');
    await expect(page.locator('#check-result')).toBeHidden();
    await expect(page.locator('#check-paste')).toHaveValue('');
});

test('unsigned links and pasted text open as before: calm, no extra question, shared as before', async ({ page }) => {
    const body = soon({ title: 'Plain old event' });
    const plain = unsigned(body);
    const text = (() => {
        const d = new Date(Date.now() + 10 * 60000);
        return 'Title: Plain old event\nStart: ' + d.toISOString().slice(0, 19).replace('T', ' ') + '\nTimezone: UTC\n\n0:30 Freeze\n1:00 Unfreeze\n';
    })();
    for (const [what, input] of [['v1_ link', 'https://example.org/conductor/#' + plain], ['v1_ code', plain], ['no prefix', plain.slice(3)], ['JSON', JSON.stringify(body)], ['text', text]]) {
        await page.goto('/');
        await page.fill('#input-paste', input);
        await page.click('#btn-load');
        await onScreen(page, 'preview');
        await expect(page.locator('#preview-title'), what).toHaveText('Plain old event');
        await hasStatus(page, 'unsigned-first');
        await expect(page.locator('#code-status')).not.toHaveClass(/loud/);
        await expect(page.locator('#code-status .code-badge')).toHaveCount(0);
        expect(await page.evaluate(async () => (await getShareEncoded()) === encodeEvent(state.event)), what).toBe(true);
        await page.click('#btn-go-live');
        await expect(page.locator('#code-warning'), what).toBeHidden();
        await expect(page.locator('#preflight-overlay'), what).toBeVisible();
    }
    expect(await page.evaluate(() => localStorage.getItem('conductor-joined-events'))).toBeNull();
});

test('a signed code opens from every way in, and is passed on letter for letter', async ({ page }) => {
    const { code, text } = await sign(await newSigner());
    const ways = {
        link: (c) => page.evaluate((x) => { location.hash = x; }, c),
        paste: async (c) => { await page.fill('#input-paste', c); await page.click('#btn-load'); },
        json: async () => { await page.fill('#input-paste', text); await page.click('#btn-load'); },
        scan: (c) => page.evaluate((x) => handleQRResult(x), c),
        file: (c) => page.setInputFiles('#event-file-input', { name: 'event.txt', mimeType: 'text/plain', buffer: Buffer.from(c) }),
        beam: (c) => page.evaluate((x) => {
            const enc = createBeamEncoder(new TextEncoder().encode(x), { blockSize: 500, payloadType: 'event' });
            for (let i = 0; i < enc.k; i++) handleQRResult(enc.frameAt(i));
        }, c),
    };
    for (const [way, go] of Object.entries(ways)) {
        await page.goto('/');
        await onScreen(page, 'input');
        await go(code);
        await onScreen(page, 'preview');
        await expect(page.locator('#code-status'), way).toHaveAttribute('data-status', 'first-seen');
        expect(await page.evaluate(async () => originalText(decodeEvent(await getShareEncoded()))), way).toBe(text);
    }
});

test('the demo and an event made here say nothing about signing', async ({ page }) => {
    await join(page, (await sign(await newSigner())).code);
    await page.goto('/?demo');
    await onScreen(page, 'preview');
    await expect(page.locator('#code-status')).toBeHidden();
    await expect(page.locator('#preview-calls-itself')).toBeHidden();
    await openLink(page, (await sign(await newSigner())).code);
    await hasStatus(page, 'other-event');
    await page.evaluate(() => { state.event = structuredClone(state.event); renderPreview(); }); // the editor always builds a new object
    await expect(page.locator('#code-status')).toBeHidden();
});
