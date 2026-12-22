const { test, expect } = require('@playwright/test');
const { eventWithSteps, addStep } = require('./editor-helpers');

// What a draft holds after two tabs, a full phone or a closed tab.

const drafts = (page) => page.evaluate(async () => {
    if (state.editor.saving) await state.editor.saving.catch(() => {});
    return (await draftManager.listDrafts()).map(d => [d.title, d.actions.map(a => a.action)]).sort();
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
