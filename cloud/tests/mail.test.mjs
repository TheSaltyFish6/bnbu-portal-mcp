import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {MAIL,TOOLS} from '../dist/server/index.js';
const USER='owner-fixture',SENDER='fixture@mail.bnbu.edu.cn';
const envFactory=()=>{
  const db=new DatabaseSync(':memory:');for(const f of readdirSync(new URL('../drizzle/',import.meta.url)).filter(n=>n.endsWith('.sql')))db.exec(readFileSync(new URL('../drizzle/'+f,import.meta.url),'utf8'));
  const objects=new Map();
  class Statement{
    constructor(sql){this.sql=sql;this.values=[];}
    bind(...v){this.values=v;return this;}
    async first(){return db.prepare(this.sql).get(...this.values)||null;}
    async all(){return {results:db.prepare(this.sql).all(...this.values)};}
    async run(){return db.prepare(this.sql).run(...this.values);}
  }
  return {EXMAIL_USER:SENDER,EXMAIL_PASSWORD:'fixture-password-not-a-real-secret',DB:{prepare:s=>new Statement(s),batch:async s=>Promise.all(s.map(x=>x.run()))},BUCKET:{put:async(k,b)=>objects.set(k,new Uint8Array(b)),get:async k=>objects.has(k)?{arrayBuffer:async()=>objects.get(k).slice().buffer}:null,delete:async k=>objects.delete(k)},db,objects};
};
const args={to:'recipient@example.com',subject:'测试 Subject',body:'正文 hello'};
test('mail action annotations distinguish send from readonly campus access',()=>{
  assert.equal(TOOLS.find(t=>t.name==='mail_send').annotations.readOnlyHint,false);
  assert.equal(TOOLS.find(t=>t.name==='mail_status').annotations.readOnlyHint,true);
  assert.match(TOOLS.find(t=>t.name==='mail_send').description,/explicit approval/);
});
test('ported WBXML codec preserves opaque MIME and SaveInSentItems',()=>{
  const mime=Uint8Array.from([0,255,13,10,97]);
  const bytes=MAIL.encode(MAIL.node('ComposeMail:SendMail',null,[MAIL.node('ComposeMail:ClientId','stable-id'),MAIL.node('ComposeMail:SaveInSentItems'),MAIL.node('ComposeMail:Mime',mime)]));
  assert.deepEqual(Array.from(bytes.slice(0,7)),[3,1,106,0,0,21,69]);
  const n=MAIL.decode(bytes);assert.equal(MAIL.text(n,'ClientId'),'stable-id');assert.ok(MAIL.find(n,'SaveInSentItems'));assert.deepEqual(MAIL.find(n,'Mime').value,mime);
  assert.throws(()=>MAIL.decode(bytes.slice(0,-1)),/INVALID_ACTIVESYNC_RESPONSE/);
});
test('MIME reply, CC and binary attachment preserve sender/thread headers',()=>{
  const m=MAIL.compose(SENDER,{...args,cc:['Teacher <teacher@example.com>'],bcc:'hidden@example.com',reply:{message_id:'<original@example.com>',references:'<older@example.com>',from:'sender@example.com',date:'2026-12-07',body:'original\ntext'}},[{id:'file1',name:'附件.txt',content_type:'text/plain',bytes:new TextEncoder().encode('attachment body'),sha256:'fixture'}]);
  const mime=new TextDecoder().decode(m.mime);
  assert.match(mime,/From: fixture@mail\.bnbu\.edu\.cn/);assert.match(mime,/In-Reply-To: <original@example.com>/);
  assert.match(mime,/References: <older@example.com> <original@example.com>/);assert.match(mime,/Cc: Teacher <teacher@example.com>/);
  assert.match(mime,/Content-Disposition: attachment/);assert.match(mime,/filename\*=UTF-8''/);assert.match(mime,/YXR0YWNobWVudCBib2R5/);
  assert.equal(m.preview.subject,'Re: 测试 Subject');assert.match(m.preview.body,/> original/);assert.equal(m.preview.save_in_sent,true);
});
test('header injection is blocked before drafting',()=>{
  assert.throws(()=>MAIL.compose(SENDER,{...args,subject:'Hi\r\nBcc: injected@example.com'},[]),/INVALID_MAIL_HEADER/);
  assert.throws(()=>MAIL.compose(SENDER,{...args,to:'person@example.com\r\nBcc: x@y.com'},[]),/INVALID_MAIL_HEADER/);
  assert.throws(()=>MAIL.compose(SENDER,{...args,reply:{message_id:'gmail-internal-id'}},[]),/ORIGINAL_MESSAGE_ID_REQUIRED/);
});
test('preview stages an immutable MIME message without any external request',async()=>{
  const env=envFactory();const original=globalThis.fetch;globalThis.fetch=()=>assert.fail('preview must not contact mail server');
  try{const result=await MAIL.run(env,USER,'mail_send',args);assert.equal(result.sent,false);assert.equal(result.confirm_required,true);assert.equal(result.preview.from,SENDER);assert.equal(env.db.prepare('SELECT state FROM mail_drafts').get().state,'preview');assert.equal(env.objects.size,1);}finally{globalThis.fetch=original;}
});
test('sender is restricted to the server-configured BNBU account',async()=>{
  const env=envFactory();env.EXMAIL_USER='fake@gmail.com';await assert.rejects(MAIL.run(env,USER,'mail_send',args),/SENDER_MUST_BE_REAL_BNBU_MAILBOX/);
  await assert.rejects(MAIL.run(env,null,'mail_send',args),/SIGNED_IN_USER_REQUIRED/);
});
test('confirmation is boolean and cannot replace approved fields or owner',async()=>{
  const env=envFactory(),p=await MAIL.run(env,USER,'mail_send',args);
  await assert.rejects(MAIL.run(env,USER,'mail_send',{draft_id:p.draft_id,confirm:'true'}),/CONFIRM_MUST_BE_BOOLEAN/);
  await assert.rejects(MAIL.run(env,USER,'mail_send',{draft_id:p.draft_id,confirm:true,body:'changed'}),/SEND_REQUIRES_UNCHANGED_PREVIEW/);
  await assert.rejects(MAIL.run(env,'different-user','mail_send',{draft_id:p.draft_id,confirm:true}),/DRAFT_NOT_FOUND/);
});
test('confirmed send is deduplicated and requests a server Sent copy',async()=>{
  const env=envFactory(),p=await MAIL.run(env,USER,'mail_send',args);let calls=0;const original=globalThis.fetch;
  globalThis.fetch=async(url,init)=>{calls++;const u=new URL(url);assert.equal(u.origin,'https://ex.exmail.qq.com');assert.equal(u.searchParams.get('Cmd'),'SendMail');assert.equal(init.redirect,'manual');assert.equal(init.headers['MS-ASProtocolVersion'],'14.0');const body=MAIL.decode(init.body);assert.ok(MAIL.find(body,'SaveInSentItems'));assert.equal(MAIL.text(body,'ClientId'),'bc'+p.draft_id.replace(/-/g,''));return new Response(null,{status:200});};
  try{const a=await MAIL.run(env,USER,'mail_send',{draft_id:p.draft_id,confirm:true}),b=await MAIL.run(env,USER,'mail_send',{draft_id:p.draft_id,confirm:true});assert.equal(a.sent,true);assert.equal(b.already_sent,true);assert.equal(calls,1);}finally{globalThis.fetch=original;}
});
test('simultaneous confirmations acquire only one send claim',async()=>{
  const env=envFactory(),p=await MAIL.run(env,USER,'mail_send',args);let calls=0;const original=globalThis.fetch;
  globalThis.fetch=async()=>{calls++;return new Response(null,{status:200});};
  try{const results=await Promise.allSettled([MAIL.run(env,USER,'mail_send',{draft_id:p.draft_id,confirm:true}),MAIL.run(env,USER,'mail_send',{draft_id:p.draft_id,confirm:true})]);assert.equal(calls,1);assert.equal(results.filter(r=>r.status==='fulfilled').length,1);}finally{globalThis.fetch=original;}
});
test('network ambiguity blocks retry instead of risking duplicate delivery',async()=>{
  const env=envFactory(),p=await MAIL.run(env,USER,'mail_send',args);let calls=0;const original=globalThis.fetch;
  globalThis.fetch=async()=>{calls++;throw new Error(env.EXMAIL_PASSWORD)};
  try{await assert.rejects(MAIL.run(env,USER,'mail_send',{draft_id:p.draft_id,confirm:true}),/ACTIVESYNC_NETWORK_FAILURE/);assert.equal(env.db.prepare('SELECT state FROM mail_drafts').get().state,'unknown');await assert.rejects(MAIL.run(env,USER,'mail_send',{draft_id:p.draft_id,confirm:true}),/SEND_OUTCOME_UNKNOWN_DO_NOT_RESEND/);assert.equal(calls,1);}finally{globalThis.fetch=original;}
});
test('authentication checks folders only and never submits mail',async()=>{
  const env=envFactory(),calls=[];const eas=await new MAIL.Eas(env,async(url,init)=>{const cmd=new URL(url).searchParams.get('Cmd');calls.push([init.method,cmd]);if(init.method==='OPTIONS')return new Response(null,{status:200,headers:{'MS-ASProtocolVersions':'12.1,14.0','MS-ASProtocolCommands':'FolderSync,SendMail'}});return new Response(MAIL.encode(MAIL.node('FolderHierarchy:FolderSync',null,[MAIL.node('FolderHierarchy:Status','1'),MAIL.node('FolderHierarchy:Changes',null,[MAIL.node('FolderHierarchy:Add',null,[MAIL.node('FolderHierarchy:Type','5'),MAIL.node('FolderHierarchy:ServerId','sent-id')])])])));}).init();
  const result=await eas.authenticate();assert.equal(result.authenticated,true);assert.equal(result.sent_folder_verified,true);assert.equal(result.mailbox_cache,false);assert.deepEqual(calls,[['OPTIONS',null],['POST','FolderSync']]);
});
test('attachment staging validates owner, snapshots bytes and detects tampering',async()=>{
  const env=envFactory(),file=await MAIL.run(env,USER,'mail_upload_attachment',{filename:'证明.txt',content_type:'text/plain',content_base64:'aGVsbG8='});
  const p=await MAIL.run(env,USER,'mail_send',{...args,attachments:[file.attachment_id]});assert.equal(p.preview.attachments[0].bytes,5);
  await assert.rejects(MAIL.run(env,'other','mail_send',{...args,attachments:[file.attachment_id]}),/ATTACHMENT_NOT_FOUND/);
  const f=env.db.prepare('SELECT object_key FROM mail_attachments').get();env.objects.set(f.object_key,new TextEncoder().encode('changed'));
  await assert.rejects(MAIL.run(env,USER,'mail_send',{...args,attachments:[file.attachment_id]}),/ATTACHMENT_INTEGRITY_FAILED/);
});
test('14.0 HTTP 400 fallback preserves the original 12.1 SaveInSent option',async()=>{
  const env=envFactory(),calls=[];const mime=new TextEncoder().encode('test MIME');const eas=await new MAIL.Eas(env,async(url,init)=>{calls.push([new URL(url),init]);return new Response(null,{status:calls.length===1?400:200});}).init();
  assert.equal((await eas.send(mime,'stable-client')).accepted,true);assert.equal(calls.length,2);assert.equal(calls[1][0].searchParams.get('SaveInSent'),'T');assert.equal(calls[1][1].headers['MS-ASProtocolVersion'],'12.1');assert.deepEqual(calls[1][1].body,mime);
});
