'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const {EventEmitter} = require('node:events');
const {Updates, selectRelease, validateInfo, artifactName, RELEASES} = require('../lib/updates.cjs');
const version = '0.9.0-fenjue-preview.9', current = '0.9.0-fenjue-preview.8';
const bytes = Buffer.from('synthetic update payload');
async function fixture(t, options = {}) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'wishtoken-update-'));
  t.after(() => fs.rm(home, {recursive:true, force:true}));
  const name = artifactName(version, options.platform || 'win32', options.arch || 'x64', options.automatic !== false);
  const info = {version, files:[{url:name, size:bytes.length, sha512:crypto.createHash('sha512').update(bytes).digest('base64')}]};
  const release = {tag_name:'v'+version, body:'Release notes <script>untrusted</script>', assets:[{name, size:bytes.length, browser_download_url:`https://github.com/xxx-holic/wishtoken-desktop/releases/download/v${version}/${name}`}]};
  const updater = new EventEmitter(), calls = [], file = path.join(home, name);
  updater.setFeedURL = value => calls.push(['feed', value]);
  updater.checkForUpdates = async () => ({isUpdateAvailable:true, updateInfo:info, cancellationToken:{cancelled:false,cancel(){this.cancelled=true;}}});
  updater.downloadUpdate = async () => { await fs.writeFile(file, bytes); updater.emit('download-progress',{percent:50,transferred:10,bytesPerSecond:2}); return [file]; };
  updater.quitAndInstall = (...args) => calls.push(['install',...args]);
  updater.httpExecutor = {download:async (_url, dest) => { await fs.writeFile(dest, bytes); }};
  const manager = new Updates({home, version:current, packaged:true, platform:options.platform || 'win32', arch:options.arch || 'x64', appImage:options.automatic === false ? '' : undefined,
    updater, fetch:async (url, config) => {calls.push(['fetch',url,config]);return {ok:true,json:async()=>[release]};},
    confirmInstall:async()=>true, beforeInstall:async()=>calls.push(['before']), recoverInstall:async()=>calls.push(['recover']), showDownload:async p=>calls.push(['show',p]), ...options});
  t.after(() => manager.stop());
  return {manager,updater,calls,info,release,file,home};
}
test('release selection uses semver, includes previews and later stable versions, excludes drafts', () => {
  const releases = ['0.9.0-fenjue-preview.9','0.9.0-fenjue-preview.10','0.9.0'].map(tag_name=>({tag_name,assets:[]}));
  assert.equal(selectRelease(releases,current).tag_name,'0.9.0');
  assert.equal(selectRelease(releases.slice(0,2),current).tag_name,'0.9.0-fenjue-preview.10');
  assert.equal(selectRelease([{...releases[2],draft:true},{tag_name:'bad',assets:[]}],current),null);
  assert.equal(selectRelease(releases,'1.0.0'),null);
});
test('update manifests bind version, architecture, size, digest and same-release filenames', async t => {
  const {info}=await fixture(t); const name=info.files[0].url;
  assert.equal(validateInfo(info,version,name).url,name);
  for(const mutate of [x=>x.version='9.0.0',x=>x.files[0].url='../evil.exe',x=>x.files[0].url='https://evil.test/a.exe',x=>x.files[0].size=-1,x=>x.files[0].sha512='bad',x=>x.files.unshift({...x.files[0],url:`WishToken-Desktop-${version}-other.exe`})]) {
    const invalid=structuredClone(info);mutate(invalid);assert.throws(()=>validateInfo(invalid,version,name));
  }
});
test('checks are public-only; automatic download/install and downgrade stay off', async t => {
  const {manager,updater,calls}=await fixture(t); await manager.check();
  assert.equal(manager.snapshot().phase,'available');assert.equal(calls[0][1],RELEASES);
  assert.equal(calls[0][2].credentials,'omit');assert.equal(calls[0][2].headers.Authorization,undefined);
  assert.equal(updater.autoDownload,false);assert.equal(updater.autoInstallOnAppQuit,false);assert.equal(updater.allowDowngrade,false);
  assert.equal(calls.some(x=>x[0]==='install'),false);
});
test('reminder choices persist and manual check can revisit a skipped version', async t => {
  const {manager,home}=await fixture(t);await manager.check();assert.ok(manager.snapshot().notify);
  manager.defer(true);assert.equal(manager.snapshot().notify,false);
  assert.equal(JSON.parse(await fs.readFile(path.join(home,'updates.json'))).skippedVersion,version);
  await manager.check(false);assert.equal(manager.snapshot().notify,false);
  await manager.check(true);assert.equal(manager.snapshot().notify,true);
  manager.defer();assert.equal(manager.snapshot().notify,false);
  manager.settings({automatic:false});await manager.check(true);assert.equal(manager.snapshot().notify,false);
  assert.throws(()=>manager.settings({automatic:true,url:'https://example.test'}));
});
test('verified download installs only after confirmation and preserves account data', async t => {
  const {manager,calls,home}=await fixture(t);const account=path.join(home,'accounts.json');await fs.writeFile(account,'synthetic preserved account');
  await manager.check();await manager.download();assert.equal(manager.snapshot().phase,'ready');
  manager.confirmInstall=async()=>false;await manager.install();assert.equal(manager.snapshot().phase,'ready');assert.equal(calls.some(x=>x[0]==='before'),false);
  manager.confirmInstall=async()=>true;await manager.install();assert.deepEqual(calls.slice(-2),[['before'],['install',true,true]]);
  assert.equal(await fs.readFile(account,'utf8'),'synthetic preserved account');
});
test('tampering after download prevents installer execution', async t => {
  const {manager,file,calls}=await fixture(t);await manager.check();await manager.download();await fs.writeFile(file,'tampered');
  await manager.install();assert.equal(manager.snapshot().phase,'error');assert.match(manager.snapshot().error,/校验失败/);assert.equal(calls.some(x=>x[0]==='install'),false);
});
test('bad download checksum fails without offering installation', async t => {
  const {manager,updater,file}=await fixture(t);updater.downloadUpdate=async()=>{await fs.writeFile(file,'bad');return[file];};
  await manager.check();await manager.download();assert.equal(manager.snapshot().phase,'error');await assert.rejects(manager.install());
});
test('cancelled download cannot race into ready state', async t => {
  const {manager,updater,file}=await fixture(t);let release;
  updater.downloadUpdate=async()=>{await new Promise(r=>{release=r;});await fs.writeFile(file,bytes);return[file];};
  await manager.check();const pending=manager.download();manager.cancel();release();await pending;
  assert.equal(manager.snapshot().phase,'available');assert.equal(manager.downloadedFile,null);
});
test('checks do not replace an in-progress download or a ready installer', async t => {
  const {manager,calls}=await fixture(t);await manager.check();await manager.download();const before=calls.length;await manager.check();assert.equal(calls.length,before);
});
test('network failures have actionable messages without raw server or token text', async t => {
  const {manager}=await fixture(t);manager.fetch=async()=>{throw Error('private-token https://internal.invalid');};await manager.check();
  assert.equal(manager.snapshot().phase,'error');assert.ok(!manager.snapshot().error.includes('private-token'));
});
test('unsigned Mac download is verified and shown without claiming automatic installation', async t => {
  const {manager,calls}=await fixture(t,{platform:'darwin',arch:'arm64',automatic:false});await manager.check();await manager.download();await manager.install();
  assert.equal(manager.snapshot().phase,'ready');assert.equal(manager.snapshot().automaticInstall,false);assert.equal(calls.at(-1)[0],'show');assert.equal(calls.some(x=>x[0]==='install'),false);
});
test('Linux manual updates accept a manifest containing both tar.gz and AppImage', async t => {
  const {manager,info,calls}=await fixture(t,{platform:'linux',automatic:false});
  info.files.push({...info.files[0],url:artifactName(version,'linux','x64',true)});
  await manager.check();await manager.download();await manager.install();
  assert.equal(manager.snapshot().phase,'ready');assert.equal(manager.snapshot().automaticInstall,false);
  assert.equal(calls.at(-1)[0],'show');assert.equal(calls.some(x=>x[0]==='install'),false);
});
test('installer startup failure restores services and remains retryable', async t => {
  const {manager,calls}=await fixture(t,{installUpdate:async()=>{await new Promise(r=>setImmediate(r));throw Error('ENOENT');}});
  await manager.check();await manager.download();await manager.install();
  assert.equal(manager.snapshot().phase,'error');assert.equal(calls.at(-1)[0],'recover');
  manager.installUpdate=async()=>calls.push(['started']);await manager.download();await manager.install();
  assert.equal(manager.snapshot().phase,'installing');assert.equal(calls.at(-1)[0],'started');
});
test('Windows launcher awaits spawn, passes fixed NSIS flags, and rejects startup errors', async () => {
  const {launchWindowsInstaller}=require('../lib/update-installer.cjs');
  let child, args, unref=false, completed=false;
  const pending=launchWindowsInstaller('fixture.exe',(...input)=>{args=input;child=new EventEmitter();child.unref=()=>{unref=true;};return child;}).then(()=>{completed=true;});
  await Promise.resolve();assert.equal(completed,false);child.emit('spawn');await pending;
  assert.equal(unref,true);assert.deepEqual(args.slice(0,2),['fixture.exe',['--updated','/S','--force-run']]);
  const failed=launchWindowsInstaller('missing.exe',()=>{const p=new EventEmitter();queueMicrotask(()=>p.emit('error',Error('ENOENT')));return p;});
  await assert.rejects(failed,/ENOENT/);
});
