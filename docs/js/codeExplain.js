/**
 * Says in plain words what a scanned or pasted text is.
 *
 * explainCode(text) → { kind, sentence, facts: [{label, value}], full, display }
 *
 * Pure: no DOM, opens nothing, fetches nothing, never throws. Everything in the
 * result came from a stranger's code, so show it as plain text only, never as
 * markup or a link. `full` is the text exactly as given (very long ones cut);
 * `display` is the same with invisible characters spelled out, and is the one
 * to put on screen.
 *
 * It says what a code is and what opening it would do. It passes no judgement.
 */

const explainCode = (function () {
    const MAX_FULL = 20000;
    const MAX_VALUE = 500;
    const MAX_ADDRESS = 2000;
    const MAX_NAME = 80;

    // Characters that reorder text or cannot be seen. Tab and line breaks are kept.
    const HIDDEN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180E\u200B-\u200F\u2028-\u202E\u2060-\u2064\u2066-\u206F\u3164\uFEFF\uFFA0\uFFF9-\uFFFB\u{E0000}-\u{E007F}]/gu;
    // The joiner inside an emoji such as a family is ordinary.
    const EMOJI_JOINER = /(?<=[\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F])\u200D(?=\p{Extended_Pictographic})/gu;

    const HOME_HOSTS = { 'quidam2k.github.io': '/conductor/', 'flashconductor.github.io': '/' };

    // Endings under which the owner's name is one label further left.
    const SUFFIXES = new Set((
        'co.uk org.uk ac.uk gov.uk me.uk net.uk ltd.uk plc.uk sch.uk nhs.uk ' +
        'co.jp ne.jp or.jp ac.jp go.jp com.au net.au org.au edu.au gov.au co.nz net.nz org.nz govt.nz ' +
        'co.za org.za com.br net.br org.br gov.br com.ar com.mx org.mx com.co com.cn net.cn org.cn gov.cn ' +
        'com.hk com.tw com.sg com.my co.in net.in org.in gov.in co.kr or.kr co.il org.il com.tr com.pl ' +
        'com.ua co.id or.id co.th in.th com.ph com.vn com.pk com.ng co.ke com.pe com.ve com.ec com.uy ' +
        'com.sa com.eg ' +
        // Shared hosts: anyone can have a name under these.
        'github.io gitlab.io pages.dev web.app firebaseapp.com netlify.app vercel.app workers.dev ' +
        'blogspot.com herokuapp.com onrender.com glitch.me repl.co replit.app surge.sh appspot.com ' +
        'cloudfront.net azurewebsites.net s3.amazonaws.com wordpress.com wixsite.com weebly.com ' +
        'neocities.org trycloudflare.com ngrok.io ngrok.app ngrok-free.app duckdns.org r2.dev fly.dev ' +
        'deno.dev translate.goog'
    ).split(' '));

    const SHORTENERS = new Set((
        'bit.ly bitly.com tinyurl.com t.co goo.gl ow.ly is.gd v.gd buff.ly rebrand.ly cutt.ly ' +
        'shorturl.at rb.gy t.ly tiny.cc lnkd.in youtu.be amzn.to fb.me wa.me qrco.de me-qr.com ' +
        'l.ead.me qr.io s.id bl.ink short.io trib.al'
    ).split(' '));

    const KNOWN_NAMES = (
        'google apple icloud microsoft outlook office365 amazon paypal venmo cashapp facebook ' +
        'instagram whatsapp telegram netflix youtube twitter tiktok linkedin snapchat dropbox ' +
        'github ebay yahoo gmail chase wellsfargo bankofamerica coinbase binance conductor ' +
        'flashconductor quidam2k'
    ).split(' ');

    const PAY_SCHEMES = {
        bitcoin: 'Bitcoin', ethereum: 'Ethereum', litecoin: 'Litecoin', bitcoincash: 'Bitcoin Cash',
        dogecoin: 'Dogecoin', monero: 'Monero', solana: 'Solana', lightning: 'Lightning', upi: 'UPI'
    };

    function cut(value, max) {
        const s = String(value);
        return s.length > max ? s.slice(0, max) + '…' : s;
    }

    function unescapeUrl(s) {
        try { return decodeURIComponent(s); } catch (e) { return s; }
    }

    // A stranger's short text quoted inside one of our sentences.
    function quote(value) {
        return '“' + cut(String(value).replace(/\s+/g, ' ').trim(), MAX_NAME) + '”';
    }

    function fact(facts, label, value, max) {
        if (value === undefined || value === null || String(value) === '') return;
        facts.push({ label, value: cut(value, max || MAX_VALUE) });
    }

    function result(kind, sentence, facts) {
        return { kind, sentence, facts: facts || [] };
    }

    // ─── Conductor codes ────────────────────────────────────────────────────

    function conductorCode(s) {
        const m = /^(v1[ef]?_)[A-Za-z0-9+/=_-]+$/.exec(s);
        if (!m) return null;
        if (m[1] === 'v1_') {
            return result('conductor', 'A Conductor code: a script, or an event with several scripts.');
        }
        return result('conductor-locked', 'A locked Conductor code. It takes a password to open.');
    }

    // ─── Web addresses ──────────────────────────────────────────────────────

    // Punycode (RFC 3492), to show what an "xn--" name looks like on screen.
    function fromPunycode(label) {
        const input = label.slice(4);
        const out = [];
        let basic = input.lastIndexOf('-');
        if (basic < 0) basic = 0;
        for (let j = 0; j < basic; j++) out.push(input.charCodeAt(j));
        let n = 128, i = 0, bias = 72;
        for (let p = basic > 0 ? basic + 1 : 0; p < input.length;) {
            const oldi = i;
            for (let w = 1, k = 36; ; k += 36) {
                const c = input.charCodeAt(p++);
                const d = c >= 48 && c <= 57 ? c - 22 : c >= 97 && c <= 122 ? c - 97 : 36;
                if (d >= 36) return null;
                i += d * w;
                const t = k <= bias ? 1 : k >= bias + 26 ? 26 : k - bias;
                if (d < t) break;
                w *= 36 - t;
                if (i > 0x7fffffff || w > 0x7fffffff) return null;
            }
            const len = out.length + 1;
            let delta = Math.floor((i - oldi) / (oldi === 0 ? 700 : 2));
            delta += Math.floor(delta / len);
            let k = 0;
            for (; delta > 455; k += 36) delta = Math.floor(delta / 35);
            bias = k + Math.floor(36 * delta / (delta + 38));
            n += Math.floor(i / len);
            if (n > 0x10ffff) return null;
            i %= len;
            out.splice(i++, 0, n);
        }
        return String.fromCodePoint(...out);
    }

    function isNumberHost(host) {
        return host.startsWith('[') || /^\d+\.\d+\.\d+\.\d+$/.test(host);
    }

    // The part of a host name that someone registered, or null when this short
    // list cannot tell.
    function ownerOf(host) {
        if (isNumberHost(host)) return null;
        const labels = host.split('.');
        if (labels.length < 2 || labels.some(l => !l)) return null;
        for (let i = 0; i < labels.length; i++) {
            if (SUFFIXES.has(labels.slice(i).join('.'))) {
                return i === 0 ? null : labels.slice(i - 1).join('.');
            }
        }
        const [second, last] = labels.slice(-2);
        // An unlisted country ending such as "com.xx".
        if (last.length === 2 && /^(com|co|net|org|gov|edu|ac)$/.test(second)) return null;
        // Regional storage addresses put the owner in places this list misses.
        if (host.endsWith('.amazonaws.com')) return null;
        return second + '.' + last;
    }

    // The host as it is spelled in the text, before the parser tidies it.
    function writtenHost(s) {
        const m = /^[a-z]+:[\\/]*([^\\/?#]*)/i.exec(s);
        if (!m) return '';
        const hostPort = m[1].slice(m[1].lastIndexOf('@') + 1);
        return hostPort.replace(/:\d*$/, '');
    }

    function addressFacts(facts, u, typed) {
        const host = u.hostname.replace(/\.+$/, '');
        const written = writtenHost(typed);
        const owner = ownerOf(host);
        if (owner) fact(facts, 'This address belongs to', owner);
        else fact(facts, 'Host', host);

        if (u.protocol === 'http:') {
            fact(facts, 'Not https', 'Others on the network could read or change what is sent.');
        }
        if (isNumberHost(host)) {
            const as = written && written.toLowerCase() !== host ? ' It is written as ' + cut(written, MAX_NAME) + '.' : '';
            fact(facts, 'Number address', 'It goes to the raw IP address ' + host + ', not to a name.' + as);
        }
        if (u.username || u.password) {
            const before = unescapeUrl(u.username + (u.password ? ':' + u.password : ''));
            fact(facts, 'Name before “@”',
                cut(before, MAX_NAME) + ' is not where this goes. The address goes to ' + host + '.');
        }
        const labels = host.split('.');
        if (host.length <= 253 && labels.some(l => l.startsWith('xn--'))) {
            const shown = labels.map(l => (l.startsWith('xn--') && fromPunycode(l)) || l).join('.');
            fact(facts, 'Look-alike letters',
                'The name uses letters from outside plain English. It looks like ' + shown +
                ' and is really ' + host + '.');
        } else if (/[^\x00-\x7F]|%/.test(written)) {
            fact(facts, 'Unusual spelling', 'It is written as ' + cut(written, MAX_NAME) + ' and goes to ' + host + '.');
        }
        if (u.port) fact(facts, 'Unusual port', u.port);
        if (SHORTENERS.has(host.replace(/^www\./, ''))) {
            fact(facts, 'Short link', 'A link shortener: it hides where it goes.');
        }
        if (!isNumberHost(host)) {
            const real = owner || host;
            const ownName = real.split('.')[0];
            const front = owner ? host.slice(0, host.length - owner.length) : '';
            const words = new Set(front.split(/[.-]/).concat(owner ? ownName.split('-') : []));
            const borrowed = KNOWN_NAMES.find(n => n !== ownName && words.has(n));
            if (borrowed && owner) {
                fact(facts, 'Borrowed name',
                    '“' + borrowed + '” appears in the address, but the address belongs to ' + owner + '.');
            }
        }
    }

    function parseUrl(s) {
        try { return new URL(s); } catch (e) { return null; }
    }

    function webAddress(s, typed) {
        const u = parseUrl(typed);
        if (!u || !u.hostname) {
            return result('text', 'Text that starts like a web address but cannot be read as one.');
        }
        const facts = [];
        fact(facts, 'Address', s, MAX_ADDRESS);

        const inside = conductorCode(u.hash.slice(1));
        if (inside) {
            const home = HOME_HOSTS[u.hostname];
            const ours = home && u.protocol === 'https:' && !u.port && !u.username && !u.password &&
                (u.pathname + '/').startsWith(home);
            addressFacts(facts, u, typed);
            if (!ours) {
                fact(facts, 'Someone else’s address',
                    'The address belongs to someone else. Only the Conductor code in it is read.');
            }
            inside.facts = facts;
            return inside;
        }

        addressFacts(facts, u, typed);
        const host = u.hostname.replace(/\.+$/, '');
        const owner = ownerOf(host);
        return result('web', 'A web address. Opening it would load a page from ' +
            cut(host, MAX_NAME) + (owner && owner !== host ? ', which belongs to ' + cut(owner, MAX_NAME) : '') + '.',
        facts);
    }

    // ─── Other kinds of code ────────────────────────────────────────────────

    // "S:name;P:pass\;word;;" → { S: 'name', P: 'pass;word' }
    function fields(body) {
        const out = {};
        let key = null, buf = '';
        for (let i = 0; i < body.length; i++) {
            const c = body[i];
            if (c === '\\' && i + 1 < body.length) buf += body[++i];
            else if (c === ':' && key === null) { key = buf.trim().toUpperCase(); buf = ''; }
            else if (c === ';') {
                if (key !== null && !(key in out)) out[key] = buf;
                key = null;
                buf = '';
            } else buf += c;
        }
        if (key !== null && !(key in out)) out[key] = buf;
        return out;
    }

    function query(part) {
        const out = {};
        for (const pair of part.split('&')) {
            const eq = pair.indexOf('=');
            if (eq > 0) out[pair.slice(0, eq).toLowerCase()] = unescapeUrl(pair.slice(eq + 1));
        }
        return out;
    }

    function splitQuery(rest) {
        const q = rest.indexOf('?');
        return q < 0 ? [rest, {}] : [rest.slice(0, q), query(rest.slice(q + 1))];
    }

    // The first value of a vCard or calendar line such as "TEL;TYPE=CELL:123".
    function line(text, name) {
        const m = new RegExp('^(?:[\\w-]+\\.)?' + name + '(?:;[^:\\r\\n]*)?:(.*)$', 'im').exec(text);
        return m ? m[1].trim().replace(/\\([,;\\])/g, '$1') : '';
    }

    function wifi(rest) {
        const f = fields(rest);
        const facts = [];
        const open = !f.T || /^nopass$/i.test(f.T);
        fact(facts, 'Network name', f.S);
        fact(facts, 'Security', open ? 'none (no password)' : f.T);
        fact(facts, 'Password', f.P);
        if (/^true$/i.test(f.H || '')) fact(facts, 'Hidden network', 'yes');
        return result('wifi', f.S ? 'Your phone would join the Wi-Fi network ' + quote(f.S) + '.'
            : 'A code for joining a Wi-Fi network, with no network name.', facts);
    }

    function phone(number) {
        const n = unescapeUrl(number).trim();
        const facts = [];
        fact(facts, 'Number', n);
        if (/[*#]/.test(n)) fact(facts, 'Contains * or #', 'This can be a command to the phone network, not a call.');
        return result('phone', 'Your phone would offer to call ' + quote(n) + '.', facts);
    }

    function sms(number, body) {
        const facts = [];
        fact(facts, 'Number', unescapeUrl(number));
        fact(facts, 'Message', body);
        return result('sms', 'Your phone would start a text message to ' + quote(unescapeUrl(number)) +
            '. It may cost money to send.', facts);
    }

    function email(to, subject, body) {
        const facts = [];
        fact(facts, 'To', to);
        fact(facts, 'Subject', subject);
        fact(facts, 'Message', body);
        return result('email', 'Your phone would start an email to ' + quote(to) + '.', facts);
    }

    function place(rest) {
        const [point, q] = splitQuery(rest);
        const [lat, lon] = point.split(';')[0].split(',');
        const facts = [];
        fact(facts, 'Latitude', lat);
        fact(facts, 'Longitude', lon);
        fact(facts, 'Search', q.q);
        return result('location', 'A place. Your phone would open it in a map app.', facts);
    }

    function contact(name, tel, mail, site, org) {
        const facts = [];
        fact(facts, 'Name', name);
        fact(facts, 'Organisation', org);
        fact(facts, 'Phone', tel);
        fact(facts, 'Email', mail);
        fact(facts, 'Web address', site);
        return result('contact', name ? 'A contact card for ' + quote(name) + '. Your phone would offer to save it.'
            : 'A contact card. Your phone would offer to save it.', facts);
    }

    function calendar(s) {
        const at = s.search(/BEGIN:VEVENT/i);
        const event = at < 0 ? s : s.slice(at);
        const facts = [];
        const title = line(event, 'SUMMARY');
        fact(facts, 'Title', title);
        fact(facts, 'Starts', line(event, 'DTSTART'));
        fact(facts, 'Ends', line(event, 'DTEND'));
        fact(facts, 'Place', line(event, 'LOCATION'));
        fact(facts, 'Details', line(event, 'DESCRIPTION'));
        fact(facts, 'Web address', line(event, 'URL'));
        return result('calendar', 'A calendar entry' + (title ? ' called ' + quote(title) : '') +
            '. Your phone would offer to add it.', facts);
    }

    function payment(what, facts) {
        return result('payment', 'A payment request (' + what +
            '). A money app would fill in a payment for you to confirm.', facts);
    }

    // European bank transfer code: fixed lines beginning "BCD".
    function epc(lines) {
        const facts = [];
        fact(facts, 'Payee', lines[5]);
        fact(facts, 'Account (IBAN)', lines[6]);
        fact(facts, 'Amount', lines[7]);
        fact(facts, 'Reference', lines[9] || lines[10]);
        return payment('bank transfer', facts);
    }

    function oneTimePassword(s) {
        const u = parseUrl(s);
        const facts = [];
        if (u) {
            fact(facts, 'Account', unescapeUrl(u.pathname.replace(/^\/+/, '')));
            fact(facts, 'Issuer', u.searchParams.get('issuer'));
        }
        fact(facts, 'Holds a secret', 'Anyone who copies this code can make the same sign-in numbers. Do not share it.');
        return result('otp', 'A sign-in code setup. An authenticator app would add an account. It holds a secret.', facts);
    }

    function classify(s) {
        if (!s) return result('empty', 'There is nothing in this code.');
        if (s.startsWith('CB1:')) {
            return result('conductor-frame',
                'One frame of a moving Conductor code. The app needs to watch more frames to read it.');
        }
        const code = conductorCode(s);
        if (code) return code;

        const lines = s.split(/\r\n|\r|\n/);
        if (lines[0] === 'BCD' && /^00[12]$/.test(lines[1] || '') && lines.length >= 7) return epc(lines);
        if (/^BEGIN:VCARD/i.test(s)) {
            return contact(line(s, 'FN') || line(s, 'N').replace(/;+/g, ' ').trim(),
                line(s, 'TEL'), line(s, 'EMAIL'), line(s, 'URL'), line(s, 'ORG'));
        }
        if (/^BEGIN:(VCALENDAR|VEVENT)/i.test(s)) return calendar(s);

        const oneLine = lines.length === 1;
        const m = /^([a-z][a-z0-9+.-]+):([\s\S]*)$/i.exec(s);
        const scheme = m ? m[1].toLowerCase() : '';
        const rest = m ? m[2] : '';

        switch (scheme) {
        case 'http':
        case 'https':
            if (oneLine) return webAddress(s, s);
            break;
        case 'wifi':
            return wifi(rest);
        case 'tel':
            return phone(rest);
        case 'sms':
        case 'mms': {
            const [to, q] = splitQuery(rest.replace(/^\/\//, ''));
            return sms(to, q.body);
        }
        case 'smsto':
        case 'mmsto': {
            const at = rest.indexOf(':');
            return at < 0 ? sms(rest) : sms(rest.slice(0, at), rest.slice(at + 1));
        }
        case 'mailto': {
            const [to, q] = splitQuery(rest);
            return email(unescapeUrl(to) || q.to || '', q.subject, q.body);
        }
        case 'matmsg': {
            const f = fields(rest);
            return email(f.TO || '', f.SUB, f.BODY);
        }
        case 'geo':
            return place(rest);
        case 'mecard': {
            const f = fields(rest);
            return contact((f.N || '').replace(/,/g, ' '), f.TEL, f.EMAIL, f.URL, f.ORG);
        }
        case 'javascript':
        case 'vbscript':
            return result('script', 'A piece of program code written as an address. Opening it would run it in your browser.');
        case 'data': {
            const type = rest.split(/[;,]/)[0] || 'text/plain';
            const facts = [];
            fact(facts, 'Content type', type, MAX_NAME);
            return result('data', 'A file packed into an address. Opening it would show or save content carried in the code itself.', facts);
        }
        case 'otpauth':
        case 'otpauth-migration':
            return oneTimePassword(s);
        }

        if (scheme in PAY_SCHEMES) {
            const [to, q] = splitQuery(rest.replace(/^\/\//, ''));
            const facts = [];
            fact(facts, 'Pay to', q.pa || to);
            fact(facts, 'Name', q.pn || q.label);
            fact(facts, 'Amount', q.am || q.amount || q.value);
            fact(facts, 'Note', q.tn || q.message);
            return payment(PAY_SCHEMES[scheme], facts);
        }
        if (oneLine && s.length <= MAX_ADDRESS && /^www\.[^\s/]+\.[^\s]+$/i.test(s)) {
            return webAddress(s, 'http://' + s);
        }
        if (s.length <= 254 && /^[^\s@:/]+@[^\s@:/]+\.[a-z]{2,}$/i.test(s)) return email(s);
        if (scheme && oneLine && rest && !/\s/.test(rest)) {
            const facts = [];
            fact(facts, 'Kind of link', scheme + ':', MAX_NAME);
            fact(facts, 'Link', s, MAX_ADDRESS);
            return result('app', 'A link that opens an app. If your phone has an app for ' +
                quote(scheme + ':') + ' links, it would open it.', facts);
        }

        const facts = [];
        fact(facts, 'Length', s.length + ' characters');
        const link = /https?:\/\/[^\s"'<>]+/i.exec(s);
        if (link) fact(facts, 'Contains a web address', link[0], MAX_ADDRESS);
        return result('text', 'Plain text. There is nothing here to open.', facts);
    }

    return function explainCode(text) {
        const given = typeof text === 'string' ? text : '';
        const full = given.slice(0, MAX_FULL);
        const spell = c => '[U+' + c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0') + ']';
        let out;
        let hidden = false;
        let display = full;
        try {
            const kept = given.replace(EMOJI_JOINER, '\uE000');
            const clean = kept.replace(HIDDEN, '');
            // A byte-order mark at the very start is ordinary in a saved file.
            hidden = clean.length !== kept.replace(/^\uFEFF/, '').length;
            display = full.replace(EMOJI_JOINER, '\uE000').replace(HIDDEN, spell).replace(/\uE000/g, '\u200D');
            out = classify(clean.replace(/\uE000/g, '\u200D').trim());
        } catch (e) {
            out = result('text', 'Text this page could not work out.');
        }
        if (hidden) {
            out.facts.unshift({
                label: 'Invisible characters',
                value: 'The code holds characters that cannot be seen or that change the direction of text. They are left out above.'
            });
        }
        if (given.length > MAX_FULL) {
            out.facts.push({ label: 'Cut short', value: 'Only the first ' + MAX_FULL + ' characters are shown.' });
        }
        out.full = full;
        out.display = display;
        return out;
    };
})();
