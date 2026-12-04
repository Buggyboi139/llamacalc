(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    root.LlamaCalcValidation = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    function filled(value) {
        return value !== undefined && value !== null && (typeof value === 'boolean' ? value : String(value).trim() !== '');
    }

    function warning(id, fieldId, message, severity = 'warning') {
        return { id, fieldId, severity, message };
    }

    function normalizedValue(value) {
        return typeof value === 'string' ? value.trim() : value;
    }

    function evaluateCondition(condition, values, validationSets) {
        if (condition.all) return condition.all.every(child => evaluateCondition(child, values, validationSets));
        if (condition.any) return condition.any.some(child => evaluateCondition(child, values, validationSets));
        if (condition.filledCount) {
            const count = condition.filledCount.fieldIds.filter(id => filled(values[id])).length;
            return count >= condition.filledCount.minimum;
        }

        const value = normalizedValue(values[condition.fieldId]);
        switch (condition.operator) {
            case 'filled': return filled(value);
            case 'notFilled': return !filled(value);
            case 'equals': return value === condition.value;
            case 'notEquals': return value !== condition.value;
            case 'in': return condition.values.includes(value);
            case 'inSet': return (validationSets[condition.setRef] || []).includes(value);
            case 'matches': return filled(value) && new RegExp(condition.pattern).test(String(value));
            case 'notMatches': return filled(value) && !new RegExp(condition.pattern).test(String(value));
            default: return false;
        }
    }

    function validateValue(flag, value) {
        if (!filled(value) || typeof value === 'boolean') return '';
        const text = String(value).trim();
        const rules = flag.validation || {};

        if (flag.value.type === 'choice') {
            const options = (flag.value.options || []).map(option => String(
                typeof option === 'object' ? option.value : option
            ));
            if (!options.includes(text)) return `${flag.label} must use a current option from the dropdown.`;
        }

        if (flag.value.type === 'integer' || rules.integer) {
            const number = Number(text);
            if (!Number.isFinite(number) || !Number.isInteger(number)) return `${flag.label} must be an integer.`;
        } else if (flag.value.type === 'number') {
            if (!Number.isFinite(Number(text))) return `${flag.label} must be a number.`;
        }

        if (rules.min !== undefined && Number(text) < rules.min) {
            if (rules.max !== undefined) return `${flag.label} must be between ${rules.min} and ${rules.max}.`;
            return `${flag.label} must be at least ${rules.min}.`;
        }
        if (rules.max !== undefined && Number(text) > rules.max) {
            if (rules.min !== undefined) return `${flag.label} must be between ${rules.min} and ${rules.max}.`;
            return `${flag.label} must be at most ${rules.max}.`;
        }
        if (rules.pattern && !(new RegExp(rules.pattern)).test(text)) return rules.message || `${flag.label} has an invalid format.`;
        return '';
    }

    function validateState(registry, state) {
        const errorsById = new Map();
        const warnings = [];

        for (const flag of registry.forMode(state.mode)) {
            const value = state.values[flag.id];
            const error = validateValue(flag, value);
            if (error) errorsById.set(flag.id, error);

            if (filled(value) && flag.deprecated) {
                warnings.push(warning(`deprecated-${flag.id}`, flag.id, `${flag.label} is deprecated by current llama.cpp help.`));
            }
        }

        for (const rule of registry.compatibilityRules || []) {
            if (rule.modes && !rule.modes.includes(state.mode)) continue;
            if (evaluateCondition(rule.when, state.values, registry.validationSets || {})) {
                const focusFieldId = rule.focusFieldIds?.find(id => filled(state.values[id])) || rule.fieldId;
                warnings.push(warning(rule.id, focusFieldId, rule.message, rule.severity));
            }
        }

        if (filled(state.values.extraFlags)) {
            warnings.push(warning('raw-flags', 'extraFlags', 'Extra flags are appended verbatim and are not validated.'));
            if (state.platform === 'windows') {
                warnings.push(warning('raw-cross-shell', 'extraFlags', 'Raw flags keep their original shell syntax when switching operating systems.'));
            }
        }

        if (state.platform === 'windows' && state.windowsShell === 'cmd') {
            const expanded = registry.forMode(state.mode).find(flag =>
                typeof state.values[flag.id] === 'string' && /%[^%\r\n]+%/.test(state.values[flag.id]));
            if (expanded) {
                warnings.push(warning(
                    'cmd-percent-expansion',
                    expanded.id,
                    'Command Prompt expands percent-delimited text as an environment variable even inside quotes; use PowerShell when this text must remain literal.'
                ));
            }
            const multilineArg = registry.forMode(state.mode).find(flag =>
                flag.serialization.emit !== 'repeat-pair'
                && typeof state.values[flag.id] === 'string'
                && /[\r\n]/.test(state.values[flag.id]));
            if (multilineArg) {
                warnings.push(warning(
                    'cmd-newline-break',
                    multilineArg.id,
                    'Command Prompt breaks commands on embedded newlines inside arguments; use PowerShell or load this value from a file.'
                ));
            }
        }

        const secretFields = registry.flags.filter(flag => flag.secret && filled(state.values[flag.id]));
        if (secretFields.length) {
            warnings.push(warning('secret-values', secretFields[0].id, 'Secret fields are used in the command but are not saved to browser storage.'));
        }

        return { errorsById, warnings };
    }

    return { filled, evaluateCondition, validateValue, validateState };
});
