'use strict';
const {_electron:electron,expect}=require('@playwright/test');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),net=require('node:net');
const root=path.resolve(__dirname,'../..');
(async()=>{
 const home=await fs.mkdtemp(path.join(os.tmpdir(),'wishtoken-updates-ui-'));
 const server=net.createServer();await new Promise(r=>server.listen(0,'127.0.0.1',r));const port=server.address().port;await new Promise(r=>server.close(r));
 await fs.writeFile(path.join(home,'config.json'),JSON.stringify({listen:`127.0.0.1:${port}`,api_key:'fixture-update-ui',auto_refresh:false,usage_probe:false}));
 const client=await electron.launch({executablePath:process.env.GPTBRIDGE_TEST_APP||require('electron'),args:process.env.GPTBRIDGE_TEST_APP?[]:[path.join(root,'desktop')],env:{...process.env,GPTBRIDGE_DESKTOP_HOME:home,GPTBRIDGE_MAIN_CODEX_HOME:path.join(home,'unused-main')}});
 try{
  const page=await client.firstWindow(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await expect(page.locator('#service-label')).toHaveText('本地服务运行中');
  await client.evaluate(({app,dialog})=>{
   const require=process.mainModule.require.bind(process.mainModule);
   const {Updates}=require(require('node:path').join(app.getAppPath(),'lib/updates.cjs'));
   global.updateFixture={installs:0,confirmation:0};dialog.showMessageBox=async()=>({response:global.updateFixture.confirmation});
   Updates.prototype.check=async function(){global.updateFixture.manager=this;this.prefs.skippedVersion='';this.prefs.snoozedUntil=0;return this.emit({phase:'available',version:'9.0.0',notes:'功能更新\n<script>window.updateInjected=true</script>',total:100,percent:0,error:''});};
   Updates.prototype.download=async function(){return this.emit({phase:'downloading',transferred:40,percent:40,total:100,bytesPerSecond:20,error:''});};
   Updates.prototype.cancel=function(){return this.emit({phase:'available',error:'已取消下载，可稍后继续。'});};
  });
  await page.locator('#open-updates').click();await expect(page.locator('#update-status')).toContainText('9.0.0');
  await expect(page.locator('#update-banner')).toBeVisible();await page.locator('#update-notes-wrap summary').click();
  await expect(page.locator('#update-notes')).toContainText('<script>');if(await page.evaluate(()=>window.updateInjected))throw Error('Release notes executed');
  await page.locator('#update-skip').click();await expect(page.locator('#update-banner')).toBeHidden();
  await page.locator('#update-check').click();await page.locator('#update-download').click();await expect(page.locator('#update-progress')).toHaveAttribute('value','40');
  const screenshots=path.join(root,'build/validation/preview8-updates');await fs.mkdir(screenshots,{recursive:true});
  await page.screenshot({path:path.join(screenshots,'downloading.png'),fullPage:true});
  await page.locator('#update-cancel').click();await expect(page.locator('#update-status')).toContainText('发现新版本');
  await page.locator('#update-download').click();
  await client.evaluate(async()=>{
   const require=process.mainModule.require.bind(process.mainModule);
   const m=global.updateFixture.manager,fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto'),raw=Buffer.from('synthetic verified installer');
   m.downloadedFile=path.join(m.home,'fixture-update.exe');await fs.writeFile(m.downloadedFile,raw);m.fileInfo={size:raw.length,sha512:crypto.createHash('sha512').update(raw).digest('base64')};
   m.installUpdate=()=>{global.updateFixture.installs++;};m.emit({phase:'ready',percent:100,transferred:100,error:''});
  });
  await page.locator('#update-install').click();await expect(page.locator('#update-install')).toBeVisible();
  if(await client.evaluate(()=>global.updateFixture.installs)!==0)throw Error('Cancelled confirmation installed');
  await page.locator('#update-automatic').uncheck();await expect(page.locator('#update-banner')).toBeHidden();
  await page.evaluate(()=>applyTheme('dark'));await page.setViewportSize({width:980,height:760});await page.screenshot({path:path.join(screenshots,'ready-dark.png'),fullPage:true});
  if(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1))throw Error('Update UI overflow');
  await client.evaluate(()=>{global.updateFixture.confirmation=1;});await page.locator('#update-install').click();
  await expect(page.locator('#update-status')).toContainText('正在退出并安装');
  await expect.poll(()=>client.evaluate(()=>global.updateFixture.installs)).toBe(1);
  if(errors.length)throw Error(errors.join('\n'));
  console.log(JSON.stringify({ok:true,updatePrompt:true,skip:true,cancelDownload:true,progress:true,escapedNotes:true,confirmCancel:true,installerHandoff:true,automaticPreference:true,rendererErrors:0,upstreamRequests:0,realInstallerExecuted:false}));
 }finally{require('./feature-license-fixture.cjs').stopFixtureProcess(client);}
})().catch(e=>{console.error(e);process.exitCode=1;});
