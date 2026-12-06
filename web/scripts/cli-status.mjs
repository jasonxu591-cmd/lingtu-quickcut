import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const limits = { timeout: 7_000, maxBuffer: 256 * 1024, windowsHide: true };
const auth = ['auth', 'status', '--system', 'create'];
let pending;

async function cliData(cli, args) {
  try {
    const { stdout } = await run(cli, [...args, '--request-timeout', '4s', '--json'], limits);
    const result = JSON.parse(stdout);
    return result.ok === true ? result.data : undefined;
  } catch {
    return undefined;
  }
}

async function checkCli() {
  const fallback = join(homedir(), '.local', 'bin', process.platform === 'win32' ? 'lingtu.exe' : 'lingtu');
  let cli = 'lingtu';
  let help;
  try {
    help = await run(cli, ['auth', 'status', '--help'], limits);
  } catch (error) {
    if (error.code !== 'ENOENT') return { state: Number.isInteger(error.code) ? 'upgrade_required' : 'unavailable' };
    cli = fallback;
    try {
      help = await run(cli, ['auth', 'status', '--help'], limits);
    } catch (fallbackError) {
      if (fallbackError.code === 'ENOENT') return { state: 'missing' };
      return { state: Number.isInteger(fallbackError.code) ? 'upgrade_required' : 'unavailable' };
    }
  }
  if (!help.stdout.includes('--verify')) return { state: 'upgrade_required' };

  const local = await cliData(cli, auth);
  if (local?.configured === false) return { state: 'signed_out' };
  if (local?.configured !== true) return { state: 'unavailable' };
  const verified = await cliData(cli, [...auth, '--verify']);
  if (verified?.verified !== true) return { state: 'unverified' };

  const status = { state: 'signed_in' };
  if (Number.isSafeInteger(verified.accountId) && verified.accountId > 0) status.accountId = String(verified.accountId);
  const { products } = await cliData(cli, ['balance', '--all']) ?? {};
  const account = Array.isArray(products) ? products.find(product => product?.system === 'create') : undefined;
  const displayText = value => typeof value === 'string' ? value.trim().slice(0, 120) : '';
  status.nickname = account?.state === 'verified' ? displayText(account.account_name) : '';
  status.workspace = displayText(account?.workspace_name);
  if (!status.workspace) {
    const current = await cliData(cli, ['workspace', 'current']);
    status.workspace = displayText(current?.workspace?.name);
  }
  return status;
}

export function readCliStatus() {
  pending ??= checkCli().finally(() => { pending = undefined; });
  return pending;
}
