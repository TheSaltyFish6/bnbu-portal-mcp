import test from 'node:test';
import assert from 'node:assert/strict';
import {examCalendar,examTime,foldICS} from '../worker/calendar.js';
const report={complete:true,reports:[{source_url:'https://mis.bnbu.edu.cn/mis/student/exam/index.do',rows:[{cells:{Course:'Fixture, course; 中文','Date & Time':'16 December 2026 09:30-12:30',Room:'T6-305','Seat No.':'077'}}]}]};
test('ICS uses exact official times, escapes content and stable private UIDs',async()=>{
  const a=await examCalendar(report,'fixture-account'),b=await examCalendar(report,'fixture-account');
  assert.match(a.calendar,/DTSTART:20261216T013000Z/);assert.match(a.calendar,/DTEND:20261216T043000Z/);
  assert.match(a.calendar,/SUMMARY:Fixture\\, course\\; 中文/);assert.equal(a.events[0].uid,b.events[0].uid);assert.equal(a.calendar.includes('fixture-account'),false);
  for(const line of a.calendar.split('\r\n'))assert.ok(Buffer.byteLength(line)<=75);
  assert.equal(a.calendar.replace(/\r\n/g,'').includes('\n'),false);
});
test('ICS rejects uncertain or invalid dates and folds UTF-8 without splitting characters',async()=>{
  assert.throws(()=>examTime('31 February 2026 09:00-10:00'),/EXAM_DATE_INVALID/);
  assert.throws(()=>examTime('16 December 2026 12:00-09:00'),/EXAM_DATE_INVALID/);
  await assert.rejects(examCalendar({...report,complete:false}),/EXAM_SOURCE_INCOMPLETE/);
  const x='SUMMARY:'+'中'.repeat(70),fold=foldICS(x);assert.equal(fold.replace(/\r\n /g,''),x);
});
