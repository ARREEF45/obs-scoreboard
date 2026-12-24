-- Apply after 015_sponsors.sql. Preserve existing single-banner records.
begin;
create or replace function public.fm_sponsor(p_id uuid,p_edit boolean default false)
returns jsonb language sql stable security definer set search_path='' as $$
 select case when p_edit then s.config else (
   select jsonb_build_object('ads',coalesce(jsonb_agg(ad order by n),'[]'::jsonb))
   from jsonb_array_elements(coalesce(s.config->'ads',jsonb_build_array(s.config))) with ordinality a(ad,n)
   where ad->>'mode' in ('affiliate','adsense') and coalesce(ad->>'enabled','true')='true'
   and (now() at time zone 'Asia/Bangkok')::date between
     coalesce(nullif(ad->>'start','')::date,'-infinity'::date) and coalesce(nullif(ad->>'end','')::date,'infinity'::date)
 ) end from public.fm_sponsors s join public.fm_competitions c on c.id=s.competition_id
 where c.id=p_id and case when p_edit then public.fm_can_manage(c.id) else c.is_public end
$$;
create or replace function public.fm_save_sponsor(p_id uuid,p_config jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare ad jsonb;
begin
 if public.fm_can_manage(p_id) is not true then raise exception 'Access denied'; end if;
 if jsonb_typeof(p_config->'ads') is distinct from 'array' then raise exception 'Reload Manager'; end if;
 for ad in select jsonb_array_elements(p_config->'ads') loop
   if coalesce(ad->>'mode','') not in ('affiliate','adsense')
    or coalesce(ad->>'position','') not in ('header','tabs','top','bottom')
    or nullif(ad->>'start','')::date > nullif(ad->>'end','')::date
    or (ad->>'mode'='affiliate' and (
      coalesce(ad->>'image','') !~ '^(https://[^/[:space:]]+|data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$)'
      or coalesce(ad->>'link','') !~ '^https://[^/[:space:]]+'))
    or (ad->>'mode'='adsense' and (coalesce(ad->>'client','') !~ '^ca-pub-[0-9]{16}$' or coalesce(ad->>'slot','') !~ '^[0-9]+$'))
   then raise exception 'Invalid sponsor settings'; end if;
 end loop;
 insert into public.fm_sponsors values(p_id,p_config)
 on conflict(competition_id) do update set config=excluded.config;
end $$;
commit;
