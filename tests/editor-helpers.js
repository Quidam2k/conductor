const { expect } = require('@playwright/test');

// Steps shared by the editor specs. A take is a steady tone at one level, so a
// stored recording shows whose voice it holds without anyone listening.

/** Create an event and add these steps, each saved. Ends on the timeline step. */
async function eventWithSteps(page, title, steps) {
    await page.goto('/');
    await page.evaluate(() => localStorage.setItem('conductor-voice-copy-offered', '1'));
    await page.click('#btn-create');
    await page.fill('#ed-title', title);
    await page.click('#btn-ed-next1');
    for (const step of steps) await addStep(page, step);
}

async function addStep(page, text) {
    await page.click('#btn-add-action');
    await page.fill('.ed-action-edit .ed-action-text', text);
    await saveForm(page);
}

async function saveForm(page) {
    await page.click('.ed-action-edit .ed-btn-save');
    await expect(page.locator('.ed-action-edit')).toHaveCount(0);
}

const row = (page, index) => page.locator('.ed-action-card').nth(index);

async function openRow(page, index) {
    await row(page, index).locator('.ed-btn-edit').click();
    await expect(row(page, index).locator('.ed-action-edit')).toBeVisible();
}

/** A finished recording waiting for "Use" in the open row (-1: the prep lead). */
async function offerTake(page, index, level) {
    await page.evaluate(({ index, level }) => {
        const kind = index < 0 ? 'prep-lead' : 'main';
        const section = document.querySelector(
            `.ed-recording-section[data-action-index="${index}"][data-cue-kind="${kind}"]`);
        const blob = testTake(level);
        getActionRecorderState(index, kind).blob = blob;
        showRecordingPreview(section, blob);
        updateRecordingSectionState(section, 'preview');
    }, { index, level });
}

/** Record in the open row and press "Use This Recording". */
async function recordInRow(page, index, level) {
    await offerTake(page, index, level);
    const section = page.locator(`.ed-recording-section[data-action-index="${index}"]`);
    await section.locator('.ed-btn-use-recording').click();
    await expect(section).toHaveClass(/recorded/);
}

/** Put a take in the "Record everything" screen, ready for "Use & Next". */
async function offerBatchTake(page, level) {
    await page.evaluate((level) => {
        _batchRecorderState.blob = testTake(level);
        document.getElementById('batch-action-buttons').style.display = 'flex';
    }, level);
}

/** Before any page opens: testTake(level) makes the blob of one take. */
async function installTakes(page) {
    await page.addInitScript(() => {
        window.testTake = (level) => {
            const buffer = new OfflineAudioContext(1, 12000, 24000).createBuffer(1, 12000, 24000);
            buffer.getChannelData(0).fill(level / 100);
            return new Blob([encodeAudioBufferToWav(buffer)], { type: 'audio/wav' });
        };
    });
}

/** [text, cue, level of the take it plays] for every step. */
function takesOf(page) {
    return page.evaluate(() => Promise.all(state.editor.actions.map(async (a) => {
        const bytes = a.cue && await packManager.getCueAudioData(a.pack, a.cue);
        const level = bytes ? Math.round(new DataView(bytes).getInt16(44 + 6000, true) / 327.67) : null;
        return [a.action, a.cue || null, level];
    })));
}

module.exports = {
    eventWithSteps, addStep, saveForm, row, openRow, offerTake, recordInRow, offerBatchTake, installTakes, takesOf,
};
