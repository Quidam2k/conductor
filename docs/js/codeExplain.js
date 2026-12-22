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
    const MAX_REPEATS = 10;
    const MAX_HOST = 253;

    // Characters that reorder text or cannot be seen. Tab and line breaks are kept.
    // An emoji matches whole first (group 1): the joiners inside one are ordinary.
    const EMOJI_OR_HIDDEN = /(\p{Extended_Pictographic}(?:\p{Emoji_Modifier}|[\uFE0E\uFE0F]|\u200D(?=\p{Extended_Pictographic}))*|[0-9#*]\uFE0F?\u20E3)|[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\p{Default_Ignorable_Code_Point}\u2028\u2029\u2800\uFFF9-\uFFFB]/gu;

    function replaceHidden(s, by) {
        return s.replace(EMOJI_OR_HIDDEN, (c, emoji) => emoji || by(c));
    }

    const HOME_HOSTS = { 'quidam2k.github.io': '/conductor/', 'flashconductor.github.io': '/' };

    // Endings under which the owner's name is one label further left.
    const SUFFIXES = new Set((
        'co.uk org.uk ac.uk gov.uk me.uk net.uk ltd.uk plc.uk sch.uk nhs.uk ' +
        'co.jp ne.jp or.jp ac.jp go.jp com.au net.au org.au edu.au gov.au co.nz net.nz org.nz govt.nz ' +
        'co.za org.za com.br net.br org.br gov.br com.ar com.mx org.mx com.co com.cn net.cn org.cn gov.cn ' +
        'com.hk com.tw com.sg com.my co.in net.in org.in gov.in co.kr or.kr co.il org.il com.tr com.pl ' +
        'com.ua co.id or.id co.th in.th com.ph com.vn com.pk com.ng co.ke com.pe com.ve com.ec com.uy ' +
        'com.sa com.eg co.at or.at com.es com.pt com.gr com.ro gob.mx gob.ar gob.es gouv.fr ' +
        // Sold like a country's ending, by a company.
        'uk.com us.com eu.com de.com gb.com gb.net uk.net ru.com cn.com br.com sa.com za.com jpn.com co.com com.de'
    ).split(' '));

    // Hosts where anyone can have a name of their own in front.
    const SHARED_SUFFIXES = new Set((
        'github.io gitlab.io pages.dev web.app firebaseapp.com netlify.app vercel.app workers.dev ' +
        'herokuapp.com onrender.com glitch.me repl.co replit.app replit.dev surge.sh appspot.com ' +
        'run.app cloudfront.net azurewebsites.net azurestaticapps.net azureedge.net cloudapp.azure.com ' +
        'blob.core.windows.net web.core.windows.net s3.amazonaws.com amplifyapp.com elasticbeanstalk.com ' +
        'googleusercontent.com wordpress.com wixsite.com weebly.com webflow.io framer.app framer.website ' +
        'framer.ai canva.site my.canva.site squarespace.com strikingly.com mystrikingly.com notion.site carrd.co ' +
        'godaddysites.com square.site jimdosite.com myshopify.com sharepoint.com substack.com tumblr.com ' +
        'typeform.com jotform.com bubbleapps.io softr.app lovable.app gitbook.io ondigitalocean.app ' +
        'digitaloceanspaces.com b-cdn.net altervista.org 000webhostapp.com ' +
        'neocities.org trycloudflare.com ngrok.io ngrok.app ngrok.dev ngrok-free.app ngrok-free.dev loca.lt ' +
        'duckdns.org ddns.net hopto.org r2.dev fly.dev deno.dev translate.goog'
    ).split(' '));

    // Hosts that show pages by anyone, each at its own path.
    const SHARED_HOSTS = new Set((
        'sites.google.com docs.google.com drive.google.com forms.gle script.google.com storage.googleapis.com ' +
        'firebasestorage.googleapis.com raw.githubusercontent.com gist.github.com onedrive.live.com 1drv.ms ' +
        'dropbox.com linktr.ee t.me telegra.ph medium.com ipfs.io forms.office.com'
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

    // A long host name is cut at the front: who it belongs to stands at its end.
    function shortHost(host) {
        return host.length > MAX_NAME ? '…' + host.slice(-MAX_NAME) : host;
    }

    function unescapeUrl(s) {
        try { return decodeURIComponent(s); } catch (e) { return s; }
    }

    // A stranger's short text quoted inside one of our sentences. No quote mark
    // in it can end ours and carry on in our voice.
    function quote(value) {
        return '“' + cut(String(value).replace(/\s+/g, ' ').replace(/["\u201C-\u201F\u00AB\u00BB\u2033\u2036\u275D\u275E\u300C-\u300F\u301D-\u301F\uFF02]/g, '\'').trim(), MAX_NAME) + '”';
    }

    function fact(facts, label, value, max) {
        if (value === undefined || value === null || String(value) === '') return;
        facts.push({ label, value: cut(value, max || MAX_VALUE) });
    }

    // One fact for each of several values under the same name.
    function eachFact(facts, label, values, max) {
        values.slice(0, MAX_REPEATS).forEach(v => fact(facts, label, v, max));
        if (values.length > MAX_REPEATS) fact(facts, label, 'and ' + (values.length - MAX_REPEATS) + ' more');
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

    // Where a listed ending starts in a host name, or -1. The longest one wins.
    function suffixAt(labels, ...lists) {
        // Blogspot has one ending for every country.
        if (/(^|\.)blogspot\.(com?\.)?[a-z]{2,3}$/.test(labels.join('.'))) return labels.lastIndexOf('blogspot');
        for (let i = Math.max(0, labels.length - 4); i < labels.length; i++) {
            const ending = labels.slice(i).join('.');
            if (lists.some(list => list.has(ending))) return i;
        }
        return -1;
    }

    // The part of the host where anyone can publish, or null.
    function sharedPart(host) {
        const bare = host.replace(/^www\./, '');
        if (SHARED_HOSTS.has(bare)) return bare;
        const labels = host.split('.');
        const at = isNumberHost(host) ? -1 : suffixAt(labels, SHARED_SUFFIXES);
        return at > 0 ? labels.slice(at).join('.') : null;
    }

    // The part of a host name that someone registered, or null when this short
    // list cannot tell.
    function ownerOf(host) {
        if (isNumberHost(host)) return null;
        const labels = host.split('.');
        if (labels.length < 2 || labels.some(l => !l) || SHARED_HOSTS.has(host.replace(/^www\./, ''))) return null;
        const at = suffixAt(labels, SUFFIXES, SHARED_SUFFIXES);
        if (at >= 0) return at === 0 ? null : labels.slice(at - 1).join('.');
        const [second, last] = labels.slice(-2);
        // An unlisted country ending such as "com.xx".
        if (last.length === 2 && /^(com|co|net|org|gov|gob|gouv|gv|edu|ac|or|ne|go|mil)$/.test(second)) return null;
        // Regional storage addresses put the owner in places this list misses.
        if (/\.(amazonaws\.com|windows\.net|googleapis\.com)$/.test(host)) return null;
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
        const shared = sharedPart(host);
        if (owner) fact(facts, 'This address belongs to', owner);
        else fact(facts, 'Host', host);
        if (shared && !isOurs(u)) fact(facts, 'Shared host', 'Anyone can publish pages on ' + shared + '.');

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
                quote(before) + ' is not where this goes. The address goes to ' + host + '.');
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

    // True for an address of Conductor itself.
    function isOurs(u) {
        const home = Object.prototype.hasOwnProperty.call(HOME_HOSTS, u.hostname) && HOME_HOSTS[u.hostname];
        return !!home && u.protocol === 'https:' && !u.port && !u.username && !u.password &&
            (u.pathname + '/').startsWith(home);
    }

    function parseUrl(s) {
        try { return new URL(s); } catch (e) { return null; }
    }

    // `typed` is the address with its https:// or http://; `s` is how it was given.
    function webAddress(s, typed) {
        // Before anything else looks at it: a huge name takes many seconds.
        if (writtenHost(typed).length > MAX_HOST * 4) {
            return result('text', 'Text that starts like a web address, but the name in it is too long to be one.');
        }
        const u = parseUrl(typed);
        if (!u || !u.hostname || u.hostname.length > MAX_HOST + 1) {
            return result('text', 'Text that starts like a web address but cannot be read as one.');
        }
        const facts = [];
        fact(facts, 'Address', s, MAX_ADDRESS);
        addressFacts(facts, u, typed);
        const fullHost = u.hostname.replace(/\.+$/, '');
        const host = shortHost(fullHost);

        const inside = conductorCode(u.hash.slice(1));
        if (inside) {
            inside.facts = facts;
            if (!isOurs(u)) {
                fact(facts, 'Someone else’s address',
                    'The address belongs to someone else. Only the Conductor code in it is read.');
                inside.sentence = 'A web address on ' + host + ', with a Conductor code in it. This app reads only the code' +
                    (inside.kind === 'conductor-locked' ? ', which takes a password to open.' : '.');
            }
            return inside;
        }
        const owner = ownerOf(fullHost);
        return result('web', 'A web address. Opening it would load a page from ' + host +
            (owner && owner !== fullHost ? ', which belongs to ' + shortHost(owner) : '') + '.' +
            (sharedPart(fullHost) && !isOurs(u) ? ' Anyone can publish pages there.' : ''), facts);
    }

    // Endings that make a bare name an address even with nothing after it. Any
    // two letters count too: those are countries.
    const COMMON_ENDINGS = new Set((
        'com net org info biz name pro edu gov mil int mobi asia travel jobs app dev xyz top site online club shop ' +
        'store live link click page cloud zip mov tech space website fun icu vip work life world today news email ' +
        'group team events media agency digital network chat social art blog design studio games gift promo sale ' +
        'deals money cash finance bank loan loans credit bid win bet casino support help services solutions systems ' +
        'download review stream watch video photos press lol cam monster quest bond cfd cyou sbs rest best buzz men ' +
        'party trade date webcam ninja guru zone one run fit health care church school academy'
    ).split(' '));

    // A web address typed without https://, such as "bit.ly/3xyz". Phones open these.
    // Without a path it could be a file name or two sentences run together.
    function isBareAddress(s) {
        const m = /^(?:[^\s.\/?#@:\\<>"']+\.)+(\p{L}{2,24}|xn--[a-z0-9-]+)\.?(:\d{1,5})?([\/?#]\S*)?$/iu.exec(s);
        if (!m) return /^\d{1,3}(\.\d{1,3}){3}(:\d{1,5}|(:\d{1,5})?\/\S*)$/.test(s);
        const ending = m[1];
        return !!(m[2] || m[3]) || /^xn--|[^\x00-\x7F]/i.test(ending) ||
            (!/^[A-Z][a-z]/.test(ending) && (ending.length === 2 || COMMON_ENDINGS.has(ending.toLowerCase())));
    }

    // Every web address inside a longer text.
    function addressesIn(text) {
        const found = [];
        for (const word of text.slice(0, MAX_FULL).split(/[\s"'<>()\[\]{},;|]+/)) {
            const m = /https?:\/\/\S+/i.exec(word);
            const plain = word.replace(/[.!?:]+$/, '');
            if (m) found.push(m[0]);
            else if (plain.length <= MAX_ADDRESS && isBareAddress(plain)) found.push(plain);
        }
        return [...new Set(found)];
    }

    // ─── Other kinds of code ────────────────────────────────────────────────

    // "S:name;P:pass\;word;;" → { S: ['name'], P: ['pass;word'] }
    function fields(body) {
        const out = Object.create(null);
        const add = () => { if (key !== null) (out[key] = out[key] || []).push(buf); };
        let key = null, buf = '';
        for (let i = 0; i < body.length; i++) {
            const c = body[i];
            if (c === '\\' && i + 1 < body.length) buf += body[++i];
            else if (c === ':' && key === null) { key = buf.trim().toUpperCase(); buf = ''; }
            else if (c === ';') {
                add();
                key = null;
                buf = '';
            } else buf += c;
        }
        add();
        return out;
    }

    // Names in lower case; a name given twice keeps both values, "one, two".
    function query(part) {
        const out = Object.create(null);
        for (const pair of part.split('&')) {
            const eq = pair.indexOf('=');
            if (eq <= 0) continue;
            const name = unescapeUrl(pair.slice(0, eq)).toLowerCase();
            const value = unescapeUrl(pair.slice(eq + 1));
            out[name] = name in out ? out[name] + ', ' + value : value;
        }
        return out;
    }

    function splitQuery(rest, start = /\?/) {
        const q = rest.search(start);
        return q < 0 ? [rest, {}] : [rest.slice(0, q), query(rest.slice(q + 1))];
    }

    // The first value of a vCard or calendar line such as "TEL;TYPE=CELL:123".
    function line(text, name) {
        return lines(text, name)[0] || '';
    }

    // All of them: a card can hold a second number or address.
    function lines(text, name) {
        const all = text.matchAll(new RegExp('^(?:[\\w-]+\\.)?' + name + '(?:;[^:\\r\\n]*)?:(.*)$', 'gim'));
        return Array.from(all, m => m[1].trim().replace(/\\([,;\\])/g, '$1')).filter(Boolean);
    }

    function wifi(rest) {
        const { S = [], T = [], P = [], H = [] } = fields(rest);
        const facts = [];
        const open = !T[0] || /^nopass$/i.test(T[0]);
        eachFact(facts, 'Network name', S);
        fact(facts, 'Security', open ? 'none (no password)' : T[0]);
        eachFact(facts, 'Password', P);
        if (/^true$/i.test(H[0] || '')) fact(facts, 'Hidden network', 'yes');
        return result('wifi', S[0] ? 'Your phone would join the Wi-Fi network ' + quote(S[0]) + '.'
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

    function email(to, subject, body, copyTo, hiddenCopyTo) {
        const facts = [];
        fact(facts, 'To', to);
        fact(facts, 'Copy to', copyTo);
        fact(facts, 'Hidden copy to', hiddenCopyTo);
        fact(facts, 'Subject', subject);
        fact(facts, 'Message', body);
        return result('email', 'Your phone would start an email to ' + quote(to) +
            (copyTo || hiddenCopyTo ? ', with a copy to someone else.' : '.'), facts);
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

    function contact(name, tels, mails, sites, org) {
        const facts = [];
        fact(facts, 'Name', name);
        fact(facts, 'Organisation', org);
        eachFact(facts, 'Phone', tels);
        eachFact(facts, 'Email', mails);
        eachFact(facts, 'Web address', sites);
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
    function epc(row) {
        const facts = [];
        fact(facts, 'Payee', row[5]);
        fact(facts, 'Account (IBAN)', row[6]);
        fact(facts, 'Amount', row[7]);
        fact(facts, 'Reference', row[9] || row[10]);
        return payment('bank transfer', facts);
    }

    // Swiss QR bill: fixed lines beginning "SPC".
    function swissBill(row) {
        const facts = [];
        fact(facts, 'Payee', row[5]);
        fact(facts, 'Account (IBAN)', row[3]);
        fact(facts, 'Amount', [row[18], row[19]].filter(Boolean).join(' '));
        fact(facts, 'Reference', row[28]);
        fact(facts, 'Note', row[29]);
        return payment('Swiss QR bill', facts);
    }

    // "5913Name of shop" → { 59: 'Name of shop' }: two digits of name, two of length.
    function numberedParts(s) {
        const out = {};
        for (let i = 0; i + 4 <= s.length;) {
            const head = /^(\d\d)(\d\d)$/.exec(s.slice(i, i + 4));
            if (!head) break;
            out[head[1]] = s.slice(i + 4, i + 4 + Number(head[2]));
            i += 4 + Number(head[2]);
        }
        return out;
    }

    // The payment code shops show in much of the world (EMV); Pix is Brazil's.
    function shopPayment(s) {
        const part = numberedParts(s);
        const pix = Object.values(part).find(v => /^0014br\.gov\.bcb\.pix/i.test(v));
        const facts = [];
        fact(facts, 'Payee', part[59]);
        fact(facts, 'City', part[60]);
        fact(facts, 'Amount', part[54]);
        if (pix) {
            const inside = numberedParts(pix);
            fact(facts, 'Pix key', inside['01']);
            fact(facts, 'Note', inside['02']);
            fact(facts, 'Web address', inside['25']);
        }
        return payment(pix ? 'Pix' : 'shop payment code', facts);
    }

    function moneyLink(scheme, rest) {
        const [target, q] = splitQuery(rest.replace(/^\/\//, ''));
        const facts = [];
        const used = ['pa', 'pn', 'label', 'am', 'amount', 'value', 'tn', 'message'];
        // ethereum:<token contract>@1/transfer?address=<who gets it>&uint256=<how much>
        const call = scheme === 'ethereum' ? /^(?:pay-)?([^@/]*)(?:@[^/]*)?\/(.+)$/.exec(target) : null;
        if (call) {
            used.push('address', 'uint256');
            fact(facts, 'Pay to', q.address);
            fact(facts, 'Token contract', call[1]);
            fact(facts, 'Contract action', call[2]);
            fact(facts, 'Amount', q.uint256);
        } else {
            fact(facts, 'Pay to', q.pa || target);
        }
        fact(facts, 'Name', q.pn || q.label);
        fact(facts, 'Amount', q.am || q.amount || q.value);
        fact(facts, 'Note', q.tn || q.message);
        // Whatever else it asks for, such as a second way to pay.
        eachFact(facts, 'Also says', Object.keys(q).filter(k => !used.includes(k)).map(k => k + ' = ' + q[k]));
        return payment(PAY_SCHEMES[scheme], facts);
    }

    // Codes that sign a device in to an account that already exists.
    const LINKING = [
        [/^(sgnl:\/\/linkdevice|tsdevice:)/i, 'Signal'],
        [/^tg:\/\/login/i, 'Telegram'],
        [/^(2@[^,\s]+(,[^,\s]+){2,}$|https:\/\/wa\.me\/settings\/linked_devices)/i, 'WhatsApp'],
        [/^https:\/\/(www\.|ptb\.|canary\.)?discord(app)?\.com\/ra\//i, 'Discord'],
        [/^https:\/\/s\.team\/q\//i, 'Steam'],
        [/^FIDO:\/\d/i, '']
    ];

    function accountLink(s) {
        const known = LINKING.find(([start]) => start.test(s));
        if (!known) return null;
        const facts = [];
        fact(facts, 'Code', s, MAX_ADDRESS);
        return result('account-link', 'A code that signs another device in' +
            (known[1] ? ' to your ' + known[1] + ' account' : ' to one of your accounts, with a passkey') +
            '. Using it can give someone else access to that account.', facts);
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

        const row = s.split(/\r\n|\r|\n/);
        if (row[0] === 'BCD' && /^00[12]$/.test(row[1] || '') && row.length >= 7) return epc(row);
        if (row[0] === 'SPC' && /^02\d\d$/.test(row[1] || '')) return swissBill(row);
        if (/^0002\d\d\d{4}/.test(s) && /6304[0-9A-F]{4}$/i.test(s)) return shopPayment(s);
        if (/^(lnbc|lntb|lnurl1)[0-9a-z]{6,}$/i.test(s)) {
            const facts = [];
            fact(facts, 'Code', s, MAX_ADDRESS);
            return payment('Lightning', facts);
        }
        if (/^BEGIN:VCARD/i.test(s)) {
            const card = s.replace(/(\r\n|\r|\n)[ \t]/g, ''); // long lines are folded
            return contact(line(card, 'FN') || line(card, 'N').replace(/;+/g, ' ').trim(),
                lines(card, 'TEL'), lines(card, 'EMAIL'), lines(card, 'URL'), line(card, 'ORG'));
        }
        if (/^BEGIN:(VCALENDAR|VEVENT)/i.test(s)) return calendar(s);
        const linking = accountLink(s);
        if (linking) return linking;

        // Browsers drop tabs and line breaks inside an address, so "java<tab>script:"
        // is still a script.
        const oneLine = row.length === 1;
        const m = /^([a-z][a-z0-9+.\-\t\r\n]+):([\s\S]*)$/i.exec(s);
        const scheme = m ? m[1].replace(/[\t\r\n]/g, '').toLowerCase() : '';
        const rest = m ? m[2] : '';

        switch (scheme) {
        case 'http':
        case 'https':
            if (oneLine) return webAddress(s, s.replace(/\t/g, ''));
            break;
        case 'urlto':
            if (oneLine && /^https?:/i.test(rest)) return webAddress(rest, rest);
            break;
        case 'lpa': {
            const facts = [];
            fact(facts, 'Server', rest.split('$')[1]);
            return result('esim', 'A code that sets up a mobile phone plan (an eSIM) on your phone.', facts);
        }
        case 'wifi':
            return wifi(rest);
        case 'tel':
            return phone(rest);
        case 'sms':
        case 'mms': {
            const [to, q] = splitQuery(rest.replace(/^\/\//, ''), /[?&]/);
            return sms(to, q.body);
        }
        case 'smsto':
        case 'mmsto': {
            const at = rest.indexOf(':');
            return at < 0 ? sms(rest) : sms(rest.slice(0, at), rest.slice(at + 1));
        }
        case 'mailto': {
            const [to, q] = splitQuery(rest);
            return email([unescapeUrl(to), q.to].filter(Boolean).join(', '), q.subject, q.body, q.cc, q.bcc);
        }
        case 'matmsg': {
            const f = fields(rest);
            return email((f.TO || []).join(', '), (f.SUB || [])[0], (f.BODY || [])[0], (f.CC || []).join(', '), (f.BCC || []).join(', '));
        }
        case 'geo':
            return place(rest);
        case 'mecard': {
            const f = fields(rest);
            return contact((f.N || [''])[0].replace(/,/g, ' '), f.TEL || [], f.EMAIL || [], f.URL || [], (f.ORG || [])[0]);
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

        if (Object.prototype.hasOwnProperty.call(PAY_SCHEMES, scheme)) return moneyLink(scheme, rest);
        if (s.length <= 254 && /^[^\s@:/]+@[^\s@:/]+\.[a-z]{2,}$/i.test(s)) return email(s);
        const bare = s.replace(/^\/\//, '');
        if (oneLine && s.length <= MAX_ADDRESS && isBareAddress(bare)) return webAddress(s, 'http://' + bare);

        const facts = [];
        if (scheme && oneLine && rest && !/\s/.test(rest)) {
            fact(facts, 'Kind of link', scheme + ':', MAX_NAME);
            fact(facts, 'Link', s, MAX_ADDRESS);
            eachFact(facts, 'Contains a web address', addressesIn(unescapeUrl(rest)), MAX_ADDRESS);
            return result('app', 'A link that opens an app. If your phone has an app for ' +
                quote(scheme + ':') + ' links, it would open it.', facts);
        }

        fact(facts, 'Length', s.length + ' characters');
        const found = addressesIn(s);
        // An address broken over lines goes somewhere else than its first line says.
        const joined = /^https?$/.test(scheme) ? parseUrl(s.slice(0, MAX_FULL).replace(/[\t\r\n]/g, '')) : null;
        eachFact(facts, 'Contains a web address', found, MAX_ADDRESS);
        if (joined && joined.hostname) {
            fact(facts, 'Read as one line', 'Some apps leave out the line breaks and would open ' + cut(joined.hostname, MAX_HOST) + '.');
        }
        return result('text', 'Text this app does not recognise.' +
            (found.length ? ' There is a web address in it.' : ''), facts);
    }

    return function explainCode(text) {
        const given = typeof text === 'string' ? text : '';
        const full = given.slice(0, MAX_FULL);
        const spell = c => '[U+' + c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0') + ']';
        let hidden = false;
        // Everything said goes through here, last of all: characters written as
        // %E2%80%AE only turn up once a value has been decoded.
        const clean = (value) => replaceHidden(value, () => { hidden = true; return ''; });
        let out;
        let display = full;
        try {
            display = replaceHidden(full, spell);
            // A byte-order mark at the very start is ordinary in a saved file.
            out = classify(clean(given.replace(/^\uFEFF/, '')).trim());
            out.sentence = clean(out.sentence);
            out.facts.forEach(f => { f.value = clean(f.value); });
        } catch (e) {
            out = result('text', 'Text this page could not work out.');
        }
        if (hidden) {
            out.facts.unshift({
                label: 'Invisible characters',
                value: 'The code holds characters that cannot be seen or that change the direction of text. They are left out of the details.'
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
