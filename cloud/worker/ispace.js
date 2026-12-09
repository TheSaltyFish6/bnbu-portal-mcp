// Moodle web transport adapted from genshinkleenahida/bnbu-portal-mcp v0.2.1,
// commit 1e844531c3be720b87efb7a544f6784b3b4f87c9 (MIT). No campus write APIs.
const MOODLE_ORIGIN='https://ispace.bnbu.edu.cn';
class MoodleError extends Error {constructor(code){super(code);this.code=code;}}
const te=new TextEncoder(),td=new TextDecoder();
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const sessions=new Map();
function attributes(s){const a={};for(const m of s.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g))a[m[1].toLowerCase()]=unescapeHTML(m[2]??m[3]??m[4]);return a;}
function unescapeHTML(s=''){return String(s).replace(/&(amp|quot|apos|lt|gt|nbsp);/g,(_,k)=>({amp:'&',quot:'"',apos:"'",lt:'<',gt:'>',nbsp:' '})[k]).replace(/&#(x[\da-f]+|\d+);/gi,(_,n)=>String.fromCodePoint(n[0].toLowerCase()==='x'?parseInt(n.slice(1),16):+n));}
function sesskey(html){return html.match(/["']sesskey["']\s*:\s*["']([^"']+)/)?.[1]??[...html.matchAll(/<input\b([^>]*)>/gi)].map(m=>attributes(m[1])).find(a=>a.name==='sesskey')?.value;}
function loginPage(html,url=''){return /\/login\/|\/auth\/cas\//.test(new URL(url||MOODLE_ORIGIN).pathname)||/\bnotloggedin\b|id=["']loginform["']|name=["']logintoken["']/.test(html);}
function manualAuth(html){return /(?:class|id)=["'][^"']*(?:g-recaptcha|h-captcha)|name=["'](?:otp|totp|verificationcode|captcha)["']|data-sitekey=|multi.factor authentication|two.factor authentication/i.test(html);}
function textOnly(html=''){return unescapeHTML(html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi,'').replace(/<\/?(?:p|div|li|br|tr|h\d)\b[^>]*>/gi,'\n').replace(/<[^>]+>/g,'')).replace(/[^\S\n]+/g,' ').replace(/\n\s*/g,'\n').trim();}
function blocks(html,tag,predicate){
  const tokens=[...html.matchAll(new RegExp('<(/?)'+tag+'\\b([^>]*)>','gi'))],out=[],stack=[];
  for(const m of tokens){if(!m[1])stack.push({start:m.index,inner:m.index+m[0].length,a:attributes(m[2])});else if(stack.length){const open=stack.pop();if(predicate(open.a))out.push({attrs:open.a,inner:html.slice(open.inner,m.index),outer:html.slice(open.start,m.index+m[0].length)});}}
  return out;
}
function safeCode(e){return e instanceof MoodleError?e.code:'ISPACE_PARSE_FAILED';}
const b64=buf=>btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
async function digest(s){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',te.encode(s))),x=>x.toString(16).padStart(2,'0')).join('');}
class WebSession {
  constructor(env,fetcher=fetch,{isolated=false,freshMemory=false,clock=()=>Date.now(),sleep=wait}={}){this.env=env;this.fetcher=(...a)=>fetcher(...a);this.db=isolated?null:env.DB;this.isolated=isolated;this.freshMemory=freshMemory;this.clock=clock;this.sleep=sleep;this.local=null;this.metrics={logins:0,reuses:0,reauthentications:0,restored:0,ajax_fallbacks:0,storage_reads:0,storage_writes:0};}
  state(){return this.statePromise??=this.createState();}
  async createState(){
    if(this.local)return this.local;
    if(!this.env.ISPACE_USERNAME||!this.env.ISPACE_PASSWORD)throw new MoodleError('ISPACE_WEB_CREDENTIALS_MISSING');
    const identity=await digest('bnbu-moodle-v19\0'+this.env.ISPACE_USERNAME+'\0'+this.env.ISPACE_PASSWORD);
    const key=await crypto.subtle.importKey('raw',await crypto.subtle.digest('SHA-256',te.encode('bnbu-moodle-session-encryption-v19\0'+this.env.ISPACE_USERNAME+'\0'+this.env.ISPACE_PASSWORD)),{name:'AES-GCM'},false,['encrypt','decrypt']);
    if(!this.isolated&&!this.freshMemory&&sessions.has(identity)){this.local=sessions.get(identity);return this.local;}
    const s={identity,key,cookies:[],sesskey:null,uid:null,username:null,generation:0,promise:null,cooldown:0,failures:0,loaded:false,storageError:false};
    this.local=s;if(!this.isolated&&!this.freshMemory){if(sessions.size>4)sessions.delete(sessions.keys().next().value);sessions.set(identity,s);}return s;
  }
  async storage(s){if(!this.db)return;try{await this.db.prepare('CREATE TABLE IF NOT EXISTS ispace_sessions (id TEXT PRIMARY KEY, payload TEXT, lease_owner TEXT, lease_until INTEGER NOT NULL DEFAULT 0, cooldown_until INTEGER NOT NULL DEFAULT 0, failures INTEGER NOT NULL DEFAULT 0)').run();}catch{throw new MoodleError('ISPACE_SESSION_STORAGE_FAILURE');}}
  async load(s){
    if(s.loaded)return;s.loaded=true;await this.storage(s);if(!this.db)return;
    let row;try{row=await this.db.prepare('SELECT * FROM ispace_sessions WHERE id=?').bind(s.identity).first();this.metrics.storage_reads++;}catch{throw new MoodleError('ISPACE_SESSION_STORAGE_FAILURE');}
    if(!row)return;s.payload=row.payload;s.cooldown=row.cooldown_until;s.failures=row.failures;
    if(row.payload)try{const p=JSON.parse(row.payload),plain=JSON.parse(td.decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:unb64(p.iv)},s.key,unb64(p.cipher))));if(plain.username!==this.env.ISPACE_USERNAME)throw 0;Object.assign(s,plain);}catch{s.cookies=[];s.sesskey=null;}
  }
  async save(s,owner){
    if(!this.db)return;
    const iv=crypto.getRandomValues(new Uint8Array(12));
    const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv},s.key,te.encode(JSON.stringify({cookies:s.cookies,sesskey:s.sesskey,uid:s.uid,username:s.username,generation:s.generation})));
    try{const r=await this.db.prepare('UPDATE ispace_sessions SET payload=?, lease_owner=NULL, lease_until=0, cooldown_until=0, failures=0 WHERE id=? AND lease_owner=?').bind(JSON.stringify({iv:b64(iv),cipher:b64(cipher)}),s.identity,owner).run();if(!r.meta?.changes)throw 0;s.payload=JSON.stringify({iv:b64(iv),cipher:b64(cipher)});this.metrics.storage_writes++;}catch{throw new MoodleError('ISPACE_SESSION_STORAGE_FAILURE');}
  }
  cookie(s,url){const u=new URL(url);return s.cookies.filter(c=>c.expires>this.clock()&&(u.pathname===c.path||u.pathname.startsWith(c.path.endsWith('/')?c.path:c.path+'/'))).map(c=>c.name+'='+c.value).join('; ');}
  remember(s,headers,url){
    const u=new URL(url),lines=headers.getSetCookie?.()??(headers.get('set-cookie')??'').split(/,(?=\s*[^;,=\s]+=)/);
    for(const line of lines){const parts=line.split(';'),eq=parts[0].indexOf('=');if(eq<1)continue;const c={name:parts[0].slice(0,eq).trim(),value:parts[0].slice(eq+1).trim(),path:u.pathname.slice(0,u.pathname.lastIndexOf('/')+1)||'/',expires:this.clock()+7*86400000};let domain=u.hostname,age=null;
      for(const part of parts.slice(1)){const [k,...vals]=part.trim().split('='),v=vals.join('=');switch(k.toLowerCase()){case 'domain':domain=v.replace(/^\./,'').toLowerCase();break;case 'path':c.path=v;break;case 'max-age':age=Number(v);break;case 'expires':if(Number.isFinite(Date.parse(v)))c.expires=Date.parse(v);}}
      if(age!==null)c.expires=this.clock()+age*1000;
      if(domain!==u.hostname&&domain!=='bnbu.edu.cn')continue;
      s.cookies=s.cookies.filter(x=>x.name!==c.name||x.path!==c.path);if(c.value&&c.expires>this.clock())s.cookies.push(c);
    }
  }
  async raw(path,init={}){
    const s=await this.state();let u=new URL(path,MOODLE_ORIGIN),method=init.method??'GET',body=init.body,headers=new Headers(init.headers);
    for(let hop=0;hop<10;hop++){
      if(u.origin!==MOODLE_ORIGIN||u.username||u.password)throw new MoodleError('ISPACE_REDIRECT_BLOCKED');
      const h=new Headers(headers),cookie=this.cookie(s,u);if(cookie)h.set('Cookie',cookie);
      let r;try{r=await this.fetcher(u.href,{...init,method,body,headers:h,redirect:'manual',signal:AbortSignal.timeout(20000)});}catch(e){throw new MoodleError(e?.name==='TimeoutError'||e?.name==='AbortError'?'ISPACE_NETWORK_TIMEOUT':'ISPACE_NETWORK_FAILURE');}
      this.remember(s,r.headers,u.href);const location=r.headers.get('location');
      if([301,302,303,307,308].includes(r.status)&&location){await r.body?.cancel();const next=new URL(location,u);if(next.origin!==MOODLE_ORIGIN)throw new MoodleError(/sso\.bnbu\.edu\.cn/.test(next.hostname)?'ISPACE_MANUAL_AUTH_REQUIRED':'ISPACE_REDIRECT_BLOCKED');if(r.status===303||[301,302].includes(r.status)&&method==='POST'){method='GET';body=undefined;headers.delete('Content-Type');}u=next;continue;}
      if(r.status>=500){await r.body?.cancel();throw new MoodleError('ISPACE_UPSTREAM_FAILURE');}
      if(r.status===401){await r.body?.cancel();throw new MoodleError('ISPACE_SESSION_EXPIRED');}
      if(r.status===403){await r.body?.cancel();throw new MoodleError('ISPACE_MODULE_ACCESS_DENIED');}
      if(!r.ok){await r.body?.cancel();throw new MoodleError('ISPACE_HTTP_FAILURE');}
      const html=await r.text();if(html.length>6000000)throw new MoodleError('ISPACE_RESPONSE_TOO_LARGE');return {html,url:u.href,contentType:r.headers.get('content-type')??''};
    }throw new MoodleError('ISPACE_REDIRECT_LIMIT');
  }
  async login(s){
    const page=await this.raw('/login/index.php');
    if(manualAuth(page.html))throw new MoodleError('ISPACE_MANUAL_AUTH_REQUIRED');
    const form=[...page.html.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)].find(m=>[...m[2].matchAll(/<input\b([^>]*)>/gi)].some(x=>attributes(x[1]).name==='password'));
    if(!form)throw new MoodleError('ISPACE_LOGIN_FORM_CHANGED');
    const action=new URL(attributes(form[1]).action??'/login/index.php',page.url);
    if(action.origin!==MOODLE_ORIGIN||action.pathname!=='/login/index.php')throw new MoodleError('ISPACE_LOGIN_FORM_CHANGED');
    const inputs=[...form[2].matchAll(/<input\b([^>]*)>/gi)].map(m=>attributes(m[1])),token=inputs.find(a=>a.name==='logintoken')?.value;
    if(!token)throw new MoodleError('ISPACE_LOGIN_FORM_CHANGED');
    this.metrics.logins++;
    let r=await this.raw(action.href,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded',Origin:MOODLE_ORIGIN,Referer:page.url},body:new URLSearchParams({username:this.env.ISPACE_USERNAME,password:this.env.ISPACE_PASSWORD,logintoken:token,anchor:''})});
    if(manualAuth(r.html))throw new MoodleError('ISPACE_MANUAL_AUTH_REQUIRED');
    if(loginPage(r.html,r.url))throw new MoodleError('ISPACE_WEB_LOGIN_FAILED');
    if(!sesskey(r.html))r=await this.raw('/my/');
    if(loginPage(r.html,r.url))throw new MoodleError('ISPACE_WEB_LOGIN_FAILED');
    s.sesskey=sesskey(r.html);if(!s.sesskey||!s.cookies.some(c=>/^MoodleSession/.test(c.name)))throw new MoodleError('ISPACE_LOGIN_STATE_UNRECOGNIZED');
    s.uid=Number(r.html.match(/["']userid["']\s*:\s*(\d+)/)?.[1]??r.html.match(/\/user\/profile\.php\?id=(\d+)/)?.[1]??r.html.match(/data-user-id=["'](\d+)/)?.[1])||null;
    s.username=this.env.ISPACE_USERNAME;s.fullname=(unescapeHTML(r.html.match(/["']fullname["']\s*:\s*["']([^"']+)/)?.[1]??r.html.match(/class=["'][^"']*usertext[^"']*["'][^>]*>([^<]+)/)?.[1]??''))||null;
    s.generation++;s.cooldown=0;s.failures=0;
  }
  async ensure(){
    const s=await this.state();if(s.promise){await s.promise;return s;}
    // Set single-flight before loading persisted state, including first cold request.
    s.promise=(async()=>{await this.load(s);if(s.sesskey&&s.cookies.some(c=>/^MoodleSession/.test(c.name)&&c.expires>this.clock())){this.metrics.reuses++;return;}
      if(s.cooldown>this.clock())throw new MoodleError('ISPACE_AUTH_COOLDOWN');
      const owner=crypto.randomUUID();let acquired=!this.db;
      if(this.db){try{await this.db.prepare('INSERT OR IGNORE INTO ispace_sessions (id) VALUES (?)').bind(s.identity).run();}catch{throw new MoodleError('ISPACE_SESSION_STORAGE_FAILURE');}
        for(let n=0;n<18;n++){
          let r;try{r=await this.db.prepare('UPDATE ispace_sessions SET lease_owner=?, lease_until=? WHERE id=? AND lease_until<? AND cooldown_until<=?').bind(owner,this.clock()+180000,s.identity,this.clock(),this.clock()).run();}catch{throw new MoodleError('ISPACE_SESSION_STORAGE_FAILURE');}
          if(r.meta?.changes){acquired=true;break;}
          await this.sleep(Math.min(1000+n*200,3000));s.loaded=false;await this.load(s);if(s.sesskey)return;if(s.cooldown>this.clock())throw new MoodleError('ISPACE_AUTH_COOLDOWN');
        }
      }
      if(!acquired)throw new MoodleError('ISPACE_AUTH_BUSY');
      try{await this.login(s);await this.save(s,owner);}catch(e){
        s.sesskey=null;s.cookies=[];s.failures++;s.cooldown=this.clock()+Math.min(30*60000,60000*2**Math.min(s.failures-1,5));
        if(this.db)try{await this.db.prepare('UPDATE ispace_sessions SET payload=NULL, lease_owner=NULL, lease_until=0, cooldown_until=?, failures=? WHERE id=? AND lease_owner=?').bind(s.cooldown,s.failures,s.identity,owner).run();}catch{throw new MoodleError('ISPACE_SESSION_STORAGE_FAILURE');}
        throw e;
      }
    })();try{await s.promise;return s;}finally{s.promise=null;}
  }
  async invalidate(s,generation){
    if(s.generation!==generation||s.promise)return;
    s.sesskey=null;s.cookies=[];
    if(this.db)try{const r=await this.db.prepare('UPDATE ispace_sessions SET payload=NULL WHERE id=? AND payload=? AND lease_until<?').bind(s.identity,s.payload,this.clock()).run();if(!r.meta?.changes){s.loaded=false;await this.load(s);}else{s.payload=null;}}catch{throw new MoodleError('ISPACE_SESSION_STORAGE_FAILURE');}
  }
  async read(operation){
    for(let attempt=0;attempt<2;attempt++){
      const s=await this.ensure(),generation=s.generation;
      try{const result=await operation(s);if(attempt)this.metrics.restored++;return result;}catch(e){if(e.code!=='ISPACE_SESSION_EXPIRED'||attempt)throw e;this.metrics.reauthentications++;await this.invalidate(s,generation);await this.sleep(250);}
    }
  }
  async html(path){
    const u=new URL(path,MOODLE_ORIGIN);if(u.origin!==MOODLE_ORIGIN||!/^\/(?:my\/(?:courses\.php)?|course\/(?:view\.php|index\.php)|mod\/(?:assign|forum|page|folder|resource|attendance)\/(?:view|discuss|index)\.php|user\/profile\.php)/.test(u.pathname)||[...u.searchParams.keys()].some(k=>!['id','d','a','view','page','perpage','sort','o','filter','search'].includes(k)))throw new MoodleError('ISPACE_READ_PATH_BLOCKED');
    return this.read(async()=>{const r=await this.raw(u.href);if(manualAuth(r.html))throw new MoodleError('ISPACE_MANUAL_AUTH_REQUIRED');if(loginPage(r.html,r.url))throw new MoodleError('ISPACE_SESSION_EXPIRED');if(/errorcode=["'](?:nopermissions|requireloginerror)|id=["']page-error|class=["'][^"']*errorbox/.test(r.html))throw new MoodleError(/permission|not available|not allowed|access/i.test(textOnly(r.html))?'ISPACE_MODULE_ACCESS_DENIED':'ISPACE_UPSTREAM_PAGE_ERROR');return r.html;});
  }
  async ajax(fn,args={}){
    if(!WEB_READ_METHODS.has(fn))throw new MoodleError('READ_ONLY_FUNCTION_BLOCKED');
    return this.read(async s=>{
      const r=await this.raw('/lib/ajax/service.php?sesskey='+encodeURIComponent(s.sesskey),{method:'POST',headers:{'Content-Type':'application/json',Origin:MOODLE_ORIGIN,Referer:MOODLE_ORIGIN+'/my/'},body:JSON.stringify([{index:0,methodname:fn,args}])});
      if(loginPage(r.html,r.url))throw new MoodleError('ISPACE_SESSION_EXPIRED');if(manualAuth(r.html))throw new MoodleError('ISPACE_MANUAL_AUTH_REQUIRED');
      let b;try{b=JSON.parse(r.html);}catch{throw new MoodleError('ISPACE_AJAX_PARSE_FAILED');}
      const row=Array.isArray(b)?b[0]:b;
      if(!row||typeof row!=='object')throw new MoodleError('ISPACE_AJAX_PARSE_FAILED');
      if(row.error||row.exception){const code=row.exception?.errorcode??row.errorcode;
        if(['invalidsesskey','requireloginerror','notloggedin','sessionerror','sessionexpired'].includes(code))throw new MoodleError('ISPACE_SESSION_EXPIRED');
        if(['accessexception','servicenotavailable','invalidrecord','invalidfunction'].includes(code))throw new MoodleError('ISPACE_AJAX_UNAVAILABLE');
        if(['nopermissions','notavailable','cannotviewmodule'].includes(code))throw new MoodleError('ISPACE_MODULE_ACCESS_DENIED');
        throw new MoodleError('ISPACE_AJAX_REFUSED');}
      if(!Array.isArray(b)||!Object.hasOwn(row,'data'))throw new MoodleError('ISPACE_AJAX_PARSE_FAILED');return row.data;
    });
  }
}
const WEB_READ_METHODS=new Set(['core_webservice_get_site_info','core_enrol_get_users_courses','core_course_get_enrolled_courses_by_timeline_classification','core_course_get_contents','core_courseformat_get_state','mod_assign_get_assignments','mod_assign_get_submission_status','mod_forum_get_forums_by_courses','mod_forum_get_forum_discussions','mod_forum_get_discussion_posts','mod_label_get_labels_by_courses','mod_page_get_pages_by_courses','core_calendar_get_action_events_by_timesort','tool_mobile_get_public_config','core_user_get_users_by_field']);
function fallbackError(e){return ['ISPACE_AJAX_UNAVAILABLE','ISPACE_AJAX_PARSE_FAILED','ISPACE_NETWORK_TIMEOUT','ISPACE_NETWORK_FAILURE','ISPACE_UPSTREAM_FAILURE','ISPACE_MODULE_ACCESS_DENIED','ISPACE_AJAX_REFUSED'].includes(e.code);}
function requiredArray(a){if(!Array.isArray(a))throw new MoodleError('ISPACE_PARSE_FAILED');return a;}
class MoodleWeb {
  constructor(env,fetcher=fetch,options={}){this.session=new WebSession(env,fetcher,options);this.env=env;this.contentsCache=new Map();this.moduleMap=new Map();this.assignmentMap=new Map();this.errors=[];this.warnings=[];this.courseList=null;this.coverageErrors=[];}
  async tryAjax(fn,args,html){try{return await this.session.ajax(fn,args);}catch(e){if(!fallbackError(e))throw e;this.session.metrics.ajax_fallbacks++;return html(e);}}
  async site(){
    return this.tryAjax('core_webservice_get_site_info',{},async()=>{
      const page=await this.session.html('/my/'),s=await this.session.state();
      const uid=Number(page.match(/["']userid["']\s*:\s*(\d+)/)?.[1]??page.match(/\/user\/profile\.php\?id=(\d+)/)?.[1]??page.match(/data-user-id=["'](\d+)/)?.[1]??s.uid);
      if(!uid)throw new MoodleError('ISPACE_ACCOUNT_PARSE_FAILED');
      const fullname=(s.fullname??textOnly(page.match(/class=["'][^"']*usertext[^"']*["'][^>]*>([\s\S]*?)<\//)?.[1]??''))||null;
      return {userid:uid,username:this.env.ISPACE_USERNAME,fullname,sitename:'BNBU iSpace',release:null,functions:[],auth:'web',complete:true};
    });
  }
  async courses(){
    if(this.courseList)return this.courseList;
    const site=await this.site();
    const data=await this.tryAjax('core_enrol_get_users_courses',{userid:site.userid},()=>this.tryAjax('core_course_get_enrolled_courses_by_timeline_classification',{classification:'all',limit:0,offset:0,sort:'fullname'},async()=>{
      const page=await this.session.html('/my/courses.php');const rows=[];for(const m of page.matchAll(/<a\b([^>]*href=["'][^"']*\/course\/view\.php\?id=\d+[^>]*)>([\s\S]*?)<\/a>/gi)){const a=attributes(m[1]),id=Number(new URL(a.href,MOODLE_ORIGIN).searchParams.get('id'));if(id>1&&textOnly(m[2]))rows.push({id,fullname:textOnly(m[2]),shortname:null});}
      if(!rows.length&&!/no courses|not enrolled|没有课程|沒有課程/i.test(textOnly(page)))throw new MoodleError('ISPACE_COURSES_PARSE_FAILED');return [...new Map(rows.map(c=>[c.id,c])).values()];
    }));
    this.courseList=requiredArray(Array.isArray(data)?data:data?.courses).map(c=>({...c,id:Number(c.id)}));return this.courseList;
  }
  async stateContents(id){
    let raw=await this.session.ajax('core_courseformat_get_state',{courseid:id});try{if(typeof raw==='string')raw=JSON.parse(raw);}catch{throw new MoodleError('ISPACE_PARSE_FAILED');}
    if(!raw?.course||!Array.isArray(raw.section)||!Array.isArray(raw.cm))throw new MoodleError('ISPACE_PARSE_FAILED');
    const sections=new Map(raw.section.map(s=>[String(s.id),s])),cms=new Map(raw.cm.map(m=>[String(m.id),m]));
    return (raw.course.sectionlist??raw.section.map(s=>s.id)).map(sid=>sections.get(String(sid))).filter(Boolean).map((s,i)=>({id:s.id,number:s.number??i,name:s.title??s.rawtitle??'Section '+s.number,summary:s.summary??'',modules:(s.cmlist??[]).map(cid=>cms.get(String(cid))).filter(m=>m&&m.uservisible!==false).map(m=>({id:Number(m.id),name:m.name,modname:m.module,url:m.url,visible:1,uservisible:true,description:m.content??m.description??'',instance:m.instance??null,contents:m.module==='resource'?[{type:'file',filename:m.name,filesize:null,fileurl:m.url,metadata_only:true}]:[]}))}));
  }
  async htmlContents(id){
    const page=await this.session.html('/course/view.php?id='+id);if(!/id=["'](?:course-section-|section-)|data-for=["']course_section|id=["']module-/.test(page))throw new MoodleError('ISPACE_CONTENTS_PARSE_FAILED');
    const mods=[];for(const m of page.matchAll(/<li\b([^>]*id=["']module-(\d+)["'][^>]*)>([\s\S]*?)<\/li>/gi)){
      const link=[...m[3].matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)].map(x=>({a:attributes(x[1]),text:textOnly(x[2])})).find(x=>/\/mod\/[\w]+\/view.php/.test(x.a.href??''));
      const type=link?.a.href.match(/\/mod\/(\w+)\//)?.[1]??attributes(m[1])['data-modname']??(/activity\s+label/.test(m[1])?'label':null);
      if(!type)continue;mods.push({id:Number(m[2]),name:link?.text??textOnly(m[3]).slice(0,200),modname:type,url:link?.a.href??null,description:type==='label'?m[3]:'',contents:[],visible:1,uservisible:true});
    }
    if(!mods.length&&!/no activities|no content|nothing to display/i.test(textOnly(page)))throw new MoodleError('ISPACE_CONTENTS_PARSE_FAILED');return [{id:null,name:'Course page',summary:'',modules:mods}];
  }
  async contents(id){
    if(this.contentsCache.has(id))return this.contentsCache.get(id);
    const result=await this.tryAjax('core_course_get_contents',{courseid:id},()=>this.tryAjax('core_courseformat_get_state',{courseid:id},async()=>this.htmlContents(id)).then(async raw=>{
      if(Array.isArray(raw))return raw; // HTML fallback already normalized
      // State request succeeded; normalize without making a second request.
      const original=this.session.ajax;this.session.ajax=async()=>raw;try{return await this.stateContents(id);}finally{this.session.ajax=original;}
    }));
    for(const section of requiredArray(result))for(const m of section.modules??[])if(m.uservisible!==false&&m.visible!==0)this.moduleMap.set(Number(m.id),{...m,courseid:id});
    try{
      const page=await this.session.html('/course/view.php?id='+id);
      for(const section of result){
        const sb=blocks(page,'li',a=>a.id==='section-'+section.number||a['data-id']===String(section.id))[0]??blocks(page,'section',a=>a['data-id']===String(section.id))[0];
        if(sb&&!section.summary)section.summary=blocks(sb.inner,'div',a=>/(?:^|\s)summary(?:text|\s|$)/.test(a.class??''))[0]?.inner??'';
        for(const m of section.modules??[]){
          const mb=blocks(page,'li',a=>a.id==='module-'+m.id)[0];
          if(mb&&!m.description)m.description=m.modname==='label'?mb.inner:blocks(mb.inner,'div',a=>/activity-altcontent|activity-description|contentafterlink/.test(a.class??''))[0]?.inner??'';
          if(m.modname==='folder'&&m.uservisible!==false&&m.visible!==0){try{const folder=await this.moduleHTML(m);m.contents=this.files(folder);if(!m.contents.length&&!/foldertree|no files|no files available|empty folder/i.test(folder))throw new MoodleError('ISPACE_FOLDER_PARSE_FAILED');}catch(e){this.coverageErrors.push({courseid:id,moduleid:m.id,stage:'file_metadata',code:safeCode(e)});}}
        }
      }
    }catch(e){this.coverageErrors.push({courseid:id,stage:'rendered_course_text',code:safeCode(e)});}
    this.contentsCache.set(id,result);return result;
  }
  async moduleHTML(m){if(!this.moduleMap.has(Number(m.id)))throw new MoodleError('ISPACE_MODULE_NOT_VISIBLE');return this.session.html('/mod/'+m.modname+'/view.php?id='+m.id);}
  files(page){return [...new Map([...page.matchAll(/<a\b([^>]*href=["'][^"']*pluginfile\.php[^>]*)>([\s\S]*?)<\/a>/gi)].map(m=>{const a=attributes(m[1]);return [a.href,{type:'file',fileurl:a.href,filename:textOnly(m[2])||decodeURIComponent(new URL(a.href,MOODLE_ORIGIN).pathname.split('/').pop()),filesize:null}];})).values()];}
  async assignment(m,c){
    const page=await this.moduleHTML(m),rows={};for(const r of page.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)){const cells=[...r[1].matchAll(/<(?:th|td)\b[^>]*>([\s\S]*?)<\/(?:th|td)>/gi)].map(x=>textOnly(x[1]));if(cells.length===2)rows[cells[0].replace(/:$/,'').toLowerCase()]=cells[1];}
    const times=[...page.matchAll(/data-timestamp=["'](\d+)["'][^>]*>([\s\S]*?)<\/(?:div|span)>/gi)];let due=0,dueText=null;
    for(const x of times)if(/due|截止/i.test(textOnly(x[2]))){due=Number(x[1]);dueText=textOnly(x[2]);}
    const dueMatch=page.match(/(?:Due(?: date)?|截止日期)\s*:?\s*<\/strong>\s*([^<]+)/i);dueText??=rows['due date']??dueMatch?.[1]?.trim()??null;
    if(!due&&dueText){const d=Date.parse(dueText+' GMT+0800');if(Number.isFinite(d))due=d/1000;}
    const intro=blocks(page,'div',a=>a.id==='intro')[0]?.inner??blocks(page,'div',a=>/activity-description/.test(a.class??''))[0]?.inner??'';
    const instance=Number(m.instance)||Number(page.match(/\/mod\/assign\/view\.php\?a=(\d+)/)?.[1])||Number(page.match(/["']assignmentid["']\s*:\s*(\d+)/)?.[1])||null;
    const id=instance??Number(m.id),statusRaw=rows['submission status'],graded=rows['grading status'];
    if(!statusRaw&&!graded&&!/id=["']intro|activity-description|submissionstatustable|activity-dates/.test(page))throw new MoodleError('ISPACE_ASSIGNMENT_PARSE_FAILED');
    const data={id,cmid:Number(m.id),name:m.name,duedate:due,cutoffdate:0,intro,introattachments:this.files(intro),due_text:dueText,id_kind:instance?'assignment':'course_module',deadline_known:!!due||/no due date|no deadline/i.test(textOnly(page)),status:{lastattempt:{submission:{status:statusRaw?/submitted for grading/i.test(statusRaw)?'submitted':/draft/i.test(statusRaw)?'draft':/no submission/i.test(statusRaw)?'new':statusRaw:null,timemodified:0,plugins:[{fileareas:[{files:this.files(page).filter(f=>/assignsubmission_file/.test(f.fileurl))}]}]},gradingstatus:graded??null,locked:/submission is locked/i.test(textOnly(page))},feedback:{grade:{grade:rows.grade??null}},modified_text:rows['last modified']??null,status_text:statusRaw??null}};
    this.assignmentMap.set(id,{...data,course:c});return data;
  }
  async assignments(ids){
    const courses=(await this.courses()).filter(c=>!ids||ids.map(Number).includes(c.id)),out=[],warnings=[];this.errors=[];
    for(const c of courses){const assignments=[];try{const sections=await this.contents(c.id);for(const m of sections.flatMap(s=>s.modules??[]).filter(m=>m.modname==='assign'&&m.uservisible!==false&&m.visible!==0))try{assignments.push(await this.assignment(m,c));}catch(e){warnings.push({item:'module',itemid:m.id,warningcode:safeCode(e),message:safeCode(e)});}}catch(e){warnings.push({item:'course',itemid:c.id,warningcode:safeCode(e),message:safeCode(e)});}out.push({id:c.id,fullname:c.fullname,assignments});}
    return {courses:out,warnings};
  }
  async legacyStatus(id){
    const page=await this.session.html('/mod/assign/view.php?a='+id);
    const ids=[Number(page.match(/["']contextInstanceId["']\s*:\s*(\d+)/)?.[1]),...[...page.matchAll(/<input\b([^>]*)>/gi)].map(m=>attributes(m[1])).filter(a=>a.name==='id').map(a=>Number(a.value))];
    const cmid=ids.find(n=>this.moduleMap.get(n)?.modname==='assign');if(!cmid)throw new MoodleError('ASSIGNMENT_NOT_IN_ENROLLED_COURSES');
    const existing=[...this.assignmentMap.values()].find(a=>a.cmid===cmid);if(!existing)throw new MoodleError('ASSIGNMENT_NOT_IN_ENROLLED_COURSES');
    return {...existing.status,resolved_cmid:cmid,id_kind:'assignment'};
  }
  async forums(ids){const forums=[];for(const c of (await this.courses()).filter(c=>!ids||ids.includes(c.id))){const sections=await this.contents(c.id);for(const m of sections.flatMap(s=>s.modules??[]).filter(m=>m.modname==='forum'))forums.push({id:m.id,course:c.id,name:m.name});}return forums;}
  async discussions(id,perpage=20){
    const mod=this.moduleMap.get(id);if(!mod||mod.modname!=='forum')throw new MoodleError('ISPACE_MODULE_NOT_VISIBLE');const page=await this.moduleHTML(mod);
    const links=[...new Map([...page.matchAll(/<a\b([^>]*href=["'][^"']*discuss\.php\?d=\d+[^>]*)>([\s\S]*?)<\/a>/gi)].map(m=>{const a=attributes(m[1]),id=Number(new URL(a.href,MOODLE_ORIGIN).searchParams.get('d'));return [id,{id,title:textOnly(m[2])}];})).values()];
    if(!links.length&&!/no discussions|no news|no topics|no announcements|nothing to display|no posts|nodiscussions|forumheaderlist/i.test(page))throw new MoodleError('ISPACE_FORUM_PARSE_FAILED');
    const discussions=[],warnings=[];
    for(const l of links.slice(0,perpage))try{const dpage=await this.session.html('/mod/forum/discuss.php?d='+l.id);const posts=this.parsePosts(dpage,l.id,l.title);for(const p of posts)discussions.push({id:p.id,discussion:l.id,name:p.subject,message:p.message,created:p.timecreated,userfullname:p.author?.fullname,numreplies:0});}catch(e){warnings.push({item:'discussion',itemid:l.id,warningcode:safeCode(e)});}
    return {discussions,warnings};
  }
  parsePosts(page,discussion,title){
    const posts=[];const starts=[...page.matchAll(/<(?:article|div)\b[^>]*(?:id=["']p(\d+)["']|data-post-id=["'](\d+)["'])[^>]*>/gi)];
    for(let i=0;i<starts.length;i++){const chunk=page.slice(starts[i].index,starts[i+1]?.index??page.length),body=chunk.match(/(?:class=["'][^"']*post-content-container[^"']*["']|data-region=["']post-content["'])[^>]*>([\s\S]*?)(?:<\/div>|<\/section>)/i)?.[1];if(body===undefined)continue;const stamp=chunk.match(/<time\b[^>]*datetime=["']([^"']+)/i)?.[1];posts.push({id:Number(starts[i][1]??starts[i][2]),subject:title,message:body,timecreated:Number.isFinite(Date.parse(stamp))?Date.parse(stamp)/1000:0,author:{fullname:null}});}
    if(!posts.length)throw new MoodleError('ISPACE_DISCUSSION_PARSE_FAILED');return posts;
  }
  async moduleTexts(kind,ids){const items=[],warnings=[];for(const c of (await this.courses()).filter(c=>!ids||ids.includes(c.id)))try{const sections=await this.contents(c.id);let coursePage=null;for(const m of sections.flatMap(s=>s.modules??[]).filter(m=>m.modname===kind))try{let content;if(kind==='label'){if(m.description)content=m.description;else{coursePage??=await this.session.html('/course/view.php?id='+c.id);content=coursePage.match(new RegExp('<li[^>]*id=["\\\']module-'+m.id+'["\\\'][^>]*>([\\s\\S]*?)</li>','i'))?.[1];if(content===undefined)throw new MoodleError('ISPACE_LABEL_PARSE_FAILED');}}else{const page=await this.moduleHTML(m);content=page.match(/class=["'][^"']*box[^"']*generalbox[^"']*["'][^>]*>([\s\S]*?)<\/div>/i)?.[1];if(content===undefined)throw new MoodleError('ISPACE_PAGE_PARSE_FAILED');}items.push({id:m.id,coursemodule:m.id,course:c.id,name:m.name,content,visible:1});}catch(e){warnings.push({item:'module',itemid:m.id,warningcode:safeCode(e)});}}catch(e){warnings.push({item:'course',itemid:c.id,warningcode:safeCode(e)});}return {[kind+'s']:items,warnings};}
  async call(fn,p={}){
    switch(fn){
      case 'core_webservice_get_site_info':return this.site();
      case 'core_enrol_get_users_courses':return this.courses();
      case 'core_course_get_contents':return this.contents(Number(p.courseid));
      case 'mod_assign_get_assignments':return this.tryAjax(fn,p,()=>this.assignments(p.courseids));
      case 'mod_assign_get_submission_status':{const a=this.assignmentMap.get(Number(p.assignid));if(a)return a.status;return this.session.ajax(fn,p);}
      case 'mod_forum_get_forums_by_courses':return this.tryAjax(fn,p,()=>this.forums(p.courseids));
      case 'mod_forum_get_forum_discussions':return this.tryAjax(fn,p,()=>this.discussions(Number(p.forumid),p.perpage));
      case 'mod_forum_get_discussion_posts':return this.session.ajax(fn,p);
      case 'mod_label_get_labels_by_courses':return this.tryAjax(fn,p,()=>this.moduleTexts('label',p.courseids));
      case 'mod_page_get_pages_by_courses':return this.tryAjax(fn,p,()=>this.moduleTexts('page',p.courseids));
      default:throw new MoodleError('READ_ONLY_FUNCTION_BLOCKED');
    }
  }
}
export {blocks,MoodleError,WebSession,MoodleWeb,attributes,loginPage,manualAuth,sesskey,sessions,safeCode};
