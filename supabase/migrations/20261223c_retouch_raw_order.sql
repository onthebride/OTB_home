-- 보정 작업 RAW 찾기 셀렉 — 순서는 폴더 앞 번호(드롭박스와 같은 순서) · 기록 없는 폴더는 앞 번호 폴더의 올라간 날로
-- (대표 2026-12-23 4068 «○○○(jpg로작업) 이건 순서가 안맞는데 / 이건 내가따로 넣은거 같긴해»)
--
-- 20261223b 에서 RAW 찾기 기록과 짝이 없는 폴더(대표가 따로 넣은 것 둘)는 안에 파일이 바로 없어 올라간 날을 「처음 본 때」(오늘)로
-- 쳤다 → 마감이 130일 뒤로 밀리고 목록 맨 아래로 갔다.
-- 이제 admin_retouch_raw_list 만 바꾼다 (표·맞추기·상태는 그대로):
--   · first_at  : 기록이 있으면 그 날 그대로. 없으면 같은 맨 위 폴더에서 바로 앞 번호(기록 있는 것)의 올라간 날 — first_est = true, est_from = 그 번호
--   · order_at  : 번호 순서로 「여기까지 올라간 날 중 가장 늦은 때」 — 보정 탭 차례는 이것으로 (번호 순서와 같아진다)
--   · 마감은 화면에서 first_at + 130일 (그대로)
-- ⚠ 예약·배정·기록·드롭박스는 안 건드린다

create or replace function public.admin_retouch_raw_list()
returns jsonb language plpgsql stable security definer set search_path to 'public', 'private', 'pg_temp' as $$
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  return coalesce((select jsonb_agg(x order by (x->>'order_at') nulls last, x->>'no' nulls last, x->>'folder') from (
    select jsonb_build_object(
      'id', e.dbx_id, 'folder', e.path, 'booking_id', e.booking_id, 'no', e.no,
      'name', coalesce(nullif(b.bride_name, ''), nullif(b.contractor_name, ''), private.raw_folder_name(e.name)),
      'day', coalesce(b.wedding_date, private.raw_folder_day(split_part(e.log_dest, '/', 3)), private.raw_folder_day(e.name)),
      'first_at', e.eff_first, 'first_est', e.est, 'est_from', e.est_no, 'order_at', e.order_at, 'seen_at', e.seen_at,
      'jpg', (select sum(l.n_uploaded) from public.dropbox_copy_log l where l.dest = e.log_dest),
      'raw', (select sum(l.n_files) from public.dropbox_copy_log l where l.dest = e.log_dest),
      'status', coalesce(r.status, 'wait'), 'started_at', r.started_at, 'done_at', r.done_at) x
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

revoke all on function public.admin_retouch_raw_list() from public, anon;
grant execute on function public.admin_retouch_raw_list() to authenticated;
