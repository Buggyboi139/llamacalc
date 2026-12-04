const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRegistry } = require('../lib/registry.js');
const { defaultState } = require('../lib/state.js');
const { validateState } = require('../lib/validation.js');
const { buildArguments } = require('../lib/command-builder.js');
const { applyPreset } = require('../lib/presets.js');

const data = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'flags.json'), 'utf8'));
const registry = createRegistry(data);

function makeState(values = {}, ui = {}) {
    const state = defaultState(registry);
    Object.assign(state, ui);
    Object.assign(state.values, values);
    return state;
}

function values(model) {
    return model.segments.map(segment => segment.value);
}

test('local model wins source conflicts and empty fields are omitted', () => {
    const state = makeState({
        modelPath: '/models/Model One.gguf',
        hfRepo: 'org/repo',
        ctxSize: '4096',
        temp: ''
    });
    const model = buildArguments(registry, state, validateState(registry, state));

    assert.deepEqual(values(model), ['-m', '/models/Model One.gguf', '-c', '4096']);
    assert.match(model.warnings.find(warning => warning.id === 'source-conflict').message, /Priority is local path/);
});

test('HF file and token emit only with the selected HF source', () => {
    const state = makeState({ hfRepo: 'org/repo', hfFile: 'q4.gguf', hfToken: 'token' });
    const model = buildArguments(registry, state, validateState(registry, state));

    assert.deepEqual(values(model), ['-hf', 'org/repo', '-hff', 'q4.gguf', '-hft', 'token']);

    const localState = makeState({ modelPath: '/local.gguf', hfFile: 'ignored.gguf', hfToken: 'ignored' });
    assert.deepEqual(values(buildArguments(registry, localState, validateState(registry, localState))), ['-m', '/local.gguf']);
});

test('boolean, mapped, and pair serialization metadata become argument segments', () => {
    const state = makeState({ swaFull: true, logJsonl: 'off', flashAttn: 'auto' });
    const model = buildArguments(registry, state, validateState(registry, state));

    assert.deepEqual(values(model), ['--swa-full', '-fa', 'auto', '--no-log-jsonl']);
    assert.ok(model.segments.every(segment => segment.kind === 'argument'));
});

test('raw passthrough keeps each non-empty line verbatim and last', () => {
    const state = makeState({
        ctxSize: '2048',
        extraFlags: '--foo value\n\n --bar="two words" '
    });
    const model = buildArguments(registry, state, validateState(registry, state));

    assert.deepEqual(model.segments.slice(-2), [
        { kind: 'raw', value: '--foo value' },
        { kind: 'raw', value: '--bar="two words"' }
    ]);
});

test('invalid registered values remain in state but are omitted from arguments', () => {
    const state = makeState({ port: '70000', ctxSize: '4096' });
    const validation = validateState(registry, state);
    const model = buildArguments(registry, state, validation);

    assert.equal(state.values.port, '70000');
    assert.equal(values(model).includes('--port'), false);
    assert.deepEqual(values(model), ['-c', '4096']);
});

test('mode filters flags and platform chooses executable defaults', () => {
    const state = makeState({ prompt: 'hello', host: '127.0.0.1' }, { mode: 'cli', platform: 'windows' });
    const model = buildArguments(registry, state, validateState(registry, state));

    assert.equal(model.executable, '.\\llama.cpp\\build\\bin\\Release\\llama-cli.exe');
    assert.deepEqual(values(model), ['-p', 'hello']);
});

test('explicit executable paths override platform defaults', () => {
    const state = makeState({ serverPath: '/opt/llama server' }, { mode: 'server', platform: 'macos' });
    assert.equal(buildArguments(registry, state, validateState(registry, state)).executable, '/opt/llama server');
});

test('DFlash shortcut emits one draft model and automatic speculative type', () => {
    const state = makeState({ dflashModel: '/models/DFlash model.gguf' });
    const model = buildArguments(registry, state, validateState(registry, state));

    assert.deepEqual(values(model), ['-md', '/models/DFlash model.gguf', '--spec-type', 'draft-dflash']);
});

test('DFlash overrides generic speculative fields without duplicating validation warnings', () => {
    const state = makeState({
        dflashModel: '/models/dflash.gguf',
        specDraftModel: '/models/generic.gguf',
        specType: 'draft-mtp'
    });
    const model = buildArguments(registry, state, validateState(registry, state));

    assert.deepEqual(values(model), ['-md', '/models/dflash.gguf', '--spec-type', 'draft-dflash']);
    assert.equal(model.warnings.filter(warning => warning.id === 'dflash-override').length, 0);
    assert.equal(model.warnings.filter(warning => warning.id === 'draft-source-conflict').length, 1);
    assert.equal(model.warnings.filter(warning => warning.id === 'dflash-type-override').length, 1);
});

test('speculative presets generate the documented fixed arguments', () => {
    const recipes = [
        ['defaultSpeculative', ['--spec-default']],
        ['mtp', ['--spec-type', 'draft-mtp']],
        ['draftModel', ['--spec-type', 'draft-simple']],
        ['eagle3', ['--spec-type', 'draft-eagle3']],
        ['ngram', ['--spec-type', 'ngram-simple']]
    ];

    for (const [presetId, expected] of recipes) {
        const state = makeState();
        applyPreset(registry, state, presetId);
        assert.deepEqual(
            values(buildArguments(registry, state, validateState(registry, state))),
            expected,
            presetId
        );
    }
});

test('DFlash preset combines its focused model field with automatic type', () => {
    const state = makeState();
    applyPreset(registry, state, 'dflash');
    state.values.dflashModel = '/models/DFlash model.gguf';

    assert.deepEqual(
        values(buildArguments(registry, state, validateState(registry, state))),
        ['-md', '/models/DFlash model.gguf', '--spec-type', 'draft-dflash']
    );
});

test('server workload presets generate their fixed semantic arguments', () => {
    const cases = [
        ['chatApi', []],
        ['embeddings', ['--embedding']],
        ['reranking', ['--pooling', 'rank', '--embedding', '--rerank']]
    ];

    for (const [presetId, expected] of cases) {
        const state = makeState();
        applyPreset(registry, state, presetId);
        assert.deepEqual(
            values(buildArguments(registry, state, validateState(registry, state))),
            expected,
            presetId
        );
    }
});

test('supports auto/all GPU layers, scaled adapters, split-pair, repeat-pair, and PATH binary mode', () => {
    const state = makeState({
        modelPath: '/models/qwen.gguf',
        gpuLayers: 'all',
        loraScaled: 'a.gguf:0.5',
        controlVectorLayerRange: '1 12',
        overrideTensor: 'blk\\.0=CPU\nblk\\.1=CPU'
    }, { usePathExecutable: true, platform: 'linux', mode: 'server' });

    const validation = validateState(registry, state);
    assert.equal(validation.errorsById.size, 0);

    const model = buildArguments(registry, state, validation);
    assert.equal(model.executable, 'llama-server');
    assert.deepEqual(model.groups, [
        { kind: 'group', values: ['-m', '/models/qwen.gguf'] },
        { kind: 'group', values: ['-ot', 'blk\\.0=CPU'] },
        { kind: 'group', values: ['-ot', 'blk\\.1=CPU'] },
        { kind: 'group', values: ['-ngl', 'all'] },
        { kind: 'group', values: ['--lora-scaled', 'a.gguf:0.5'] },
        { kind: 'group', values: ['--control-vector-layer-range', '1', '12'] }
    ]);
});

test('router flags and model-default actions suppress the missing-source warning', () => {
    for (const valuesOverride of [
        { modelsDir: '/models' },
        { modelsPreset: '/models/presets.ini' },
        { gptOss20bDefault: true },
        { fimQwen7bSpec: true }
    ]) {
        const state = makeState(valuesOverride);
        const model = buildArguments(registry, state, validateState(registry, state));
        assert.equal(model.warnings.some(w => w.id === 'missing-source'), false, JSON.stringify(valuesOverride));
    }
});
