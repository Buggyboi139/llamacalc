document.addEventListener('DOMContentLoaded', async () => {
    const searchInput = document.getElementById('flagSearch');
    const presetSelector = document.getElementById('presetSelector');
    const loadError = document.getElementById('loadError');
    const importDialog = document.getElementById('importDialog');
    const importInput = document.getElementById('importCommandInput');
    const benchmarks = LlamaCalcBenchmarks;
    let registry = null;
    let state = null;
    let searchQuery = '';
    let command = '';
    let logs = benchmarks.loadLogs(localStorage);
    let profiles = LlamaCalcState.loadProfiles(localStorage);
    let activeProfileId = '';

    const renderer = LlamaCalcRender.createRenderer(document, {
        onFieldChange(fieldId, value) {
            if (!state) return;
            state.values[fieldId] = value;
            updateField(fieldId);
        },
        onFieldClear(fieldId) {
            if (!registry || !state) return;
            const field = registry.allById.get(fieldId);
            if (!field) return;
            state.values[fieldId] = LlamaCalcState.emptyValue(field);
            update();
            renderer.announce(`${field.label} cleared.`);
        },
        onCategoryChange(categoryId) {
            if (!state) return;
            state.activeCategory = categoryId;
            searchQuery = '';
            searchInput.value = '';
            update();
            LlamaCalcRender.scrollToFlagWorkspace(document);
        },
        onWarningFocus: focusField,
        onLoadLog(log) {
            if (!registry || !state) return;
            importCommandText(log.command, `Loaded "${log.name}" into builder.`);
            LlamaCalcRender.scrollToFlagWorkspace(document);
        },
        onCopyLog(log) {
            copyText(log.command, 'Logged command copied.');
        },
        onDeleteLog(id) {
            logs = logs.filter(log => log.id !== id);
            benchmarks.saveLogs(localStorage, logs);
            renderer.renderLogs(logs);
            renderer.announce('Benchmark log deleted.');
        }
    });

    renderer.renderLogs(logs);
    bindBenchmarkControls();
    bindShellControls();

    try {
        registry = await LlamaCalcRegistry.loadRegistry('flags.json');
        const fromHash = LlamaCalcState.decodeStateFromHash(window.location.hash, registry);
        state = fromHash || LlamaCalcState.loadState(localStorage, registry);
        LlamaCalcPresets.ensurePresetForMode(registry, state);
        ensureActiveCategory();
        update();
        if (fromHash) renderer.announce('Shared command loaded from link.');
    } catch (error) {
        loadError.textContent = `LlamaCalc could not load its flag registry. ${error.message}`;
        loadError.hidden = false;
        document.getElementById('logRunBtn').disabled = true;
    }

    function ensureActiveCategory() {
        if (!state || state.activeCategory === 'essentials' || state.activeCategory === 'configured') return;
        const categoryExists = registry.categories.some(category => category.id === state.activeCategory);
        const categoryHasFlags = registry.forCategory(state.activeCategory, state.mode).length > 0;
        if (!categoryExists || !categoryHasFlags) state.activeCategory = 'essentials';
    }

    function computeView() {
        const validation = LlamaCalcValidation.validateState(registry, state);
        const model = LlamaCalcCommand.buildArguments(registry, state, validation);
        command = LlamaCalcSerializers.serializeCommand(model, state);
        const searchResults = LlamaCalcSearch.searchFlags(registry, searchQuery, state.mode);
        return {
            registry,
            state,
            validation,
            model,
            command,
            searchQuery,
            searchResults,
            profiles,
            activeProfileId
        };
    }

    function update() {
        if (!registry || !state) return;
        renderer.render(computeView());
        LlamaCalcState.saveState(localStorage, state, registry);
    }

    function updateField(fieldId) {
        if (!registry || !state) return;
        renderer.renderFieldUpdate(computeView(), fieldId);
        LlamaCalcState.saveState(localStorage, state, registry);
    }

    function focusField(fieldId) {
        if (!registry || !state || !fieldId) return;
        const flag = registry.byId.get(fieldId);
        const utility = registry.fields.find(field => field.id === fieldId);
        searchQuery = '';
        searchInput.value = '';
        state.activeCategory = flag?.category || (utility?.id === 'extraFlags' ? 'advanced' : 'essentials');
        update();
        requestAnimationFrame(() => document.getElementById(`field-${fieldId}`)?.focus());
    }

    function importCommandText(rawCommand, customMessage = '') {
        if (!registry || !state) return;
        const result = LlamaCalcImporter.parseCommand(rawCommand, registry, state);
        state = result.state;
        activeProfileId = '';
        LlamaCalcPresets.ensurePresetForMode(registry, state);
        ensureActiveCategory();
        searchQuery = '';
        searchInput.value = '';
        update();
        if (customMessage) {
            renderer.announce(customMessage);
            return;
        }
        const unknownNote = result.unknownFlags.length
            ? ` ${result.unknownFlags.length} unrecognized moved to Extra flags.`
            : '';
        renderer.announce(`Imported ${result.importedCount} ${result.importedCount === 1 ? 'option' : 'options'}.${unknownNote}`);
    }

    function bindShellControls() {
        for (const input of document.querySelectorAll('input[name="mode"]')) {
            input.addEventListener('change', event => {
                if (!state || !event.currentTarget.checked) return;
                state.mode = event.currentTarget.value;
                activeProfileId = '';
                LlamaCalcPresets.ensurePresetForMode(registry, state);
                ensureActiveCategory();
                update();
            });
        }
        presetSelector.addEventListener('change', event => {
            if (!registry || !state) return;
            const value = event.currentTarget.value;
            if (value.startsWith('profile:')) {
                const profileId = value.slice('profile:'.length);
                const profile = profiles.find(item => item.id === profileId);
                if (!profile) return;
                state = LlamaCalcState.applyProfile(profile, registry);
                activeProfileId = profile.id;
                LlamaCalcPresets.ensurePresetForMode(registry, state);
                ensureActiveCategory();
                searchQuery = '';
                searchInput.value = '';
                update();
                presetSelector.focus({ preventScroll: true });
                renderer.announce(`Loaded saved profile "${profile.name}".`);
                return;
            }
            activeProfileId = '';
            const preset = LlamaCalcPresets.applyPreset(registry, state, value);
            searchQuery = '';
            searchInput.value = '';
            update();
            presetSelector.focus({ preventScroll: true });
            renderer.announce(`${preset.label} preset applied. Essentials updated.`);
        });

        document.getElementById('saveProfileBtn').addEventListener('click', () => {
            if (!registry || !state) return;
            const active = profiles.find(item => item.id === activeProfileId);
            const suggested = active?.name || (state.values.modelPath || state.values.hfRepo || 'My setup').split(/[\\/]/).pop();
            const name = window.prompt('Save current builder settings as a local profile:', suggested);
            if (!name || !name.trim()) return;
            const existingIndex = profiles.findIndex(item => item.name.toLowerCase() === name.trim().toLowerCase());
            const entry = LlamaCalcState.createProfile(name, state, registry, {
                id: existingIndex >= 0 ? () => profiles[existingIndex].id : undefined
            });
            if (existingIndex >= 0) profiles[existingIndex] = entry;
            else profiles.unshift(entry);
            activeProfileId = entry.id;
            LlamaCalcState.saveProfiles(localStorage, profiles);
            update();
            renderer.announce(`Saved profile "${entry.name}".`);
        });

        document.getElementById('deleteProfileBtn').addEventListener('click', () => {
            if (!activeProfileId) return;
            const profile = profiles.find(item => item.id === activeProfileId);
            if (!profile || !window.confirm(`Delete saved profile "${profile.name}"?`)) return;
            profiles = profiles.filter(item => item.id !== activeProfileId);
            activeProfileId = '';
            LlamaCalcState.saveProfiles(localStorage, profiles);
            update();
            renderer.announce(`Deleted profile "${profile.name}".`);
        });

        for (const input of document.querySelectorAll('input[name="platform"]')) {
            input.addEventListener('change', event => {
                if (!state || !event.currentTarget.checked) return;
                state.platform = event.currentTarget.value;
                update();
            });
        }
        for (const input of document.querySelectorAll('input[name="windowsShell"]')) {
            input.addEventListener('change', event => {
                if (!state || !event.currentTarget.checked) return;
                state.windowsShell = event.currentTarget.value;
                update();
            });
        }

        document.getElementById('multilineCheck').addEventListener('change', event => {
            if (!state) return;
            state.multiline = event.currentTarget.checked;
            update();
        });
        document.getElementById('usePathExecCheck').addEventListener('change', event => {
            if (!state) return;
            state.usePathExecutable = event.currentTarget.checked;
            update();
        });

        searchInput.addEventListener('input', event => {
            searchQuery = event.currentTarget.value;
            update();
        });
        searchInput.addEventListener('keydown', event => {
            if (event.key !== 'Escape' || !searchQuery) return;
            event.preventDefault();
            searchQuery = '';
            searchInput.value = '';
            update();
        });
        document.getElementById('clearSearchBtn').addEventListener('click', () => {
            searchQuery = '';
            searchInput.value = '';
            update();
            searchInput.focus();
        });
        document.addEventListener('keydown', event => {
            if (event.key !== '/' || event.altKey || event.ctrlKey || event.metaKey) return;
            if (importDialog?.open) return;
            const target = event.target;
            if (target.closest?.('input, textarea, select, button, [contenteditable="true"]')) return;
            event.preventDefault();
            searchInput.focus();
        });

        document.getElementById('copyCommandBtn').addEventListener('click', () => {
            if (command) copyText(command, 'Command copied.');
        });

        document.getElementById('copyShareUrlBtn').addEventListener('click', () => {
            if (!registry || !state) return;
            const hash = LlamaCalcState.encodeStateToHash(state, registry);
            const url = `${window.location.origin}${window.location.pathname}${hash}`;
            try {
                window.history.replaceState(null, '', hash);
            } catch {
                // Ignore history restrictions on non-standard origins.
            }
            const hasSecrets = registry.flags.some(flag => flag.secret && LlamaCalcValidation.filled(state.values[flag.id]));
            const message = hasSecrets
                ? 'Share link copied (secret fields omitted).'
                : 'Share link copied.';
            copyText(url, message);
        });

        document.getElementById('importCommandBtn').addEventListener('click', () => {
            if (!importDialog) return;
            importInput.value = '';
            if (typeof importDialog.showModal === 'function') importDialog.showModal();
            else importDialog.setAttribute('open', '');
            importInput.focus();
        });
        document.getElementById('importCancelBtn').addEventListener('click', () => {
            if (typeof importDialog.close === 'function') importDialog.close();
            else importDialog.removeAttribute('open');
        });
        document.getElementById('importForm').addEventListener('submit', event => {
            event.preventDefault();
            const raw = importInput.value.trim();
            if (typeof importDialog.close === 'function') importDialog.close();
            else importDialog.removeAttribute('open');
            if (!raw) return;
            importCommandText(raw);
        });

        document.getElementById('resetBuilderBtn').addEventListener('click', () => {
            if (!registry || !state || !window.confirm('Reset every builder field and target setting?')) return;
            state = LlamaCalcState.defaultState(registry);
            activeProfileId = '';
            searchQuery = '';
            searchInput.value = '';
            try {
                if (window.location.hash) window.history.replaceState(null, '', window.location.pathname);
            } catch {
                // Ignore history restrictions.
            }
            update();
            renderer.announce('Builder reset.');
        });
        document.getElementById('jumpToBenchmarksBtn').addEventListener('click', () => {
            document.getElementById('benchmarkLog').scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
    }

    function benchmarkFields() {
        return {
            name: document.getElementById('logName').value,
            build: document.getElementById('logBuild').value,
            promptTps: document.getElementById('logPromptTps').value,
            genTps: document.getElementById('logGenTps').value,
            promptTokens: document.getElementById('logPromptTokens').value,
            genTokens: document.getElementById('logGenTokens').value,
            totalMs: document.getElementById('logTotalMs').value,
            notes: document.getElementById('logNotes').value
        };
    }

    function bindBenchmarkControls() {
        document.getElementById('parseTimingBtn').addEventListener('click', () => {
            const parsed = benchmarks.parseTiming(document.getElementById('timingPaste').value);
            if (!Object.keys(parsed).length) {
                renderer.announce('No timing values found.');
                return;
            }
            const targets = {
                promptTps: 'logPromptTps',
                genTps: 'logGenTps',
                promptTokens: 'logPromptTokens',
                genTokens: 'logGenTokens',
                totalMs: 'logTotalMs'
            };
            for (const [key, id] of Object.entries(targets)) {
                if (parsed[key] !== undefined) document.getElementById(id).value = parsed[key];
            }
            renderer.announce('Timing output parsed.');
        });

        document.getElementById('logRunBtn').addEventListener('click', () => {
            if (!state) return;
            logs.unshift(benchmarks.createLogEntry({ state, fields: benchmarkFields(), command }));
            benchmarks.saveLogs(localStorage, logs);
            renderer.renderLogs(logs);
            renderer.announce('Current command logged.');
        });
        document.getElementById('copyMarkdownBtn').addEventListener('click', () => {
            copyText(benchmarks.logsMarkdown(logs), 'Benchmark Markdown copied.');
        });
        document.getElementById('copyCsvBtn').addEventListener('click', () => {
            copyText(benchmarks.logsCsv(logs), 'Benchmark CSV copied.');
        });
        document.getElementById('clearLogsBtn').addEventListener('click', () => {
            if (!logs.length || !window.confirm('Clear every saved benchmark log?')) return;
            logs = [];
            benchmarks.saveLogs(localStorage, logs);
            renderer.renderLogs(logs);
            renderer.announce('Benchmark logs cleared.');
        });
    }

    async function copyText(text, successMessage) {
        try {
            await navigator.clipboard.writeText(text);
            renderer.announce(successMessage);
        } catch {
            const fallback = document.createElement('textarea');
            fallback.value = text;
            fallback.setAttribute('readonly', '');
            fallback.className = 'clipboard-fallback';
            document.body.appendChild(fallback);
            fallback.select();
            const copied = document.execCommand('copy');
            fallback.remove();
            renderer.announce(copied ? successMessage : 'Copy failed. Select the text and copy it manually.');
        }
    }
});
