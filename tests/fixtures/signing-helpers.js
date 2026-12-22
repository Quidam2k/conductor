// Scripts and keys for the signing tests, made with WebCrypto directly so a
// test can also sign what the app itself would refuse to sign.
const { webcrypto } = require('crypto');

const START = '2031-01-01T12:00:00.000Z';
const ALG = { name: 'ECDSA', hash: 'SHA-256' };
const b64 = (bytes) => Buffer.from(bytes).toString('base64url');

/** A script object with `steps` steps, five seconds apart. */
function script(extra = {}, steps = 2) {
    const t0 = Date.parse(START);
    return {
        title: 'Freeze', startTime: START, timezone: 'UTC',
        timeline: Array.from({ length: steps }, (_, i) => ({
            time: new Date(t0 + i * 5000).toISOString(), action: 'Step ' + (i + 1),
        })),
        ...extra,
    };
}

async function newSigner(name = 'Big March') {
    const pair = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const key = b64(await webcrypto.subtle.exportKey('raw', pair.publicKey));
    return { key, name, privateKey: pair.privateKey };
}

/** Sign any text at all: `body` is a JSON object text, sig is put at the end. */
async function signRaw(body, signer) {
    const sig = await webcrypto.subtle.sign(ALG, signer.privateKey, new TextEncoder().encode(body));
    return body.slice(0, -1) + ',"sig":"' + b64(sig) + '"}';
}

const ev = (signer, extra = {}) => ({ k: signer.key, n: signer.name, s: 'abcd2345', r: 1, t: 32000000, ...extra });

module.exports = { START, b64, script, newSigner, signRaw, ev };
