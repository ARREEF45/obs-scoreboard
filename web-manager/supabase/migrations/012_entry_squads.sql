begin;
alter table public.fm_entries add column squad text not null default '';

create function public.fm_entry_squad_guard() returns trigger language plpgsql set search_path='' as $$
begin
 if new.squad<>'' and not exists(select 1 from public.fm_teams t where t.id=new.team_id and new.squad=any(t.squads)) then
  raise exception 'UNKNOWN_SQUAD';
 end if;
 if tg_op='UPDATE' and new.squad<>'' and exists(
  select 1 from public.fm_matches m join public.fm_lineups l on l.match_id=m.id
  join public.fm_players p on p.id=l.player_id
  where m.competition_id=new.competition_id and l.team_id=new.team_id
  and m.status in ('scheduled','postponed','live') and not(new.squad=any(p.squads))
 ) then raise exception 'SQUAD_LINEUP_CONFLICT';end if;
 return new;
end $$;
create trigger entry_squad_guard before insert or update on public.fm_entries for each row execute function public.fm_entry_squad_guard();

create function public.fm_lineup_squad_guard() returns trigger language plpgsql set search_path='' as $$
begin
 if not exists(select 1 from public.fm_matches m join public.fm_entries e on e.competition_id=m.competition_id
 join public.fm_players p on p.team_id=e.team_id where m.id=new.match_id and e.team_id=new.team_id
 and p.id=new.player_id and (e.squad='' or e.squad=any(p.squads) or
 (m.status in ('finished','cancelled') and exists(select 1 from public.fm_lineups l where l.match_id=m.id and l.player_id=p.id)))) then
 raise exception 'PLAYER_OUTSIDE_SQUAD';end if;
 return new;
end $$;
create trigger lineup_squad_guard before insert or update on public.fm_lineups for each row execute function public.fm_lineup_squad_guard();

create function public.fm_keep_squad_links() returns trigger language plpgsql set search_path='' as $$
begin
 if tg_table_name='fm_teams' then
  if exists(select 1 from public.fm_entries where team_id=new.id and squad<>'' and not (squad=any(new.squads))) then raise exception 'SQUAD_IN_USE';end if;
 elsif exists(select 1 from public.fm_lineups l join public.fm_matches m on m.id=l.match_id
 join public.fm_entries e on e.competition_id=m.competition_id and e.team_id=l.team_id
 where l.player_id=new.id and m.status in ('scheduled','postponed','live') and e.squad<>'' and not(e.squad=any(new.squads))) then
  raise exception 'SQUAD_LINEUP_CONFLICT';
 end if;
 return new;
end $$;
create trigger keep_team_squads before update of squads on public.fm_teams for each row execute function public.fm_keep_squad_links();
create trigger keep_player_squads before update of squads on public.fm_players for each row execute function public.fm_keep_squad_links();

create function public.fm_save_entries(p_id uuid,p_rows jsonb,p_expected jsonb) returns void
language plpgsql security invoker set search_path='' as $$
declare snapshot jsonb; item record;
begin
 perform 1 from public.fm_competitions where id=p_id for update;
 if not found then raise exception 'COMPETITION_ACCESS_DENIED';end if;
 select coalesce(jsonb_agg(to_jsonb(e) order by e.id),'[]') into snapshot from public.fm_entries e where competition_id=p_id;
 if snapshot is distinct from p_expected then raise exception 'ENTRY_CONFLICT';end if;
 if jsonb_typeof(p_rows) is distinct from 'array' then raise exception 'INVALID_ENTRIES';end if;
 delete from public.fm_entries where competition_id=p_id and not exists(select 1 from jsonb_array_elements(p_rows) r where (r->>'team_id')::uuid=team_id);
 for item in select * from jsonb_to_recordset(p_rows) as r(team_id uuid,squad text) loop
  if not public.fm_can_read_team(item.team_id) then raise exception 'TEAM_ACCESS_DENIED';end if;
  insert into public.fm_entries(competition_id,team_id,squad) values(p_id,item.team_id,item.squad)
  on conflict(competition_id,team_id,owner_id) do update set squad=excluded.squad where fm_entries.squad<>excluded.squad;
 end loop;
end $$;
revoke all on function public.fm_save_entries(uuid,jsonb,jsonb) from public,anon;
grant execute on function public.fm_save_entries(uuid,jsonb,jsonb) to authenticated;

create or replace function public.fm_advance_teams(p_source uuid,p_version integer,p_teams uuid[]) returns void language plpgsql security invoker set search_path='' as $$
declare c public.fm_competitions;
begin
 select * into c from public.fm_competitions where id=p_source for update;
 if not found or c.version<>p_version then raise exception 'Competition changed; refresh';end if;
 if c.advance_to is null then raise exception 'Choose a destination competition';end if;
 perform 1 from public.fm_competitions where id=c.advance_to for update;
 if not found then raise exception 'Destination not found';end if;
 if exists(select 1 from public.fm_matches where competition_id=c.advance_to) then raise exception 'Destination already has fixtures';end if;
 if not exists(select 1 from public.fm_matches where competition_id=c.id) or exists(select 1 from public.fm_matches where competition_id=c.id and status not in ('finished','cancelled')) then raise exception 'Complete source fixtures before confirming qualifiers';end if;
 if coalesce(cardinality(p_teams),0)<>c.advance_count or (select count(distinct x) from unnest(p_teams) x)<>c.advance_count then raise exception 'Invalid qualifier count';end if;
 if exists(select 1 from unnest(p_teams) x where not exists(select 1 from public.fm_entries where competition_id=c.id and team_id=x)) then raise exception 'Team not registered in source';end if;
 insert into public.fm_entries(competition_id,team_id,squad) select c.advance_to,e.team_id,e.squad from public.fm_entries e where e.competition_id=c.id and e.team_id=any(p_teams) on conflict(competition_id,team_id,owner_id) do nothing;
update public.fm_competitions set tournament_state=tournament_state||jsonb_build_object('external_qualifiers',to_jsonb(p_teams)) where id=p_source;
end $$;


create or replace function public.fm_copy_season(p_id uuid,p_season text,p_copy_teams boolean) returns uuid language plpgsql security invoker set search_path='' as $$
declare c public.fm_competitions; item public.fm_competitions; new_id uuid; ids jsonb:='{}'; key uuid;
begin
 select * into c from public.fm_competitions where id=p_id and owner_id=auth.uid() for update;
 if not found or c.parent_id is not null or length(trim(p_season))=0 then raise exception 'Choose a main competition and a season';end if;
 key:=coalesce(c.series_key,gen_random_uuid());
 if c.series_key is null then
  if length(trim(c.season))=0 then raise exception 'Set the current season first';end if;
  update public.fm_competitions set series_key=key where id=c.id;
 end if;
 for item in with recursive tree as(select id,0 as depth from public.fm_competitions where id=c.id union all select ch.id,t.depth+1 from public.fm_competitions ch join tree t on ch.parent_id=t.id where ch.owner_id=auth.uid()) select fc.* from tree t join public.fm_competitions fc on fc.id=t.id order by t.depth loop
  insert into public.fm_competitions(name,season,win_points,draw_points,loss_points,series_key,parent_id,format,advance_count,group_count,qualification_rules,logo_data,tournament_state)
  values(item.name,trim(p_season),item.win_points,item.draw_points,item.loss_points,case when item.id=c.id then key else null end,(ids->>item.parent_id::text)::uuid,item.format,item.advance_count,item.group_count,item.qualification_rules,item.logo_data,case when item.tournament_state ? 'qualifying_places' then jsonb_build_object('qualifying_places',item.tournament_state->'qualifying_places') else '{}'::jsonb end) returning id into new_id;
  ids:=ids||jsonb_build_object(item.id::text,new_id);
  if p_copy_teams then insert into public.fm_entries(competition_id,team_id,squad) select new_id,team_id,squad from public.fm_entries where competition_id=item.id;end if;
 end loop;
 for item in select * from public.fm_competitions where id in(select x::uuid from jsonb_object_keys(ids) x) loop
  if ids ? item.advance_to::text then update public.fm_competitions set advance_to=(ids->>item.advance_to::text)::uuid where id=(ids->>item.id::text)::uuid;end if;
 end loop;
 return (ids->>c.id::text)::uuid;
end $$;
create or replace function public.fm_public_competition(p_id uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare output jsonb;
begin
 if not exists(select 1 from public.fm_competitions where id=p_id and is_public) then return null;end if;
 select jsonb_build_object(
 'competition',(select to_jsonb(c) from (select id,name,season,parent_id,format,logo_data,advance_count,(advance_to is not null) as has_next_stage,jsonb_strip_nulls(jsonb_build_object('qualifying_places',tournament_state->'qualifying_places','group_qualifiers',tournament_state->'group_qualifiers','external_qualifiers',tournament_state->'external_qualifiers')) as tournament_state,starts_on,ends_on,qualification_rules,win_points,draw_points,loss_points from public.fm_competitions where id=p_id) c),
 'teams',(select coalesce(jsonb_agg(to_jsonb(t) order by t.name),'[]'::jsonb) from
   (select id,name,coach,home_color,away_color,public_logo from public.fm_teams where id in(select team_id from public.fm_entries where competition_id=p_id)) t),
 'players',(select coalesce(jsonb_agg(to_jsonb(p) order by p.name),'[]'::jsonb) from
   (select id,team_id,name,number,position,active from public.fm_players fp where exists(select 1 from public.fm_entries e where e.competition_id=p_id and e.team_id=fp.team_id and (e.squad='' or e.squad=any(fp.squads))) or exists(select 1 from public.fm_lineups l join public.fm_matches m on m.id=l.match_id where m.competition_id=p_id and l.player_id=fp.id)) p),
 'matches',(select coalesce(jsonb_agg(to_jsonb(m) order by m.kickoff nulls last),'[]'::jsonb) from
   (select id,competition_id,home_id,away_id,kickoff,venue,round,stage,group_name,status,obs_home_score,obs_away_score,obs_synced_at,
      jsonb_build_object('clock',obs_result->'clock','events',obs_result->'events','source',obs_result->'source') as obs_result
    from public.fm_matches where competition_id=p_id) m),
 'lineups',(select coalesce(jsonb_agg(to_jsonb(l)),'[]'::jsonb) from
   (select match_id,team_id,player_id,role from public.fm_lineups where match_id in(select id from public.fm_matches where competition_id=p_id)) l),
 'events',(select coalesce(jsonb_agg(to_jsonb(e) order by e.minute,e.added),'[]'::jsonb) from
   (select id,match_id,team_id,player_id,assist_id,kind,minute,added from public.fm_events where match_id in(select id from public.fm_matches where competition_id=p_id)) e)
 ) into output;
 return output;
end $$;
revoke all on function public.fm_public_competitions() from public;
revoke all on function public.fm_public_competition(uuid) from public;
grant execute on function public.fm_public_competitions() to anon,authenticated;
grant execute on function public.fm_public_competition(uuid) to anon,authenticated;



commit;
