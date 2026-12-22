/**
 * Conductor PWA - Bounded inflate
 *
 * Links, packs and beams come from strangers, and a few KB of compressed data
 * can unpack to gigabytes. Everything the app inflates from outside goes
 * through here: it streams, and stops as soon as the output passes the cap.
 *
 * Requires: pako.min.js
 */

/**
 * Inflate with a hard output cap.
 * @param {Uint8Array} bytes - Compressed data
 * @param {number} maxBytes - Most bytes the output may have
 * @param {{raw?: boolean}} [opts] - raw: headerless deflate (zip entries) instead of gzip
 * @returns {Uint8Array}
 * @throws {Error} If the data is not valid, or passes the cap (error.tooLarge is true)
 */
function boundedGunzip(bytes, maxBytes, opts) {
    const inflator = new pako.Inflate({ raw: !!(opts && opts.raw) });
    const chunks = [];
    let total = 0;
    let tooLarge = false;
    inflator.onData = (chunk) => {
        if (tooLarge) return;
        total += chunk.length;
        if (total > maxBytes) { tooLarge = true; return; }
        chunks.push(chunk);
    };
    // Feed in small slices so we can stop between them once the cap trips.
    const SLICE = 16 * 1024;
    for (let i = 0; i < bytes.length && !tooLarge; i += SLICE) {
        inflator.push(bytes.subarray(i, i + SLICE), i + SLICE >= bytes.length);
        if (inflator.err) throw new Error(inflator.msg || 'invalid compressed data');
    }
    if (tooLarge) {
        const err = new Error('Data too large (possible zip bomb)');
        err.tooLarge = true;
        throw err;
    }
    if (!inflator.ended) throw new Error('truncated compressed data');
    const out = new Uint8Array(total);
    let off = 0;
    for (const c of chunks) { out.set(c, off); off += c.length; }
    return out;
}
