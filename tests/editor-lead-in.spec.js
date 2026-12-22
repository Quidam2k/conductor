const { test, expect } = require('@playwright/test');
const { installTakes, recordInRow } = require('./editor-helpers');

// The editor's "Warning before each step" box and "Say only this".

async function fillStep1(page, words, alone) {
    await page.goto('/');
    await page.click('#btn-create');
    await page.fill('#ed-title', 'Hup');
    await page.fill('#ed-lead-in', words);
    if (alone) await page.check('#ed-lead-in-alone');
}

async function addStep(page) {
    await page.click('#btn-ed-next1');
    await page.click('#btn-add-action');
    await page.fill('.ed-action-text', 'Wave');
    await page.click('.ed-btn-save');
}

const built = (page) => page.evaluate(() => ({
    leadIn: state.event.leadIn,
    alone: state.event.leadInAlone,
    packs: state.event.timeline.map(a => a.pack),
    ownPack: packManager.getSyntheticPackId(),
}));

test('the warning goes into the event and is kept in the draft', async ({ page }) => {
    await fillStep1(page, 'Hup', false);
    await addStep(page);
    await page.click('#btn-ed-next2');
    await expect(page.locator('#screen-editor-review')).toHaveClass(/active/);
    expect(await built(page)).toMatchObject({ leadIn: 'Hup', alone: false, packs: [null] });

    await page.reload();
    await page.click('.draft-load-btn');
    await expect(page.locator('#ed-lead-in')).toHaveValue('Hup');
    await expect(page.locator('#ed-lead-in-alone')).not.toBeChecked();
});

test('the recording prompts show the warning words', async ({ page }) => {
    await fillStep1(page, 'Hup', true);
    await addStep(page);
    await expect(page.locator('#record-batch-lead')).toHaveText('“Hup”');
    await expect(page.locator('#record-batch-glue')).toHaveText('Each heads-up is just the lead.');
    await expect(page.locator('.ed-prep-lead-card .ed-recording-hint').first()).toContainText('Say “Hup”');
    await page.click('#btn-record-batch');
    await expect(page.locator('#batch-cue-text')).toHaveText('Hup');
});

test('"Say only this" uses a recorded lead-in for steps with no recording', async ({ page }) => {
    await fillStep1(page, 'Hup', true);
    await page.evaluate(async () => {
        const ctx = new OfflineAudioContext(1, 2400, 24000);
        await packManager.saveSyntheticCue('prep-lead', ctx.createBuffer(1, 2400, 24000),
            { overwrite: true, leadIn: 'Hup' });
    });
    await addStep(page);
    await page.click('#btn-ed-next2');
    await expect(page.locator('#screen-editor-review')).toHaveClass(/active/);
    const r = await built(page);
    expect(r).toMatchObject({ alone: true, packs: [r.ownPack] });
    // The others need the voice pack, so it is offered for sharing
    await expect(page.locator('#ed-voice-share-card')).toBeVisible();
});

test('a lead-in recorded for other words says so, is not used, and can be recorded again', async ({ page }) => {
    await installTakes(page);
    await fillStep1(page, 'Hup', true);
    await page.evaluate(async () => {
        localStorage.setItem('conductor-voice-copy-offered', '1');
        const ctx = new OfflineAudioContext(1, 2400, 24000);
        await packManager.saveSyntheticCue('prep-lead', ctx.createBuffer(1, 2400, 24000), { overwrite: true });
    });
    await addStep(page);
    const lead = page.locator('.ed-prep-lead-card .ed-recording-section');
    const hint = lead.locator('.ed-recording-state-recorded .ed-recording-hint');
    await expect(hint).toHaveText('Recorded for: “Get ready to”. This event says “Hup”, '
        + 'so the robot voice says it until you record it again.');
    await page.click('#btn-ed-next2');
    await expect(page.locator('#screen-editor-review')).toHaveClass(/active/);
    expect(await built(page)).toMatchObject({ alone: true, packs: [null] });

    await page.click('#btn-ed-back2');
    await lead.locator('.ed-recording-state-recorded .ed-btn-rerecord').click();
    await recordInRow(page, -1, 30);
    await expect(hint).toHaveText('Play checks the saved prep lead on this device.');
    expect(await page.evaluate(() => packManager.getOwnLeadWords())).toBe('Hup');
});
