import test from 'node:test';
import assert from 'node:assert/strict';
import worker,{ISpace,run,TOOLS,redact,flatten} from '../dist/server/index.js';
const SECRET='fixture-token-never-a-real-credential';
const now=Math.floor(Date.now()/1000);
function fixture(overrides={}){
  const seen=[];
  const values={
    core_webservice_get_site_info:{userid:7,sitename:'BNBU iSpace',fullname:'Fixture User',release:'4.x',functions:[{name:'mod_assign_save_submission'},{name:'core_course_get_contents'}]},
    core_enrol_get_users_courses:[{id:31,shortname:'ACCT',fullname:'Fixture course'}],
    core_course_get_contents:[{id:3,name:'Final review',summary:'<p>Read chapters 8 &amp; 9.</p>',modules:[{id:11,name:'Essay',modname:'assign',description:'<p>Due soon</p>',contents:[{type:'file',filename:'guide.pdf',filesize:4,fileurl:'https://ispace.bnbu.edu.cn/webservice/pluginfile.php/1?token='+SECRET}]}]}],
    mod_assign_get_assignments:{courses:[{id:31,fullname:'Fixture course',assignments:[{id:5,cmid:11,name:'Essay',duedate:now+86400,intro:'<b>Write</b>',introattachments:[]}]}],warnings:[]},
    mod_assign_get_submission_status:{lastattempt:{submission:{status:'submitted',timemodified:now,plugins:[]},gradingstatus:'notgraded'},warnings:[]},
    mod_forum_get_forums_by_courses:[{id:8,course:31,name:'Announcements'}],
    mod_forum_get_forum_discussions:{discussions:[{id:99,discussion:55,name:'Exam venue',message:'<p>Room T5</p>',created:now,numreplies:1}],warnings:[]},
    mod_forum_get_discussion_posts:{posts:[{id:99,subject:'Exam venue',message:'<p>Room T5</p>',timecreated:now,author:{fullname:'Instructor'}}],warnings:[]},
    mod_label_get_labels_by_courses:{labels:[{id:1,course:31,name:'Review',intro:'<p>Review label</p>',visible:1}],warnings:[]},
    mod_page_get_pages_by_courses:{pages:[{id:2,course:31,name:'Syllabus',content:'<p>Course text</p>',visible:1}],warnings:[]},
    ...overrides,
  };
  const fetcher=async(url,init)=>{
    assert.equal(url,'https://ispace.bnbu.edu.cn/webservice/rest/server.php');
    assert.equal(init.method,'POST');assert.equal(init.redirect,'manual');
    const body=new URLSearchParams(init.body);assert.equal(body.get('wstoken'),SECRET);
    const fn=body.get('wsfunction');seen.push({fn,body});
    assert.ok(Object.hasOwn(values,fn),'unexpected API '+fn);
    return Response.json(values[fn]);
  };
  return {client:new ISpace({ISPACE_TOKEN:SECRET},fetcher),seen};
}
test('eight existing tools are retained and additions stay read-only',()=>{
  assert.deepEqual(TOOLS.slice(0,8).map(t=>t.name),['site_info','list_courses','course_contents','list_assignments','submission_status','upcoming_deadlines','announcements','course_text']);
  assert.ok(TOOLS.filter(t=>!t.name.startsWith('mail_')).every(t=>t.annotations.readOnlyHint&&!t.annotations.destructiveHint));
});
test('all eight tools return live-shaped values and hide the credential',async()=>{
  const {client,seen}=fixture();const results={};
  for(const [name,args] of [['site_info',{}],['list_courses',{}],['course_contents',{courseid:31}],['list_assignments',{}],['submission_status',{assignid:5}],['upcoming_deadlines',{}],['announcements',{}],['course_text',{}]])results[name]=await run(client,name,args);
  assert.equal(results.list_courses.length,1);assert.equal(results.list_assignments.items.length,1);
  assert.equal(results.submission_status.status,'submitted');
  assert.match(results.list_assignments.items[0].due,/UTC\+8/);
  assert.equal(results.upcoming_deadlines.items.length,1);
  assert.equal(results.announcements.items[0].text,'Room T5');
  assert.equal(results.announcements.complete,true);assert.equal(results.course_text.complete,true);
  assert.ok(results.course_text.items.some(i=>i.text==='Course text'));
  assert.equal(JSON.stringify(results).includes(SECRET),false);
  assert.equal(results.site_info.functions.includes('mod_assign_save_submission'),false);
  assert.equal(seen.filter(x=>x.fn==='core_webservice_get_site_info').length,1);
  assert.ok(seen.every(x=>!x.body.has('markasread')));
});
test('write APIs, arbitrary tools and unrecognized arguments are rejected before fetch',async()=>{
  const {client,seen}=fixture();
  await assert.rejects(client.call('mod_assign_save_submission'),/READ_ONLY_FUNCTION_BLOCKED/);
  await assert.rejects(run(client,'send_mail',{}),/UNKNOWN_TOOL/);
  await assert.rejects(run(client,'site_info',{token:'x'}),/INVALID_ARGUMENTS/);
  await assert.rejects(run(client,'course_contents',{courseid:-1}),/INVALID_ARGUMENTS/);
  assert.equal(seen.length,0);
});
test('course access restricted to enrolled courses',async()=>{
  const {client,seen}=fixture();
  await assert.rejects(run(client,'course_contents',{courseid:999}),/COURSE_NOT_ENROLLED/);
  assert.equal(seen.some(x=>x.fn==='core_course_get_contents'),false);
});
test('array query encoding matches Moodle PHP fields',()=>{
  const p=flatten({courseids:[31,32],options:{a:true}});
  assert.equal(p.get('courseids[0]'),'31');assert.equal(p.get('courseids[1]'),'32');assert.equal(p.get('options[a]'),'1');
});
test('missing credential and rejected authentication never become empty data',async()=>{
  await assert.rejects(new ISpace({}).courses(),/ISPACE_SECRET_NOT_CONFIGURED/);
  const {client}=fixture({core_webservice_get_site_info:{exception:'moodle_exception',errorcode:'invalidtoken',message:SECRET}});
  await assert.rejects(client.courses(),e=>e.message==='ISPACE_AUTH_FAILED'&&!e.message.includes(SECRET));
});
test('partial forum/page failures are explicit',async()=>{
  const {client}=fixture({mod_forum_get_forum_discussions:{exception:'moodle_exception',errorcode:'nopermissions',message:SECRET},mod_page_get_pages_by_courses:{exception:'moodle_exception',errorcode:'nopermissions',message:SECRET}});
  const a=await client.announcements(),b=await client.text();
  assert.equal(a.complete,false);assert.equal(a.errors[0].code,'ISPACE_MODULE_ACCESS_DENIED');
  assert.equal(b.complete,false);assert.ok(b.items.length>0);
  assert.equal(JSON.stringify([a,b]).includes(SECRET),false);
});
test('redirects and network exceptions are sanitized and are not followed',async()=>{
  const c=new ISpace({ISPACE_TOKEN:SECRET},async()=>new Response(null,{status:302,headers:{location:'https://other.example/'}}));
  await assert.rejects(c.site(),/ISPACE_HTTP_FAILURE/);
  const d=new ISpace({ISPACE_TOKEN:SECRET},async()=>{throw new Error(SECRET)});
  await assert.rejects(d.site(),e=>e.message==='ISPACE_NETWORK_FAILURE');
});
test('nested token fields and token URLs are redacted',()=>{
  const r=JSON.stringify(redact({token:SECRET,items:[SECRET,'https://ispace.bnbu.edu.cn/x?token=other&n=1']},SECRET));
  assert.equal(r.includes(SECRET),false);assert.equal(r.includes('token=other'),false);
});
test('MCP discovery/list work and missing-auth calls return isError',async()=>{
  async function rpc(method,params){return (await worker.fetch(new Request('https://site.example/mcp',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})}),{})).json()}
  assert.deepEqual((await rpc('server/discover')).result.supportedVersions,['2026-07-28']);
  assert.equal((await rpc('tools/list')).result.tools.length,20);
  const result=await rpc('tools/call',{name:'list_courses',arguments:{}});
  assert.equal(result.result.isError,true);assert.match(result.result.content[0].text,/ISPACE_SECRET_NOT_CONFIGURED/);
});
test('browser status reveals presence only',async()=>{
  const r=await worker.fetch(new Request('https://site.example/api/status'),{ISPACE_TOKEN:SECRET});
  const text=await r.text();assert.equal(text.includes(SECRET),false);assert.equal(JSON.parse(text).configured,true);
  assert.equal(r.headers.get('cache-control'),'no-store');
});
test('fetch is invoked without the client as its receiver, as required by Workers',async()=>{
  const client=new ISpace({ISPACE_TOKEN:SECRET},function(){
    assert.equal(this,undefined);
    return Promise.resolve(Response.json({userid:7}));
  });
  assert.equal((await client.site()).userid,7);
});
test('assignment permission warnings retain readable work and propagate to deadlines',async()=>{
  const base=fixture();const assignments=await base.client.call('mod_assign_get_assignments');
  assignments.warnings=[{warningcode:'1',item:'course',itemid:32,message:SECRET}];
  const {client}=fixture({mod_assign_get_assignments:assignments});
  const list=await run(client,'list_assignments',{}),due=await run(client,'upcoming_deadlines',{});
  assert.equal(list.items.length,1);assert.equal(list.complete,false);
  assert.equal(due.items.length,1);assert.equal(due.complete,false);
  assert.equal(list.errors[0].itemid,32);assert.equal(JSON.stringify([list,due]).includes(SECRET),false);
});

test('coverage distinguishes unmatched warnings and supplemental visible assignments without probing IDs',async()=>{
  const a={courses:[{id:31,fullname:'Fixture course',assignments:[]}],warnings:[{item:'module',itemid:99,warningcode:'1',message:'Not available'}]};
  const {client,seen}=fixture({mod_assign_get_assignments:a});const data=await run(client,'assignment_coverage',{});
  assert.equal(data.complete,false);assert.equal(data.courses[0].warning_details[0].finding,'NOT_IN_VISIBLE_COURSE_CONTENTS');
  assert.equal(data.courses[0].warning_details[0].reason_confirmed,false);assert.equal(data.courses[0].supplemental[0].moduleid,11);
  assert.equal(data.courses[0].supplemental[0].due,null);assert.equal(seen.some(x=>x.body.has('cmid')||x.body.has('assignid')),false);
});
