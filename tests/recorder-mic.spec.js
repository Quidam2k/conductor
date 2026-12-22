const { test, expect } = require('@playwright/test');

// The recorder must never leave the microphone open. getUserMedia and
// MediaRecorder are faked so the permission grant happens when the test says so.
test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
        const grants = [];
        const streams = [];
        const recorders = [];
        window.__mic = {
            streams,
            recorders,
            grant(i) { grants[i].resolve(); },
            deny(i) { grants[i].reject(new DOMException('Permission denied', 'NotAllowedError')); },
            live: () => streams.filter(s => s.live).length,
        };
        Object.defineProperty(navigator, 'mediaDevices', {
            configurable: true,
            value: {
                getUserMedia: () => new Promise((resolve, reject) => {
                    grants.push({
                        reject,
                        resolve() {
                            const stream = {
                                live: true,
                                getTracks: () => [{ stop() { stream.live = false; } }],
                            };
                            streams.push(stream);
                            resolve(stream);
                        },
                    });
                }),
            },
        });
        window.MediaRecorder = class {
            constructor() {
                this.state = 'inactive';
                this.mimeType = 'audio/webm';
                recorders.push(this);
            }
            static isTypeSupported() { return true; }
            start() {
                if (window.__mic.failStart) throw new DOMException('no', 'NotSupportedError');
                this.state = 'recording';
            }
            stop() {
                if (this.state === 'inactive') return;
                this.state = 'inactive';
                setTimeout(() => {
                    if (this.ondataavailable) this.ondataavailable({ data: new Blob(['abc']) });
                    if (this.onstop) this.onstop();
                }, 0);
            }
        };
    });
    await page.goto('/');
});

/** Run a scenario in the page, giving it `outcome(promise)` and `tick()`. */
function run(page, body) {
    return page.evaluate(`(async () => {
        const rec = createVoiceRecorder();
        const mic = window.__mic;
        const tick = () => new Promise(r => setTimeout(r, 20));
        const outcome = (p) => Promise.race([
            p.then(v => (v ? 'blob:' + v.size : 'ok'), e => e.name),
            new Promise(r => setTimeout(() => r('hung'), 3000)),
        ]);
        ${body}
    })()`);
}

for (const end of ['cancel', 'stop']) {
    test(`${end} while permission is pending releases the mic`, async ({ page }) => {
        const r = await run(page, `
            const started = outcome(rec.start());
            const ended = ${end === 'stop' ? 'outcome(rec.stop())' : '(rec.cancel(), null)'};
            const endResult = await ended;
            mic.grant(0);
            return { started: await started, endResult, live: mic.live(), state: rec.getState() };
        `);
        expect(r.live).toBe(0);
        expect(r.state).toBe('idle');
        expect(r.started).toBe('AbortError');
        if (end === 'stop') expect(r.endResult).toBe('AbortError');
    });
}

test('a late grant for a replaced start does not disturb the newer take', async ({ page }) => {
    const r = await run(page, `
        const first = outcome(rec.start());
        const second = outcome(rec.start());
        mic.grant(1);
        await second;
        mic.grant(0);
        const firstResult = await first;
        const liveWhileRecording = mic.live();
        const stopped = await outcome(rec.stop());
        return { firstResult, liveWhileRecording, stopped, live: mic.live(), state: rec.getState() };
    `);
    expect(r).toEqual({
        firstResult: 'AbortError', liveWhileRecording: 1, stopped: 'blob:3', live: 0, state: 'idle',
    });
});

test('a late refusal for a replaced start leaves the newer take recording', async ({ page }) => {
    const r = await run(page, `
        const first = outcome(rec.start());
        const second = outcome(rec.start());
        mic.grant(1);
        await second;
        mic.deny(0);
        const firstResult = await first;
        const state = rec.getState();
        const stopped = await outcome(rec.stop());
        return { firstResult, state, stopped, live: mic.live() };
    `);
    expect(r).toEqual({ firstResult: 'AbortError', state: 'recording', stopped: 'blob:3', live: 0 });
});

for (const when of ['after', 'before']) {
    test(`stop resolves when the browser stopped the recorder itself (${when} its stop event)`, async ({ page }) => {
        const r = await run(page, `
            const started = outcome(rec.start());
            mic.grant(0);
            await started;
            mic.recorders[0].stop();
            ${when === 'after' ? 'await tick();' : ''}
            const stopped = await outcome(rec.stop());
            return { stopped, live: mic.live(), state: rec.getState() };
        `);
        expect(r).toEqual({ stopped: 'blob:3', live: 0, state: 'idle' });
    });
}

for (const state of ['recording', 'inactive']) {
    test(`stop settles when the stop event never fires (recorder ${state})`, async ({ page }) => {
        const r = await run(page, `
            const started = outcome(rec.start());
            mic.grant(0);
            await started;
            const recorder = mic.recorders[0];
            recorder.stop = function () { this.state = 'inactive'; };
            recorder.state = '${state}';
            const stopped = await outcome(rec.stop());
            return { stopped, live: mic.live(), state: rec.getState() };
        `);
        expect(r).toEqual({ stopped: 'blob:0', live: 0, state: 'idle' });
    });
}

test('a second recording block does not take over the first one\'s take', async ({ page }) => {
    const r = await run(page, `
        const other = createVoiceRecorder();
        let replaced = 0;
        rec.onReplaced = () => replaced++;
        const first = outcome(rec.start());
        mic.grant(0);
        await first;
        const second = outcome(other.start());
        mic.grant(1);
        await second;
        rec.cancel();
        const firstStop = await outcome(rec.stop());
        const states = [rec.getState(), other.getState()];
        const secondStop = await outcome(other.stop());
        return { replaced, firstStop, states, secondStop, live: mic.live() };
    `);
    expect(r).toEqual({
        replaced: 1, firstStop: 'AbortError', states: ['idle', 'recording'], secondStop: 'blob:3', live: 0,
    });
});

test('releaseMicrophone ends whichever block is recording', async ({ page }) => {
    const r = await run(page, `
        let replaced = 0;
        rec.onReplaced = () => replaced++;
        const started = outcome(rec.start());
        mic.grant(0);
        await started;
        releaseMicrophone();
        releaseMicrophone();
        return { replaced, live: mic.live(), state: rec.getState() };
    `);
    expect(r).toEqual({ replaced: 1, live: 0, state: 'idle' });
});

for (const captured of [true, false]) {
    test(`a recorder error ${captured ? 'keeps the audio already captured' : 'with no audio is reported'}`, async ({ page }) => {
        const r = await run(page, `
            const started = outcome(rec.start());
            mic.grant(0);
            await started;
            const recorder = mic.recorders[0];
            recorder.onerror({});
            recorder.state = 'inactive';
            ${captured ? "recorder.ondataavailable({ data: new Blob(['abc']) }); recorder.onstop();" : ''}
            const stopped = await outcome(rec.stop());
            return { stopped, live: mic.live(), state: rec.getState() };
        `);
        expect(r).toEqual({ stopped: captured ? 'blob:3' : 'UnknownError', live: 0, state: 'idle' });
    });
}

test('cancel during stop settles the waiting stop', async ({ page }) => {
    const r = await run(page, `
        const started = outcome(rec.start());
        mic.grant(0);
        await started;
        const stopping = outcome(rec.stop());
        rec.cancel();
        return { stopping: await stopping, live: mic.live(), state: rec.getState() };
    `);
    expect(r).toEqual({ stopping: 'AbortError', live: 0, state: 'idle' });
});

test('a recorder that fails to start gives the mic back', async ({ page }) => {
    const r = await run(page, `
        mic.failStart = true;
        const started = outcome(rec.start());
        mic.grant(0);
        return { started: await started, live: mic.live(), state: rec.getState() };
    `);
    expect(r).toEqual({ started: 'NotSupportedError', live: 0, state: 'idle' });
});
