-- 보정본 확인 화면에서 신부님이 직접 「앨범 추가」 (2026-12-28 대표 4521 «신부가 하고 싶으면» · 4524
--   «보정본 확인 페이지에 앨범 추가가 있으면 좋겠네 / 1권에 5만원 추가하고 계좌번호 알려주고 입금하면 접수된다고»)
--
-- 사진 추가와 같은 줄(retouch_rounds)에 kind = 'album' 으로. n = 권수, cost = 권수 × 앨범 1권 값(select_prices).
--   신부님 신청 → 'unpaid' (대표 폰 알림 · 관리자 「수정 요청」 에 「입금 전」)
--   대표 입금 확인 → 'done' + 앨범 권수가 그만큼 올라간다. 열린 신청이 있는 동안은 최종 승인이 막힌다 (rt_open_rounds — 있던 검사 그대로)
--   예전 신부님(RAW 찾기, 열쇠)·2027 웹 셀렉 둘 다. 예약(bookings)·예약 금액은 안 건드린다

alter table private.retouch_rounds drop constraint if exists retouch_rounds_kind_check;
alter table private.retouch_rounds add constraint retouch_rounds_kind_check check (kind in ('revise', 'add', 'album'));

-- 보정본을 보내고 최종 승인을 기다리는 중인가 (열쇠든 예약 id 든)
create or replace function private.rt_is_sent(p_key uuid) returns boolean
language sql stable security definer set search_path = public, private, pg_temp as $$
  select exists (select 1 from private.retouch r where r.booking_id = p_key and r.status = 'sent')
      or exists (select 1 from private.retouch_raw w join private.raw_folders f on f.dbx_id = w.dbx_id where f.rt_key = p_key and w.status = 'sent')
$$;
revoke all on function private.rt_is_sent(uuid) from public, anon, authenticated;

-- 앞으로 몇 권 더 넣을 수 있나 (칸의 한도 — RAW 는 모두 20권, 웹 셀렉은 추가 10권)
create or replace function private.rt_album_room(p_key uuid) returns integer
language sql stable security definer set search_path = public, private, pg_temp as $$
  select case when exists (select 1 from private.raw_folders f where f.rt_key = p_key) then 20 - coalesce(private.rr_albums(p_key), 0)
              else 10 - coalesce((select o.albums_add from private.select_opts o where o.booking_id = p_key), 0) end
$$;
revoke all on function private.rt_album_room(uuid) from public, anon, authenticated;

-- 권수를 더하거나(+) 되돌린다(-). 돌려주는 값 = 이제 모두 몇 권
create or replace function private.rt_album_apply(p_key uuid, p_d integer) returns integer
language plpgsql security definer set search_path = public, private, pg_temp as $$
declare id text; cur int;
begin
  if p_d > private.rt_album_room(p_key) then raise exception '앨범 권수가 너무 많습니다'; end if;
  select dbx_id into id from private.raw_folders where rt_key = p_key;
  if id is not null then
    cur := coalesce(private.rr_albums(p_key), 0) + p_d;
    if cur < 0 then raise exception '앨범 권수가 그 사이 바뀌어 되돌릴 수 없습니다. 「보정 작업」에서 권수를 골라 주세요'; end if;
    update private.retouch_raw set album = cur > 0, album_n = case when cur > 0 then cur end, updated_at = now() where dbx_id = id;
    if not found then raise exception 'rt_closed'; end if;
    return cur;
  end if;
  cur := coalesce((select o.albums_add from private.select_opts o where o.booking_id = p_key), 0) + p_d;
  if cur < 0 then raise exception '앨범 권수가 그 사이 바뀌어 되돌릴 수 없습니다'; end if;
  insert into private.select_opts (booking_id, albums_add) values (p_key, cur)
    on conflict (booking_id) do update set albums_add = excluded.albums_add, updated_at = now();
  return private.rt_albums(p_key);
end $$;
revoke all on function private.rt_album_apply(uuid, integer) from public, anon, authenticated;

-- 신청 한 줄 (아래 두 함수가 부른다 — 열려 있는지는 거기서 본다)
create or replace function private.rt_album_ask(p_key uuid, p_n integer) returns jsonb
language plpgsql security definer set search_path = public, private, pg_temp as $$
declare s int; c int; raw boolean := exists (select 1 from private.raw_folders f where f.rt_key = p_key);
begin
  if p_n is null or p_n not between 1 and 10 then raise exception 'rt_album_n'; end if;
  if exists (select 1 from private.retouch_rounds rd where rd.booking_id = p_key and rd.kind = 'album' and rd.status = 'unpaid') then
    raise exception 'rt_album_open';   -- 입금 전 신청은 한 번에 하나
  end if;
  if p_n > private.rt_album_room(p_key) then raise exception 'rt_album_max'; end if;
  c := p_n * (private.select_prices()->>'album')::int;
  select coalesce(max(seq), 0) + 1 into s from private.retouch_rounds where booking_id = p_key;
  insert into private.retouch_rounds (booking_id, seq, kind, status, n, cost) values (p_key, s, 'album', 'unpaid', p_n, c);
  perform private.otb_push(case when raw then '' else private.select_tag(p_key) end || '📖 앨범 추가 신청',
    case when raw then private.rr_who(p_key) else private.select_who(p_key) end || ' · ' || p_n || '권 · ' || to_char(c, 'FM999,999,999') || '원 (입금 확인 필요)', '/admin#select', null);
  return jsonb_build_object('ok', true, 'seq', s, 'n', p_n, 'cost', c);
end $$;
revoke all on function private.rt_album_ask(uuid, integer) from public, anon, authenticated;

create or replace function private.rt_album_drop(p_key uuid, p_seq integer) returns jsonb
language plpgsql security definer set search_path = public, private, pg_temp as $$
declare raw boolean := exists (select 1 from private.raw_folders f where f.rt_key = p_key);
begin
  update private.retouch_rounds set status = 'cancel', done_at = now()
   where booking_id = p_key and seq = p_seq and kind = 'album' and status = 'unpaid';
  if not found then raise exception 'rt_cannot_cancel'; end if;
  perform private.otb_push(case when raw then '' else private.select_tag(p_key) end || '↩️ 앨범 추가 취소',
    case when raw then private.rr_who(p_key) else private.select_who(p_key) end, '/admin#select', null);
  return jsonb_build_object('ok', true);
end $$;
revoke all on function private.rt_album_drop(uuid, integer) from public, anon, authenticated;

-- 신부님 — 웹 셀렉(예약 id) · 예전 신부님(폴더 열쇠)
create or replace function public.select_rt_album(p_booking_id uuid, p_n integer) returns jsonb
language plpgsql security definer set search_path = public, private, pg_temp as $$
declare r private.retouch := private.rt_row(p_booking_id);
begin
  select * into r from private.retouch where booking_id = p_booking_id for update;
  if r.status <> 'sent' then raise exception 'rt_not_sent'; end if;
  return private.rt_album_ask(p_booking_id, p_n);
end $$;
create or replace function public.raw_rt_album(p_token uuid, p_n integer) returns jsonb
language plpgsql security definer set search_path = public, private, pg_temp as $$
declare f private.raw_folders := private.rr_sent(p_token);
begin
  return private.rt_album_ask(p_token, p_n);
end $$;
create or replace function public.select_rt_album_cancel(p_booking_id uuid, p_seq integer) returns jsonb
language plpgsql security definer set search_path = public, private, pg_temp as $$
declare r private.retouch := private.rt_row(p_booking_id);
begin
  return private.rt_album_drop(p_booking_id, p_seq);
end $$;
create or replace function public.raw_rt_album_cancel(p_token uuid, p_seq integer) returns jsonb
language plpgsql security definer set search_path = public, private, pg_temp as $$
declare f private.raw_folders := private.rr_sent(p_token);
begin
  return private.rt_album_drop(p_token, p_seq);
end $$;
revoke all on function public.select_rt_album(uuid, integer), public.raw_rt_album(uuid, integer),
  public.select_rt_album_cancel(uuid, integer), public.raw_rt_album_cancel(uuid, integer) from public;
grant execute on function public.select_rt_album(uuid, integer), public.raw_rt_album(uuid, integer),
  public.select_rt_album_cancel(uuid, integer), public.raw_rt_album_cancel(uuid, integer) to anon, authenticated;

-- 신부님 화면에 앨범 1권 값도 (웹 셀렉 select_info 에는 이미 있다)
CREATE OR REPLACE FUNCTION public.raw_rt_info(p_token uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
begin
  return jsonb_build_object('raw', true, 'rt', private.rr_public(p_token), 'album_fee', private.select_prices()->'album');
exception when others then
  if sqlerrm = 'rt_closed' then return null; end if;
  raise;
end $function$;

-- 관리자 — 입금 확인 (앨범은 확인이 곧 접수) · 거두기 · 목록 · 수정 완료
CREATE OR REPLACE FUNCTION public.admin_rt_round_paid(p_id bigint, p_paid boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare rd private.retouch_rounds; t int;
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  select * into rd from private.retouch_rounds where id = p_id for update;
  -- 앨범 추가 — 입금 확인이 곧 접수. 권수를 바로 올리고 끝난다 (작업할 사진이 없다). 최종 승인 전까지는 되돌릴 수 있다
  if rd.kind = 'album' then
    if p_paid then
      if rd.status <> 'unpaid' then raise exception '바꿀 수 없는 상태입니다'; end if;
      t := private.rt_album_apply(rd.booking_id, rd.n);
      update private.retouch_rounds set status = 'done', paid_at = now(), done_at = now() where id = p_id;
    else
      if rd.status <> 'done' or not private.rt_is_sent(rd.booking_id) then raise exception '최종 승인 전까지만 되돌릴 수 있습니다'; end if;
      t := private.rt_album_apply(rd.booking_id, -rd.n);
      update private.retouch_rounds set status = 'unpaid', paid_at = null, done_at = null where id = p_id;
    end if;
    return jsonb_build_object('ok', true, 'albums', t);
  end if;
  if p_paid then
    update private.retouch_rounds set status = 'wait', paid_at = now() where id = p_id and kind = 'add' and status = 'unpaid';
  else
    update private.retouch_rounds set status = 'unpaid', paid_at = null where id = p_id and kind = 'add' and status = 'wait';
  end if;
  if not found then raise exception '바꿀 수 없는 상태입니다'; end if;
  return jsonb_build_object('ok', true);
end $function$;

CREATE OR REPLACE FUNCTION public.admin_rt_round_cancel(p_id bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  update private.retouch_rounds set status = 'cancel', done_at = now() where id = p_id and kind in ('add', 'album') and status = 'unpaid';
  if not found then raise exception '입금 전 추가만 거둘 수 있습니다'; end if;
  return jsonb_build_object('ok', true);
end $function$;

CREATE OR REPLACE FUNCTION public.admin_rt_rounds()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  return coalesce((select jsonb_agg(x order by (x->>'closed')::boolean, case when not (x->>'closed')::boolean then x->>'created_at' end,
                                                  x->>'done_at' desc) from (
    select jsonb_build_object(
      'id', rd.id, 'booking_id', rd.booking_id,
      'name', coalesce(nullif(b.bride_name, ''), b.contractor_name, nullif(rb.bride_name, ''), rb.contractor_name, private.raw_folder_name(rf.name)),
      'day', coalesce(b.wedding_date, rb.wedding_date, private.raw_folder_day(split_part(rf.log_dest, '/', 3)), private.raw_folder_day(rf.name)),
      'raw', rf.dbx_id is not null,
      'seq', rd.seq, 'kind', rd.kind, 'status', rd.status, 'n', rd.n, 'cost', rd.cost, 'album_mode', rd.album_mode,
      'files', to_jsonb(array(select regexp_replace(x, '^.*/', '') from unnest(rd.files) x)), 'swap_out', to_jsonb(rd.swap_out),
      'notes', coalesce((select jsonb_agg(jsonb_build_object('file', nt.file, 'body', nt.body) order by nt.id)
                          from private.retouch_notes nt where nt.round_id = rd.id), '[]'::jsonb),
      'created_at', rd.created_at, 'paid_at', rd.paid_at, 'started_at', rd.started_at, 'done_at', rd.done_at,
      'copy_status', rd.copy_status, 'copy_dest', rd.copy_dest, 'copy_err', rd.copy_err, 'copy_missing', to_jsonb(rd.copy_missing),
      -- 앨범 추가 — 지금 모두 몇 권 · 입금 확인을 되돌릴 수 있나 (최종 승인 전까지)
      'albums', case when rd.kind = 'album' then coalesce(case when rf.dbx_id is not null then private.rr_albums(rd.booking_id) else private.rt_albums(rd.booking_id) end, 0) end,
      'undo', rd.kind = 'album' and rd.status = 'done' and private.rt_is_sent(rd.booking_id),
      'demo', coalesce(s.demo, false), 'closed', rd.status in ('done', 'cancel')) x
    from private.retouch_rounds rd
    left join public.bookings b on b.id = rd.booking_id
    left join private.raw_folders rf on rf.rt_key = rd.booking_id
    left join public.bookings rb on rb.id = rf.booking_id
    left join public.select_state s on s.booking_id = rd.booking_id
    where (b.id is not null or rf.dbx_id is not null)
      and (rd.status not in ('done', 'cancel') or rd.done_at > now() - interval '60 days')) q), '[]'::jsonb);
end $function$;

CREATE OR REPLACE FUNCTION public.admin_rt_round_done(p_id bigint, p_files jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare rd private.retouch_rounds; fs text[] := private.rt_names(p_files); talk boolean := false;
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  select * into rd from private.retouch_rounds where id = p_id for update;
  if rd.id is null or rd.status <> 'working' then raise exception '「수정 시작」을 누른 것만 끝낼 수 있습니다'; end if;
  update private.retouch_rounds set status = 'done', done_at = now() where id = p_id;
  insert into private.retouch_files (booking_id, files, updated_at) values (rd.booking_id, fs, clock_timestamp())
    on conflict (booking_id) do update set files = excluded.files, updated_at = clock_timestamp();
  -- 열린 것이 더 없을 때만 알림톡 (여러 건을 한꺼번에 끝내면 한 번만) · 입금을 기다리는 앨범 추가는 사진과 상관없어 안 센다
  if not exists (select 1 from private.retouch_rounds x where x.booking_id = rd.booking_id and x.kind <> 'album' and x.status not in ('done', 'cancel')) then
    talk := private.rt_alimtalk(rd.booking_id, 'I');
  end if;
  return jsonb_build_object('ok', true, 'alimtalk', talk);
end $function$;
