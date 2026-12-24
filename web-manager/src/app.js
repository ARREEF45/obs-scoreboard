import {memberEditor,signupForm} from './members.js';
import './mobile-sidebar.css';
import {sidebarOpen,closeSidebar} from './mobile-sidebar.js';
import {qualificationTable} from './qualification-table.js';
import {teamDirectory,teamResults} from './team-directory.js';
import "./style.css";
import {appName,actionButton,icon,competitionCrest} from './ui.js';
import {competitionList} from './competition-list.js';
import {competitionTools} from './competition-tools.js';
import {competitionLabel,competitionTree,stageLabel,normalizeGroupMatches} from './tournaments.js';
import {groupStandingsHTML} from './group-standings.js';
import { broadcastEventsHTML, emptyEventsHTML } from './broadcast-events.js';
import { clockText } from './match-clock.js';
import { recoveryRequested, recoveryForm, requestRecovery } from "./recovery.js";
import {
  client,
  config,
  configure,
  fetchAll,
  save,
  remove,
  logoURL,
  uploadLogo,
} from "./api.js";
import {
  score,
  standings,
  playerStats,
  kindLabels,
  statusLabels,
} from "./domain.js";
const $ = (s) => document.querySelector(s),
  escape = (s) =>
    String(s ?? "").replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );
let db = {
    teams: [],
    players: [],
    competitions: [],
    entries: [],
    matches: [],
    lineups: [],
    events: [],
  },
  user,
  view = "dashboard",
  competition = "",
  matchId = "",
  tab = "events",
  busy = false,
  lastSync = "",
  timer,
  noticeTimer;
const teamFilters={query:"",status:""};
let rosterTeam='',rosterSquad='',statsSquad='';
let playerQuery='';
const normalizeName=value=>value.trim().normalize().toLowerCase().replace(/\s+/g,' ');
function rosterResults(){
  const rows=rosterRows();
  if(playerQuery&&!rows.length)return '<p class="empty">ไม่พบนักเตะที่ตรงกับคำค้นและตัวกรอง</p>';
  return (playerQuery?'<p class="muted">พบ '+rows.length+' คน</p>':'')+
    table(["เบอร์","ชื่อ","ทีม","ชุดนักเตะ","ตำแหน่ง","สถานะ",""],rows,rosterHeader);
}
document.addEventListener('input',e=>{
  if(e.target.id!=='player-search')return;
  playerQuery=e.target.value;
  $('#player-results').innerHTML=rosterResults();
});
const rosterSort={column:-1,direction:1};
const rosterCollator=new Intl.Collator('th',{numeric:true,sensitivity:'base'});
function rosterHeader(label,index){
  if(!label)return '<th scope="col" aria-label="จัดการ"></th>';
  const active=index===rosterSort.column,asc=rosterSort.direction===1;
  const order=active?(asc?'ascending':'descending'):'none';
  return `<th scope="col" aria-sort="${order}"><button type="button" data-action="sort-players" data-id="${index}">${label} <span aria-hidden="true">${active?(asc?'↑':'↓'):'↕'}</span></button></th>`;
}
function rosterRows(){
  const teams=new Map(db.teams.map(t=>[t.id,t.name]));
  const query=normalizeName(playerQuery);
  const rows=db.players.filter(p=>normalizeName(p.name).includes(query)&&(!rosterTeam||p.team_id===rosterTeam)&&(!rosterSquad||p.squads?.includes(rosterSquad)))
    .map(p=>({id:p.id,values:[shirtNumber(p,rosterSquad),p.name,teams.get(p.team_id),p.squads?.map(n=>p.squad_numbers?.[n]?n+' #'+shirtNumber(p,n):n).join(', '),p.position,p.active?'ใช้งาน':'พักใช้งาน']}));
  const {column,direction}=rosterSort;
  if(column>=0)rows.sort((a,b)=>{
    const left=a.values[column],right=b.values[column];
    if(!left||!right)return Number(!left)-Number(!right);
    return direction*rosterCollator.compare(left,right);
  });
  return rows.map(({values,id})=>{
    const cells=values.map(escape);
    cells[3]||='—';
    return [...cells,button('แก้ไข','edit-players',id)];
  });
}
const squadOptions=(names,current='')=>options(names.map(name=>({id:name,name})),current,'ทุกชุด');
const logos = new Map(),
  labels = {
    dashboard: "ภาพรวม",
    teams: "ทีมทั้งหมด",
    players: "นักเตะ",
    competitions: "รายการแข่งขัน",
    matches: "โปรแกรมการแข่งขัน",
    standings: "ตารางคะแนน",
    stats: "สถิตินักเตะ",
    sponsors: "จัดการโฆษณา",
    settings: "ตั้งค่า / นำเข้าข้อมูล",
  };
const team = (id) => db.teams.find((t) => t.id === id),
  player = (id) => db.players.find((p) => p.id === id),
  match = () => db.matches.find((m) => m.id === matchId),
  comp = () => db.competitions.find((c) => c.id === competition);
const button = (label,action,id='',cls='') => {
 const c=db.competitions.find(c=>c.id===id);
 if(['members','delete-competition','child-competition','copy-season','publish'].includes(action)&&c&&c.owner_id!==user?.id)return '';
 if(action==='edit-teams'&&id&&team(id)?.owner_id!==user?.id)return '';
 if(action==='edit-players'&&id&&player(id)?.owner_id!==user?.id)return '';
 const fixtureIcon=({schedule:'calendar',match:'eye',result:'chart','edit-matches':id?'edit':'plus','delete-match':'trash'})[action];
 if(fixtureIcon)return `<button type="button" class="${cls} icon-button" data-action="${action}" data-id="${escape(id)}" title="${escape(label)}" aria-label="${escape(label)}" style="display:inline-flex;align-items:center;justify-content:center;min-width:40px;min-height:40px;padding:8px;margin:2px">${icon(fixtureIcon)}</button>`;
 return actionButton(label,action,id,cls);
};
const badge = (s) =>
  `<span class="badge ${s === "live" ? "live" : ""}">${statusLabels[s] || escape(s)}</span>`;
const date = (s) =>
  s
    ? new Date(s).toLocaleString("th-TH", {
        timeZone: "Asia/Bangkok",
        dateStyle: "medium",
        timeStyle: "short",
      })
    : "ยังไม่กำหนดเวลา";
const crest = (id) =>
  logos.get(team(id)?.logo_path)
    ? `<img class="crest" src="${escape(logos.get(team(id).logo_path))}" alt="">`
    : '<span class="crest" style="display:inline-grid;place-items:center;font-size:24px">⚽</span>';
function notify(text, error = false) {
  $("#notice").textContent = text;
  $("#notice").classList.toggle("error", error);
  $("#notice").style.display = "block";
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(
    () => ($("#notice").style.display = "none"),
    error ? 10000 : 4500,
  );
}
function message(error) {
  if(error.message?.includes('squad_numbers'))return 'กรุณาติดตั้ง SQL 013_shirt_numbers.sql ก่อนบันทึกเบอร์แยกรุ่น';
  if(error.message?.includes('fm_save_entries')&&error.code==='PGRST202')return 'กรุณาติดตั้ง SQL 012_entry_squads.sql';
  if(error.message?.includes('ENTRY_CONFLICT'))return 'รายชื่อทีมเปลี่ยนแล้ว กรุณารีเฟรชก่อนบันทึก';
  if(/SQUAD_LINEUP_CONFLICT|PLAYER_OUTSIDE_SQUAD/.test(error.message))return 'มีผู้เล่นนอกชุดที่เลือก กรุณาตรวจรายชื่อตัวจริงและสำรองของนัดที่ยังไม่จบ';
  if(error.message?.includes('SQUAD_IN_USE'))return 'กรุณาย้ายนักเตะออกก่อนลบหรือเปลี่ยนชื่อชุด';
  if(error.message?.includes('INVALID_SQUADS'))return 'ชื่อชุดต้องไม่ซ้ำกัน ชื่อละไม่เกิน 40 ตัวอักษร สูงสุด 64 ชุด';
  if(error.code==='PGRST204'&&error.message?.includes('squads'))return 'กรุณาติดตั้ง SQL 011_team_squads.sql';
  if(error.code==='PGRST204'&&error.message?.includes('logo_data'))return 'กรุณาติดตั้ง SQL 008_competition_logos.sql เพื่อบันทึกโลโก้รายการ';
  if(error.code==='PGRST204'||error.code==='PGRST202')return 'ฐานข้อมูลยังไม่รองรับส่วนนี้ กรุณาติดตั้ง SQL 005_competition_structure.sql หลังไฟล์ 004 แล้วรีเฟรช';
  if (error.code === "23503")
    return "ข้อมูลนี้เชื่อมกับนักเตะ รายชื่อ หรือเหตุการณ์ในแมตช์แล้ว กรุณาตรวจรายการที่เกี่ยวข้อง";
  if (error.code === "23505")
    return "มีข้อมูลนี้แล้ว กรุณาตรวจชื่อทีม/ทีมที่ลงทะเบียน";
  return error.message || String(error);
}
async function perform(work) {
  if (busy) return;
  busy = true;
  document.querySelectorAll("button").forEach((b) => (b.disabled = true));
  try {
    await work();
  } catch (e) {
    notify(message(e), true);
  } finally {
    busy = false;
    document.querySelectorAll("button").forEach((b) => (b.disabled = false));
  }
}
async function refresh(quiet = false) {
  if(quiet&&sidebarOpen())return;
  if(quiet&&document.activeElement?.id==='team-search')return;
  if (!client || !user) return;
  try {
    const loadingUser=user.id;
    const {error:inviteError}=await client.rpc('fm_accept_competition_invites');
    if(inviteError&&inviteError.code!=='PGRST202')throw inviteError;
    const next = await fetchAll();
    if(user?.id!==loadingUser)return;
    db = next;
    normalizeGroupMatches(db.matches,db.competitions);
    await Promise.all(
      db.teams.map(async (t) => {
        if (t.logo_path) logos.set(t.logo_path, await logoURL(t.logo_path));
      }),
    );
    if (competition && !comp()) competition = "";
    lastSync = new Date().toLocaleTimeString("th-TH");
    if(quiet && document.activeElement?.id==='player-search'){
      $('#player-results').innerHTML=rosterResults();
      return;
    }
    if(quiet && document.activeElement?.id==='match-team-search'){
      $('#match-results').innerHTML=fixtureResults();
      return;
    }
    render();
  } catch (e) {
    if (!quiet) throw e;
    const el = $(".connection");
    if (el) el.textContent = "ขาดการเชื่อมต่อ — กำลังลองใหม่";
  }
}
function options(rows, value = "", blank = "เลือก…") {
  return (
    `<option value="">${blank}</option>` +
    rows
      .map(
        (r) =>
          `<option value="${escape(r.id)}" ${r.id === value ? "selected" : ""}>${escape(r.name)}</option>`,
      )
      .join("")
  );
}
function chooseCompetition() {
  return `<select id="competition-filter" aria-label="รายการแข่งขัน">${options(competitionTree(db.competitions).map(c=>({...c,name:"  ".repeat(c.depth)+(c.depth?"↳ ":"")+competitionLabel(c)})), competition, "ทุกรายการ")}</select>`;
}
function table(headers, rows, header = h => `<th>${h}</th>`) {
  return rows.length
    ? `<div class="table-wrap"><table><thead><tr>${headers.map(header).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((v) => `<td>${v}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`
    : '<div class="empty">ยังไม่มีข้อมูลในส่วนนี้</div>';
}
function render() {
  if (!user) return;
  closeSidebar(false);
  const title = view === "match" ? "จัดการแมตช์" : labels[view];
  $("#app").innerHTML =
    `<div class="shell"><button type="button" class="sidebar-backdrop" aria-label="ปิดเมนู" tabindex="-1"></button><aside id="app-sidebar" aria-label="เมนูหลัก"><button type="button" id="mobile-menu-close" class="mobile-menu-close" aria-label="ปิดเมนู">×</button><div class="brand">${icon("trophy")}<span>${appName}<small>FOOTBALL TOURNAMENT MANAGER</small></span></div><nav>${Object.entries(
      labels,
    )
      .map(([key, label]) =>
        button(label, "nav", key, view === key ? "active" : ""),
      )
      .join(
        "",
      )}</nav><footer class="sidebar-credit"><div class="sidebar-about">ฐานข้อมูลฟุตบอลของคุณ<small>Supabase · OBS Scoreboard</small></div><div class="credit-card"><span class="credit-avatar" aria-hidden="true">AJ</span><span class="credit-details"><small>จัดทำโดย</small><strong>นายอารีฟ เจะแต</strong></span><div class="credit-social"><a href="https://www.facebook.com/arif.J04" target="_blank" rel="noopener noreferrer" aria-label="Facebook" title="Facebook"><svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M13.5 22v-9h3l.5-3.5h-3.5V7.3c0-1 .3-1.8 1.8-1.8H17V2.4c-.8-.1-1.6-.2-2.4-.2-2.5 0-4.1 1.5-4.1 4.3v3H8V13h2.5v9z"/></svg></a><a href="https://line.me/ti/p/~rif_com" target="_blank" rel="noopener noreferrer" aria-label="LINE" title="LINE"><svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M22 10.5C22 5.8 17.5 2 12 2S2 5.8 2 10.5c0 4.2 3.6 7.7 8.5 8.4.3.1.5.3.5.6l-.2 2c0 .4.2.6.6.4C17.5 18.5 22 14.6 22 10.5Z"/><path fill="none" stroke="#14263a" stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round" d="M5.5 8.5v4h2M9 8.5v4M11 12.5v-4l2.5 4v-4M18 8.5h-2.5v4H18m-2.5-2H18"/></svg></a></div></div></footer></aside><main><button type="button" id="mobile-menu-toggle" class="mobile-menu-toggle" aria-controls="app-sidebar" aria-expanded="false"><svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 6h18M3 12h18M3 18h18"/></svg>เมนู</button><header><div><h1>${title}</h1><small>จัดการการแข่งขัน เชื่อมข้อมูลทุกอุปกรณ์</small></div><div class="actions"><span class="connection"><i class="status-dot"></i>ซิงค์ ${lastSync}</span>${button("รีเฟรช", "refresh")}${button("ออกจากระบบ", "logout")}</div></header><div id="content">${content()}</div></main></div>`;
}
import {fixtureIndex} from './fixture-filters.js';
let matchQuery='',matchGroup='',matchWeek='',filterCompetition;
function indexedGames(){
  return fixtureIndex(db.matches.filter(m=>!competition||m.competition_id===competition));
}
function matchFilters(){
  if(filterCompetition!==competition){filterCompetition=competition;matchGroup=matchWeek=''}
  const rows=indexedGames();
  const groups=[...new Set(rows.map(r=>r.group).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'th',{numeric:true}));
  if(groups.length<2||!groups.includes(matchGroup))matchGroup='';
  const weeks=[...new Set(rows.filter(r=>!matchGroup||r.group===matchGroup).map(r=>r.week))]
    .sort((a,b)=>a==='pending'?1:b==='pending'?-1:Number(a)-Number(b));
  if(!weeks.includes(matchWeek))matchWeek='';
  const picker=(id,title,all,values,current,label)=>`<div class="fixture-badges" role="group" id="${id}" aria-label="${title}">
    <strong>${title}</strong>${['',...values].map(v=>`<button type="button" value="${escape(v)}" aria-controls="match-results" aria-pressed="${current===v}">${escape(v?label(v):all)}</button>`).join('')}</div>`;
  return (groups.length>1?picker('match-group','กลุ่ม','ทุกกลุ่ม',groups,matchGroup,g=>'กลุ่ม '+g):'')+
    picker('match-week','สัปดาห์การแข่งขัน','ทุกสัปดาห์',weeks,matchWeek,w=>w==='pending'?'รอกำหนดวัน':'สัปดาห์ที่ '+w);
}
document.addEventListener('click',e=>{
  const badge=e.target.closest('.fixture-badges button');
  if(!badge)return;
  const id=badge.parentElement.id;
  if(id==='match-group')matchGroup=badge.value;
  else matchWeek=badge.value;
  $('#match-filters').innerHTML=matchFilters();
  $('#'+id+' [aria-pressed="true"]')?.focus({preventScroll:true});
  $('#match-results').innerHTML=fixtureResults();
});
function fixtureResults(){
  const query=matchQuery.trim().normalize().toLowerCase();
  const teams=new Set(db.teams.filter(t=>t.name.normalize().toLowerCase().includes(query)).map(t=>t.id));
  const rows=indexedGames().filter(({m,group,week})=>(!matchGroup||matchGroup===group)&&(!matchWeek||matchWeek===week)&&
    (!query||teams.has(m.home_id)||teams.has(m.away_id))).map(r=>r.m);
  const filtered=query||matchGroup||matchWeek;
  if(filtered&&!rows.length)return '<p class="empty">ไม่พบคู่แข่งขันที่ตรงกับตัวกรอง</p>';
  return (filtered?'<p class="muted">พบ '+rows.length+' คู่</p>':'')+matchRows(rows);
}
document.addEventListener('input',e=>{
  if(e.target.id!=='match-team-search')return;
  matchQuery=e.target.value;
  $('#match-results').innerHTML=fixtureResults();
});
function matchNumber(p,m){
  return shirtNumber(p,db.entries.find(e=>e.competition_id===m.competition_id&&e.team_id===p?.team_id)?.squad);
}
function matchRows(list) {
  return table(
    ["วัน / เวลา (ไทย)", "รายการ / นัด", "คู่แข่งขัน", "สกอร์", "สถานะ", ""],
    list
      .sort((a, b) => (a.kickoff || "9999").localeCompare(b.kickoff || "9999"))
      .map((m) => {
        const s = score(m, db.events);
        return [
          date(m.kickoff),
          `${escape(competitionLabel(db.competitions.find((c) => c.id === m.competition_id)))} · ${escape(stageLabel(m))}`,
          `${escape(team(m.home_id)?.name)} — ${escape(team(m.away_id)?.name)}`,
          `<span class="score">${s.home} : ${s.away}</span>`,
          badge(m.status),
          button("เปิดแมตช์", "match", m.id) +
            button("บันทึกผล", "result", m.id) +
            button("แก้ไข", "edit-matches", m.id) +
            (view === "matches" ? button("ลบคู่นี้", "delete-match", m.id, "danger") : ""),
        ];
      }),
  );
}
function content() {
  if(view==='sponsors')return `<section class="panel"><h2>พื้นที่โฆษณาหน้าสาธารณะ</h2>
    <p>เพิ่มได้หลายโฆษณาและหลายตำแหน่ง · แสดงเฉพาะรายการที่เปิดเผยต่อสาธารณะ</p>
    ${table(['รายการแข่งขัน','สถานะรายการ',''],db.competitions.map(c=>[escape(competitionLabel(c)),c.is_public?'สาธารณะ':'ส่วนตัว',button('ตั้งค่าโฆษณา','sponsor',c.id,'primary')]))}</section>`;
  if (view === "dashboard")
    return `<div class="metrics">${[
      ["ทีม", db.teams.filter((t) => !t.archived).length],
      ["นักเตะ", db.players.filter((p) => p.active).length],
      ["โปรแกรมแข่งขัน", db.matches.length],
      ["ประตู", db.events.filter((e) => e.kind === "goal").length],
    ]
      .map(
        ([label, n]) =>
          `<div class="metric"><small>${label}</small><strong>${n}</strong></div>`,
      )
      .join(
        "",
      )}</div><div class="panel"><div class="toolbar"><h2>การแข่งขันที่กำลังจะมาถึง</h2>${button("จัดโปรแกรม", "nav", "matches", "primary")}</div>${matchRows(db.matches.filter((m) => ["scheduled", "live", "postponed"].includes(m.status)).slice(0, 10))}</div>`;
  if (view === "teams") return teamDirectory(db,crest,button,teamFilters);
  if (view === "players") {
    if(!team(rosterTeam))rosterTeam='';
    const names=[...new Set(db.teams.filter(t=>!rosterTeam||t.id===rosterTeam).flatMap(t=>t.squads||[]))];
    if(!names.includes(rosterSquad))rosterSquad='';
    return `<div class="panel"><div class="toolbar"><h2>รายชื่อนักเตะทั้งหมด</h2>${button("+ เพิ่มนักเตะ", "edit-players", "", "primary")}</div>
      <label>ค้นหานักเตะ<input type="search" id="player-search" value="${escape(playerQuery)}" placeholder="พิมพ์ชื่อหรือนามสกุล" aria-controls="player-results"></label>
      <div class="form-row"><label>ทีม<select id="roster-team">${options(db.teams,rosterTeam,'ทุกทีม')}</select></label><label>ชุดนักเตะ<select id="roster-squad">${squadOptions(names,rosterSquad)}</select></label></div>
      ${rosterTeam?button("ส่งออกรายชื่อทั้งชุดไป Control","copy-squad",rosterTeam):'<p class="form-help">เลือกทีมเพื่อส่งออกรายชื่อไป Control</p>'}
      <div id="player-results">${rosterResults()}</div></div>`;
  }
  if (view === "competitions") return competitionList(db,button,user.id);
  if (view === "matches")
    return `<div class="panel"><div class="toolbar">${chooseCompetition()}<div class="actions">${button("สร้างโปรแกรม / นัดถัดไป", "schedule")}${button("+ เพิ่มแมตช์", "edit-matches", "", "primary")}</div></div>
      <label for="match-team-search">ค้นหาชื่อทีม</label>
      <input type="search" id="match-team-search" placeholder="พิมพ์ชื่อทีมเหย้าหรือทีมเยือน" value="${escape(matchQuery)}" aria-controls="match-results">
      <div id="match-filters">${matchFilters()}</div>
      <div id="match-results">${fixtureResults()}</div></div>`;
  if (view === "standings") {
    const c = comp();
    const grouped=groupStandingsHTML(c,db.teams,db.matches,db.events);
    if(grouped!==null)return `<div class="toolbar">${chooseCompetition()}</div>${grouped}`;
    const rows = c
      ? standings(
          c,
          db.teams.filter((t) =>
            db.entries.some(
              (e) => e.team_id === t.id && e.competition_id === c.id,
            ),
          ),
          db.matches,
          db.events,
        )
      : [];
    return `<div class="panel"><div class="toolbar">${chooseCompetition()}<small>เฉพาะนัดจบแล้ว · คะแนน → ผลต่าง → ประตูได้ → ชื่อทีม</small></div>${
      c
        ? qualificationTable(rows,c)
        : '<div class="empty">เลือกรายการแข่งขันเพื่อดูตารางคะแนน</div>'
    }</div>`;
  }
  if (view === "stats")
    return `<div class="panel"><div class="toolbar">${chooseCompetition()}<label>กรองนักเตะตามชุดปัจจุบัน<select id="stats-squad">${squadOptions([...new Set(db.players.flatMap(p=>p.squads||[]))],statsSquad)}</select></label><small>นัดกำลังแข่งและจบแล้ว · แอสซิสต์ผูกกับประตู</small></div>${table(
      [
        "นักเตะ",
        "ทีม",
        "ประตู",
        "แอสซิสต์",
        "ใบเหลือง",
        "ใบแดง",
        "เข้าประตูตัวเอง",
      ],
      playerStats(db.players, db.matches, db.events, competition).filter(p=>!statsSquad||player(p.id)?.squads?.includes(statsSquad)).map((p) => [
        escape(p.name),
        escape(team(p.team_id)?.name),
        p.goals,
        p.assists,
        p.yellow,
        p.red,
        p.own_goals,
      ]),
    )}</div>`;
  if (view === "settings")
    return `<div class="panel"><h2>ฐานข้อมูลกลาง</h2><p>คอมและมือถือใช้เว็บนี้และเข้าสู่ระบบด้วยบัญชีเดียวกัน ข้อมูลทั้งหมดเก็บใน Supabase</p><p class="muted">${escape(config.url)} · ${escape(user.email)}</p><div class="actions">${button("ดาวน์โหลดข้อมูล JSON", "backup")}${button("นำเข้าคลังทีมจาก Portable", "import")}</div><p class="form-help">นำเข้าไฟล์ scoreboard-team-database.json หรือ .scoreboard-state.json ทีมชื่อซ้ำจะข้าม เพื่อไม่ทับข้อมูลเดิม</p></div><div class="panel"><h2>ใช้กับ OBS Portable</h2><p>เปิดแมตช์ → จัดรายชื่อ → ดาวน์โหลดไฟล์แมตช์ OBS แล้ว Import แมตช์ในหน้า Control เดิม การดาวน์โหลดเป็นภาพรวมข้อมูล ณ เวลานั้น ยังไม่ซิงค์ OBS อัตโนมัติ</p></div>`;
  if (view === "match") return matchContent();
  return "";
}
function matchContent() {
  const broadcastLabel = match()?.obs_result?.source==='manual' ? 'ผลที่บันทึกบนเว็บ' : 'ผลจาก Control / OBS';
  const broadcastNote = 'สกอร์รวมและสถิตินักเตะแยกกัน สถิตินักเตะอ้างอิงเหตุการณ์ที่บันทึกบนเว็บ';
  const m = match();
  if (!m) return '<div class="empty">ไม่พบแมตช์</div>';
  const s = score(m, db.events);
  const events = db.events
    .filter((e) => e.match_id === m.id)
    .sort((a, b) => a.minute - b.minute || a.added - b.added);
  return `${m.obs_synced_at ? `<p class="form-help">${escape(broadcastLabel)} / ${date(m.obs_synced_at)}<br>${escape(broadcastNote)}</p>` : ""}<div class="toolbar">${button("← โปรแกรมการแข่งขัน", "nav", "matches")}<div class="actions">${badge(m.status)}${button("แก้ไขเวลา / สถานะ", "edit-matches", m.id)}${button("ดาวน์โหลดแมตช์ OBS", "obs", m.id)}${button("บันทึกผล", "result", m.id)}</div></div><div class="match-head"><div>${crest(m.home_id)}${escape(team(m.home_id)?.name)}</div><div><span class="score">${s.home} : ${s.away}</span><div class="match-clock" data-match-clock="${escape(m.id)}"></div><div>${date(m.kickoff)}</div><small>${escape(m.venue)}</small></div><div>${crest(m.away_id)}${escape(team(m.away_id)?.name)}</div></div><div class="tabs">${button("เหตุการณ์ / ผลการแข่งขัน", "tab", "events", tab === "events" ? "active" : "")}${button("ตัวจริง / ตัวสำรอง", "tab", "lineups", tab === "lineups" ? "active" : "")}</div>${
    tab === "lineups"
      ? `<div class="two">${[m.home_id, m.away_id]
          .map(
            (id) =>
              `<div class="panel"><h2>${escape(team(id)?.name)}</h2><p class="muted">${db.lineups.filter((l) => l.match_id === m.id && l.team_id === id && l.role === "starter").length}/11 ตัวจริง</p>${button("จัดผู้เล่นนัดนี้", "lineup", id, "primary")}${button("ส่งออกรายชื่อนัดนี้ไป Control","copy-lineup",id)}${table(
                ["เบอร์", "นักเตะ", "สถานะ"],
                db.lineups
                  .filter((l) => l.match_id === m.id && l.team_id === id)
                  .map((l) => [
                    escape(matchNumber(player(l.player_id),m)),
                    escape(player(l.player_id)?.name),
                    l.role === "starter" ? "ตัวจริง" : "สำรอง",
                  ]),
              )}</div>`,
          )
          .join("")}</div>`
      : `<div class="panel"><div class="toolbar"><h2>เหตุการณ์ในแมตช์</h2>${button("+ บันทึกประตู / ใบ", "event", "", "primary")}</div><p class="form-help">ประตูจะเพิ่มสกอร์อัตโนมัติ เลือกผู้จ่ายเพื่อบันทึกแอสซิสต์ · หากยังไม่ระบุผู้ยิง สามารถเลือก “ไม่ระบุ” ได้</p>${broadcastEventsHTML(m, db.teams)}${events.map((e) => `<div class="event-row"><time>${e.minute}${e.added ? "+" + e.added : ""}′</time><div class="desc"><strong>${kindLabels[e.kind]}</strong> · ${escape(player(e.player_id)?.name || team(e.team_id)?.name)}<div class="muted">${escape(team(e.team_id)?.name)}${e.assist_id ? " · แอสซิสต์: " + escape(player(e.assist_id)?.name) : ""}</div></div>${button("แก้ไข", "event", e.id)}${button("ลบ", "delete-event", e.id, "danger")}</div>`).join("") || (broadcastEventsHTML(m, db.teams) ? "" : emptyEventsHTML(s, m.obs_result?.source === "manual" ? "manual" : !!m.obs_synced_at))}</div>`
  }`;
}
function modal(title, body, onSave) {
  const d = $("#modal");
  d.innerHTML = `<form id="modal-form"><h2>${escape(title)}</h2>${body}<div class="actions"><button type="button" data-action="close">ยกเลิก</button><button class="primary" type="submit">บันทึก</button></div></form>`;
  d.showModal();
  $("#modal-form").onsubmit = (e) => {
    e.preventDefault();
    perform(async () => {
      await onSave(new FormData(e.target));
      d.close();
      await refresh();
      notify("บันทึกเรียบร้อย");
    });
  };
}
const input = (name, label, value = "", type = "text", extra = "") =>
  `<label for="f-${name}">${label}</label><input id="f-${name}" name="${name}" type="${type}" value="${escape(value)}" ${extra}>`;
const select = (name, label, rows, value = "", blank = "เลือก…", required = true) =>
  `<label for="f-${name}">${label}</label><select id="f-${name}" name="${name}" ${required ? "required" : ""}>${options(rows, value, blank)}</select>`;
async function sponsorEditor(id){
  const {data,error}=await client.rpc('fm_sponsor',{p_id:id,p_edit:true});
  if(error)throw Error('ตรวจสอบการติดตั้ง SQL 015 และ 016 ใน Supabase');
  const initial=data?.ads??(data&& (data.image||data.client)?[data]:[]);
  const positions={header:'ใต้ชื่อรายการ',tabs:'เหนือเมนู',top:'เหนือเนื้อหา',bottom:'ใต้เนื้อหา'};
  const list=document.createElement('div');
  modal('โฆษณา · '+competitionLabel(db.competitions.find(t=>t.id===id)),
    '<p>เรียงจากบนลงล่างในแต่ละตำแหน่ง · กดบันทึกเพื่อใช้การเปลี่ยนแปลงทั้งหมด</p><div id="ad-list"></div><button type="button" class="primary" id="add-ad">＋ เพิ่มโฆษณา</button>',
    async ()=>{
      const ads=[];
      for(const row of list.children){
        const c=row.read();
        if(c.start&&c.end&&c.start>c.end)throw Error('ตรวจสอบช่วงวันของ '+c.alt);
        if(c.mode==='affiliate'&&(!validImage(c.image)||!https(c.link)))throw Error('ตรวจสอบลิงก์รูปและลิงก์ปลายทางของ '+c.alt);
        if(c.mode==='adsense'&&(!/^ca-pub-\d{16}$/.test(c.client)||!/^\d+$/.test(c.slot)))throw Error('ตรวจสอบรหัส AdSense ของ '+c.alt);
        ads.push(c);
      }
      const {error}=await client.rpc('fm_save_sponsor',{p_id:id,p_config:{ads}});
      if(error)throw Error(error.message==='Reload Manager'?'โหลดหน้า Manager ใหม่':error.message+' · ตรวจสอบ SQL 016');
    });
  $('#ad-list').append(list);
  const https=v=>{try{return /^https:\/\//.test(v)&&new URL(v).protocol==='https:'}catch{return false}};
  const validImage=v=>https(v)||/^data:image\/(png|jpeg|webp);base64,/.test(v);
  function add(c={}){
    const row=document.createElement('details');
    row.style.cssText='border:1px solid #ccd9df;border-radius:14px;padding:14px;margin-bottom:12px';
    row.innerHTML=`<summary style="cursor:pointer;font-weight:700"></summary>
      <label><input type="checkbox" style="width:auto" data-k="enabled"> เปิดแสดง</label>
      <label>ชื่อโฆษณา / คำอธิบายภาพ<input data-k="alt" placeholder="ชื่อผู้สนับสนุน"></label>
      <div class="form-row"><label>ประเภท<select data-k="mode"><option value="affiliate">แบนเนอร์ / Affiliate</option><option value="adsense">Google AdSense</option></select></label>
      <label>ตำแหน่ง<select data-k="position">${Object.entries(positions).map(([k,v])=>'<option value="'+k+'">'+v+'</option>').join('')}</select></label></div>
      <div class="banner"><label>ลิงก์รูปแบนเนอร์<input data-k="image" placeholder="https://…/banner.jpg"></label>
      <img hidden referrerpolicy="no-referrer" alt="ตัวอย่างรูป" style="max-width:100%;max-height:160px">
      <small class="warning"></small><label>ลิงก์เมื่อคลิก<input data-k="link" placeholder="https://…"></label></div>
      <div class="google"><label>วางโค้ดหน่วยโฆษณา AdSense เพื่ออ่านรหัส หรือกรอกเอง<textarea rows="2"></textarea></label>
      <label>Publisher ID<input data-k="client" placeholder="ca-pub-…"></label><label>Ad Slot ID<input data-k="slot"></label></div>
      <div class="form-row"><label>เริ่มแสดง<input type="date" data-k="start"></label><label>วันสุดท้าย<input type="date" data-k="end"></label></div>
      <small>เวลาไทย · เว้นว่างได้</small>
      <div class="actions"><button type="button">↑ เลื่อนขึ้น</button><button type="button">↓ เลื่อนลง</button><button type="button" class="danger">ลบ</button></div>`;
    const field=k=>row.querySelector('[data-k="'+k+'"]');
    const old=c.image?.startsWith('data:')?c.image:'';
    for(const el of row.querySelectorAll('[data-k]'))el.value=c[el.dataset.k]??el.value;
    if(old){field('image').value='';field('image').placeholder='ใช้รูปเดิม หรือวางลิงก์เพื่อเปลี่ยน'}
    field('enabled').checked=c.enabled!==false&&c.mode!=='off';
    field('mode').value=c.mode==='adsense'||(c.mode==='off'&&!old&&c.client)?'adsense':'affiliate';
    field('position').value=c.position||'top';
    row.read=()=>{
      const cfg={enabled:field('enabled').checked};
      for(const el of row.querySelectorAll('[data-k]:not([type=checkbox])'))cfg[el.dataset.k]=el.value.trim();
      if(cfg.mode==='affiliate'){cfg.image||=old;delete cfg.client;delete cfg.slot}
      else{delete cfg.link;delete cfg.image}
      return cfg;
    };
    const img=row.querySelector('img'),warn=row.querySelector('.warning');
    img.onerror=()=>{img.hidden=true;warn.textContent='โหลดรูปไม่ได้ ตรวจลิงก์รูปโดยตรง'};
    function update(){
      const a=row.read();
      row.querySelector('summary').textContent=[a.enabled?'เปิด':'ปิด',a.alt||a.mode,positions[a.position]].join(' · ');
      row.querySelector('.banner').hidden=a.mode!=='affiliate';
      row.querySelector('.google').hidden=a.mode!=='adsense';
      if(a.image&&validImage(a.image)){
        if(img.getAttribute('src')!==a.image){warn.textContent='';img.hidden=false;img.src=a.image}
      }else{img.hidden=true;img.removeAttribute('src');warn.textContent=''}
    }
    row.querySelector('textarea').oninput=e=>{
      const code=e.target.value;
      field('client').value=code.match(/ca-pub-\d{16}/)?.[0]||'';
      field('slot').value=code.match(/data-ad-slot\s*=\s*["'](\d+)/)?.[1]||'';
    };
    row.oninput=update;
    const [up,down,remove]=row.querySelectorAll('button');
    up.onclick=()=>{if(row.previousElementSibling)list.insertBefore(row,row.previousElementSibling)};
    down.onclick=()=>{if(row.nextElementSibling)list.insertBefore(row.nextElementSibling,row)};
    remove.onclick=()=>{if(confirm('ลบโฆษณานี้เมื่อบันทึก?'))row.remove()};
    list.append(row);update();row.open=!initial.length||!Object.keys(c).length;
    return row;
  }
  initial.forEach(add);
  $('#add-ad').onclick=()=>add().scrollIntoView({block:'nearest'});
}
async function publicLogo(blob) {
  const image=await createImageBitmap(blob);
  try {const canvas=document.createElement('canvas');const scale=Math.min(1,256/Math.max(image.width,image.height));canvas.width=Math.max(1,Math.round(image.width*scale));canvas.height=Math.max(1,Math.round(image.height*scale));canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);return canvas.toDataURL('image/webp',0.85);}finally{image.close();}
}
async function competitionLogo(file){
  if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>5242880)throw Error('โลโก้ต้องเป็น PNG/JPG/WebP ไม่เกิน 5 MB');
  const encoded=await publicLogo(file);
  if(encoded.length>200000)throw Error('รูปโลโก้มีขนาดใหญ่เกินไป กรุณาใช้รูปที่เล็กลง');
  return encoded;
}
function resultEditor(id) {
  const m=db.matches.find(m=>m.id===id);if(!m)return;
  const s=score(m,db.events);
  modal('บันทึกผลการแข่งขันบนเว็บ',
    `<p>${escape(team(m.home_id)?.name)} — ${escape(team(m.away_id)?.name)}</p><p class="form-help">ใช้กับคู่ที่ไม่ได้ถ่ายทอดสด สกอร์รวมไม่สร้างสถิติผู้ยิงหรือแอสซิสต์ให้เอง ให้บันทึกเหตุการณ์เพิ่มเติมหากต้องการสถิตินักเตะ</p>`+
    select('mode','วิธีระบุสกอร์',[{id:'manual',name:'กรอกสกอร์รวม'},{id:'events',name:'คำนวณจากเหตุการณ์ที่บันทึกบนเว็บ'}],'manual')+
    input('home','สกอร์ทีมเหย้า',s.home,'number','min="0" max="999" step="1" required')+
    input('away','สกอร์ทีมเยือน',s.away,'number','min="0" max="999" step="1" required')+
    select('status','สถานะ',Object.entries(statusLabels).map(([id,name])=>({id,name})),m.status==='scheduled'?'finished':m.status),async f=>{
      const home=Number(f.get('home')),away=Number(f.get('away'));
      if(!Number.isInteger(home)||!Number.isInteger(away)||home<0||away<0||home>999||away>999)throw Error('กรุณากรอกสกอร์เป็นจำนวนเต็ม 0–999');
      const manual=f.get('mode')==='manual';
      await save('matches',{status:f.get('status'),obs_home_score:manual?home:null,obs_away_score:manual?away:null,obs_result:manual?{source:'manual'}:null,obs_synced_at:manual?new Date().toISOString():null},m);
    });
}
async function publishCompetition(id) {
  const c=db.competitions.find(c=>c.id===id);if(!c)return;
  const enabled=!c.is_public;
  if(!confirm(enabled?'เปิดเผยชื่อทีม โลโก้ นักเตะ โปรแกรม ผล และสถิติของรายการนี้ให้ทุกคนดูโดยไม่ต้องเข้าสู่ระบบ?':'ปิดการแสดงรายการนี้ในหน้าสาธารณะ?'))return;
  const logos={};
  if(enabled)for(const t of db.teams.filter(t=>db.entries.some(e=>e.competition_id===id&&e.team_id===t.id))){
    logos[t.id]='';if(t.logo_path){const {data,error}=await client.storage.from('fm-logos').download(t.logo_path);if(error)throw error;logos[t.id]=await publicLogo(data);}
  }
  const {error}=await client.rpc('fm_set_public_competition',{p_id:id,p_public:enabled,p_logos:logos});
  if(error){if(error.code==='PGRST202')throw Error('กรุณารัน SQL 004_public_competitions.sql ก่อนเปิดหน้าสาธารณะ');throw error;}
  await refresh();notify(enabled?'เปิดเผยรายการนี้แล้ว':'ปิดหน้าสาธารณะของรายการนี้แล้ว');
}
function edit(tableName, id) {
  const old = db[tableName].find((r) => r.id === id),
    r = old || {};
  let fields = "";
  if (tableName === "teams")
    fields =
      input("name", "ชื่อทีม", r.name, "text", "required") +
      input("coach", "ผู้คุมทีม", r.coach) +
      input('squad_names','ชุดนักเตะของทีม (คั่นด้วยจุลภาค)',(r.squads||['U-14','U-16','U-18']).join(', '))+
      `<div class="form-row"><div>${input("home_color", "สีชุดเหย้า", r.home_color || "#1d4ed8", "color")}</div><div>${input("away_color", "สีชุดเยือน", r.away_color || "#dc2626", "color")}</div></div>` +
      input(
        "logo",
        "โลโก้ (PNG/JPG/WebP ไม่เกิน 5 MB)",
        "",
        "file",
        'accept="image/png,image/jpeg,image/webp"',
      ) +
      '<label><input name="clear_logo" type="checkbox"> ล้างโลโก้เดิม</label>' +
      `<label><input name="archived" type="checkbox" ${r.archived ? "checked" : ""}> เก็บทีมถาวร</label>`;
  if (tableName === "players")
    fields =
      '<label for="player-team-search">ทีม</label><input id="player-team-search" type="search" autocomplete="off" required placeholder="พิมพ์ชื่อทีมเพื่อค้นหา" aria-controls="player-team-results"><input type="hidden" name="team_id" id="f-team_id"><div id="player-team-results" hidden></div>' +
      '<div id="squad-checks"></div>'+
      input("name", "ชื่อนักเตะ", r.name, "text", "required") +
      input("number", "เบอร์หลัก (ใช้เมื่อไม่ได้ระบุเบอร์ประจำรุ่น)", r.number) +
      select(
        "position",
        "ตำแหน่ง",
        [...new Set(["GK", "RB", "CB", "LB", "DM", "CM", "AM", "RW", "LW", "ST", r.position].filter(Boolean))].map(
          (x) => ({ id: x, name: x }),
        ),
        r.position || "",
        "ยังไม่ระบุ",
        false,
      ) +
      `<label><input name="active" type="checkbox" ${r.active !== false ? "checked" : ""}> ใช้งาน</label><p class="form-help">นักเตะที่มีประวัติการแข่งขันแล้วควรพักใช้งานแทนการเปลี่ยนทีม เพื่อรักษาสถิติเดิม</p>`;
  if (tableName === "competitions")
    fields =
      input("name", "ชื่อรายการ", r.name, "text", "required") +
      input("season", "ฤดูกาล / ปี / ครั้งที่จัด", r.season) +
      `<div class="logo-editor"><div id="competition-logo-preview">${competitionCrest(r)}</div><div>${input('competition_logo','โลโก้รายการ (PNG/JPG/WebP ไม่เกิน 5 MB)','','file','accept="image/png,image/jpeg,image/webp"')}<label><input name="clear_competition_logo" type="checkbox"> ลบโลโก้เดิม</label></div></div>`+
      competitions.fields(r) +
      input(
        "win_points",
        "คะแนนชนะ",
        r.win_points ?? 3,
        "number",
        'min="0" required',
      ) +
      input(
        "draw_points",
        "คะแนนเสมอ",
        r.draw_points ?? 1,
        "number",
        'min="0" required',
      ) +
      input(
        "loss_points",
        "คะแนนแพ้",
        r.loss_points ?? 0,
        "number",
        'min="0" required',
      );
  if (tableName === "matches") {
    const cid = r.competition_id || competition;
    const eligible = db.teams.filter((t) =>
      db.entries.some((e) => e.competition_id === cid && e.team_id === t.id),
    );
    fields =
      select("competition_id", "รายการ", db.competitions.map(c=>({...c,name:competitionLabel(c)})), cid) +
      select("home_id", "ทีมเหย้า", eligible, r.home_id) +
      select("away_id", "ทีมเยือน", eligible, r.away_id) +
      input(
        "kickoff",
        "วันเวลาแข่ง (ประเทศไทย)",
        r.kickoff
          ? new Date(new Date(r.kickoff).getTime() + 7 * 3600000)
              .toISOString()
              .slice(0, 16)
          : "",
        "datetime-local",
      ) +
      input("venue", "สนาม", r.venue) +
      input("round", "นัดที่", r.round || 1, "number", 'min="1" required') +
      select('stage','ช่วงการแข่งขัน',[{id:'league',name:'ลีก'},{id:'group',name:'แบ่งกลุ่ม'},{id:'knockout',name:'น็อกเอาต์'}],r.stage||({groups:'group',knockout:'knockout'}[db.competitions.find(c=>c.id===cid)?.format]||'league'))+
      input('group_name','กลุ่ม (สำหรับรอบแบ่งกลุ่ม)',r.group_name||'')+
      select(
        "status",
        "สถานะ",
        Object.entries(statusLabels).map(([id, name]) => ({ id, name })),
        r.status || "scheduled",
      );
  }
  modal(
    (old ? "แก้ไข" : "เพิ่ม") +
      " " +
      {
        teams: "ทีม",
        players: "นักเตะ",
        competitions: "รายการแข่งขัน",
        matches: "แมตช์",
      }[tableName],
    fields,
    async (f) => {
      let data = Object.fromEntries(f);
      if (tableName === "teams") {
        const file = f.get("logo");
        data = {
          name: data.name.trim(),
          coach: data.coach,
          squads: data.squad_names.split(',').map(n=>n.trim()).filter(Boolean),
          home_color: data.home_color,
          away_color: data.away_color,
          archived: f.has("archived"),
          logo_path: f.has("clear_logo") ? "" : r.logo_path || "",
        };
        if (file?.size) data.logo_path = await uploadLogo(file, user.id);
        if(Object.hasOwn(r,'public_logo')) {
          if(f.has('clear_logo'))data.public_logo='';
          if(file?.size)data.public_logo=await publicLogo(file);
        }
      }
      if (tableName === "players") {
        data.active=f.has("active");data.squads=f.getAll("squads");
        const numbers=Object.fromEntries([...document.querySelectorAll('#squad-checks [data-shirt]:enabled')]
          .filter(el=>el.value).map(el=>[el.dataset.shirt,el.value]));
        if(r.squad_numbers||Object.keys(numbers).length)data.squad_numbers=numbers;
      }
      if (tableName === "competitions") {
        const file=f.get('competition_logo');
        delete data.competition_logo;delete data.clear_competition_logo;
        data.logo_data=f.has('clear_competition_logo')?'':r.logo_data||'';
        if(file?.size)data.logo_data=await competitionLogo(file);
        if(old&&old.owner_id!==user.id)Object.assign(data,{parent_id:r.parent_id,advance_to:r.advance_to,season:r.season,recurrence:r.series_key?'recurring':'once'});
        data=competitions.payload(data,r);
        if(old&&old.owner_id!==user.id)Object.assign(data,{parent_id:r.parent_id,advance_to:r.advance_to,season:r.season,series_key:r.series_key});
        for (const key of ["win_points", "draw_points", "loss_points"])
          data[key] = Number(data[key]);
      }
      if (tableName === "matches") {
        if (data.home_id === data.away_id)
          throw Error("ทีมเหย้าและเยือนต้องต่างกัน");
        data.group_name=data.stage==='knockout'?'':data.group_name.trim();
        normalizeGroupMatches([data],db.competitions);
        if(data.stage!=='knockout'&&db.competitions.find(c=>c.id===data.competition_id)?.format==='groups'&&!data.group_name)
          throw Error('กรุณาระบุกลุ่มของคู่แข่งขัน');
        data.round = Number(data.round);
        data.kickoff = data.kickoff
          ? new Date(data.kickoff + ":00+07:00").toISOString()
          : null;
      }
      await save(tableName, data, old);
    },
  );
  if(tableName==='players'){
    const picker=$('#f-team_id');
    const draw=()=>{
      const chosen=old && picker.value===r.team_id ? r.squads||[] : [];
      const names=team(picker.value)?.squads||[];
      const box=$('#squad-checks');
      box.innerHTML=names.length?'<fieldset><legend>ชุดนักเตะ · เลือกได้หลายชุด</legend>'+names.map(n=>{
        const checked=chosen.includes(n),label=escape(n);
        const number=checked&&Object.hasOwn(r.squad_numbers||{},n)?r.squad_numbers[n]:'';
        return `<div class="form-row"><label><input type="checkbox" name="squads" value="${label}" ${checked?'checked':''}> ${label}</label>
          <input type="text" inputmode="numeric" pattern="[0-9]{1,3}" maxlength="3" aria-label="เบอร์เสื้อ ${label}" data-shirt="${label}" placeholder="ใช้เบอร์หลัก" value="${escape(number)}" ${checked?'':'disabled'}></div>`;
      }).join('')+'</fieldset>':'<p>เลือกทีมก่อน หรือเพิ่มชุดที่หน้าแก้ไขทีม</p>';
      box.onchange=e=>{if(e.target.name==='squads')e.target.closest('.form-row').querySelector('[data-shirt]').disabled=!e.target.checked;};
    };
    const search=$('#player-team-search'),results=$('#player-team-results');
    const teams=db.teams.filter(t=>t.owner_id===user.id).sort((a,b)=>a.name.localeCompare(b.name,'th'));
    const normalize=value=>value.trim().toLowerCase().normalize();
    function choose(t){
      if(picker.value!==t.id){picker.value=t.id;draw();}
      search.value=t.name;
      search.setCustomValidity('');
      results.hidden=true;
    }
    function suggest(){
      const query=normalize(search.value);
      const matches=teams.filter(t=>normalize(t.name).includes(query));
      results.replaceChildren();
      if(!matches.length)results.textContent='ไม่พบทีมที่ตรงกัน';
      for(const t of matches){
        const option=document.createElement('button');
        option.type='button';
        option.textContent=t.name;
        option.onclick=()=>choose(t);
        results.append(option);
      }
      results.hidden=false;
    }
    search.oninput=()=>{
      const exact=teams.filter(t=>normalize(t.name)===normalize(search.value));
      const id=exact.length===1?exact[0].id:'';
      if(id!==picker.value){picker.value=id;draw();}
      search.setCustomValidity(id?'':'กรุณาเลือกทีมจากรายการ');
      suggest();
    };
    search.onfocus=suggest;
    search.onclick=suggest;
    search.onkeydown=e=>{
      if(e.key==='Escape'&&!results.hidden){e.preventDefault();results.hidden=true;}
      if(e.key==='ArrowDown'){e.preventDefault();suggest();results.querySelector('button')?.focus();}
      if(e.key==='Enter'&&!results.hidden){
        e.preventDefault();
        if(picker.value)choose(team(picker.value));
        else if(results.childElementCount===1)results.firstElementChild.click();
        else results.querySelector('button')?.focus();
      }
    };
    $('#modal-form').addEventListener('focusin',e=>{
      if(e.target!==search&&!results.contains(e.target))results.hidden=true;
    });
    const initial=teams.find(t=>t.id===(r.team_id||rosterTeam));
    if(initial)choose(initial);else draw();
  }
  if(tableName==='competitions'){
    if(old&&old.owner_id!==user.id)for(const name of ['parent_id','advance_to','recurrence','season'])$('#modal-form [name="'+name+'"]').disabled=true;
    $('#f-competition_logo').onchange=async e=>{
      const file=e.target.files[0];if(!file){$('#competition-logo-preview').innerHTML=competitionCrest(r);return;}
      try{const logo_data=await competitionLogo(file);$('#competition-logo-preview').innerHTML=competitionCrest({...r,logo_data});}catch(error){notify(error.message,true);e.target.value='';$('#competition-logo-preview').innerHTML=competitionCrest(r);}
    };
  }
  if (tableName === "matches")
    $("#f-competition_id").onchange = (e) => {
      const eligible = db.teams.filter((t) =>
        db.entries.some(
          (x) => x.competition_id === e.target.value && x.team_id === t.id,
        ),
      );
      $("#f-home_id").innerHTML = options(eligible);
      $("#f-away_id").innerHTML = options(eligible);
    };
}
function entryEditor(id) {
  const selected = db.entries.filter((e) => e.competition_id === id);
  const entries=new Map(selected.map(e=>[e.team_id,e]));
  const owner=db.competitions.find(c=>c.id===id).owner_id;
  modal('ทีมที่เข้าร่วม',
    '<p>เลือกชุดนักเตะของแต่ละทีมสำหรับรายการนี้ หากเลือกทุกชุด จะรวมนักเตะที่ยังไม่ระบุชุดด้วย</p><div class="checklist">'+
    db.teams.filter(t=>t.owner_id===owner&&(!t.archived||entries.has(t.id))).map(t=>{
      const entry=entries.get(t.id);
      return '<div class="form-row"><label><input type="checkbox" name="teams" value="'+t.id+'" '+(entry?'checked':'')+'> '+escape(t.name)+'</label><select aria-label="ชุดนักเตะ '+escape(t.name)+'" name="squad-'+t.id+'" '+(entry?'':'disabled')+'>'+squadOptions(t.squads||[],entry?.squad)+'</select></div>';
    }).join('')+'</div>',async f=>{
      const rows=f.getAll('teams').map(team_id=>({team_id,squad:f.get('squad-'+team_id)||''}));
      if(selected.some(e=>!rows.some(r=>r.team_id===e.team_id)&&db.matches.some(m=>m.competition_id===id&&[m.home_id,m.away_id].includes(e.team_id))))throw Error('ทีมที่มีโปรแกรมแข่งขันแล้วไม่สามารถนำออกได้');
      const {error}=await client.rpc('fm_save_entries',{p_id:id,p_rows:rows,p_expected:selected.sort((a,b)=>a.id.localeCompare(b.id))});
      if(error)throw error;
    });
  for(const box of document.querySelectorAll('#modal input[name="teams"]'))box.onchange=()=>box.closest('.form-row').querySelector('select').disabled=!box.checked;
}
function lineupEditor(teamId) {
  const m = match(),
    selected = db.lineups.filter(
      (l) => l.match_id === m.id && l.team_id === teamId,
    );
  const squad=db.entries.find(e=>e.team_id===teamId&&e.competition_id===m.competition_id)?.squad;
  const list = db.players.filter(
    (p) =>
      p.team_id === teamId &&
      ((p.active && (!squad||p.squads?.includes(squad))) || selected.some((l) => l.player_id === p.id)),
  );
  modal(
    "จัดรายชื่อ · " + team(teamId).name,
    `<label>กรองตามชุดนักเตะ<select id="lineup-squad">${squad?squadOptions([squad],squad):squadOptions(team(teamId).squads||[])}</select></label>
    <label>ค้นหานักเตะ<input type="search" id="lineup-search" placeholder="พิมพ์ชื่อหรือนามสกุล"></label>
    <p class="form-help">ค้นหาแล้วผู้เล่นที่เลือกไว้ยังคงอยู่ · ตัวจริงสูงสุด 11 คน</p><p id="lineup-count" role="status"></p>${list
      .map(
        (p) =>
          `<div class="lineup-row"><span>${escape(shirtNumber(p,squad))}</span><span>${escape(p.name)}<small style="display:block">${escape(p.squads?.join(', '))}</small></span><select name="${p.id}">${[
            ["", "ไม่ลงนัดนี้"],
            ["starter", "ตัวจริง"],
            ["substitute", "สำรอง"],
          ]
            .map(
              ([v, t]) =>
                `<option value="${v}" ${selected.find((l) => l.player_id === p.id)?.role === v ? "selected" : ""}>${t}</option>`,
            )
            .join("")}</select></div>`,
      )
      .join("")}`,
    async (f) => {
      const players = [...f]
        .filter(([, role]) => role)
        .map(([player_id, role]) => ({ player_id, role }));
      if (players.filter((p) => p.role === "starter").length > 11)
        throw Error("เลือกตัวจริงได้ไม่เกิน 11 คน");
      const { error } = await client.rpc("fm_save_lineup", {
        p_match: m.id,
        p_team: teamId,
        p_players: players,
        p_expected: selected
          .map((l) => ({ player_id: l.player_id, role: l.role }))
          .sort((a, b) => a.player_id.localeCompare(b.player_id)),
      });
      if (error) throw error;
    },
  );
  const filter=$('#lineup-squad');
  if(squad)filter.disabled=true;
  const search=$('#lineup-search');
  function filterLineup(){
    const q=normalizeName(search.value);
    let count=0;
    document.querySelectorAll('#modal .lineup-row').forEach((row,i)=>{
      const visible=normalizeName(list[i].name).includes(q)&&(!filter.value||list[i].squads?.includes(filter.value)||row.querySelector('select').value);
      row.style.display=visible?'':'none';
      if(visible)count++;
    });
    $('#lineup-count').textContent=count?'พบ '+count+' คน':'ไม่พบนักเตะที่ตรงกับตัวกรอง';
  }
  filter.onchange=search.oninput=filterLineup;
  search.onkeydown=e=>{if(e.key==='Enter')e.preventDefault();};
  filterLineup();
}
function eventEditor(id) {
  const old = db.events.find((e) => e.id === id),
    r = old || {},
    m = match();
  modal(
    "บันทึกเหตุการณ์",
    select(
      "kind",
      "ประเภท",
      Object.entries(kindLabels).map(([id, name]) => ({ id, name })),
      r.kind || "goal",
    ) +
      select(
        "team_id",
        "ทีมของนักเตะ (ทำเข้าตัวเอง เลือกทีมผู้ทำ)",
        [team(m.home_id), team(m.away_id)],
        r.team_id || m.home_id,
      ) +
      `<label>นักเตะ</label><select id="f-player_id" name="player_id"></select><label>ผู้จ่ายแอสซิสต์ (เฉพาะประตู)</label><select id="f-assist_id" name="assist_id"></select><div class="form-row"><div>${input("minute", "นาที", r.minute || 0, "number", 'min="0" max="180" required')}</div><div>${input("added", "ทดเวลา", r.added || 0, "number", 'min="0" max="60" required')}</div></div>`,
    async (f) => {
      const data = Object.fromEntries(f);
      data.match_id = m.id;
      data.minute = Number(data.minute);
      data.added = Number(data.added);
      data.player_id = data.player_id || null;
      data.assist_id = data.kind === "goal" ? data.assist_id || null : null;
      if (data.assist_id && data.assist_id === data.player_id)
        throw Error("ผู้ยิงและผู้จ่ายต้องเป็นคนละคน");
      if (data.assist_id && !data.player_id)
        throw Error("ระบุผู้ยิงก่อนเลือกแอสซิสต์");
      await save("events", data, old);
    },
  );
  const updatePlayers = () => {
    const list = db.players
      .filter((p) =>
        db.lineups.some(
          (l) =>
            l.match_id === m.id &&
            l.team_id === $("#f-team_id").value &&
            l.player_id === p.id,
        ),
      )
      .map((p) => ({ id: p.id, name: `${matchNumber(p,m)} ${p.name}` }));
    $("#f-player_id").innerHTML = options(list, r.player_id, "ไม่ระบุผู้ยิง");
    $("#f-assist_id").innerHTML = options(list, r.assist_id, "ไม่มีแอสซิสต์");
  };
  $("#f-team_id").onchange = updatePlayers;
  $("#f-kind").onchange = () => {
    $("#f-assist_id").disabled = $("#f-kind").value !== "goal";
  };
  updatePlayers();
  $("#f-kind").onchange();
}
function download(name, data) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
function showRosterExport(id, scheduled) {
  const m = scheduled && match();
  const rows = scheduled
    ? db.lineups.filter(l=>l.match_id===m.id && l.team_id===id).map(l=>[player(l.player_id),l.role])
    : db.players.filter(p=>p.team_id===id && p.active && (!rosterSquad || p.squads?.includes(rosterSquad))).map(p=>[p,"unselected"]);
  if (!rows.length) return notify("ไม่มีรายชื่อสำหรับส่งออก");
  const labels = {starter:"ตัวจริง", substitute:"สำรอง", unselected:"ไม่ลง"};
  const d = $("#modal");
  d.innerHTML = `<h2>${escape(team(id).name)} · ${rows.length} คน</h2>
    <p>วางใน Control → ตั้งค่า → รายชื่อนักเตะ${scheduled?"":" แล้วเปลี่ยน ไม่ลง เป็น ตัวจริง หรือ สำรอง ตามต้องการ"}</p>
    <textarea id="obs-list" aria-label="รายชื่อสำหรับ Control" readonly rows="10" style="width:100%"></textarea>
    <div class="actions"><button id="copy-list" class="primary">คัดลอกรายชื่อ</button>${button("ปิด","close")}</div>`;
  const box = $("#obs-list");
  box.value = rows.map(([p,role])=>[scheduled?matchNumber(p,m):shirtNumber(p,rosterSquad),p.name,labels[role],p.position]
    .map(v=>String(v??"").replace(/[\r\n\t]+/g," ").trim()).join("\t")).join("\n");
  d.showModal();
  $("#copy-list").onclick = async () => {
    box.select();
    try { await navigator.clipboard.writeText(box.value); $("#copy-list").textContent="คัดลอกแล้ว"; }
    catch { $("#copy-list").textContent="กรุณาคัดลอกข้อความที่เลือก"; }
  };
}

async function exportOBS() {
  const m = match(),
    s = score(m, db.events),
    output = {
      homeScore: String(s.home),
      awayScore: String(s.away),
      timer: "00:00",
      timerRunning: false,
      period: m.status === "finished" ? "FULL TIME" : "FIRST HALF",
      lineupDisplay: "none",
      showMainDisplay: true,
      showTopDisplay: false,
      exportVersion: 1,
    };
  for (const [side, id] of [
    ["home", m.home_id],
    ["away", m.away_id],
  ]) {
    const t = team(id);
    output[side + "Name"] = t.name;
    output[side + "Coach"] = t.coach;
    output[side + "KitColor"] = side === "home" ? t.home_color : t.away_color;
    output[side + "Players"] = db.lineups
      .filter((l) => l.match_id === m.id && l.team_id === id)
      .map((l) => ({ ...player(l.player_id), number:matchNumber(player(l.player_id),m), status: l.role }));
    output[side + "Logo"] = "";
    if (t.logo_path) {
      const { data, error } = await client.storage
        .from("fm-logos")
        .download(t.logo_path);
      if (error) throw error;
      output[side + "Logo"] = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(data);
      });
    }
  }
  download("obs-match-" + m.id + ".json", output);
}
async function importLegacy(file) {
  if (!file) return;
  const content = JSON.parse(await file.text());
  const list = Array.isArray(content.teams)
    ? content.teams
    : Object.entries(content)
        .filter(([key]) => key.startsWith("rosterLibrary_"))
        .map(([, v]) => v);
  if (!list.length) throw Error("ไม่พบคลังทีมในไฟล์นี้");
  if (!confirm(`นำเข้า ${list.length} ทีม? ทีมชื่อซ้ำจะข้าม`)) return;
  let count = 0;
  for (const t of list) {
    if (!t?.name || !Array.isArray(t.players))
      throw Error("รูปแบบข้อมูลทีมไม่ถูกต้อง");
    if (db.teams.some((old) => old.name === t.name)) continue;
    let path = "";
    if (t.logo?.startsWith("data:image/")) {
      const blob = await (await fetch(t.logo)).blob();
      if (["image/png", "image/jpeg", "image/webp"].includes(blob.type))
        path = await uploadLogo(blob, user.id);
    }
    const payload = {
      name: t.name,
      coach: t.coach || "",
      home_color: /^#[a-f0-9]{6}$/i.test(t.homeKitColor)
        ? t.homeKitColor
        : "#1d4ed8",
      away_color: /^#[a-f0-9]{6}$/i.test(t.awayKitColor)
        ? t.awayKitColor
        : "#dc2626",
      logo_path: path,
    };
    const players = t.players
      .filter((p) => p.name)
      .map((p) => ({
        name: p.name,
        number: String(p.number || ""),
        position: p.position || "",
      }));
    const { data: saved, error } = await client.rpc("fm_import_team", {
      p_team: payload,
      p_players: players,
    });
    if (error) throw error;
    db.teams.push(saved);
    count++;
  }
  await refresh();
  notify(`นำเข้า ${count} ทีมแล้ว`);
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-action]");
  if (!b || busy) return;
  const a = b.dataset.action,
    id = b.dataset.id;
  try {
    if (a === "close") {
      $("#modal").close();
      return;
    }
    if (a === "copy-lineup" || a === "copy-squad") return showRosterExport(id,a==="copy-lineup");
    if (a === "sort-players") {
      const scroll=b.closest('.table-wrap').scrollLeft;
      rosterSort.direction=rosterSort.column===Number(id)?-rosterSort.direction:1;
      rosterSort.column=Number(id);
      render();
      const control=$('th[aria-sort]:not([aria-sort="none"]) button');
      control.closest('.table-wrap').scrollLeft=scroll;
      control.focus({preventScroll:true});
      return;
    }
    if (a === "nav") {
      view = id;
      render();
      return;
    }
    if (a === "tab") {
      tab = id;
      render();
      return;
    }
    if (a === "match") {
      matchId = id;
      view = "match";
      tab = "events";
      render();
      return;
    }
    if (a.startsWith("edit-")) {
      edit(a.slice(5), id);
      return;
    }
    if(a==='members'){perform(()=>memberEditor(client,db.competitions.find(c=>c.id===id)));return;}
    if (a === "entries") {
      entryEditor(id);
      return;
    }
    if (a === "schedule") {
      competitions.schedule(competition);
      return;
    }
    if(a==='copy-season'){competitions.copy(id);return;}
    if(a==='advance-teams'){competitions.advance(id);return;}
    if(a==='delete-competition'){perform(()=>competitions.deleteCompetition(id));return;}
    if(a==='child-competition'){
      edit('competitions','');
      $('#modal-form [name="parent_id"]').value=id;
      $('#f-season').value=db.competitions.find(c=>c.id===id)?.season||'';
      return;
    }
    if (a === "lineup") {
      lineupEditor(id);
      return;
    }
    if (a === "event") {
      eventEditor(id);
      return;
    }
    if(a==='result'){resultEditor(id);return;}
    perform(async () => {
      if(a==='sponsor')await sponsorEditor(id);
      if(a==='publish')await publishCompetition(id);
      if(a==='delete-match'){
        const m=db.matches.find(row=>row.id===id);
        if(!m)return;
        const label=[db.competitions.find(c=>c.id===m.competition_id)?.name,stageLabel(m),date(m.kickoff)].join(' · ');
        const names=team(m.home_id)?.name+' — '+team(m.away_id)?.name;
        if(!confirm('ลบโปรแกรม '+names+'?\n'+label+'\n\nผลการแข่งขัน รายชื่อผู้ลงเล่น และเหตุการณ์ของคู่นี้จะถูกลบถาวร ตารางคะแนนและสถิติจะคำนวณใหม่ ทีมและนักเตะยังอยู่'))return;
        const {error}=await client.rpc('fm_delete_match',{p_id:id,p_version:m.version});
        if(error?.code==='PGRST202')throw Error('กรุณาติดตั้ง 014_delete_match.sql ใน Supabase ก่อน');
        if(error)throw error;
        if(matchId===id)matchId='';
        await refresh();
        notify('ลบโปรแกรม '+names+' แล้ว');
        return;
      }
      if (a === "refresh") await refresh();
      if (a === "logout") {
        await client.auth.signOut();
        location.reload();
      }
      if (
        a === "delete-event" &&
        confirm("ลบเหตุการณ์นี้? สกอร์และสถิติจะคำนวณใหม่")
      ) {
        await remove(
          "events",
          db.events.find((e) => e.id === id),
        );
        await refresh();
      }
      if (a === "backup")
        download(
          "football-data-" + new Date().toISOString().slice(0, 10) + ".json",
          db,
        );
      if (a === "obs") await exportOBS();
      if (a === "import") {
        const picker = document.createElement("input");
        picker.type = "file";
        picker.accept = ".json";
        picker.onchange = () => perform(() => importLegacy(picker.files[0]));
        picker.click();
      }
    });
  } catch (error) {
    notify(message(error), true);
  }
});
document.addEventListener("change", (e) => {
  if(e.target.id==='roster-team'){rosterTeam=e.target.value;rosterSquad='';render();}
  if(e.target.id==='roster-squad'){rosterSquad=e.target.value;render();}
  if(e.target.id==='stats-squad'){statsSquad=e.target.value;render();}
  if (e.target.id === "competition-filter") {
    competition = e.target.value;
    render();
  }
});
function signup(){signupForm(client,login,async newUser=>{user=newUser;await refresh();startPolling();});}
function login() {
  closeSidebar(false);
  $('#modal').close();
  const setup = !client;
  $("#app").innerHTML =
    `<div class="auth panel"><div class="brand">${icon("trophy")}<span>${appName}</span></div><h2>${setup ? "เชื่อมต่อฐานข้อมูล" : "เข้าสู่ระบบจัดการแข่งขัน"}</h2><p>${setup ? "ใส่ Project URL และ Publishable key จาก Supabase หลังติดตั้งตารางตามคู่มือ" : "ใช้บัญชีเดียวกันบนคอมและมือถือเพื่อจัดการข้อมูลชุดเดียวกัน"}</p><form id="auth-form">${setup ? input("url", "Supabase Project URL", "", "url", "required") + input("key", "Publishable key", "", "text", "required") : input("email", "อีเมล", "", "email", 'required autocomplete="username"') + input("password", "รหัสผ่าน", "", "password", 'required autocomplete="current-password"')}<button type="submit" class="primary">${setup ? "บันทึกการเชื่อมต่อ" : "เข้าสู่ระบบ"}</button><p class="auth-error" id="auth-error"></p></form><small>${setup ? "ห้ามใช้ service-role หรือ secret key ในหน้าเว็บ" : "สมัครสมาชิกและยืนยันอีเมลก่อนเข้าใช้งาน"}</small></div>`;
  if (!setup) {
    const signupButton=document.createElement('button');signupButton.type='button';signupButton.id='open-signup';signupButton.textContent='สมัครสมาชิก';signupButton.onclick=signup;$('#auth-form').after(signupButton);
    const reset = document.createElement("button");
    reset.type = "button";
    reset.textContent = "ลืมรหัสผ่าน / ตั้งรหัสผ่านใหม่";
    reset.id = "forgot-password";
    reset.onclick = () => requestRecovery(client, login);
    $("#auth-form").after(reset);
  }
  $("#auth-form").onsubmit = (e) => {
    e.preventDefault();
    perform(async () => {
      const f = new FormData(e.target);
      if (setup) configure(f.get("url").trim(), f.get("key").trim());
      else {
        const { data, error } = await client.auth.signInWithPassword({
          email: f.get("email").trim(),
          password: f.get("password"),
        });
        if (error) {
          const reasons = {
            invalid_credentials: "อีเมลหรือรหัสผ่านไม่ถูกต้อง หากยังไม่มีบัญชีให้กดสมัครสมาชิก หรือใช้ลืมรหัสผ่านเพื่อตั้งรหัสผ่านใหม่",
            email_not_confirmed: "บัญชีนี้ยังไม่ได้ยืนยันอีเมล กรุณายืนยันอีเมลก่อนเข้าสู่ระบบ",
            user_banned: "บัญชีนี้ถูกระงับ กรุณาติดต่อผู้ดูแล",
            over_request_rate_limit: "ลองเข้าสู่ระบบถี่เกินไป กรุณารอสักครู่แล้วลองใหม่",
          };
          const detail = reasons[error.code] ||
            (error.status === 429 ? "ลองเข้าสู่ระบบถี่เกินไป กรุณารอสักครู่แล้วลองใหม่" :
              error.name === "AuthRetryableFetchError" ? "เชื่อมต่อบริการเข้าสู่ระบบไม่ได้ กรุณาตรวจอินเทอร์เน็ตแล้วลองใหม่" :
              "บริการเข้าสู่ระบบขัดข้อง กรุณาแจ้งรหัสข้อผิดพลาดด้านล่างแก่ผู้ดูแล");
          $("#auth-error").textContent = detail + " [" + (error.code || error.name || "auth_error") + "]";
          return;
        }
        user = data.user;
        await refresh();
        startPolling();
      }
    });
  };
}
function startPolling() {
  clearInterval(timer);
  timer = setInterval(() => {
    if (!busy && !document.hidden && !$("#modal").open) refresh(true);
  }, 8000);
}
async function start() {
  if (!client) {
    login();
    return;
  }
  let recovering = recoveryRequested();
  client.auth.onAuthStateChange((event, session) => {
    if (event === "PASSWORD_RECOVERY") {
      recovering = true;
      clearInterval(timer);
      recoveryForm(client, login, !!session);
    }
    if (event === "SIGNED_OUT") {
      matchQuery='';
      playerQuery='';
      user = null;
      db=Object.fromEntries(Object.keys(db).map(k=>[k,[]]));logos.clear();competition="";matchId="";view="dashboard";
      clearInterval(timer);
      login();
    }
  });
  const { data } = await client.auth.getSession();
  if (recovering) {
    recoveryForm(client, login, !!data.session);
    return;
  }
  user = data.session?.user;
  if (!user) {
    if(new URLSearchParams(location.search).get("signup")==="1"){signup();return;}
    login();
    return;
  }
  try {
    await refresh();
    startPolling();
  } catch (e) {
    render();
    notify("โหลดฐานข้อมูลไม่สำเร็จ: " + message(e), true);
  }
}
const competitions=competitionTools({getDB:()=>db,client,modal,input,select,escape,button});
start();

function paintMatchClocks(){document.querySelectorAll("[data-match-clock]").forEach(node=>{const m=db.matches.find(m=>m.id===node.dataset.matchClock);if(!m)return;const text=clockText(m.obs_result?.clock,m.obs_synced_at);node.textContent=text.time+" | "+text.label;});}
setInterval(paintMatchClocks,1000);

document.addEventListener('input',e=>{if(e.target.id==='team-search'){teamFilters.query=e.target.value;document.querySelector('#team-results').innerHTML=teamResults(db,crest,button,teamFilters);}});
document.addEventListener('change',e=>{if(e.target.id==='team-status'){teamFilters.status=e.target.value;document.querySelector('#team-results').innerHTML=teamResults(db,crest,button,teamFilters);}});
import {shirtNumber} from './shirt-number.js';
