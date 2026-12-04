(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    root.LlamaCalcCommand = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    const SOURCE_SUPPLEMENTS = new Set(['hfFile', 'hfToken']);

    function filled(value) {
        return value !== undefined && value !== null && (typeof value === 'boolean' ? value : String(value).trim() !== '');
    }

    function argument(value) {
        return { kind: 'argument', value: String(value) };
    }

    function preferredFlag(flag) {
        return flag.serialization.preferredAlias || flag.canonical;
    }

    function pushGroup(segments, groups, values) {
        const normalized = values.map(String);
        for (const value of normalized) segments.push(argument(value));
        if (groups) groups.push({ kind: 'group', values: normalized });
    }

    function appendRegistered(segments, flag, value, groups = null) {
        switch (flag.serialization.emit) {
            case 'boolean':
                if (value) pushGroup(segments, groups, [preferredFlag(flag)]);
                break;
            case 'mapped':
                if (flag.serialization.map[value]) pushGroup(segments, groups, [flag.serialization.map[value]]);
                break;
            case 'pair':
                if (filled(value)) {
                    pushGroup(segments, groups, [preferredFlag(flag), String(value).trim()]);
                }
                break;
            case 'split-pair':
                if (filled(value)) {
                    const tokens = String(value).trim().split(/\s+/).filter(Boolean);
                    if (tokens.length) pushGroup(segments, groups, [preferredFlag(flag), ...tokens]);
                }
                break;
            case 'repeat-pair':
                if (filled(value)) {
                    for (const line of String(value).split(/\r?\n/)) {
                        const trimmed = line.trim();
                        if (trimmed) pushGroup(segments, groups, [preferredFlag(flag), trimmed]);
                    }
                }
                break;
            case 'raw-lines':
                appendRawLines(segments, value, groups);
                break;
            default:
                throw new Error(`Unknown serialization mode for ${flag.id}: ${flag.serialization.emit}`);
        }
    }

    function appendRawLines(segments, value, groups = null) {
        if (!filled(value)) return;
        for (const line of String(value).split(/\r?\n/)) {
            const trimmed = line.trim();
            if (trimmed) {
                segments.push({ kind: 'raw', value: trimmed });
                if (groups) groups.push({ kind: 'raw', value: trimmed });
            }
        }
    }

    function defaultExecutable(registry, state) {
        const full = registry.executables[state.platform]?.[state.mode] || registry.executables.linux[state.mode];
        if (!state.usePathExecutable) return full;
        return full.split(/[\\/]/).pop() || full;
    }

    function buildArguments(registry, state, validation = { errorsById: new Map(), warnings: [] }) {
        const values = state.values || {};
        const executableId = state.mode === 'server' ? 'serverPath' : 'cliPath';
        const executable = filled(values[executableId])
            ? String(values[executableId]).trim()
            : defaultExecutable(registry, state);
        const segments = [];
        const groups = [];
        const warnings = [...(validation.warnings || [])];

        const sources = registry.flags
            .filter(flag => flag.sourcePriority && filled(values[flag.id]))
            .sort((a, b) => a.sourcePriority - b.sourcePriority);
        const source = sources[0];
        if (source) {
            appendRegistered(segments, source, values[source.id], groups);
            if (source.id === 'hfRepo') {
                for (const id of ['hfFile', 'hfToken']) {
                    const supplement = registry.byId.get(id);
                    if (supplement && !validation.errorsById?.has(id)) {
                        appendRegistered(segments, supplement, values[id], groups);
                    }
                }
            }
        }

        const skip = new Set([
            ...registry.flags.filter(flag => flag.sourcePriority).map(flag => flag.id),
            ...SOURCE_SUPPLEMENTS
        ]);

        if (filled(values.dflashModel)) {
            const draftModel = registry.byId.get('specDraftModel');
            const specType = registry.byId.get('specType');
            if (draftModel && specType) {
                appendRegistered(segments, draftModel, values.dflashModel, groups);
                appendRegistered(segments, specType, 'draft-dflash', groups);
                skip.add('specDraftModel');
                skip.add('specType');
                const hasDraftConflictWarning = warnings.some(item => [
                    'draft-source-conflict',
                    'dflash-type-override',
                    'dflash-override'
                ].includes(item.id));
                const hasConflictingType = filled(values.specType) && values.specType !== 'draft-dflash';
                if ((filled(values.specDraftModel) || hasConflictingType) && !hasDraftConflictWarning) {
                    warnings.push({
                        id: 'dflash-override',
                        fieldId: 'dflashModel',
                        severity: 'warning',
                        message: 'DFlash model path overrides the generic Draft model path and Spec type fields.'
                    });
                }
            }
        }

        for (const flag of registry.flags) {
            if (skip.has(flag.id) || !flag.modes.includes(state.mode) || validation.errorsById?.has(flag.id)) continue;
            appendRegistered(segments, flag, values[flag.id], groups);
        }

        appendRawLines(segments, values.extraFlags, groups);

        const intentionalNoModel = ['help', 'version', 'cacheList', 'completionBash', 'listDevices']
            .some(id => Boolean(values[id]))
            || registry.flags.some(flag => flag.providesModel && flag.modes.includes(state.mode) && filled(values[flag.id]));
        if (!source && !intentionalNoModel) {
            warnings.push({
                id: 'missing-source',
                fieldId: 'modelPath',
                severity: 'warning',
                message: 'No model source selected. Add -m, -hf, -mu, or -dr unless this is intentional router-mode server usage.'
            });
        }

        return { executable, segments, groups, warnings };
    }

    return { buildArguments, appendRegistered, appendRawLines, defaultExecutable };
});
