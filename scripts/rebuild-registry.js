#!/usr/bin/env node

const fs = require('node:fs');
const path = require('node:path');
const { parseHelpTable } = require('./audit-flags.js');

const root = path.join(__dirname, '..');
const llamaDir = process.env.LLAMA_CPP_DIR || '/media/dsmason321/CRUCIAL500/apps/llama.cpp';
const cliPath = process.argv[2] || path.join(llamaDir, 'tools/cli/README.md');
const serverPath = process.argv[3] || path.join(llamaDir, 'tools/server/README.md');
const current = JSON.parse(fs.readFileSync(path.join(root, 'flags.json'), 'utf8'));

const rows = [
    ...parseHelpTable(fs.readFileSync(cliPath, 'utf8'), 'cli'),
    ...parseHelpTable(fs.readFileSync(serverPath, 'utf8'), 'server')
];

const groups = [];
const byAlias = new Map();

for (const row of rows) {
    const matches = [...new Set(row.aliases.map(alias => byAlias.get(alias)).filter(Boolean))];
    let group = matches.shift();
    if (!group) {
        group = { aliases: [], modes: new Set(), rows: [], order: groups.length };
        groups.push(group);
    }
    for (const other of matches) {
        for (const alias of other.aliases) {
            if (!group.aliases.includes(alias)) group.aliases.push(alias);
            byAlias.set(alias, group);
        }
        for (const mode of other.modes) group.modes.add(mode);
        group.rows.push(...other.rows);
        const index = groups.indexOf(other);
        if (index >= 0) groups.splice(index, 1);
    }
    for (const alias of row.aliases) {
        if (!group.aliases.includes(alias)) group.aliases.push(alias);
        byAlias.set(alias, group);
    }
    group.modes.add(row.mode);
    group.rows.push(row);
}

const currentByAlias = new Map();
for (const flag of current.flags) {
    for (const alias of [flag.canonical, ...flag.aliases]) currentByAlias.set(alias, flag);
}

const special = new Map([
    ['--image', {
        id: 'mediaInput',
        label: 'Media input',
        canonical: '--image',
        category: 'multimodal',
        value: { type: 'string', placeholder: 'image.png, audio.wav, or video.mp4' },
        description: 'Supplies image, audio, or video files to a compatible multimodal model (comma-separated for multiple files).'
    }],
    ['--gpu-layers', {
        value: { type: 'string', placeholder: 'auto, all, or layer count' },
        validation: {
            pattern: '^(?:auto|all|-?\\d+)$',
            message: 'GPU layers must be an integer, auto, or all.'
        }
    }],
    ['--spec-draft-ngl', {
        value: { type: 'string', placeholder: 'auto, all, or layer count' },
        validation: {
            pattern: '^(?:auto|all|-?\\d+)$',
            message: 'Draft GPU layers must be an integer, auto, or all.'
        }
    }],
    ['--lora-scaled', {
        value: { type: 'string', placeholder: 'adapter.gguf:0.5,other.gguf:1.0' }
    }],
    ['--control-vector-scaled', {
        value: { type: 'string', placeholder: 'vector.gguf:0.5,other.gguf:1.0' }
    }],
    ['--control-vector-layer-range', {
        value: { type: 'string', placeholder: '1 10' },
        validation: {
            pattern: '^-?\\d+\\s+-?\\d+$',
            message: 'Enter start and end layer integers separated by a space (for example, 1 10).'
        },
        serialization: { emit: 'split-pair', preferredAlias: '--control-vector-layer-range' }
    }],
    ['--override-tensor', {
        value: { type: 'textarea', placeholder: 'blk\\.0\\.ffn_.*=CPU (one per line or comma-separated)' },
        serialization: { emit: 'repeat-pair', preferredAlias: '-ot' }
    }],
    ['--spec-draft-override-tensor', {
        value: { type: 'textarea', placeholder: 'blk\\.0\\.ffn_.*=CPU (one per line or comma-separated)' },
        serialization: { emit: 'repeat-pair', preferredAlias: '-otd' }
    }],
    ['--logit-bias', {
        category: 'sampling',
        value: { type: 'textarea', placeholder: '15043+1 (one bias per line)' },
        serialization: { emit: 'repeat-pair', preferredAlias: '-l' }
    }],
    ['--dry-sequence-breaker', {
        value: { type: 'textarea', placeholder: 'One breaker per line, or none to disable defaults' },
        serialization: { emit: 'repeat-pair', preferredAlias: '--dry-sequence-breaker' }
    }],
    ['--reverse-prompt', {
        value: { type: 'textarea', placeholder: 'One stop string per line' },
        serialization: { emit: 'repeat-pair', preferredAlias: '-r' }
    }],
    ['--flash-attn', {
        category: 'memory'
    }],
    ['--fit', {
        category: 'hardware'
    }],
    ['--file', {
        category: 'prompt'
    }],
    ['--binary-file', {
        category: 'prompt'
    }],
    ['--fim-qwen-7b-spec', {
        category: 'presets'
    }],
    ['--fim-qwen-14b-spec', {
        category: 'presets'
    }]
]);

const manualIds = new Set([
    'offline', 'logColors', 'logPromptsDir', 'mediaInput', 'modelVocoder',
    'uiMcpProxy', 'agent', 'ssePingInterval', 'slotPromptSimilarity', 'poll',
    'cpuStrict', 'cpuStrictBatch', 'pollBatch', 'cacheTypeK', 'cacheTypeV', 'numa',
    'reasoningFormat', 'specDraftTypeK', 'specDraftTypeV', 'specDraftCpuStrict',
    'specDraftPoll', 'specDraftCpuStrictBatch', 'specDraftPollBatch'
]);

const numericAliases = new Set([
    '--rope-scale', '--rope-freq-base', '--rope-freq-scale', '--yarn-ext-factor',
    '--yarn-attn-factor', '--yarn-beta-slow', '--yarn-beta-fast', '--temp', '--top-p',
    '--min-p', '--top-n-sigma', '--top-nsigma', '--xtc-probability', '--xtc-threshold',
    '--typical-p', '--typical', '--repeat-penalty', '--presence-penalty',
    '--frequency-penalty', '--dry-multiplier', '--dry-base', '--adaptive-target',
    '--adaptive-decay', '--dynatemp-range', '--dynatemp-exp', '--mirostat-lr',
    '--mirostat-ent', '--spec-draft-p-split', '--spec-draft-p-min',
    '--slot-prompt-similarity'
]);

const categoryHints = [
    ['presets', /(?:^--help$|^--version$|cache-list|completion-bash|default$|default\b|-spec$)/],
    ['speculative', /(?:spec-|draft|ngram)/],
    ['sampling', /(?:sampler|sampling|seed|eos|temp|top-|min-p|xtc|typical|repeat|penalty|dry-|adaptive|dynatemp|mirostat|logit-bias|grammar|json-schema|backend-sampling)/],
    ['logging', /(?:^--log(?!it-bias)|verbose|verbosity|offline)/],
    ['adapters', /(?:lora|control-vector)/],
    ['multimodal', /(?:mmproj|image|audio|video|vocoder|tts|mtmd)/],
    ['memory', /(?:cache|mlock|mmap|direct-io|repack|swa-full|context-shift|flash-attn)/],
    ['hardware', /(?:device|offload|gpu|split-mode|tensor-split|main-gpu|--fit\b|fit-|cpu-moe|n-cpu-moe|override-tensor|check-tensors|no-host)/],
    ['prompt', /(?:prompt|chat|conversation|single-turn|multiline-input|reasoning|jinja|special|simple-io|^--file$|^--binary-file$)/],
    ['runtime', /(?:threads|cpu-|ctx|context|predict|batch|keep|prio|poll|numa|rope|yarn|warmup|perf|escape|parallel)/],
    ['model', /(?:model|hf-|docker-repo|override-kv)/]
];

const boilerplateSuffixes = [
    'Use it when selecting or configuring the model source for this command.',
    'Leave it unset to keep the upstream runtime default, or set it when the workload needs an explicit override.',
    'Set it only when device placement or accelerator behavior needs to differ from automatic selection.',
    'Use it when tuning model loading, cache use, or memory pressure for the target system.',
    'Set it when the generation strategy needs to differ from the model or llama.cpp default.',
    'Use it when the prompt, chat template, or interactive behavior needs an explicit command-line setting.',
    'Use it only with models and endpoints that support the corresponding media or audio capability.',
    'Use it to configure the long-running HTTP server or one of its exposed capabilities.',
    'Tune it only when speculative decoding is enabled and the draft strategy requires an explicit override.',
    'Use it when applying an adapter or control vector to the loaded model.',
    'Leave it unset for normal output, or set it when diagnosing or recording a run.',
    'This action or preset is intended for deliberate one-command setup or inspection.',
    'Leave it unset unless the workload specifically requires this advanced behavior.'
];

function chooseCanonical(aliases) {
    return aliases.find(alias => alias.startsWith('--') && !alias.startsWith('--no-'))
        || aliases.find(alias => alias.startsWith('--'))
        || aliases[0];
}

function toId(alias) {
    const words = alias.replace(/^-+/, '').split(/[.-]/).filter(Boolean);
    return words[0] + words.slice(1).map(word => word[0].toUpperCase() + word.slice(1)).join('');
}

function toLabel(alias) {
    const words = alias.replace(/^-+/, '').split(/[.-]/).filter(Boolean);
    const acronyms = new Map([
        ['api', 'API'], ['cpu', 'CPU'], ['gpu', 'GPU'], ['hf', 'Hugging Face'], ['http', 'HTTP'],
        ['io', 'I/O'], ['json', 'JSON'], ['kv', 'KV'], ['mcp', 'MCP'], ['mmproj', 'Multimodal projector'],
        ['numa', 'NUMA'], ['rpc', 'RPC'], ['sse', 'SSE'], ['ssl', 'SSL'], ['swa', 'SWA'], ['tts', 'TTS'],
        ['ui', 'Web UI'], ['url', 'URL'], ['xtc', 'XTC']
    ]);
    return words.map((word, index) => {
        if (acronyms.has(word)) return acronyms.get(word);
        if (/^qwen$|^gemma$|^gpt$|^oss$|^lora$|^mirostat$|^yarn$|^rope$/i.test(word)) {
            return word[0].toUpperCase() + word.slice(1);
        }
        return index === 0 ? word[0].toUpperCase() + word.slice(1) : word;
    }).join(' ');
}

function categoryFor(canonical, aliases, modes) {
    const haystack = [canonical, ...aliases].join(' ');
    if (/(?:help|usage|version|cache-list|completion-bash|list-devices)/.test(haystack)) return 'presets';
    for (const [category, pattern] of categoryHints) if (pattern.test(haystack)) return category;
    return modes.length === 1 && modes[0] === 'server' ? 'server' : 'advanced';
}

function argumentTail(signature, aliases) {
    let end = 0;
    for (const alias of aliases) {
        const index = signature.indexOf(alias);
        if (index >= 0) end = Math.max(end, index + alias.length);
    }
    return signature.slice(end).replace(/^\s+/, '');
}

function preferredAlias(aliases, canonical) {
    return aliases.find(alias => /^-[^-]/.test(alias)) || canonical;
}

function valueFor(signature, aliases, canonical) {
    const tail = argumentTail(signature, aliases);
    const positive = aliases.find(alias => alias.startsWith('--') && !alias.startsWith('--no-'));
    const negative = aliases.find(alias => alias.startsWith('--no-'));
    if (!tail && positive && negative) {
        return {
            value: {
                type: 'choice',
                options: [
                    { value: '', label: 'Unset' },
                    { value: 'on', label: 'On' },
                    { value: 'off', label: 'Off' }
                ]
            },
            serialization: { emit: 'mapped', map: { on: positive, off: negative } }
        };
    }
    if (/\[(?:on\\?\|off|off\\?\|on)/i.test(tail)) {
        const auto = /auto/i.test(tail);
        const values = auto ? ['on', 'off', 'auto'] : ['on', 'off'];
        return {
            value: { type: 'choice', options: [{ value: '', label: 'Unset' }, ...values.map(value => ({ value, label: value[0].toUpperCase() + value.slice(1) }))] },
            serialization: { emit: 'pair', preferredAlias: preferredAlias(aliases, canonical) }
        };
    }
    const braces = tail.match(/\{([^}]+)\}/);
    if (braces) {
        const values = braces[1].split(',');
        return {
            value: { type: 'choice', options: [{ value: '', label: 'Unset' }, ...values.map(value => ({ value, label: value }))] },
            serialization: { emit: 'pair', preferredAlias: preferredAlias(aliases, canonical) }
        };
    }
    if (!tail) {
        const action = /(?:help|usage|version|cache-list|completion-bash|list-devices|default|-spec)$/.test(canonical);
        return {
            value: { type: action ? 'action' : 'boolean' },
            serialization: { emit: 'boolean', preferredAlias: preferredAlias(aliases, canonical) }
        };
    }
    if (/(?:PROMPT|GRAMMAR|SCHEMA|JSON|KWARGS)/.test(tail)) {
        return {
            value: { type: 'textarea' },
            serialization: { emit: 'pair', preferredAlias: preferredAlias(aliases, canonical) }
        };
    }
    if (numericAliases.has(canonical)) {
        return {
            value: { type: 'number' },
            serialization: { emit: 'pair', preferredAlias: preferredAlias(aliases, canonical) }
        };
    }
    if (/(?:^|\s)(?:N|INDEX|PORT|SECONDS|SEED)(?:$|\s)/.test(tail)) {
        return {
            value: { type: 'integer' },
            serialization: { emit: 'pair', preferredAlias: preferredAlias(aliases, canonical) }
        };
    }
    if (/(?:^|\s)(?:SIMILARITY|PROBABILITY|SCALE|THRESHOLD|P)(?:$|\s)/.test(tail)) {
        return {
            value: { type: 'number' },
            serialization: { emit: 'pair', preferredAlias: preferredAlias(aliases, canonical) }
        };
    }
    return {
        value: { type: 'string' },
        serialization: { emit: 'pair', preferredAlias: preferredAlias(aliases, canonical) }
    };
}

function extractUpstreamDefault(rowsForGroup) {
    for (const row of rowsForGroup) {
        const text = String(row.explanation || '')
            .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
            .replace(/<br\s*\/?\s*>/gi, ' ')
            .replace(/<[^>]+>/g, ' ');
        const match = text.match(/\(default:\s*([^)]+)\)/i)
            || text.match(/,\s*default:\s*([^.;)]+)/i);
        if (!match) continue;
        const cleaned = match[1].replace(/\s+/g, ' ').trim().replace(/^['"]|['"]$/g, '');
        if (!cleaned || cleaned === 'unused') continue;
        if (cleaned.length > 60) return `${cleaned.slice(0, 57).replace(/\s+\S*$/, '')}…`;
        return cleaned;
    }
    return '';
}

function extractAllowedValues(rowsForGroup) {
    for (const row of rowsForGroup) {
        const match = String(row.explanation || '').match(/allowed values:\s*([^<]+)/i);
        if (!match) continue;
        const values = match[1]
            .split(',')
            .map(item => item.trim().replace(/^['"`]|['"`]$/g, ''))
            .filter(Boolean);
        if (values.length >= 2) return values;
    }
    return null;
}

function summaryFromUpstream(explanation, label) {
    let summary = String(explanation || '')
        .split(/<br\s*\/?\s*>/i)[0]
        .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s*\(default[^)]*\)/gi, '')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/[,;:\s]+$/g, '')
        .replace(/[.!?]+$/g, '')
        .replace(/^whether to\s+/i, 'Controls whether to ')
        .replace(/^number of\s+/i, 'Sets the number of ')
        .replace(/^path to\s+/i, 'Sets the path to ')
        .replace(/^print\s+/i, 'Prints ')
        .replace(/^show\s+/i, 'Shows ')
        .replace(/^set\s+/i, 'Sets ')
        .replace(/^use\s+/i, 'Uses ')
        .replace(/^enable\s+/i, 'Enables ')
        .replace(/^ip address/i, 'IP address');
    if (!summary || summary.length < 16) summary = `Controls ${label.toLowerCase()} for llama.cpp`;
    if (summary.length > 200) summary = summary.slice(0, 197).replace(/\s+\S*$/, '').replace(/[,;:\s]+$/g, '');
    return `${summary[0].toUpperCase()}${summary.slice(1)}.`;
}

function stripBoilerplate(description) {
    let text = String(description || '').trim();
    for (const suffix of boilerplateSuffixes) {
        if (text.endsWith(suffix)) {
            text = text.slice(0, -suffix.length).trim();
        }
    }
    return text;
}

function isSecret(canonical) {
    return /(?:api-key$|hf-token$)/.test(canonical);
}

function providesModel(canonical) {
    return /^--(?:models-dir|models-preset|gpt-oss-|vision-gemma-|embd-gemma-|fim-qwen-)/.test(canonical);
}

function mergeChoiceOptions(existingValue, inferredValue) {
    if (existingValue?.optionsRef) return existingValue;
    if (existingValue?.type !== 'choice' || inferredValue?.type !== 'choice' || !inferredValue.options) {
        return existingValue;
    }
    const existingOptions = existingValue.options || [];
    const seen = new Set(existingOptions.map(opt => typeof opt === 'object' ? opt.value : opt));
    const merged = [...existingOptions];
    for (const opt of inferredValue.options) {
        const val = typeof opt === 'object' ? opt.value : opt;
        if (!seen.has(val)) {
            merged.push(opt);
            seen.add(val);
        }
    }
    return { ...existingValue, options: merged };
}

const usedIds = new Set();
const flags = groups.sort((a, b) => a.order - b.order).map(group => {
    const existing = group.aliases.map(alias => currentByAlias.get(alias)).find(Boolean);
    const provisionalCanonical = chooseCanonical(group.aliases);
    const custom = special.get(provisionalCanonical)
        || (existing ? special.get(existing.canonical) : null);
    const manual = existing && manualIds.has(existing.id) ? existing : null;
    const canonical = custom?.canonical || (existing && group.aliases.includes(existing.canonical) ? existing.canonical : provisionalCanonical);
    let id = custom?.id || existing?.id || toId(canonical);
    if (usedIds.has(id)) {
        let suffix = 2;
        while (usedIds.has(`${id}${suffix}`)) suffix += 1;
        id = `${id}${suffix}`;
    }
    usedIds.add(id);

    const modes = [...group.modes].sort((a, b) => ['cli', 'server'].indexOf(a) - ['cli', 'server'].indexOf(b));
    const label = custom?.label || existing?.label || toLabel(canonical);
    const category = custom?.category || existing?.category || categoryFor(canonical, group.aliases, modes);
    const inferred = valueFor(group.rows[0].signature, group.aliases, canonical);
    const upstreamDefault = extractUpstreamDefault(group.rows);

    let value;
    if (custom?.value) {
        value = { ...custom.value };
    } else if (manual?.value) {
        value = { ...manual.value };
    } else if (existing?.value) {
        value = mergeChoiceOptions({ ...existing.value }, inferred.value);
    } else {
        value = { ...inferred.value };
    }

    if (value.type === 'choice' && value.options) {
        value.options = value.options.map(option => typeof option === 'string'
            ? { value: option, label: option ? option[0].toUpperCase() + option.slice(1) : 'Unset' }
            : option);
    }

    if (upstreamDefault) value.upstreamDefault = upstreamDefault;
    else delete value.upstreamDefault;

    const serialization = custom?.serialization
        || manual?.serialization
        || existing?.serialization
        || inferred.serialization;

    const cleanUpstreamSummary = summaryFromUpstream(group.rows[0].explanation, label);
    let description;
    if (custom?.description) {
        description = custom.description;
    } else if (manual?.description) {
        description = stripBoilerplate(manual.description) || cleanUpstreamSummary;
    } else {
        description = cleanUpstreamSummary;
    }

    const record = {
        id,
        label,
        category,
        modes,
        canonical,
        aliases: group.aliases.filter(alias => alias !== canonical),
        value,
        description,
        serialization
    };

    const sourcePriority = new Map([
        ['--model', 1], ['--hf-repo', 2], ['--model-url', 3], ['--docker-repo', 4]
    ]).get(canonical);
    if (sourcePriority) record.sourcePriority = sourcePriority;
    if (providesModel(canonical)) record.providesModel = true;

    const validation = custom?.validation || manual?.validation || existing?.validation
        || (canonical === '--port' ? { integer: true, min: 1, max: 65535 } : null);
    if (validation) record.validation = validation;

    if (isSecret(canonical)) record.secret = true;
    if (group.rows.some(row => /DEPRECATED/i.test(row.explanation))) record.deprecated = true;
    if (group.rows.some(row => /experimental/i.test(row.explanation))) record.experimental = true;
    return record;
});

// Sync cacheTypes optionSet and quantizedCacheTypes with upstream allowed values.
const cacheGroup = groups.find(group => group.aliases.includes('--cache-type-k'));
const upstreamCacheTypes = cacheGroup ? extractAllowedValues(cacheGroup.rows) : null;
const optionSets = { ...current.optionSets };
const validationSets = { ...current.validationSets };
if (upstreamCacheTypes) {
    optionSets.cacheTypes = [
        { value: '', label: 'Unset' },
        ...upstreamCacheTypes.map(value => ({ value, label: value }))
    ];
    validationSets.quantizedCacheTypes = upstreamCacheTypes.filter(type => !['f32', 'f16', 'bf16'].includes(type));
}

// Rename sidebar category "Presets & actions" to "Model defaults & actions" to avoid Preset dropdown collision.
const categories = current.categories.map(category => category.id === 'presets'
    ? { ...category, label: 'Model defaults & actions' }
    : category);

// Ensure public-server and tensor-split-format live declaratively in compatibilityRules.
const compatibilityRules = [...(current.compatibilityRules || [])];
const hasRule = id => compatibilityRules.some(rule => rule.id === id);
if (!hasRule('public-server')) {
    compatibilityRules.push({
        id: 'public-server',
        severity: 'warning',
        fieldId: 'host',
        modes: ['server'],
        message: 'Server is bound to 0.0.0.0 without an API key or API key file.',
        when: {
            all: [
                { fieldId: 'host', operator: 'equals', value: '0.0.0.0' },
                { fieldId: 'apiKey', operator: 'notFilled' },
                { fieldId: 'apiKeyFile', operator: 'notFilled' }
            ]
        }
    });
}
if (!hasRule('tensor-split-format')) {
    compatibilityRules.push({
        id: 'tensor-split-format',
        severity: 'warning',
        fieldId: 'tensorSplit',
        message: 'Tensor split contains unusual characters; use comma-separated proportions such as 1,1 or 3,1.',
        when: {
            all: [
                { fieldId: 'tensorSplit', operator: 'filled' },
                { fieldId: 'tensorSplit', operator: 'notMatches', pattern: '^[0-9.,\\s]+$' }
            ]
        }
    });
}

// Drop dead `featured` property from non-flag fields as well.
const fields = (current.fields || []).map(({ featured, ...rest }) => rest);

const output = {
    ...current,
    meta: { ...current.meta, auditedAt: new Date().toISOString().slice(0, 10) },
    optionSets,
    validationSets,
    compatibilityRules,
    categories,
    fields,
    flags
};

fs.writeFileSync(path.join(root, 'flags.json'), `${JSON.stringify(output, null, 2)}\n`);
console.log(`Wrote ${flags.length} current option groups to flags.json.`);
