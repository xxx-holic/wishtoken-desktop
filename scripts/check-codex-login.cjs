'use strict';
// CI-only acceptance with a released CLI, synthetic credentials and no inference.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process');
if(!process.env.CI)throw new Error('Run this fixture in CI; local tests can set GPTBRIDGE_TEST_CODEX_BINARY.');
const root=path.resolve(__dirname,'..'),scratch=fs.mkdtempSync(path.join(os.tmpdir(),'wishtoken-cli-auth-'));
function run(command,args,options={}) {
  const result=cp.spawnSync(command,args,{stdio:'inherit',...options});
  if(result.error || result.status!==0)throw new Error(`${command} failed: ${result.error?.message || result.status}`);
}
function binaries(dir) {
  return fs.readdirSync(dir,{withFileTypes:true}).flatMap(item=>{
    const name=path.join(dir,item.name);
    if(item.isDirectory())return binaries(name);
    return item.isFile() && ['codex','codex.exe'].includes(item.name) && name.includes(path.sep+'vendor'+path.sep) ? [name] : [];
  });
}
try {
  run(process.platform==='win32'?'npm.cmd':'npm',['install','--no-save','--no-fund','--no-audit','@openai/codex@0.146.0'],{cwd:scratch,shell:process.platform==='win32'});
  const found=binaries(path.join(scratch,'node_modules'));
  if(found.length!==1)throw new Error('Expected one platform-native released Codex binary');
  run(found[0],['--version']);
  run('go',['test','./internal/localcodex','-run','^TestInstalledCodexBPSAPIAuth$','-v','-count=1'],{cwd:root,env:{...process.env,GPTBRIDGE_TEST_CODEX_BINARY:found[0]}});
} finally {
  if(path.dirname(scratch)!==path.resolve(os.tmpdir()) || !path.basename(scratch).startsWith('wishtoken-cli-auth-'))throw new Error('Unexpected fixture directory');
  fs.rmSync(scratch,{recursive:true,force:true,maxRetries:3});
}
