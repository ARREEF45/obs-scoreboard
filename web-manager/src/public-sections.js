import {groupOf,groupButtons,groupNames} from './fixtures.js';
import {escapeHTML as esc} from './ui.js';
import {playerStats,standings} from './domain.js';
import {qualificationTable} from './qualification-table.js';
import {groupStandingsHTML} from './group-standings.js';

const heading=(title,count)=>`<div class="fixture-heading"><div><span class="fixture-eyebrow">MATCH CENTRE</span><h2>${esc(title)}</h2></div><span class="fixture-total">${count}</span></div>`;
const kit=color=>/^#[a-f0-9]{6}$/i.test(color)?`<i class="kit-dot" style="background:${color}"></i>${color}`:'—';

export function publicSection(data,tab,group,teamId,crest,table){
 const {competition:c,players,matches,events}=data;
 const names=groupNames(data);
 const games=group?matches.filter(m=>groupOf(m)===group):matches;
 const ids=new Set(games.flatMap(m=>[m.home_id,m.away_id]));
 const teams=data.teams.filter(t=>!group||ids.has(t.id));
 const chips=groupButtons(names,{group});
 const selected=data.teams.find(t=>t.id===teamId);
 if(tab==='teams'&&selected){
   const roster=players.filter(p=>p.team_id===selected.id&&p.active).sort((a,b)=>String(a.number).localeCompare(String(b.number),'th',{numeric:true}));
   return `<button class="team-back" data-tab="teams">← กลับรายชื่อทีม</button>
    <article class="panel team-profile"><div>${crest(selected)}<div style="min-width:0"><h2>${esc(selected.name)}</h2>
    <div class="coach-name"><strong>ผู้คุมทีม</strong> ${esc(selected.coach?.trim()||'ยังไม่ระบุ')}</div></div></div>
    <dl>
    <div><dt>ชุดเหย้า</dt><dd>${kit(selected.home_color)}</dd></div>
    <div><dt>ชุดเยือน</dt><dd>${kit(selected.away_color)}</dd></div></dl></article>
    ${heading('รายชื่อนักเตะ',roster.length+' คน')}
    <div class="panel">${roster.length?table(['เบอร์','นักเตะ','ตำแหน่ง'],roster.map(p=>[esc(p.number||'—'),esc(p.name),esc(p.position||'—')])):'ยังไม่มีรายชื่อนักเตะ'}</div>`;
 }
 if(tab==='teams')return heading('ทีม / นักเตะ',teams.length+' ทีม')+chips+
   '<div class="club-grid">'+(teams.map(t=>`<article>${crest(t)}<h3>${esc(t.name)}</h3><button data-club="${esc(t.id)}" aria-label="รายละเอียด ${esc(t.name)}">รายละเอียด <span aria-hidden="true">→</span></button></article>`).join('')||'ยังไม่มีทีม')+'</div>';
 if(tab==='standings'){
   const grouped=groupStandingsHTML(c,data.teams,matches,events,group);
   return heading('ตารางคะแนน',teams.length+' ทีม')+chips+
     '<p class="section-note">คำนวณจากนัดที่จบการแข่งขันแล้ว</p>'+
     (grouped??`<div class="panel">${qualificationTable(standings(c,teams,games,events),c)}</div>`);
 }
 const stats=playerStats(players.filter(p=>!group||ids.has(p.team_id)),games,events,c.id);
 const clubs=new Map(teams.map(t=>[t.id,t.name]));
 return heading('สถิตินักเตะ',stats.length+' คน')+chips+
   '<p class="section-note">นับจากเหตุการณ์ที่บันทึกในนัดที่กำลังแข่งและจบแล้ว</p><div class="panel">'+
   (stats.length?table(['นักเตะ','ทีม','ประตู','แอสซิสต์','เหลือง','แดง','เข้าประตูตัวเอง'],stats.map(p=>[esc(p.name),esc(clubs.get(p.team_id)),p.goals,p.assists,p.yellow,p.red,p.own_goals])):'ยังไม่มีข้อมูลนักเตะ')+'</div>';
}
