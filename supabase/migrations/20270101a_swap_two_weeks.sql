-- 보정본을 보낸 뒤 사진 추가·교체는 2주까지 (2027-01-01 대표 4851 «보정 확인 마감이 있어야겠는데» · 4854 «2주 제한하고 그 뒤에는 교체가 안됨 수정이나 앨범 제작만 가능하게»)
--   · 기한 = 보정본을 처음 보낸 날 + 14일, 그날까지 된다 (한국 날짜). 보정본을 다시 보내도 늘어나지 않는다
--   · 지나면 사진 추가·앨범 사진 교체만 막힌다. 수정 요청·앨범 추가·순서·최종 승인은 그대로
--   · 기한 안에 신청해 둔 것은 기한이 지나도 입금 확인·작업이 된다
--   · 관리자가 「2주 더 열기」 로 늘릴 수 있다. 파일을 지우는 것과는 상관없다 (지우기는 20261227b 그대로 — 최종 승인 2주 뒤, 대표가 누를 때만)
--   · 예전 신부님(RAW 찾기)은 화면에 추가·교체가 없어 바뀌는 것이 없다
alter table private.retouch add column if not exists swap_until date;
update private.retouch set swap_until = (now() at time zone 'Asia/Seoul')::date + 14 where status = 'sent' and swap_until is null;

create or replace function private.rt_swap_open(p_until date)
returns boolean language sql stable set search_path to 'pg_temp' as $f$
  select p_until is null or (now() at time zone 'Asia/Seoul')::date <= p_until
$f$;
revoke all on function private.rt_swap_open(date) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.admin_retouch_send(p_booking_id uuid, p_files jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare r private.retouch; fs text[] := private.rt_names(p_files); talk boolean := false; f private.raw_folders; rr private.retouch_raw;
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  select * into r from private.retouch where booking_id = p_booking_id for update;
  if r.booking_id is null then
    select * into f from private.raw_folders where rt_key = p_booking_id;
    if f.dbx_id is null or not private.raw_folder_ok(f.dbx_id) then raise exception '보낼 수 없는 상태입니다'; end if;
    insert into private.retouch_raw (dbx_id) values (f.dbx_id) on conflict (dbx_id) do nothing;
    select * into rr from private.retouch_raw where dbx_id = f.dbx_id for update;
    if rr.status not in ('wait', 'working', 'sent') then raise exception '보낼 수 없는 상태입니다'; end if;
    if private.rr_albums(p_booking_id) is null then raise exception 'album_unset'; end if;   -- 앨범 있음·없음을 먼저 (대표 4099)
    perform private.retouch_dest(p_booking_id);
    insert into private.retouch_files (booking_id, files, updated_at) values (p_booking_id, fs, clock_timestamp())
      on conflict (booking_id) do update set files = excluded.files, updated_at = clock_timestamp();
    update private.retouch_raw set status = 'sent', sent_n = sent_n + 1, sent_at = now(), updated_at = now(), done_at = null,
      started_at = coalesce(started_at, now()) where dbx_id = f.dbx_id;
    -- 번호로 보내는 폴더는 그 번호로 아직 안 갔으면 다시 보낼 때도 (번호를 나중에 적었거나 고쳤을 때 · 대표 4330)
    if rr.sent_n = 0 or (f.booking_id is null and rr.phone is not null and private.rr_talk(p_booking_id, rr.phone) is null) then
      talk := private.rt_alimtalk(p_booking_id, 'H');
    end if;
    return jsonb_build_object('ok', true, 'n', cardinality(fs), 'first', rr.sent_n = 0, 'alimtalk', talk, 'raw', true, 'manual', f.booking_id is null and not talk);
  end if;
  if r.status not in ('wait', 'working', 'sent') then raise exception '보낼 수 없는 상태입니다'; end if;
  perform private.retouch_dest(p_booking_id);
  insert into private.retouch_files (booking_id, files, updated_at) values (p_booking_id, fs, clock_timestamp())
    on conflict (booking_id) do update set files = excluded.files, updated_at = clock_timestamp();   -- 썸네일 버전: 한 트랜잭션 안에서도 바뀌게
  update private.retouch set status = 'sent', sent_n = sent_n + 1, sent_at = now(), updated_at = now(),
    swap_until = coalesce(swap_until, (now() at time zone 'Asia/Seoul')::date + 14),   -- 처음 보낸 날부터 2주 (다시 보내도 그대로)
    started_at = coalesce(started_at, now()) where booking_id = p_booking_id;
  if r.sent_n = 0 then talk := private.rt_alimtalk(p_booking_id, 'H'); end if;
  return jsonb_build_object('ok', true, 'n', cardinality(fs), 'first', r.sent_n = 0, 'alimtalk', talk);
end $function$;

CREATE OR REPLACE FUNCTION public.select_rt_add(p_booking_id uuid, p_files text[], p_album_mode text, p_swap_out text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare r private.retouch := private.rt_row(p_booking_id); st public.select_state; n int; a int; unit int; mode text;
  sw text[] := coalesce(p_swap_out, '{}'); cost int; s int; rid bigint;
begin
  if r.status <> 'sent' then raise exception 'rt_not_sent'; end if;
  if not private.rt_swap_open(r.swap_until) then raise exception 'rt_swap_closed'; end if;
  perform 1 from private.retouch where booking_id = p_booking_id for update;
  n := coalesce(cardinality(p_files), 0);
  if n = 0 then raise exception 'rt_no_files'; end if;
  if n > 100 then raise exception 'rt_too_many'; end if;
  if (select count(distinct x) from unnest(p_files) x) <> n then raise exception 'rt_bad_files'; end if;
  -- 그 예약 공유 폴더 목록에 있는 것만 · 이미 보정한(접수한) 것과 전에 추가한 것은 안 된다
  if exists (select 1 from unnest(p_files) x
              where not exists (select 1 from private.select_files f where f.booking_id = p_booking_id and x = any (f.files))) then
    raise exception 'rt_bad_files';
  end if;
  select * into st from public.select_state where booking_id = p_booking_id;
  if exists (select 1 from unnest(p_files) x where x = any (coalesce(st.finals, '{}'))
              or exists (select 1 from private.retouch_rounds rd where rd.booking_id = p_booking_id and rd.kind = 'add'
                          and rd.status <> 'cancel' and x = any (rd.files))) then
    raise exception 'rt_already';
  end if;
  a := private.rt_albums(p_booking_id);
  unit := (private.select_prices()->>'unit')::int;
  mode := case when a > 0 then p_album_mode else 'none' end;
  if mode is null or mode not in ('pages', 'swap', 'none') then raise exception 'rt_album_mode'; end if;
  if mode = 'swap' then
    if cardinality(sw) <> n or (select count(distinct x) from unnest(sw) x) <> n
       or exists (select 1 from unnest(sw) x
                   where not exists (select 1 from private.retouch_files f where f.booking_id = p_booking_id and x = any (f.files))) then
      raise exception 'rt_swap';
    end if;
  else
    sw := '{}';
  end if;
  cost := n * unit + case when mode = 'pages' then n * unit * a else 0 end;
  select coalesce(max(seq), 0) + 1 into s from private.retouch_rounds where booking_id = p_booking_id;
  insert into private.retouch_rounds (booking_id, seq, kind, status, n, files, swap_out, album_mode, cost, copy_status)
    values (p_booking_id, s, 'add', 'unpaid', n, p_files, sw, mode, cost, 'queued')
    returning id into rid;
  perform private.otb_push(private.select_tag(p_booking_id) || '➕ 사진 추가·교체',
    private.select_who(p_booking_id) || ' · ' || n || '장 · ' || to_char(cost, 'FM999,999,999') || '원 (입금 확인 필요)'
      || case mode when 'swap' then ' · 앨범 교체' when 'pages' then ' · 앨범 페이지 추가' else '' end, '/admin#select', null);
  perform private.rt_add_fire(rid);
  return jsonb_build_object('ok', true, 'seq', s, 'n', n, 'cost', cost);
end $function$;

CREATE OR REPLACE FUNCTION private.rt_public(p_booking_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare r private.retouch; f private.retouch_files; a int;
begin
  select * into r from private.retouch where booking_id = p_booking_id;
  if r.booking_id is null then return null; end if;
  select * into f from private.retouch_files where booking_id = p_booking_id;
  a := private.rt_albums(p_booking_id);
  return jsonb_build_object(
    'status', r.status, 'started_at', r.started_at, 'sent_at', r.sent_at, 'sent_n', r.sent_n,
    'approved_at', r.approved_at, 'shipped_at', r.shipped_at,
    'swap_until', r.swap_until, 'swap_open', private.rt_swap_open(r.swap_until),   -- 사진 추가·교체 기한 (20270101a)
    'delete_at', case when r.approved_at is not null then r.approved_at + interval '14 days' end,
    'files', case when r.status in ('sent', 'approved', 'shipped') then to_jsonb(coalesce(f.files, '{}')) else '[]'::jsonb end,
    'ver', coalesce(floor(extract(epoch from f.updated_at))::bigint, 0),
    'albums', a, 'layout', case when a > 0 and r.status in ('sent', 'approved', 'shipped') and private.rt_layout_on(p_booking_id) then private.rt_layout(p_booking_id) end, 'ship', exists (select 1 from private.retouch_ship s where s.booking_id = p_booking_id),
    -- 이미 추가로 고른 원본 (거둔 것 빼고) — 셀렉 화면 추가 모드에서 다시 못 고르게
    'added', coalesce((select jsonb_agg(x) from private.retouch_rounds rd, unnest(rd.files) x
                        where rd.booking_id = p_booking_id and rd.kind = 'add' and rd.status <> 'cancel'), '[]'::jsonb),
    'drafts', coalesce((select jsonb_object_agg(nt.file, nt.body) from private.retouch_notes nt
                         where nt.booking_id = p_booking_id and nt.round_id is null), '{}'::jsonb),
    'rounds', coalesce((select jsonb_agg(jsonb_build_object(
        'seq', rd.seq, 'kind', rd.kind, 'status', rd.status, 'n', rd.n, 'cost', rd.cost, 'album_mode', rd.album_mode,
        'created_at', rd.created_at, 'paid_at', rd.paid_at, 'started_at', rd.started_at, 'done_at', rd.done_at,
        'notes', coalesce((select jsonb_agg(jsonb_build_object('file', nt.file, 'body', nt.body) order by nt.id)
                             from private.retouch_notes nt where nt.round_id = rd.id), '[]'::jsonb)
      ) order by rd.seq) from private.retouch_rounds rd where rd.booking_id = p_booking_id), '[]'::jsonb));
end $function$;

CREATE OR REPLACE FUNCTION public.admin_retouch_list()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  return coalesce((select jsonb_agg(x order by (x->>'done')::boolean, (x->>'key')::double precision, (x->>'end_at') desc nulls last) from (
    select jsonb_build_object(
      'id', r.booking_id, 'name', coalesce(nullif(b.bride_name, ''), b.contractor_name), 'day', b.wedding_date,
      'status', r.status, 'queued_at', r.queued_at, 'started_at', r.started_at, 'sent_n', r.sent_n, 'sent_at', r.sent_at,
      'swap_until', r.swap_until, 'swap_open', private.rt_swap_open(r.swap_until),
      'approved_at', r.approved_at, 'shipped_at', r.shipped_at, 'deleted_at', r.deleted_at,
      'n', cardinality(s.finals), 'strength', s.strength, 'memo', s.memo, 'submitted_at', s.submitted_at, 'submit_n', s.submit_n,
      'editing', s.submitted_at is null and s.submit_n > 0,
      'copy_status', s.copy_status, 'copy_dest', s.copy_dest, 'copy_jpg', s.copy_jpg, 'copy_raw', s.copy_raw, 'demo', s.demo,
      'fast', coalesce(o.fast, false), 'fast_paid_at', o.fast_paid_at,
      'albums', private.select_albums(r.booking_id), 'albums_add', coalesce(o.albums_add, 0), 'album_pages', coalesce(o.album_pages, true),
      'done', r.status in ('approved', 'shipped', 'deleted'),
      'key', private.retouch_key(o.fast, r.rank, r.queued_at),
      'end_at', coalesce(r.deleted_at, r.shipped_at, r.approved_at),
      'files_n', coalesce(cardinality(f.files), 0),
      'rounds_open', (select count(*) from private.retouch_rounds rd where rd.booking_id = r.booking_id and rd.status not in ('done', 'cancel')),
      'delete_at', case when r.approved_at is not null then r.approved_at + interval '14 days' end,
      'ship', (select jsonb_build_object('name', sp.name, 'phone', sp.phone, 'addr', sp.addr) from private.retouch_ship sp where sp.booking_id = r.booking_id),
      -- 원본·보정본 삭제 (20261227b) — 2주가 됐나 · 지금 여쭤볼 때인가(미뤘으면 그날부터) · 지우는 중인가
      'purge_due', private.rt_purge_due(r.status, r.approved_at),
      'purge_ask', private.rt_purge_due(r.status, r.approved_at) and coalesce(g.snooze_until, date '2000-01-01') <= (now() at time zone 'Asia/Seoul')::date,
      'purge', case when g.booking_id is not null then jsonb_build_object('state', g.state, 'snooze', g.snooze_until, 'err', g.err, 'missing', to_jsonb(g.missing)) end) x
    from private.retouch r
    join public.bookings b on b.id = r.booking_id
    join public.select_state s on s.booking_id = r.booking_id
    left join private.select_opts o on o.booking_id = r.booking_id
    left join private.retouch_files f on f.booking_id = r.booking_id
    left join private.retouch_purge g on g.booking_id = r.booking_id
    where b.status <> '취소') q), '[]'::jsonb);
end $function$;

-- 사정이 있는 분 — 오늘(또는 남은 기한)부터 2주 더
create or replace function public.admin_rt_swap_more(p_booking_id uuid)
returns jsonb language plpgsql security definer set search_path to 'public', 'private', 'pg_temp' as $f$
declare d date;
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  update private.retouch set swap_until = greatest(coalesce(swap_until, (now() at time zone 'Asia/Seoul')::date), (now() at time zone 'Asia/Seoul')::date) + 14, updated_at = now()
   where booking_id = p_booking_id and status = 'sent' returning swap_until into d;
  if d is null then raise exception '신부 확인 중인 것만 늘릴 수 있습니다'; end if;
  return jsonb_build_object('ok', true, 'until', d);
end $f$;
revoke all on function public.admin_rt_swap_more(uuid) from public, anon;
grant execute on function public.admin_rt_swap_more(uuid) to authenticated;
