// Local Supabase-compatible transport over real PostgreSQL (PGlite).
// This test never connects to a user's Supabase project.
import { PGlite } from "@electric-sql/pglite";
import { chromium } from "playwright-core";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
const db = new PGlite(),
  owner = "00000000-0000-4000-8000-000000000001";
await db.exec(
  `create role authenticated;create role anon;create schema auth;create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;grant usage on schema auth,public to authenticated,anon;grant execute on function auth.uid() to authenticated,anon;insert into auth.users values('${owner}','owner@example.com',now());`,
);
await db.exec(
  fs.readFileSync("supabase/migrations/001_football_manager.sql", "utf8"),
);
await db.exec(fs.readFileSync('supabase/migrations/003_broadcast_results.sql','utf8'));
await db.exec(fs.readFileSync('supabase/migrations/004_public_competitions.sql','utf8'));
await db.exec(fs.readFileSync('supabase/migrations/005_competition_structure.sql','utf8'));
await db.exec(fs.readFileSync('supabase/migrations/006_single_group.sql','utf8'));
await db.exec(fs.readFileSync('supabase/migrations/007_delete_competition.sql','utf8'));
await db.exec(fs.readFileSync('supabase/migrations/008_competition_logos.sql','utf8'));
await db.exec(fs.readFileSync('supabase/migrations/009_qualification_standings.sql','utf8'));
await db.exec(fs.readFileSync('supabase/migrations/010_competition_members.sql','utf8'));
await db.exec(fs.readFileSync('supabase/migrations/011_team_squads.sql','utf8'));
await db.exec(fs.readFileSync('supabase/migrations/012_entry_squads.sql','utf8'));
await db.exec(fs.readFileSync('supabase/migrations/013_shirt_numbers.sql','utf8'));
await db.exec(`set role authenticated;set request.jwt.claim.sub='${owner}'`);
const seeded = await db.query(
  "insert into fm_teams(name) values('Bangkok FC'),('South United') returning *",
);
const [home, away] = seeded.rows;
await db.query(
  "insert into fm_players(team_id,name,number) values($1,'Striker','9'),($1,'Playmaker','10'),($2,'Defender','5')",
  [home.id, away.id],
);
const {
  rows: [cup],
} = await db.query(
  "insert into fm_competitions(name) values('Test Cup') returning *",
);
await db.query(
  "insert into fm_entries(competition_id,team_id) values($1,$2),($1,$3)",
  [cup.id, home.id, away.id],
);
const {
  rows: [fixture],
} = await db.query(
  "insert into fm_matches(competition_id,home_id,away_id,status) values($1,$2,$3,$4) returning *",
  [cup.id, home.id, away.id, "live"],
);
let browser;
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const route = url.pathname;
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "*");
  res.setHeader(
    "Access-Control-Allow-Methods",
    "GET,POST,PATCH,DELETE,OPTIONS",
  );
  if (req.method === "OPTIONS") {
    res.writeHead(200);
    res.end();
    return;
  }
  try {
    if (route.startsWith("/auth/v1/")) {
      if(route==='/auth/v1/signup'){
        let text='';for await(const chunk of req)text+=chunk;
        const body=JSON.parse(text);assert.equal(body.email,'new@example.com');assert.ok(body.password.length>=8);
        res.setHeader('Content-Type','application/json');res.end(JSON.stringify({id:owner,email:body.email,identities:[]}));return;
      }
      const payload = {
        sub: owner,
        role: "authenticated",
        exp: Math.floor(Date.now() / 1000) + 3600,
      };
      const token =
        Buffer.from("{}").toString("base64url") +
        "." +
        Buffer.from(JSON.stringify(payload)).toString("base64url") +
        ".test";
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({
          access_token: token,
          refresh_token: "test-refresh",
          expires_in: 3600,
          token_type: "bearer",
          user: {
            id: owner,
            email: "admin@test.local",
            aud: "authenticated",
            role: "authenticated",
          },
        }),
      );
      return;
    }
    if (route.startsWith("/rest/v1/")) {
      let text = "";
      for await (const chunk of req) text += chunk;
      const body = text ? JSON.parse(text) : null;
      let rows;
      if (route.includes("/rpc/")) {
        const name = path.basename(route);
        assert.ok(["fm_save_entries","fm_accept_competition_invites","fm_list_competition_members","fm_add_competition_member","fm_remove_competition_member","fm_save_lineup", "fm_import_team", "fm_copy_season", "fm_save_schedule", "fm_advance_teams", "fm_competition_delete_preview", "fm_delete_competition"].includes(name));
        const names = Object.keys(body||{});
        const args = names.map((name, i) => `${name} := $${i + 1}`).join(",");
        rows = (
          await db.query(
            `select public.${name}(${args})`,
            Object.values(body||{}).map((v) =>
              v!==null && typeof v === "object" && !(name==='fm_advance_teams'&&Array.isArray(v)) ? JSON.stringify(v) : v,
            ),
          )
        ).rows;
        if(['fm_competition_delete_preview','fm_list_competition_members','fm_add_competition_member'].includes(name))rows=rows[0][name];
      } else {
        const table = path.basename(route);
        assert.match(
          table,
          /^fm_(teams|players|entries|competitions|matches|lineups|events)$/,
        );
        const args = [],
          conditions = [];
        for (const [key, value] of url.searchParams) {
          if (["select", "order", "limit", "offset"].includes(key)) continue;
          assert.match(key, /^[a-z_]+$/);
          if (value.startsWith("eq.")) {
            args.push(value.slice(3));
            conditions.push(`${key}=$${args.length}`);
          } else if (value.startsWith("in.(")) {
            const vals = value.slice(4, -1).split(",");
            const terms = vals.map((v) => {
              args.push(v);
              return "$" + args.length;
            });
            conditions.push(`${key} in (${terms.join(",")})`);
          }
        }
        const where = conditions.length
          ? " where " + conditions.join(" and ")
          : "";
        if (req.method === "GET")
          rows = (
            await db.query(
              `select * from ${table}${where} order by id limit ${Number(url.searchParams.get("limit") || 1000)} offset ${Number(url.searchParams.get("offset") || 0)}`,
              args,
            )
          ).rows;
        else if (req.method === "POST")
          rows = await db.transaction(async (tx) => {
            const result = [];
            for (const record of Array.isArray(body) ? body : [body]) {
              const keys = Object.keys(record);
              keys.forEach((k) => assert.match(k, /^[a-z_]+$/));
              result.push(
                ...(
                  await tx.query(
                    `insert into ${table}(${keys.join(",")}) values(${keys.map((_, i) => "$" + (i + 1)).join(",")}) returning *`,
                    Object.values(record),
                  )
                ).rows,
              );
            }
            return result;
          });
        else if (req.method === "PATCH") {
          const values = Object.entries(body).map(([key, value]) => {
            assert.match(key, /^[a-z_]+$/);
            args.push(value);
            return `${key}=$${args.length}`;
          });
          rows = (
            await db.query(
              `update ${table} set ${values.join(",")}${where} returning *`,
              args,
            )
          ).rows;
        } else
          rows = (
            await db.query(`delete from ${table}${where} returning *`, args)
          ).rows;
      }
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify(
          req.headers.accept?.includes("vnd.pgrst.object") ? rows[0] : rows,
        ),
      );
      return;
    }
    const file = path.resolve("dist", "." + route);
    assert.ok(
      file.startsWith(path.resolve("dist") + path.sep) || route === "/",
    );
    const target = route === "/" ? path.resolve("dist/index.html") : file;
    res.setHeader(
      "Content-Type",
      target.endsWith(".js")
        ? "text/javascript"
        : target.endsWith(".css")
          ? "text/css"
          : "text/html",
    );
    res.end(fs.readFileSync(target));
  } catch (error) {
    res.writeHead(400, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ message: error.message, code: error.code }));
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${server.address().port}`;
try {
  const executablePath =
    process.env.BROWSER_PATH ||
    [
      "C:/Program Files/Google/Chrome/Application/chrome.exe",
      "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    ].find(fs.existsSync);
  browser = await chromium.launch({
    executablePath,
    headless: true,
    args: ["--no-sandbox"],
  });
  const page = await browser.newPage({
    viewport: { width: 1440, height: 1000 },
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/fonts.googleapis.com/**", (route) => route.abort());
  await page.route('https://ascxzymhwswfwpjwzcdx.supabase.co/**',async route=>{
    const req=route.request(),url=new URL(req.url());
    const response=await page.request.fetch(base+url.pathname+url.search,{method:req.method(),headers:req.headers(),data:req.postData()||undefined});
    await route.fulfill({response});
  });
  await page.addInitScript(
    (config) =>
      localStorage.setItem("football.cloud.config", JSON.stringify(config)),
    { url: base, key: "sb_publishable_test" },
  );
  await page.goto(base);
  await page.locator('#open-signup').click();
  await page.locator('#signup-email').fill('new@example.com');
  await page.locator('#signup-password').fill('test-password');
  await page.locator('#signup-confirm').fill('test-password');
  await page.locator('#signup-form button').click();
  await page.locator('#signup-form').waitFor({state:'hidden'});
  assert.match(await page.locator('#signup-status').textContent(),/ยืนยันบัญชี/);
  await page.locator('#back-login').click();
  await page.getByLabel("อีเมล").fill("admin@test.local");
  await page.getByLabel("รหัสผ่าน").fill("test-password");
  await page.getByRole("button", { name: "เข้าสู่ระบบ", exact: true }).click();
  await page.getByRole("heading", { name: "ภาพรวม", exact: true }).waitFor();
  await page.locator('[data-action="nav"][data-id="players"]').click();
  const numberSort=page.locator('th button[data-action="sort-players"]').first();
  await page.locator('#player-search').fill(' RIK ');
  assert.equal(await page.locator('#player-results tbody tr').count(),1);
  assert.match(await page.locator('#player-results').textContent(),/Striker/);
  await page.locator('#player-search').fill('');
  await numberSort.click();
  assert.deepEqual(await page.locator('tbody td:first-child').allTextContents(),['5','9','10']);
  await numberSort.click();
  assert.deepEqual(await page.locator('tbody td:first-child').allTextContents(),['10','9','5']);
  await page.locator('tr').filter({hasText:'Striker'}).locator('button').click();
  for(const squad of ['U-14','U-16'])await page.locator('#squad-checks input[value="'+squad+'"]').check();
  await page.locator('#modal button[type="submit"]').click();
  await page.locator('#modal').waitFor({state:'hidden'});
  await page.getByText('U-14, U-16',{exact:true}).waitFor({timeout:5000});
  await page.locator('#roster-squad').selectOption('U-16');
  assert.equal(await page.locator('th').first().getAttribute('aria-sort'),'descending');
  await page.locator('[data-action="edit-players"][data-id=""]').click();
  await page.locator('#player-team-search').fill('ngk');
  assert.equal(await page.locator('#player-team-results button').count(),1);
  await page.locator('#player-team-results button').click();
  assert.equal(await page.locator('#f-team_id').inputValue(),home.id);
  assert.equal(await page.locator('#f-position').inputValue(),'');
  assert.equal(await page.locator('#f-position').evaluate(el=>el.required),false);
  assert.equal(await page.locator('#squad-checks input:checked').count(),0);
  await page.locator('#modal [data-action="close"]').click();
  await page.locator('tr').filter({hasText:'Striker'}).locator('button').click();
  assert.equal(await page.locator('#squad-checks input:checked').count(),2);
  await page.locator('#f-position').selectOption('ST');
  await page.locator('[data-shirt="U-14"]').fill('17');
  await page.locator('[data-shirt="U-16"]').fill('23');
  await page.locator('#modal button[type="submit"]').click();
  await page.locator('tbody').getByText('ST',{exact:true}).waitFor();
  assert.equal(await page.locator('tbody tr').count(),1);
  assert.match(await page.locator('tbody').textContent(),/U-14 #17, U-16 #23/);
  assert.equal(await page.locator('tbody td').first().textContent(),'23');
  await assert.rejects(db.query("update fm_teams set squads=array['U-14'] where id=$1",[home.id]),/SQUAD_IN_USE/);
  await page
    .getByRole("button", { name: "โปรแกรมการแข่งขัน", exact: true })
    .click();
  const matchSearch=page.locator('#match-team-search');
  for(const [query,count] of [['NGK',1],[' united ',1],['unknown team',0],['',1]]){
    await matchSearch.fill(query);
    assert.equal(await page.locator('#match-results tbody tr').count(),count);
  }
  await page.getByRole("button", { name: "เปิดแมตช์", exact: true }).click();
  await page
    .getByRole("button", { name: "ตัวจริง / ตัวสำรอง", exact: true })
    .click();
  await page.getByRole("button", { name: "จัดผู้เล่นนัดนี้" }).first().click();
  await page.locator('#lineup-squad').selectOption('U-14');
  assert.equal(await page.locator('.lineup-row:visible').count(),1);
  await page.locator('#lineup-squad').selectOption('');
  const lineup = page.locator("#modal .lineup-row select");
  for(const name of ['Striker','Playmaker']){
    await page.locator('#lineup-search').fill(name);
    await page.locator('.lineup-row:visible select').selectOption('starter');
  }
  await page
    .locator("#modal")
    .getByRole("button", { name: "บันทึก", exact: true })
    .click();
  await page.locator("#modal").waitFor({ state: "hidden" });
  await page
    .getByRole("button", { name: "เหตุการณ์ / ผลการแข่งขัน", exact: true })
    .click();
  await page.getByRole("button", { name: "+ บันทึกประตู / ใบ" }).click();
  await page.locator("#f-player_id").selectOption({ label: "9 Striker" });
  await page.locator("#f-assist_id").selectOption({ label: "10 Playmaker" });
  await page.getByLabel("นาที", { exact: true }).fill("23");
  await page
    .locator("#modal")
    .getByRole("button", { name: "บันทึก", exact: true })
    .click();
  await page.locator("#modal").waitFor({ state: "hidden" });
  await page.waitForFunction(()=>document.querySelector('.match-head .score')?.textContent==='1 : 0');
  await page.getByRole("button", { name: "สถิตินักเตะ", exact: true }).click();
  assert.match(await page.locator("tbody").textContent(), /Striker/);
  const striker = page.locator("tr").filter({ hasText: "Striker" });
  assert.equal(await striker.locator("td").nth(2).textContent(), "1");
  const assistant = page.locator("tr").filter({ hasText: "Playmaker" });
  assert.equal(await assistant.locator("td").nth(3).textContent(), "1");
  await page.getByRole("button", { name: "ทีมทั้งหมด", exact: true }).click();
  await page.getByRole("button", { name: "+ เพิ่มทีม", exact: true }).click();
  await page.getByLabel("ชื่อทีม", { exact: true }).fill("New Team");
  await page
    .locator("#modal")
    .getByRole("button", { name: "บันทึก", exact: true })
    .click();
  await page.locator("#modal").waitFor({ state: "hidden" });
  await page.getByRole("heading", { name: "New Team", exact: true }).waitFor();
  await page
    .getByRole("button", { name: "โปรแกรมการแข่งขัน", exact: true })
    .click();
  await page.getByRole("button", { name: "บันทึกผล", exact: true }).click();
  await page.getByLabel('สกอร์ทีมเหย้า',{exact:true}).fill('3');
  await page.getByLabel('สกอร์ทีมเยือน',{exact:true}).fill('2');
  await page.getByLabel("สถานะ", { exact: true }).selectOption("finished");
  await page
    .locator("#modal")
    .getByRole("button", { name: "บันทึก", exact: true })
    .click();
  await page.locator("#modal").waitFor({ state: "hidden" });
  await page.getByRole("button", { name: "ตารางคะแนน", exact: true }).click();
  await page.locator("#competition-filter").selectOption(cup.id);
  const winner = page.locator("tr").filter({ hasText: "Bangkok FC" });
  assert.equal(await winner.locator("td").last().textContent(), "3");
  fs.mkdirSync("artifacts", { recursive: true });
  await page.screenshot({
    path: "artifacts/standings-desktop.png",
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('#app-sidebar').waitFor({state:'hidden'});
  await page.locator('#mobile-menu-toggle').click();
  assert.equal(await page.locator('.shell>main').evaluate(el=>el.inert),true);
  await page.screenshot({path:'artifacts/mobile-sidebar.png',fullPage:true,animations:'disabled'});
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#mobile-menu-toggle').getAttribute('aria-expanded'),'false');
  await page.locator('#mobile-menu-toggle').click();
  await page.locator('.sidebar-backdrop').click({position:{x:380,y:400}});
  assert.equal(await page.locator('.shell>main').evaluate(el=>el.inert),false);
  await page.locator('#mobile-menu-toggle').click();
  await page.getByRole("button", { name: "ทีมทั้งหมด", exact: true }).click();
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await page.screenshot({ path: "artifacts/teams-mobile.png", fullPage: true });
  await page.locator('#team-search').fill('South');
  assert.equal(await page.locator('.directory-team').count(),1);
  await page.locator('#team-search').fill('');
  await page.locator('#team-status').selectOption('archived');
  assert.equal(await page.locator('.directory-team').count(),0);
  await page.locator('#team-status').selectOption('');
  await page.setViewportSize({width:1440,height:1000});
  await page.screenshot({path:'artifacts/teams-desktop.png',fullPage:true});
  await page.setViewportSize({width:390,height:844});
  await page.locator('#mobile-menu-toggle').click();
  await page.locator('[data-action="nav"][data-id="competitions"]').click();
  await page.locator('[data-action="members"]').first().click();
  await page.locator('#member-email').fill('new.member@example.com');
  await page.locator('#member-form button[type="submit"]').click();
  await page.locator('[data-remove-email="new.member@example.com"]').waitFor();
  assert.equal((await db.query('select fm_list_competition_members($1) as data',[cup.id])).rows[0].data.pending.length,1);
  await page.locator('#modal [data-action="close"]').click();
  await page.locator('[data-action="entries"]').first().click();
  await page.locator('[name="squad-'+home.id+'"]').selectOption('U-14');
  await page.locator('#modal button[type="submit"]').click();
  await page.locator('#modal').waitFor({state:'hidden',timeout:4000});
  await page.waitForFunction(()=>!document.querySelector('[data-action="refresh"]').disabled);
  assert.equal((await db.query('select squad from fm_entries where competition_id=$1 and team_id=$2',[cup.id,home.id])).rows[0].squad,'U-14');
  await db.query('select fm_set_public_competition($1,true)',[cup.id]);
  const visible=(await db.query('select fm_public_competition($1) as payload',[cup.id])).rows[0].payload;
  assert.equal(visible.players.find(p=>p.name==='Striker').number,'17');
  await page.locator('[data-action="entries"]').first().click();
  assert.equal(await page.locator('[name="squad-'+home.id+'"]').inputValue(),'U-14');
  await page.locator('#modal [data-action="close"]').click();
  await page.locator('[data-action="edit-competitions"][data-id=""]').click();
  await page.locator('#f-name').fill('IFC LEAGUE');
  const logo=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=64;c.height=64;const ctx=c.getContext('2d');ctx.fillStyle='#167657';ctx.fillRect(0,0,64,64);ctx.fillStyle='white';ctx.font='bold 20px sans-serif';ctx.fillText('IFC',12,40);return c.toDataURL('image/png').split(',')[1];});
  await page.locator('#f-competition_logo').setInputFiles({name:'ifc.png',mimeType:'image/png',buffer:Buffer.from(logo,'base64')});
  await page.locator('#competition-logo-preview img').waitFor();
  await page.locator('#f-season').fill('2569');
  await page.locator('#f-recurrence').selectOption('recurring');
  await page.locator('#f-format').selectOption('groups');
  await page.locator('#modal button[type="submit"]').click();
  await page.locator('#modal').waitFor({state:'hidden'});
  const mainCard=page.locator('article').filter({has:page.getByRole('heading',{name:'IFC LEAGUE',exact:true})});
  await mainCard.locator('img.competition-logo').waitFor();
  await mainCard.locator('[data-action="child-competition"]').click();
  await page.locator('#f-name').fill('Province A');
  await page.locator('#f-format').selectOption('knockout');
  await page.locator('#modal button[type="submit"]').click();
  await page.locator('#modal').waitFor({state:'hidden'});
  await page.getByRole('heading',{name:'Province A',exact:true}).waitFor();
  await mainCard.locator('[data-action="copy-season"]').click();
  await page.locator('#f-season').fill('2570');
  await page.locator('#modal button[type="submit"]').click();
  await page.locator('#modal').waitFor({state:'hidden'});
  await page.waitForFunction(()=>document.querySelectorAll('[data-action="copy-season"]').length===3);
  assert.equal((await db.query("select * from fm_competitions where name='Province A' and season='2570'")).rows.length,1);
  assert.match((await db.query("select logo_data from fm_competitions where name='IFC LEAGUE' and season='2570'")).rows[0].logo_data,/^data:image\/webp;base64,/);
  await page.screenshot({path:'artifacts/competitions-mobile.png',fullPage:true});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.setViewportSize({width:1440,height:1000});
  await page.screenshot({path:'artifacts/competitions-desktop.png',fullPage:true});
  const row=await page.locator('.competition-row').first().boundingBox();assert.ok(row.width>row.height*3);
  await page.setViewportSize({width:390,height:844});
  const province=(await db.query("select * from fm_competitions where name='Province A' and season='2569'")).rows[0];
  await db.query('insert into fm_entries(competition_id,team_id) select $1,id from fm_teams',[province.id]);
  await page.locator('[data-action="refresh"]').click();
  await page.waitForFunction(()=>!document.querySelector('[data-action="refresh"]').disabled);
  await page.locator('#mobile-menu-toggle').click();
  await page.locator('[data-action="nav"][data-id="matches"]').click();
  const groupCup=(await db.query("insert into fm_competitions(name,format,group_count) values('Group Cup','groups',1) returning id")).rows[0];
  await db.query('insert into fm_entries(competition_id,team_id) select $1,id from fm_teams',[groupCup.id]);
  await page.locator('[data-action="refresh"]').click();
  await page.locator('#competition-filter').selectOption(groupCup.id);
  await page.locator('[data-action="schedule"]').click();
  assert.match(await page.locator('#schedule-preview').textContent(),/กลุ่ม 1/);
  await page.locator('#f-group_style').selectOption('letters');
  assert.match(await page.locator('#schedule-preview').textContent(),/กลุ่ม A/);
  await page.locator('#f-start').fill('2026-11-01T18:00');
  await page.locator('#modal button[type="submit"]').click();
  await page.locator('#modal').waitFor({state:'hidden'});
  assert.deepEqual((await db.query('select distinct group_name from fm_matches where competition_id=$1',[groupCup.id])).rows,[{group_name:'A'}]);
  await page.locator('#competition-filter').selectOption(province.id);
  await page.locator('[data-action="schedule"]').click();
  assert.equal(await page.locator('#schedule-preview p').count(),2);
  await page.locator('#f-start').fill('2026-11-01T18:00');
  await page.locator('#f-field_count').fill('2');
  await page.locator('#f-venue_0').fill('Main pitch');
  await page.locator('#f-venue_1').fill('Second pitch');
  await page.locator('#f-match_minutes').fill('90');
  await page.locator('#f-break_minutes').fill('15');
  assert.match(await page.locator('#schedule-preview').textContent(),/Main pitch/);
  await page.locator('#modal button[type="submit"]').click();
  await page.locator('#modal').waitFor({state:'hidden'});
  await db.query("update fm_matches set status='finished',obs_home_score=2,obs_away_score=1 where competition_id=$1",[province.id]);
  assert.equal((await db.query('select venue from fm_matches where competition_id=$1',[province.id])).rows[0].venue,'Main pitch');
  await page.locator('[data-action="refresh"]').click();
  await page.waitForFunction(()=>!document.querySelector('[data-action="refresh"]').disabled);
  await page.locator('[data-action="schedule"]').click();
  await page.locator('#f-start').fill('2026-11-08T18:00');
  await page.locator('#modal button[type="submit"]').click();
  await page.locator('#modal').waitFor({state:'hidden'});
  assert.equal((await db.query('select * from fm_matches where competition_id=$1',[province.id])).rows.length,2);
  await page.locator('#mobile-menu-toggle').click();
  await page.locator('[data-action="nav"][data-id="competitions"]').click();
  const deleting=page.locator('article').filter({has:page.getByRole('heading',{name:'IFC LEAGUE',exact:true})}).filter({hasText:'2569'});
  await deleting.locator('[data-action="delete-competition"]').click();
  await page.locator('#f-confirm_name').waitFor();
  await page.locator('#modal [data-action="close"]').click();
  assert.equal((await db.query('select * from fm_matches where competition_id=$1',[province.id])).rows.length,2);
  await deleting.locator('[data-action="delete-competition"]').click();
  await page.locator('#f-confirm_name').fill('IFC LEAGUE');
  await page.locator('#modal button[type="submit"]').click();
  await page.locator('#modal').waitFor({state:'hidden'});
  await deleting.waitFor({state:'detached'});
  assert.equal((await db.query('select * from fm_matches where competition_id=$1',[province.id])).rows.length,0);
  assert.equal((await db.query("select * from fm_competitions where name='Province A' and season='2570'")).rows.length,1);
  assert.equal((await db.query('select * from fm_teams')).rows.length,3);
  assert.deepEqual(errors, []);
  console.log(
    "PASS: login, cloud CRUD, lineup, goal + assist, stats, final result standings, responsive mobile, zero browser errors",
  );
} finally {
  await browser?.close();
  server.close();
  await db.close();
}
