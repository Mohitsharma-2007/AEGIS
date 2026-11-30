using System.Collections.Concurrent;
using System.Diagnostics;
using Ages.Contracts;

namespace Ages.Agents;

/// <summary>
/// Native background agent job runner & dynamic PowerShell executor
/// (mirrors HeyClicky.Agents.dll + HarnessRuntime turn/steer/cancel lifecycle).
/// </summary>
public sealed class AgentRunner
{
    private readonly ConcurrentDictionary<string, CancellationTokenSource> _active = new();

    public async Task<AgentJobSnapshot> RunPowerShellCommandAsync(string jobId, string command, CancellationToken externalCt = default)
    {
        using var linked = CancellationTokenSource.CreateLinkedTokenSource(externalCt);
        _active[jobId] = linked;
        try
        {
            var psi = new ProcessStartInfo
            {
                FileName = "powershell.exe",
                Arguments = $"-NoProfile -ExecutionPolicy Bypass -Command \"{command.Replace("\"", "\\\"")}\"",
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                UseShellExecute = false,
                CreateNoWindow = true
            };
            using var proc = Process.Start(psi) ?? throw new InvalidOperationException("Failed to start PowerShell.");
            var stdout = await proc.StandardOutput.ReadToEndAsync(linked.Token);
            var stderr = await proc.StandardError.ReadToEndAsync(linked.Token);
            await proc.WaitForExitAsync(linked.Token);

            var output = string.IsNullOrWhiteSpace(stdout) ? stderr : stdout;
            return new AgentJobSnapshot(jobId, "powershell", command, proc.ExitCode == 0 ? "completed" : "failed", output.Trim(), DateTimeOffset.Now);
        }
        finally
        {
            _active.TryRemove(jobId, out _);
        }
    }

    public bool Cancel(string jobId)
    {
        if (_active.TryRemove(jobId, out var cts))
        {
            cts.Cancel();
            return true;
        }
        return false;
    }
}
