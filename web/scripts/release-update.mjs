import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const repo = 'jasonxu591-cmd/lingtu-quickcut';
const releases = `https://github.com/${repo}/releases`;
const interval = 6 * 60 * 60 * 1000;

function version(value) {
  if (typeof value !== 'string' || !/^V?\d{1,8}\.\d{1,8}(?:\.\d{1,8})?$/.test(value)) return null;
  const [major, minor, patch = 0] = value.replace(/^V/, '').split('.').map(Number);
  return [major, minor, patch];
}

function highlights(body) {
  if (typeof body !== 'string') return [];
  const section = body.split(/^##\s+(?:这次更新|本次更新|更新内容)\s*$/m)[1] ?? body;
  return section.split(/^## /m)[0].split(/\r?\n/)
    .filter(line => /^[-*] /.test(line)).slice(0, 3)
    .map(line => line.slice(2).replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/\*\*|`/g, '').slice(0, 180));
}

async function queryCli() {
  const { stdout } = await promisify(execFile)('gh', [
    'api', '--hostname', 'github.com', `repos/${repo}/releases/latest`,
  ], { timeout: 5000, windowsHide: true, env: { ...process.env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1' } });
  return JSON.parse(stdout);
}

async function latest(request, cli) {
  let data;
  try {
    const response = await request(`https://api.github.com/repos/${repo}/releases/latest`, {
      signal: AbortSignal.timeout(5000), redirect: 'error',
    });
    if (response.ok) data = await response.json();
  } catch {
    // Try the optional GitHub CLI and then the public release redirect.
  }
  if (!data) data = await cli().catch(() => null);
  if (data) {
    if (data.draft || data.prerelease) return null;
    return { tag: data.tag_name, notes: highlights(data.body) };
  }
  const response = await request(`${releases}/latest`, {
    method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(5000),
  });
  const location = response.headers.get('location');
  if (response.status < 300 || response.status >= 400 || !location) return null;
  const url = new URL(location, releases + '/latest');
  const tag = url.pathname.split('/').at(-1);
  return url.href === `${releases}/tag/${tag}` ? { tag, notes: [] } : null;
}

export function createUpdateCheck({ quickcutChannel, version: local }, request = fetch, cli = queryCli) {
  const current = version(local);
  let cached;
  let expires = 0;
  return function check() {
    if (quickcutChannel !== 'lingtu' || !current) return null;
    if (Date.now() >= expires) {
      expires = Date.now() + interval;
      cached = latest(request, cli).then(release => {
        const target = version(release?.tag);
        if (!target || !release.tag.startsWith('V')) return null;
        const index = target.findIndex((part, i) => part !== current[i]);
        if (index < 0 || target[index] < current[index]) return null;
        return {
          current: 'V' + current.slice(0, current[2] ? 3 : 2).join('.'),
          ...release, url: `${releases}/tag/${release.tag}`,
        };
      }).catch(() => null);
    }
    return cached;
  };
}
