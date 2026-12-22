const { test, expect } = require('@playwright/test');

// An organizer's typed text, deleted rows and recordings must end up where the
// app says they do.
//
async function openNewEvent(page) {
    await page.goto('/');
    await page.click('#btn-create');
    await expect(page.locator('#screen-editor-info')).toHaveClass(/active/);
}

const draftTitles = (page) => page.evaluate(async () => (await draftManager.listDrafts()).map(d => d.title));

async function addSavedAction(page, text) {
    await page.click('#btn-add-action');
    const form = page.locator('.ed-action-edit').last();
    await form.locator('.ed-action-text').fill(text);
    await form.locator('.ed-btn-save').click();
    await expect(page.locator('.ed-action-edit')).toHaveCount(0);
}

test('Cancel then Leave keeps the Step 1 text in Drafts', async ({ page }) => {
    await openNewEvent(page);
    await page.fill('#ed-title', 'Kept on leave');
    await page.click('#btn-ed-cancel');
    await page.click('#app-confirm-yes');
    await expect.poll(() => draftTitles(page)).toEqual(['Kept on leave']);
});

test('Cancel then Stay writes no draft', async ({ page }) => {
    await openNewEvent(page);
    await page.fill('#ed-title', 'Still typing');
    await page.click('#btn-ed-cancel');
    await page.click('#app-confirm-no');
    await expect(page.locator('#screen-editor-info')).toHaveClass(/active/);
    expect(await draftTitles(page)).toEqual([]);
});

test('Back from Step 1 keeps the text in Drafts', async ({ page }) => {
    await openNewEvent(page);
    await page.fill('#ed-title', 'Kept on back');
    await page.goBack();
    await expect.poll(() => draftTitles(page)).toEqual(['Kept on back']);
});

test('leaving with both Step 1 boxes empty writes no draft', async ({ page }) => {
    await openNewEvent(page);
    await page.click('#btn-ed-cancel');
    await expect(page.locator('#screen-input')).toHaveClass(/active/);
    expect(await draftTitles(page)).toEqual([]);
});

test('a deleted timeline row stays deleted in the draft', async ({ page }) => {
    await openNewEvent(page);
    await page.fill('#ed-title', 'Two rows');
    await page.click('#btn-ed-next1');
    await addSavedAction(page, 'First row');
    await addSavedAction(page, 'Second row');
    await page.click('#btn-save-draft');
    await page.locator('.ed-action-card').nth(1).locator('.ed-btn-delete').click();
    await expect.poll(() => page.evaluate(async () =>
        (await draftManager.listDrafts())[0].actions.map(a => a.action))).toEqual(['First row']);
});

// ── My Voice ────────────────────────────────────────────────────────────────
// saveSyntheticCue(id, buffer, { overwrite }) resolves to
// { manifest, cueId }, where cueId is the id the recording was stored under.

/** Save each [id, options] through its own manager, as after a reload. */
function saveCues(page, saves, together = false) {
    return page.evaluate(async ({ saves, together }) => {
        const ctx = new OfflineAudioContext(1, 2400, 24000);
        const save = async ([id, options]) =>
            (await createResourcePackManager().saveSyntheticCue(id, ctx.createBuffer(1, 2400, 24000), options)).cueId;
        const ids = [];
        if (together) ids.push(...await Promise.all(saves.map(save)));
        else for (const s of saves) ids.push(await save(s));
        const packId = createResourcePackManager().getSyntheticPackId();
        const pack = (await createResourcePackManager().listPacks()).find(p => p.id === packId);
        return { ids, stored: Object.keys(pack.cues).sort() };
    }, { saves, together });
}

test('a new recording never replaces an existing cue', async ({ page }) => {
    await page.goto('/');
    const r = await saveCues(page, [['hold'], ['hold'], ['hold']]);
    expect(r).toEqual({ ids: ['hold', 'hold-2', 'hold-3'], stored: ['hold', 'hold-2', 'hold-3'] });
});

test('re-recording with overwrite keeps the same id', async ({ page }) => {
    await page.goto('/');
    const r = await saveCues(page, [['hold'], ['hold', { overwrite: true }]]);
    expect(r).toEqual({ ids: ['hold', 'hold'], stored: ['hold'] });
});

test('an ordinary cue cannot take the prep lead id', async ({ page }) => {
    await page.goto('/');
    const r = await saveCues(page, [['prep-lead']]);
    expect(r.ids).toEqual(['prep-lead-2']);
});

test('overlapping saves keep both cues', async ({ page }) => {
    await page.goto('/');
    const r = await saveCues(page, [['left'], ['right']], true);
    expect(r.stored).toEqual(['left', 'right']);
});

test('deleting My Voice says how many recordings will be erased', async ({ page }) => {
    await page.goto('/');
    await saveCues(page, [['one'], ['two']]);
    await page.click('#btn-manage-packs');
    await page.click('.pack-delete');
    await expect(page.locator('#app-confirm-msg')).toContainText('2 recorded cues');
    await page.click('#app-confirm-yes');
    await expect(page.locator('.pack-delete')).toHaveCount(0);
});

test('Step 1 settings are kept too when leaving', async ({ page }) => {
    await openNewEvent(page);
    await page.fill('#ed-title', 'With settings');
    await page.selectOption('#ed-default-mode', 'clip');
    await page.click('#ed-repeat-toggle');
    await page.click('#ed-repeat-mode-count');
    await page.fill('#ed-repeat-count', '5');
    await page.goBack();
    await expect.poll(() => page.evaluate(async () => (await draftManager.listDrafts())
        .map(d => [d.defaultMode, d.repeatCount]))).toEqual([['clip', 5]]);
});

test('a fresh take never replaces the cue another row shares with it', async ({ page }) => {
    await page.goto('/');
    await saveCues(page, [['freeze']]);
    const r = await page.evaluate(async () => {
        const ctx = new OfflineAudioContext(1, 2400, 24000);
        const pack = packManager.getSyntheticPackId();
        const row = { action: 'Freeze', pack, cue: 'freeze', freshTake: true };
        await saveTake(row, ctx.createBuffer(1, 2400, 24000));
        return { cue: row.cue, stored: await packManager.getSyntheticCueCount() };
    });
    expect(r).toEqual({ cue: 'freeze-2', stored: 2 });
});

test('lines with no Latin letters do not share a cue id', async ({ page }) => {
    await page.goto('/');
    const ids = await page.evaluate(() => [packManager.generateCueId('止まれ'), packManager.generateCueId('進め')]);
    expect(ids[0]).toMatch(/^cue-[a-z0-9]+$/);
    expect(ids[0]).not.toBe(ids[1]);
});
