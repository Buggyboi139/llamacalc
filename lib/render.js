(function (root, factory) {
    const presets = typeof module === 'object' && module.exports
        ? require('./presets.js')
        : root.LlamaCalcPresets;
    const api = factory(presets);
    if (typeof module === 'object' && module.exports) module.exports = api;
    root.LlamaCalcRender = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (presets) {
    function filled(value) {
        return value !== undefined
            && value !== null
            && (typeof value === 'boolean' ? value : String(value).trim() !== '');
    }

    function countConfigured(flags, values) {
        return flags.reduce((count, flag) => count + (filled(values[flag.id]) ? 1 : 0), 0);
    }

    function fieldsForCategory(registry, mode, activeCategory) {
        const fields = (registry.fields || []).filter(field => field.modes.includes(mode));
        if (activeCategory === 'advanced') {
            return fields.filter(field => field.id === 'extraFlags' || field.category === 'advanced');
        }
        return fields.filter(field => field.category === activeCategory);
    }

    function configuredItems(registry, state) {
        const modeFields = (registry.fields || []).filter(field => field.modes.includes(state.mode));
        const modeFlags = registry.forMode(state.mode);
        const values = state.values || {};
        const sources = modeFlags
            .filter(flag => flag.sourcePriority && filled(values[flag.id]))
            .sort((a, b) => a.sourcePriority - b.sourcePriority);
        const sourceIds = new Set(sources.map(flag => flag.id));
        const rest = [...modeFields, ...modeFlags]
            .filter(item => !sourceIds.has(item.id) && filled(values[item.id]));
        return [...sources, ...rest];
    }

    function itemsForCategory(registry, state) {
        if (state.activeCategory === 'essentials') {
            return presets.fieldsForPreset(registry, state.activePreset, state.mode);
        }
        if (state.activeCategory === 'configured') {
            return configuredItems(registry, state);
        }
        return [
            ...fieldsForCategory(registry, state.mode, state.activeCategory),
            ...registry.forCategory(state.activeCategory, state.mode)
        ];
    }

    function presetGroups(registry, mode) {
        const groups = new Map();
        for (const preset of presets.presetsForMode(registry, mode)) {
            if (!groups.has(preset.group)) groups.set(preset.group, []);
            groups.get(preset.group).push(preset);
        }
        return [...groups].map(([label, items]) => ({ label, items }));
    }

    function scrollToFlagWorkspace(document) {
        document.getElementById('flagWorkspace')?.scrollIntoView({ behavior: 'auto', block: 'start' });
    }

    function captureFieldFocus(document) {
        const active = document.activeElement;
        const fieldId = active?.dataset?.flagId;
        if (!fieldId) return null;
        let selectionStart = null;
        let selectionEnd = null;
        let selectionDirection = 'none';
        try {
            selectionStart = active.selectionStart;
            selectionEnd = active.selectionEnd;
            selectionDirection = active.selectionDirection || 'none';
        } catch {
            // Numeric and other non-text controls do not expose a selection range.
        }
        return { fieldId, selectionStart, selectionEnd, selectionDirection };
    }

    function restoreFieldFocus(document, snapshot) {
        if (!snapshot) return;
        const control = document.getElementById(`field-${snapshot.fieldId}`);
        if (!control) return;
        control.focus({ preventScroll: true });
        if (snapshot.selectionStart === null || snapshot.selectionEnd === null) return;
        try {
            control.setSelectionRange(snapshot.selectionStart, snapshot.selectionEnd, snapshot.selectionDirection);
        } catch {
            // Focus is still restored for controls that reject text selection APIs.
        }
    }

    function element(document, tagName, className, text) {
        const node = document.createElement(tagName);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    }

    function createInput(document, flag, value) {
        const type = flag.value.type;
        let control;

        if (type === 'textarea') {
            control = document.createElement('textarea');
            control.rows = flag.serialization?.emit === 'repeat-pair' ? 2 : 3;
        } else if (type === 'choice') {
            control = document.createElement('select');
            for (const optionDefinition of flag.value.options || []) {
                const option = document.createElement('option');
                const normalized = typeof optionDefinition === 'object'
                    ? optionDefinition
                    : { value: optionDefinition, label: optionDefinition || 'Unset' };
                option.value = normalized.value;
                option.textContent = normalized.value === '' && flag.value.upstreamDefault
                    ? `Default (${flag.value.upstreamDefault})`
                    : normalized.label;
                control.appendChild(option);
            }
        } else {
            control = document.createElement('input');
            if (type === 'boolean' || type === 'action') control.type = 'checkbox';
            else if (type === 'integer' || type === 'number') control.type = 'number';
            else control.type = 'text';
        }

        control.id = `field-${flag.id}`;
        control.dataset.flagId = flag.id;
        control.className = 'flag-control';
        control.setAttribute('aria-describedby', `description-${flag.id}`);
        if (flag.essentialRequired) control.setAttribute('aria-required', 'true');
        if (flag.secret) {
            control.autocomplete = 'off';
            control.spellcheck = false;
        }
        if ('placeholder' in control) {
            if (flag.value.placeholder) control.placeholder = flag.value.placeholder;
            else if (flag.value.upstreamDefault) control.placeholder = `Default: ${flag.value.upstreamDefault}`;
        }
        if (type === 'integer') control.step = '1';
        if (type === 'number') control.step = 'any';
        if (flag.validation?.min !== undefined) control.min = String(flag.validation.min);
        if (flag.validation?.max !== undefined) control.max = String(flag.validation.max);
        if (type === 'boolean' || type === 'action') control.checked = Boolean(value);
        else control.value = value ?? '';
        return control;
    }

    function createFlagCard(document, flag, value, error, callbacks = {}) {
        const isConfigured = filled(value);
        const card = element(document, 'article', 'flag-card');
        card.dataset.flagId = flag.id;
        if (flag.essentialRole) card.className += ` is-essential-${flag.essentialRole}`;
        if (isConfigured) card.className += ' is-configured';
        if (error) card.className += ' has-error';

        const heading = element(document, 'div', 'flag-card-heading');
        const identity = element(document, 'div', 'flag-identity');
        const label = element(document, 'label', 'flag-label', flag.label);
        label.htmlFor = `field-${flag.id}`;
        const aliases = element(document, 'code', 'flag-aliases', [flag.canonical, ...(flag.aliases || [])].filter(Boolean).join(' · '));
        identity.append(label, aliases);

        if (flag.essentialRequired && flag.essentialRole) {
            const role = flag.essentialRole === 'draft' ? 'Draft' : 'Target';
            const badge = element(document, 'span', `status-badge status-essential status-${flag.essentialRole}`, `Required · ${role}`);
            badge.setAttribute('aria-label', `Required ${role.toLowerCase()} model field`);
            identity.appendChild(badge);
        }

        if (flag.deprecated) {
            const badge = element(document, 'span', 'status-badge status-warning', 'Deprecated');
            badge.setAttribute('aria-label', 'Deprecated but still accepted by current llama.cpp');
            identity.appendChild(badge);
        }

        const clearBtn = element(document, 'button', 'field-clear', '×');
        clearBtn.type = 'button';
        clearBtn.setAttribute('aria-label', `Clear ${flag.label}`);
        clearBtn.title = `Clear ${flag.label}`;
        clearBtn.hidden = !isConfigured;
        if (callbacks.onFieldClear) {
            clearBtn.addEventListener('click', () => callbacks.onFieldClear(flag.id));
        }

        heading.append(identity, clearBtn);

        const control = createInput(document, flag, value);
        const eventName = ['boolean', 'action', 'choice'].includes(flag.value.type) ? 'change' : 'input';
        if (callbacks.onFieldChange) {
            control.addEventListener(eventName, event => {
                const nextValue = ['boolean', 'action'].includes(flag.value.type)
                    ? event.currentTarget.checked
                    : event.currentTarget.value;
                callbacks.onFieldChange(flag.id, nextValue);
            });
        }

        const controlWrap = element(document, 'div', `flag-input flag-input-${flag.value.type}`);
        controlWrap.appendChild(control);
        if (['boolean', 'action'].includes(flag.value.type)) {
            controlWrap.appendChild(element(document, 'span', 'boolean-state', value ? 'Enabled' : 'Disabled'));
        }

        const description = element(document, 'p', 'flag-description', flag.description);
        description.id = `description-${flag.id}`;

        card.append(heading, controlWrap, description);
        if (flag.value.upstreamDefault) {
            const defaultHint = element(document, 'p', 'flag-default', `Default: ${flag.value.upstreamDefault}`);
            card.appendChild(defaultHint);
        }
        if (error) {
            const errorNode = element(document, 'p', 'field-error', error);
            errorNode.id = `error-${flag.id}`;
            errorNode.setAttribute('role', 'alert');
            control.setAttribute('aria-invalid', 'true');
            control.setAttribute('aria-describedby', `description-${flag.id} error-${flag.id}`);
            card.appendChild(errorNode);
        }
        return card;
    }

    function renderFlagCards(document, container, items, values, errorsById, callbacks) {
        const focusSnapshot = captureFieldFocus(document);
        const cards = [];
        let activeSection = '';
        for (const item of items) {
            const flag = item.flag || item;
            if (flag.essentialSection && flag.essentialSection !== activeSection) {
                const heading = element(document, 'h2', 'essential-section-heading', flag.essentialSection);
                cards.push(heading);
                activeSection = flag.essentialSection;
            } else if (!flag.essentialSection) {
                activeSection = '';
            }
            cards.push(createFlagCard(document, flag, values[flag.id], errorsById.get(flag.id) || '', callbacks));
        }
        container.replaceChildren(...cards);
        restoreFieldFocus(document, focusSnapshot);
        return cards;
    }

    function patchFlagCard(document, flag, value, error) {
        const card = document.querySelector?.(`.flag-card[data-flag-id="${flag.id}"]`);
        if (!card) return false;

        const isConfigured = filled(value);
        card.classList.toggle('is-configured', isConfigured);
        card.classList.toggle('has-error', Boolean(error));

        const clearBtn = card.querySelector('.field-clear');
        if (clearBtn) clearBtn.hidden = !isConfigured;

        const control = document.getElementById(`field-${flag.id}`);
        if (control) {
            if (['boolean', 'action'].includes(flag.value.type)) {
                const stateLabel = card.querySelector('.boolean-state');
                if (stateLabel) stateLabel.textContent = value ? 'Enabled' : 'Disabled';
            }
            if (error) {
                control.setAttribute('aria-invalid', 'true');
                control.setAttribute('aria-describedby', `description-${flag.id} error-${flag.id}`);
            } else {
                control.removeAttribute('aria-invalid');
                control.setAttribute('aria-describedby', `description-${flag.id}`);
            }
        }

        let errorNode = document.getElementById(`error-${flag.id}`);
        if (error) {
            if (!errorNode) {
                errorNode = element(document, 'p', 'field-error', error);
                errorNode.id = `error-${flag.id}`;
                errorNode.setAttribute('role', 'alert');
                card.appendChild(errorNode);
            } else {
                errorNode.textContent = error;
            }
        } else if (errorNode) {
            errorNode.remove();
        }
        return true;
    }

    function createRenderer(document, callbacks = {}) {
        const nodes = Object.fromEntries([
            'categoryNav', 'configuredTotal', 'flagList', 'emptyResults', 'emptyResultsTitle',
            'emptyResultsBody', 'clearSearchBtn', 'resultCount', 'workspaceEyebrow',
            'workspaceHeading', 'workspaceSummary', 'commandOutput', 'warningList',
            'commandPlatformLabel', 'commandPanel', 'logTable', 'liveRegion',
            'windowsShellSelector', 'presetSelector', 'presetDescription', 'presetApplies',
            'deleteProfileBtn'
        ].map(id => [id, document.getElementById(id)]));

        function fieldCallbacks() {
            return {
                onFieldChange: callbacks.onFieldChange,
                onFieldClear: callbacks.onFieldClear
            };
        }

        function navigationCategories(registry, state) {
            const modeFlags = registry.forMode(state.mode);
            const configured = configuredItems(registry, state);
            return [
                {
                    id: 'essentials',
                    label: 'Essentials',
                    items: presets.fieldsForPreset(registry, state.activePreset, state.mode)
                },
                {
                    id: 'configured',
                    label: 'Configured',
                    items: configured
                }
            ].concat(registry.categories.map(category => ({
                ...category,
                items: [
                    ...fieldsForCategory(registry, state.mode, category.id),
                    ...modeFlags.filter(flag => flag.category === category.id)
                ]
            })));
        }

        function renderNavigation(registry, state) {
            const categories = navigationCategories(registry, state);
            const buttons = categories.map(category => {
                const button = element(document, 'button', 'category-button');
                button.type = 'button';
                button.dataset.categoryId = category.id;
                if (category.id === state.activeCategory) {
                    button.className += ' is-active';
                    button.setAttribute('aria-current', 'page');
                }
                if (!category.items.length && !['essentials', 'configured'].includes(category.id)) button.disabled = true;
                const name = element(document, 'span', 'category-name', category.label);
                const count = category.id === 'configured'
                    ? category.items.length
                    : countConfigured(category.items, state.values);
                const countNode = element(document, 'span', 'category-count', String(count));
                countNode.setAttribute('aria-label', `${count} configured`);
                button.append(name, countNode);
                if (callbacks.onCategoryChange) {
                    button.addEventListener('click', () => callbacks.onCategoryChange(category.id));
                }
                return button;
            });
            nodes.categoryNav.replaceChildren(...buttons);
            const total = configuredItems(registry, state).length;
            nodes.configuredTotal.textContent = `${total} configured`;
        }

        function patchNavigationCounts(registry, state) {
            const categories = navigationCategories(registry, state);
            const counts = new Map(categories.map(category => [
                category.id,
                category.id === 'configured'
                    ? category.items.length
                    : countConfigured(category.items, state.values)
            ]));
            for (const button of nodes.categoryNav.querySelectorAll('.category-button')) {
                const count = counts.get(button.dataset.categoryId);
                if (count === undefined) continue;
                const badge = button.querySelector('.category-count');
                if (badge) {
                    badge.textContent = String(count);
                    badge.setAttribute('aria-label', `${count} configured`);
                }
            }
            const total = counts.get('configured') || 0;
            nodes.configuredTotal.textContent = `${total} configured`;
        }

        function renderFlags(registry, state, validation, searchQuery, searchResults) {
            const searching = Boolean(String(searchQuery || '').trim());
            const items = searching ? searchResults : itemsForCategory(registry, state);
            renderFlagCards(document, nodes.flagList, items, state.values, validation.errorsById, fieldCallbacks());

            const category = registry.categories.find(item => item.id === state.activeCategory);
            const activePreset = presets.presetById(registry, state.activePreset);
            const isConfiguredView = !searching && state.activeCategory === 'configured';

            nodes.workspaceEyebrow.textContent = searching
                ? 'Global search'
                : isConfiguredView
                    ? 'Active command'
                    : state.activeCategory === 'essentials'
                        ? `${activePreset.label} preset`
                        : category.label;
            nodes.workspaceHeading.textContent = searching
                ? `Results for “${searchQuery}”`
                : isConfiguredView
                    ? 'Configured options'
                    : state.activeCategory === 'essentials'
                        ? 'Start here'
                        : 'Configure your command';
            nodes.workspaceSummary.textContent = searching
                ? 'Matches include flag names, aliases, labels, categories, and descriptions.'
                : isConfiguredView
                    ? 'Every non-empty flag currently included in your command. Edit or clear any option here.'
                    : state.activeCategory === 'essentials'
                        ? activePreset.description
                        : `Current ${state.mode === 'server' ? 'llama-server' : 'llama-cli'} options in this group.`;

            const showPresetApplies = !searching && state.activeCategory === 'essentials';
            nodes.presetApplies.hidden = !showPresetApplies;
            nodes.presetApplies.textContent = showPresetApplies
                ? activePreset.appliedArguments.length
                    ? `Preset applies: ${activePreset.appliedArguments.join(' · ')}`
                    : 'Preset applies: no fixed arguments'
                : '';
            nodes.resultCount.textContent = `${items.length} ${items.length === 1 ? 'option' : 'options'}`;
            nodes.emptyResults.hidden = items.length !== 0;

            if (items.length === 0 && nodes.emptyResultsTitle && nodes.emptyResultsBody && nodes.clearSearchBtn) {
                if (isConfiguredView) {
                    nodes.emptyResultsTitle.textContent = 'No options configured yet';
                    nodes.emptyResultsBody.textContent = 'Pick a preset, fill a flag in any group, or import an existing command.';
                    nodes.clearSearchBtn.hidden = true;
                } else {
                    nodes.emptyResultsTitle.textContent = 'No matching flags';
                    nodes.emptyResultsBody.textContent = 'Try a flag alias, category, or a broader description.';
                    nodes.clearSearchBtn.hidden = false;
                }
            }
        }

        function renderSearchResults(registry, state, validation, query, results) {
            renderFlags(registry, state, validation, query, results);
        }

        function renderCommand(command, state) {
            nodes.commandOutput.textContent = command;
            const labels = {
                linux: 'Linux · Bash/Zsh',
                macos: 'macOS · Bash/Zsh',
                windows: state.windowsShell === 'cmd' ? 'Windows · Command Prompt' : 'Windows · PowerShell'
            };
            nodes.commandPlatformLabel.textContent = labels[state.platform];
            nodes.commandOutput.dataset.platform = state.platform;
            nodes.commandOutput.dataset.shell = state.platform === 'windows' ? state.windowsShell : 'posix';
            nodes.commandPanel.dataset.platform = state.platform;
            nodes.commandPanel.dataset.shell = state.platform === 'windows' ? state.windowsShell : 'posix';
        }

        function renderWarnings(warnings) {
            const items = warnings.map(item => {
                const button = element(document, 'button', `warning-item warning-${item.severity || 'warning'}`, item.message);
                button.type = 'button';
                button.dataset.severity = item.severity || 'warning';
                if (item.fieldId && callbacks.onWarningFocus) {
                    button.addEventListener('click', () => callbacks.onWarningFocus(item.fieldId));
                } else {
                    button.disabled = true;
                }
                return button;
            });
            nodes.warningList.replaceChildren(...items);
            nodes.warningList.hidden = !items.length;
        }

        function renderLogs(logs) {
            if (!logs.length) {
                const row = document.createElement('tr');
                const cell = element(document, 'td', 'empty-table-cell', 'No benchmark logs yet.');
                cell.colSpan = 8;
                row.appendChild(cell);
                nodes.logTable.replaceChildren(row);
                return;
            }

            const rows = logs.map(log => {
                const row = document.createElement('tr');
                const date = element(document, 'td', '', new Date(log.timestamp).toLocaleString());
                date.dataset.label = 'Date';
                const run = document.createElement('td');
                run.dataset.label = 'Run';
                run.append(element(document, 'strong', '', log.name), element(document, 'small', 'table-model', log.model));
                const values = [
                    ['Tool', log.mode],
                    ['Prompt t/s', log.promptTps],
                    ['Gen t/s', log.genTps],
                    ['Tokens', [log.promptTokens, log.genTokens].filter(Boolean).join(' / ')],
                    ['Build', log.build]
                ].map(([label, value]) => {
                    const cell = element(document, 'td', '', value);
                    cell.dataset.label = label;
                    return cell;
                });
                const actions = document.createElement('td');
                actions.dataset.label = 'Actions';
                const load = element(document, 'button', 'table-action', 'Load');
                load.type = 'button';
                load.addEventListener('click', () => callbacks.onLoadLog?.(log));
                const copy = element(document, 'button', 'table-action', 'Copy');
                copy.type = 'button';
                copy.addEventListener('click', () => callbacks.onCopyLog?.(log));
                const remove = element(document, 'button', 'table-action table-action-danger', 'Delete');
                remove.type = 'button';
                remove.addEventListener('click', () => callbacks.onDeleteLog?.(log.id));
                actions.append(load, copy, remove);
                row.append(date, run, ...values, actions);
                return row;
            });
            nodes.logTable.replaceChildren(...rows);
        }

        function renderTargetControls(state) {
            for (const input of document.querySelectorAll('input[name="mode"]')) input.checked = input.value === state.mode;
            for (const input of document.querySelectorAll('input[name="platform"]')) input.checked = input.value === state.platform;
            for (const input of document.querySelectorAll('input[name="windowsShell"]')) input.checked = input.value === state.windowsShell;
            const windows = state.platform === 'windows';
            nodes.windowsShellSelector.hidden = !windows;
            nodes.windowsShellSelector.disabled = !windows;
            for (const input of nodes.windowsShellSelector.querySelectorAll('input')) input.disabled = !windows;
            document.getElementById('multilineCheck').checked = state.multiline;
            const pathCheck = document.getElementById('usePathExecCheck');
            if (pathCheck) pathCheck.checked = Boolean(state.usePathExecutable);
        }

        function renderPresetControl(registry, state, profiles = [], activeProfileId = '') {
            const profileSignature = `${state.mode}:${profiles.map(p => `${p.id}=${p.name}`).join('|')}`;
            if (nodes.presetSelector.dataset.signature !== profileSignature) {
                const groups = presetGroups(registry, state.mode).map(group => {
                    const optgroup = document.createElement('optgroup');
                    optgroup.label = group.label;
                    for (const preset of group.items) {
                        const option = document.createElement('option');
                        option.value = preset.id;
                        option.textContent = preset.label;
                        optgroup.appendChild(option);
                    }
                    return optgroup;
                });
                if (profiles.length) {
                    const profileGroup = document.createElement('optgroup');
                    profileGroup.label = 'Saved profiles';
                    for (const profile of profiles) {
                        const option = document.createElement('option');
                        option.value = `profile:${profile.id}`;
                        option.textContent = profile.name;
                        profileGroup.appendChild(option);
                    }
                    groups.push(profileGroup);
                }
                nodes.presetSelector.replaceChildren(...groups);
                nodes.presetSelector.dataset.signature = profileSignature;
            }
            nodes.presetSelector.value = activeProfileId ? `profile:${activeProfileId}` : state.activePreset;
            if (nodes.deleteProfileBtn) nodes.deleteProfileBtn.hidden = !activeProfileId;

            const activePreset = presets.presetById(registry, state.activePreset);
            nodes.presetDescription.textContent = `${activePreset.description} Selecting a preset clears alternative model sources and replaces only recipe-specific values.`;
            nodes.presetSelector.title = activePreset.description;
        }

        function announce(message) {
            nodes.liveRegion.textContent = '';
            if (typeof requestAnimationFrame === 'function') {
                requestAnimationFrame(() => { nodes.liveRegion.textContent = message; });
            } else {
                nodes.liveRegion.textContent = message;
            }
        }

        function render(view) {
            renderTargetControls(view.state);
            renderPresetControl(view.registry, view.state, view.profiles || [], view.activeProfileId || '');
            renderNavigation(view.registry, view.state);
            renderFlags(view.registry, view.state, view.validation, view.searchQuery, view.searchResults || []);
            renderCommand(view.command, view.state);
            renderWarnings(view.model.warnings || []);
        }

        function renderFieldUpdate(view, fieldId) {
            const flag = view.registry.allById.get(fieldId);
            if (flag) {
                patchFlagCard(document, flag, view.state.values[fieldId], view.validation.errorsById.get(fieldId) || '');
            }
            patchNavigationCounts(view.registry, view.state);
            renderCommand(view.command, view.state);
            renderWarnings(view.model.warnings || []);
        }

        return {
            render,
            renderFieldUpdate,
            renderNavigation,
            patchNavigationCounts,
            renderFlags,
            renderSearchResults,
            renderCommand,
            renderWarnings,
            renderLogs,
            announce
        };
    }

    return {
        filled,
        countConfigured,
        fieldsForCategory,
        configuredItems,
        itemsForCategory,
        presetGroups,
        scrollToFlagWorkspace,
        captureFieldFocus,
        restoreFieldFocus,
        createFlagCard,
        renderFlagCards,
        patchFlagCard,
        createRenderer
    };
});
