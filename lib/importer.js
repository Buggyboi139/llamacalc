(function (root, factory) {
    const stateModule = typeof module === 'object' && module.exports
        ? require('./state.js')
        : root.LlamaCalcState;
    const api = factory(stateModule);
    if (typeof module === 'object' && module.exports) module.exports = api;
    root.LlamaCalcImporter = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (stateModule) {
    function looksLikeOption(token) {
        return /^--[A-Za-z0-9]/.test(token) || /^-[A-Za-z]/.test(token);
    }

    function stripLineContinuations(text) {
        return String(text || '')
            .replace(/[\\`^][ \t]*\r?\n[ \t]*/g, ' ')
            .replace(/\r?\n/g, ' ');
    }

    function tokenizeCommand(input) {
        const source = stripLineContinuations(input).trim();
        if (!source) return [];

        const tokens = [];
        let current = '';
        let inSingle = false;
        let inDouble = false;
        let hasToken = false;

        for (let i = 0; i < source.length; i += 1) {
            const ch = source[i];
            const next = source[i + 1];

            if (inSingle) {
                if (ch === "'" && next === "'") {
                    current += "'";
                    i += 1;
                } else if (ch === "'") {
                    inSingle = false;
                } else {
                    current += ch;
                }
                continue;
            }

            if (inDouble) {
                if (ch === '\\' && (next === '"' || next === '\\')) {
                    current += next;
                    i += 1;
                } else if (ch === '"') {
                    inDouble = false;
                } else {
                    current += ch;
                }
                continue;
            }

            if (/\s/.test(ch)) {
                if (hasToken) {
                    tokens.push(current);
                    current = '';
                    hasToken = false;
                }
                continue;
            }

            hasToken = true;
            if (ch === "'") {
                inSingle = true;
                continue;
            }
            if (ch === '"') {
                inDouble = true;
                continue;
            }
            if (ch === '\\' && next && (next === ' ' || next === "'" || next === '"' || next === '\\')) {
                // Keep Windows-style drive or relative paths intact (e.g., C:\Models\foo or .\llama-server.exe).
                const looksWindowsPath = /^[A-Za-z]:\\/.test(current + ch) || current === '.' || current.includes(':\\');
                if (!looksWindowsPath) {
                    current += next;
                    i += 1;
                    continue;
                }
            }
            current += ch;
        }

        if (hasToken) tokens.push(current);
        return tokens;
    }

    function detectExecutable(token, registry) {
        if (!token || looksLikeOption(token)) return null;
        const base = token.split(/[\\/]/).pop().toLowerCase();
        const isServer = /^llama-server(?:\.exe)?$/.test(base);
        const isCli = /^llama-cli(?:\.exe)?$/.test(base);
        const hasPathSep = token.includes('/') || token.includes('\\');
        if (!isServer && !isCli && !hasPathSep) return null;

        const mode = isCli ? 'cli' : isServer ? 'server' : null;
        const platformHint = base.endsWith('.exe') || token.includes('\\') ? 'windows' : null;
        const barePath = !hasPathSep && (isServer || isCli);
        const knownDefaults = new Set(
            Object.values(registry.executables || {}).flatMap(entry => Object.values(entry || {}))
        );
        const customPath = !barePath && !knownDefaults.has(token) ? token : '';

        return { mode, platformHint, barePath, customPath };
    }

    function matchChoiceValue(flag, rawValue) {
        const options = (flag.value?.options || []).map(opt => typeof opt === 'object' ? opt.value : opt);
        if (options.includes(rawValue)) return rawValue;
        const lower = String(rawValue).toLowerCase();
        const found = options.find(opt => String(opt).toLowerCase() === lower);
        return found !== undefined ? found : rawValue;
    }

    function parseCommand(input, registry, baseState = null) {
        const tokens = tokenizeCommand(input);
        const next = stateModule.defaultState(registry);
        if (baseState) {
            next.mode = baseState.mode || next.mode;
            next.platform = baseState.platform || next.platform;
            next.windowsShell = baseState.windowsShell || next.windowsShell;
            next.multiline = baseState.multiline !== undefined ? baseState.multiline : next.multiline;
            next.usePathExecutable = Boolean(baseState.usePathExecutable);
        }

        if (!tokens.length) {
            return { state: next, importedCount: 0, unknownFlags: [] };
        }

        let startIndex = 0;
        const execInfo = detectExecutable(tokens[0], registry);
        if (execInfo) {
            if (execInfo.mode) next.mode = execInfo.mode;
            if (execInfo.platformHint) next.platform = execInfo.platformHint;
            if (execInfo.barePath) next.usePathExecutable = true;
            else next.usePathExecutable = false;
            if (execInfo.customPath) {
                const execField = next.mode === 'cli' ? 'cliPath' : 'serverPath';
                next.values[execField] = execInfo.customPath;
            }
            startIndex = 1;
        }

        const unknownLines = [];
        let importedCount = 0;
        let sawServerOnly = false;
        let sawCliOnly = false;

        let index = startIndex;
        while (index < tokens.length) {
            let token = tokens[index];
            let inlineValue = null;

            if (token.startsWith('--') && token.includes('=')) {
                const eqIndex = token.indexOf('=');
                inlineValue = token.slice(eqIndex + 1);
                token = token.slice(0, eqIndex);
            }

            const flag = registry.byAlias.get(token);
            if (!flag) {
                const rawGroup = [tokens[index]];
                if (looksLikeOption(token) && inlineValue === null && index + 1 < tokens.length && !looksLikeOption(tokens[index + 1])) {
                    rawGroup.push(tokens[index + 1]);
                    index += 1;
                }
                unknownLines.push(rawGroup.join(' '));
                index += 1;
                continue;
            }

            if (flag.modes.length === 1) {
                if (flag.modes[0] === 'server') sawServerOnly = true;
                if (flag.modes[0] === 'cli') sawCliOnly = true;
            }

            const emit = flag.serialization.emit;
            if (emit === 'boolean') {
                next.values[flag.id] = true;
                importedCount += 1;
                index += 1;
                continue;
            }

            if (emit === 'mapped') {
                const entry = Object.entries(flag.serialization.map || {}).find(([, alias]) => alias === token);
                if (entry) {
                    next.values[flag.id] = entry[0];
                    importedCount += 1;
                }
                index += 1;
                continue;
            }

            if (emit === 'split-pair') {
                if (inlineValue !== null) {
                    next.values[flag.id] = inlineValue;
                    importedCount += 1;
                    index += 1;
                } else {
                    const first = tokens[index + 1];
                    const second = tokens[index + 2];
                    if (first !== undefined && second !== undefined) {
                        next.values[flag.id] = `${first} ${second}`;
                        importedCount += 1;
                        index += 3;
                    } else if (first !== undefined) {
                        next.values[flag.id] = first;
                        importedCount += 1;
                        index += 2;
                    } else {
                        unknownLines.push(token);
                        index += 1;
                    }
                }
                continue;
            }

            // pair or repeat-pair
            let value = inlineValue;
            if (value === null) {
                if (index + 1 < tokens.length) {
                    value = tokens[index + 1];
                    index += 2;
                } else {
                    unknownLines.push(token);
                    index += 1;
                    continue;
                }
            } else {
                index += 1;
            }

            if (emit === 'repeat-pair') {
                const existing = String(next.values[flag.id] || '').trim();
                next.values[flag.id] = existing ? `${existing}\n${value}` : value;
            } else if (flag.value.type === 'choice') {
                next.values[flag.id] = matchChoiceValue(flag, value);
            } else {
                next.values[flag.id] = value;
            }
            importedCount += 1;
        }

        // Infer mode if executable did not declare one.
        if (!execInfo?.mode) {
            if (sawServerOnly && !sawCliOnly) next.mode = 'server';
            else if (sawCliOnly && !sawServerOnly) next.mode = 'cli';
        }

        // Collapse -md + --spec-type draft-dflash into the DFlash shortcut cleanly.
        if (next.values.specDraftModel && next.values.specType === 'draft-dflash') {
            next.values.dflashModel = next.values.specDraftModel;
            next.values.specDraftModel = '';
            next.values.specType = '';
            next.activePreset = 'dflash';
        } else if (next.values.specDefault) {
            next.activePreset = 'defaultSpeculative';
        } else if (next.values.specType === 'draft-mtp') {
            next.activePreset = 'mtp';
        } else if (next.values.specType === 'draft-eagle3') {
            next.activePreset = 'eagle3';
        } else if (next.values.specType === 'draft-simple') {
            next.activePreset = 'draftModel';
        } else if (next.values.specType === 'ngram-simple') {
            next.activePreset = 'ngram';
        } else if (next.mode === 'server' && next.values.rerank) {
            next.activePreset = 'reranking';
        } else if (next.mode === 'server' && next.values.embedding) {
            next.activePreset = 'embeddings';
        } else if (next.values.splitMode || next.values.tensorSplit || next.values.device) {
            next.activePreset = 'multiGpu';
        }

        if (unknownLines.length) {
            next.values.extraFlags = unknownLines.join('\n');
        }

        next.activeCategory = importedCount > 0 ? 'configured' : 'essentials';

        return {
            state: next,
            importedCount,
            unknownFlags: unknownLines
        };
    }

    return { tokenizeCommand, parseCommand };
});
