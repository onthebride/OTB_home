-- 보정 탭 「앨범」 — 최종 승인한 분 중 앨범이 있는 분만 모아 받는 곳을 바로 보인다 (2026-12-28 대표 4491·4494)
--
-- «최종승인하고 앨범 주소 넣었는데 주소랑 어디서 확인해?» «앨범은 따로 만들어줘야겠네 수정요청 옆에 탭을 하나 더 넣을까?»
--   · 받는 곳(retouch_ship)은 「끝난 작업」 을 펼치고 그 줄을 눌러야 보였다. 줄을 따로 모은다 — 승인한 순서대로
--   · 발주를 마치면 대표가 「발주했음」 — retouch_ship.ordered_at 에 때만 적는다. 되돌릴 수 있다
--   · 보정 작업 상태(retouch.status)·신부님 화면·2주 뒤 삭제 여쭤보기·예약은 하나도 안 건드린다
--   · 웹 셀렉(booking_id = 예약 id)과 RAW 찾기(booking_id = 폴더 열쇠 rt_key) 둘 다

alter table private.retouch_ship add column if not exists ordered_at timestamptz;

create or replace function public.admin_album_list()
returns jsonb language plpgsql stable security definer set search_path to 'public', 'private', 'pg_temp' as $$
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  return coalesce((select jsonb_agg(x order by x->>'ordered_at' desc nulls first, x->>'approved_at') from (
    select jsonb_build_object(
      'key', sp.booking_id, 'raw', b.id is null,
      'name', coalesce(nullif(b.bride_name, ''), nullif(b.contractor_name, ''), nullif(rb.bride_name, ''), nullif(rb.contractor_name, ''), private.raw_folder_name(rf.name)),
      'day', coalesce(b.wedding_date, rb.wedding_date, private.raw_folder_day(split_part(rf.log_dest, '/', 3)), private.raw_folder_day(rf.name)),
      'folder', rf.path, 'no', substring(rf.name from '^([0-9]{4})\.'),
      'demo', coalesce(s.demo, false),
      'albums', case when b.id is not null then private.rt_albums(b.id) else private.rr_albums(rf.rt_key) end,
      'files_n', coalesce(cardinality(f.files), 0),
      -- 셀렉 때 40장 넘게 고르고 「추가 사진은 앨범에 안 넣기」 를 고른 분
      'over_out', case when b.id is not null and not coalesce(o.album_pages, true) then greatest(0, coalesce(cardinality(s.finals), 0) - 40) else 0 end,
      -- 보정본을 받은 뒤 추가·교체한 것 (끝난 것만) — 앨범에서 뺄 사진 · 넣을 사진
      'adds', coalesce((select jsonb_agg(jsonb_build_object('mode', rd.album_mode, 'out', to_jsonb(coalesce(rd.swap_out, '{}')),
                           'files', to_jsonb(array(select regexp_replace(q, '^.*/', '') from unnest(rd.files) q))) order by rd.seq)
                          from private.retouch_rounds rd where rd.booking_id = sp.booking_id and rd.kind = 'add' and rd.status = 'done'), '[]'::jsonb),
      'gone', coalesce(r.status = 'deleted', false),
      'approved_at', coalesce(r.approved_at, rr.approved_at, sp.created_at), 'ordered_at', sp.ordered_at,
      'ship', jsonb_build_object('name', sp.name, 'phone', sp.phone, 'addr', sp.addr)) x
    from private.retouch_ship sp
    left join public.bookings b on b.id = sp.booking_id
    left join private.retouch r on r.booking_id = sp.booking_id
    left join public.select_state s on s.booking_id = sp.booking_id
    left join private.select_opts o on o.booking_id = sp.booking_id
    left join private.retouch_files f on f.booking_id = sp.booking_id
    left join private.raw_folders rf on rf.rt_key = sp.booking_id
    left join private.retouch_raw rr on rr.dbx_id = rf.dbx_id
    left join public.bookings rb on rb.id = rf.booking_id
    where (b.id is not null or rf.rt_key is not null)
      and coalesce(b.status, rb.status, '') <> '취소') q), '[]'::jsonb);
end $$;

create or replace function public.admin_album_ordered(p_key uuid, p_on boolean)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare at timestamptz;
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  update private.retouch_ship set ordered_at = case when p_on then coalesce(ordered_at, now()) end
   where booking_id = p_key returning ordered_at into at;
  if not found then raise exception 'no_album'; end if;
  return jsonb_build_object('ok', true, 'ordered_at', at);
end $$;

-- ===== 권한 =====
do $$ declare f text; begin
  foreach f in array array['admin_album_list()', 'admin_album_ordered(uuid,boolean)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
