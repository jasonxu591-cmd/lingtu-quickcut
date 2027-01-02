import { confirmAction } from './components/confirm-dialog.js';
import { openFeedback } from './frame-feedback.js';

export function openReview(project, version, title) {
  const dialog = document.createElement('dialog');
  dialog.className = 'confirm-dialog screen-dialog';
  dialog.setAttribute('aria-labelledby', 'screen-title');
  dialog.innerHTML = `<form>
    <header class="confirm-dialog-header"><h2 id="screen-title">私密审片</h2><button type="button" class="confirm-dialog-close" aria-label="关闭弹窗">×</button></header>
    <div class="confirm-dialog-body">
      <strong></strong><p role="status">正在同步…</p>
      <div class="screen-invite" hidden>
        <img alt="邀请二维码"><input readonly aria-label="邀请链接">
        <button type="button" class="open-project copy">复制邀请链接</button>
      </div>
      <div class="screen-config" hidden>
        <label>有效天数<input type="number" min="1" max="30" required value="7"></label>
        <label>访问密码<input type="password" autocomplete="new-password" placeholder="可选，至少 6 位" minlength="6" maxlength="80"></label>
        <label>工作区<input class="workspace" placeholder="留空使用默认工作区" maxlength="128"></label>
      </div>
      <textarea hidden rows="2" maxlength="500" placeholder="给客户的说明，例如已上移字幕" aria-label="给客户的说明"></textarea>
      <p class="screen-hint"></p>
    </div>
    <footer class="confirm-dialog-footer">
      <button class="open-project revoke" type="button" hidden>撤销</button>
      <button class="open-project marks" type="button" hidden>查看反馈</button>
      <button class="open-project refresh" type="button">同步</button>
      <button class="open-project confirm-dialog-primary" type="submit" hidden>创建邀请</button>
    </footer></form>`;
  const $ = (selector) => dialog.querySelector(selector);
  const primary = $('[type=submit]'),
    status = $('[role=status]'),
    hint = $('.screen-hint'),
    pass = $('[type=password]');
  const query = new URLSearchParams({ project: project.id, version: version.id });
  let state,
    plan,
    busy = false;
  const labels = {
    none: '尚未送审',
    review: '等待客户审片',
    changes: '客户要求改稿',
    approved: '客户已确认',
    expired: '邀请已过期',
    revoked: '邀请已撤销',
    delivered: '已交付',
  };
  $('strong').textContent = title;
  $('.confirm-dialog-close').onclick = () => dialog.close();
  $('form').onsubmit = (e) => {
    e.preventDefault();
    void run('send');
  };
  $('.refresh').onclick = () => run('sync');
  $('.marks').onclick = () => {
    dialog.close();
    openFeedback(project, version, title);
  };
  $('.revoke').onclick = () => run('revoke');
  $('.copy').onclick = async () => {
    try {
      await navigator.clipboard.writeText(state.link);
      $('.copy').textContent = '已复制';
    } catch {
      $('.screen-invite input').select();
      $('.copy').textContent = '请手动复制';
    }
  };
  async function request(body) {
    const res = await fetch('/api/private-review?' + query, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const result = await res.json();
    if (!res.ok) throw Error(result.error || '同步失败');
    return result;
  }
  async function run(op) {
    if (busy) return;
    busy = true;
    const buttons = [...dialog.querySelectorAll('button:not(.confirm-dialog-close)')];
    for (const b of buttons) b.disabled = true;
    try {
      if (op === 'revoke') {
        if (
          !(await confirmAction({
            title: '撤销邀请',
            message: '客户将无法再通过原链接访问。已保存到本机的反馈会保留。',
            confirmLabel: '撤销邀请',
          }))
        )
          return;
        state = await request({ action: 'revoke', id: state.id });
      } else if (op === 'send') {
        const first = !$('.screen-config').hidden;
        const options = {
          action: first ? 'create' : 'revise',
          sha256: plan.sha256,
          edit: plan.edit,
          summary: $('textarea').value,
          ...(first
            ? {
                days: $('[type=number]').valueAsNumber,
                password: pass.value || undefined,
                workspace: $('.workspace').value.trim() || undefined,
              }
            : { id: state.id, revision: state.revision }),
        };
        if (
          !(await confirmAction({
            title: first ? '创建私密审片邀请' : '提交改稿',
            message:
              '将把「' +
              plan.entry.file +
              '」上传到灵途创作。' +
              (first ? '只生成邀请，不会自动发送。' : '原链接将显示新版，客户需要重新确认。'),
            confirmLabel: '确认上传',
          }))
        )
          return;
        status.textContent = '正在上传…';
        state = await request(options);
        pass.value = '';
        $('textarea').value = '';
      } else state = await request({ action: 'sync' });
      const first = ['none', 'expired', 'revoked'].includes(state.state);
      const sendable = first || ['review', 'changes'].includes(state.state);
      status.textContent =
        (state.round ? '第 ' + state.round + ' 版 · ' : '') +
        labels[state.state] +
        (state.link ? ' · ' + new Date(state.expiresAt).toLocaleDateString() + ' 到期' : '');
      $('.screen-invite').hidden = !state.link;
      $('.copy').textContent = '复制邀请链接';
      if (state.qr) $('img').src = state.qr;
      else $('img').removeAttribute('src');
      $('.screen-invite input').value = state.link || '';
      $('.screen-config').hidden = !first;
      $('.marks').hidden = !state.round;
      $('.revoke').hidden = !state.link && state.state !== 'delivered';
      primary.hidden = $('textarea').hidden = true;
      hint.textContent =
        state.state === 'approved'
          ? state.stale
            ? '当前工程已变化，请重新送审。'
            : '可由 Agent 预览交付清单，确认目标后提交。'
          : state.delivery
            ? '已交付至 ' + state.delivery.target
            : '';
      if (sendable) {
        try {
          plan = await request({ action: 'plan' });
        } catch (e) {
          hint.textContent = e.message;
          return;
        }
        primary.hidden = $('textarea').hidden = !first && state.sha256 === plan.sha256;
        primary.textContent = first ? '创建邀请' : '提交改稿';
        hint.textContent = first
          ? '只上传当前成片。未设置密码时，持有链接的人均可审片。'
          : (state.protected ? '请单独告知客户访问密码。' : '请妥善保管邀请链接。') +
            ' 本版收到 ' +
            state.comments.length +
            ' 条意见。' +
            (primary.hidden ? '改稿确认并导出后可提交新版。' : '');
      }
    } catch (e) {
      hint.textContent = e.message;
      primary.hidden = true;
    } finally {
      busy = false;
      for (const b of buttons) b.disabled = false;
    }
  }
  document.body.append(dialog);
  dialog.showModal();
  const timer = setInterval(() => {
    if (!document.hidden && state?.link && document.activeElement !== $('textarea')) void run('sync');
  }, 30000);
  dialog.addEventListener(
    'close',
    () => {
      clearInterval(timer);
      dialog.remove();
    },
    { once: true },
  );
  void run('sync');
}
