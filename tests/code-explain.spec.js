const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// explainCode() says what any scanned text is. It is pure, so these run in
// plain Node with only the URL parser supplied.

const sandbox = { URL };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'docs', 'js', 'codeExplain.js'), 'utf8') +
    ';this.explain = t => JSON.stringify(explainCode(t));', sandbox);
const explain = text => JSON.parse(sandbox.explain(text));
// Everything the function itself says, apart from the echo of the input.
const said = r => r.sentence + '\n' + r.facts.map(f => f.label + ': ' + f.value).join('\n');

const ELSEWHERE = 'belongs to someone else';

// [input, kind, must say, must not say]
const TABLE = [
    // Conductor
    ['v1_H4sIAAAAAAAAA6tWSs7PS0nNLVGyUqgFAB', 'conductor', ['script']],
    ['  v1_H4sIAAAAAAAAA6tW-_x\n', 'conductor', []],
    ['v1e_fRmlZx_P40_0yDF7KpmKGpVRuqd6k', 'conductor-locked', ['password']],
    ['v1f_fRmlZx_P40_0yDF7KpmKGpVRuqd6k', 'conductor-locked', ['password']],
    ['CB1:AQIDBAUGBwg=', 'conductor-frame', ['frame']],
    ['https://quidam2k.github.io/conductor/#v1_H4sIAAAA', 'conductor', ['quidam2k.github.io'], [ELSEWHERE]],
    ['https://quidam2k.github.io/conductor/index.html#v1f_H4sIAAAA', 'conductor-locked', [], [ELSEWHERE]],
    ['https://flashconductor.github.io/#v1_H4sIAAAA', 'conductor', [], [ELSEWHERE]],
    ['https://quidam2k.github.io/other/#v1_H4sIAAAA', 'conductor', [ELSEWHERE]],
    ['http://quidam2k.github.io/conductor/#v1_H4sIAAAA', 'conductor', [ELSEWHERE, 'Not https']],
    ['https://flashconductor.github.io.evil.com/#v1_H4sIAAAA', 'conductor',
        [ELSEWHERE, 'belongs to: evil.com', 'Borrowed name']],
    ['https://quidam2k.github.io@evil.com/conductor/#v1_H4sIAAAA', 'conductor', [ELSEWHERE, 'Name before']],
    ['https://example.org/c.html#v1e_H4sIAAAA', 'conductor-locked', [ELSEWHERE, 'belongs to: example.org']],
    ['v1_', 'text', []],
    ['v1_has spaces in it', 'text', []],

    // Web addresses
    ['https://example.com/a?b=1#c', 'web', ['belongs to: example.com'], ['Not https', 'Unusual port']],
    ['HTTPS://WWW.Example.COM', 'web', ['belongs to: example.com']],
    ['http://example.com', 'web', ['Not https']],
    ['https://shop.example.co.uk/x', 'web', ['belongs to: example.co.uk']],
    ['https://someone.github.io/page', 'web', ['belongs to: someone.github.io']],
    ['https://a.b.pages.dev', 'web', ['belongs to: b.pages.dev']],
    ['https://my-site.web.app', 'web', ['belongs to: my-site.web.app']],
    ['https://x.netlify.app', 'web', ['belongs to: x.netlify.app']],
    ['https://x.vercel.app', 'web', ['belongs to: x.vercel.app']],
    ['https://x.y.workers.dev', 'web', ['belongs to: y.workers.dev']],
    ['https://news.blogspot.com', 'web', ['belongs to: news.blogspot.com']],
    ['https://github.io/', 'web', ['Host: github.io'], ['belongs to']],
    ['https://shop.com.xx/', 'web', ['Host: shop.com.xx'], ['belongs to']],
    ['https://bucket.s3.eu-west-1.amazonaws.com/f', 'web', ['Host: bucket'], ['belongs to']],
    ['http://localhost:8000/', 'web', ['Host: localhost', 'Unusual port: 8000']],
    ['https://example.com./', 'web', ['belongs to: example.com']],
    ['https://example.com:443/', 'web', [], ['Unusual port']],
    ['https://example.com:8443/', 'web', ['Unusual port: 8443']],
    ['http://192.0.2.1/admin', 'web', ['raw IP address 192.0.2.1'], ['belongs to']],
    ['http://2130706433/', 'web', ['raw IP address 127.0.0.1', 'written as 2130706433']],
    ['http://0x7f.0.0.1/', 'web', ['raw IP address 127.0.0.1', 'written as 0x7f.0.0.1']],
    ['http://017700000001/', 'web', ['raw IP address 127.0.0.1']],
    ['http://127.1/', 'web', ['raw IP address 127.0.0.1']],
    ['http://[2001:db8::1]/', 'web', ['raw IP address [2001:db8::1]']],
    ['https://google.com@198.51.100.7/', 'web', ['Name before', 'raw IP address']],
    ['https://www.paypal.com:pw@evil.example/login', 'web', ['Name before', 'belongs to: evil.example']],
    ['https://good.example\\@evil.example/', 'web', ['belongs to: good.example']],
    ['https://xn--pple-43d.com/', 'web', ['Look-alike letters', 'аpple.com', 'xn--pple-43d.com']],
    ['https://аpple.com/', 'web', ['Look-alike letters', 'xn--pple-43d.com']],
    ['https://ｅxample.com/', 'web', ['Unusual spelling', 'belongs to: example.com']],
    ['https://%65xample.com/', 'web', ['Unusual spelling', 'belongs to: example.com']],
    ['https://bit.ly/3abcDEF', 'web', ['hides where it goes']],
    ['https://www.tinyurl.com/x', 'web', ['hides where it goes']],
    ['https://t.co/x', 'web', ['hides where it goes']],
    ['https://paypal.com.account-check.example.net/', 'web', ['Borrowed name', 'belongs to example.net']],
    ['https://apple-id.example.com/', 'web', ['Borrowed name']],
    ['https://paypal-login.com/', 'web', ['Borrowed name', 'belongs to paypal-login.com']],
    ['https://www.google.co.uk/', 'web', ['belongs to: google.co.uk'], ['Borrowed name']],
    ['https://mail.google.com/', 'web', [], ['Borrowed name']],
    ['www.example.com/menu', 'web', ['belongs to: example.com', 'Not https']],
    ['https://', 'text', []],
    ['https://exa mple.com/', 'text', []],
    ['https://example.com\nand more', 'text', ['Contains a web address']],

    // Wi-Fi, phone, messages, mail, places, cards
    ['WIFI:T:WPA;S:CafeNet;P:beans123;;', 'wifi', ['join the Wi-Fi network “CafeNet”', 'Password: beans123']],
    ['wifi:S:Open\\;Net;T:nopass;;', 'wifi', ['Open;Net', 'none (no password)']],
    ['WIFI:T:WPA;P:x;H:true;;', 'wifi', ['no network name', 'Hidden network']],
    ['tel:+1-555-0100', 'phone', ['call “+1-555-0100”']],
    ['tel:*%2306%23', 'phone', ['command to the phone network']],
    ['SMSTO:55555:JOIN now', 'sms', ['55555', 'Message: JOIN now', 'cost money']],
    ['sms:+15550100?body=hello%20there', 'sms', ['Message: hello there']],
    ['mailto:a@example.com?subject=Hi&body=%E0%A4%A', 'email', ['a@example.com', 'Subject: Hi']],
    ['MATMSG:TO:b@example.com;SUB:Yo;BODY:text;;', 'email', ['b@example.com', 'Subject: Yo']],
    ['someone@example.org', 'email', ['someone@example.org']],
    ['geo:45.52,-122.68?q=Park', 'location', ['Latitude: 45.52', 'Longitude: -122.68', 'Search: Park']],
    ['BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Sam Lee\r\nTEL;TYPE=CELL:+15550100\r\nURL:https://x.example\r\nEND:VCARD', 'contact',
        ['Sam Lee', 'Phone: +15550100', 'Web address: https://x.example']],
    ['MECARD:N:Lee,Sam;TEL:5550100;;', 'contact', ['Lee Sam', '5550100']],
    ['BEGIN:VEVENT\nSUMMARY:Picnic\nDTSTART:20270101T120000Z\nLOCATION:Park\nEND:VEVENT', 'calendar',
        ['“Picnic”', 'Starts: 20270101T120000Z', 'Place: Park']],
    ['BEGIN:VCALENDAR\nBEGIN:VTIMEZONE\nDTSTART:19700101T000000\nEND:VTIMEZONE\nBEGIN:VEVENT\nDTSTART;TZID=X:20270102T090000\nEND:VEVENT\nEND:VCALENDAR',
        'calendar', ['Starts: 20270102T090000'], ['19700101']],

    // Payment
    ['bitcoin:1BoatSLRHtKNngkdXEeobR76b53LETtpyT?amount=0.5&label=Tip', 'payment', ['Bitcoin', 'Amount: 0.5']],
    ['ethereum:0x89205A3A3b2A69De6Dbf7f01ED13B2108B2c43e7', 'payment', ['Ethereum']],
    ['upi://pay?pa=shop@bank&pn=Shop&am=20', 'payment', ['Pay to: shop@bank', 'Amount: 20']],
    ['BCD\n002\n1\nSCT\n\nRed Kettle\nDE89370400440532013000\nEUR12.50\n\n\nrent', 'payment',
        ['Payee: Red Kettle', 'DE89370400440532013000', 'EUR12.50', 'Reference: rent']],

    // Addresses that run or carry something, apps, secrets
    ['javascript:alert(document.cookie)', 'script', ['run it']],
    ['JaVaScRiPt:void(0)', 'script', []],
    ['java\u0000script:alert(1)', 'script', ['Invisible characters']],
    ['data:text/html;base64,PHNjcmlwdD4=', 'data', ['Content type: text/html']],
    ['data:,hi', 'data', ['text/plain']],
    ['constructor:abc', 'app', ['“constructor:”']],
    ['x\u200Dy', 'text', ['Invisible characters']],
    ['spotify:track:4uLU6hMCjMI75M1A2tKUQC', 'app', ['“spotify:”']],
    ['intent://scan/#Intent;scheme=zxing;end', 'app', ['“intent:”']],
    ['file:///sdcard/x.html', 'app', ['“file:”']],
    ['otpauth://totp/Acme:sam?secret=JBSWY3DPEHPK3PXP&issuer=Acme', 'otp',
        ['holds a secret', 'Account: Acme:sam', 'Issuer: Acme'], ['JBSWY3DPEHPK3PXP']],
    ['otpauth-migration://offline?data=CjEKCkhl', 'otp', ['holds a secret'], ['CjEKCkhl']],

    // Plain text, nothing, and hostile text
    ['Meet at the fountain at noon', 'text', ['nothing here to open']],
    ['Note: bring a hat', 'text', []],
    ['Title: The Freeze\nStart: 2:00 PM', 'text', []],
    ['C:\\Windows\\notepad.exe', 'text', []],
    ['<img src=x onerror=alert(1)>', 'text', []],
    ['', 'empty', ['nothing in this code']],
    ['   \n\t ', 'empty', []],
    ['\u200B\u200B', 'empty', ['Invisible characters']],
    ['https://example.com/\u202Egpj.exe', 'web', ['Invisible characters']],
    ['https://exam\u200Bple.com/', 'web', ['Invisible characters', 'belongs to: example.com']],
    ['WIFI:S:Cafe\u2066Net;;', 'wifi', ['“CafeNet”', 'Invisible characters']],
    ['\uFEFFhello', 'text', [], ['Invisible characters']],
    ['family \u{1F468}\u200D\u{1F469}\u200D\u{1F467}', 'text', [], ['Invisible characters']]
];

test('the table is big enough to mean something', () => {
    expect(TABLE.length >= 60).toBe(true);
});

test('each input is named for what it is', () => {
    const wrong = [];
    for (const [input, kind, has = [], lacks = []] of TABLE) {
        const r = explain(input);
        const text = said(r);
        const problems = [];
        if (r.kind !== kind) problems.push('kind ' + r.kind);
        for (const s of has) if (!text.includes(s)) problems.push('missing ' + s);
        for (const s of lacks) if (text.includes(s)) problems.push('should not say ' + s);
        if (problems.length) wrong.push(JSON.stringify(input) + ': ' + problems.join(', ') + ' | ' + text);
    }
    expect(wrong).toEqual([]);
});

test('the original text comes back, and the shown copy spells out what cannot be seen', () => {
    for (const [input] of TABLE) expect(explain(input).full).toBe(input);
    expect(explain('a\u202Eb').display).toBe('a[U+202E]b');
    expect(explain('a\uE000b').display).toBe('a\uE000b');
});

test('no judgement is passed', () => {
    const judged = TABLE.map(([input]) => said(explain(input.startsWith('http') ? 'https://bit.ly/x' : input)))
        .concat(TABLE.map(([input]) => said(explain(input))))
        .filter(t => /\b(safe|unsafe|trusted|verified|official|dangerous)\b/i.test(t));
    expect(judged).toEqual([]);
});

test('lengths are capped', () => {
    const long = 'a'.repeat(100000);
    for (const input of [long, 'https://example.com/' + long, 'WIFI:S:' + long + ';;', 'tel:' + long,
        'x:' + long, 'https://' + 'xn--a.'.repeat(5000) + 'com', 'a@' + 'b.'.repeat(5000)]) {
        const r = explain(input);
        expect(r.full.length <= 20000).toBe(true);
        expect(r.sentence.length <= 300).toBe(true);
        expect(r.facts.filter(f => f.value.length > 2001)).toEqual([]);
    }
});

test('nothing makes it throw', () => {
    for (const input of [undefined, null, 42, {}, ['x'], '\uD800', 'https://%', 'http://[', 'mailto:%',
        'otpauth://%', 'geo:', 'sms:?body=%', 'BEGIN:VCARD', 'BCD\n001', 'WIFI:\\', 'https://xn--.com',
        'https://xn--zzzzzzzzzzzzzzzzzzzz.com']) {
        const r = explain(input);
        expect(typeof r.kind).toBe('string');
        expect(typeof r.sentence).toBe('string');
    }
    // Random bytes, the same every run.
    let seed = 7;
    const next = () => (seed = (seed * 48271) % 2147483647);
    const heads = ['', 'https://', 'WIFI:', 'v1_', 'data:', 'BEGIN:VEVENT\n'];
    for (let i = 0; i < 500; i++) {
        let s = heads[next() % heads.length];
        for (let j = next() % 40; j > 0; j--) s += String.fromCharCode(next() % (j % 3 ? 128 : 0x3000));
        expect(typeof explain(s).sentence).toBe('string');
    }
});
