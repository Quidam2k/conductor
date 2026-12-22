const { test, expect } = require('@playwright/test');
const { eventWithSteps, addStep, saveForm, row, openRow, recordInRow, offerTake, offerBatchTake, installTakes, takesOf } =
    require('./editor-helpers');

// What a draft holds after two tabs, a full phone or a closed tab.

const drafts = (page) => page.evaluate(async () => {
    if (state.editor.saving) await state.editor.saving.catch(() => {});
    return (await draftManager.listDrafts()).map(d => [d.title, d.actions.map(a => a.action)])
        .sort(([a], [b]) => a < b ? -1 : 1); // by title: "March" before "March (copy)"
});

/** Open the newest draft on the timeline step. */
async function openDraft(page) {
    await page.goto('/');
    await page.locator('.draft-load-btn').first().click();
    await page.click('#btn-ed-next1');
    await expect(page.locator('#screen-editor-timeline')).toHaveClass(/active/);
}

const fillStorage = (page) => page.evaluate(() => {
    draftManager.saveDraft = async () => { throw new DOMException('full', 'QuotaExceededError'); };
});

test('a tab left open does not wipe what another tab saved since', async ({ page, context }) => {
    await eventWithSteps(page, 'March', ['One']);
    await page.evaluate(() => updateEvent(state.editor, { eventName: 'Parade', scriptId: 'old-script', revision: 3 }));
    const other = await context.newPage();
    await openDraft(other);
    await addStep(other, 'Two');
    expect(await drafts(other)).toEqual([['March', ['One', 'Two']]]);

    await addStep(page, 'Mine'); // in the tab that still shows only "One"
    expect(await drafts(page)).toEqual([['March', ['One', 'Two']], ['March (copy)', ['One', 'Mine']]]);
    await expect(page.locator('#app-notice')).toContainText('March (copy)');

    const [first, copy] = await page.evaluate(async () => (await draftManager.listDrafts())
        .sort((a, b) => a.title.length - b.title.length));
    expect(copy.eventId).toBe(first.eventId); // still a script of the same event,
    expect([copy.scriptId, copy.revision]).toEqual([null, null]); // but not the same script
    expect([first.scriptId, first.revision]).toEqual(['old-script', 3]);

    await addStep(page, 'More');
    expect(await drafts(page)).toEqual([['March', ['One', 'Two']], ['March (copy)', ['One', 'Mine', 'More']]]);
});

test('saving a step on a full phone says so', async ({ page }) => {
    await eventWithSteps(page, 'Full', []);
    await fillStorage(page);
    await addStep(page, 'Kneel');
    await expect(page.locator('#app-notice')).toContainText('Storage full');
});

test('leaving Step 1 with the back gesture on a full phone says so', async ({ page }) => {
    await page.goto('/');
    await page.click('#btn-create');
    await page.fill('#ed-title', 'Full');
    await fillStorage(page);
    await page.goBack();
    await expect(page.locator('#screen-input')).toHaveClass(/active/);
    await expect(page.locator('#app-notice')).toContainText('Storage full');
});

// ── The form that is open ───────────────────────────────────────────────────

/** Start a new step and type its text, without pressing Save. */
async function typeStep(page, text) {
    await page.click('#btn-add-action');
    await page.fill('.ed-action-edit .ed-action-text', text);
}

for (const [way, leave] of [
    ['Next', (page) => page.click('#btn-ed-next2')],
    ['Back', (page) => page.click('#btn-ed-back1')],
    ['Add Action', (page) => page.click('#btn-add-action')],
    ['Save Draft', (page) => page.click('#btn-save-draft')],
    ['another row', (page) => row(page, 0).locator('.action-name').click()],
    ['the back gesture', (page) => page.goBack()],
    ['closing the page', (page) => page.evaluate(() => { window.dispatchEvent(new PageTransitionEvent('pagehide')); })],
]) {
    test(`a typed step nobody pressed Save on is kept: ${way}`, async ({ page }) => {
        await eventWithSteps(page, 'Open form', ['Bow']);
        await typeStep(page, 'Run');
        await leave(page);
        await expect.poll(() => drafts(page)).toEqual([['Open form', ['Bow', 'Run']]]);
    });
}

test('a step whose text was cleared holds Next up and says why', async ({ page }) => {
    await eventWithSteps(page, 'Open form', ['Bow']);
    await openRow(page, 0);
    await page.fill('.ed-action-edit .ed-action-text', '');
    await page.click('#btn-ed-next2');
    await expect(page.locator('#ed-timeline-error')).toHaveText('This step has no action text. Type it, or press Cancel.');
    await expect(page.locator('#screen-editor-timeline')).toHaveClass(/active/);
    await expect(page.locator('.ed-action-edit .ed-action-text')).toBeFocused();
});

test('editing a step keeps its cue when the pack is not on this phone', async ({ page }) => {
    await eventWithSteps(page, 'No pack', ['Bow']);
    await page.evaluate(() => Object.assign(state.editor.actions[0], { pack: 'voice-abcd', cue: 'bow', fallbackText: 'Bow' }));
    await openRow(page, 0);
    await expect(page.locator('.ed-pack-select option:checked')).toHaveText('Voice pack not on this phone (voice-abcd)');
    await page.fill('.ed-action-edit .ed-action-text', 'Bow deeply');
    await saveForm(page);
    expect(await page.evaluate(() => { const { action, pack, cue } = state.editor.actions[0]; return [action, pack, cue]; }))
        .toEqual(['Bow deeply', 'voice-abcd', 'bow']);
});

// ── Takes on their way into a step ──────────────────────────────────────────

test('"Use This Recording" and Save right after it still link the take', async ({ page }) => {
    await installTakes(page);
    await eventWithSteps(page, 'Takes', ['Bow']);
    await openRow(page, 0);
    await offerTake(page, 0, 40);
    await page.evaluate(() => {
        const form = document.querySelector('.ed-action-edit');
        form.querySelector('.ed-btn-use-recording').click();
        form.querySelector('.ed-btn-save').click();
    });
    await expect(page.locator('.ed-action-edit')).toHaveCount(0);
    expect(await takesOf(page)).toEqual([['Bow', 'bow', 40]]);
});

for (const [answer, button, level] of [['Use it', '#app-confirm-yes', 40], ['Throw it away', '#app-confirm-no', null]]) {
    test(`a take nobody used yet is asked about before another row opens: ${answer}`, async ({ page }) => {
        await installTakes(page);
        await eventWithSteps(page, 'Takes', ['Bow', 'Run']);
        await openRow(page, 0);
        await offerTake(page, 0, 40);
        await row(page, 1).locator('.ed-btn-edit').click();
        await expect(page.locator(button)).toHaveText(answer);
        await page.click(button);
        await expect(row(page, 1).locator('.ed-action-edit')).toBeVisible();
        expect((await takesOf(page))[0][2]).toBe(level);
    });
}

test('going back while being asked about a take does not go on to the review', async ({ page }) => {
    await installTakes(page);
    await eventWithSteps(page, 'Takes', ['Bow']);
    await openRow(page, 0);
    await offerTake(page, 0, 40);
    await page.click('#btn-ed-next2');
    await expect(page.locator('#app-confirm')).toBeVisible();
    await page.goBack();
    await expect(page.locator('#app-confirm')).toBeHidden();
    await page.waitForTimeout(300);
    await expect(page.locator('#screen-editor-info')).toHaveClass(/active/);
});

test('a double tap on "Use & Next" moves one cue on, and closing keeps the takes', async ({ page }) => {
    await installTakes(page);
    await eventWithSteps(page, 'Takes', ['One', 'Two', 'Three']);
    await openRow(page, 2);
    await recordInRow(page, 2, 10);
    await saveForm(page);
    await page.click('#btn-record-missing');
    await offerBatchTake(page, 40);
    await page.evaluate(() => { for (let i = 0; i < 2; i++) document.getElementById('btn-batch-use').click(); });
    await expect(page.locator('#batch-cue-text')).toHaveText('Two');
    await page.click('#btn-batch-close');
    expect(await page.evaluate(async () => {
        await state.editor.saving;
        return (await draftManager.listDrafts())[0].actions.map(a => a.cue || null);
    })).toEqual(['one', null, 'three']);
});

test('closing the page on Step 1 keeps the typing, and an unchanged draft is left alone', async ({ page }) => {
    await page.goto('/');
    await page.click('#btn-create');
    const closing = () => page.evaluate(() => { window.dispatchEvent(new PageTransitionEvent('pagehide')); });
    await closing();
    expect(await drafts(page)).toEqual([]);
    await page.fill('#ed-title', 'Typed');
    await closing();
    expect(await drafts(page)).toEqual([['Typed', []]]);
    const savedAt = () => page.evaluate(async () => (await draftManager.listDrafts())[0].lastModified);
    const first = await savedAt();
    await closing();
    await page.waitForTimeout(200);
    expect(await savedAt()).toBe(first);
});
