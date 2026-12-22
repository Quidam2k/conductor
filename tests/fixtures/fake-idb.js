// Just enough IndexedDB for the app's small stores, in memory, for tests in
// plain Node: open/upgrade, one keyPath store, get/getAll/put/delete, and
// transactions that wait their turn and complete when their requests are done.
// Values are cloned.
function fakeIndexedDB() {
    const databases = new Map(); // name -> Map(store name -> { keyPath, rows })

    const request = (run, before) => {
        const req = { result: undefined, error: null };
        setImmediate(() => {
            if (before) before(req);
            try { req.result = run(); if (req.onsuccess) req.onsuccess({ target: req }); }
            catch (e) { req.error = e; if (req.onerror) req.onerror({ target: req }); }
        });
        return req;
    };

    const connect = (stores) => ({
        objectStoreNames: { contains: (n) => stores.has(n) },
        createObjectStore: (n, { keyPath }) => { stores.set(n, { keyPath, rows: new Map() }); },
        close() {},
        // Transactions run one after another, as a real database runs those
        // that write: a request waits until the transactions before it are done.
        transaction(name) {
            const store = stores.get(name);
            const { keyPath, rows } = store;
            const tx = { error: null };
            let left = 0;
            let waiting = [];
            let finish;
            const before = store.last || Promise.resolve();
            store.last = new Promise(resolve => { finish = resolve; });
            const settle = () => setImmediate(() => {
                if (left > 0 || !finish) return;
                finish();
                finish = null;
                if (tx.oncomplete) tx.oncomplete();
            });
            const step = (run) => {
                left++;
                const req = { result: undefined, error: null };
                const go = () => setImmediate(() => {
                    req.result = structuredClone(run());
                    if (req.onsuccess) req.onsuccess({ target: req });
                    left--;
                    settle();
                });
                if (waiting) waiting.push(go); else go();
                return req;
            };
            before.then(() => { const ready = waiting; waiting = null; ready.forEach(go => go()); settle(); });
            tx.objectStore = () => ({
                get: (k) => step(() => rows.get(k)),
                getAll: () => step(() => [...rows.values()]),
                put: (v) => { const copy = structuredClone(v); return step(() => { rows.set(copy[keyPath], copy); }); },
                delete: (k) => step(() => { rows.delete(k); }),
            });
            return tx;
        },
    });

    return {
        databases,
        open(name) {
            const fresh = !databases.has(name);
            if (fresh) databases.set(name, new Map());
            const db = connect(databases.get(name));
            return request(() => db, (req) => { req.result = db; if (fresh && req.onupgradeneeded) req.onupgradeneeded({ target: req }); });
        },
        deleteDatabase(name) { return request(() => { databases.delete(name); }); },
    };
}

module.exports = { fakeIndexedDB };
