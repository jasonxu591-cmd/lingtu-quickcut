import { readCreateCredential, extendBalance } from './profile.mjs';
import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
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
let pendingBalance;
let pendingStatus;
let pendingAuthorizations;

async function cliResult(cli, args) {
  try {
    const { stdout } = await run(cli, [...args, '--request-timeout', '4s', '--json'], limits);
    return JSON.parse(stdout);
  } catch (error) {
    // The CLI can return a structured error with a non-zero exit code.
    if (Number.isInteger(error.code) && error.stdout) {
      try {
        return JSON.parse(error.stdout);
      } catch {}
    }
    return undefined;
  }
}

async function cliData(cli, args) {
  const result = await cliResult(cli, args);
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

// Keep the CLI's production credential scoped to the official template service.
export async function createCliKey(origin) {
  if (process.env.LINGTU_CLI_KEY) return process.env.LINGTU_CLI_KEY;
  if (!readCreateCredential || !['darwin', 'win32'].includes(process.platform) || origin !== 'https://create.ailingtu.cn') return;
  const { cli } = await checkedCli();
  if (!cli) return;
  const local = await cliData(cli, auth);
  return readCreateCredential(process.platform, local, run, limits);
}

function readBalance(cli) {
  pendingBalance ??= cliData(cli, ['balance', '--all']).then(data => {
    const products = Array.isArray(data?.products) ? data.products : [];
    return new Map(products.filter(product => Object.hasOwn(productUnits, product?.system))
      .map(product => [product.system, product]));
  }).finally(() => { pendingBalance = undefined; });
  return pendingBalance;
}

const displayText = value => typeof value === 'string' ? value.trim().slice(0, 120) : '';

async function checkStatus() {
  const { state, cli } = await checkedCli();
  if (!cli) return { state };

  const local = await cliData(cli, auth);
  if (local?.configured === false) return { state: 'signed_out' };
  if (local?.configured !== true) return { state: 'unavailable' };
  const verified = await cliData(cli, [...auth, '--verify']);
  if (verified?.verified !== true) return { state: 'unverified' };

  const status = { state: 'signed_in' };
  if (Number.isSafeInteger(verified.accountId) && verified.accountId > 0) status.accountId = String(verified.accountId);
  const account = (await readBalance(cli)).get('create');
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

async function checkAuthorizations() {
  const { state, cli } = await checkedCli();
  const systems = Object.keys(productUnits);
  if (!cli) return { state, products: systems.map(system => ({ system, state: 'unavailable' })) };

  const balance = await readBalance(cli);
  const products = await Promise.all(systems.map(async system => {
    const product = balance.get(system);
    const state = productStates.get(product?.state)
      ?? await verifyAuthorization(cli, system);
    return publicProduct(system, state, product);
  }));
  return { state, products };
}

export function readCliStatus() {
  pendingStatus ??= checkStatus().finally(() => { pendingStatus = undefined; });
  return pendingStatus;
}

export function readCliAuthorizations() {
  pendingAuthorizations ??= checkAuthorizations().finally(() => { pendingAuthorizations = undefined; });
  return pendingAuthorizations;
}

export async function readVideoCatalog() {
  const { cli } = await checkedCli();
  if (cli) return (await cliData(cli, ['inspiration', 'videos', 'models']))?.videos;
}
