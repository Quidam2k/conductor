const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { loadApp, docs } = require('./fixtures/load-app');
const { script, newSigner, signRaw, ev, START } = require('./fixtures/signing-helpers');

// What phones still running an older build make of today's links. The old
// decoders are in fixtures/old-app-v*.js. Plain Node, no browser.

const app = loadApp();
const pako = fs.readFileSync(path.join(docs, 'lib/pako.min.js'), 'utf8');
const oldApp = (v) => loadApp({ sources: [pako, fs.readFileSync(path.join(__dirname, 'fixtures', `old-app-v${v}.js`), 'utf8')] });

for (const version of [60, 73, 82]) {
    const old = oldApp(version);
    const waysIn = (code) => [old('decodeEvent')(code), old('parseEventInput')(' ' + code + '\n')];

    test(`build v${version} plays a signed script as an ordinary one`, async () => {
        const plain = script({ description: 'Meet at noon', repeatCount: 2, briefing: { role: 'Lead' } }, 12);
        const signed = await signRaw(JSON.stringify({ ...plain, ev: ev(await newSigner()) }), await newSigner());
        const strip = (e) => ({ ...e, timeline: e.timeline.map(({ id, ...a }) => a) }); // ids are random
        for (const event of waysIn(app('encodeText')(signed))) {
            expect(strip(event)).toEqual(strip(old('decodeEvent')(app('encodeText')(JSON.stringify(plain)))));
            const live = old('embeddedEventToEvent')(event);
            expect(live.title).toBe('Freeze');
            expect(live.timeline.map(a => a.action)).toEqual(plain.timeline.map(a => a.action));
        }
    });

    test(`build v${version} sharing a signed script on drops the signature cleanly`, async () => {
        const signer = await newSigner();
        const signed = await signRaw(JSON.stringify({ ...script(), ev: ev(signer) }), signer);
        const passedOn = old('encodeEvent')(old('embeddedEventToEvent')(old('decodeEvent')(app('encodeText')(signed))));
        const opened = await app('openCode')(app('originalText')(app('decodeEvent')(passedOn)));
        expect(opened.state).toBe('unsigned'); // not "changed"
        expect(opened.event.title).toBe('Freeze');
    });

    test(`build v${version} shows the notice for a code with several scripts`, async () => {
        const signer = await newSigner();
        const texts = await Promise.all(['role0001', 'role0002', 'role0003'].map(s =>
            signRaw(JSON.stringify({ ...script({ title: 'Secret role ' + s }), ev: ev(signer, { s }) }), signer)));
        const code = app('encodeText')(await app('buildSeveralText')(texts));
        for (const event of waysIn(code)) {
            const live = old('embeddedEventToEvent')(event);
            expect(live.title).toBe('Big March (3 scripts)');
            expect(live.description).toContain('too old to open them');
            expect(live.description).toContain('open Conductor while online');
            expect(live.startTime).toBe(START);
            expect(live.timeline.map(a => a.action)).toEqual(['This copy of Conductor is too old for this code']);
            expect(JSON.stringify(live)).not.toContain('Secret role');
        }
    });

    test(`links made by build v${version} open as before, unsigned`, async () => {
        const event = old('embeddedEventToEvent')(old('decodeEvent')(app('encodeText')(JSON.stringify(script({ defaultNoticeSeconds: 5 })))));
        const code = old('encodeEvent')(event);
        const now = app('decodeEvent')(code);
        expect(now).toMatchObject({ title: 'Freeze', defaultNoticeSeconds: 5, startTime: START });
        expect((await app('openCode')(app('originalText')(now))).state).toBe('unsigned');
    });
}

test('build v82 opens a signed script inside a password link', async () => {
    const signer = await newSigner();
    const signed = await signRaw(JSON.stringify({ ...script(), ev: ev(signer) }), signer);
    const locked = await app('encodeTextEncrypted')(signed, 'long password');
    expect((await oldApp(82)('decodeEventEncrypted')(locked, 'long password')).title).toBe('Freeze');
});
