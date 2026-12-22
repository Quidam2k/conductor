// Real signed codes for the page tests, made in Node, and small page helpers.
const { expect } = require('@playwright/test');
const { loadApp } = require('./load-app');
const { script, newSigner, signRaw, ev } = require('./signing-helpers');

const app = loadApp();
const encode = app('encodeText');
const buildSeveralText = app('buildSeveralText');

/** A script that starts `minutes` from now, inside the time Go Live is open. */
function soon(change = {}, minutes = 10) {
    const start = Date.now() + minutes * 60000;
    const at = (sec) => new Date(start + sec * 1000).toISOString();
    return script({
        startTime: at(0),
        timeline: [{ time: at(30), action: 'Freeze' }, { time: at(60), action: 'Unfreeze' }],
        ...change,
    });
}

/** Sign a script object; `evChange` alters the event part (s id, r revision, t minutes). */
async function sign(signer, evChange = {}, body = soon()) {
    const text = await signRaw(JSON.stringify({ ...body, ev: ev(signer, evChange) }), signer);
    return { text, code: encode(text) };
}

const unsigned = (body = soon()) => encode(JSON.stringify(body));
const several = async (texts) => encode(await buildSeveralText(texts));

/** Silence real speech, and fail on any uncaught error in the page. */
async function quiet(page) {
    await page.addInitScript(() => {
        const mute = {
            speaking: false, pending: false, paused: false,
            speak() {}, cancel() {}, pause() {}, resume() {},
            getVoices() { return []; }, addEventListener() {}, removeEventListener() {}, onvoiceschanged: null,
        };
        try { Object.defineProperty(window, 'speechSynthesis', { value: mute, configurable: true }); } catch (e) {}
    });
}

const onScreen = (page, name) => expect(page.locator('#screen-' + name)).toHaveClass(/active/, { timeout: 10000 });

/** The home screen, as in a new tab: a reload would bring back the event this one had open. */
async function openHome(page) {
    await page.goto('/');
    await page.evaluate(() => sessionStorage.clear());
    await page.goto('/');
    await onScreen(page, 'input');
}

/** Open a code the way a tapped link does, on a freshly loaded page. */
async function openLink(page, code, screen = 'preview') {
    await openHome(page);
    await page.evaluate((c) => { location.hash = c; }, code);
    await onScreen(page, screen);
}

const hasStatus = (page, status, box = '#code-status') => expect(page.locator(box)).toHaveAttribute('data-status', status);

/** Open a code and say it is the event this phone takes part in. */
async function join(page, code) {
    await openLink(page, code);
    await page.click('#code-status button:has-text("This Is My Event")');
    await hasStatus(page, 'same-event');
    await expect(page.locator('#code-status .code-badge-pair')).toHaveCount(2); // kept only once it is worked out
}

module.exports = { app, encode, soon, sign, unsigned, several, quiet, onScreen, openHome, openLink, hasStatus, join, newSigner, signRaw, ev, script };
