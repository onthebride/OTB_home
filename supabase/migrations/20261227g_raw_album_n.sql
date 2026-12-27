-- 앨범 몇 권 — RAW 찾기 셀렉(직접 링크)에 권수를 적는다 (2026-12-27 대표 4383)
--
-- «앨범 있으면 앨범 몇권인지도 좀 적어줘 / 그리고 직접링크는 앨범 몇권인지 기재할 수 있게 해줘»
--   · 지금까지는 「앨범 있음 · 없음」(20261223d)만 골랐다. retouch_raw.album_n 에 권수를 더한다 (null = 권수는 아직 안 적음)
--   · 권수를 적으면 그 수, 「있음」 만 고른 옛 줄은 예전처럼 예약 권수와 1 중 큰 것
--   · 승인·작업 끝 뒤에는 있음↔없음은 그대로 못 바꾼다(신부가 이미 주소를 냈거나 안 냈다). 권수만은 고칠 수 있다
--   · 옛 화면이 두 값(p_id, p_album)만 보내도 된다 — 권수는 있던 대로

alter table private.retouch_raw add column if not exists album_n int;
alter table private.retouch_raw drop constraint if exists retouch_raw_album_n_check;
alter table private.retouch_raw add constraint retouch_raw_album_n_check check (album_n is null or (album is true and album_n between 1 and 20));

create or replace function private.rr_albums(p_key uuid)
returns int language sql stable security definer set search_path to 'public', 'private', 'pg_temp' as $$
  select case when r.album is true then coalesce(r.album_n, greatest(1, coalesce(case when f.booking_id is not null then private.select_albums(f.booking_id) end, 0)))
              when r.album is false then 0
              when f.booking_id is not null then private.select_albums(f.booking_id) end
    from private.raw_folders f left join private.retouch_raw r on r.dbx_id = f.dbx_id where f.rt_key = p_key
$$;

drop function if exists public.admin_retouch_raw_album(text, boolean);
create or replace function public.admin_retouch_raw_album(p_id text, p_album boolean, p_n int default null)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare st text; k uuid; n int;
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  if not private.raw_folder_ok(p_id) then raise exception 'no_folder'; end if;
  if p_n is not null and (p_album is not true or p_n not between 1 and 20) then raise exception 'bad_albums'; end if;
  select status into st from private.retouch_raw where dbx_id = p_id for update;
  if st in ('approved', 'done') then
    select rt_key into k from private.raw_folders where dbx_id = p_id;
    if p_n is null or coalesce(private.rr_albums(k), 0) = 0 then raise exception 'album_locked'; end if;
  end if;
  insert into private.retouch_raw as t (dbx_id, album, album_n, updated_at) values (p_id, p_album, p_n, now())
  on conflict (dbx_id) do update set album = excluded.album, updated_at = now(),
    album_n = case when excluded.album is true then coalesce(excluded.album_n, t.album_n) end
  returning t.album_n into n;
  return jsonb_build_object('ok', true, 'album', p_album, 'n', n);
end $$;

-- 보정 목록 — 20261227d 그대로 + album_n
create or replace function public.admin_retouch_raw_list()
returns jsonb language plpgsql stable security definer set search_path to 'public', 'private', 'pg_temp' as $$
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  return coalesce((select jsonb_agg(x order by (x->>'order_at') nulls last, x->>'no' nulls last, x->>'folder') from (
    select jsonb_build_object(
      'id', e.dbx_id, 'key', e.rt_key, 'folder', e.path, 'booking_id', e.booking_id, 'no', e.no,
      'name', coalesce(nullif(b.bride_name, ''), nullif(b.contractor_name, ''), private.raw_folder_name(e.name)),
      'day', coalesce(b.wedding_date, private.raw_folder_day(split_part(e.log_dest, '/', 3)), private.raw_folder_day(e.name)),
      'first_at', e.eff_first, 'first_est', e.est, 'est_from', e.est_no, 'order_at', e.order_at, 'seen_at', e.seen_at,
      'jpg', (select sum(l.n_uploaded) from public.dropbox_copy_log l where l.dest = e.log_dest),
      'raw', (select sum(l.n_files) from public.dropbox_copy_log l where l.dest = e.log_dest),
      'status', coalesce(r.status, 'wait'), 'started_at', r.started_at, 'done_at', r.done_at,
      'sent_n', coalesce(r.sent_n, 0), 'sent_at', r.sent_at, 'approved_at', r.approved_at,
      'files_n', coalesce((select cardinality(fl.files) from private.retouch_files fl where fl.booking_id = e.rt_key), 0),
      'rounds_open', (select count(*) from private.retouch_rounds rd where rd.booking_id = e.rt_key and rd.status not in ('done', 'cancel')),
      'ship', (select jsonb_build_object('name', sp.name, 'phone', sp.phone, 'addr', sp.addr) from private.retouch_ship sp where sp.booking_id = e.rt_key),
      'phone', case when e.booking_id is null then r.phone end,
      'talk', case when e.booking_id is null and r.phone is not null then private.rr_talk(e.rt_key, r.phone, true) end,
      'talk_due', e.booking_id is null and r.phone is not null and private.rr_talk(e.rt_key, r.phone) is null,
      'album', r.album, 'album_n', r.album_n, 'album_auto', case when e.booking_id is not null then private.select_albums(e.booking_id) end) x
    from (
      select d.*, max(d.eff_first) over (partition by d.top order by d.no nulls last, d.eff_first
                                         rows between unbounded preceding and current row) order_at
      from (
        select f.*, split_part(f.path, '/', 2) top, substring(f.name from '^([0-9]{4})\.') no,
               case when f.log_dest is null then coalesce(nb.first_at, f.first_at) else f.first_at end eff_first,
               (f.log_dest is null and nb.first_at is not null) est, nb.no est_no
          from private.raw_folders f
          left join lateral (
            select g.first_at, substring(g.name from '^([0-9]{4})\.') no
              from private.raw_folders g
             where f.log_dest is null and substring(f.name from '^([0-9]{4})\.') is not null
               and g.gone_at is null and g.log_dest is not null and g.first_at is not null
               and split_part(g.path, '/', 2) = split_part(f.path, '/', 2)
               and substring(g.name from '^([0-9]{4})\.') < substring(f.name from '^([0-9]{4})\.')
             order by substring(g.name from '^([0-9]{4})\.') desc
             limit 1) nb on true
         where private.raw_folder_ok(f.dbx_id)
      ) d
    ) e
    left join public.bookings b on b.id = e.booking_id
    left join private.retouch_raw r on r.dbx_id = e.dbx_id
    where (b.id is null or b.status <> '취소')) q), '[]'::jsonb);
end $$;

-- ===== 권한 =====
revoke all on function private.rr_albums(uuid) from public, anon, authenticated;
do $$ declare f text; begin
  foreach f in array array['admin_retouch_raw_album(text,boolean,int)', 'admin_retouch_raw_list()'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
