import test from 'node:test';
import assert from 'node:assert/strict';
import {parseAttendance,sessionTime} from '../worker/attendance.js';
const now=Date.parse('2026-12-07T12:00:00Z')/1000;
test('absence alerts distinguish exact source status, unknown past and future sessions',()=>{
  const d=parseAttendance([[['Date','Description','Status','Points','Remarks'],['Mon 7 Dec 2026 12:50PM - 1:30PM','','Present','2 / 2',''],['Thu 26 Nov 2026 1:50PM - 2:30PM','','Excused','1 / 2',''],['Thu 3 Dec 2026 1:50PM - 2:30PM','','?','? / 2',''],['Thu 10 Dec 2026 1:50PM - 2:30PM','','?','? / 2',''],['Mon 30 Nov 2026 3PM - 5PM','','Absent','0 / 2',''],['Mon 23 Nov 2026 3PM - 5PM','','Late','1 / 2','']],[['Taken sessions:','4'],['Percentage over taken sessions:','75.0%']]],now);
  assert.equal(d.counts.absent,1);assert.equal(d.counts.excused,1);assert.equal(d.counts.unrecorded_past,1);assert.equal(d.counts.unrecorded_future,1);assert.equal(d.counts.late,1);assert.equal(d.eligibility_risk,'unknown');
  assert.equal(d.source_summary['Percentage over taken sessions'],'75.0%');assert.equal(d.assessment_complete,false);
});
test('zero marked BEI-style report is incomplete, never an all-absent determination',()=>{
  const d=parseAttendance([[['Date','Status','Points'],['Mon 7 Dec 2026 3PM - 5PM','?','? / 2']],[['Taken sessions:','0'],['Percentage over taken sessions:','0.0%']]],now);
  assert.equal(d.counts.absent,0);assert.equal(d.counts.unrecorded_past,1);assert.equal(d.alerts[0].code,'PAST_SESSIONS_NOT_RECORDED');assert.equal(d.assessment_complete,false);
  assert.equal(sessionTime('Thu 31 Feb 2026 1PM - 2PM'),null);assert.equal(sessionTime('unknown'),null);
  assert.throws(()=>parseAttendance([[['Menu','Logout']]],now),/FORMAT_UNRECOGNIZED/);
});
