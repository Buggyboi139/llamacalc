const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRegistry } = require('../lib/registry.js');
const { tokenizeCommand, parseCommand } = require('../lib/importer.js');
const { validateState } = require('../lib/validation.js');
const { buildArguments } = require('../lib/command-builder.js');
const { serializeCommand } = require('../lib/serializers.js');

const data = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'flags.json'), 'utf8'));
const registry = createRegistry(data);

test('tokenizes multiline POSIX, PowerShell, and Command Prompt commands', () => {
    assert.deepEqual(
        tokenizeCommand("./llama-server \\\n  -m '/models/Model One.gguf' \\\n  --port=8080"),
        ['./llama-server', '-m', '/models/Model One.gguf', '--port=8080']
    );
    assert.deepEqual(
        tokenizeCommand("llama-cli.exe `\n  -m 'C:\\Models\\It''s Fine.gguf' `\n  -p \"hello \\\"world\\\"\""),
        ['llama-cli.exe', '-m', "C:\\Models\\It's Fine.gguf", '-p', 'hello "world"']
    );
    assert.deepEqual(
        tokenizeCommand('llama-server.exe ^\n  -m "C:\\Models\\one.gguf" ^\n  -c 16384'),
        ['llama-server.exe', '-m', 'C:\\Models\\one.gguf', '-c', '16384']
    );
});

test('parses registered flags, split-pair, repeat-pair, and DFlash shortcuts', () => {
    const cmd = [
        'llama-server \\',
        "  -m '/models/qwen3.gguf' \\",
        '  -md /models/dflash.gguf \\',
        '  --spec-type draft-dflash \\',
        '  -ngl all \\',
        '  -fa on \\',
        '  --no-jinja \\',
        '  --control-vector-layer-range 2 14 \\',
        "  -ot 'blk\\.0\\.ffn_.*=CPU' \\",
        "  -ot 'blk\\.1\\.ffn_.*=CPU' \\",
        '  --unknown-flag foo'
    ].join('\n');

    const result = parseCommand(cmd, registry);
    assert.equal(result.state.mode, 'server');
    assert.equal(result.state.usePathExecutable, true);
    assert.equal(result.state.values.modelPath, '/models/qwen3.gguf');
    assert.equal(result.state.values.dflashModel, '/models/dflash.gguf');
    assert.equal(result.state.values.specDraftModel, '');
    assert.equal(result.state.values.specType, '');
    assert.equal(result.state.activePreset, 'dflash');
    assert.equal(result.state.values.gpuLayers, 'all');
    assert.equal(result.state.values.flashAttn, 'on');
    assert.equal(result.state.values.jinja, 'off');
    assert.equal(result.state.values.controlVectorLayerRange, '2 14');
    assert.equal(result.state.values.overrideTensor, 'blk\\.0\\.ffn_.*=CPU\nblk\\.1\\.ffn_.*=CPU');
    assert.equal(result.state.values.extraFlags, '--unknown-flag foo');
    assert.equal(result.state.activeCategory, 'configured');
    assert.equal(result.unknownFlags.length, 1);
});

test('round-trips generated multiline commands cleanly', () => {
    const original = [
        './llama.cpp/build/bin/llama-cli \\',
        "  -m '/models/O'\\''Brien.gguf' \\",
        '  -c 32768 \\',
        '  -fa on \\',
        "  -ot 'blk\\.0=CPU' \\",
        '  -ngl auto'
    ].join('\n');

    const { state } = parseCommand(original, registry);
    const validation = validateState(registry, state);
    const model = buildArguments(registry, state, validation);
    const rebuilt = serializeCommand(model, state);

    assert.equal(rebuilt, original);
});
