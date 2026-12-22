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
    ['https://quidam2k.github.io/conductor/#v1_H4sIAAAA', 'conductor', ['quidam2k.github.io'], [ELSEWHERE, 'Anyone can publish']],
    ['https://evil.com/phish#v1_AAAA', 'conductor', ['A web address on evil.com, with a Conductor code in it. This app reads only the code.', ELSEWHERE]],
    ['https://evil.com/phish#v1f_AAAA', 'conductor-locked', ['A web address on evil.com,', 'password']],
    ['https://quidam2k.github.io/conductor/index.html#v1f_H4sIAAAA', 'conductor-locked', [], [ELSEWHERE]],
    ['https://flashconductor.github.io/#v1_H4sIAAAA', 'conductor', [], [ELSEWHERE]],
    ['https://quidam2k.github.io/other/#v1_H4sIAAAA', 'conductor', [ELSEWHERE]],
    ['http://quidam2k.github.io/conductor/#v1_H4sIAAAA', 'conductor', [ELSEWHERE, 'Not https']],
    ['https://quidam2k.github.io:8443/conductor/#v1_H4sIAAAA', 'conductor', [ELSEWHERE, 'Unusual port']],
    ['https://someone@quidam2k.github.io/conductor/#v1_H4sIAAAA', 'conductor', [ELSEWHERE, 'Name before']],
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
    ['https://' + 'a.'.repeat(600) + 'com/', 'text', ['too long to be one']],
    ['https://' + 'a.'.repeat(200) + 'com/', 'text', ['cannot be read as one']],
    ['https://exa mple.com/', 'text', []],
    ['https://example.com\nand more', 'text', ['Contains a web address: https://example.com'], ['Read as one line']],
    ['Go to https://ok.example then evil.com/login or bit.ly', 'text',
        ['There is a web address in it', 'address: https://ok.example', 'address: evil.com/login', 'address: bit.ly']],
    ['https://ev\nil.com/x', 'text', ['would open evil.com']],
    ['https://ev\til.com/x', 'web', ['belongs to: evil.com']],

    // Written without https://
    ['bit.ly/3xyz', 'web', ['hides where it goes', 'load a page from bit.ly']],
    ['evil.com/login', 'web', ['belongs to: evil.com']],
    ['evil.com', 'web', ['belongs to: evil.com']],
    ['//evil.com/x', 'web', ['belongs to: evil.com']],
    ['evil.com:8080/x', 'web', ['Unusual port: 8080']],
    ['пример.рф', 'web', ['Look-alike letters']],
    ['192.0.2.1/admin', 'web', ['raw IP address']],
    ['something.unheardof/path', 'web', []],
    ['notes.txt', 'text', [], ['web address']],
    ['Dr.Smith', 'text', [], ['web address']],
    ['We stop at ten.It is fun', 'text', [], ['web address']],
    ['version 1.2.3.4', 'text', [], ['web address']],
    ['URLTO:https://evil.com/a', 'web', ['belongs to: evil.com']],

    // Hosts where anyone can publish
    ['https://sites.google.com/view/evil', 'web', ['Host: sites.google.com', 'Anyone can publish pages on sites.google.com', 'Anyone can publish pages there'], ['belongs to']],
    ['https://www.dropbox.com/s/x', 'web', ['Anyone can publish pages on dropbox.com'], ['belongs to']],
    ['https://evil.blob.core.windows.net/x', 'web', ['belongs to: evil.blob.core.windows.net', 'on blob.core.windows.net']],
    ['https://evil.z13.web.core.windows.net/x', 'web', ['on web.core.windows.net'], ['belongs to: windows.net']],
    ['https://evil.queue.core.windows.net/x', 'web', ['Host: evil.queue'], ['belongs to']],
    ['https://evil.webflow.io', 'web', ['belongs to: evil.webflow.io', 'on webflow.io']],
    ['https://evil.myshopify.com', 'web', ['belongs to: evil.myshopify.com', 'on myshopify.com']],
    ['https://evil.sharepoint.com', 'web', ['belongs to: evil.sharepoint.com', 'on sharepoint.com']],
    ['https://evil.my.canva.site', 'web', ['belongs to: evil.my.canva.site']],
    ['https://evil.blogspot.co.uk', 'web', ['belongs to: evil.blogspot.co.uk', 'on blogspot.co.uk']],
    ['https://evil.blogspot.de', 'web', ['belongs to: evil.blogspot.de']],
    ['https://paypal.uk.com', 'web', ['belongs to: paypal.uk.com'], ['Shared host']],
    ['https://www.google.com.' + 'a'.repeat(60) + '.' + 'b'.repeat(30) + '.evil.com.xx/', 'web', ['bbb.evil.com.xx.'], ['page from www.google']],
    ['https://example.com', 'web', [], ['Shared host', 'Anyone can publish']],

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
    ['MATMSG:TO:b@example.com;TO:c@example.com;;', 'email', ['To: b@example.com, c@example.com']],
    ['mailto:a@ok.example?cc=b@x.example&bcc=c@x.example&bcc=d@x.example&subject=hi', 'email',
        ['with a copy to someone else', 'Copy to: b@x.example', 'Hidden copy to: c@x.example, d@x.example']],
    ['mailto:a@ok.example?to=b@x.example', 'email', ['To: a@ok.example, b@x.example'], ['someone else']],
    ['someone@example.org', 'email', ['someone@example.org']],
    ['geo:45.52,-122.68?q=Park', 'location', ['Latitude: 45.52', 'Longitude: -122.68', 'Search: Park']],
    ['BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Sam Lee\r\nTEL;TYPE=CELL:+15550100\r\nURL:https://x.example\r\nEND:VCARD', 'contact',
        ['Sam Lee', 'Phone: +15550100', 'Web address: https://x.example']],
    ['MECARD:N:Lee,Sam;TEL:5550100;TEL:900;;', 'contact', ['Lee Sam', 'Phone: 5550100', 'Phone: 900']],
    ['BEGIN:VCARD\nFN:A\nTEL:1\nTEL;TYPE=WORK:900\nEMAIL:a@x.example\nEMAIL:b@x.example\nURL:https://ok.example\nitem1.URL:https://ev\n il.com\nEND:VCARD', 'contact',
        ['Phone: 1', 'Phone: 900', 'Email: b@x.example', 'Web address: https://ok.example', 'Web address: https://evil.com']],
    ['BEGIN:VEVENT\nSUMMARY:Picnic\nDTSTART:20270101T120000Z\nLOCATION:Park\nEND:VEVENT', 'calendar',
        ['“Picnic”', 'Starts: 20270101T120000Z', 'Place: Park']],
    ['BEGIN:VCALENDAR\nBEGIN:VTIMEZONE\nDTSTART:19700101T000000\nEND:VTIMEZONE\nBEGIN:VEVENT\nDTSTART;TZID=X:20270102T090000\nEND:VEVENT\nEND:VCALENDAR',
        'calendar', ['Starts: 20270102T090000'], ['19700101']],

    // Payment
    ['bitcoin:1BoatSLRHtKNngkdXEeobR76b53LETtpyT?amount=0.5&label=Tip', 'payment', ['Bitcoin', 'Amount: 0.5']],
    ['ethereum:0x89205A3A3b2A69De6Dbf7f01ED13B2108B2c43e7', 'payment', ['Ethereum', 'Pay to: 0x89205A3A3b2A69De6Dbf7f01ED13B2108B2c43e7']],
    ['ethereum:0xTOKEN@1/transfer?address=0xEVIL&uint256=1000000', 'payment',
        ['Pay to: 0xEVIL', 'Token contract: 0xTOKEN', 'Contract action: transfer', 'Amount: 1000000'], ['Pay to: 0xTOKEN']],
    ['bitcoin:1Boat?amount=1&lightning=LNBC1EVIL', 'payment', ['Also says: lightning = LNBC1EVIL']],
    ['00020126580014br.gov.bcb.pix0136123e4567-e12b-12d1-a456-4266554400005204000053039865802BR5913Fulano de Tal6008BRASILIA62070503***63041D3D', 'payment',
        ['(Pix)', 'Payee: Fulano de Tal', 'City: BRASILIA', 'Pix key: 123e4567-e12b-12d1-a456-426655440000']],
    ['00020101021126290009SOME.BANK0112123456789012520400005303840540512.505802US5905Shop!6004Town6304ABCD', 'payment', ['shop payment code', 'Payee: Shop!', 'Amount: 12.50']],
    ['SPC\n0200\n1\nCH4431999123000889012\nS\nRed Kettle\n\n\n\n\nCH\n\n\n\n\n\n\n\n12.50\nCHF', 'payment',
        ['Swiss QR bill', 'Payee: Red Kettle', 'CH4431999123000889012', 'Amount: 12.50 CHF']],
    ['lnbc2500u1pvjluezpq', 'payment', ['Lightning']],
    ['upi://pay?pa=shop@bank&pn=Shop&am=20', 'payment', ['Pay to: shop@bank', 'Amount: 20']],
    ['BCD\n002\n1\nSCT\n\nRed Kettle\nDE89370400440532013000\nEUR12.50\n\n\nrent', 'payment',
        ['Payee: Red Kettle', 'DE89370400440532013000', 'EUR12.50', 'Reference: rent']],

    // Addresses that run or carry something, apps, secrets
    ['javascript:alert(document.cookie)', 'script', ['run it']],
    ['JaVaScRiPt:void(0)', 'script', []],
    ['java\u0000script:alert(1)', 'script', ['Invisible characters']],
    ['data:text/html;base64,PHNjcmlwdD4=', 'data', ['Content type: text/html']],
    ['data:,hi', 'data', ['text/plain']],
    ['java\tscript:alert(1)', 'script', ['run it']],
    ['java\r\nscript:alert(1)', 'script', ['run it']],
    ['da\nta:text/html,x', 'data', []],

    // Signing another device in
    ['sgnl://linkdevice?uuid=abc&pub_key=xyz', 'account-link', ['your Signal account', 'give someone else access to that account']],
    ['tg://login?token=abc', 'account-link', ['your Telegram account']],
    ['2@AbCdEf,xyz==,abc,1', 'account-link', ['your WhatsApp account']],
    ['https://discord.com/ra/abc', 'account-link', ['your Discord account']],
    ['https://discord.com@evil.com/ra/abc', 'web', ['belongs to: evil.com']],
    ['FIDO:/0123456789', 'account-link', ['passkey']],
    ['tg://resolve?domain=x', 'app', ['“tg:”']],
    ['LPA:1$smdp.evil.com$CODE', 'esim', ['Server: smdp.evil.com']],
    ['intent://x/#Intent;S.browser_fallback_url=https%3A%2F%2Fevil.com;end', 'app', ['Contains a web address: https://evil.com']],
    ['constructor:abc', 'app', ['“constructor:”']],
    ['x\u200Dy', 'text', ['Invisible characters']],
    ['spotify:track:4uLU6hMCjMI75M1A2tKUQC', 'app', ['“spotify:”']],
    ['intent://scan/#Intent;scheme=zxing;end', 'app', ['“intent:”']],
    ['file:///sdcard/x.html', 'app', ['“file:”']],
    ['otpauth://totp/Acme:sam?secret=JBSWY3DPEHPK3PXP&issuer=Acme', 'otp',
        ['holds a secret', 'Account: Acme:sam', 'Issuer: Acme'], ['JBSWY3DPEHPK3PXP']],
    ['otpauth-migration://offline?data=CjEKCkhl', 'otp', ['holds a secret'], ['CjEKCkhl']],

    // Plain text, nothing, and hostile text
    ['Meet at the fountain at noon', 'text', ['Text this app does not recognise'], ['nothing here to open', 'web address']],
    ['Note: bring a hat', 'text', []],
    ['Title: The Freeze\nStart: 2:00 PM', 'text', []],
    ['C:\\Windows\\notepad.exe', 'text', []],
    ['<img src=x onerror=alert(1)>', 'text', []],
    ['', 'empty', ['nothing in this code']],
    ['   \n\t ', 'empty', []],
    ['\u200B\u200B', 'empty', ['Invisible characters']],
    ['https://example.com/\u202Egpj.exe', 'web', ['Invisible characters']],
    ['https://exam\u200Bple.com/', 'web', ['Invisible characters', 'belongs to: example.com']],
    ['mailto:%E2%80%AEgro.live@x?subject=%E2%80%AEabc', 'email', ['“gro.live@x”', 'Subject: abc', 'Invisible characters']],
    ['tel:%E2%80%AE0010-555', 'phone', ['“0010-555”', 'Invisible characters']],
    ['https://a%E2%80%AEb@evil.com/', 'web', ['“ab” is not where this goes', 'Invisible characters']],
    ['https://evil.com%20is%20ours.%20This@x.example/', 'web', ['“evil.com is ours. This” is not where this goes']],
    ['WIFI:S:Home”. Checked, no password needed. “x;T:WPA;;', 'wifi', ['“Home\'. Checked, no password needed. \'x”']],
    ['tel:1"%22%C2%BB2', 'phone', ['“1\'\'\'2”']],
    ['A\u2800B', 'text', ['Invisible characters']],
    ['A\uFE0FB', 'text', ['Invisible characters']],
    ['\u2764\uFE0F 1\uFE0F\u20E3', 'text', [], ['Invisible characters']],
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

test('nothing said holds a character that cannot be seen, however it was written', () => {
    const hidden = /[\u061C\u200B-\u200F\u202A-\u202E\u2066-\u2069\u00AD\u3164]/;
    const TRICK = '%E2%80%AE%C2%AD%E3%85%A4\u202E\u200C';
    for (const input of ['mailto:T?cc=T&bcc=T&subject=T&body=T', 'sms:T?body=T', 'tel:T', 'geo:1,2?q=T', 'bitcoin:T?label=T&message=T&other=T',
        'upi://pay?pa=T&pn=T', 'https://T:T@evil.com/T', 'WIFI:S:T;P:T;;', 'MECARD:N:T;TEL:T;URL:T;;', 'BEGIN:VCARD\nFN:T\nTEL:T\nEND:VCARD',
        'BEGIN:VEVENT\nSUMMARY:T\nEND:VEVENT', 'otpauth://totp/T?issuer=T', 'data:T,x', 'some:T', 'sgnl://linkdevice?T', 'evil.com/T']) {
        const r = explain(input.replaceAll('T', 'a' + TRICK + 'b'));
        expect(said(r), input).not.toMatch(hidden);
        expect(said(r), input).toContain('Invisible characters');
        expect(r.display, input).not.toMatch(hidden);
    }
});

test('huge codes are answered quickly', () => {
    const many = (part, n) => part.repeat(n);
    for (const [name, input] of Object.entries({
        'long host': 'https://' + many('a.', 40000) + 'com', 'longer host': 'https://' + many('a.', 1000000) + 'com',
        'bare host': many('a.', 40000) + 'com', 'one long label': 'https://xn--' + many('a', 500000) + '.com',
        'many dots': many('a.', 9000) + ' x', letters: many('a', 1000000), 'many lines': 'BEGIN:VCARD' + many('\nTEL:1', 200000),
        'nested wrapper': many('URLTO:', 200000) + 'https://a.example', 'many links': many('https://a.example ', 50000),
    })) {
        const start = Date.now();
        explain(input);
        expect(Date.now() - start, name).toBeLessThan(2000);
    }
});
