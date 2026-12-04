'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const local=require('../lib/local-api.cjs');
test('local API controls admit only explicit membership and launch choices',()=>{
  assert.deepEqual(local.cleanSettings({enabled:true,member_ids:['acc-one','acc-one'],api_key:'discard'}),{enabled:true,member_ids:['acc-one']});
  assert.throws(()=>local.cleanSettings({member_ids:['../secret']}));
  assert.throws(()=>local.cleanSettings({enabled:'true'}));
  const options=local.cleanLaunch({target:'app',model:'gpt-6.2-sol',effort:'xhigh',api_key:'discard'});
  assert.equal(options.account_id,'');assert.equal(options.app_mode,'main');assert.equal(options.api_key,undefined);
  assert.equal(local.cleanLaunch({...options,target:'cli',directory:'/fixture',app_mode:undefined}).app_mode,'main');
  assert.equal(local.cleanLaunch({...options,target:'cli',directory:'/fixture',app_mode:'isolated'}).app_mode,'isolated');
  assert.throws(()=>local.cleanLaunch({...options,effort:'max'}));
  assert.throws(()=>local.cleanLaunch({...options,effort:'ultra'}));
  assert.throws(()=>local.cleanLaunch({...options,target:'cli',directory:''}));
});
test('local check is loopback-only, authenticated and never returns its key',async()=>{
  const result=await local.check({base_url:'http://127.0.0.1:8792/v1',api_key:'fixture-model-key'},async(url,options)=>{
    assert.equal(url,'http://127.0.0.1:8792/v1/models');assert.equal(options.headers.Authorization,'Bearer fixture-model-key');assert.equal(options.redirect,'error');
    return {ok:true,json:async()=>({data:[{id:'gpt-6.2-sol'}]})};
  });
  assert.equal(result.ok,true);assert.doesNotMatch(JSON.stringify(result),/fixture-model-key/);
  await assert.rejects(()=>local.check({base_url:'https://example.test',api_key:'fixture'},()=>{throw Error('must not fetch');}));
  await assert.rejects(()=>local.check({base_url:'http://localhost:8792/v1',api_key:'fixture'},async()=>({ok:false,status:503})),/503/);
});
