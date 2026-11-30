import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface GwsCliStatus {
  gwsInstalled: boolean;
  gogInstalled: boolean;
  activeCli: 'gws' | 'gog' | 'none';
  installHint: string;
}

export class GoogleWorkspaceCliBridge {
  async detect(): Promise<GwsCliStatus> {
    const check = async (bin: string) => {
      try {
        await execFileAsync(process.platform === 'win32' ? 'where.exe' : 'which', [bin], { timeout: 4000, windowsHide: true });
        return true;
      } catch {
        return false;
      }
    };
    const [gwsInstalled, gogInstalled] = await Promise.all([check('gws'), check('gog')]);
    return {
      gwsInstalled,
      gogInstalled,
      activeCli: gwsInstalled ? 'gws' : gogInstalled ? 'gog' : 'none',
      installHint: 'npm install -g @googleworkspace/cli && gws auth login',
    };
  }

  async runCommand(service: 'gmail' | 'drive' | 'calendar' | 'docs' | 'sheets', args: string[]): Promise<{ ok: boolean; cli: string; output: unknown; error?: string }> {
    const status = await this.detect();
    if (status.activeCli === 'none') {
      return {
        ok: false,
        cli: 'none',
        output: null,
        error: `Google Workspace CLI not installed yet. Run: ${status.installHint}`,
      };
    }
    const bin = status.activeCli;
    const cliArgs = bin === 'gws' ? [service, ...args, '--format', 'json'] : ['--json', service, ...args];
    try {
      const { stdout } = await execFileAsync(bin, cliArgs, { timeout: 20000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 });
      let output: unknown = stdout.trim();
      try {
        output = JSON.parse(stdout);
      } catch {}
      return { ok: true, cli: bin, output };
    } catch (err) {
      return { ok: false, cli: bin, output: null, error: err instanceof Error ? err.message : String(err) };
    }
  }
}
