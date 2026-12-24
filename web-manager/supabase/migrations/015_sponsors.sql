create table if not exists public.fm_sponsors(
 competition_id uuid primary key references public.fm_competitions(id) on delete cascade,
 config jsonb not null check(jsonb_typeof(config)='object' and octet_length(config::text)<750000)
);
alter table public.fm_sponsors enable row level security;
revoke all on public.fm_sponsors from anon, authenticated;

create or replace function public.fm_sponsor(p_id uuid,p_edit boolean default false)
returns jsonb language sql stable security definer set search_path='' as $$
 select s.config from public.fm_sponsors s join public.fm_competitions c on c.id=s.competition_id
 where c.id=p_id and case when p_edit then public.fm_can_manage(c.id)
 else c.is_public and s.config->>'mode' in ('affiliate','adsense')
 and coalesce(nullif(s.config->>'start','')::date,'-infinity'::date) <= (now() at time zone 'Asia/Bangkok')::date
 and coalesce(nullif(s.config->>'end','')::date,'infinity'::date) >= (now() at time zone 'Asia/Bangkok')::date end
$$;
create or replace function public.fm_save_sponsor(p_id uuid,p_config jsonb)
returns void language plpgsql security definer set search_path='' as $$
begin
 if public.fm_can_manage(p_id) is not true then raise exception 'Access denied'; end if;
 if coalesce(p_config->>'mode','') not in ('affiliate','adsense','off')
 or coalesce(p_config->>'position','') not in ('top','bottom')
 or nullif(p_config->>'start','')::date > nullif(p_config->>'end','')::date
 or (coalesce(p_config->>'image','')<>'' and (p_config->>'image') !~ '^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$')
 or (p_config->>'mode'='affiliate' and (coalesce(p_config->>'image','')='' or coalesce(p_config->>'link','') !~ '^https://[^/[:space:]]+'))
 or (p_config->>'mode'='adsense' and (coalesce(p_config->>'client','') !~ '^ca-pub-[0-9]{16}$' or coalesce(p_config->>'slot','') !~ '^[0-9]+$'))
 then raise exception 'Invalid sponsor settings'; end if;
 insert into public.fm_sponsors values(p_id,p_config)
 on conflict(competition_id) do update set config=excluded.config;
end $$;
revoke all on function public.fm_save_sponsor(uuid,jsonb),public.fm_sponsor(uuid,boolean) from public;
grant execute on function public.fm_save_sponsor(uuid,jsonb) to authenticated;
grant execute on function public.fm_sponsor(uuid,boolean) to anon,authenticated;
