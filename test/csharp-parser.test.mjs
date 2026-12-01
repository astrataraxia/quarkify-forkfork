import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cliPath = path.join(repoRoot, 'quarkify.mjs');

async function withTempWorkspace(fn) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'quarkify-csharp-'));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('C# parser handles file-scoped namespaces, nested generics, tuple returns, nested types, overloads, and strict coverage', async () => {
  await withTempWorkspace(async (workspace) => {
    const srcDir = path.join(workspace, 'src');
    const outDir = path.join(workspace, '.quarkify', 'output');
    await mkdir(path.join(srcDir, 'bin', 'Debug'), { recursive: true });
    await mkdir(path.join(srcDir, 'obj'), { recursive: true });
    // Ignored build artifacts
    await writeFile(path.join(srcDir, 'bin', 'Debug', 'Ignored.cs'), 'public class IgnoredBin {}\n');
    await writeFile(path.join(srcDir, 'obj', 'IgnoredObj.cs'), 'public class IgnoredObj {}\n');

    await writeFile(path.join(srcDir, 'Client.cs'), [
      'using System;',
      'using System.Collections.Immutable;',
      'using System.Threading;',
      'using System.Threading.Tasks;',
      '',
      'namespace Demo.App;',
      '',
      '#if DEBUG',
      'public enum Platform { Chzzk, Soop }',
      '#endif',
      '',
      'public sealed record StreamDto(',
      '    [property: JsonPropertyName("id")] string Id,',
      '    string Title);',
      '',
      'public sealed class StreamClient',
      '{',
      '    private readonly string _endpoint = @"https://example.com/{keep}/";',
      '',
      '    public StreamClient(string endpoint)',
      '    {',
      '        _endpoint = $"{endpoint}/{{brace}}";',
      '    }',
      '',
      '    [Fact]',
      '    public Task<ImmutableArray<string>> CollectAsync(CancellationToken ct)',
      '        => CollectAsync(null, ct);',
      '',
      '    public Task<ImmutableArray<string>> CollectAsync(string? filter, CancellationToken ct)',
      '    {',
      '        return CollectCoreAsync(filter, ct);',
      '    }',
      '',
      '    private async Task<ImmutableArray<string>> CollectCoreAsync(string? filter, CancellationToken ct)',
      '    {',
      '        var guard = await GuardAsync(filter);',
      '        var pair = FormatPair(guard.Ok);',
      '        var raw = """',
      '            { not a block }',
      '            """;',
      '        return guard.Ok ? ImmutableArray.Create(pair.Label) : ImmutableArray<string>.Empty;',
      '    }',
      '',
      '    private static async Task<(bool Ok, string? Error)> GuardAsync(string? value)',
      '    {',
      '        await Task.CompletedTask;',
      '        return (value is not null, null);',
      '    }',
      '',
      '    private static (string Label, string Pill) FormatPair(bool ok) => ok ? ("ok", "green") : ("err", "red");',
      '',
      '    public sealed record InnerRow(string Key, string Val);',
      '',
      '    private sealed class InnerHandler(string name)',
      '    {',
      '        public string Handle() => name;',
      '    }',
      '}',
    ].join('\n'));

    const configPath = path.join(workspace, '.quarkify', 'config.json');
    await mkdir(path.dirname(configPath), { recursive: true });
    await writeFile(configPath, JSON.stringify({
      srcDir,
      outDir,
      sourceFiles: ['Client.cs'],
    }, null, 2));

    const res = spawnSync(process.execPath, [cliPath, '--strict-coverage', '--full', configPath], {
      cwd: repoRoot,
      encoding: 'utf8',
    });

    assert.equal(res.status, 0, res.stderr || res.stdout);
    assert.match(res.stdout, /100\.0%\)/);

    const tsv = await readFile(path.join(outDir, 'symbols.tsv'), 'utf8');
    assert.match(tsv, /\benum\t-\tPlatform\b/);
    assert.match(tsv, /\brecord\t-\tStreamDto\b/);
    assert.match(tsv, /\bclass\t-\tStreamClient\b/);
    assert.match(tsv, /\bfn\tStreamClient\tStreamClient\b/);
    assert.match(tsv, /\bfn\tStreamClient\tCollectAsync\b.*fn__CollectAsync\b/);
    assert.match(tsv, /\bfn\tStreamClient\tCollectAsync\b.*fn__CollectAsync__2\b/);
    assert.match(tsv, /\bfn\tStreamClient\tCollectCoreAsync\b/);
    assert.match(tsv, /\bfn\tStreamClient\tGuardAsync\b/);
    assert.match(tsv, /\bfn\tStreamClient\tFormatPair\b/);
    assert.match(tsv, /\brecord\tStreamClient\tInnerRow\b/);
    assert.match(tsv, /\bclass\tStreamClient\tInnerHandler\b/);
    assert.match(tsv, /\bfn\tInnerHandler\tHandle\b/);

    // Call-graph symlinks for CollectCoreAsync -> GuardAsync & FormatPair
    const collectCoreCallsDir = path.join(
      outDir,
      'quark',
      'file__Client.cs',
      'class__StreamClient',
      'fn__CollectCoreAsync',
      'calls',
    );
    const callEntries = await readdir(collectCoreCallsDir);
    assert.equal(callEntries.includes('StreamClient.GuardAsync'), true, `Got: ${callEntries}`);
    assert.equal(callEntries.includes('StreamClient.FormatPair'), true, `Got: ${callEntries}`);

    const guardCalledByDir = path.join(
      outDir,
      'quark',
      'file__Client.cs',
      'class__StreamClient',
      'fn__GuardAsync',
      'called_by',
    );
    const calledByEntries = await readdir(guardCalledByDir);
    assert.equal(calledByEntries.includes('StreamClient.CollectCoreAsync'), true, `Got: ${calledByEntries}`);

    // Primary constructor fields on body-less record and primary-constructor class
    const dtoEntries = await readdir(path.join(outDir, 'quark', 'file__Client.cs', 'record__StreamDto'));
    assert.equal(dtoEntries.includes('field__Id'), true, `Got: ${dtoEntries}`);
    assert.equal(dtoEntries.includes('field__Title'), true, `Got: ${dtoEntries}`);
    const innerHandlerEntries = await readdir(
      path.join(outDir, 'quark', 'file__Client.cs', 'class__StreamClient', 'class__InnerHandler'),
    );
    assert.equal(innerHandlerEntries.includes('field__name'), true, `Got: ${innerHandlerEntries}`);
  });
});
