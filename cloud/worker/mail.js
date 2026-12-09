// Port of portal_mcp/mail/{eas,wbxml,tools}.py, MIT; no SMTP or mailbox sync/cache.
const MAIL = (()=>{
const HOST='https://ex.exmail.qq.com';
const PATH='/Microsoft-Server-ActiveSync';
const encoder=new TextEncoder(),decoder=new TextDecoder();
const MAX_ATTACHMENT=8*1024*1024,MAX_TOTAL=10*1024*1024,TTL=60*60*1000;
class MailError extends Error {constructor(code,uncertain=false){super(code);this.code=code;this.uncertain=uncertain;}}
const fail=code=>{throw new MailError(code);};
const pages={
  7:['FolderHierarchy',{7:'DisplayName',8:'ServerId',9:'ParentId',10:'Type',12:'Status',14:'Changes',15:'Add',16:'Delete',17:'Update',18:'SyncKey',22:'FolderSync',23:'Count'}],
  14:['Provision',{5:'Provision',6:'Policies',7:'Policy',8:'PolicyType',9:'PolicyKey',10:'Data',11:'Status',12:'RemoteWipe',13:'EASProvisionDoc'}],
  21:['ComposeMail',{5:'SendMail',6:'SmartForward',7:'SmartReply',8:'SaveInSentItems',9:'ReplaceMime',11:'Source',12:'FolderId',13:'ItemId',14:'LongId',15:'InstanceId',16:'Mime',17:'ClientId',18:'Status',19:'AccountId'}],
};
const node=(tag,value=null,children=[])=>({tag,value,children});
const find=(n,name)=>n?.children?.find(c=>c.tag.split(':')[1]===name||c.tag===name);
const text=(n,name)=>{const v=find(n,name)?.value;return v instanceof Uint8Array?decoder.decode(v):v??null;};
function concat(parts){const out=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let i=0;for(const p of parts){out.set(p,i);i+=p.length}return out;}
function mb(n){const bytes=[n&127];while(n>>>=7)bytes.unshift((n&127)|128);return Uint8Array.from(bytes);}
function encode(root){const parts=[Uint8Array.of(3,1,106,0)];let current=0;
  function walk(n){const [pageName,name]=n.tag.split(':');const pid=Number(Object.keys(pages).find(p=>pages[p][0]===pageName));const token=Number(Object.keys(pages[pid]?.[1]||{}).find(t=>pages[pid][1][t]===name));if(!token)fail('INVALID_WBXML_TAG');
    if(pid!==current){parts.push(Uint8Array.of(0,pid));current=pid;}
    const content=n.value!==null||n.children.length>0;parts.push(Uint8Array.of(token|(content?64:0)));
    if(n.value instanceof Uint8Array)parts.push(Uint8Array.of(195),mb(n.value.length),n.value);
    else if(n.value!==null)parts.push(Uint8Array.of(3),encoder.encode(String(n.value)),Uint8Array.of(0));
    for(const c of n.children)walk(c);if(content)parts.push(Uint8Array.of(1));
  }walk(root);return concat(parts);
}
function decode(input){const data=new Uint8Array(input);if(!data.length)return null;let i=1,current=0,root=null;const stack=[];
  const byte=()=>{if(i>=data.length)fail('INVALID_ACTIVESYNC_RESPONSE');return data[i++];};
  const number=()=>{let n=0;for(let k=0;k<5;k++){const b=byte();n=n*128+(b&127);if(!(b&128))return n;}fail('INVALID_ACTIVESYNC_RESPONSE');};
  number();if(number()!==106)fail('INVALID_ACTIVESYNC_RESPONSE');const table=number();i+=table;if(i>data.length)fail('INVALID_ACTIVESYNC_RESPONSE');
  while(i<data.length){const b=byte();if(b===0)current=byte();else if(b===1){if(!stack.length)fail('INVALID_ACTIVESYNC_RESPONSE');stack.pop();}
    else if(b===3||b===195){let v;if(b===3){const start=i;while(byte()!==0){}v=decoder.decode(data.subarray(start,i-1));}else{const len=number();if(i+len>data.length)fail('INVALID_ACTIVESYNC_RESPONSE');v=data.slice(i,i+len);i+=len;}if(!stack.length)fail('INVALID_ACTIVESYNC_RESPONSE');const parent=stack.at(-1);parent.value=typeof v==='string'&&typeof parent.value==='string'?parent.value+v:v;}
    else {if(b&128)fail('INVALID_ACTIVESYNC_RESPONSE');const p=pages[current];const n=node(`${p?.[0]||'P'+current}:${p?.[1]?.[b&63]||'T'+(b&63).toString(16)}`);if(stack.length)stack.at(-1).children.push(n);else if(root)fail('INVALID_ACTIVESYNC_RESPONSE');else root=n;if(b&64)stack.push(n);}
  }if(stack.length)fail('INVALID_ACTIVESYNC_RESPONSE');return root;
}
function base64(bytes){let s='';for(let i=0;i<bytes.length;i+=16384)s+=String.fromCharCode(...bytes.subarray(i,i+16384));return btoa(s);}
function unbase64(s){if(typeof s!=='string'||s.length>Math.ceil(MAX_ATTACHMENT/3)*4+8||! /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(s))fail('INVALID_ATTACHMENT_BASE64');try{return Uint8Array.from(atob(s),c=>c.charCodeAt(0));}catch{fail('INVALID_ATTACHMENT_BASE64');}}
async function hash(bytes){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');}
function line(s,max=1000){if(typeof s!=='string'||s.length>max||/[\r\n\0]/.test(s))fail('INVALID_MAIL_HEADER');return s;}
function addr(value){line(value,320);const match=value.trim().match(/^(?:([^<>]*)<([^<>]+)>|([^<>]+))$/);if(!match)fail('INVALID_MAIL_ADDRESS');const email=(match[2]||match[3]).trim();if(!/^[A-Za-z0-9.!#$%&'*+\/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?\.[A-Za-z]{2,}$/.test(email)||email.includes('..'))fail('INVALID_MAIL_ADDRESS');return {email,name:(match[1]||'').trim().replace(/^"|"$/g,'')};}
function addresses(value){if(value===undefined||value===null||value==='')return [];let items=Array.isArray(value)?value:typeof value==='string'?value.split(/[,;]/):null;if(!items||items.length>50||items.some(x=>typeof x!=='string'))fail('INVALID_MAIL_ADDRESS');return items.filter(x=>x.trim()).map(addr);}
function config(env){if(!env.EXMAIL_USER||!env.EXMAIL_PASSWORD)fail('MAIL_SECRETS_NOT_CONFIGURED');const sender=addr(env.EXMAIL_USER).email;
  const domain=sender.split('@')[1].toLowerCase();if(domain!=='bnbu.edu.cn'&&!domain.endsWith('.bnbu.edu.cn'))fail('SENDER_MUST_BE_REAL_BNBU_MAILBOX');
  return {sender,password:env.EXMAIL_PASSWORD};
}
function storage(env){if(!env.DB||!env.BUCKET)fail('MAIL_STORAGE_NOT_READY');}
function owner(uid){if(!uid||typeof uid!=='string')fail('SIGNED_IN_USER_REQUIRED');return uid;}
function headerWord(value){line(value,1000);if(/^[\x20-\x7e]*$/.test(value))return value;const out=[];let part='';for(const char of value){if(encoder.encode(part+char).length>36){out.push('=?UTF-8?B?'+base64(encoder.encode(part))+'?=');part='';}part+=char;}if(part)out.push('=?UTF-8?B?'+base64(encoder.encode(part))+'?=');return out.join('\r\n ');}
const addressHeader=a=>a.name?`${headerWord(a.name)} <${a.email}>`:a.email;
const wrapped64=bytes=>base64(bytes).match(/.{1,76}/g)?.join('\r\n')||'';
function filename(name){line(name,200);const result=name.replace(/[\\/:*?"<>|\x00-\x1f]/g,'_').replace(/^[ .]+|[ .]+$/g,'');if(!result)fail('INVALID_ATTACHMENT_NAME');return result;}
function mediaType(value){value=value||'application/octet-stream';if(!/^[A-Za-z0-9!#$&^_.+-]+\/[A-Za-z0-9!#$&^_.+-]+$/.test(value))fail('INVALID_ATTACHMENT_TYPE');return value;}
function replyContext(reply){if(!reply)return null;if(typeof reply!=='object'||Array.isArray(reply))fail('INVALID_REPLY_CONTEXT');
  const messageid=line(reply.message_id||'',500);if(!/^<[^<>\s]+@[^<>\s]+>$/.test(messageid))fail('ORIGINAL_MESSAGE_ID_REQUIRED');
  const refs=line(reply.references||'',3000).trim();if(refs&&!refs.split(/\s+/).every(x=>/^<[^<>\s]+@[^<>\s]+>$/.test(x)))fail('INVALID_REPLY_CONTEXT');
  return {message_id:messageid,references:refs,from:line(reply.from||'',500),reply_to:line(reply.reply_to||'',500),subject:line(reply.subject||'',1000),date:line(reply.date||'',100),body:typeof reply.body==='string'?reply.body.slice(0,30000):'',source_id:line(reply.source_id||'',300)};
}
function compose(sender,args,files){
  let to=addresses(args.to),cc=addresses(args.cc),bcc=addresses(args.bcc),subject=line(args.subject||'',1000),body=args.body??'';
  if(typeof body!=='string'||encoder.encode(body).length>200000)fail('INVALID_MAIL_BODY');
  const reply=replyContext(args.reply);
  if(reply){if(!to.length)to=addresses(reply.reply_to||reply.from);if(!/^\s*(re|回复|答复)\s*[:：]/i.test(subject))subject='Re: '+(subject||reply.subject);
    if(reply.body)body+='\n\nOn '+(reply.date||'(date unavailable)')+', '+reply.from+' wrote:\n'+reply.body.split(/\r?\n/).slice(0,200).map(l=>'> '+l).join('\n')+'\n';
  }
  if(!to.length)fail('NO_RECIPIENTS');if(to.length+cc.length+bcc.length>50)fail('TOO_MANY_RECIPIENTS');
  const msgid='<'+crypto.randomUUID()+'@'+sender.split('@')[1]+'>';const refs=reply?[reply.references,reply.message_id].filter(Boolean).join(' '):'';
  const headers=['From: '+sender,'To: '+to.map(addressHeader).join(',\r\n '),...(cc.length?['Cc: '+cc.map(addressHeader).join(',\r\n ')]:[]),...(bcc.length?['Bcc: '+bcc.map(addressHeader).join(',\r\n ')]:[]),'Subject: '+headerWord(subject),'Date: '+new Date().toUTCString(),'Message-ID: '+msgid,'MIME-Version: 1.0',...(reply?['In-Reply-To: '+reply.message_id,'References: '+refs]:[])];
  let mime;
  if(!files.length)mime=headers.concat(['Content-Type: text/plain; charset=utf-8','Content-Transfer-Encoding: base64','',''+wrapped64(encoder.encode(body)),'']).join('\r\n');
  else{const boundary='bnbu_'+crypto.randomUUID().replace(/-/g,'');const parts=['--'+boundary,'Content-Type: text/plain; charset=utf-8','Content-Transfer-Encoding: base64','',wrapped64(encoder.encode(body))];
    for(const f of files){const ascii=f.name.replace(/[^\x20-\x7e]/g,'_').replace(/["\\]/g,'_');const encoded=encodeURIComponent(f.name).replace(/[!'()*]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase());parts.push('--'+boundary,'Content-Type: '+f.content_type,'Content-Transfer-Encoding: base64',`Content-Disposition: attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`,'',wrapped64(f.bytes));}
    parts.push('--'+boundary+'--','');mime=headers.concat(['Content-Type: multipart/mixed; boundary="'+boundary+'"','',...parts]).join('\r\n');
  }
  return {mime:encoder.encode(mime),preview:{from:sender,to:to.map(a=>a.name?`${a.name} <${a.email}>`:a.email),cc:cc.map(a=>a.name?`${a.name} <${a.email}>`:a.email),bcc:bcc.map(a=>a.name?`${a.name} <${a.email}>`:a.email),subject,body,
    attachments:files.map(f=>({id:f.id,name:f.name,bytes:f.bytes.length,sha256:f.sha256})),threading:{in_reply_to:reply?.message_id||'',references:refs},source_message_id:reply?.source_id||null,message_id:msgid,save_in_sent:true}};
}
class Eas {
  constructor(env,fetcher=fetch){this.env=env;const c=config(env);this.sender=c.sender;this.password=c.password;this.fetcher=(...a)=>fetcher(...a);this.policy='0';this.device='';}
  async init(){this.device='bc'+(await hash(encoder.encode(this.sender.toLowerCase()+'\n'+HOST))).slice(0,24);if(this.env.DB){const r=await this.env.DB.prepare('SELECT policy_key FROM mail_account_state WHERE id=?').bind(this.device).first();if(r)this.policy=r.policy_key;}return this;}
  async request(method,cmd=null,body=null,version='14.0',type='application/vnd.ms-sync.wbxml',extra={}){
    const url=new URL(HOST+PATH);if(cmd){url.search=new URLSearchParams({Cmd:cmd,User:this.sender,DeviceId:this.device,DeviceType:'ExmailMCP',...extra}).toString();}
    let r;try{r=await this.fetcher(url.href,{method,redirect:'manual',signal:AbortSignal.timeout(60000),headers:{Authorization:'Basic '+base64(encoder.encode(this.sender+':'+this.password)),'MS-ASProtocolVersion':version,'X-MS-PolicyKey':this.policy,'Content-Type':type,'User-Agent':'BNBU-Campus/1.1'},...(body!==null?{body}:{})});}catch{throw new MailError('ACTIVESYNC_NETWORK_FAILURE',cmd==='SendMail');}
    return r;
  }
  async post(cmd,root,options={}){
    if(!['FolderSync','Provision','SendMail'].includes(cmd))fail('ACTIVESYNC_COMMAND_BLOCKED');
    let r=await this.request('POST',cmd,options.raw??encode(root),options.version||'14.0',options.type,options.extra);
    if(r.status===449&&!options.provisioned){await r.body?.cancel();await this.provision();return this.post(cmd,root,{...options,provisioned:true});}
    if(r.status===401){await r.body?.cancel();fail('MAIL_AUTH_REJECTED');}
    if(r.status!==200){await r.body?.cancel();const e=new MailError('ACTIVESYNC_HTTP_'+r.status,r.status>=500&&cmd==='SendMail');e.httpStatus=r.status;throw e;}
    const bytes=await r.arrayBuffer();try{return decode(bytes);}catch{throw new MailError('INVALID_ACTIVESYNC_RESPONSE',cmd==='SendMail');}
  }
  async provision(){
    const policy=children=>node('Provision:Provision',null,[node('Provision:Policies',null,[node('Provision:Policy',null,children)])]);
    const ptype=node('Provision:PolicyType','MS-EAS-Provisioning-WBXML');
    const first=await this.post('Provision',policy([ptype]),{provisioned:true});if(find(first,'RemoteWipe'))fail('MAIL_REMOTE_WIPE_POLICY_REFUSED');
    const key=text(find(find(first,'Policies'),'Policy'),'PolicyKey');if(!key)fail('MAIL_PROVISION_FAILED');
    const second=await this.post('Provision',policy([ptype,node('Provision:PolicyKey',key),node('Provision:Status','1')]),{provisioned:true});
    if(find(second,'RemoteWipe'))fail('MAIL_REMOTE_WIPE_POLICY_REFUSED');this.policy=text(find(find(second,'Policies'),'Policy'),'PolicyKey');if(!this.policy)fail('MAIL_PROVISION_FAILED');
    if(this.env.DB)await this.env.DB.prepare('INSERT INTO mail_account_state(id,policy_key,updated_at) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET policy_key=excluded.policy_key,updated_at=excluded.updated_at').bind(this.device,this.policy,Date.now()).run();
  }
  async authenticate(){
    const options=await this.request('OPTIONS');if(options.status!==200){await options.body?.cancel();fail(options.status===401?'MAIL_AUTH_REJECTED':'ACTIVESYNC_OPTIONS_'+options.status);}
    const versions=options.headers.get('MS-ASProtocolVersions')||'',commands=options.headers.get('MS-ASProtocolCommands')||'';await options.body?.cancel();
    const result=await this.post('FolderSync',node('FolderHierarchy:FolderSync',null,[node('FolderHierarchy:SyncKey','0')]));
    if(text(result,'Status')!=='1')fail('MAIL_FOLDER_ACCESS_FAILED');const folders=find(result,'Changes')?.children||[];
    const sent=folders.find(f=>text(f,'Type')==='5');if(!sent)fail('SENT_FOLDER_NOT_AVAILABLE');
    return {authenticated:true,from:this.sender,host:HOST,protocol:'ActiveSync 14.0',supported_versions:versions||null,sendmail_advertised:commands?commands.split(',').map(s=>s.trim()).includes('SendMail'):null,sent_folder_verified:true,mailbox_cache:false,receiving_provider:'Gmail'};
  }
  async send(mime,clientid){
    const root=node('ComposeMail:SendMail',null,[node('ComposeMail:ClientId',clientid),node('ComposeMail:SaveInSentItems'),node('ComposeMail:Mime',mime)]);
    let result;try{result=await this.post('SendMail',root);}catch(e){if(e.httpStatus!==400)throw e;result=await this.post('SendMail',null,{raw:mime,type:'message/rfc822',version:'12.1',extra:{SaveInSent:'T'}});}
    const status=text(result,'Status');if(result&&status!=='1')fail('MAIL_SEND_REJECTED');
    return {accepted:true,save_in_sent_requested:true,delivery_verified:false};
  }
}
async function cleanup(env){
  const rows=await env.DB.prepare("SELECT id,mime_key AS object_key,'draft' AS kind FROM mail_drafts WHERE expires_at<? AND state NOT IN ('sending','unknown') UNION ALL SELECT id,object_key,'attachment' AS kind FROM mail_attachments WHERE expires_at<? LIMIT 50").bind(Date.now(),Date.now()).all();
  for(const r of rows.results||[]){await env.BUCKET.delete(r.object_key);await env.DB.prepare(r.kind==='draft'?'DELETE FROM mail_drafts WHERE id=?':'DELETE FROM mail_attachments WHERE id=?').bind(r.id).run();}
}
async function upload(env,uid,args){storage(env);owner(uid);await cleanup(env);const name=filename(args.filename),type=mediaType(args.content_type),bytes=unbase64(args.content_base64);if(bytes.length>MAX_ATTACHMENT)fail('ATTACHMENT_SIZE_LIMIT');
  const id=crypto.randomUUID(),key='mail/attachments/'+id,sha256=await hash(bytes),expires=Date.now()+TTL;
  await env.BUCKET.put(key,bytes,{httpMetadata:{contentType:type}});
  await env.DB.prepare('INSERT INTO mail_attachments(id,owner,name,content_type,size,object_key,sha256,expires_at,created_at) VALUES(?,?,?,?,?,?,?,?,?)').bind(id,uid,name,type,bytes.length,key,sha256,expires,Date.now()).run();
  return {attachment_id:id,name,content_type:type,bytes:bytes.length,sha256,expires_at:new Date(expires).toISOString()};
}
async function preview(env,uid,args){storage(env);owner(uid);await cleanup(env);const {sender}=config(env);const ids=args.attachments??[];if(!Array.isArray(ids)||ids.length>10||new Set(ids).size!==ids.length)fail('INVALID_ATTACHMENTS');const files=[];let size=0;
  for(const id of ids){if(typeof id!=='string')fail('INVALID_ATTACHMENTS');const f=await env.DB.prepare('SELECT * FROM mail_attachments WHERE id=? AND owner=?').bind(id,uid).first();if(!f||f.expires_at<Date.now())fail('ATTACHMENT_NOT_FOUND_OR_EXPIRED');const object=await env.BUCKET.get(f.object_key);if(!object)fail('ATTACHMENT_NOT_FOUND_OR_EXPIRED');const bytes=new Uint8Array(await object.arrayBuffer());if(await hash(bytes)!==f.sha256)fail('ATTACHMENT_INTEGRITY_FAILED');size+=bytes.length;if(size>MAX_TOTAL)fail('TOTAL_ATTACHMENT_SIZE_LIMIT');files.push({id,name:f.name,content_type:f.content_type,bytes,sha256:f.sha256});}
  const message=compose(sender,args,files),id=crypto.randomUUID(),key='mail/drafts/'+id,expires=Date.now()+TTL,mimehash=await hash(message.mime);
  await env.BUCKET.put(key,message.mime,{httpMetadata:{contentType:'message/rfc822'}});
  await env.DB.prepare('INSERT INTO mail_drafts(id,owner,sender,mime_key,mime_hash,preview_json,state,expires_at,created_at) VALUES(?,?,?,?,?,?,?,?,?)').bind(id,uid,sender,key,mimehash,JSON.stringify(message.preview),'preview',expires,Date.now()).run();
  return {sent:false,confirm_required:true,draft_id:id,expires_at:new Date(expires).toISOString(),preview:message.preview,note:'Show the full preview. Only after explicit approval in this chat call mail_send with this draft_id and confirm=true. No fixed confirmation phrase is required. Changes require a new preview.'};
}
async function sendDraft(env,uid,args){storage(env);owner(uid);if(args.confirm!==true)fail('EXPLICIT_CONFIRMATION_REQUIRED');if(typeof args.draft_id!=='string'||Object.keys(args).some(k=>!['draft_id','confirm'].includes(k)))fail('SEND_REQUIRES_UNCHANGED_PREVIEW');
  let draft=await env.DB.prepare('SELECT * FROM mail_drafts WHERE id=? AND owner=?').bind(args.draft_id,uid).first();if(!draft)fail('DRAFT_NOT_FOUND');
  if(draft.state==='sent')return {...JSON.parse(draft.result_json),already_sent:true};if(draft.expires_at<Date.now())fail('DRAFT_EXPIRED');if(draft.state!=='preview')fail(draft.state==='unknown'?'SEND_OUTCOME_UNKNOWN_DO_NOT_RESEND':'DRAFT_ALREADY_USED');
  const {sender}=config(env);if(sender.toLowerCase()!==draft.sender.toLowerCase())fail('SENDER_CHANGED_CREATE_NEW_PREVIEW');
  const object=await env.BUCKET.get(draft.mime_key);if(!object)fail('DRAFT_CONTENT_UNAVAILABLE');const mime=new Uint8Array(await object.arrayBuffer());if(await hash(mime)!==draft.mime_hash)fail('DRAFT_INTEGRITY_FAILED');
  const eas=await new Eas(env).init();
  draft=await env.DB.prepare("UPDATE mail_drafts SET state='sending' WHERE id=? AND owner=? AND state='preview' RETURNING *").bind(args.draft_id,uid).first();if(!draft)fail('DRAFT_ALREADY_USED');
  try{const result=await eas.send(mime,'bc'+draft.id.replace(/-/g,''));const receipt={sent:true,draft_id:draft.id,from:sender,message_id:JSON.parse(draft.preview_json).message_id,...result,sent_at:new Date().toISOString()};
    await env.DB.prepare("UPDATE mail_drafts SET state='sent',sent_at=?,result_json=? WHERE id=?").bind(Date.now(),JSON.stringify(receipt),draft.id).run();return receipt;
  }catch(e){await env.DB.prepare('UPDATE mail_drafts SET state=?,result_json=? WHERE id=?').bind(!(e instanceof MailError)||e.uncertain?'unknown':'failed',JSON.stringify({error:e instanceof MailError?e.code:'MAIL_SEND_OUTCOME_UNKNOWN'}),draft.id).run();throw e;}
}
async function run(env,uid,name,args){
  if(name==='mail_status'){
    if(args.draft_id){storage(env);owner(uid);if(args.authenticate)fail('INVALID_MAIL_STATUS_ARGUMENTS');const d=await env.DB.prepare('SELECT * FROM mail_drafts WHERE id=? AND owner=?').bind(args.draft_id,uid).first();if(!d)fail('DRAFT_NOT_FOUND');return {draft_id:d.id,state:d.state,sent:d.state==='sent'?true:['preview','failed'].includes(d.state)?false:null,expires_at:new Date(d.expires_at).toISOString(),result:d.result_json?JSON.parse(d.result_json):null};}
    if(args.authenticate!==undefined&&typeof args.authenticate!=='boolean')fail('INVALID_MAIL_STATUS_ARGUMENTS');
    const configured=!!env.EXMAIL_USER&&!!env.EXMAIL_PASSWORD;
    if(args.authenticate===true)return (await new Eas(env).init()).authenticate();
    return {configured,storage_ready:!!env.DB&&!!env.BUCKET,host:HOST,receive_provider:'Gmail',mailbox_cache:false,confirmation:'Explicit approval of the exact preview in chat; no fixed SEND phrase.'};
  }
  if(name==='mail_upload_attachment')return upload(env,uid,args);
  if(name==='mail_send'){
    if(args.confirm!==undefined&&typeof args.confirm!=='boolean')fail('CONFIRM_MUST_BE_BOOLEAN');
    if(args.confirm===true)return sendDraft(env,uid,args);if(args.draft_id)fail('CREATE_NEW_PREVIEW_TO_CHANGE_DRAFT');return preview(env,uid,args);
  }
  fail('UNKNOWN_MAIL_TOOL');
}
return {run,Eas,encode,decode,node,find,text,compose,hash,cleanup,MailError,HOST,PATH,upload,preview,sendDraft};
})();
