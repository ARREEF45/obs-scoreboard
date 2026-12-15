import {
  formats,
  competitionLabel,
  initialSchedule,
  knockout,
  groupTables,
} from "./tournaments.js";
import { score } from "./domain.js";
import {allocateSlots} from './schedule-slots.js';
function groupLabel(number, style) {
  if (style !== 'letters') return String(number);
  let label = '';
  for (let n = Number(number); n > 0; n = Math.floor((n - 1) / 26))
    label = String.fromCharCode(65 + (n - 1) % 26) + label;
  return label;
}
export function competitionTools({
  getDB,
  client,
  modal,
  input,
  select,
  escape,
  button,
}) {
  const rpc = async (name, args) => {
    const { data, error } = await client.rpc(name, args);
    if (error) {
      if(error.code==='PGRST202'&&['fm_competition_delete_preview','fm_delete_competition'].includes(name))throw Error('กรุณาติดตั้ง SQL 007_delete_competition.sql ก่อนใช้ปุ่มลบรายการ');
      if (error.code === "PGRST202")
        throw Error(
          "กรุณาติดตั้ง SQL 005_competition_structure.sql ก่อนใช้โครงสร้างการแข่งขัน",
        );
      throw error;
    }
    return data;
  };
  const label = (c) => competitionLabel(c);
  const choices = () =>
    getDB().competitions.map((c) => ({ ...c, name: label(c) }));
  function fields(r) {
    return (
      "<fieldset><legend>โครงสร้างการแข่งขัน</legend>" +
      select(
        "recurrence",
        "ลักษณะรายการ",
        [
          { id: "once", name: "จัดครั้งเดียว" },
          { id: "recurring", name: "จัดต่อเนื่องหลายฤดูกาล" },
        ],
        r.series_key ? "recurring" : "once",
      ) +
      `<label>อยู่ภายใต้รายการ / ฤดูกาล</label><select name="parent_id"><option value="">เป็นรายการหลัก</option>${choices()
        .filter((c) => c.id !== r.id)
        .map(
          (c) =>
            `<option value="${c.id}" ${c.id === r.parent_id ? "selected" : ""}>${escape(c.name)}</option>`,
        )
        .join("")}</select>` +
      select(
        "format",
        "รูปแบบการแข่งขัน",
        Object.entries(formats).map(([id, name]) => ({ id, name })),
        r.format || "league",
      ) +
      input(
        "group_count",
        "จำนวนกลุ่ม (สำหรับแบ่งกลุ่ม)",
        r.group_count ?? 1,
        "number",
        'min="1" max="64" step="1" required',
      ) +
      input("starts_on", "วันเริ่ม", r.starts_on || "", "date") +
      input("ends_on", "วันสิ้นสุด", r.ends_on || "", "date") +
      `<label>ส่งทีมที่ผ่านไปยังรายการ / รอบ</label><select name="advance_to"><option value="">ยังไม่กำหนด / รอบสุดท้าย</option>${choices()
        .filter((c) => c.id !== r.id)
        .map(
          (c) =>
            `<option value="${c.id}" ${c.id === r.advance_to ? "selected" : ""}>${escape(c.name)}</option>`,
        )
        .join("")}</select>` +
      input(
        "advance_count",
        "จำนวนทีมที่ผ่านไปยังรอบปลายทาง",
        r.advance_count || 1,
        "number",
        'min="1" max="128" required',
      ) +
      input('qualifying_places','จำนวนอันดับเข้ารอบในตาราง (ต่อกลุ่ม / 0 = ไม่แสดง)',r.tournament_state?.qualifying_places??(r.advance_to&&r.format!=='groups'?r.advance_count:0),'number','min="0" max="128" step="1" required')+
      `<label for="qualification-rules">กติกา / เงื่อนไขผ่านเข้ารอบ</label><textarea id="qualification-rules" name="qualification_rules" maxlength="5000" rows="4">${escape(r.qualification_rules||'')}</textarea><p class="form-help">ระบุเงื่อนไข เช่น อันดับ 1–2 ผ่าน หากคะแนนเท่ากันใช้เฮดทูเฮด ผู้จัดตรวจและยืนยันตามกติกานี้ ข้อความจะเผยแพร่เมื่อเปิดรายการสาธารณะ</p>`+
      '<p class="form-help">ตัวอย่าง: IFC LEAGUE 2569 → รอบจังหวัดสงขลา / รอบจังหวัดปัตตานี / Champions League แล้วกำหนดให้แต่ละจังหวัดส่งทีมไป Champions League การผ่านเข้ารอบต้องให้ผู้จัดยืนยันก่อน</p></fieldset>'
    );
  }
  function payload(data, r) {
    const places=Number(data.qualifying_places);
    if(!Number.isInteger(places)||places<0||places>128)throw Error('จำนวนอันดับเข้ารอบต้องเป็น 0–128');
    data.tournament_state={...r.tournament_state,qualifying_places:places};
    delete data.qualifying_places;
    const parent = getDB().competitions.find((c) => c.id === data.parent_id);
    data.series_key =
      data.recurrence === "recurring" && !parent
        ? r.series_key || crypto.randomUUID()
        : null;
    delete data.recurrence;
    data.parent_id = data.parent_id || null;
    data.advance_to = data.advance_to || null;
    if (parent) data.season = parent.season;
    if (data.series_key && !data.season.trim())
      throw Error("ระบุฤดูกาล / ปีที่จัด สำหรับรายการต่อเนื่อง");
    data.starts_on = data.starts_on || null;
    data.ends_on = data.ends_on || null;
    if (data.starts_on && data.ends_on && data.ends_on < data.starts_on)
      throw Error("วันสิ้นสุดต้องไม่ก่อนวันเริ่ม");
    data.group_count = Number(data.group_count);
    data.advance_count = Number(data.advance_count);
    return data;
  }
  function extra(c) {
    const db = getDB(),
      parent = db.competitions.find((x) => x.id === c.parent_id),
      destination = db.competitions.find((x) => x.id === c.advance_to);
    return `<p>${escape(formats[c.format] || formats.league)} · ${c.series_key ? "ต่อเนื่องหลายฤดูกาล" : c.parent_id ? "รอบย่อย" : "รายการครั้งเดียว"}</p>${parent ? `<p>ภายใต้ ${escape(label(parent))}</p>` : ""}${destination ? `<p>ผ่าน ${c.advance_count} ทีม → ${escape(label(destination))}</p>` : ""}<div class="actions">${button("เพิ่มรอบ / จังหวัด", "child-competition", c.id)}${!c.parent_id ? button("สร้างฤดูกาลใหม่", "copy-season", c.id) : ""}${button("ลบรายการ", "delete-competition", c.id, "danger")}${destination ? button("ยืนยันทีมผ่านเข้ารอบ", "advance-teams", c.id) : ""}</div>`;
  }
  function copy(id) {
    const c = getDB().competitions.find((c) => c.id === id);
    modal(
      "สร้างฤดูกาลใหม่ · " + c.name,
      input("season", "ฤดูกาล / ปีใหม่", "", "text", "required") +
        '<label><input type="checkbox" name="teams"> คัดลอกทีมที่เข้าร่วมทุกระดับ</label><p>คัดลอกโครงสร้างและเงื่อนไขเข้ารอบ ผลการแข่งขัน โปรแกรม สถิติ และการเปิดเผยสาธารณะเริ่มใหม่</p>',
      (f) =>
        rpc("fm_copy_season", {
          p_id: id,
          p_season: f.get("season"),
          p_copy_teams: f.has("teams"),
        }),
    );
  }
  async function deleteCompetition(id) {
    const snapshot=await rpc('fm_competition_delete_preview',{p_id:id});
    const c=snapshot.competitions.find(c=>c.id===id);
    modal('ลบรายการแข่งขัน · '+label(c),
      `<p>จะลบข้อมูลต่อไปนี้ถาวร:</p><ul><li>รายการและรอบย่อย ${snapshot.competitions.length} รายการ</li><li>โปรแกรม / ผลการแข่งขัน ${snapshot.matches.length} นัด</li><li>การลงทะเบียนทีม ${snapshot.entries.length} รายการ</li><li>รายชื่อผู้เล่นในแมตช์ ${snapshot.lineups.length} รายการ</li><li>เหตุการณ์ประตู / ใบ ${snapshot.events.length} รายการ</li></ul><p>${snapshot.competitions.map(x=>escape(label(x))).join('<br>')}</p><p>ทีมและนักเตะในคลังกลาง รวมถึงฤดูกาลอื่นจะยังอยู่</p>${snapshot.incoming.length?`<p>ยกเลิกปลายทางเข้ารอบของ: ${snapshot.incoming.map(x=>escape(label(x))).join(', ')} โดยไม่ลบรายการเหล่านี้</p>`:''}`+
      input('confirm_name','พิมพ์ชื่อรายการเพื่อยืนยัน: '+escape(c.name),'','text','required'),
      async f=>{
        if(f.get('confirm_name')!==c.name)throw Error('ชื่อรายการไม่ตรง กรุณาพิมพ์ชื่อให้ตรงก่อนลบ');
        try{await rpc('fm_delete_competition',{p_id:id,p_expected:snapshot});}
        catch(e){if(e.message?.includes('DELETE_CONFLICT'))throw Error('ข้อมูลเปลี่ยนแปลงหลังเปิดหน้าลบ กรุณาปิดแล้วเปิดหน้าลบอีกครั้งเพื่อตรวจข้อมูลล่าสุด');throw e;}
      });
    const submit=document.querySelector('#modal button[type="submit"]');
    submit.textContent='ยืนยันลบถาวร';submit.classList.add('danger');
  }
  function advance(id) {
    const db = getDB(),
      c = db.competitions.find((c) => c.id === id),
      entries = db.entries.filter((e) => e.competition_id === id);
    modal(
      "ยืนยันทีมผ่านเข้ารอบ",
      `<p>เลือก ${c.advance_count} ทีม ผู้จัดตรวจผลและเกณฑ์ตัดสินก่อนยืนยัน</p><p style="white-space:pre-wrap">${escape(c.qualification_rules||'')}</p>` +
        entries
          .map(
            (e) =>
              `<label><input type="checkbox" name="teams" value="${e.team_id}"> ${escape(db.teams.find((t) => t.id === e.team_id)?.name)}</label>`,
          )
          .join(""),
      (f) =>
        rpc("fm_advance_teams", {
          p_source: id,
          p_version: c.version,
          p_teams: f.getAll("teams"),
        }),
    );
  }
  function schedule(id) {
    const db = getDB(),
      c = db.competitions.find((c) => c.id === id);
    if (!c) throw Error("เลือกรายการแข่งขันก่อน");
    const games = db.matches.filter((m) => m.competition_id === id),
      ids = db.entries
        .filter((e) => e.competition_id === id)
        .map((e) => e.team_id),
      state = c.tournament_state || {};
    const name = (id) => db.teams.find((t) => t.id === id)?.name || id;
    if (ids.length < 2) throw Error("ลงทะเบียนอย่างน้อย 2 ทีมก่อน");
    if (games.length && !state.phase)
      throw Error("รายการนี้มีโปรแกรมที่จัดเองแล้ว กรุณาเพิ่มคู่แข่งขันเอง");
    if (state.phase === "league")
      throw Error("สร้างโปรแกรมลีกแล้ว สามารถแก้ไขแต่ละนัดได้");
    let additional = "",
      latest = [],
      tables = [];
    if (state.phase === "knockout") {
      latest = games.filter(
        (m) => m.stage === "knockout" && m.round === state.round,
      );
      if (latest.some((m) => m.status !== "finished"))
        throw Error("บันทึกผลให้ครบทุกคู่ของรอบล่าสุดก่อน");
      if (latest.length === 1 && !state.byes?.length)
        throw Error("ถึงรอบชิงชนะเลิศแล้ว ไม่มีรอบถัดไป");
      additional =
        "<h3>ยืนยันผู้ชนะของรอบล่าสุด</h3>" +
        latest
          .map((m) => {
            const s = score(m, db.events);
            return select(
              "winner-" + m.id,
              `${escape(name(m.home_id))} ${s.home} : ${s.away} ${escape(name(m.away_id))}`,
              [m.home_id, m.away_id].map((id) => ({ id, name: name(id) })),
              s.home === s.away ? "" : s.home > s.away ? m.home_id : m.away_id,
            );
          })
          .join("") +
        "<p>หากเสมอ ให้เลือกผู้ชนะหลังต่อเวลาหรือจุดโทษตามกติกา</p>";
    } else if (state.phase === "group") {
      if (games.some((m) => m.status !== "finished"))
        throw Error("บันทึกผลรอบแบ่งกลุ่มให้ครบก่อน");
      tables = groupTables(c, db.teams, games, db.events);
      additional =
        "<h3>เลือกทีมเข้ารอบน็อกเอาต์</h3><p>เลือกจำนวนทีมจากแต่ละกลุ่มได้เอง ตรวจเกณฑ์กรณีคะแนนเท่ากันก่อนยืนยัน</p>" +
        tables
          .map(
            (g, gi) =>
              `<fieldset><legend>กลุ่ม ${escape(g.name)}</legend>${g.rows.map((t, i) => `<label><input type="checkbox" name="qualified" value="${t.id}" ${i < 2 ? "checked" : ""}> ${i + 1}. ${escape(t.name)} (${t.points} คะแนน)</label>${input("seed-" + t.id, "ลำดับจัดคู่", ids.indexOf(t.id) + 1, "number", 'min="1" required')}`).join("")}</fieldset>`,
          )
          .join("");
    } else if (c.format === "groups") {
      additional =
        "<h3>กำหนดกลุ่มของแต่ละทีม</h3>" +
        select('group_style','รูปแบบชื่อกลุ่ม',[
          {id:'numbers',name:'ตัวเลข (1, 2, 3, …)'},
          {id:'letters',name:'ตัวอักษร (A, B, C, …)'},
        ],'numbers') +
        ids
          .map((id, i) =>
            select(
              "group-" + id,
              escape(name(id)),
              Array.from({ length: c.group_count }, (_, j) => ({
                id: String(j + 1),
                name: "กลุ่ม " + (j + 1),
              })),
              String((i % c.group_count) + 1),
            ),
          )
          .join("");
    } else if (!state.phase && c.format === "knockout") {
      additional =
        "<h3>กำหนดลำดับจัดคู่ / สิทธิ์ผ่านรอบแรก</h3>" +
        ids
          .map((id, i) =>
            input(
              "seed-" + id,
              escape(name(id)),
              i + 1,
              "number",
              'min="1" required',
            ),
          )
          .join("");
    }
    function planFrom(f) {
      const ordered = (selected) => {
        const values = selected.map((id) => Number(f.get("seed-" + id)));
        if (
          values.some((v) => !Number.isInteger(v) || v < 1) ||
          new Set(values).size !== values.length
        )
          throw Error("กำหนดลำดับจัดคู่เป็นจำนวนเต็มที่ไม่ซ้ำกัน");
        return [...selected].sort(
          (a, b) => Number(f.get("seed-" + a)) - Number(f.get("seed-" + b)),
        );
      };
      let plan;
      if (state.phase === "knockout")
        plan = knockout(
          [
            ...(state.byes || []),
            ...latest.map((m) => f.get("winner-" + m.id)),
          ],
          state.round + 1,
        );
      else if (state.phase === "group")
        plan = knockout(ordered(f.getAll("qualified")), state.round + 1);
      else
        plan = initialSchedule(
          c,
          c.format === "knockout" ? ordered(ids) : ids,
          f.has("double"),
          Object.fromEntries(ids.map((id) => [id, groupLabel(f.get("group-" + id) || '', f.get('group_style'))])),
        );
      return plan;
    }
    modal(
      "สร้างโปรแกรม · " + (formats[c.format] || formats.league),
      additional +
        input(
          "start",
          "วันเวลาเริ่ม (ประเทศไทย)",
          "",
          "datetime-local",
          "required",
        ) +
        input('teams_per_day','จำนวนทีมสูงสุดที่แข่งต่อวัน',Math.min(ids.length,8),'number','min="2" max="256" step="1" required')+
        input('field_count','จำนวนสนาม',1,'number','min="1" max="32" step="1" required')+
        '<div id="schedule-venues"></div>'+
        input('match_minutes','เวลาต่อคู่ รวมพักครึ่ง (นาที)',120,'number','min="1" max="720" step="1" required')+
        input('break_minutes','เว้นระหว่างคู่ในสนามเดียวกัน (นาที)',15,'number','min="0" max="240" step="1" required')+
        input("gap", "ระยะห่างจากวันสุดท้ายของรอบก่อนถึงรอบถัดไป (วัน)", 7, "number", 'min="1" max="365" step="1" required') +
        (!state.phase && c.format !== "knockout"
          ? '<label><input name="double" type="checkbox"> พบกันเหย้า–เยือน</label>'
          : "") +
        '<p>หนึ่งคู่ใช้ 2 ทีม แต่ละทีมแข่งไม่เกินวันละ 1 นัด เช่น 8 ทีม = ไม่เกิน 4 คู่ต่อวัน สนามต่างกันเริ่มพร้อมกันได้ สนามเดียวกันเรียงเวลาและเวลาพัก คู่ที่เกินจำนวนหรือแข่งไม่ทันก่อนเที่ยงคืนเลื่อนไปวันถัดไป โดยเริ่มเวลาเดิม</p><div id="schedule-preview" aria-live="polite"></div>',
      async (f) => {
        const plan = planFrom(f);
        const rows = timedRows(plan,f).map(({courtOrder,...m})=>m);
        await rpc("fm_save_schedule", {
          p_id: id,
          p_version: c.version,
          p_rows: rows,
          p_state: {...state,...plan.state,...(state.phase==='group'?{group_qualifiers:f.getAll('qualified')}:{})},
        });
      },
    );
    function timedRows(plan,f){
      const count=Number(f.get('field_count'));
      if(!Number.isInteger(count)||count<1||count>32)throw Error('จำนวนสนามต้องเป็น 1–32 สนาม');
      return allocateSlots(plan.rows,{start:f.get('start'),teamsPerDay:Number(f.get('teams_per_day')),venues:Array.from({length:count},(_,i)=>f.get('venue_'+i)||''),minutes:Number(f.get('match_minutes')),breakMinutes:Number(f.get('break_minutes')),gapDays:Number(f.get('gap'))});
    }
    const form = document.querySelector("#modal-form"),
      preview = document.querySelector("#schedule-preview");
    const show = () => {
      try {
        const f=new FormData(form),plan = planFrom(f);
        const rows=f.get('start')?timedRows(plan,f):plan.rows;
        preview.innerHTML =
          "<h3>ตรวจคู่แข่งขันก่อนบันทึก</h3>" +
          rows
            .map(
              (m) =>
                `<p>${m.kickoff?`<strong>${new Date(m.kickoff).toLocaleString('th-TH',{timeZone:'Asia/Bangkok',dateStyle:'medium',timeStyle:'short'})} · ${escape(m.venue)} · คู่ที่ ${m.courtOrder}</strong><br>`:''}รอบ ${m.round}${m.group_name ? " · กลุ่ม " + escape(m.group_name) : ""}: ${escape(name(m.home_id))} — ${escape(name(m.away_id))}</p>`,
            )
            .join("") +
          (plan.state.byes.length
            ? "<p>ผ่านรอบแรก: " +
              plan.state.byes.map((id) => escape(name(id))).join(", ") +
              "</p>"
            : "");
      } catch (e) {
        preview.textContent = e.message;
      }
    };
    form.elements.group_style?.addEventListener('change', event => {
      for (const option of form.querySelectorAll('select[name^="group-"] option')) {
        if (option.value) option.textContent = 'กลุ่ม ' + groupLabel(option.value, event.target.value);
      }
    });
    form.addEventListener("input", show);
    form.addEventListener("change", show);
    const fieldCount=document.querySelector('#f-field_count'),venueBox=document.querySelector('#schedule-venues');
    const renderVenues=()=>{const n=Number(fieldCount.value);if(!Number.isInteger(n)||n<1||n>32)return;const previous=new FormData(form);venueBox.innerHTML=Array.from({length:n},(_,i)=>input('venue_'+i,'ชื่อสนาม '+(i+1),previous.get('venue_'+i)||'สนาม '+(i+1),'text','required maxlength="120"')).join('');show();};
    fieldCount.addEventListener('input',renderVenues);renderVenues();
    show();
  }
  return { fields, payload, extra, copy, advance, schedule, deleteCompetition };
}
