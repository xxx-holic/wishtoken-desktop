'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {prepare}=require('../../scripts/prepare-release.cjs');
const yaml=require('js-yaml'),version=require('../package.json').version;
function fixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'wish-release-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const input=path.join(root,'input'),output=path.join(root,'output');
 for(const [group,suffixes,metadata] of [['win',['win-x64.exe','win-x64.zip'],'latest.yml'],['arm',['mac-arm64.zip'],'latest-mac.yml'],['intel',['mac-x64.zip'],'latest-mac.yml'],['linux',['linux-x64.AppImage','linux-x64.deb','linux-x64.tar.gz'],'latest-linux.yml']]){
  const dir=path.join(input,group);fs.mkdirSync(dir,{recursive:true});const files=[];
  for(const suffix of suffixes){const name=`WishToken-Desktop-${version}-${suffix}`,raw=Buffer.from(suffix);fs.writeFileSync(path.join(dir,name),raw);files.push({url:name,size:raw.length,sha512:crypto.createHash('sha512').update(raw).digest('base64')});}
  fs.writeFileSync(path.join(dir,metadata),yaml.dump({version,files}));
 }
 return{input,output};
}
test('release assembly preserves both Mac architectures and verifies all update digests',t=>{
 const {input,output}=fixture(t);assert.deepEqual(prepare(input,output),{version,packages:7,updateManifests:3});
 assert.equal(fs.readdirSync(output).length,11);const mac=yaml.load(fs.readFileSync(path.join(output,'latest-mac.yml'),'utf8'));assert.equal(mac.files.length,2);
 assert.equal(fs.readFileSync(path.join(output,'SHA256SUMS.txt'),'utf8').trim().split('\n').length,10);
});
test('release assembly rejects checksum mismatch and incomplete architecture metadata',t=>{
 const a=fixture(t);const file=path.join(a.input,'win',`WishToken-Desktop-${version}-win-x64.exe`);fs.writeFileSync(file,'modified');assert.throws(()=>prepare(a.input,a.output),/digest mismatch/);
 const b=fixture(t);fs.unlinkSync(path.join(b.input,'intel','latest-mac.yml'));assert.throws(()=>prepare(b.input,b.output),/Missing native updater metadata/);
});
