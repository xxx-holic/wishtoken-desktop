'use strict';
// Manual Windows integration: real NSIS 1.0.0 -> 1.0.1 in its own app ID/home.
// No production account, installer registration, or network endpoint is used.
const fs=require('node:fs/promises'),path=require('node:path'),http=require('node:http'),crypto=require('node:crypto');
const {spawn}=require('node:child_process');
const root=path.resolve(__dirname,'../..'),desktop=path.join(root,'desktop');
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function run(file,args,options={}){
 return new Promise((resolve,reject)=>{const child=spawn(file,args,{windowsHide:true,stdio:'inherit',...options});child.once('error',reject);child.once('exit',code=>code===0?resolve():reject(Error(`Process exited ${code}`)));});
}
async function main(){
 if(process.platform!=='win32')throw Error('This installer fixture requires Windows');
 const work=await fs.mkdtemp(path.join(await fs.mkdir(path.join(root,'build/validation'),{recursive:true}).then(()=>path.join(root,'build/validation')),'update-install-'));
 const appDir=path.join(work,'app'),installDir=path.join(work,'installed'),home=path.join(work,'home');
 await fs.mkdir(appDir);await fs.mkdir(home);
 const identity='wishtoken-update-fixture-'+crypto.randomBytes(5).toString('hex');
 const config={root,desktop,work,home,installDir};
 const account=JSON.stringify({fixture:true,value:'preserve-during-upgrade'});
 await fs.writeFile(path.join(home,'accounts.json'),account);
 const source=`'use strict';
const {app}=require('electron'),fs=require('node:fs'),path=require('node:path');
const config=require('./fixture.json');app.setPath('userData',path.join(config.home,'shell'));
app.whenReady().then(async()=>{
 const report=data=>fs.writeFileSync(path.join(config.work,'result.json'),JSON.stringify(data));
 try{
  if(app.getVersion()==='1.0.1'){report({ok:true,version:app.getVersion(),account:fs.readFileSync(path.join(config.home,'accounts.json'),'utf8'),exe:app.getPath('exe')});app.quit();return;}
  const req=require('node:module').createRequire(path.join(config.desktop,'package.json'));
  const {NsisUpdater}=req('electron-updater');
  const {Updates}=req('./lib/updates.cjs'),{launchWindowsInstaller}=req('./lib/update-installer.cjs');
  const spec=JSON.parse(fs.readFileSync(path.join(config.work,'feed.json'),'utf8'));
  const updater=new NsisUpdater();const set=updater.setFeedURL.bind(updater);
  updater.setFeedURL=feed=>set({...feed,url:spec.url});
  const manager=new Updates({home:config.home,version:app.getVersion(),packaged:true,updater,
   fetch:async()=>({ok:true,json:async()=>[spec.release]}),confirmInstall:async()=>true,
   installUpdate:async file=>{await launchWindowsInstaller(file);app.quit();}});
  await manager.check();if(manager.snapshot().phase!=='available')throw Error('Check: '+manager.snapshot().error);
  await manager.download();if(manager.snapshot().phase!=='ready')throw Error('Download: '+manager.snapshot().error);
  fs.writeFileSync(path.join(config.work,'before-install.json'),JSON.stringify({version:app.getVersion(),verified:true}));
  await manager.install();if(manager.snapshot().phase==='error')throw Error(manager.snapshot().error);
 }catch(e){report({ok:false,error:e.message});app.quit();}
});`;
 await fs.writeFile(path.join(appDir,'main.cjs'),source);await fs.writeFile(path.join(appDir,'fixture.json'),JSON.stringify(config));
 await fs.writeFile(path.join(appDir,'package.json'),JSON.stringify({name:identity,version:'1.0.0',main:'main.cjs',description:'Isolated installer acceptance fixture',author:'WishToken contributors'}));
 const buildConfig={appId:'app.wishtoken.'+identity,productName:identity,electronVersion:require('../package.json').devDependencies.electron,asar:true,npmRebuild:false,
  directories:{app:appDir,output:path.join(work,'output')},files:['main.cjs','fixture.json','package.json'],
  publish:{provider:'generic',url:'http://127.0.0.1/'},artifactName:'WishToken-Desktop-${version}-win-x64.exe',
  win:{target:['nsis'],signExecutable:false},nsis:{oneClick:false,perMachine:false,allowToChangeInstallationDirectory:true,createDesktopShortcut:false,createStartMenuShortcut:false,deleteAppDataOnUninstall:false,runAfterFinish:false}};
 const cfg=path.join(work,'builder.json');await fs.writeFile(cfg,JSON.stringify(buildConfig));
 const builder=require.resolve('electron-builder/cli.js');
 for(const version of ['1.0.0','1.0.1'])await run(process.execPath,[builder,'--win','nsis','--x64','--publish','never','--config',cfg,'--config.extraMetadata.version='+version],{cwd:desktop});
 const output=path.join(work,'output'),name='WishToken-Desktop-1.0.1-win-x64.exe',raw=await fs.readFile(path.join(output,name));
 const server=http.createServer(async(req,res)=>{try{const file=path.join(output,path.basename(new URL(req.url,'http://localhost').pathname));const bytes=await fs.readFile(file);res.writeHead(200,{'Content-Length':bytes.length});res.end(bytes);}catch{res.writeHead(404);res.end();}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const url='http://127.0.0.1:'+server.address().port+'/';
 await fs.writeFile(path.join(work,'feed.json'),JSON.stringify({url,release:{tag_name:'v1.0.1',body:'Synthetic upgrade',assets:[{name,size:raw.length,browser_download_url:'https://github.com/xxx-holic/wishtoken-desktop/releases/download/v1.0.1/'+name}]}}));
 try{
  await run(path.join(output,'WishToken-Desktop-1.0.0-win-x64.exe'),['/S','/D='+installDir]);
  const child=spawn(path.join(installDir,identity+'.exe'),[],{windowsHide:true,stdio:'ignore'});child.unref();
  const until=Date.now()+120000;let result;
  while(Date.now()<until){try{result=JSON.parse(await fs.readFile(path.join(work,'result.json'),'utf8'));break;}catch{await delay(1000);}}
  if(!result?.ok||result.version!=='1.0.1'||result.account!==account||path.resolve(result.exe)!==path.join(installDir,identity+'.exe'))throw Error('Upgrade failed: '+JSON.stringify(result));
  const before=JSON.parse(await fs.readFile(path.join(work,'before-install.json'),'utf8'));
  if(before.version!=='1.0.0'||!before.verified)throw Error('Old-version download verification missing');
  await delay(1500);
  const uninstall=path.join(installDir,'Uninstall '+identity+'.exe');
  await run(uninstall,['/S']);
  const report={ok:true,from:'1.0.0',to:'1.0.1',realNsis:true,realUpdaterDownload:true,accountPreserved:true,installedAt:installDir,fixtureUninstallerCompleted:true};
  await fs.writeFile(path.join(work,'acceptance.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({...report,work}));
 }finally{await new Promise(r=>server.close(r));}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
