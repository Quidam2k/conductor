const { test, expect } = require('@playwright/test');
const { loadApp } = require('./fixtures/load-app');

// The encoder keeps the exact JSON text beside a decoded event, and can send an
// exact text on. Runs in plain Node, no browser.

const ENCODER = ['lib/pako.min.js', 'js/boundedGunzip.js', 'js/models.js', 'js/eventEncoder.js'];
const app = loadApp({ files: ENCODER });
const decodeEvent = app('decodeEvent');
const encodeText = app('encodeText');
const originalText = app('originalText');
const parseEventInput = app('parseEventInput');

const START = '2031-01-01T12:00:00.000Z';
const script = (extra = {}) => ({
    title: 'Freeze', startTime: START, timezone: 'UTC',
    timeline: [{ time: START, action: 'Freeze' }], ...extra,
});

// Old links are compared, copied and scanned as strings: the bytes stay put.
test('an unsigned event encodes to the same bytes as build v82', () => {
    const { execSync } = require('child_process');
    const { readFileSync } = require('fs');
    const path = require('path');
    const repo = path.join(__dirname, '..');
    let old;
    try {
        old = execSync('git show 1bd902d:docs/js/eventEncoder.js', { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    } catch (e) {
        test.skip(true, 'build v82 is not in this copy of the history');
    }
    const read = (f) => readFileSync(path.join(repo, 'docs', f), 'utf8');
    const before = loadApp({ sources: [read(ENCODER[0]), read(ENCODER[1]), read(ENCODER[2]), old] });
    for (const extra of [{}, { description: 'd "q" \u2028 \ud83d\ude00', repeatCount: 3, visualMode: 'vertical' }, { briefing: { role: 'x' } }]) {
        const make = (run) => run('embeddedEventToEvent')(run('validateAndComplete')({
            ...script(extra), timeline: [{ id: 'a1', time: START, action: 'Go' }],
        }));
        expect(app('encodeEvent')(make(app))).toBe(before('encodeEvent')(make(before)));
    }
});

test('every way in keeps the exact text, and it goes out again unchanged', async () => {
    const text = JSON.stringify(script({ notInTheModel: 1, ev: { k: 'x' }, sig: 'y' }));
    const code = encodeText(text);
    expect(originalText(decodeEvent(code))).toBe(text);
    expect(originalText(decodeEvent(code.slice(3)))).toBe(text);
    expect(originalText(parseEventInput(' ' + code + '\n'))).toBe(text);
    expect(originalText(parseEventInput(' ' + text + '\n'))).toBe(text);
    const locked = await app('encodeTextEncrypted')(text, 'a long password');
    expect(locked.startsWith('v1f_')).toBe(true);
    expect(originalText(await app('decodeEventEncrypted')(locked, 'a long password'))).toBe(text);
    await expect(app('decodeEventEncrypted')(locked, 'another one')).rejects.toThrow('Wrong password');
});

test('the kept text is not a field on the event, and a copy does not have it', () => {
    const event = decodeEvent(encodeText(JSON.stringify(script())));
    expect(Object.keys(event)).not.toContain('text');
    expect(JSON.stringify(event)).not.toContain('severalScripts');
    expect(originalText({ ...event })).toBe(null);
    expect(originalText(parseEventInput('Title: A\nStart: 2031-01-01 2:00 PM\n0:00 Go'))).toBe(null);
});

test('a code that holds several scripts is recognised', () => {
    const holds = app('holdsSeveralScripts');
    expect(holds(decodeEvent(encodeText(JSON.stringify(script({ scripts: [] })))))).toBe(true);
    expect(holds(decodeEvent(encodeText(JSON.stringify(script()))))).toBe(false);
});

test('pasted JSON keeps a %20 inside it', () => {
    const text = JSON.stringify(script({ description: 'https://maps.example/?q=North%20Gate%0A' }));
    expect(originalText(parseEventInput(text))).toBe(text);
    expect(parseEventInput('Title:%20Foo%0AStart:%202031-01-01%202:00%20PM%0A0:00%20Go').title).toBe('Foo');
});

test('errors read as they did', () => {
    expect(() => decodeEvent(encodeText('{}'))).toThrow('Failed to decode event: Invalid event data: missing required fields: title, startTime, timezone, timeline');
    expect(() => parseEventInput('{bad')).toThrow(/^Invalid JSON: /);
    expect(() => parseEventInput('{}')).toThrow(/^Invalid event data: /);
});
