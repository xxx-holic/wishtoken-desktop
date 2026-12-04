'use strict';
const localAPIState = {dirty:false,signature:'',busy:false};
function renderLocalAPI() {
  const view=state.data?.local_api;
  if(!view)return;
  $('local-api-state').textContent=view.enabled?'运行中':'已停止';
  $('local-api-state').classList.toggle('ready',view.enabled);
  $('local-api-url').value=view.base_url;
  $('local-api-key').value=view.key_masked;
  $('local-api-member-count').textContent=`${view.member_ids.length} 个成员 · ${view.ready_members} 个本地就绪`;
  $('local-api-toggle').textContent=view.enabled?'停止服务':'启动服务';
  $('local-api-toggle').disabled=localAPIState.busy || (!view.enabled && !view.member_ids.length);
  $('local-api-copy-url').disabled=localAPIState.busy;
  $('local-api-copy-key').disabled=!view.key_set || localAPIState.busy;
  $('local-api-rotate').disabled=!view.key_set || localAPIState.busy;
  $('local-api-check').disabled=!view.enabled || localAPIState.busy;
  const accounts=state.data.accounts.filter(a=>a.provider!=='fenjue');
  const signature=JSON.stringify([accounts.map(a=>[a.id,a.name,a.email,a.disabled,a.status]),view.member_ids]);
  if(signature!==localAPIState.signature && !localAPIState.dirty) {
    localAPIState.signature=signature;
    $('local-api-members').innerHTML=accounts.length ? accounts.map(a=>`<label class="local-api-member"><input type="checkbox" value="${esc(a.id)}" ${view.member_ids.includes(a.id)?'checked':''}><span>${esc(label(a))}<small>${esc(grantLabel(a))} · ${esc(visibleStatus(a).text)}</small></span></label>`).join('') : '<p class="small">还没有账号。请先在账号管理中导入或授权 BPS。</p><button id="local-api-go-accounts" class="secondary">前往账号管理</button>';
    if($('local-api-go-accounts'))$('local-api-go-accounts').onclick=()=>switchPage('accounts');
  }
  $('local-api-save-members').disabled=!localAPIState.dirty || localAPIState.busy;
  const selected=$('local-api-account').value;
  $('local-api-account').innerHTML='<option value="">服务账号池</option>'+view.member_ids.map(id=>`<option value="${esc(id)}">${esc(label(accountByID(id)))}</option>`).join('');
  if(view.member_ids.includes(selected))$('local-api-account').value=selected;
  const model=$('local-api-model').value, effort=$('local-api-effort').value;
  $('local-api-model').innerHTML=view.models.map(id=>`<option>${esc(id)}</option>`).join('');
  $('local-api-model').value=view.models.includes(model)?model:view.models.includes('gpt-6.2-astra')?'gpt-6.2-astra':view.models[0]||'';
  $('local-api-effort').innerHTML=view.efforts.map(id=>`<option>${esc(id)}</option>`).join('');
  $('local-api-effort').value=view.efforts.includes(effort)?effort:'xhigh';
  localAPILaunchState();
}
function localAPILaunchState() {
  const view=state.data?.local_api,target=$('local-api-target').value;
  const cli=target.startsWith('cli');
  $('local-api-directory-field').hidden=!cli;
  $('local-api-target-note').textContent=target.endsWith('isolated')?'使用独立配置，保留该实例的会话。':'App 与 CLI 共用全局配置，保留原有项目、会话和 MCP 设置；可在设置中还原。';
  const installed=cli?state.data?.codex.installed:state.data?.codex.app?.installed;
  const ready=!!view?.enabled && !!view.member_ids.length;
  $('local-api-launch').disabled=localAPIState.busy || !ready || !installed || (cli && !$('local-api-directory').value.trim());
  $('local-api-launch-note').textContent=!ready?'先添加成员并启动服务。':!installed?`尚未检测到 Codex ${cli?'CLI':'App'}，请先安装或在账号页选择应用。`:'使用独立 API Key，通过本地 BPS 服务处理请求。';
}
async function localAPIRun(fn) {
  if(localAPIState.busy)return;
  localAPIState.busy=true;renderLocalAPI();
  try{await fn();}
  catch(error){$('local-api-feedback').textContent=error.message;toast(error.message,'error');}
  finally{localAPIState.busy=false;renderLocalAPI();}
}
$('local-api-members').onchange=()=>{localAPIState.dirty=true;$('local-api-save-members').disabled=localAPIState.busy;};
$('local-api-save-members').onclick=()=>localAPIRun(async()=>{
  const ids=[...$('local-api-members').querySelectorAll('input:checked')].map(input=>input.value);
  await api.localAPISettings({member_ids:ids,...(ids.length?{}:{enabled:false})});
  localAPIState.dirty=false;localAPIState.signature='';await refresh(true);toast('服务成员已保存');
});
$('local-api-toggle').onclick=()=>localAPIRun(async()=>{const enabled=!state.data.local_api.enabled;await api.localAPISettings({enabled});await refresh(true);$('local-api-feedback').textContent=enabled?'服务已启动，可以连接客户端。':'服务已停止接收新请求；已开始的响应会继续完成。';});
$('local-api-copy-url').onclick=()=>localAPIRun(async()=>{await api.localAPICopy('url');toast('本地地址已复制');});
$('local-api-copy-key').onclick=()=>localAPIRun(async()=>{await api.localAPICopy('key');toast('本地 API Key 已复制');});
$('local-api-rotate').onclick=()=>localAPIRun(async()=>{const result=await api.localAPIRotate();if(result.cancelled)return;await refresh(true);$('local-api-feedback').textContent='Key 已重置。请重新启动 Codex，其他客户端请填入新 Key。';});
$('local-api-check').onclick=()=>localAPIRun(async()=>{const result=await api.localAPICheck();$('local-api-feedback').textContent=result.message;});
$('local-api-target').onchange=localAPILaunchState;
$('local-api-directory').oninput=localAPILaunchState;
$('local-api-folder').onclick=()=>localAPIRun(async()=>{const directory=await api.chooseFolder();if(directory)$('local-api-directory').value=directory;});
$('local-api-launch').onclick=()=>localAPIRun(async()=>{
  const target=$('local-api-target').value;
  const result=await api.localAPILaunch({target:target.startsWith('cli')?'cli':'app',app_mode:target.endsWith('isolated')?'isolated':'main',account_id:$('local-api-account').value,directory:$('local-api-directory').value,model:$('local-api-model').value,effort:$('local-api-effort').value});
  if(result.cancelled)return;
  await refresh(true);toast('Codex 已通过本地 API 服务启动');
});
