-- 앨범 순서 지정하기 (2026-12-29 대표 4601 «앨범 순서지정하기 만들자»)
--
-- 신부님이 「보정본 확인」 화면의 펼친 앨범(한 페이지 14×11인치)에 사진을 누르는 차례대로 한 페이지에 한 장씩 넣는다.
--   · private.retouch_layout — 한 분에 한 줄. pages[1] 이 1페이지 · '' 은 빈 페이지. 비우면 줄을 지운다
--     key = 예약 id(웹 셀렉) 또는 폴더 열쇠(RAW 찾기) — retouch_files 와 같은 열쇠
--   · 최종 승인 전(sent)까지만 바꿀 수 있다. 안 정해도 승인은 된다 (예전처럼 시간 순서)
--   · 페이지 수 = 보정본 − 앨범에 안 들어가는 것(교체로 뺀 것 · 보정만 한 추가분) − 셀렉 때 추가하고 앨범엔 안 넣기로 한 장수
--   · 정한 뒤 사진이 바뀌면(교체·추가) 빠진 사진의 페이지는 빈 페이지가 되고 나머지는 그대로다
--   · 보정 상태·알림톡·예약·배정은 하나도 안 건드린다

create table if not exists private.retouch_layout (
  key        uuid primary key,
  pages      text[] not null,
  updated_at timestamptz not null default now()
);
revoke all on private.retouch_layout from public, anon, authenticated;

-- 사진 이름에서 폴더·확장자·앞에 붙인 차례 번호(001---)를 뗀 것. 번호를 새로 매겨 다시 올려도 같은 사진으로 알아본다
create or replace function private.rt_base(p text) returns text language sql immutable as $$
  select lower(regexp_replace(regexp_replace(regexp_replace(coalesce(p, ''), '^.*/', ''), '\.[^.]+$', ''), '^[0-9]+---', ''))
$$;

create or replace function private.rt_layout(p_key uuid) returns jsonb
language plpgsql stable security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare fs text[]; sk text[]; ok text[]; saved text[]; pg text[] := '{}'; ts timestamptz; n int; ov int := 0; x text; y text; i int;
begin
  select files into fs from private.retouch_files where booking_id = p_key;
  fs := coalesce(fs, '{}');
  -- 앨범에 안 들어가는 보정본 — 끝난 교체에서 뺀 것 · 끝난 추가 중 「앨범엔 안 넣기」
  sk := array(select u.f from unnest(fs) with ordinality u(f, o) where exists (
      select 1 from private.retouch_rounds rd, unnest(case rd.album_mode when 'swap' then rd.swap_out when 'none' then rd.files end) q
       where rd.booking_id = p_key and rd.kind = 'add' and rd.status = 'done' and rd.album_mode in ('swap', 'none')
         and (q = u.f or (not (q = any (fs)) and private.rt_base(q) = private.rt_base(u.f)))) order by u.o);
  -- 셀렉 때 40장 넘게 고르고 「추가 사진은 앨범에 안 넣기」 — 어느 사진인지는 신부님만 안다
  select greatest(0, coalesce(cardinality(s.finals), 0) - (private.select_prices()->>'base')::int) into ov
    from public.select_state s join private.select_opts o on o.booking_id = s.booking_id
   where s.booking_id = p_key and not coalesce(o.album_pages, true);
  n := greatest(0, cardinality(fs) - cardinality(sk) - coalesce(ov, 0));
  ok := array(select f from unnest(fs) f where not (f = any (sk)));
  select l.pages, l.updated_at into saved, ts from private.retouch_layout l where l.key = p_key;
  if saved is null then return jsonb_build_object('n', n, 'skip', to_jsonb(sk), 'pages', null); end if;
  foreach x in array saved loop
    y := '';
    if x <> '' then
      if x = any (ok) then y := x;
      elsif not (x = any (fs)) and (select count(*) from unnest(ok) f where private.rt_base(f) = private.rt_base(x)) = 1 then
        select f into y from unnest(ok) f where private.rt_base(f) = private.rt_base(x);
      end if;
      if y <> '' and y = any (pg) then y := ''; end if;
    end if;
    pg := pg || y;
  end loop;
  -- 페이지가 줄었으면 빈 페이지부터 (뒤에서) 뺀다
  while cardinality(pg) > n loop
    select max(u.o) into i from unnest(pg) with ordinality u(f, o) where u.f = '';
    if i is null then pg := pg[1:n]; else pg := pg[1:i - 1] || pg[i + 1:]; end if;
  end loop;
  while cardinality(pg) < n loop pg := pg || ''::text; end loop;
  return jsonb_build_object('n', n, 'skip', to_jsonb(sk), 'pages', to_jsonb(pg), 'at', ts,
    'rest', to_jsonb(array(select f from unnest(ok) f where not (f = any (pg)))));
end $$;

create or replace function private.rt_layout_save(p_key uuid, p_pages text[]) returns jsonb
language plpgsql security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare l jsonb := private.rt_layout(p_key); pg text[]; fill text[]; fs text[];
begin
  pg := array(select coalesce(u.f, '') from unnest(coalesce(p_pages, '{}')) with ordinality u(f, o) order by u.o);
  if cardinality(pg) > (l->>'n')::int then raise exception 'rt_layout_n'; end if;
  fill := array(select f from unnest(pg) f where f <> '');
  if cardinality(fill) = 0 then
    delete from private.retouch_layout where key = p_key;
    return jsonb_build_object('ok', true, 'filled', 0);
  end if;
  select files into fs from private.retouch_files where booking_id = p_key;
  if (select count(distinct f) from unnest(fill) f) <> cardinality(fill)
     or exists (select 1 from unnest(fill) f where not (f = any (fs)) or (l->'skip') ? f) then
    raise exception 'rt_layout_files';
  end if;
  insert into private.retouch_layout (key, pages) values (p_key, pg)
    on conflict (key) do update set pages = excluded.pages, updated_at = now();
  return jsonb_build_object('ok', true, 'filled', cardinality(fill));
end $$;
revoke all on function private.rt_base(text), private.rt_layout(uuid), private.rt_layout_save(uuid, text[]) from public, anon, authenticated;

-- 누구에게 열어 두나 — 대표가 먼저 눌러 보시는 동안은 시험용(select_state.demo)에만 (2026-12-29 대표 4624·4627).
-- 모두에게 열 때는 이 함수 하나만 true 로 바꾼다
create or replace function private.rt_layout_on(p_key uuid) returns boolean
language sql stable security definer set search_path to 'public', 'private', 'pg_temp' as $$
  select coalesce((select s.demo from public.select_state s where s.booking_id = p_key), false)
$$;
revoke all on function private.rt_layout_on(uuid) from public, anon, authenticated;

-- 웹 셀렉 (예약 id)
create or replace function public.select_rt_layout(p_booking_id uuid, p_pages text[]) returns jsonb
language plpgsql security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare r private.retouch := private.rt_row(p_booking_id);
begin
  if r.status <> 'sent' then raise exception 'rt_not_sent'; end if;
  if coalesce(private.rt_albums(p_booking_id), 0) = 0 then raise exception 'rt_no_album'; end if;
  if not private.rt_layout_on(p_booking_id) then raise exception 'rt_layout_off'; end if;
  return private.rt_layout_save(p_booking_id, p_pages);
end $$;
-- RAW 찾기 (폴더 열쇠)
create or replace function public.raw_rt_layout(p_token uuid, p_pages text[]) returns jsonb
language plpgsql security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare f private.raw_folders := private.rr_sent(p_token);
begin
  if coalesce(private.rr_albums(p_token), 0) = 0 then raise exception 'rt_no_album'; end if;
  if not private.rt_layout_on(p_token) then raise exception 'rt_layout_off'; end if;
  return private.rt_layout_save(p_token, p_pages);
end $$;
revoke all on function public.select_rt_layout(uuid, text[]), public.raw_rt_layout(uuid, text[]) from public;
grant execute on function public.select_rt_layout(uuid, text[]), public.raw_rt_layout(uuid, text[]) to anon, authenticated;

-- ===== 읽는 함수 셋에 'layout' 한 칸 (나머지는 지금 운영에 있는 그대로) =====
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

CREATE OR REPLACE FUNCTION private.rr_public(p_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare f private.raw_folders := private.rr_folder(p_key); r private.retouch_raw; fl private.retouch_files; st text;
begin
  select * into r from private.retouch_raw where dbx_id = f.dbx_id;
  st := coalesce(r.status, 'wait');
  select * into fl from private.retouch_files where booking_id = p_key;
  return jsonb_build_object(
    'raw', true, 'status', st, 'started_at', r.started_at, 'sent_at', r.sent_at, 'sent_n', coalesce(r.sent_n, 0),
    'approved_at', r.approved_at, 'shipped_at', null, 'delete_at', null,
    'files', case when st in ('sent', 'approved') then to_jsonb(coalesce(fl.files, '{}')) else '[]'::jsonb end,
    'ver', coalesce(floor(extract(epoch from fl.updated_at))::bigint, 0),
    'albums', private.rr_albums(p_key),
    'layout', case when private.rr_albums(p_key) > 0 and st in ('sent', 'approved') and private.rt_layout_on(p_key) then private.rt_layout(p_key) end,
    'ship', exists (select 1 from private.retouch_ship s where s.booking_id = p_key),
    'added', '[]'::jsonb,
    'drafts', coalesce((select jsonb_object_agg(nt.file, nt.body) from private.retouch_notes nt
                         where nt.booking_id = p_key and nt.round_id is null), '{}'::jsonb),
    'rounds', coalesce((select jsonb_agg(jsonb_build_object(
        'seq', rd.seq, 'kind', rd.kind, 'status', rd.status, 'n', rd.n, 'cost', rd.cost, 'album_mode', rd.album_mode,
        'created_at', rd.created_at, 'paid_at', rd.paid_at, 'started_at', rd.started_at, 'done_at', rd.done_at,
        'notes', coalesce((select jsonb_agg(jsonb_build_object('file', nt.file, 'body', nt.body) order by nt.id)
                             from private.retouch_notes nt where nt.round_id = rd.id), '[]'::jsonb)
      ) order by rd.seq) from private.retouch_rounds rd where rd.booking_id = p_key), '[]'::jsonb));
end $function$;

CREATE OR REPLACE FUNCTION public.admin_album_list()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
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
      'layout', private.rt_layout(sp.booking_id),   -- 신부님이 정한 앨범 순서 (20261229c)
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
end $function$;
