// Personal attendance report only. No mobile view handler or attendance submission is called.
class AttendanceError extends Error {constructor(code){super(code);this.code=code;}}
function sessionTime(raw){
  const months={jan:0,feb:1,mar:2,apr:3,may:4,jun:5,jul:6,aug:7,sep:8,sept:8,oct:9,nov:10,dec:11};
  const m=String(raw).match(/^(?:[A-Za-z]+\s+)?(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})\s+(\d{1,2})(?::(\d{2}))?\s*(AM|PM)\s*[-–]\s*(\d{1,2})(?::(\d{2}))?\s*(AM|PM)$/i);
  if(!m||months[m[2].toLowerCase()]===undefined)return null;const h=(n,ampm)=>Number(n)%12+(ampm.toUpperCase()==='PM'?12:0);
  if(+m[4]<1||+m[4]>12||+m[7]<1||+m[7]>12||+(m[5]??0)>59||+(m[8]??0)>59)return null;
  const start=Date.UTC(+m[3],months[m[2].toLowerCase()],+m[1],h(m[4],m[6])-8,+(m[5]??0)),end=Date.UTC(+m[3],months[m[2].toLowerCase()],+m[1],h(m[7],m[9])-8,+(m[8]??0));
  const check=new Date(start+8*3600000);if(check.getUTCDate()!==+m[1]||check.getUTCMonth()!==months[m[2].toLowerCase()]||end<=start)return null;return {start_ts:start/1000,end_ts:end/1000};
}
function parseAttendance(ts,now=Date.now()/1000){
  const sessions=[],summary={};let recognized=false;
  for(const table of ts){const hi=table.findIndex(r=>r.includes('Date')&&r.includes('Status')&&r.includes('Points'));
    if(hi>=0){recognized=true;const headers=table[hi];for(const row of table.slice(hi+1))if(row.length===headers.length){const c=Object.fromEntries(headers.map((k,i)=>[k,row[i]])),status=String(c.Status??'').trim(),lower=status.toLowerCase();
      const classification=/^(present|出席|已到)$/.test(lower)?'present':/^(absent|缺席|缺勤)$/.test(lower)?'absent':/^(late|迟到|遲到)$/.test(lower)?'late':/^(excused|准假|已准假)$/.test(lower)?'excused':'unrecorded_or_unknown';
      const date=sessionTime(c.Date),phase=date?(date.end_ts<now?'past':date.start_ts>now?'future':'in_progress'):'unknown';
      sessions.push({date:c.Date,status,classification,phase,points:c.Points??null,remarks:c.Remarks??null,...date});}}
    else for(const row of table)if(row.length===2&&/^(Taken sessions|Points over|Percentage over|Total number of sessions|Maximum possible)/i.test(row[0]))summary[row[0].replace(/:$/,'')]=row[1];
  }
  if(!recognized)throw new AttendanceError('ATTENDANCE_REPORT_FORMAT_UNRECOGNIZED');
  const counts={present:0,absent:0,late:0,excused:0,unrecorded_or_unknown:0,unrecorded_past:0,unrecorded_future:0,unrecorded_time_unknown:0};
  for(const s of sessions){counts[s.classification]++;if(s.classification==='unrecorded_or_unknown'){if(s.phase==='past')counts.unrecorded_past++;else if(s.phase==='future')counts.unrecorded_future++;else if(s.phase==='unknown')counts.unrecorded_time_unknown++;}}
  const alerts=[];if(counts.absent)alerts.push({code:'RECORDED_ABSENCE',count:counts.absent,meaning:'The source explicitly records Absent. Review the record and the course policy; no disciplinary threshold is inferred.'});
  if(counts.late)alerts.push({code:'RECORDED_LATENESS',count:counts.late,meaning:'The source explicitly records Late. No absence equivalence is inferred.'});
  if(counts.unrecorded_past)alerts.push({code:'PAST_SESSIONS_NOT_RECORDED',count:counts.unrecorded_past,meaning:'Past sessions have ? or an unrecognized status. Check with the instructor; these are not counted as absences.'});
  if(counts.unrecorded_time_unknown)alerts.push({code:'UNRECOGNIZED_SESSION_TIME',count:counts.unrecorded_time_unknown,meaning:'The session time could not be classified; no past/future or absence inference was made.'});
  return {session_count:sessions.length,counts,source_summary:summary,alerts,sessions,reported_statuses:[...new Set(sessions.map(s=>s.status))],read_complete:true,assessment_complete:counts.unrecorded_or_unknown===0,eligibility_risk:'unknown',policy:'Excused is separate from Absent. Unknown and future sessions are never absences. Source percentages are points summaries, not an inferred attendance rate. No school absence limit has been assumed.'};
}
export {AttendanceError,parseAttendance,sessionTime};
