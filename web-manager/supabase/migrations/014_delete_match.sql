create or replace function public.fm_delete_match(p_id uuid, p_version integer)
returns void language plpgsql security invoker set search_path='' as $$
begin
  perform 1 from public.fm_matches
    where id=p_id and version=p_version and public.fm_can_manage(competition_id)
    for update;
  if not found then raise exception 'Match unavailable or changed'; end if;
  delete from public.fm_events where match_id=p_id;
  delete from public.fm_lineups where match_id=p_id;
  delete from public.fm_matches where id=p_id;
  if not found then raise exception 'Match not deleted'; end if;
end $$;
revoke all on function public.fm_delete_match(uuid,integer) from public,anon;
grant execute on function public.fm_delete_match(uuid,integer) to authenticated;
