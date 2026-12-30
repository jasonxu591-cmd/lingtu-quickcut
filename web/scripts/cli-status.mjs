import { readCreateCredential, extendBalance } from './profile.mjs';
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { join, win32 } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const limits = { timeout: 7_000, maxBuffer: 256 * 1024, windowsHide: true };
const auth = ['auth', 'status', '--system', 'create'];
const productUnits = { create: '算力', lingtuai: '点', audio: '算力', link2: '积分', paijian: '' };
const productStates = new Map([
  ['verified', 'authorized'],
  ['identity_unavailable', 'authorized'],
  ['unconfigured', 'unauthorized'],
  ['authentication_required', 'expired'],
]);
const balanceStates = new Map([
  ['ready', 'ready'],
  ['unselected', 'workspace_required'],
  ['invalid_selection', 'workspace_required'],
  ['missing_scope', 'permission_required'],
  ['unauthorized', 'permission_required'],
  ['authorization_required', 'permission_required'],
]);
let pendingCli;
// Never share an in-flight account request across credential revisions.
const pending = new Map();
function sharedRequest(key, load) {
  if (!pending.has(key)) pending.set(key, load().finally(() => pending.delete(key)));
  return pending.get(key);
}

async function cliResult(cli, args, options = limits) {
  try {
    const { stdout } = await run(cli, [...args, '--request-timeout', '4s', '--json'], options);
    return JSON.parse(stdout);
  } catch (error) {
    // The CLI can return a structured error with a non-zero exit code.
    if (Number.isInteger(error.code) && (error.stdout || error.stderr)) {
      try {
        return JSON.parse(error.stdout || error.stderr);
      } catch {}
    }
    return undefined;
  }
}

async function cliData(cli, args, options) {
  const result = await cliResult(cli, args, options);
  return result?.ok === true ? result.data : undefined;
}

async function findCli() {
  const windows = process.platform === 'win32';
  const candidates = ['lingtu'];
  if (windows && process.env.LOCALAPPDATA) {
    candidates.push(join(process.env.LOCALAPPDATA, 'Lingtu', 'bin', 'lingtu-cli.exe'));
  }
  candidates.push(join(homedir(), '.local', 'bin', windows ? 'lingtu.exe' : 'lingtu'));
  let cli;
  let help;
  for (const candidate of candidates) {
    try {
      help = await run(candidate, ['auth', 'status', '--help'], limits);
      cli = candidate;
      break;
    } catch (error) {
      if (error.code !== 'ENOENT') return { state: Number.isInteger(error.code) ? 'upgrade_required' : 'unavailable' };
    }
  }
  if (!cli) return { state: 'missing' };
  if (!help.stdout.includes('--verify')) return { state: 'upgrade_required' };
  return { state: 'ready', cli };
}

function checkedCli() {
  pendingCli ??= findCli().finally(() => { pendingCli = undefined; });
  return pendingCli;
}

// Keep the CLI's production credential scoped to the official creation service.
export async function createCliKey(origin) {
  if (process.env.LINGTU_CLI_KEY) return process.env.LINGTU_CLI_KEY;
  if (!readCreateCredential || !['darwin', 'win32'].includes(process.platform) || origin !== 'https://create.ailingtu.cn') return;
  const { cli } = await checkedCli();
  if (!cli) return;
  const local = await cliData(cli, auth);
  return readCreateCredential(process.platform, local, run, limits);
}

function readBalance(cli, revision) {
  return sharedRequest('balance:' + revision, () => cliData(cli, ['balance', '--all']).then(data => {
    const products = Array.isArray(data?.products) ? data.products : [];
    return new Map(products.filter(product => Object.hasOwn(productUnits, product?.system))
      .map(product => [product.system, product]));
  }));
}

const displayText = value => typeof value === 'string' ? value.trim().slice(0, 120) : '';

// Marshal only the CREDENTIALW prefix through LastWritten (FILETIME).
const windowsModified = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class QuickCutLogin {
    [StructLayout(LayoutKind.Sequential)]
    private struct Header {
        public uint Flags, Type;
        public IntPtr TargetName, Comment;
        public uint LastWrittenLow, LastWrittenHigh;
    }

    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    private static extern bool CredReadW(string target, uint type, uint flags, out IntPtr result);
    [DllImport("advapi32.dll", ExactSpelling = true)]
    private static extern void CredFree(IntPtr result);

    public static string Modified() {
        IntPtr ptr;
        if (!CredReadW("lingtu-cli:production:create:https://create.ailingtu.cn", 1, 0, out ptr)) return null;
        try {
            var header = (Header)Marshal.PtrToStructure(ptr, typeof(Header));
            return header.LastWrittenHigh.ToString("X8") + header.LastWrittenLow.ToString("X8");
        } finally {
            CredFree(ptr);
        }
    }
}
'@
[Console]::Write([QuickCutLogin]::Modified())
`;

// Environment credentials can change when the dashboard process restarts.
const session = randomUUID();
export async function localRevision(local, platform = process.platform, execute = run) {
  let version = local.accountId ?? session;
  if (local.system === 'create' && local.source === 'keychain'
      && local.environment === 'production' && local.origin === 'https://create.ailingtu.cn') {
    try {
      if (platform === 'win32') {
        const shell = win32.join(process.env.SystemRoot || 'C:\\Windows',
          'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
        const { stdout } = await execute(shell, [
          '-NoLogo', '-NoProfile', '-NonInteractive', '-Command', windowsModified,
        ], limits);
        if (/^[0-9A-F]{16}$/.test(stdout.trim())) version = stdout.trim();
      } else if (platform === 'darwin') {
        // Only read item attributes. Never request the password (-w or -g).
        const { stdout } = await execute('/usr/bin/security', [
          'find-generic-password', '-s', 'lingtu-cli', '-a', 'production:create:' + local.origin,
        ], limits);
        version = /"mdat"<timedate>=0x([0-9a-f]+)/i.exec(stdout)?.[1] ?? version;
      }
    } catch {
      // Keep the time-based refresh when metadata is unavailable.
    }
  }
  return createHash('sha256').update(JSON.stringify([local.source, local.environment, version])).digest('hex');
}

async function localStatus({ state, cli }) {
  if (!cli) return { state };
  const local = await cliData(cli, auth);
  if (local?.configured === false) return { state: 'signed_out' };
  if (local?.configured !== true) return { state: 'unavailable' };
  return { state: 'configured', cli, revision: await localRevision(local) };
}

export async function readLocalCliStatus() {
  const { state, revision } = await localStatus(await checkedCli());
  return { state, revision };
}

async function checkStatus(cli, revision) {
  const verified = await cliData(cli, [...auth, '--verify']);
  if (verified?.verified !== true) return { state: 'unverified' };

  const status = { state: 'signed_in', revision };
  if (Number.isSafeInteger(verified.accountId) && verified.accountId > 0) status.accountId = String(verified.accountId);
  const account = (await readBalance(cli, revision)).get('create');
  status.nickname = account?.state === 'verified' ? displayText(account.account_name) : '';
  status.workspace = displayText(account?.workspace_name);
  if (!status.workspace) {
    const current = await cliData(cli, ['workspace', 'current']);
    status.workspace = displayText(current?.workspace?.name);
  }
  return status;
}

async function verifyAuthorization(cli, system) {
  const command = ['auth', 'status', '--system', system];
  const local = await cliData(cli, command);
  if (local?.configured === false) return 'unauthorized';
  if (local?.configured !== true) return 'unavailable';
  const result = await cliResult(cli, [...command, '--verify']);
  if (result?.ok === true && result.data?.verified === true) return 'authorized';
  return ['authentication', 'authorization'].includes(result?.error?.type) ? 'expired' : 'unavailable';
}

function amount(value) {
  const numeric = Number.isSafeInteger(value) ? String(value) : value;
  return typeof numeric === 'string' && /^\d{1,30}(?:\.\d{1,12})?$/.test(numeric) ? numeric : undefined;
}

function publicProduct(system, state, product) {
  const row = { system, state };
  if (state !== 'authorized' || !product) return row;

  row.account = displayText(product.account_name);
  row.workspace = displayText(product.workspace_name);
  row.balanceState = balanceStates.get(product.balance_state) ?? 'unavailable';
  if (row.balanceState === 'ready') {
    const available = amount(system === 'link2' ? product.points : product.available);
    if (available === undefined) row.balanceState = 'unavailable';
    else Object.assign(row, { available, unit: productUnits[system], frozen: amount(product.frozen) });
  }
  extendBalance?.(system, product, row);
  return row;
}

async function checkAuthorizations({ state, cli }, revision) {
  const systems = Object.keys(productUnits);
  if (!cli) return { state, products: systems.map(system => ({ system, state: 'unavailable' })) };

  const balance = await readBalance(cli, revision);
  const products = await Promise.all(systems.map(async system => {
    const product = balance.get(system);
    const state = productStates.get(product?.state)
      ?? await verifyAuthorization(cli, system);
    return publicProduct(system, state, product);
  }));
  return { state, products };
}

export async function readCliStatus() {
  const { state, cli, revision } = await localStatus(await checkedCli());
  if (!cli) return { state };
  return sharedRequest('status:' + revision, () => checkStatus(cli, revision));
}

export async function readCliAuthorizations() {
  const installation = await checkedCli();
  const { state, revision } = await localStatus(installation);
  const key = revision ?? state;
  return sharedRequest('authorizations:' + key, () => checkAuthorizations(installation, key));
}

export async function readImageCatalog() {
  const { cli } = await checkedCli();
  if (cli) return (await cliData(cli, ['inspiration', 'images', 'models'], {
    ...limits, maxBuffer: 4 * 1024 * 1024,
  }))?.items;
}

export async function readVideoCatalog() {
  const { cli } = await checkedCli();
  if (cli) return (await cliData(cli, ['inspiration', 'videos', 'models']))?.videos;
}

export async function readCreatorLevel() {
  const { state, cli } = await checkedCli();
  if (!cli) return { state };
  const command = ['inspiration', 'hall'];
  try {
    await run(cli, [...command, '--help'], limits);
  } catch (error) {
    return { state: Number.isInteger(error.code) ? 'upgrade_required' : 'unavailable' };
  }
  // The hall also contains private jobs and receipts. Only expose account statistics.
  const result = await cliResult(cli, [...command, '--page', '1'], { ...limits, maxBuffer: 4 * 1024 * 1024 });
  if (result?.error?.type === 'authentication') return { state: 'signed_out' };
  const data = result?.ok === true ? result.data : null;
  if (['apply', 'pending', 'rejected'].includes(data?.state)) return { state: data.state };
  if (data?.state !== 'enabled') return { state: 'unavailable' };
  if (!Number.isSafeInteger(data.tier) || data.tier < 1) return { state: 'upgrade_required' };
  const level = { state: 'enabled', tier: data.tier };
  for (const field of ['acceptedCount', 'submissionLimit', 'productLimit']) {
    if (Number.isSafeInteger(data[field]) && data[field] >= 0) level[field] = data[field];
  }
  if (data.productLimit === null) level.productLimit = null;
  return level;
}

export async function creationWorkspace() {
  if (process.env.LINGTU_WORKSPACE_ID) return process.env.LINGTU_WORKSPACE_ID;
  const { cli } = await checkedCli();
  const data = cli && await cliData(cli, ['workspace', 'current']);
  if (!data?.workspace?.id || data.environment !== 'production') throw Error('请先选择灵途创作正式工作区');
  return String(data.workspace.id);
}
