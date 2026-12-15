begin;
alter table public.fm_teams add column squads text[] not null default array['U-14','U-16','U-18'];
alter table public.fm_players add column squads text[] not null default '{}';

create function public.fm_validate_squads() returns trigger language plpgsql set search_path='' as $$
declare available text[];
begin
 if cardinality(new.squads)>64 or coalesce(array_ndims(new.squads),1)<>1
 or exists(select 1 from unnest(new.squads) s where s is null or length(trim(s)) not between 1 and 40 or s<>trim(s) or s like '%,%')
 or (select count(distinct lower(s)) from unnest(new.squads) s)<>cardinality(new.squads)
 then raise exception 'INVALID_SQUADS';end if;
 if tg_table_name='fm_players' then
  select squads into available from public.fm_teams where id=new.team_id and owner_id=new.owner_id for share;
  if available is null or not (new.squads <@ available) then raise exception 'UNKNOWN_SQUAD';end if;
 elsif tg_op='UPDATE' then
  if exists(select 1 from public.fm_players where team_id=new.id and not (squads <@ new.squads))
  then raise exception 'SQUAD_IN_USE';end if;
 end if;
 return new;
end $$;
create trigger validate_team_squads before insert or update of squads on public.fm_teams for each row execute function public.fm_validate_squads();
create trigger validate_player_squads before insert or update of squads,team_id on public.fm_players for each row execute function public.fm_validate_squads();
commit;
