// Shared by the events-*.spec.js files: making, sharing and opening scripts.
const { expect } = require('@playwright/test');

/** Catch what goes to the clipboard and the share sheet, and mute speech. */
async function catchShares(page) {
    await page.addInitScript(() => {
        if (window.speechSynthesis) {
            const mute = {
                speaking: false, pending: false, paused: false,
                speak() {}, cancel() {}, pause() {}, resume() {}, getVoices() { return []; },
                addEventListener() {}, removeEventListener() {}, onvoiceschanged: null,
            };
            try { Object.defineProperty(window, 'speechSynthesis', { value: mute, configurable: true }); } catch (e) {}
        }
        window.__clips = [];
        window.__shares = [];
        const share = async (data) => {
            const files = [];
            for (const f of data.files || []) files.push({ name: f.name, body: await f.text() });
            window.__shares.push({ title: data.title, text: data.text, url: data.url, files });
        };
        Object.defineProperty(navigator, 'share', { value: share, configurable: true });
        Object.defineProperty(navigator, 'canShare', { value: () => true, configurable: true });
        Object.defineProperty(navigator, 'clipboard', {
            value: { writeText: async (t) => { window.__clips.push(t); } }, configurable: true,
        });
    });
}

const onScreen = (page, id) => expect(page.locator('#' + id)).toHaveClass(/active/, { timeout: 10000 });

/** Local date and time for a datetime box, `minutes` from now. */
function localTime(minutes) {
    const d = new Date(Date.now() + minutes * 60000);
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

/** From Step 1 (already open) to the review step. */
async function finishScript(page, { title, description, minutes, steps = ['Wave', 'Freeze'] }) {
    await page.fill('#ed-title', title);
    if (description !== undefined) await page.fill('#ed-description', description);
    if (minutes !== undefined) await page.fill('#ed-datetime', localTime(minutes));
    await page.click('#btn-ed-next1');
    await onScreen(page, 'screen-editor-timeline');
    for (let i = 0; i < steps.length; i++) {
        await page.click('#btn-add-action');
        await page.locator('.ed-offset-sec').fill(String(i * 5));
        await page.locator('.ed-action-text').fill(steps[i]);
        await page.locator('.ed-btn-save').click();
    }
    await page.click('#btn-ed-next2');
    await onScreen(page, 'screen-editor-review');
}

async function newScript(page, fields) {
    await page.click('#btn-create');
    await onScreen(page, 'screen-editor-info');
    await finishScript(page, fields);
}

/** The current draft from Step 1 to the review step, unchanged. */
async function nextToReview(page) {
    await page.click('#btn-ed-next1');
    await onScreen(page, 'screen-editor-timeline');
    await page.click('#btn-ed-next2');
    await onScreen(page, 'screen-editor-review');
}

/** Press "Copy Event Code" and return the code it put on the clipboard. */
async function copyCode(page) {
    const before = await page.evaluate(() => window.__clips.length);
    await page.click('#btn-copy-code');
    await expect.poll(() => page.evaluate(() => window.__clips.length), { timeout: 10000 }).toBe(before + 1);
    return page.evaluate(() => window.__clips[window.__clips.length - 1]);
}

/** What openCode says about a share code, less the bulky parts. */
function openShared(page, code, password = null) {
    return page.evaluate(async ({ code, password }) => {
        const decoded = password ? await decodeEventEncrypted(code, password) : decodeEvent(code);
        const brief = (s) => ({
            state: s.state, key: s.key, name: s.name, scriptId: s.scriptId, revision: s.revision, text: s.text,
            title: s.event && s.event.title, start: s.event && s.event.startTime, description: s.event && s.event.description,
            steps: s.event && s.event.timeline.map(a => a.action),
        });
        const opened = await openCode(originalText(decoded));
        return { kind: opened.kind, ...brief(opened), scripts: (opened.scripts || []).map(brief) };
    }, { code, password });
}

/** The review step's box; the share overlay has one of its own. */
const unsignedBox = (page) => page.locator('#review-event').getByLabel('Share unsigned');

const keysHere = (page) => page.evaluate(() => eventKeys.list());
const draftsHere = (page) => page.evaluate(() => draftManager.listDrafts());

/** Back on the home screen with the list drawn. */
async function goHome(page) {
    await page.goto('/');
    await onScreen(page, 'screen-input');
}

async function openDraft(page, title) {
    await page.locator('.draft-card', { hasText: title }).locator('.draft-load-btn').click();
    await onScreen(page, 'screen-editor-info');
}

/** An event of three scripts, the last one on the review step. */
async function threeScripts(page) {
    await newScript(page, { title: 'Red role', description: 'Meet at the fountain', minutes: 90, steps: ['Red one', 'Red two'] });
    for (const color of ['Blue', 'Green']) {
        await page.click('#btn-add-script');
        await onScreen(page, 'screen-editor-info');
        await finishScript(page, { title: color + ' role', steps: [color + ' one', color + ' two', color + ' three'] });
    }
}

module.exports = {
    catchShares, onScreen, localTime, finishScript, newScript, nextToReview, copyCode, openShared, unsignedBox,
    keysHere, draftsHere, goHome, openDraft, threeScripts,
};
