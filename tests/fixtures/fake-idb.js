// Just enough IndexedDB for the app's small stores, in memory, for tests in
// plain Node: open/upgrade, one keyPath store, get/getAll/put/delete, and a
// transaction that completes when its requests are done. Values are cloned.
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
        transaction(name) {
            const { keyPath, rows } = stores.get(name);
            const tx = { error: null };
            let open = 0;
            const settle = () => setImmediate(() => { if (open === 0 && tx.oncomplete) { const f = tx.oncomplete; tx.oncomplete = null; f(); } });
            const step = (run) => {
                open++;
                const req = request(() => { open--; settle(); return structuredClone(run()); });
                return req;
            };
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
