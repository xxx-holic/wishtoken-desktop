'use strict';
// Merge independently built platform metadata before creating the draft.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const yaml = require('../desktop/node_modules/js-yaml');
const version = require('../desktop/package.json').version;
function prepare(input, output) {
  const prefix = `WishToken-Desktop-${version}-`;
  const suffixes = ['win-x64.exe','win-x64.zip','mac-arm64.zip','mac-x64.zip','linux-x64.AppImage','linux-x64.deb','linux-x64.tar.gz'];
  const expected = new Set(suffixes.map(s => prefix+s));
  const assets = new Map(), manifests = new Map();
  function walk(dir) {
    for (const entry of fs.readdirSync(dir,{withFileTypes:true})) {
      const file=path.join(dir,entry.name);
      if(entry.isSymbolicLink())throw Error('Release input contains a symlink');
      if(entry.isDirectory()){walk(file);continue;}
      if(expected.has(entry.name)){
        if(assets.has(entry.name))throw Error('Duplicate release asset');assets.set(entry.name,file);
      }else if(/^latest(?:-mac|-linux)?\.yml$/.test(entry.name)){
        const info=yaml.load(fs.readFileSync(file,'utf8'));
        if(info?.version!==version||!Array.isArray(info.files))throw Error('Wrong update metadata version');
        for(const f of info.files){
          if(!expected.has(f.url))throw Error('Unexpected update asset name');
          const previous=manifests.get(f.url);
          if(previous&&(previous.sha512!==f.sha512||previous.size!==f.size))throw Error('Conflicting update metadata');
          manifests.set(f.url,f);
        }
      }else throw Error('Unexpected release file: '+entry.name);
    }
  }
  walk(input);
  if(assets.size!==expected.size)throw Error('Incomplete release platform set');
  if(fs.existsSync(output)&&fs.readdirSync(output).length)throw Error('Output must be empty');
  fs.mkdirSync(output,{recursive:true});
  const verified=new Map();
  for(const [name,file] of assets){
    const raw=fs.readFileSync(file), info={url:name,sha512:crypto.createHash('sha512').update(raw).digest('base64'),size:raw.length};
    const declared=manifests.get(name);
    if(declared&&(declared.sha512!==info.sha512||declared.size!==info.size))throw Error('Update digest mismatch: '+name);
    verified.set(name,info);fs.copyFileSync(file,path.join(output,name));
  }
  for(const suffix of ['win-x64.exe','mac-arm64.zip','mac-x64.zip','linux-x64.AppImage'])if(!manifests.has(prefix+suffix))throw Error('Missing native updater metadata');
  for(const [name,suffixes] of [['latest.yml',['win-x64.exe']],['latest-mac.yml',['mac-arm64.zip','mac-x64.zip']],['latest-linux.yml',['linux-x64.AppImage','linux-x64.tar.gz']]]){
    const files=suffixes.map(s=>verified.get(prefix+s));
    fs.writeFileSync(path.join(output,name),yaml.dump({version,files,path:files[0].url,sha512:files[0].sha512,releaseDate:new Date().toISOString()}));
  }
  const checksums=fs.readdirSync(output).sort().map(name=>`${crypto.createHash('sha256').update(fs.readFileSync(path.join(output,name))).digest('hex')}  ${name}\n`).join('');
  fs.writeFileSync(path.join(output,'SHA256SUMS.txt'),checksums);
  return {version,packages:assets.size,updateManifests:3};
}
if(require.main===module){try{if(process.argv.length!==4)throw Error('Usage: node scripts/prepare-release.cjs INPUT OUTPUT');console.log(JSON.stringify(prepare(path.resolve(process.argv[2]),path.resolve(process.argv[3]))));}catch(e){console.error(e.message);process.exitCode=1;}}
module.exports={prepare};
