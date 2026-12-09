import test from 'node:test';
import assert from 'node:assert/strict';
import {Portal,parseTimetable,parseGrades,sm3,encrypt} from '../worker/portal.js';
test('SM3 official abc vector; SM2 validates keys and produces C1C3C2',()=>{
  assert.equal(Buffer.from(sm3(new TextEncoder().encode('abc'))).toString('hex'),'66c7f0f462eeedd9d1f2d46bdc10e4e24167c4875cf2f7a2297da02b8f4ba8e0');
  const key='32C4AE2C1F1981195F9904466A39C9948FE30BBFF2660BE1715A4589334C74C7BC3736A2F4F6779C59BDCEE36B692153D0A9877CC62A474002DF32E52139F0A0';
  const ciphertext=encrypt(key,'fixture');assert.match(ciphertext,/^04[0-9a-f]+$/);assert.equal(ciphertext.length,2+128+64+14);
  assert.throws(()=>encrypt('00'.repeat(64),'fixture'),/SSO_KEY_INVALID/);
});
test('MIS parsers preserve official values and reject login/unrecognized HTML',()=>{
  const t=parseTimetable('<select id="semesterList"><option value="1" selected>Semester 1</option></select><table><tr><th>Course Code</th><th>Name</th><th>Time</th><th>Room</th></tr><tr><td>ACCT1001</td><td>Accounting</td><td>Mon 09:00<br>Wed 10:00</td><td>T1<br>T2</td></tr></table>');
  assert.deepEqual(t.courses[0].times,['Mon 09:00','Wed 10:00']);assert.equal(t.courses[0].rooms[1],'T2');
  const g=parseGrades('<select id="id" name="id"><option value="1" selected>2026-2027</option></select><table><tr><td>Semester 1 of 2026-2027</td></tr><tr><td>ACCT</td><td>1001</td><td>Accounting</td><td>3</td><td>3</td><td>A</td><td>4.00</td><td></td></tr><tr><td>Semester Grade Point Average = 4.00</td></tr></table>');
  assert.equal(g.semesters[0].semester_gpa,'4.00');assert.equal(g.semesters[0].cumulative_gpa,null);
  assert.throws(()=>parseTimetable('<form>Login</form>'),/UNRECOGNIZED/);assert.throws(()=>parseGrades('<p>Unavailable</p>'),/UNRECOGNIZED/);
});
test('credentials are required; foreign redirects and cross-origin POST replay are blocked',async()=>{
  await assert.rejects(new Portal({}).timetable(),/PORTAL_SECRETS_NOT_CONFIGURED/);
  const seen=[];const p=new Portal({},async(u,init)=>{seen.push(u);return new Response(null,{status:302,headers:{Location:'https://attacker.example'}})});
  await assert.rejects(p.request('https://mis.bnbu.edu.cn/'),/PORTAL_REDIRECT_BLOCKED/);assert.equal(seen.length,1);
  const q=new Portal({},async()=>new Response(null,{status:307,headers:{Location:'https://mis.bnbu.edu.cn/'}}));
  await assert.rejects(q.request('https://sso.bnbu.edu.cn/login',{method:'POST',body:'fixture'}),/PORTAL_REDIRECT_BLOCKED/);
});
test('cookie scope is retained and leave details require an own-list match',async()=>{
  const seen=[];const p=new Portal({},async(u,init)=>{seen.push({u,cookie:init.headers.get('cookie')});return new Response('ok',{headers:{'Set-Cookie':'session=fixture; Path=/auth; Secure; HttpOnly'}})});
  await p.request('https://sso.bnbu.edu.cn/auth/key');await p.request('https://sso.bnbu.edu.cn/auth/next');await p.request('https://mis.bnbu.edu.cn/');
  assert.equal(seen[1].cookie,'session=fixture');assert.equal(seen[2].cookie,null);
  p.leaves=async()=>({items:[{request_id:'10'}]});await assert.rejects(p.leaveDetail('11'),/LEAVE_REQUEST_NOT_IN_OWN_LIST/);
});
test('grade query initializes official entry, validates year and never treats blank upstream as a zero GPA',async()=>{
  const p=new Portal({}),seen=[];p.send=async(app,path,opts)=>{seen.push({path,opts});return {url:'https://mis.bnbu.edu.cn'+path,html:path.endsWith('index.do')?'<p>Official grade notice</p>':'<html><title>BNBU MIS</title><p>Menu Logout</p></html>'};};
  const d=await p.grades();assert.equal(seen[0].path,'/mis/student/ssm/gradepublish/index.do');assert.equal(d.complete,false);assert.equal(d.semester_gpa,null);assert.equal(d.cumulative_gpa,null);assert.equal(d.status,'upstream_report_unavailable');
  await assert.rejects(p.grades('unlisted-year'),/MIS_ACADEMIC_YEAR_NOT_LISTED/);
});
test('iSpace web authentication posts only the displayed login form and never any attendance form',async()=>{
  const seen=[],p=new Portal({ISPACE_USERNAME:'fixture-user',ISPACE_PASSWORD:'fixture-password'},async(url,init)=>{
    seen.push({url,method:init.method,body:init.body});
    if(init.method==='POST'){assert.equal(url,'https://ispace.bnbu.edu.cn/login/index.php');assert.equal(new URLSearchParams(init.body).get('logintoken'),'fixture-csrf');return new Response(null,{status:303,headers:{Location:'/my/'}});}
    if(url.endsWith('/login/index.php'))return new Response('<form action="/login/index.php"><input name="password" type="password"><input name="logintoken" value="fixture-csrf"></form>');
    return new Response('<html>Dashboard</html>');
  });await p.webLogin();assert.equal(seen.filter(x=>x.method==='POST').length,1);assert.ok(seen.every(x=>!x.url.includes('/mod/attendance')));
});
test('OA API 404 refreshes authentication once and remains an explicit failure if persistent',async()=>{
  const p=new Portal({});let requests=0,launches=0;p.launch=async()=>{launches++};p.request=async()=>({status:++requests===1?404:200,ok:requests>1,url:'https://portal.bnbu.edu.cn/api/workflow/createreq/wfinfo',html:'{}'});
  assert.equal((await p.send('oa','/api/workflow/createreq/wfinfo')).status,200);assert.equal(launches,2);
  requests=0;p.request=async()=>{requests++;return {status:404,ok:false,url:'https://portal.bnbu.edu.cn/api/workflow/createreq/wfinfo',html:'Not Found'}};
  await assert.rejects(p.send('oa','/api/workflow/createreq/wfinfo'),e=>e.code==='OA_REQUEST_REFUSED'&&e.details.status===404);assert.equal(requests,2);
});
test('leave detail uses actual workflow list node separately from the form editor node',async()=>{
  const p=new Portal({});p.leaves=async()=>({items:[{request_id:'10',current_node:'02. Department Head'}],complete:true});
  p.oa=async()=>({params:{requestname:'Leave',nodename:'01.Student'},tableInfo:{main:{fieldinfomap:{'1':{fieldlabel:'Approval status',viewattr:1}}}},maindata:{field1:{value:'Under approval'}}});
  const d=await p.leaveDetail('10');assert.equal(d.current_node,'02. Department Head');assert.equal(d.form_node,'01.Student');assert.equal(d.approval_status,'Under approval');
});
test('OA landing HTML is not treated as authenticated; CAS config 404 remains an explicit discovery limit',async()=>{const p=new Portal({});p.request=async()=>({status:404,ok:false,url:'https://portal.bnbu.edu.cn/api/integration/common1/checkCasIsDeployed',html:'Not found'});await p.oaBootstrap({url:'https://portal.bnbu.edu.cn/wui/index.html'});assert.equal(p.oaBootstrapUnavailable.status,404);p.request=async()=>({status:200,ok:true,url:'https://portal.bnbu.edu.cn/api/integration/common1/checkCasIsDeployed',html:JSON.stringify({hasSession:false,isDeployed:false})});await assert.rejects(p.oaBootstrap({url:'https://portal.bnbu.edu.cn/wui/index.html'}),/OA_MANUAL_AUTH_REQUIRED/);});
test('OA follows advertised CAS entrance and verifies resulting session without workflow writes',async()=>{const p=new Portal({}),seen=[];let checks=0;p.request=async(u,i={})=>{seen.push({u,i});return {status:200,ok:true,url:u,html:u.includes('checkCasIsDeployed')?JSON.stringify(++checks===1?{hasSession:false,isDeployed:true,ssoType:'CAS'}:{hasSession:true}):'<html>Authenticated landing</html>'};};await p.oaBootstrap({url:'https://portal.bnbu.edu.cn/wui/index.html'});assert.equal(seen.length,3);assert.ok(seen[1].u.includes('/wui/cas-entrance.jsp?'));assert.equal(seen.filter(r=>r.i.method==='POST').length,2);assert.ok(seen.every(r=>!r.u.includes('/createreq/')));});
