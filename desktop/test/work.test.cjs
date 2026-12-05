'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const { Work,endpoint,workEditor,applyWorkEffort,capture,preparedRequest }=require('../lib/work.cjs');
const { planRequest,parseAnswer,responseFor,responseEvents,MODEL,workModelAllowed,workEffortAllowed }=require('../lib/work-protocol.cjs');
const { CANDY_PROMPT,PELICAN_PROMPT,candyVerdict }=require('../lib/benchmarks.cjs');
const { Pelican }=require('../lib/pelican.cjs');
const { cleanLaunch }=require('../lib/policy.cjs');

test('Work recognizes both legacy and unified editors without matching arbitrary textboxes',()=>{
 for(const label of ['ChatGPT Work','Message ChatGPT Work','询问 ChatGPT','Ask ChatGPT']){
  const page={getByRole:(role,options)=>({role,matches:options.name.test(label)})};
  assert.deepEqual(workEditor(page),{role:'textbox',matches:true});
 }
 for(const label of ['Search','Ask ChatGPT settings','询问 ChatGPT 设置'])assert.equal(workEditor({getByRole:(_,options)=>options.name.test(label)}),false);
});

test('serialized Work capture preserves the exact prompt and images, and rejects route or identity drift',async()=>{
 const vm=require('node:vm'),sent=[];
 const identity={email:'fixture@example.test',workspace:'workspace-fixture'};
 let session={user:{email:identity.email},account:{id:identity.workspace}};
 const sandbox={URL,Headers,location:{href:'https://chatgpt.com/'},window:{fetch:async(input,options)=>{
  if(input==='/api/auth/session')return {json:async()=>session};
  sent.push(JSON.parse(options.body));return {status:200};
 }}};
 vm.runInNewContext('('+capture.toString()+')',sandbox)({prompt:CANDY_PROMPT,model:MODEL,effort:'standard',identity});
 const image={asset_pointer:'file-service://fixture',content_type:'image_asset_pointer'};
 const content={content_type:'multimodal_text',parts:['escaped prompt',image]};
 const call=body=>sandbox.window.fetch('/backend-api/f/conversation',{body:JSON.stringify(body)});
 const body={model:MODEL,thinking_effort:'standard',conversation_origin:'tpp',messages:[{author:{role:'user'},content}]};
 await sandbox.window.fetch('/backend-api/f/conversation/prepare',{body:JSON.stringify({partial_query:{author:{role:'user'},content}})});
 await call(body);
 assert.deepEqual(sent[0].partial_query.content.parts,[CANDY_PROMPT,image]);
 assert.deepEqual(sent[1].messages[0].content.parts,[CANDY_PROMPT,image]);
 for(const patch of [{model:'wrong-model'},{thinking_effort:'max'},{conversation_origin:'chat'}])await assert.rejects(call({...body,...patch}),/未发送/);
 session={user:{email:identity.email},account:{id:'another-workspace'}};
 await assert.rejects(call(body),/身份或工作区/);
 assert.equal(sent.length,2);
});

test('unified editor binding still requires matching identity and an eligible Work catalog',async t=>{
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'wishtoken-work-bind-')),w=new Work(home);
 t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
 let email='fixture@example.test',catalog={status:200,data:{models:[{slug:MODEL,title:'Fixture',thinking_efforts:[]}]}};
 w.identity=async()=>({email,workspace:'workspace-fixture'});
 w.pageFor=async()=>({getByRole:(_,options)=>({count:async()=>Number(options.name.test('询问 ChatGPT'))}),evaluate:async()=>catalog});
 const input={account_id:'acc-fixture',endpoint:'http://127.0.0.1:9222',target_id:'A'.repeat(32)},account={email};
 assert.equal((await w.bind(input,account))[0].connected,true);
 email='another@example.test';await assert.rejects(w.bind(input,account),/邮箱/);
 email=account.email;catalog={status:200,data:{models:[{slug:'unrelated-model'}]}};
 await assert.rejects(w.bind(input,account),/没有可用/);
});

test('Work accepts observed model-only preparation but rejects partial or unrelated message preparation',()=>{
 const vm=require('node:vm'),sandbox={window:{__wishWork:{traffic:[]}}};
 const find=vm.runInNewContext('('+preparedRequest.toString()+')',sandbox);
 const args={prompt:CANDY_PROMPT,model:MODEL,effort:'standard'};
 const modelOnly={path:'/backend-api/f/conversation/prepare',status:200,body:{model:MODEL,thinking_effort:'standard',conversation_origin:'tpp'}};
 sandbox.window.__wishWork.traffic=[modelOnly];assert.equal(find(args),modelOnly);
 const withPrompt={...modelOnly,body:{...modelOnly.body,partial_query:{author:{role:'user'},content:{parts:[CANDY_PROMPT]}}}};
 sandbox.window.__wishWork.traffic=[withPrompt];assert.equal(find(args),withPrompt);
 for(const row of [{...modelOnly,status:400},{...modelOnly,status:undefined},{...modelOnly,path:'/backend-api/f/conversation'},{...modelOnly,body:{partial_query:null}},{...modelOnly,body:{partial_query:{author:{role:'user'},content:{parts:['different prompt']}}}}]){
  sandbox.window.__wishWork.traffic=[row];assert.equal(find(args),undefined);
 }
 for(const patch of [{model:'other-model'},{thinking_effort:'extended'},{conversation_origin:'chat'}]){
  sandbox.window.__wishWork.traffic=[{...modelOnly,body:{...modelOnly.body,...patch}}];assert.equal(find(args),undefined);
 }
 sandbox.window.__wishWork.traffic=[modelOnly,{...modelOnly,body:{...modelOnly.body,thinking_effort:'extended'}}];
 assert.equal(find(args),modelOnly);
});

test('Work reapplies the explicit effort after new-chat resets, without changing the model',async()=>{
 const labels=['low','medium','high','xhigh','max'];let value=1,opened=0,closed=0;const keys=[];
 const picker={count:async()=>1,getAttribute:async()=>labels[value],click:async()=>{opened++}};
 const slider={getAttribute:async name=>String({'aria-valuenow':value,'aria-valuemin':0,'aria-valuemax':5}[name])};
 const control={locator:()=>slider,focus:async()=>{},press:async key=>{keys.push(key);value+=key==='ArrowRight'?1:-1}};
 const page={keyboard:{press:async key=>{assert.equal(key,'Escape');closed++}},locator:selector=>{
  if(selector.startsWith('[role="menuitem"]'))return control;
  if(selector.includes('[data-selected-reasoning-effort='))return {waitFor:async()=>assert.ok(selector.includes('"'+labels[value]+'"'))};
  return picker;
 }};
 await applyWorkEffort(page,'high');assert.equal(value,2);assert.deepEqual(keys,['ArrowRight']);assert.equal(closed,1);
 await applyWorkEffort(page,'high');assert.equal(opened,1);
 await applyWorkEffort(page,'low');assert.equal(value,0);assert.equal(closed,2);
 await applyWorkEffort({locator:()=>({count:async()=>0})},'medium');
});

test('Work rejects changed effort slider indexing before generating',async()=>{
 let pressed=false,closed=false;
 const control={locator:()=>({getAttribute:async name=>String({'aria-valuenow':4,'aria-valuemin':0,'aria-valuemax':5}[name])}),press:async()=>{pressed=true}};
 const picker={count:async()=>1,getAttribute:async()=> 'medium',click:async()=>{}};
 const page={locator:s=>s.startsWith('[role="menuitem"]')?control:picker,keyboard:{press:async()=>{closed=true}}};
 await assert.rejects(applyWorkEffort(page,'high'),/控件已改变/);assert.equal(pressed,false);assert.equal(closed,true);
});

test('Work retains one pending request beyond five minutes and verifies its eventual final result',async t=>{
 const vm=require('node:vm'),crypto=require('node:crypto');
 const source=path.resolve(__dirname,'../lib/work.cjs'),module={exports:{}};
 let clock=10000,polls=0,sends=0;
 const context=vm.createContext({module,require:require('node:module').createRequire(source),Buffer,URL,Date:{now:()=>clock},setTimeout:fn=>{clock+=310000;return setTimeout(fn,0)}});
 vm.runInContext(fs.readFileSync(source,'utf8'),context,{filename:source});
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'wishtoken-work-deadline-'));
 t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
 const w=new module.exports.Work(home),identity={email:'fixture@example.test',workspace:'fixture-workspace'};
 w.identity=async()=>identity;w.artifacts=async(_,text)=>text;
 const plan=planRequest({model:MODEL,input:'unchanged fixture',reasoning:{effort:'high'}});
 const editor={count:async()=>1,innerText:async()=>'',waitFor:async()=>{},fill:async()=>{},textContent:async()=>plan.prompt};
 const page={
  locator:()=>({count:async()=>0}),
  getByRole:(role,options)=>{
   if(role==='textbox')return editor;
   const button={count:async()=>0,click:async()=>{if(options.name.source.includes('发送'))sends++}};button.first=()=>button;return button;
  },
  url:()=> 'https://chatgpt.com/c/11111111-1111-4111-8111-111111111111',
  evaluate:async fn=>{
   if(fn.name==='preparedRequest')return {body:{model:MODEL,thinking_effort:'extended',conversation_origin:'tpp'},status:200};
   if(fn.name==='pageBackend'){
    polls++;if(polls===1)return {status:200,data:{mapping:{},current_node:'pending'}};
    const message={author:{role:'assistant'},end_turn:true,status:'finished_successfully',channel:'final',metadata:{model_slug:MODEL,thinking_effort:'extended'},content:{parts:['fixture complete']}};
    return {status:200,data:{current_node:'final',mapping:{user:{message:{author:{role:'user'},content:{parts:[plan.prompt]}}},final:{message}}}};
   }
   if(fn.toString().includes('traffic.find'))return {status:200};
  }
 };
 const binding={fingerprint:crypto.createHash('sha256').update(identity.email+'\n'+identity.workspace).digest('hex')};
 const result=await w.turn(page,binding,plan,new AbortController().signal);
 assert.equal(polls,2);assert.equal(sends,1);assert.equal(clock,320000);assert.equal(result.output[0].content[0].text,'fixture complete');
});
test('original benchmark bytes have no answer hint or extra instructions',()=>{
 for(const input of [CANDY_PROMPT,PELICAN_PROMPT])assert.equal(planRequest({model:MODEL,input,reasoning:{effort:'medium'}}).prompt,input);
 assert.ok(!CANDY_PROMPT.includes('21'));
 for(const patch of [{model:'gpt-6-astra'},{reasoning:{effort:'ultra'}},{previous_response_id:'resp_1'},{service_tier:'priority'},{tools:[{type:'custom'}]},{input:[{role:'user',content:[{type:'input_image',image_url:'https://example.test/image'}]}]}])assert.throws(()=>planRequest({model:MODEL,input:'hi',...patch}));
 assert.throws(()=>cleanLaunch({account_id:'acc-test',target:'app',channel:'work',model:'gpt-6-astra',effort:'max'}));
 assert.throws(()=>cleanLaunch({account_id:'acc-test',target:'app',channel:'bps',model:'gpt-6-astra',effort:'max'}));
 assert.equal(cleanLaunch({account_id:'acc-test',target:'app',channel:'work',model:'gpt-6.1-sol-wm',effort:'max'}).effort,'max');
});
test('Work accepts pasted images and rejects loss of image history',()=>{
 const png='data:image/png;base64,'+Buffer.from('synthetic-image').toString('base64');
 const one=planRequest({model:MODEL,input:[{role:'user',content:[{type:'input_text',text:'look'},{type:'input_image',image_url:png}]}]});
 assert.equal(one.images.length,1);assert.match(one.prompt,/\[image #1 attached\]/);assert.ok(!one.prompt.includes(png.slice(0,48)));
 const four=planRequest({model:MODEL,input:[{role:'user',content:[...Array(4)].map(()=>({type:'input_image',image_url:png}))}]});
 assert.equal(four.images.length,4);
 assert.throws(()=>planRequest({model:MODEL,input:[{role:'user',content:[...Array(5)].map(()=>({type:'input_image',image_url:png}))}]}),/4/);
 for(const bad of [
  {type:'input_image',image_url:'https://example.test/a.png'},
  {type:'input_image',file_id:'file-1'},
  {type:'input_image',image_url:'data:image/svg+xml;base64,AAAA'},
 ])assert.throws(()=>planRequest({model:MODEL,input:[{role:'user',content:[bad]}]}));
 assert.throws(()=>planRequest({model:MODEL,input:[{role:'user',content:'hi'},{type:'function_call_output',call_id:'c1',output:[{type:'input_image',image_url:png}]}]}));
});
test('Work exposes seven models and all five thinking tiers',()=>{
 const cases={low:'min',medium:'standard',high:'extended',xhigh:'xhigh',max:'max'};
 for(const [client,upstream] of Object.entries(cases)){
  const plan=planRequest({model:'gpt-6.1-sol-wm',input:'hi',reasoning:{effort:client}});
  assert.equal(plan.clientEffort,client);assert.equal(plan.upstreamEffort,upstream);assert.equal(plan.model,'gpt-6.1-sol-wm');
 }
 assert.ok(workModelAllowed('gpt-5.6-luna-wm'));assert.ok(!workModelAllowed('gpt-6-astra'));
 assert.ok(workEffortAllowed('max'));assert.ok(!workEffortAllowed('ultra'));
});
test('client function requests round trip without dropping prior results or executing code',()=>{
 const tools=[{type:'function',name:'read_file',parameters:{type:'object',properties:{path:{type:'string'}}}}];
 const call=parseAnswer('<client_tool_call>{"name":"read_file","arguments":{"path":"fixture.json"}}</client_tool_call>',tools)[0];
 assert.equal(call.name,'read_file');assert.equal(JSON.parse(call.arguments).path,'fixture.json');
 const plan=planRequest({model:MODEL,tools,input:[{role:'user',content:'Read the file'},call,{type:'function_call_output',call_id:call.call_id,output:'unique fixture result'}]});
 assert.ok(plan.prompt.includes('unique fixture result'));
 assert.equal(parseAnswer('<client_tool_call>{"name":"read_file","arguments":{}}',tools)[0].name,'read_file');
 for(const text of ['<client_tool_call>{"name":"unknown","arguments":{}}</client_tool_call>','<client_tool_call>{"name":"read_file","arguments":[]}</client_tool_call>','before <client_tool_call>{}</client_tool_call>','<client_tool_call>{"name":"read_file","arguments":{}}</client_tool_call> after','<client_tool_call>{"name":"read_file"'])assert.throws(()=>parseAnswer(text,tools));
 const events=responseEvents(responseFor('<client_tool_call>{"name":"read_file","arguments":{}}</client_tool_call>',tools));
 assert.equal(events.at(-1).type,'response.completed');assert.ok(events.some(e=>e.type==='response.function_call_arguments.done'));
});
test('freeform custom tools round trip raw apply_patch input as custom_tool_call',()=>{
 const tools=[{type:'custom',name:'apply_patch',description:'Apply a patch',format:{type:'grammar',syntax:'lark',definition:'start: /.+/'}}];
 const plan=planRequest({model:MODEL,tools,input:'Fix the bug'});
 const entry=plan.catalog[0];
 assert.equal(entry.type,'custom');assert.equal(entry.parameters.required[0],'input');assert.match(plan.prompt,/apply_patch/);
 const call=parseAnswer('<client_tool_call>{"name":"apply_patch","arguments":{"input":"*** Begin Patch\\n*** End Patch"}}</client_tool_call>',plan.catalog)[0];
 assert.equal(call.type,'custom_tool_call');assert.ok(call.id.startsWith('ctc_'));assert.equal(call.input,'*** Begin Patch\n*** End Patch');
 const history=planRequest({model:MODEL,tools,input:[{role:'user',content:'Fix the bug'},call,{type:'custom_tool_call_output',call_id:call.call_id,output:'Success'}]});
 assert.match(history.prompt,/custom_tool_call_output/);assert.match(history.prompt,/Success/);
 const events=responseEvents(responseFor('<client_tool_call>{"name":"apply_patch","arguments":{"input":"x"}}</client_tool_call>',plan.catalog));
 assert.ok(events.some(e=>e.type==='response.custom_tool_call_input.done'&&e.input==='x'));
 assert.ok(!events.some(e=>e.type==='response.function_call_arguments.done'));
 for(const text of ['<client_tool_call>{"name":"apply_patch","arguments":{}}</client_tool_call>','<client_tool_call>{"name":"apply_patch","arguments":{"input":1}}</client_tool_call>','<client_tool_call>{"name":"apply_patch","arguments":{"input":"x","extra":"y"}}</client_tool_call>'])assert.throws(()=>parseAnswer(text,plan.catalog));
 assert.equal(planRequest({model:MODEL,tools:[{type:'function',name:'read_file'}],input:'hi'}).catalog[0].type,'function');
});
test('candy verdict reads the conclusion, not any mention of 21; uncertain answers remain reviewable',()=>{
 assert.equal(candyVerdict('答案是 21 颗。').verdict,'pass');
 assert.equal(candyVerdict('21 不够。最少取出 29 颗。').verdict,'fail');
 assert.equal(candyVerdict('最终答案：\\boxed{21}').verdict,'pass');
 assert.equal(candyVerdict('我不确定，可能 21 也可能 29。').verdict,'review');
 assert.equal(candyVerdict('答案为 21','modified question').verdict,'review');
 assert.equal(candyVerdict('最少取出 \\(21\\) 颗。').verdict,'pass');
 assert.equal(candyVerdict('答案是21颗。若不允许选择形状，则答案是29颗。').verdict,'review');
});
test('candy history preserves wrong answers, does not create an HTML preview, and retries the same question',async t=>{
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'wishtoken-candy-')); const seen=[];
 const p=new Pelican(home,async body=>{seen.push(body);return {text:'21 不够。最少取出 29 颗。',duration_ms:1};});
 t.after(async()=>{await p.close();fs.rmSync(home,{recursive:true,force:true});});
 await p.listen(); const accounts=[{id:'acc-fixture',email:'fixture@example.test'}];
 p.start({account_ids:['acc-fixture'],benchmark:'candy',model:MODEL,effort:'medium',channel:'work',concurrency:1},accounts);await p.running;
 const b=p.snapshot()[0],i=b.items[0];assert.equal(i.status,'completed');assert.equal(i.verdict,'fail');assert.equal(i.preview,null);
 assert.equal(seen[0].prompt,CANDY_PROMPT);assert.equal(seen[0].expected_answer,undefined);assert.match(p.artifact(i.id).text,/29/);
 assert.equal((await fetch(`${p.origin}/${p.token}/${i.id}`)).status,404);
 const recovered=new Pelican(home,async()=>{});assert.equal(recovered.snapshot()[0].items[0].verdict,'fail');
});
test('worker auth, loopback endpoint and completed SSE are enforced',async t=>{
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'wishtoken-work-')); const w=new Work(home);
 t.after(async()=>{await w.close();fs.rmSync(home,{recursive:true,force:true});});await w.listen();
 for(const url of ['https://127.0.0.1:9222','http://example.test:9222','http://user:pass@127.0.0.1:9222','http://127.0.0.1:9222/path'])assert.throws(()=>endpoint(url));
 assert.equal((await fetch(w.url+'/responses',{method:'POST',body:'{}'})).status,401);
 w.execute=async()=>responseFor('fixture result',[]);
 const response=await fetch(w.url+'/responses',{method:'POST',headers:{authorization:'Bearer '+w.key},body:JSON.stringify({request:{model:MODEL,input:'fixture'}})});
 const text=await response.text();assert.match(text,/event: response.completed/);assert.match(text,/fixture result/);
 w.execute=async()=>{throw new Error('fixture refusal');};
 const failed=await fetch(w.url+'/responses',{method:'POST',headers:{authorization:'Bearer '+w.key},body:JSON.stringify({request:{model:MODEL,input:'fixture'}})});
 const failure=await failed.text();assert.match(failure,/event: response.failed/);assert.doesNotMatch(failure,/event: response.completed/);
});
