'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const profile=require('../lib/main-profile.cjs');
const runtime=require('../lib/codex-app.cjs');
function fixture(t) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'wishtoken-main-test-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const dataHome=path.join(root,'client'), home=path.join(root,'primary'), profileHome=path.join(root,'prepared');
  for(const p of [dataHome,home,profileHome])fs.mkdirSync(p);
  const original='# existing settings\nmodel_provider = "original_provider"\nmodel = "old-model"\nservice_tier = "priority"\nprofile = "work"\n[projects."/work/project"]\ntrust_level = "trusted"\n[mcp_servers.example]\ncommand = "node"\nargs = [\n "server.js",\n]\n[profiles.work]\nmodel = "old-profile-model"\nmodel_provider = "original_provider"\n[desktop]\ndefault-service-tier = "priority"\ncustom = true\n[model_providers.original_provider]\nbase_url = "https://example.test/v1"\n[model_providers.original_provider.http_headers]\nCustom = "old"\n[model_providers.untouched]\nname = "retained"\n[misc]\nnote = """\n[model_providers.fake]\nmodel = "not a setting"\n"""\n[[misc.entries]]\nname = "first"\n';
  fs.writeFileSync(path.join(home,'config.toml'),original);
  fs.writeFileSync(path.join(home,'auth.json'),'{"original":true}');
  fs.mkdirSync(path.join(home,'sessions'));fs.writeFileSync(path.join(home,'sessions','fixture.txt'),'original conversation');
  fs.writeFileSync(path.join(home,'state_5.sqlite'),'unchanged fixture database bytes');
  fs.writeFileSync(path.join(profileHome,'config.toml'),'model_provider = "gptbridge"\nmodel = "gpt-6-astra"\nmodel_reasoning_effort = "high"\nservice_tier = "default"\nmodel_catalog_json = "temporary"\nmodel_context_window = 272000\nmodel_auto_compact_token_limit = 200000\n[model_providers.gptbridge]\nbase_url = "http://127.0.0.1:8792/v1"\nenv_key = "GPTBRIDGE_CODEX_KEY"\nrequires_openai_auth = true\nwire_api = "responses"\nhttp_headers = { "X-GPTBridge-Account" = "acc-first", "X-GPTBridge-Channel" = "codex" }\n');
  fs.writeFileSync(path.join(profileHome,'auth.json'),'{"personal_access_token":"synthetic-placeholder"}');
  fs.writeFileSync(path.join(profileHome,'bridge-identity.json'),'{"auth_api_url":"http://127.0.0.1:8792/fixture"}');
  fs.writeFileSync(path.join(profileHome,'models.json'),'{"models":[]}');
  return {dataHome,home,profileHome,original,key:'local-test-key',accountID:'acc-first',channel:'codex'};
}
test('API-service main profile uses custom provider and restores without losing later MCP edits',t=>{
  const f=fixture(t);
  fs.writeFileSync(path.join(f.profileHome,'auth.json'),'{"OPENAI_API_KEY":"synthetic-model-key"}');
  fs.rmSync(path.join(f.profileHome,'bridge-identity.json'));
  const prepared=fs.readFileSync(path.join(f.profileHome,'config.toml'),'utf8').replace('requires_openai_auth = true','requires_openai_auth = false');
  fs.writeFileSync(path.join(f.profileHome,'config.toml'),prepared);
  const projection=profile.apply(profile.prepare({...f,key:'synthetic-model-key',apiService:true,channel:'bps',accountID:''}));
  assert.equal(projection.provider,'wishtoken_local_api');
  const config=fs.readFileSync(path.join(f.home,'config.toml'),'utf8');
  assert.match(config,/model_provider = "wishtoken_local_api"/);assert.match(config,/requires_openai_auth = false/);
  assert.doesNotMatch(config,/desktop-api\//);assert.equal(fs.existsSync(path.join(f.home,'bridge-identity.json')),false);
  fs.appendFileSync(path.join(f.home,'config.toml'),'\n[mcp_servers.after_switch]\ncommand = "fixture"\n');
  profile.restoreManaged(f.dataHome,f.home);
  const restored=fs.readFileSync(path.join(f.home,'config.toml'),'utf8');
  assert.match(restored,/mcp_servers.after_switch/);assert.doesNotMatch(restored,/wishtoken_local_api|synthetic-model-key/);
  assert.equal(fs.readFileSync(path.join(f.home,'auth.json'),'utf8'),'{"original":true}');
});

test('restore keeps an API credential the user changed after takeover',t=>{
  const f=fixture(t);
  profile.apply(profile.prepare(f));
  fs.writeFileSync(path.join(f.home,'auth.json'),'{"OPENAI_API_KEY":"user-replacement-fixture"}');
  profile.restoreManaged(f.dataHome,f.home);
  assert.equal(fs.readFileSync(path.join(f.home,'auth.json'),'utf8'),'{"OPENAI_API_KEY":"user-replacement-fixture"}');
});

for (const channel of ['prism','fenjue','bps']) test(`${channel} global profile uses its own API provider and restores auth after later edits`,t=>{
  const f=fixture(t), provider=channel==='prism'?'prism':'gptbridge';
  fs.writeFileSync(path.join(f.profileHome,'config.toml'),`model_provider = "${provider}"\nmodel = "fixture-model"\nmodel_reasoning_effort = "high"\n[model_providers.${provider}]\nbase_url = "http://127.0.0.1:8792/v1"\nrequires_openai_auth = false\nwire_api = "responses"\n${channel==='prism'?'experimental_bearer_token = "fixture-prism-key"':'env_key = "GPTBRIDGE_CODEX_KEY"'}\n`);
  fs.rmSync(path.join(f.profileHome,'auth.json'));fs.rmSync(path.join(f.profileHome,'bridge-identity.json'));
  const change=profile.apply(profile.prepare({...f,channel}));
  assert.equal(change.provider,'wishtoken_'+channel);
  const config=fs.readFileSync(path.join(f.home,'config.toml'),'utf8');
  assert.match(config,/requires_openai_auth = false/);assert.match(config,/mcp_servers.example/);
  assert.doesNotMatch(config,/desktop-api\//);
  assert.equal(fs.existsSync(path.join(f.home,'bridge-identity.json')),false);
  if(channel==='prism')assert.equal(fs.existsSync(path.join(f.home,'auth.json')),false);
  else assert.deepEqual(JSON.parse(fs.readFileSync(path.join(f.home,'auth.json'),'utf8')),{OPENAI_API_KEY:f.key});
  fs.appendFileSync(path.join(f.home,'config.toml'),'\n[mcp_servers.later]\ncommand = "node"\n');
  profile.restoreManaged(f.dataHome,f.home);
  assert.equal(fs.readFileSync(path.join(f.home,'auth.json'),'utf8'),'{"original":true}');
  const restored=fs.readFileSync(path.join(f.home,'config.toml'),'utf8');
  assert.match(restored,/mcp_servers.later/);assert.doesNotMatch(restored,/wishtoken_(prism|fenjue|bps)/);
});

test('BPS main-app search is live and restore retains prior root and profile preferences',t=>{
  const f=fixture(t);
  const original='web_search = "disabled"\n'+f.original.replace('[profiles.work]\n','[profiles.work]\nweb_search = "cached"\n');
  fs.writeFileSync(path.join(f.home,'config.toml'),original);
  fs.writeFileSync(path.join(f.profileHome,'config.toml'),'web_search = "live"\n'+fs.readFileSync(path.join(f.profileHome,'config.toml'),'utf8'));
  profile.apply(profile.prepare({...f,channel:'bps'}));
  const switched=fs.readFileSync(path.join(f.home,'config.toml'),'utf8');
  assert.match(switched,/^web_search = "live"$/m);
  assert.equal((switched.match(/^web_search\s*=/gm)||[]).length,1);
  profile.restoreManaged(f.dataHome,f.home);
  const restored=fs.readFileSync(path.join(f.home,'config.toml'),'utf8');
  assert.match(restored,/^web_search = "disabled"$/m);
  assert.match(restored,/\[profiles\.work\][\s\S]*?web_search = "cached"/);
});

test('non-BPS main-app launch preserves effective search preference',t=>{
  const f=fixture(t);
  fs.writeFileSync(path.join(f.home,'config.toml'),'web_search = "cached"\n'+f.original);
  fs.writeFileSync(path.join(f.profileHome,'config.toml'),'web_search = "disabled"\n'+fs.readFileSync(path.join(f.profileHome,'config.toml'),'utf8'));
  profile.apply(profile.prepare(f));
  assert.match(fs.readFileSync(path.join(f.home,'config.toml'),'utf8'),/^web_search = "cached"$/m);
});

test('main switch preserves provider, projects, sessions and unrelated TOML',t=>{
  const f=fixture(t), change=profile.apply(profile.prepare(f));
  const config=fs.readFileSync(path.join(f.home,'config.toml'),'utf8');
  assert.equal(change.provider,'original_provider');
  assert.match(config,/model_provider = "original_provider"/);
  assert.match(config,/\[projects\."\/work\/project"\]\ntrust_level = "trusted"/);
  assert.match(config,/args = \[\n "server.js",\n\]/);
  assert.match(config,/\[\[misc.entries\]\]\nname = "first"/);
  assert.match(config,/\[model_providers.untouched\]\nname = "retained"/);
  assert.match(config,/experimental_bearer_token = "local-test-key"/);
  assert.match(config,/\[features\]\nenable_request_compression = false/);
  assert.doesNotMatch(config,/old-profile-model|https:\/\/example.test|default-service-tier = "priority"/);
  assert.match(config,/not a setting/);
  assert.equal(fs.readFileSync(path.join(f.home,'state_5.sqlite'),'utf8'),'unchanged fixture database bytes');
  assert.equal(fs.readFileSync(path.join(f.home,'sessions/fixture.txt'),'utf8'),'original conversation');
  assert.equal(fs.existsSync(path.join(f.home,'app-data')),false);
  assert.equal(profile.status(f.dataHome,f.home).active,true);
  // Multiple switches keep the first backup, while launch failure restores the immediately preceding projection.
  const before=fs.readFileSync(path.join(f.home,'config.toml'),'utf8');
  const second=profile.apply(profile.prepare({...f,key:'second-local-key',accountID:'acc-second'}));
  assert.equal(second.backup,change.backup);
  assert.equal(profile.status(f.dataHome,f.home).account_id,'acc-second');
  second.rollback();
  assert.equal(fs.readFileSync(path.join(f.home,'config.toml'),'utf8'),before);
  assert.equal(profile.status(f.dataHome,f.home).account_id,'acc-first');
  profile.restore(f.dataHome,f.home);
  assert.equal(fs.readFileSync(path.join(f.home,'config.toml'),'utf8'),f.original);
  assert.equal(fs.readFileSync(path.join(f.home,'auth.json'),'utf8'),'{"original":true}');
  assert.equal(fs.existsSync(path.join(f.home,'wishtoken-models.json')),false);
  assert.equal(fs.existsSync(path.join(f.home,'bridge-identity.json')),false);
  assert.equal(profile.status(f.dataHome,f.home).active,false);
});
test('managed restore reverts takeover fields without dropping later edits',t=>{
  const f=fixture(t);
  profile.apply(profile.prepare(f));
  fs.appendFileSync(path.join(f.home,'config.toml'),'\n[projects."/new/project"]\ntrust_level = "trusted"\n[mcp_servers.new]\ncommand = "node"\n');
  fs.writeFileSync(path.join(f.home,'auth.json'),JSON.stringify({tokens:{access_token:'native'},auth_mode:'chatgpt'}));
  const result=profile.restoreManaged(f.dataHome,f.home);
  const config=fs.readFileSync(path.join(f.home,'config.toml'),'utf8');
  assert.equal(result.restored,true);
  assert.match(config,/^model_provider = "original_provider"$/m);
  assert.match(config,/^model = "old-model"$/m);
  assert.match(config,/^service_tier = "priority"$/m);
  assert.match(config,/\[model_providers\.original_provider\]\nbase_url = "https:\/\/example\.test\/v1"/);
  assert.match(config,/\[model_providers\.original_provider\.http_headers\]\nCustom = "old"/);
  assert.match(config,/\[desktop\]\ndefault-service-tier = "priority"/);
  assert.match(config,/\[projects\."\/new\/project"\]/);
  assert.match(config,/\[mcp_servers\.new\]/);
  assert.match(config,/\[profiles\.work\]\nmodel = "old-profile-model"\nmodel_provider = "original_provider"/);
  assert.doesNotMatch(config,/model_catalog_json|experimental_bearer_token|local-test-key|model_context_window|cli_auth_credentials_store/);
  assert.doesNotMatch(config,/enable_request_compression|\[features\]/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(f.home,'auth.json'),'utf8')).tokens.access_token,'native');
  assert.equal(fs.existsSync(path.join(f.home,'wishtoken-models.json')),false);
  assert.equal(fs.existsSync(path.join(f.home,'bridge-identity.json')),false);
  assert.equal(profile.status(f.dataHome,f.home).active,false);
  assert.ok(fs.existsSync(result.safety));
});
test('managed switch disables zstd request compression and restores the prior feature value',t=>{
  const f=fixture(t);
  const withFeatures='model_provider = "original_provider"\nmodel = "old-model"\nprofile = "work"\n[features]\nenable_request_compression = true\nother_feature = false\n[profiles.work.features]\nenable_request_compression = true\nprofile_feature = true\n';
  fs.writeFileSync(path.join(f.home,'config.toml'),withFeatures);
  profile.apply(profile.prepare(f));
  let config=fs.readFileSync(path.join(f.home,'config.toml'),'utf8');
  assert.match(config,/\[features\]\nenable_request_compression = false\nother_feature = false/);
  assert.match(config,/\[profiles\.work\.features\]\nenable_request_compression = false\nprofile_feature = true/);
  profile.restoreManaged(f.dataHome,f.home);
  config=fs.readFileSync(path.join(f.home,'config.toml'),'utf8');
  assert.equal(config,withFeatures);
  assert.match(config,/\[features\]\nenable_request_compression = true\nother_feature = false/);
  assert.match(config,/\[profiles\.work\.features\]\nenable_request_compression = true\nprofile_feature = true/);
});
test('external edits prevent stale apply and destructive restore',t=>{
  const f=fixture(t), plan=profile.prepare(f);
  fs.appendFileSync(path.join(f.home,'config.toml'),'# edit\n');
  assert.throws(()=>profile.apply(plan),/发生变化/);
  assert.equal(profile.status(f.dataHome,f.home).active,false);
  const projected=profile.apply(profile.prepare(f));
  fs.appendFileSync(path.join(f.home,'config.toml'),'# new edit\n');
  assert.throws(()=>profile.restore(f.dataHome,f.home),/其他程序修改/);
  assert.throws(()=>projected.rollback(),/其他程序修改/);
  assert.match(fs.readFileSync(path.join(f.home,'config.toml'),'utf8'),/# new edit/);
});
test('missing identity and ambiguous TOML fail before changing the main profile',t=>{
  const f=fixture(t);
  fs.unlinkSync(path.join(f.profileHome,'auth.json'));
  assert.throws(()=>profile.prepare(f),/身份信息/);
  assert.equal(fs.readFileSync(path.join(f.home,'config.toml'),'utf8'),f.original);
  assert.throws(()=>profile.mergeConfig('model_providers = {}','',f.home,f.key),/内联/);
});
test('built-in OpenAI retains its provider ID through a scoped base URL',t=>{
  const f=fixture(t);
  fs.writeFileSync(path.join(f.home,'config.toml'),'model = "old"\n');
  profile.apply(profile.prepare(f));
  const config=fs.readFileSync(path.join(f.home,'config.toml'),'utf8');
  assert.match(config,/model_provider = "openai"/);
  assert.doesNotMatch(config,/\[model_providers.openai\]/);
  assert.match(config,/openai_base_url = "http:\/\/127.0.0.1:8792\/desktop-api\/[a-f0-9]{64}\/acc-first\/codex\/v1"/);
  assert.doesNotMatch(config,/local-test-key/);
});
test('main launch uses original Electron data and excludes isolated and child processes',t=>{
  const f=fixture(t);
  const env=runtime.launchEnvironment(f.home,f.key,{PATH:'safe',CODEX_ELECTRON_USER_DATA_PATH:'old',CODEX_AUTHAPI_BASE_URL:'old',OPENAI_API_KEY:'old'},'main');
  assert.equal(env.CODEX_HOME,f.home);assert.equal(env.CODEX_ELECTRON_USER_DATA_PATH,undefined);
  assert.equal(env.CODEX_AUTHAPI_BASE_URL,undefined);assert.equal(env.OPENAI_API_KEY,undefined);
  assert.deepEqual(runtime.launchArguments(f.home,'main'),[]);
  assert.equal(runtime.launchArguments(f.home,'isolated').length,1);
  assert.equal(runtime.isMainProcess('"C:\\App\\ChatGPT.exe"','win32'),true);
  assert.equal(runtime.isMainProcess('app --type=renderer','win32'),false);
  assert.equal(runtime.isMainProcess('app "--user-data-dir=C:\\isolated profile\\app-data"','win32'),false);
  assert.equal(runtime.isMainProcess('app --user-data-dir="C:\\data\\Codex"','win32',{APPDATA:'C:\\data'}),true);
  assert.equal(runtime.isMainProcess('/Applications/Codex.app/Contents/MacOS/Codex --user-data-dir=/tmp/private','darwin'),false);
});
