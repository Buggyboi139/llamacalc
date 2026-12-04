(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    root.LlamaCalcSerializers = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    const POSIX_SAFE = /^[A-Za-z0-9_@%+=:,./-]+$/;
    const POWERSHELL_SAFE = /^[A-Za-z0-9_./\\:-]+$/;
    const COMMAND_PROMPT_SAFE = /^[A-Za-z0-9_./\\:-]+$/;

    function quotePosix(value) {
        const text = String(value);
        if (text && POSIX_SAFE.test(text)) return text;
        return `'${text.replace(/'/g, `'\\''`)}'`;
    }

    function quotePowerShell(value) {
        const text = String(value);
        if (text && POWERSHELL_SAFE.test(text)) return text;
        return `'${text.replace(/'/g, "''")}'`;
    }

    function quoteCommandPrompt(value) {
        const text = String(value);
        if (text && COMMAND_PROMPT_SAFE.test(text)) return text;

        let result = '"';
        let backslashes = 0;
        for (const character of text) {
            if (character === '\\') {
                backslashes += 1;
                continue;
            }
            if (character === '"') {
                result += '\\'.repeat(backslashes * 2 + 1) + '"';
                backslashes = 0;
                continue;
            }
            result += '\\'.repeat(backslashes) + character;
            backslashes = 0;
        }
        result += '\\'.repeat(backslashes * 2) + '"';
        return result;
    }

    function looksLikeFlag(token) {
        return /^--[A-Za-z0-9]/.test(token) || /^-[A-Za-z]/.test(token);
    }

    function resolveGroups(model) {
        if (Array.isArray(model.groups)) return model.groups;
        const groups = [];
        const segments = model.segments || [];
        let index = 0;
        while (index < segments.length) {
            const current = segments[index];
            if (current.kind === 'raw') {
                groups.push({ kind: 'raw', value: current.value });
                index += 1;
                continue;
            }
            const values = [current.value];
            index += 1;
            if (looksLikeFlag(current.value)) {
                while (index < segments.length && segments[index].kind !== 'raw' && !looksLikeFlag(segments[index].value)) {
                    values.push(segments[index].value);
                    index += 1;
                }
            }
            groups.push({ kind: 'group', values });
        }
        return groups;
    }

    function serializeWith(model, quote, multiline, continuation) {
        const lines = [quote(model.executable)];
        for (const group of resolveGroups(model)) {
            if (group.kind === 'raw') {
                lines.push(group.value);
            } else {
                lines.push(group.values.map(quote).join(' '));
            }
        }
        return lines.join(multiline && lines.length > 1 ? continuation : ' ');
    }

    function serializePosix(model, multiline) {
        return serializeWith(model, quotePosix, multiline, ' \\\n  ');
    }

    function serializePowerShell(model, multiline) {
        return serializeWith(model, quotePowerShell, multiline, ' `\n  ');
    }

    function serializeCommandPrompt(model, multiline) {
        return serializeWith(model, quoteCommandPrompt, multiline, ' ^\n  ');
    }

    function serializeCommand(model, target) {
        if (target.platform === 'linux' || target.platform === 'macos') {
            return serializePosix(model, Boolean(target.multiline));
        }
        if (target.platform === 'windows' && target.windowsShell === 'powershell') {
            return serializePowerShell(model, Boolean(target.multiline));
        }
        if (target.platform === 'windows' && target.windowsShell === 'cmd') {
            return serializeCommandPrompt(model, Boolean(target.multiline));
        }
        throw new Error(`Unsupported command target: ${target.platform}`);
    }

    return {
        quotePosix,
        quotePowerShell,
        quoteCommandPrompt,
        serializePosix,
        serializePowerShell,
        serializeCommandPrompt,
        serializeCommand
    };
});
