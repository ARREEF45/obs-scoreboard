begin;
alter table public.fm_players add column squad_numbers jsonb not null default '{}' check(jsonb_typeof(squad_numbers)='object');
create function public.fm_check_shirt_numbers() returns trigger language plpgsql set search_path='' as $$
begin
 if exists(select 1 from jsonb_each(new.squad_numbers) n where not(n.key=any(new.squads)) or jsonb_typeof(n.value)<>'string' or (n.value #>> '{}') !~ '^[0-9]{1,3}$') then raise exception 'INVALID_SHIRT_NUMBER';end if;
 return new;
end $$;
create trigger check_shirt_numbers before insert or update of squads,squad_numbers on public.fm_players for each row execute function public.fm_check_shirt_numbers();
create or replace function public.fm_public_competition(p_id uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare output jsonb;
begin
 if not exists(select 1 from public.fm_competitions where id=p_id and is_public) then return null;end if;
 select jsonb_build_object(
 'competition',(select to_jsonb(c) from (select id,name,season,parent_id,format,logo_data,advance_count,(advance_to is not null) as has_next_stage,jsonb_strip_nulls(jsonb_build_object('qualifying_places',tournament_state->'qualifying_places','group_qualifiers',tournament_state->'group_qualifiers','external_qualifiers',tournament_state->'external_qualifiers')) as tournament_state,starts_on,ends_on,qualification_rules,win_points,draw_points,loss_points from public.fm_competitions where id=p_id) c),
 'teams',(select coalesce(jsonb_agg(to_jsonb(t) order by t.name),'[]'::jsonb) from
   (select id,name,coach,home_color,away_color,public_logo from public.fm_teams where id in(select team_id from public.fm_entries where competition_id=p_id)) t),
 'players',(select coalesce(jsonb_agg(to_jsonb(p) order by p.name),'[]'::jsonb) from
   (select id,team_id,name,coalesce((select fp.squad_numbers->>e.squad from public.fm_entries e where e.competition_id=p_id and e.team_id=fp.team_id and e.squad<>''),fp.number) as number,position,active from public.fm_players fp where exists(select 1 from public.fm_entries e where e.competition_id=p_id and e.team_id=fp.team_id and (e.squad='' or e.squad=any(fp.squads))) or exists(select 1 from public.fm_lineups l join public.fm_matches m on m.id=l.match_id where m.competition_id=p_id and l.player_id=fp.id)) p),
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
