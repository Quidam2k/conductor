const zlib = require('zlib');

// Zips for the pack specs. Built in Node so a test can lie in the headers.

const MB = 1024 * 1024;
const text = (v) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v));

/**
 * Zip builder that can lie. file: { name, data, deflate, declared }
 * declared = the uncompressed size written in the headers.
 */
function buildZip(files) {
    const locals = [], centrals = [];
    let offset = 0;
    for (const f of files) {
        const name = Buffer.from(f.name);
        const body = f.deflate ? zlib.deflateRawSync(f.data) : f.data;
        const declared = f.declared === undefined ? f.data.length : f.declared;
        const lh = Buffer.alloc(30);
        lh.writeUInt32LE(0x04034b50, 0);
        lh.writeUInt16LE(f.deflate ? 8 : 0, 8);
        lh.writeUInt32LE(body.length, 18);
        lh.writeUInt32LE(declared, 22);
        lh.writeUInt16LE(name.length, 26);
        const ce = Buffer.alloc(46);
        ce.writeUInt32LE(0x02014b50, 0);
        ce.writeUInt16LE(f.deflate ? 8 : 0, 10);
        ce.writeUInt32LE(body.length, 20);
        ce.writeUInt32LE(declared, 24);
        ce.writeUInt16LE(name.length, 28);
        ce.writeUInt32LE(offset, 42);
        locals.push(lh, name, body);
        centrals.push(ce, name);
        offset += 30 + name.length + body.length;
    }
    const cd = Buffer.concat(centrals);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(files.length, 8);
    eocd.writeUInt16LE(files.length, 10);
    eocd.writeUInt32LE(cd.length, 12);
    eocd.writeUInt32LE(offset, 16);
    return Buffer.concat([...locals, cd, eocd]).toString('base64');
}

const CUE = { name: 'a.mp3', data: Buffer.alloc(500, 7) };
const manifestOf = (extra) => ({ id: 'probe', name: 'Probe', version: '1.0.0', cues: { a: 'a.mp3' }, ...extra });
const packOf = (manifest, ...files) => buildZip([{ name: 'manifest.json', data: text(manifest) }, ...files]);

module.exports = { MB, text, buildZip, CUE, manifestOf, packOf };
