-- 원본은 보정본을 보낸 지 4주(사진 추가·교체 2주 + 2주)가 지나면 최종 승인 전이라도 지울 수 있게 (2027-01-01 대표 4871
-- «최종승인 전이라도 내가 누르면 삭제되게 해줘 / 안내도 바꿔줘 보정을 보냈다는건 끝났다는거랑 같아»)
--
-- · 저절로 지우는 것은 없다 — 홈에 뜨고, 대표가 「지우기」 를 누를 때만 드롭박스 휴지통으로 (20261227b 의 길 그대로). cron 을 만들지 않는다
-- · 최종 승인 전에 지우는 것은 **원본 폴더 하나뿐**이다. 셀렉 폴더(고른 사진 JPG·RAW 사본 + 보정본)는 남는다 — 수정 요청과 앨범을 이것으로 한다
-- · 최종 승인 2주가 지나면 지금처럼 남은 것 전부 (원본을 먼저 지웠으면 셀렉 폴더만)
-- · 「2주 더 열기」 를 누르면 원본 지우는 날도 같이 밀린다 (기한 + 2주로 세므로). 원본을 지운 뒤에는 더 못 연다
-- · 추가한 사진이 아직 셀렉 폴더로 복사되지 않았으면 안 지운다 · 시험용 예약의 원본은 절대 안 지운다 · 예전 신부님(RAW)은 해당 없음

alter table private.retouch add column if not exists src_deleted_at timestamptz;
alter table private.retouch_purge add column if not exists kind text not null default 'all';
alter table private.retouch_purge drop constraint if exists retouch_purge_kind_ck;
alter table private.retouch_purge add constraint retouch_purge_kind_ck check (kind in ('all', 'src'));

-- 원본이 지워지는 날 — 추가·교체 기한 + 2주. 그보다 최종 승인 2주가 먼저면 그날
create or replace function private.rt_src_at(r private.retouch)
 returns date language sql stable set search_path to 'pg_temp'
as $function$
  select case when r.src_deleted_at is null and r.status in ('sent', 'approved', 'shipped')
    then least(r.swap_until + 14, ((r.approved_at + interval '14 days') at time zone 'Asia/Seoul')::date) end
$function$;

-- 지금 무엇을 지울 때인가 — all(원본·보정본) · src(원본만) · null(아직)
create or replace function private.rt_purge_kind(r private.retouch, p_demo boolean)
 returns text language sql stable set search_path to 'private', 'pg_temp'
as $function$
  select case
    when private.rt_purge_due(r.status, r.approved_at) then 'all'
    when not p_demo and r.src_deleted_at is null and r.status in ('sent', 'approved', 'shipped') and r.swap_until is not null
     and (now() at time zone 'Asia/Seoul')::date >= r.swap_until + 14 then 'src' end
$function$;

-- 이 예약의 원본 폴더 — 확인이 안 되면 멈춘다 (20261227b 의 검사를 그대로 떼어 둘이 같이 쓴다)
create or replace function private.rt_src_path(p_booking_id uuid)
 returns text language plpgsql stable security definer set search_path to 'public', 'private', 'pg_temp'
as $function$
declare wd date; src text;
begin
  select b.wedding_date into wd from public.bookings b where b.id = p_booking_id;
  if wd is null or wd < date '2027-01-01' then raise exception '2027년 예식부터만 지울 수 있습니다'; end if;
  select l.path into src from public.dropbox_links l where l.booking_id = p_booking_id order by l.created_at desc limit 1;
  if src is null then raise exception '원본 폴더 기록이 없습니다. 드롭박스에서 직접 지워 주세요'; end if;
  if not private.dbx_day_child(private.dbx_day_path(wd), src)
     or not private.dbx_names_hit(p_booking_id, regexp_replace(src, '^.*/', '')) then
    raise exception '원본 폴더가 이 예약 것인지 확인이 안 됩니다. 드롭박스에서 직접 지워 주세요';
  end if;
  if exists (select 1 from public.dropbox_links x where x.booking_id <> p_booking_id
              and (lower(x.path) = lower(src) or starts_with(lower(x.path), lower(src) || '/'))) then
    raise exception '원본 폴더가 다른 예약과 겹쳐 지우지 않습니다';
  end if;
  return src;
end $function$;

create or replace function private.rt_purge_paths(p_booking_id uuid)
 returns text[] language plpgsql stable security definer set search_path to 'public', 'private', 'pg_temp'
as $function$
declare r private.retouch; s public.select_state; k text; dest text;
begin
  select * into r from private.retouch where booking_id = p_booking_id;
  select * into s from public.select_state where booking_id = p_booking_id;
  if r.booking_id is null then raise exception '최종 승인이 끝난 예약만 지울 수 있습니다'; end if;
  k := private.rt_purge_kind(r, coalesce(s.demo, true));
  if k is null then
    if r.status in ('approved', 'shipped') and r.approved_at is not null then raise exception '최종 승인 2주가 지나야 지울 수 있습니다'; end if;
    if r.status = 'sent' and r.src_deleted_at is not null then raise exception '원본은 이미 지웠습니다'; end if;
    if r.status = 'sent' and r.swap_until is not null and not coalesce(s.demo, true) then raise exception '보정본을 보낸 지 4주가 지나야 원본을 지울 수 있습니다'; end if;
    raise exception '최종 승인이 끝난 예약만 지울 수 있습니다';
  end if;

  if k = 'src' then
    -- 원본만 지운다 — 고른 사진이 셀렉 폴더에 다 있을 때만
    dest := private.retouch_dest(p_booking_id);
    if coalesce(s.copy_status, '') <> 'done' or starts_with(dest, '/__연동시험__/') then raise exception '고른 사진이 셀렉 폴더로 다 복사되지 않아 원본을 지우지 않습니다'; end if;
    if exists (select 1 from private.retouch_rounds rd where rd.booking_id = p_booking_id and rd.kind = 'add' and rd.status <> 'cancel' and rd.copy_status is distinct from 'done') then
      raise exception '추가한 사진이 셀렉 폴더로 다 복사되지 않아 원본을 지우지 않습니다';
    end if;
    return array[private.rt_src_path(p_booking_id)];
  end if;

  if exists (select 1 from private.retouch_rounds rd where rd.booking_id = p_booking_id and rd.status not in ('done', 'cancel')) then
    raise exception '열린 수정 요청이 있어 지울 수 없습니다';
  end if;
  dest := private.retouch_dest(p_booking_id);   -- 「자동셀렉」 바로 아래 폴더가 아니면 여기서 멈춘다
  if exists (select 1 from public.select_state x where x.booking_id <> p_booking_id and lower(x.copy_dest) = lower(dest)) then
    raise exception '셀렉 폴더가 다른 예약과 겹쳐 지우지 않습니다';
  end if;
  if coalesce(s.demo, true) then
    if not starts_with(dest, '/__연동시험__/') then raise exception '시험용 예약인데 시험 폴더가 아니라 지우지 않습니다'; end if;
    return array[dest];
  end if;
  if starts_with(dest, '/__연동시험__/') then raise exception '시험 폴더로 복사된 예약이라 지우지 않습니다'; end if;
  if r.src_deleted_at is not null then return array[dest]; end if;   -- 원본은 먼저 지웠다
  return array[private.rt_src_path(p_booking_id), dest];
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
      'src_at', private.rt_src_at(r), 'src_deleted_at', r.src_deleted_at,   -- 원본만 먼저 지우는 날 · 지운 때 (20270101b)
      'ship', (select jsonb_build_object('name', sp.name, 'phone', sp.phone, 'addr', sp.addr) from private.retouch_ship sp where sp.booking_id = r.booking_id),
      -- 삭제 (20261227b · 20270101b) — 무엇을 지울 때인가(all 원본·보정본 · src 원본만) · 지금 여쭤볼 때인가(미뤘으면 그날부터) · 지우는 중인가
      'purge_kind', private.rt_purge_kind(r, coalesce(s.demo, true)),
      'purge_due', private.rt_purge_kind(r, coalesce(s.demo, true)) is not null,
      'purge_ask', private.rt_purge_kind(r, coalesce(s.demo, true)) is not null and coalesce(g.snooze_until, date '2000-01-01') <= (now() at time zone 'Asia/Seoul')::date,
      'purge', case when g.booking_id is not null then jsonb_build_object('state', g.state, 'snooze', g.snooze_until, 'err', g.err, 'missing', to_jsonb(g.missing)) end) x
    from private.retouch r
    join public.bookings b on b.id = r.booking_id
    join public.select_state s on s.booking_id = r.booking_id
    left join private.select_opts o on o.booking_id = r.booking_id
    left join private.retouch_files f on f.booking_id = r.booking_id
    left join private.retouch_purge g on g.booking_id = r.booking_id
    where b.status <> '취소') q), '[]'::jsonb);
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
    'swap_until', r.swap_until, 'swap_open', private.rt_swap_open(r.swap_until) and r.src_deleted_at is null,   -- 사진 추가·교체 기한 (20270101a)
    'delete_at', case when r.approved_at is not null then r.approved_at + interval '14 days' end,
    'src_at', private.rt_src_at(r), 'src_deleted_at', r.src_deleted_at,   -- 원본이 지워지는 날 · 지워진 때 (20270101b)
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
  if not private.rt_swap_open(r.swap_until) or r.src_deleted_at is not null then raise exception 'rt_swap_closed'; end if;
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

CREATE OR REPLACE FUNCTION public.admin_rt_swap_more(p_booking_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare d date;
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  if exists (select 1 from private.retouch r where r.booking_id = p_booking_id and r.src_deleted_at is not null)
     or exists (select 1 from private.retouch_purge g where g.booking_id = p_booking_id and g.state in ('launch', 'check', 'verify')) then
    raise exception '원본을 지운 뒤에는 늘릴 수 없습니다';
  end if;
  update private.retouch set swap_until = greatest(coalesce(swap_until, (now() at time zone 'Asia/Seoul')::date), (now() at time zone 'Asia/Seoul')::date) + 14, updated_at = now()
   where booking_id = p_booking_id and status = 'sent' returning swap_until into d;
  if d is null then raise exception '신부 확인 중인 것만 늘릴 수 있습니다'; end if;
  return jsonb_build_object('ok', true, 'until', d);
end $function$;

CREATE OR REPLACE FUNCTION public.admin_rt_purge_snooze(p_booking_id uuid, p_days integer DEFAULT 7)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare d date := (now() at time zone 'Asia/Seoul')::date + p_days;
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  if p_days is null or p_days not between 1 and 90 then raise exception 'bad_days'; end if;
  if not exists (select 1 from private.retouch r join public.select_state s on s.booking_id = r.booking_id
                  where r.booking_id = p_booking_id and private.rt_purge_kind(r, coalesce(s.demo, true)) is not null) then
    raise exception '미룰 수 없는 상태입니다';
  end if;
  insert into private.retouch_purge as t (booking_id, snooze_until) values (p_booking_id, d)
    on conflict (booking_id) do update set snooze_until = excluded.snooze_until, updated_at = now()
      where t.state is null or t.state in ('failed', 'done');   -- done: 원본만 지운 뒤, 이번엔 보정본 차례
  if not found then raise exception '지금 지우는 중입니다'; end if;
  return jsonb_build_object('ok', true, 'until', d);
end $function$;

CREATE OR REPLACE FUNCTION public.admin_rt_purge_plan(p_booking_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  return jsonb_build_object('paths', to_jsonb(private.rt_purge_paths(p_booking_id)),
    'kind', (select private.rt_purge_kind(r, coalesce(s.demo, true)) from private.retouch r join public.select_state s on s.booking_id = r.booking_id where r.booking_id = p_booking_id));
end $function$;

CREATE OR REPLACE FUNCTION public.admin_rt_purge_start(p_booking_id uuid, p_paths jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare ps text[]; g private.retouch_purge; req bigint; k text;
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  perform 1 from private.retouch where booking_id = p_booking_id for update;
  select * into g from private.retouch_purge where booking_id = p_booking_id;
  if g.state in ('launch', 'check', 'verify') then return jsonb_build_object('ok', true, 'running', true); end if;
  ps := private.rt_purge_paths(p_booking_id);
  select private.rt_purge_kind(r, coalesce(s.demo, true)) into k from private.retouch r join public.select_state s on s.booking_id = r.booking_id where r.booking_id = p_booking_id;
  if to_jsonb(ps) is distinct from p_paths then raise exception '지울 폴더가 그사이 바뀌었습니다. 다시 눌러 확인해 주세요'; end if;
  req := private.rt_purge_post('delete_batch',
    jsonb_build_object('entries', (select jsonb_agg(jsonb_build_object('path', x) order by o) from unnest(ps) with ordinality u(x, o))));
  if req is null then return jsonb_build_object('error', '드롭박스 연결이 준비되지 않았습니다.'); end if;
  insert into private.retouch_purge as t (booking_id, state, kind, paths, reqs, asked_by, asked_at, step_at)
    values (p_booking_id, 'launch', k, ps, array[req], auth.uid(), now(), now())
    on conflict (booking_id) do update set state = 'launch', kind = excluded.kind, paths = excluded.paths, missing = '{}', job = null, reqs = excluded.reqs,
      tries = 0, asked_by = excluded.asked_by, asked_at = excluded.asked_at, step_at = excluded.step_at, done_at = null, err = null, updated_at = now();
  return jsonb_build_object('ok', true);
end $function$;

CREATE OR REPLACE FUNCTION public.admin_rt_purge_step(p_booking_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare g private.retouch_purge; h record; body jsonb; tag text; e jsonb; i int; left_ text[] := '{}'; bad int := 0; req bigint; rs bigint[] := '{}'; p text;
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  select * into g from private.retouch_purge where booking_id = p_booking_id for update;
  if g.booking_id is null or g.state is null then raise exception '지우는 중인 예약이 아닙니다'; end if;
  if g.state = 'done' then return jsonb_build_object('done', true, 'missing', to_jsonb(g.missing), 'kind', g.kind); end if;
  if g.state = 'failed' then return jsonb_build_object('error', g.err); end if;

  if g.state in ('launch', 'check') then
    select status_code, content into h from net._http_response where id = g.reqs[1];
    if not found then
      if g.step_at > now() - interval '90 seconds' then return jsonb_build_object('pending', true); end if;
    elsif g.state = 'launch' and h.status_code is not null and h.status_code <> 200 then
      -- 드롭박스가 받지 않았다 — 지워진 것 없음
      body := private.rt_try_json(h.content);
      update private.retouch_purge set state = 'failed', updated_at = now(),
        err = left('드롭박스가 받지 않았습니다: ' || coalesce(body->>'error_summary', h.content, h.status_code::text), 200) where booking_id = p_booking_id;
      return jsonb_build_object('error', (select x.err from private.retouch_purge x where x.booking_id = p_booking_id));
    elsif h.status_code = 200 then
      body := private.rt_try_json(h.content); tag := body->>'.tag';
      if g.state = 'launch' and tag = 'async_job_id' then
        req := private.rt_purge_post('delete_batch/check', jsonb_build_object('async_job_id', body->>'async_job_id'));
        if req is null then return jsonb_build_object('pending', true); end if;
        update private.retouch_purge set state = 'check', job = body->>'async_job_id', reqs = array[req], step_at = now(), updated_at = now() where booking_id = p_booking_id;
        return jsonb_build_object('pending', true);
      elsif g.state = 'check' and tag = 'in_progress' and g.asked_at > now() - interval '15 minutes' then
        if g.step_at > now() - interval '2 seconds' then return jsonb_build_object('pending', true); end if;
        req := private.rt_purge_post('delete_batch/check', jsonb_build_object('async_job_id', g.job));
        if req is not null then update private.retouch_purge set reqs = array[req], step_at = now(), updated_at = now() where booking_id = p_booking_id; end if;
        return jsonb_build_object('pending', true);
      elsif tag = 'complete' then
        -- 지우려니 이미 없던 폴더 — 따로 적어 둔다 (이름을 바꿨거나 직접 지운 것)
        i := 0;
        for e in select x from jsonb_array_elements(coalesce(body->'entries', '[]'::jsonb)) x loop
          i := i + 1;
          if e->>'.tag' = 'failure' and e::text like '%not_found%' and g.paths[i] is not null then g.missing := g.missing || g.paths[i]; end if;
        end loop;
      end if;
    end if;
    -- 여기까지 왔으면 (끝났다 · 답이 없다 · 작업 번호를 잃었다) 폴더가 정말 없어졌는지 읽어 본다
    foreach p in array g.paths loop
      req := private.rt_purge_post('get_metadata', jsonb_build_object('path', p));
      if req is null then return jsonb_build_object('pending', true); end if;
      rs := rs || req;
    end loop;
    update private.retouch_purge set state = 'verify', missing = g.missing, reqs = rs, tries = 1, step_at = now(), updated_at = now() where booking_id = p_booking_id;
    return jsonb_build_object('pending', true);
  end if;

  -- verify — 폴더마다 «없음(409 not_found)» 이어야 지워진 것이다. 못 읽은 것은 지워졌다고 치지 않는다
  for i in 1 .. cardinality(g.paths) loop
    select status_code, content into h from net._http_response where id = g.reqs[i];
    if not found then
      if g.step_at > now() - interval '45 seconds' then return jsonb_build_object('pending', true); end if;
      bad := bad + 1;
    elsif h.status_code = 409 and coalesce(private.rt_try_json(h.content)->>'error_summary', '') like 'path/not_found%' then
      null;
    elsif h.status_code = 200 then
      left_ := left_ || regexp_replace(g.paths[i], '^.*/', '');
    else
      bad := bad + 1;
    end if;
  end loop;
  if bad = 0 and cardinality(left_) = 0 then
    update private.retouch_purge set state = 'done', done_at = now(), err = null, updated_at = now() where booking_id = p_booking_id;
    if g.kind = 'src' then   -- 원본만 — 보정본 확인 · 수정 · 최종 승인은 그대로 이어진다
      update private.retouch set src_deleted_at = now(), updated_at = now() where booking_id = p_booking_id and src_deleted_at is null;
    else
      update private.retouch set status = 'deleted', deleted_at = now(), src_deleted_at = coalesce(src_deleted_at, now()), updated_at = now() where booking_id = p_booking_id and status in ('approved', 'shipped');
    end if;
    return jsonb_build_object('done', true, 'missing', to_jsonb(g.missing), 'kind', g.kind);
  end if;
  if g.tries < 4 then
    if g.step_at > now() - interval '3 seconds' then return jsonb_build_object('pending', true); end if;
    foreach p in array g.paths loop
      req := private.rt_purge_post('get_metadata', jsonb_build_object('path', p));
      if req is null then return jsonb_build_object('pending', true); end if;
      rs := rs || req;
    end loop;
    update private.retouch_purge set reqs = rs, tries = g.tries + 1, step_at = now(), updated_at = now() where booking_id = p_booking_id;
    return jsonb_build_object('pending', true);
  end if;
  update private.retouch_purge set state = 'failed', updated_at = now(),
    err = case when cardinality(left_) > 0 then left('아직 남아 있는 폴더: ' || array_to_string(left_, ', '), 200) else '지워졌는지 확인하지 못했습니다' end
   where booking_id = p_booking_id;
  return jsonb_build_object('error', (select x.err from private.retouch_purge x where x.booking_id = p_booking_id));
end $function$;

revoke all on function private.rt_src_at(private.retouch), private.rt_purge_kind(private.retouch, boolean), private.rt_src_path(uuid) from public, anon, authenticated;
