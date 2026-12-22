const { test, expect } = require('@playwright/test');
const { eventWithSteps, saveForm, row, openRow, recordInRow, offerBatchTake, installTakes, takesOf } =
    require('./editor-helpers');

// Which recording a step plays, and what may replace it.

test.beforeEach(({ page }) => installTakes(page));

/** One recorded step, duplicated and given other words. Rows end up 0 and 1. */
async function recordedThenRenamedCopy(page) {
    await eventWithSteps(page, 'Takes', ['Wave left']);
    await openRow(page, 0);
    await recordInRow(page, 0, 10);
    await saveForm(page);
    await row(page, 0).locator('.ed-btn-duplicate').click();
    await page.fill('.ed-action-edit .ed-action-text', 'Wave right');
    await saveForm(page);
}

test('recording a renamed copy leaves the first step its own take', async ({ page }) => {
    await recordedThenRenamedCopy(page);
    await openRow(page, 1);
    await recordInRow(page, 1, 60);
    expect(await takesOf(page)).toEqual([['Wave left', 'wave-left', 10], ['Wave right', 'wave-right', 60]]);
});

test('words typed but not saved yet already count as other words', async ({ page }) => {
    await eventWithSteps(page, 'Takes', ['Wave left']);
    await openRow(page, 0);
    await recordInRow(page, 0, 10);
    await saveForm(page);
    await row(page, 0).locator('.ed-btn-duplicate').click();
    await page.fill('.ed-action-edit .ed-action-text', 'Wave right');
    await recordInRow(page, 1, 60);
    await saveForm(page);
    expect(await takesOf(page)).toEqual([['Wave left', 'wave-left', 10], ['Wave right', 'wave-right', 60]]);
    await expect(row(page, 1).locator('.ed-stale-take')).toHaveCount(0);
});

test('recording everything keeps one take per wording', async ({ page }) => {
    await recordedThenRenamedCopy(page);
    await page.click('#btn-record-batch');
    for (const [prompt, level] of [['Get ready to…', 5], ['Wave left', 20], ['Wave right', 60]]) {
        await expect(page.locator('#batch-cue-text')).toHaveText(prompt);
        await offerBatchTake(page, level);
        await page.click('#btn-batch-use');
    }
    await expect(page.locator('#batch-complete-buttons')).toBeVisible();
    expect((await takesOf(page)).map(([text, , level]) => [text, level])).toEqual([['Wave left', 20], ['Wave right', 60]]);
});

test('ticking "fresh take" counts before the step is saved', async ({ page }) => {
    await eventWithSteps(page, 'Takes', ['Freeze', 'Freeze']);
    await openRow(page, 0);
    await recordInRow(page, 0, 10);
    await saveForm(page);
    await openRow(page, 1);
    await page.selectOption('.ed-action-edit .ed-pack-select', await page.evaluate(() => packManager.getSyntheticPackId()));
    await page.selectOption('.ed-action-edit .ed-cue-select', 'freeze');
    await saveForm(page);
    await openRow(page, 1);
    await page.check('.ed-action-edit .ed-freshtake-check');
    await recordInRow(page, 1, 60);
    await saveForm(page);
    expect(await takesOf(page)).toEqual([['Freeze', 'freeze', 10], ['Freeze', 'freeze-2', 60]]);
});

test('recording in a copied script leaves the first script its take', async ({ page }) => {
    await eventWithSteps(page, 'First', ['Freeze']);
    await openRow(page, 0);
    await recordInRow(page, 0, 10);
    await saveForm(page);
    await page.evaluate(async () => {
        await state.editor.saving;
        const [first] = await draftManager.listDrafts();
        await copyDraft(first.id);
        const copy = (await draftManager.listDrafts()).find(d => d.id !== first.id);
        await loadDraft(copy.id);
    });
    await page.click('#btn-ed-next1');
    await openRow(page, 0);
    await recordInRow(page, 0, 60);
    expect(await takesOf(page)).toEqual([['Freeze', 'freeze-2', 60]]);
    await page.evaluate(async () => {
        await state.editor.saving;
        await loadDraft((await draftManager.listDrafts()).find(d => d.title === 'First').id);
    });
    expect(await takesOf(page)).toEqual([['Freeze', 'freeze', 10]]);
});

test('a renamed recorded step says its new words where the recording is missing', async ({ page }) => {
    await recordedThenRenamedCopy(page);
    await expect(row(page, 0).locator('.ed-stale-take')).toHaveCount(0);
    await expect(row(page, 1).locator('.ed-stale-take')).toContainText('Your recording may still say the old words.');
    await page.click('#btn-ed-next2');
    await expect(page.locator('#screen-editor-review')).toHaveClass(/active/);
    const said = await page.evaluate(() => {
        const { timeline } = decodeEvent(encodeEvent(state.event));
        return { fallback: timeline[1].fallbackText, inCode: eventToText(state.event).includes('recordedFor') };
    });
    expect(said).toEqual({ fallback: 'Wave right', inCode: false });
});

test('"Record again" opens the renamed step ready to record, and the note goes', async ({ page }) => {
    await recordedThenRenamedCopy(page);
    await row(page, 1).locator('.ed-btn-record-again').click();
    await expect(row(page, 1).locator('.ed-btn-record')).toBeFocused();
    await recordInRow(page, 1, 60);
    await saveForm(page);
    await expect(page.locator('.ed-stale-take')).toHaveCount(0);
});

test('fallback words set apart from the step are kept when it is renamed', async ({ page }) => {
    await eventWithSteps(page, 'Takes', ['Wave left']);
    await openRow(page, 0);
    await recordInRow(page, 0, 10);
    await page.fill('.ed-action-edit .ed-fallback-text', 'Left arm up');
    await saveForm(page);
    await openRow(page, 0);
    await page.fill('.ed-action-edit .ed-action-text', 'Wave right');
    await saveForm(page);
    expect(await page.evaluate(() => state.editor.actions[0].fallbackText)).toBe('Left arm up');
});
