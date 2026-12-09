// Adapted from TheSaltyFish6/bnbu-portal-mcp main, portal.py and sm2.py (MIT).
// Upstream commit: 2e83b96ea0f558331cffa69b4d43a6160224c6ac. Sessions live only within one request.
class PortalError extends Error { constructor(code) { super(code); this.code=code; } }
const ROOTS={sso:'https://sso.bnbu.edu.cn',mis:'https://mis.bnbu.edu.cn',oa:'https://portal.bnbu.edu.cn',ispace:'https://ispace.bnbu.edu.cn'};
const APPS={mis:['3bvkl8pks1ki04nirus0g','mis_2006'],oa:['na3j8azrv30vamqac8yg','portal'],ispace:['','ispace']};
function text(s='') {return String(s??'').replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi,'').replace(/<br\s*\/?\s*>/gi,'\n').replace(/<[^>]*>/g,'').replace(/&#(x[\da-f]+|\d+);/gi,(_,n)=>{const v=n[0].toLowerCase()==='x'?parseInt(n.slice(1),16):Number(n);return v<=0x10ffff?String.fromCodePoint(v):''}).replace(/&(amp|lt|gt|quot|apos|nbsp);/g,(_,k)=>({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' '})[k]).replace(/[^\S\n]+/g,' ').trim();}
function attrs(s){const a={};for(const m of s.matchAll(/([\w:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g))a[m[1].toLowerCase()]=m[2]??m[3]??m[4]??'';return a;}
function tables(html){
  const out=[],stack=[];let row=null,cell=null;
  for(const m of html.matchAll(/<!--[\s\S]*?-->|<[^>]+>|[^<]+/g)){
    const t=m[0],tag=t.match(/^<\s*(\/?)\s*([\w]+)/);if(!tag){if(cell)cell.push(t);continue;}
    const close=!!tag[1],name=tag[2].toLowerCase();
    if(name==='table'){if(close){if(stack.length)out.push(stack.pop());}else stack.push([]);}
    else if(name==='tr'){if(close){if(row&&stack.length)stack.at(-1).push(row);row=null;}else if(stack.length)row=[];}
    else if(name==='td'||name==='th'){if(close){if(cell&&row)row.push(text(cell.join('')));cell=null;}else if(row)cell=[];}
    else if(name==='br'&&cell)cell.push('\n');
  }return out;
}
function options(html,selector){const block=[...html.matchAll(/<select\b([^>]*)>([\s\S]*?)<\/select>/gi)].find(m=>selector(attrs(m[1])));return [...(block?.[2]??'').matchAll(/<option\b([^>]*)>([\s\S]*?)<\/option>/gi)].map(m=>{const a=attrs(m[1]);return {id:a.value??'',name:text(m[2]),selected:Object.hasOwn(a,'selected')}});}
function parseTimetable(html){
  const semesters=options(html,a=>a.id==='semesterList'),courses=[];let recognized=false;
  for(const rows of tables(html)){const hdr=rows.find(r=>r.includes('Course Code'));if(!hdr)continue;recognized=true;
    for(const r of rows)if(r!==hdr&&r.length===hdr.length){const o=Object.fromEntries(hdr.map((k,i)=>[k,r[i]]));if(!o['Course Code'])continue;const lines=k=>(o[k]??'').split('\n').map(x=>x.trim()).filter(Boolean);courses.push({category:o['Course Category']??'',code:o['Course Code'],name:o.Name??'',teachers:o.Teachers??'',times:lines('Time'),rooms:lines('Room'),units:o.Units??'',remark:o.Remark??''});}}
  if(!recognized&&!semesters.length)throw new PortalError('MIS_TIMETABLE_FORMAT_UNRECOGNIZED');
  return {semester:semesters.find(s=>s.selected)?.name??null,semesters,courses,complete:recognized,source_url:ROOTS.mis+'/mis/student/tts/timetable.do',timezone:'Asia/Shanghai',date_policy:'Times are the exact MIS text; no dates or recurrence inferred.'};
}
function parseGrades(html){
  const years=options(html,a=>a.id==='id'&&a.name==='id'),semesters=[];let cur=null;
  for(const rows of tables(html))for(const cells of rows){const joined=cells.join(' ');
    if(cells.length===1&&/^(Semester \d+ of [\d-]+|Summer[^\n]*)$/.test(joined)){cur={semester:joined,courses:[],semester_gpa:null,cumulative_gpa:null};semesters.push(cur);}
    else if(cur&&cells.length===8&&/^[A-Z]{2,5}$/.test(cells[0]))cur.courses.push({code:cells[0]+cells[1],title:cells[2],units_attempted:cells[3],units_gained:cells[4],grade:cells[5],grade_point:cells[6],remarks:cells[7]});
    else if(cur)for(const [key,label] of [['semester_gpa','Semester'],['cumulative_gpa','Cumulative']]){const m=joined.match(new RegExp(label+' Grade Point Average = ([\\d.]+)'));if(m)cur[key]=m[1];}
  }
  if(!years.length&&!semesters.length){const e=new PortalError('MIS_GRADES_FORMAT_UNRECOGNIZED');e.details={page_text:text(html).slice(0,16000),selects:[...html.matchAll(/<select\b([^>]*)>([\s\S]*?)<\/select>/gi)].map(m=>({attributes:attrs(m[1]),options:text(m[2])}))};throw e;}
  return {academic_year:years.find(y=>y.selected)?.name??null,academic_years:years,semesters,complete:semesters.length>0,source_url:ROOTS.mis+'/mis/student/ssm/gradepublish/webReport.do',grade_policy:'Only published MIS values are returned; null means unavailable, never zero. GPA is not estimated.'};
}
const P=0xFFFFFFFEFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF00000000FFFFFFFFFFFFFFFFn,A=P-3n,N=0xFFFFFFFEFFFFFFFFFFFFFFFFFFFFFFFF7203DF6B21C6052B53BBF40939D54123n;
const G=[0x32C4AE2C1F1981195F9904466A39C9948FE30BBFF2660BE1715A4589334C74C7n,0xBC3736A2F4F6779C59BDCEE36B692153D0A9877CC62A474002DF32E52139F0A0n];
const mod=x=>(x%P+P)%P;
function inv(x){let a=mod(x),b=P,u=1n,v=0n;while(b){const q=a/b;[a,b]=[b,a-q*b];[u,v]=[v,u-q*v];}if(a!==1n)throw new PortalError('SSO_KEY_INVALID');return mod(u);}
function add(p,q){if(!p||!q)return p??q;const [x,y]=p,[xx,yy]=q;if(x===xx&&mod(y+yy)===0n)return null;const l=mod(x===xx?(3n*x*x+A)*inv(2n*y):(yy-y)*inv(xx-x));const z=mod(l*l-x-xx);return [z,mod(l*(x-z)-y)];}
function mul(k,p){let r=null;while(k){if(k&1n)r=add(r,p);p=add(p,p);k>>=1n;}return r;}
const hex=b=>Array.from(b,x=>x.toString(16).padStart(2,'0')).join('');
const unhex=s=>Uint8Array.from(s.match(/../g)??[],x=>parseInt(x,16));
const bytes32=n=>unhex(n.toString(16).padStart(64,'0'));
const join=(...parts)=>{const b=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let i=0;for(const p of parts){b.set(p,i);i+=p.length;}return b;};
function sm3(input){
  const n=input.length,buf=new Uint8Array(Math.ceil((n+9)/64)*64);buf.set(input);buf[n]=128;const view=new DataView(buf.buffer);view.setBigUint64(buf.length-8,BigInt(n)*8n);
  let v=[0x7380166f,0x4914b2b9,0x172442d7,0xda8a0600,0xa96f30bc,0x163138aa,0xe38dee4d,0xb0fb0e4e];
  const rl=(x,n)=>{n%=32;return (x<<n)|(x>>>(32-n));};
  for(let off=0;off<buf.length;off+=64){const w=new Int32Array(68);for(let j=0;j<16;j++)w[j]=view.getInt32(off+4*j);for(let j=16;j<68;j++){const x=w[j-16]^w[j-9]^rl(w[j-3],15);w[j]=x^rl(x,15)^rl(x,23)^rl(w[j-13],7)^w[j-6];}
    let [a,b,c,d,e,f,g,h]=v;
    for(let j=0;j<64;j++){const ss1=rl((rl(a,12)+e+rl(j<16?0x79cc4519:0x7a879d8a,j))|0,7),ss2=ss1^rl(a,12),ff=j<16?a^b^c:(a&b)|(a&c)|(b&c),gg=j<16?e^f^g:(e&f)|(~e&g),t1=(ff+d+ss2+(w[j]^w[j+4]))|0,t2=(gg+h+ss1+w[j])|0;[d,c,b,a]=[c,rl(b,9),a,t1];[h,g,f,e]=[g,rl(f,19),e,t2^rl(t2,9)^rl(t2,17)];}
    v=v.map((x,i)=>x^[a,b,c,d,e,f,g,h][i]);
  }const out=new Uint8Array(32),dv=new DataView(out.buffer);v.forEach((x,i)=>dv.setInt32(4*i,x));return out;
}
function encrypt(publicKey,password){
  if(!/^(04)?[a-f\d]{128}$/i.test(publicKey))throw new PortalError('SSO_KEY_INVALID');const s=publicKey.slice(-128),pub=[BigInt('0x'+s.slice(0,64)),BigInt('0x'+s.slice(64))];
  if(pub.some(x=>x>=P)||mod(pub[1]*pub[1]-pub[0]**3n-A*pub[0]-0x28E9FA9E9D9F5E344D5A9E4BCF6509A7F39789F515AB8F92DDBCBD414D940E93n)!==0n)throw new PortalError('SSO_KEY_INVALID');
  const plain=new TextEncoder().encode(password);if(!plain.length||plain.length>1024)throw new PortalError('SSO_SECRET_INVALID');
  for(;;){let k;do{k=BigInt('0x'+hex(crypto.getRandomValues(new Uint8Array(32))));}while(k<1n||k>=N);
    const xy=mul(k,pub),x=bytes32(xy[0]),y=bytes32(xy[1]),z=join(x,y),mask=new Uint8Array(plain.length);for(let i=0;i<mask.length;i+=32){const ctr=new Uint8Array(4);new DataView(ctr.buffer).setUint32(0,i/32+1);mask.set(sm3(join(z,ctr)).slice(0,Math.min(32,mask.length-i)),i);}if(!mask.some(x=>x!==0))continue;
    const c1=mul(k,G);return '04'+hex(bytes32(c1[0]))+hex(bytes32(c1[1]))+hex(sm3(join(x,plain,y)))+hex(plain.map((x,i)=>x^mask[i]));
  }
}
class Portal {
  constructor(env,fetcher=fetch){this.env=env;this.fetcher=(...a)=>fetcher(...a);this.cookies=[];this.ready=new Set();this.signedIn=false;this.launchPages={};}
  async request(url,init={}){
    let u=new URL(url),method=init.method??'GET',body=init.body;const initialOrigin=u.origin;let headers=new Headers(init.headers);
    for(let i=0;i<16;i++){
      if(!Object.values(ROOTS).includes(u.origin))throw new PortalError('PORTAL_REDIRECT_BLOCKED');
      const h=new Headers(headers),now=Date.now();const cookie=this.cookies.filter(c=>(c.hostOnly?c.domain===u.hostname:u.hostname===c.domain||u.hostname.endsWith('.'+c.domain))&&(u.pathname===c.path||u.pathname.startsWith(c.path.endsWith('/')?c.path:c.path+'/'))&&(!c.expires||c.expires>now)).map(c=>c.name+'='+c.value).join('; ');if(cookie)h.set('Cookie',cookie);
      let r;try{r=await this.fetcher(u.href,{...init,method,body,headers:h,redirect:'manual',signal:AbortSignal.timeout(18000)});}catch{throw new PortalError('PORTAL_NETWORK_FAILURE');}
      for(const line of r.headers.getSetCookie?.()??(r.headers.get('set-cookie')??'').split(/,(?=\s*[^;,=\s]+=)/)){
        const parts=line.split(';'),eq=parts[0].indexOf('=');if(eq<1)continue;const c={name:parts[0].slice(0,eq).trim(),value:parts[0].slice(eq+1).trim(),domain:u.hostname,hostOnly:true,path:u.pathname.slice(0,u.pathname.lastIndexOf('/')+1)||'/'};
        for(const p of parts.slice(1)){const [k,...vals]=p.trim().split('='),v=vals.join('=');if(k.toLowerCase()==='domain'){c.domain=v.replace(/^\./,'').toLowerCase();c.hostOnly=false;}if(k.toLowerCase()==='path')c.path=v;if(k.toLowerCase()==='max-age')c.expires=Date.now()+Number(v)*1000;if(k.toLowerCase()==='expires'&&!c.expires)c.expires=Date.parse(v);}
        if(c.domain!==u.hostname&&!u.hostname.endsWith('.'+c.domain)||c.domain!=='bnbu.edu.cn'&&!c.domain.endsWith('.bnbu.edu.cn'))continue;
        this.cookies=this.cookies.filter(x=>!(x.name===c.name&&x.domain===c.domain&&x.path===c.path));this.cookies.push(c);
      }
      const location=r.headers.get('location');if([301,302,303,307,308].includes(r.status)&&location){const next=new URL(location,u);await r.body?.cancel();if(next.origin!==u.origin){if(method!=='GET'&&method!=='HEAD'&&[307,308].includes(r.status))throw new PortalError('PORTAL_REDIRECT_BLOCKED');headers=new Headers();}if(r.status===303||[301,302].includes(r.status)&&method==='POST'){method='GET';body=undefined;headers.delete('Content-Type');}u=next;continue;}
      const html=await r.text();if(html.length>3000000)throw new PortalError('PORTAL_RESPONSE_TOO_LARGE');return {status:r.status,ok:r.ok,html,url:u.href,initialOrigin};
    }throw new PortalError('PORTAL_REDIRECT_LIMIT');
  }
  decode(r){try{return JSON.parse(r.html)}catch{throw new PortalError('PORTAL_INVALID_RESPONSE');}}
  async login(){
    if(this.signedIn)return;if(!this.env.ISPACE_USERNAME||!this.env.ISPACE_PASSWORD)throw new PortalError('PORTAL_SECRETS_NOT_CONFIGURED');
    const kr=await this.request(ROOTS.sso+'/auth/flow/login/getSm2PubK');if(!kr.ok)throw new PortalError('SSO_CONNECTION_REFUSED');const key=this.decode(kr).data;if(typeof key!=='string')throw new PortalError('SSO_KEY_INVALID');
    const r=await this.request(ROOTS.sso+'/auth/pwd/tencent/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({userName:this.env.ISPACE_USERNAME,password:encrypt(key,this.env.ISPACE_PASSWORD)})});
    const j=this.decode(r),d=j.data??{};if(d.needVerifyCode)throw new PortalError('SSO_VERIFICATION_REQUIRED');if(!r.ok||!d.success)throw new PortalError('SSO_AUTH_FAILED');this.signedIn=true;
  }
  async launch(app){
    if(app==='ispace')return this.webLogin();
    if(this.ready.has(app))return;await this.login();const list=this.decode(await this.request(ROOTS.sso+'/auth/account/app/list',{headers:{Accept:'application/json'}})).data;if(!Array.isArray(list))throw new PortalError('SSO_APP_LIST_INVALID');
    const [key,prefix]=APPS[app],chosen=list.find(a=>a.url===key)??list.find(a=>String(a.displayName??'').toLowerCase().startsWith(prefix));if(!chosen||!/^[\w-]{1,100}$/.test(chosen.url))throw new PortalError('SSO_APP_UNAVAILABLE');
    let acct=(chosen.accountNameList??[this.env.ISPACE_USERNAME])[0];if(acct&&typeof acct==='object')acct=acct.name??acct.accountName;if(!acct)throw new PortalError('SSO_APP_ACCOUNT_UNAVAILABLE');let u=ROOTS.sso+'/auth/sso/login/'+chosen.url+'?accountName='+encodeURIComponent(acct);
    for(let i=0;i<12;i++){const r=await this.request(u);if(!r.ok)throw new PortalError('SSO_APP_REFUSED');const m=r.html.match(/onload=["']\s*redirect\(\s*'([^']+)'/i);if(m){u=new URL(text(m[1]),r.url).href;continue;}if(new URL(r.url).origin!==ROOTS[app]){const e=new PortalError('SSO_APP_SESSION_UNVERIFIED');e.details={origin:new URL(r.url).origin,path:new URL(r.url).pathname,page_text:text(r.html).slice(0,2000),forms:[...r.html.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)].map(f=>{const a=attrs(f[1]);let target;try{const z=new URL(text(a.action),r.url);target=z.origin+z.pathname;}catch{}return {target,method:a.method,fields:[...f[2].matchAll(/<input\b([^>]*)>/gi)].map(x=>attrs(x[1]).name)};}),script_hints:[...r.html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].flatMap(x=>x[1].split('\n').filter(l=>/location|submit\(|redirect/i.test(l)).map(l=>l.replace(/([?&](?:ticket|token|session|code)[^=]*=)[^'"&\s]+/gi,'$1[REDACTED]').slice(0,500))).slice(0,12)};throw e;}this.launchPages[app]=r;if(app==='oa')await this.oaBootstrap(r);this.ready.add(app);return;}
    throw new PortalError('SSO_APP_REDIRECT_LIMIT');
  }
  async oaBootstrap(landing){
    // Follow the same CAS initialization advertised by /spa/main/index-mobx.js.
    // Reaching /wui/index.html alone does not establish a logged-in OA session.
    const check=()=>this.request(ROOTS.oa+'/api/integration/common1/checkCasIsDeployed',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded',Accept:'application/json',Referer:landing.url,'X-Requested-With':'XMLHttpRequest'},body:new URLSearchParams()});
    const initial=await check();if(initial.status===404){this.oaBootstrapUnavailable={status:404,path:'/api/integration/common1/checkCasIsDeployed'};return;}
    let config=this.decode(initial);
    if(config.hasSession===true||config.hasSession==='true')return;
    if((config.isDeployed===true||config.isDeployed==='true')&&config.weaver_login_type!=='OALogin'){
      const type=String(config.ssoType??'');if(!/^[-\w]{1,50}$/.test(type))throw new PortalError('OA_CAS_CONFIG_UNRECOGNIZED');
      let r=await this.request(ROOTS.oa+'/wui/cas-entrance.jsp?'+new URLSearchParams({path:ROOTS.oa+'/wui/index.html#/main',ssoType:type}));
      for(let i=0;i<4;i++){
        const form=[...r.html.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)].find(f=>/name=["'](?:ticket|SAMLResponse)["']/.test(f[2]));
        if(!form)break;const a=attrs(form[1]),target=new URL(text(a.action??''),r.url);
        if(target.origin!==ROOTS.oa||!/^\/wui\/cas-entrance\.jsp$/.test(target.pathname)||String(a.method).toUpperCase()!=='POST')throw new PortalError('OA_MANUAL_AUTH_REQUIRED');
        const data=new URLSearchParams();for(const m of form[2].matchAll(/<input\b([^>]*)>/gi)){const field=attrs(m[1]);if(field.name&&field.type==='hidden')data.set(field.name,field.value??'');}
        r=await this.request(target.href,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded',Referer:r.url},body:data});
      }
      config=this.decode(await check());if(config.hasSession===true||config.hasSession==='true'){this.launchPages.oa=r;return;}
      throw new PortalError('OA_SESSION_UNVERIFIED');
    }
    throw new PortalError('OA_MANUAL_AUTH_REQUIRED');
  }
  async webLogin(){
    if(this.ready.has('ispace'))return;if(!this.env.ISPACE_USERNAME||!this.env.ISPACE_PASSWORD)throw new PortalError('PORTAL_SECRETS_NOT_CONFIGURED');
    const page=await this.request(ROOTS.ispace+'/login/index.php');
    const form=[...page.html.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)].find(m=>/name\s*=\s*["']password["']/i.test(m[2]));
    if(!form)throw new PortalError('ISPACE_WEB_LOGIN_FORM_UNAVAILABLE');
    const action=new URL(text(attrs(form[1]).action??'/login/index.php'),page.url);if(action.origin!==ROOTS.ispace||action.pathname!=='/login/index.php')throw new PortalError('ISPACE_WEB_LOGIN_FORM_UNAVAILABLE');
    const inputs=[...form[2].matchAll(/<input\b([^>]*)>/gi)].map(m=>attrs(m[1])),token=inputs.find(a=>a.name==='logintoken')?.value;
    if(!token||/recaptcha|hcaptcha/i.test(form[2]))throw new PortalError('ISPACE_WEB_VERIFICATION_REQUIRED');
    const r=await this.request(action.href,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded',Origin:ROOTS.ispace,Referer:page.url},body:new URLSearchParams({username:this.env.ISPACE_USERNAME,password:this.env.ISPACE_PASSWORD,logintoken:token})});
    if(!r.ok||new URL(r.url).origin!==ROOTS.ispace||/\/login\/|\bnotloggedin\b/.test(new URL(r.url).pathname+' '+r.html.slice(0,10000)))throw new PortalError('ISPACE_WEB_AUTH_FAILED');
    this.ready.add('ispace');
  }
  async send(app,path,{query,form,referer}={}){
    if(!path.startsWith('/')||path.startsWith('//'))throw new PortalError('PORTAL_PATH_BLOCKED');
    for(let retry=0;retry<2;retry++){await this.launch(app);const u=new URL(path,ROOTS[app]);if(query)u.search=new URLSearchParams(query);const headers={Referer:referer??ROOTS[app]+'/',...(form?{'Content-Type':'application/x-www-form-urlencoded',Origin:ROOTS[app]}:{})};const r=await this.request(u.href,{headers,...(form?{method:'POST',body:new URLSearchParams(form)}:{})});let expired=new URL(r.url).origin===ROOTS.sso||r.status===403||/login_error|Timeout, please/.test(r.url+' '+r.html.slice(0,2000));if(app==='oa'){expired ||= r.status===404&&path.startsWith('/api/');try{expired ||= JSON.parse(r.html)?.errorCode==='002';}catch{}}
      if(r.status>=500&&retry===0)continue;
      if(expired&&retry===0){this.signedIn=false;this.ready.clear();this.cookies=[];continue;}if(expired&&r.status!==404)throw new PortalError(app==='oa'?'OA_SESSION_EXPIRED':'PORTAL_SESSION_EXPIRED');if(!r.ok){const e=new PortalError(app==='mis'?'MIS_REQUEST_REFUSED':'OA_REQUEST_REFUSED');e.details={system:app,status:r.status,path:new URL(r.url).pathname,page_text:text(r.html).slice(0,2000)};throw e;}return r;
    }
  }
  async timetable(id=''){checkId(id);return parseTimetable((await this.send('mis','/mis/student/tts/timetable.do',id?{query:{semesterId:id}}:{})).html);}
  async attendancePage(cmid){if(!Number.isSafeInteger(cmid)||cmid<1)throw new PortalError('INVALID_ARGUMENTS');
    const r=await this.send('ispace','/mod/attendance/view.php',{query:{id:String(cmid),view:'5'}});
    if(/\/login\/|\/auth\/cas\//.test(new URL(r.url).pathname))throw new PortalError('ISPACE_WEB_AUTH_REQUIRED');
    return {source_url:ROOTS.ispace+'/mod/attendance/view.php?id='+cmid,html:r.html};
  }
  async grades(id=''){
    checkId(id);const index=await this.send('mis','/mis/student/ssm/gradepublish/index.do');
    const years=options(index.html,a=>a.id==='id'||a.name==='id');
    if(id&&!years.some(y=>y.id===id))throw new PortalError('MIS_ACADEMIC_YEAR_NOT_LISTED');
    const selected=id||years.find(y=>y.selected)?.id||'';
    const report=await this.send('mis','/mis/student/ssm/gradepublish/webReport.do',{referer:index.url,...(selected?{form:{id:selected,button:'Go'}}:{})});
    let data;try{data=parseGrades(report.html);}catch(e){
      if(!(e instanceof PortalError)||e.code!=='MIS_GRADES_FORMAT_UNRECOGNIZED')throw e;
      // A logged-in empty report is an upstream coverage limit, not a zero GPA or no-grades assertion.
      return {status:'upstream_report_unavailable',complete:false,academic_year:years.find(y=>y.id===selected)?.name??null,academic_years:years,semesters:[],semester_gpa:null,cumulative_gpa:null,source_url:ROOTS.mis+'/mis/student/ssm/gradepublish/webReport.do',entry_url:index.url,errors:[{code:'MIS_REPORT_HAS_NO_RECOGNIZABLE_GRADE_DATA'}],source_notice:text(index.html).replace(/\n\s*\n/g,'\n').slice(0,1600),explanation:'Authenticated MIS returned no recognizable report table or academic-year selector. This does not establish that no grades exist or that any GPA is zero. No release date for the current semester is inferred from the entry notice.'};
    }
    if(!data.academic_years.length){data.academic_years=years;data.academic_year=years.find(y=>y.id===selected)?.name??null;}data.status='published_report';return data;
  }
  async exams(){
    await this.launch('mis');const pages=[this.launchPages.mis],visited=new Set(pages.map(p=>p.url)),candidates=[];
    // Discover only school-provided navigation, never guess exam endpoints or dates.
    for(let i=0;i<pages.length&&i<8;i++){
      const p=pages[i];for(const m of p.html.matchAll(/<(a|frame|iframe)\b([^>]*)>([\s\S]*?)<\/a>|<(frame|iframe)\b([^>]*)>/gi)){
        const tag=(m[1]??m[4]).toLowerCase(),a=attrs(m[2]??m[5]??''),href=tag==='a'?a.href:a.src;if(!href||/^(javascript|mailto):/i.test(href))continue;let u;try{u=new URL(text(href),p.url)}catch{continue;}
        if(u.origin!==ROOTS.mis||!u.pathname.startsWith('/mis/')||/logout|delete|submit|save|evaluate|apply/i.test(u.pathname+u.search))continue;
        const label=text((m[3]??'')+' '+(a.title??''));if(tag==='a'&&/exam|examination|考试|考試/i.test(label))candidates.push({label,url:u.href});
        if(tag!=='a'&&pages.length<8&&!visited.has(u.href)){visited.add(u.href);pages.push(await this.send('mis',u.pathname+u.search));}
      }
    }
    const unique=[...new Map(candidates.map(c=>[c.url,c])).values()];if(!unique.length)throw new PortalError('MIS_EXAM_PAGE_NOT_DISCOVERED');const reports=[];
    for(const c of unique.slice(0,4)){const u=new URL(c.url),r=await this.send('mis',u.pathname+u.search),ts=tables(r.html),rows=ts.flatMap(t=>{const hi=t.findIndex(row=>row.some(v=>/date|日期|日期|day/i.test(v))&&row.some(v=>/time|时间|時間/i.test(v))&&row.some(v=>/course|科目|课程|課程/i.test(v)));if(hi<0)return [];const headers=t[hi];return t.slice(hi+1).filter(row=>row.length===headers.length).map(row=>({cells:Object.fromEntries(headers.map((h,i)=>[h||'column_'+i,row[i]]))}));});
      reports.push({title:c.label,source_url:c.url,rows,recognized:ts.some(t=>t.some(row=>row.some(v=>/date|日期/i.test(v))&&row.some(v=>/time|时间|時間/i.test(v)))),page_text:text(r.html).slice(0,16000)});
    }
    return {reports,complete:reports.every(r=>r.recognized),timezone:'Asia/Shanghai',policy:'School exam pages only. Preserve published dates and rooms verbatim; do not infer exams from assignment deadlines. An unrecognized/empty table does not establish absence of exams.'};
  }
  async oa(path,opts={}){const j=this.decode(await this.send('oa',path,opts));if(!j||typeof j!=='object'||j.status===false)throw new PortalError('OA_API_REFUSED');return j;}
  async leaveWorkflow(){const j=await this.oa('/api/workflow/createreq/wfinfo',{form:{offical:'0'}});if(!Array.isArray(j.datas))throw new PortalError('OA_SERVICE_LIST_UNRECOGNIZED');const wf=j.datas.flatMap(t=>t.wfbeans??[]).find(w=>text(w.name)==='Leave Application');if(!wf?.id)throw new PortalError('LEAVE_WORKFLOW_UNAVAILABLE');return String(wf.id);}
  async leaves(limit=20){if(!Number.isInteger(limit)||limit<1||limit>100)throw new PortalError('INVALID_ARGUMENTS');const workflow=await this.leaveWorkflow();const k=await this.oa('/api/workflow/reqlist/splitPageKey',{form:{viewScope:'mine',actiontype:'splitpage',pageSize:String(limit),offical:'0',menuIds:'-1',workflowid:workflow}});if(!k.sessionkey)throw new PortalError('OA_LIST_KEY_MISSING');
    const j=await this.oa('/api/ec/dev/table/datas',{form:{dataKey:k.sessionkey,current:'1',pageSize:String(limit)}});if(!Array.isArray(j.datas))throw new PortalError('OA_LEAVE_LIST_UNRECOGNIZED');return {items:j.datas.map(d=>({request_id:String(d.requestid),title:text(d.requestnamespan??d.requestname),created:text(d.createdate),current_node:text(d.currentnodeidspan),status:text(d.statusspan??d.status)})),limit,complete:j.datas.length<limit,coverage:'First page of this account’s own Leave Application requests; a full page may have more records.',source_url:ROOTS.oa};
  }
  async leaveDetail(id){if(typeof id!=='string'||!/^\d{1,20}$/.test(id))throw new PortalError('INVALID_ARGUMENTS');let own=await this.leaves(20);if(!own.items.some(x=>x.request_id===id)&&!own.complete)own=await this.leaves(100);if(!own.items.some(x=>x.request_id===id))throw new PortalError('LEAVE_REQUEST_NOT_IN_OWN_LIST');const j=await this.oa('/api/workflow/reqform/loadForm',{form:{requestid:id,iscreate:'0'}}),infos=j.tableInfo?.main?.fieldinfomap??{},fields={};if(!j.maindata||!j.params)throw new PortalError('OA_LEAVE_DETAIL_UNRECOGNIZED');
    for(const [k,cell] of Object.entries(j.maindata)){const info=infos[k.replace('field','')]??{},label=text(info.fieldlabel);if(!label||Number(info.viewattr)===0)continue;const sp=cell.specialobj;let val=cell.value;if(Array.isArray(sp)&&sp.length)val=sp.map(x=>text(x.name)).join(', ');else if(sp&&typeof sp==='object')val=(sp.filedatas??[]).map(f=>text(f.filename)).filter(Boolean);else{const names=Object.fromEntries((info.selectattr?.selectitemlist??[]).map(i=>[String(i.selectvalue),i.selectname]));val=text(names[String(val)]??val);}if(val!==''&&val!==null&&val!==undefined&&(!Array.isArray(val)||val.length))fields[label]=val;}
    const listed=own.items.find(x=>x.request_id===id);
    return {request_id:id,title:text(j.params.requestname),current_node:listed?.current_node??null,form_node:text(j.params.nodename),approval_status:fields['Approval status']??null,fields,source_url:ROOTS.oa};
  }
}
function checkId(id){if(typeof id!=='string'||id.length>100||!/^[-\w]*$/.test(id))throw new PortalError('INVALID_ARGUMENTS');}
const PortalTools=[
  ['portal_status','Verify BNBU SSO, MIS and OA authentication without changing campus data. Report each failure explicitly.',{}],
  ['mis_timetable','Read official MIS course timetable and rooms. Preserve school time text; never infer teaching weeks or attendance rules.',{semester_id:{type:'string',maxLength:100}}],
  ['mis_exams','Discover school MIS exam navigation and read formal exam schedule/rooms. Errors or unrecognized pages are not proof that no exams exist.',{}],
  ['mis_grades','Read only officially published MIS grades and GPA. Never guess unavailable grades or calculate an unofficial GPA.',{academic_year_id:{type:'string',maxLength:100}}],
  ['leave_list','Read this account’s own leave applications and approval statuses, without creating or submitting a request.',{limit:{type:'integer',minimum:1,maximum:100,default:20}}],
  ['leave_detail','Read details of a leave request from the account’s own leave_list; never edit or approve it.',{request_id:{type:'string',pattern:'^\\d{1,20}$'}},['request_id']],
].map(([name,description,properties,required=[]])=>({name,description,inputSchema:{type:'object',properties,required,additionalProperties:false},annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:true}}));
async function runPortal(portal,name,args={}){
  switch(name){case 'portal_status':{const checks=[];for(const app of ['mis','oa'])try{if(app==='mis')await portal.timetable();else{const j=await portal.oa('/api/workflow/createreq/wfinfo',{form:{offical:'0'}});if(!Array.isArray(j.datas))throw new PortalError('OA_SERVICE_LIST_UNRECOGNIZED');}checks.push({app,authenticated:true,read_verified:true});}catch(e){checks.push({app,authenticated:false,read_verified:false,error:e instanceof PortalError?e.code:'INTERNAL_ERROR'});}return {checked_at:new Date().toISOString(),configured:!!(portal.env.ISPACE_USERNAME&&portal.env.ISPACE_PASSWORD),checks,complete:checks.every(c=>c.authenticated)};}
    case 'mis_timetable':return portal.timetable(args.semester_id??'');case 'mis_exams':return portal.exams();case 'mis_grades':return portal.grades(args.academic_year_id??'');case 'leave_list':return portal.leaves(args.limit??20);case 'leave_detail':return portal.leaveDetail(args.request_id);default:throw new PortalError('UNKNOWN_TOOL');}
}
async function portalConnectivity(fetcher=fetch){const checks=await Promise.all(Object.entries(ROOTS).map(async([system,origin])=>{const path=system==='sso'?'/auth/flow/login/getSm2PubK':'/';try{const r=await fetcher(origin+path,{redirect:'manual',signal:AbortSignal.timeout(15000)});await r.body?.cancel();return {system,origin,status:r.status,reachable:r.status<500};}catch{return {system,origin,reachable:false,error:'PORTAL_NETWORK_FAILURE'}}}));return {authenticated:false,checked_at:new Date().toISOString(),checks,ok:checks.every(c=>c.reachable)};}
export {Portal,PortalError,PortalTools,runPortal,portalConnectivity,parseTimetable,parseGrades,tables,sm3,encrypt};
