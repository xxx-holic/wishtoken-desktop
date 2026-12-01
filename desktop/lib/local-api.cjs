'use strict';
const { requireID } = require('./policy.cjs');

function cleanSettings(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('服务设置无效');
  const out = {};
  if ('enabled' in input) {
    if (typeof input.enabled !== 'boolean') throw new Error('服务状态无效');
    out.enabled = input.enabled;
  }
  if ('member_ids' in input) {
    if (!Array.isArray(input.member_ids) || input.member_ids.length > 1000) throw new Error('成员列表无效');
    out.member_ids = [...new Set(input.member_ids.map(requireID))];
  }
  return out;
}
function cleanLaunch(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('启动参数无效');
  const target = input.target || 'app', appMode = input.app_mode || 'isolated';
  if (!['app','cli'].includes(target) || !['main','isolated'].includes(appMode)) throw new Error('启动目标无效');
  if (typeof input.model !== 'string' || !/^[a-zA-Z0-9.-]{1,80}$/.test(input.model)) throw new Error('请选择服务模型');
  if (!['low','medium','high','xhigh'].includes(input.effort)) throw new Error('BPS 当前支持 low、medium、high、xhigh；不将 xhigh 改名为 max');
  if (target === 'cli' && (typeof input.directory !== 'string' || !input.directory.trim() || input.directory.length > 4096)) throw new Error('请选择项目目录');
  return {target,app_mode:appMode,account_id:input.account_id ? requireID(input.account_id) : '',model:input.model,effort:input.effort,directory:target==='cli'?input.directory.trim():'',resume:target==='cli' && input.resume===true};
}
async function check(credentials, fetcher = fetch) {
  const url = new URL(credentials.base_url);
  if (url.protocol !== 'http:' || !['127.0.0.1','localhost','[::1]'].includes(url.hostname) || url.username || url.password) throw new Error('服务地址必须是本机回环地址');
  const response = await fetcher(url.href.replace(/\/$/,'')+'/models',{headers:{Authorization:'Bearer '+credentials.api_key},redirect:'error',signal:AbortSignal.timeout(8000)});
  if (!response.ok) throw new Error(`本地接口返回 ${response.status}，请检查服务状态与成员`);
  const data = await response.json();
  if (!Array.isArray(data.data)) throw new Error('本地接口返回的模型目录格式无效');
  return {ok:true,models:data.data.map(m=>m.id),message:'本地鉴权与模型目录正常；此检查不调用上游模型。'};
}
module.exports = {cleanSettings,cleanLaunch,check};
