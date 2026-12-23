const thaiDay=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Bangkok'});
function monday(kickoff){
  if(!kickoff||!Number.isFinite(Date.parse(kickoff)))return null;
  const date=new Date(thaiDay.format(new Date(kickoff))+'T00:00:00Z');
  return date.getTime()-(date.getUTCDay()+6)%7*86400000;
}

export function fixtureIndex(matches){
  const starts=new Map();
  const rows=matches.map(m=>{
    const day=monday(m.kickoff);
    if(day!==null)starts.set(m.competition_id,Math.min(starts.get(m.competition_id)??Infinity,day));
    return {m,day,group:m.stage==='knockout'?'':String(m.group_name??'').trim()};
  });
  for(const row of rows)row.week=row.day===null?'pending':String(1+(row.day-starts.get(row.m.competition_id))/604800000);
  return rows;
}
