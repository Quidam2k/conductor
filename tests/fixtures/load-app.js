// Loads the app's real source files into a fresh global scope in plain Node,
// the way a page's <script> tags do, so tests of code with no DOM need no
// browser. `sources` lets a test load an older copy of a file.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const docs = path.join(__dirname, '..', '..', 'docs');
const FILES = ['lib/pako.min.js', 'js/boundedGunzip.js', 'js/models.js', 'js/eventEncoder.js', 'js/eventSigning.js'];

/** Stand-in badge words: 1,024 distinct ones per list, no meaning. */
const STAND_IN_WORDS = `
    const BADGE_ADJECTIVES = Array.from({ length: 1024 }, (_, i) => 'adj' + i.toString(36));
    const BADGE_NOUNS = Array.from({ length: 1024 }, (_, i) => 'noun' + i.toString(36));`;

/**
 * @param {Object} [opts]
 * @param {string[]} [opts.files] - paths under docs/, in load order
 * @param {string[]} [opts.sources] - source texts to run instead of files
 * @param {Object} [opts.globals] - extra or replaced globals (crypto: undefined removes it)
 * @returns {(expression: string) => any} evaluates an expression in that scope
 */
function loadApp({ files = FILES, sources, globals = {} } = {}) {
    const context = vm.createContext({
        crypto: globalThis.crypto, btoa, atob, TextEncoder, TextDecoder,
        console: { log() {}, warn() {}, error() {} },
        ...globals,
    });
    const run = (code, filename) => vm.runInContext(code, context, { filename });
    run(STAND_IN_WORDS, 'stand-in-words.js');
    const texts = sources || files.map(f => fs.readFileSync(path.join(docs, f), 'utf8'));
    texts.forEach((text, i) => run(text, sources ? 'source-' + i : files[i]));
    return (expression) => run(expression, 'test-expression');
}

module.exports = { loadApp, docs };
