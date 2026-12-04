'use strict';
const {_electron:electron,expect}=require('@playwright/test');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),net=require('node:net');
const root=path.resolve(__dirname,'../..');
(async()=>{
 const home=await fs.mkdtemp(path.join(os.tmpdir(),'wishtoken-global-cli-')),primary=path.join(home,'global'),project=path.join(home,'project');
 await fs.mkdir(primary);await fs.mkdir(project);
 const original='model_provider = "openai"\n[projects."/saved"]\ntrust_level = "trusted"\n[mcp_servers.saved]\ncommand = "fixture"\n';
 await fs.writeFile(path.join(primary,'config.toml'),original);await fs.writeFile(path.join(primary,'auth.json'),'{"original":true}');await fs.writeFile(path.join(primary,'saved-session'),'keep');
 const socket=net.createServer();await new Promise(r=>socket.listen(0,'127.0.0.1',r));const port=socket.address().port;await new Promise(r=>socket.close(r));
 await fs.writeFile(path.join(home,'config.json'),JSON.stringify({listen:`127.0.0.1:${port}`,api_key:'global-cli-fixture-key',auto_refresh:false,usage_probe:false}));
 const client=await electron.launch({executablePath:process.env.GPTBRIDGE_TEST_APP||require('electron'),args:process.env.GPTBRIDGE_TEST_APP?[]:[path.join(root,'desktop')],env:{...process.env,GPTBRIDGE_DESKTOP_HOME:home,GPTBRIDGE_MAIN_CODEX_HOME:primary}});
 const output=path.join(root,'build/validation/global-cli-20261204');await fs.mkdir(output,{recursive:true});
 try{
  const page=await client.firstWindow(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await expect(page.locator('#service-label')).toHaveText('本地服务运行中');await expect(page.locator('#app-mode')).toHaveValue('main');
  const imported=await page.evaluate(()=>window.bridge.importText(JSON.stringify({access_token:[btoa('{"alg":"none"}'),btoa(JSON.stringify({exp:4102444800,email:'cli@example.test',sub:'cli-fixture'})),btoa('fixture')].join('.'),email:'cli@example.test',account_id:'cli-fixture'})));
  await client.evaluate(({app,dialog},{primary,project})=>{
   const req=process.mainModule.require.bind(process.mainModule),base=app.getAppPath(),runtime=req(req('node:path').join(base,'lib/codex-app.cjs')),{BridgeService}=req(req('node:path').join(base,'lib/service.cjs'));
   const request=BridgeService.prototype.request;globalThis.cliCalls=[];globalThis.folderCalls=0;globalThis.failCLI=false;
   runtime.discoverApp=async()=>({installed:false,error:'fixture CLI-only installation'});runtime.mainProcesses=async()=>{throw Error('CLI must not close App');};runtime.launchApp=async()=>{throw Error('CLI must not launch App');};
   dialog.showOpenDialog=async()=>{globalThis.folderCalls++;return{canceled:false,filePaths:[project]};};dialog.showMessageBox=async()=>({response:1});
   BridgeService.prototype.request=async function(route,method,body,...rest){
    if(route.endsWith('/launch') && method==='POST' && body.launch_only){globalThis.cliCalls.push({route,channel:body.channel||'bps',mode:body.app_mode,directory:body.directory});if(globalThis.failCLI)throw Error('synthetic terminal failure');return{home:primary,pid:123};}
    if(route.endsWith('/launch') && method==='POST' && body.target==='cli' && !body.prepare_only){globalThis.cliCalls.push({mode:'isolated'});return request.call(this,route,method,{...body,prepare_only:true},...rest);}
    return request.call(this,route,method,body,...rest);
   };
  },{primary,project});
  await page.evaluate(id=>{state.selected=id;return refresh();},imported.ids[0]);
  await page.evaluate(()=>{state.data.codex.installed=true;updateButtons();});
  await expect(page.locator('#quick-cli')).toBeEnabled();await page.locator('#quick-cli').click();
  await expect.poll(()=>client.evaluate(()=>globalThis.cliCalls.length)).toBe(1);
  await expect.poll(()=>page.evaluate(()=>state.busy.size)).toBe(0);
  await expect(page.locator('#channel')).toHaveValue('bps');await expect(page.locator('#launch-target')).toHaveValue('cli');await expect(page.locator('#app-mode')).toHaveValue('main');
  let globalConfig=await fs.readFile(path.join(primary,'config.toml'),'utf8');if(!globalConfig.includes('model_provider = "wishtoken_bps"')||!globalConfig.includes('requires_openai_auth = false')||!globalConfig.includes('mcp_servers.saved'))throw Error('Global BPS API projection missing');
  const globalAuth=JSON.parse(await fs.readFile(path.join(primary,'auth.json'),'utf8'));
  if(globalAuth.OPENAI_API_KEY!=='global-cli-fixture-key'||globalAuth.personal_access_token||globalConfig.includes('desktop-api/'))throw Error('BPS still requires ChatGPT login');
  if(process.env.GPTBRIDGE_TEST_CODEX_BINARY){
   const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!/^CODEX_|^OPENAI_|^GPTBRIDGE_/i.test(key)));
   const probe=require('node:child_process').spawnSync(process.env.GPTBRIDGE_TEST_CODEX_BINARY,['login','status'],{env:{...env,CODEX_HOME:primary},cwd:project,encoding:'utf8',windowsHide:true,timeout:15000,stdio:['ignore','pipe','pipe']});
   if(probe.status!==0||!/api key/i.test(probe.stdout+probe.stderr))throw Error('Real CLI did not recognize generated BPS global auth');
  }
  await page.locator('#quick-cli').click();await expect.poll(()=>client.evaluate(()=>globalThis.cliCalls.length)).toBe(2);await expect.poll(()=>page.evaluate(()=>state.busy.size)).toBe(0);
  if(await client.evaluate(()=>globalThis.folderCalls)!==1)throw Error('Project directory was not remembered');
  // Compare isolation with the current profile after the second global switch.
  globalConfig=await fs.readFile(path.join(primary,'config.toml'),'utf8');
  const opts=await page.evaluate(()=>launchOptions());await page.evaluate(o=>window.bridge.launch(o),{...opts,app_mode:'isolated'});
  if(await fs.readFile(path.join(primary,'config.toml'),'utf8')!==globalConfig)throw Error('Isolated CLI changed global config');
  await client.evaluate(()=>{globalThis.failCLI=true;});
  const failed=await page.evaluate(async o=>{try{await window.bridge.launch(o);return false;}catch{return true;}},{...opts,model:'gpt-6.2-sol'});
  if(!failed || await fs.readFile(path.join(primary,'config.toml'),'utf8')!==globalConfig)throw Error('Terminal failure did not restore global config');
  await client.evaluate(()=>{globalThis.failCLI=false;});
  await fs.appendFile(path.join(primary,'config.toml'),'\n[mcp_servers.later]\ncommand = "node"\n');
  await page.evaluate(()=>window.bridge.restoreMainApp());
  if(!(await fs.readFile(path.join(primary,'config.toml'),'utf8')).includes('mcp_servers.later') || await fs.readFile(path.join(primary,'auth.json'),'utf8')!=='{"original":true}')throw Error('CLI-only restore failed');
  await page.evaluate(id=>window.bridge.localAPISettings({member_ids:[id],enabled:true}),imported.ids[0]);await page.evaluate(()=>refresh());await page.locator('[data-page="localapi"]').click();
  await expect(page.locator('#local-api-target')).toHaveValue('app-main');await page.locator('#local-api-target').selectOption('cli');await page.locator('#local-api-directory').fill(project);
  await page.locator('#local-api-launch').click();await expect.poll(()=>fs.readFile(path.join(primary,'config.toml'),'utf8')).toContain('wishtoken_local_api');await expect.poll(()=>page.evaluate(()=>localAPIState.busy)).toBe(false);
  await page.evaluate(()=>window.bridge.restoreMainApp());
  if(await fs.readFile(path.join(primary,'saved-session'),'utf8')!=='keep')throw Error('Saved session changed');
  await page.locator('[data-page="accounts"]').click();await page.evaluate(()=>applyTheme('light'));await page.waitForTimeout(200);await page.screenshot({path:path.join(output,'global-cli-light.png'),fullPage:true});
  await page.evaluate(()=>applyTheme('dark'));await page.setViewportSize({width:1000,height:850});await page.waitForTimeout(200);await page.screenshot({path:path.join(output,'global-cli-dark.png'),fullPage:true});
  if(errors.length || await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth))throw Error('UI error or overflow: '+errors.join(';'));
  const report={passed:true,quickBPSCLI:true,rememberedDirectory:true,globalDefaults:true,bpsAPIAuth:true,realCLIAuth:!!process.env.GPTBRIDGE_TEST_CODEX_BINARY,explicitIsolation:true,failedLaunchRollback:true,cliOnlyRestore:true,laterMCPPreserved:true,localAPIGlobalCLI:true,sessionPreserved:true,terminalProcess:'mocked; real backend preparation and global file projection'};
  await fs.writeFile(path.join(output,'ui-result.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));
 }finally{
  const {BridgeService}=require('../lib/service.cjs'),service=new BridgeService({home});service.config=JSON.parse(await fs.readFile(path.join(home,'config.json'),'utf8'));await service.stop();require('./feature-license-fixture.cjs').stopFixtureProcess(client);
 }
})().catch(error=>{console.error(error);process.exitCode=1;});
