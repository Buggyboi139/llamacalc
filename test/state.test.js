const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRegistry } = require('../lib/registry.js');
const {
    STATE_KEY,
    defaultState,
    loadState,
    saveState,
    encodeStateToHash,
    decodeStateFromHash,
    loadProfiles,
    saveProfiles,
    createProfile,
    applyProfile
} = require('../lib/state.js');

const data = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'flags.json'), 'utf8'));
const registry = createRegistry(data);

function memoryStorage(initial = {}) {
    const values = new Map(Object.entries(initial));
    return {
        getItem: key => values.has(key) ? values.get(key) : null,
        setItem: (key, value) => values.set(key, String(value)),
        removeItem: key => values.delete(key)
    };
}

test('default state contains UI defaults and every current field', () => {
    const state = defaultState(registry);

    assert.equal(state.mode, 'server');
    assert.equal(state.platform, 'linux');
    assert.equal(state.windowsShell, 'powershell');
    assert.equal(state.multiline, true);
    assert.equal(state.activeCategory, 'essentials');
    assert.equal(state.activePreset, 'plain');
    assert.equal(state.values.ctxSize, '');
    assert.equal(state.values.serverPath, '');
    assert.equal(state.values.extraFlags, '');
    assert.equal(state.values.dflashModel, '');
});

test('loads legacy values, supplies platform defaults, and preserves DFlash', () => {
    const storage = memoryStorage({
        [STATE_KEY]: JSON.stringify({
            mode: 'cli',
            ctxSize: '8192',
            dflashModel: '/old.gguf',
            multiline: false
        })
    });

    const state = loadState(storage, registry);

    assert.equal(state.mode, 'cli');
    assert.equal(state.platform, 'linux');
    assert.equal(state.windowsShell, 'powershell');
    assert.equal(state.multiline, false);
    assert.equal(state.values.ctxSize, '8192');
    assert.equal(state.values.dflashModel, '/old.gguf');
    assert.equal(state.activePreset, 'plain');
});

test('loads the saved preset selection', () => {
    const storage = memoryStorage({
        [STATE_KEY]: JSON.stringify({ activePreset: 'mtp' })
    });

    assert.equal(loadState(storage, registry).activePreset, 'mtp');
});

test('never loads or persists registry-marked secrets', () => {
    const storage = memoryStorage({
        [STATE_KEY]: JSON.stringify({ apiKey: 'loaded-secret', hfToken: 'loaded-token' })
    });
    const state = loadState(storage, registry);
    assert.equal(state.values.apiKey, '');
    assert.equal(state.values.hfToken, '');

    state.values.apiKey = 'saved-secret';
    state.values.hfToken = 'saved-token';
    state.values.ctxSize = '4096';
    saveState(storage, state, registry);

    const saved = JSON.parse(storage.getItem(STATE_KEY));
    assert.equal(saved.apiKey, undefined);
    assert.equal(saved.hfToken, undefined);
    assert.equal(saved.ctxSize, '4096');
});

test('persists the existing flat shape with platform controls', () => {
    const storage = memoryStorage();
    const state = defaultState(registry);
    state.platform = 'windows';
    state.windowsShell = 'cmd';
    state.activePreset = 'multiGpu';
    state.values.modelPath = 'C:\\Models\\one.gguf';

    saveState(storage, state, registry);
    const saved = JSON.parse(storage.getItem(STATE_KEY));

    assert.equal(saved.platform, 'windows');
    assert.equal(saved.windowsShell, 'cmd');
    assert.equal(saved.activePreset, 'multiGpu');
    assert.equal(saved.modelPath, 'C:\\Models\\one.gguf');
    assert.equal(saved.values, undefined);
});

test('invalid saved JSON falls back to defaults', () => {
    const state = loadState(memoryStorage({ [STATE_KEY]: '{broken' }), registry);
    assert.deepEqual(state, defaultState(registry));
});

test('saves sparse state omitting empty fields', () => {
    const storage = memoryStorage();
    const state = defaultState(registry);
    state.values.modelPath = '/models/a.gguf';
    saveState(storage, state, registry);

    const saved = JSON.parse(storage.getItem(STATE_KEY));
    assert.equal(saved.modelPath, '/models/a.gguf');
    assert.equal(saved.ctxSize, undefined);
    assert.ok(Object.keys(saved).length < 15);
});

test('encodes and decodes shareable URL hashes without secrets', () => {
    const state = defaultState(registry);
    state.mode = 'cli';
    state.usePathExecutable = true;
    state.values.modelPath = '/models/Qwen 3 · café.gguf';
    state.values.ctxSize = '32768';
    state.values.apiKey = 'super-secret';
    state.values.hfToken = 'hf-secret';

    const hash = encodeStateToHash(state, registry);
    assert.ok(hash.startsWith('#s='));
    const decoded = decodeStateFromHash(hash, registry);

    assert.equal(decoded.mode, 'cli');
    assert.equal(decoded.usePathExecutable, true);
    assert.equal(decoded.values.modelPath, '/models/Qwen 3 · café.gguf');
    assert.equal(decoded.values.ctxSize, '32768');
    assert.equal(decoded.values.apiKey, '');
    assert.equal(decoded.values.hfToken, '');
    assert.equal(decodeStateFromHash('#invalid', registry), null);
});

test('creates, persists, and applies named local profiles without secrets', () => {
    const storage = memoryStorage();
    const state = defaultState(registry);
    state.values.modelPath = '/models/rig.gguf';
    state.values.gpuLayers = 'all';
    state.values.apiKey = 'never-save';

    const profile = createProfile('Dual 3090', state, registry);
    saveProfiles(storage, [profile]);
    const loaded = loadProfiles(storage);

    assert.equal(loaded.length, 1);
    assert.equal(loaded[0].name, 'Dual 3090');
    const restored = applyProfile(loaded[0], registry);
    assert.equal(restored.values.modelPath, '/models/rig.gguf');
    assert.equal(restored.values.gpuLayers, 'all');
    assert.equal(restored.values.apiKey, '');
});

module.exports = { memoryStorage };
