// Every state of the pages about codes, and how to reach it on a fresh phone.
const { expect } = require('@playwright/test');
const { soon, sign: signAt, unsigned, several, encode, openLink, join, newSigner } = require('./check-helpers');

const LONG = 'Averyveryverylongeventnamewithoutasinglespaceinitthatkeepsgoingforeverandeverok'; // nearly the longest name allowed
const badgesReady = (page) => expect(page.getByText('Working out the badge...')).toHaveCount(0, { timeout: 20000 });

/** Signed the day before, as a real one would be: `t` counts minutes. */
const YESTERDAY = Math.floor(Date.now() / 60000) - 26 * 60;
const sign = (signer, evChange, body) => signAt(signer, { t: YESTERDAY, ...evChange }, body);

/** Every page state worth looking at: how to get there on a fresh phone. */
const STATES = {
    'first-seen': async (page, mine) => openLink(page, (await sign(mine)).code),
    'same-event': async (page, mine) => join(page, (await sign(mine)).code),
    'other-event': async (page, mine) => {
        await join(page, (await sign(mine)).code);
        await openLink(page, (await sign(await newSigner(mine.name))).code);
    },
    'other-name': async (page, mine) => {
        await join(page, (await sign(mine)).code);
        await openLink(page, (await sign({ ...mine, name: 'Another name' })).code);
    },
    'unsigned-first': (page) => openLink(page, unsigned()),
    'unsigned-after-joined': async (page, mine) => {
        await join(page, (await sign(mine)).code);
        await openLink(page, unsigned());
    },
    'changed': async (page, mine) => openLink(page, encode((await sign(mine)).text.replace('Unfreeze', 'Run'))),
    'uncheckable': async (page, mine) => {
        await page.addInitScript(() => Object.defineProperty(Crypto.prototype, 'subtle', { get: () => undefined }));
        await openLink(page, (await sign(mine)).code);
    },
    'older-copy': async (page, mine) => {
        await join(page, (await sign(mine, { r: 2 })).code);
        await openLink(page, (await sign(mine, { r: 1 })).code);
    },
    'same-revision-different-text': async (page, mine) => {
        await join(page, (await sign(mine)).code);
        await openLink(page, (await sign(mine, { t: YESTERDAY + 90 }, soon({ title: 'Changed' }))).code);
    },
    'whole-event': async (page, mine) => openLink(page, await several([
        (await sign(mine, { s: 'north234' }, soon({ title: 'North side' }))).text, (await sign(mine, { s: 'south234' }, soon({ title: LONG }))).text]), 'whole'),
    'whole-event-mixed': async (page, mine) => {
        await join(page, (await sign(mine)).code);
        await openLink(page, await several([(await sign(mine)).text, (await sign(await newSigner(mine.name))).text]), 'whole');
    },
    'go-live-question': async (page, mine) => {
        await STATES['other-event'](page, mine);
        await page.click('#btn-go-live');
        await expect(page.locator('#code-warning')).toBeVisible();
    },
    'check-a-code': async (page) => {
        await page.goto('/');
        await page.click('#btn-check-code');
        await page.fill('#check-paste', 'https://' + LONG.toLowerCase().slice(0, 60) + '.xn--pple-43d.com/' + 'a'.repeat(300));
        await page.click('#btn-check-paste');
    },
};

module.exports = { STATES, LONG, badgesReady };
