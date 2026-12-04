(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    root.LlamaCalcState = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    const STATE_KEY = 'llamacmd_state_v1';
    const PROFILES_KEY = 'llamacmd_profiles_v1';
    const HASH_PREFIX = '#s=';
    const MODES = new Set(['cli', 'server']);
    const PLATFORMS = new Set(['linux', 'macos', 'windows']);
    const WINDOWS_SHELLS = new Set(['powershell', 'cmd']);

    function allFields(registry) {
        return [...registry.fields, ...registry.flags];
    }

    function emptyValue(field) {
        if (field.value.default !== undefined) return field.value.default;
        return ['boolean', 'action'].includes(field.value.type) ? false : '';
    }

    function isNonEmpty(field, value) {
        if (['boolean', 'action'].includes(field.value.type)) return Boolean(value);
        return value !== undefined && value !== null && String(value).trim() !== '';
    }

    function defaultState(registry) {
        return {
            mode: 'server',
            platform: 'linux',
            windowsShell: 'powershell',
            multiline: true,
            usePathExecutable: false,
            activeCategory: 'essentials',
            activePreset: 'plain',
            values: Object.fromEntries(allFields(registry).map(field => [field.id, emptyValue(field)]))
        };
    }

    function hydrateSnapshot(saved, registry) {
        const state = defaultState(registry);
        if (!saved || typeof saved !== 'object') return state;

        if (MODES.has(saved.mode)) state.mode = saved.mode;
        if (PLATFORMS.has(saved.platform)) state.platform = saved.platform;
        if (WINDOWS_SHELLS.has(saved.windowsShell)) state.windowsShell = saved.windowsShell;
        if (typeof saved.multiline === 'boolean') state.multiline = saved.multiline;
        if (typeof saved.usePathExecutable === 'boolean') state.usePathExecutable = saved.usePathExecutable;
        if (typeof saved.activeCategory === 'string' && saved.activeCategory) {
            state.activeCategory = saved.activeCategory;
        }
        if (typeof saved.activePreset === 'string' && saved.activePreset) {
            state.activePreset = saved.activePreset;
        }

        for (const field of allFields(registry)) {
            if (field.secret || saved[field.id] === undefined) continue;
            state.values[field.id] = ['boolean', 'action'].includes(field.value.type)
                ? Boolean(saved[field.id])
                : String(saved[field.id]);
        }
        return state;
    }

    function serializeSnapshot(state, registry) {
        const saved = {
            mode: MODES.has(state.mode) ? state.mode : 'server',
            platform: PLATFORMS.has(state.platform) ? state.platform : 'linux',
            windowsShell: WINDOWS_SHELLS.has(state.windowsShell) ? state.windowsShell : 'powershell',
            multiline: Boolean(state.multiline),
            usePathExecutable: Boolean(state.usePathExecutable),
            activeCategory: state.activeCategory || 'essentials',
            activePreset: state.activePreset || 'plain'
        };

        for (const field of allFields(registry)) {
            if (field.secret) continue;
            const value = state.values[field.id];
            if (isNonEmpty(field, value)) saved[field.id] = value;
        }
        return saved;
    }

    function loadState(storage, registry) {
        let saved;
        try {
            saved = JSON.parse(storage.getItem(STATE_KEY)) || {};
        } catch {
            return defaultState(registry);
        }
        return hydrateSnapshot(saved, registry);
    }

    function saveState(storage, state, registry) {
        storage.setItem(STATE_KEY, JSON.stringify(serializeSnapshot(state, registry)));
    }

    function toBase64Url(text) {
        if (typeof Buffer !== 'undefined') {
            return Buffer.from(text, 'utf8').toString('base64url');
        }
        const bytes = new TextEncoder().encode(text);
        let binary = '';
        for (const byte of bytes) binary += String.fromCharCode(byte);
        return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    }

    function fromBase64Url(encoded) {
        if (typeof Buffer !== 'undefined') {
            return Buffer.from(encoded, 'base64url').toString('utf8');
        }
        const padded = encoded.replace(/-/g, '+').replace(/_/g, '/')
            + '='.repeat((4 - (encoded.length % 4)) % 4);
        const binary = atob(padded);
        const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
        return new TextDecoder().decode(bytes);
    }

    function encodeStateToHash(state, registry) {
        const snapshot = serializeSnapshot(state, registry);
        delete snapshot.activeCategory;
        if (snapshot.mode === 'server') delete snapshot.mode;
        if (snapshot.platform === 'linux') delete snapshot.platform;
        if (snapshot.windowsShell === 'powershell') delete snapshot.windowsShell;
        if (snapshot.multiline === true) delete snapshot.multiline;
        if (snapshot.usePathExecutable === false) delete snapshot.usePathExecutable;
        if (snapshot.activePreset === 'plain') delete snapshot.activePreset;
        return `${HASH_PREFIX}${toBase64Url(JSON.stringify(snapshot))}`;
    }

    function decodeStateFromHash(hash, registry) {
        const raw = String(hash || '');
        if (!raw.startsWith(HASH_PREFIX)) return null;
        try {
            const parsed = JSON.parse(fromBase64Url(raw.slice(HASH_PREFIX.length)));
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
            return hydrateSnapshot(parsed, registry);
        } catch {
            return null;
        }
    }

    function loadProfiles(storage) {
        try {
            const parsed = JSON.parse(storage.getItem(PROFILES_KEY));
            return Array.isArray(parsed)
                ? parsed.filter(item => item && typeof item.id === 'string' && typeof item.name === 'string' && item.snapshot)
                : [];
        } catch {
            return [];
        }
    }

    function saveProfiles(storage, profiles) {
        storage.setItem(PROFILES_KEY, JSON.stringify(profiles));
    }

    function createProfile(name, state, registry, dependencies = {}) {
        const cleanName = String(name || '').trim();
        if (!cleanName) throw new Error('Profile name is required.');
        const id = dependencies.id
            ? dependencies.id()
            : (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `profile-${Date.now()}`);
        const updatedAt = dependencies.now ? dependencies.now() : new Date().toISOString();
        const snapshot = serializeSnapshot(state, registry);
        return { id, name: cleanName, updatedAt, snapshot };
    }

    function applyProfile(profile, registry) {
        return hydrateSnapshot(profile?.snapshot || {}, registry);
    }

    return {
        STATE_KEY,
        PROFILES_KEY,
        HASH_PREFIX,
        defaultState,
        emptyValue,
        hydrateSnapshot,
        serializeSnapshot,
        loadState,
        saveState,
        encodeStateToHash,
        decodeStateFromHash,
        loadProfiles,
        saveProfiles,
        createProfile,
        applyProfile
    };
});
