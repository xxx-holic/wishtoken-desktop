'use strict';
(() => {
  const el = id => document.getElementById(id), bridge = window.bridge;
  let current;
  const bytes = n => `${(Math.max(0, n || 0) / 1024 / 1024).toFixed(1)} MB`;
  function open() { switchPage('settings'); el('client-updates').scrollIntoView({block:'start'}); el('update-check').focus(); }
  function render(s) {
    current = s;
    const busy = ['checking','downloading','installing'].includes(s.phase);
    el('update-current').textContent = `当前 ${s.currentVersion}`;
    const messages = {idle:'可随时检查新版本。', checking:'正在检查更新…', current:'当前已是最新版本。', available:`发现新版本 ${s.version}`, downloading:`正在下载 ${s.version}`, ready:`${s.version} 已下载并通过校验。`, installing:'正在退出并安装更新，请稍候…', error:'更新尚未完成'};
    el('update-status').textContent = messages[s.phase] || messages.idle;
    el('update-error').hidden = !s.error; el('update-error').textContent = s.error || '';
    el('update-check').disabled = busy || s.phase === 'ready';
    el('update-download').hidden = !(s.version && ['available','error'].includes(s.phase));
    el('update-download').textContent = s.phase === 'error' ? '重新下载' : '下载更新';
    el('update-cancel').hidden = s.phase !== 'downloading';
    el('update-install').hidden = s.phase !== 'ready';
    el('update-install').textContent = s.automaticInstall ? '重启并安装' : '打开下载位置';
    el('update-progress-wrap').hidden = !['downloading','ready'].includes(s.phase);
    el('update-progress').value = s.percent;
    el('update-progress-text').textContent = `${Math.floor(s.percent)}% · ${bytes(s.transferred)} / ${bytes(s.total)}${s.phase === 'downloading' ? ` · ${bytes(s.bytesPerSecond)}/s` : ''}`;
    for (const id of ['update-later','update-skip']) el(id).hidden = !['available','ready'].includes(s.phase);
    el('update-notes-wrap').hidden = !s.notes; el('update-notes').textContent = s.notes || '';
    el('update-automatic').checked = s.automatic;
    el('update-platform-note').textContent = s.automaticInstall ? '下载期间可继续使用。确认安装后会重启 WishToken，请先保存 Codex 任务；账号和设置保留。' : '此平台先在客户端内下载、校验，再打开下载位置完成安装。未签名的 Mac 包和非 AppImage 的 Linux 包不自动替换应用。';
    el('update-banner').hidden = !s.notify;
    el('update-banner-text').textContent = s.phase === 'ready' ? `更新 ${s.version} 已准备好` : `发现 WishToken 新版本 ${s.version}`;
  }
  async function run(fn) {
    try { render(await fn()); } catch (error) { el('update-error').hidden = false; el('update-error').textContent = error.message; }
  }
  el('open-updates').onclick = () => { open(); if (current?.phase === 'idle') void run(() => bridge.updateCheck()); };
  el('update-view').onclick = open;
  el('update-check').onclick = () => run(() => bridge.updateCheck());
  el('update-download').onclick = () => run(() => bridge.updateDownload());
  el('update-cancel').onclick = () => run(() => bridge.updateCancel());
  el('update-install').onclick = () => run(() => bridge.updateInstall());
  el('update-later').onclick = el('update-banner-later').onclick = () => run(() => bridge.updateLater());
  el('update-skip').onclick = () => run(() => bridge.updateSkip());
  el('update-automatic').onchange = () => run(() => bridge.updateSettings({automatic:el('update-automatic').checked}));
  bridge.onUpdate(render); bridge.onOpenUpdates(open);
  void run(() => bridge.updateStatus());
})();
