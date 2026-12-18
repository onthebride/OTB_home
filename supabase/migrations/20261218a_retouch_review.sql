-- 보정 작업 2단계 — 신부 보정본 확인 · 사진마다 수정 요청 · 사진 추가·교체 · 최종 승인 (2026-12-18)
--
-- 대표 3616 «사진마다 수정이필요하면 그 사진에 코멘트 할 수 있게 하고 / 수정 없고 작업 끝나면 고객이 최종승인을 누르게 하고
--   / 승인 누를때 앨범 있으면 주소랑 성함 연락처 필수 넣게 해줘»
-- 대표 3667 «보정후에 교체나 추가 셀렉 보정은 어떻게 하는게 좋을까?» → 3669 «추가는 수정처럼 / 입금 후 작업시작
--   / 추가 교체 횟수 제한 없음 / 수정 시작 버튼 누르면 작업중으로 뜨게 / 관리자에 수정요청도따로 목록으로 빼줘»
-- 대표 3671 — 삭제 안내는 「최종 승인 2주 뒤」 하나로 (앨범 있는 분도 같게)
--
-- 흐름
--   관리자 「신부에게 보내기」 → 보정본 폴더(셀렉 폴더/보정본)의 이름 목록을 적고 status = sent
--   신부: 사진마다 수정 요청을 적어 두었다가(초안) 「수정 요청 보내기」 → 수정 요청 한 건(kind revise)
--         「사진 추가·교체」 → 원본에서 새로 고른 사진 한 건(kind add, 입금 전 unpaid) — 그 사진(JPG·RAW)은 셀렉 폴더/추가N 으로 복사
--         「최종 승인」 → 열린 수정·추가가 없을 때만. 앨범이 있으면 받는 분·연락처·주소가 있어야 한다
--   관리자 「수정 요청」 목록: 들어온 차례대로. 추가는 입금 확인을 해야 「수정 시작」 → working(신부 화면에 「수정 작업 중」) → 「수정 완료」
--
-- 새 상태는 private 아래 새 표에 둔다 — 운영 중인 표(select_state·retouch)에 칸을 더하면(alter) 시험 트랜잭션 동안 표가 잠긴다.
-- ⚠ 예약(bookings)은 읽기만 한다. 시험용(select_state.demo) 예약에는 알림톡을 보내지 않는다 (빌려 쓴 진짜 신부 예약이다).
-- ⚠ 알림톡 H(보정완료)·I(수정완료)는 private.solapi 에 tpl_H·tpl_I 가 들어오면 그때부터 나간다 (지금은 없음 → 건너뜀).

create table if not exists private.retouch_files (   -- 신부에게 보낸 보정본 (보낼 때마다 다시 적는다)
  booking_id uuid primary key,
  files      text[] not null default '{}',             -- 「셀렉 폴더/보정본」 안 이름 (보여 줄 차례)
  updated_at timestamptz not null default now()        -- 썸네일 주소의 버전 — 고친 사진을 다시 올리면 바뀐다
);

create table if not exists private.retouch_notes (   -- 사진마다 수정 요청 (round_id 가 없으면 아직 안 보낸 초안)
  id         bigserial primary key,
  booking_id uuid not null,
  file       text not null,
  body       text not null check (char_length(body) between 1 and 500),
  round_id   bigint,
  updated_at timestamptz not null default now()
);
create unique index if not exists retouch_notes_draft on private.retouch_notes (booking_id, file) where round_id is null;
create index if not exists retouch_notes_round on private.retouch_notes (round_id);

create table if not exists private.retouch_rounds (  -- 수정 요청 · 추가·교체 한 건
  id          bigserial primary key,
  booking_id  uuid not null,
  seq         int not null,                          -- 그 예약의 몇 번째 (추가 폴더 이름 「추가N」)
  kind        text not null check (kind in ('revise', 'add')),
  status      text not null check (status in ('unpaid', 'wait', 'working', 'done', 'cancel')),
  n           int not null check (n > 0),
  files       text[] not null default '{}',          -- revise: 보정본 이름 · add: 새로 고른 원본(공유 폴더 안 상대 경로)
  swap_out    text[] not null default '{}',          -- add 교체: 앨범에서 뺄 보정본 이름
  album_mode  text check (album_mode in ('pages', 'swap', 'none')),
  cost        int not null default 0,
  created_at  timestamptz not null default now(),
  paid_at     timestamptz,
  started_at  timestamptz,
  done_at     timestamptz,
  copy_status text check (copy_status in ('queued', 'running', 'done', 'failed')),
  copy_dest   text,
  copy_attempts int not null default 0,
  copy_running_since timestamptz,
  copy_err    text,
  copy_missing text[],
  unique (booking_id, seq)
);
create index if not exists retouch_rounds_booking on private.retouch_rounds (booking_id);

create table if not exists private.retouch_ship (    -- 최종 승인 때 받은 앨범 받는 곳
  booking_id uuid primary key,
  name       text not null,
  phone      text not null,
  addr       text not null,
  created_at timestamptz not null default now()
);

-- 앨범 모두 몇 권 (원래 + 접수 때 추가)
create or replace function private.rt_albums(p_booking_id uuid)
returns int language sql stable security definer set search_path to 'public', 'private', 'pg_temp' as $$
  select private.select_albums(p_booking_id) + coalesce((select o.albums_add from private.select_opts o where o.booking_id = p_booking_id), 0)
$$;

-- 신부 쪽 함수가 다 쓰는 문 — 접수된 2027 웹 셀렉이고, 작업 줄이 있어야 한다
create or replace function private.rt_row(p_booking_id uuid)
returns private.retouch language plpgsql stable security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare x jsonb := private.select_ctx(p_booking_id); r private.retouch;
begin
  if x->>'state' <> 'done' then raise exception 'rt_closed'; end if;
  select * into r from private.retouch where booking_id = p_booking_id;
  if r.booking_id is null then raise exception 'rt_closed'; end if;
  return r;
end $$;

-- 신부 화면에 줄 것 (select_info 의 rt) — 접수 전이거나 작업 줄이 없으면 null
create or replace function private.rt_public(p_booking_id uuid)
returns jsonb language plpgsql stable security definer set search_path to 'public', 'private', 'pg_temp' as $$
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
    'albums', a, 'ship', exists (select 1 from private.retouch_ship s where s.booking_id = p_booking_id),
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
end $$;

-- select_info — 20261217e 그대로 + 접수된 것이면 보정 작업(rt)
create or replace function public.select_info(p_booking_id uuid)
returns jsonb language plpgsql stable security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare x jsonb := private.select_ctx(p_booking_id); pr jsonb := private.select_prices();
begin
  if x->>'state' = 'none' then return null; end if;
  if x->>'state' = 'old' then return jsonb_build_object('state', 'old'); end if;
  return jsonb_build_object(
    'state', x->>'state', 'wedding_date', x->'wedding_date',
    'new_rule', x->'rule'->'new_rule', 'deadline', x->'rule'->'deadline', 'fee', x->'rule'->'fee',
    'base_count', pr->'base', 'unit', pr->'unit', 'fast_fee', pr->'fast', 'album_fee', pr->'album', 'albums', x->'albums',
    'picks', x->'picks', 'finals', x->'finals', 'strength', x->'strength', 'memo', x->'memo',
    'fast', x->'fast', 'albums_add', x->'albums_add', 'album_pages', x->'album_pages',
    'submitted_at', x->'submitted_at', 'submit_n', x->'submit_n', 'can_edit', x->'can_edit',
    'rt', case when x->>'state' = 'done' then private.rt_public(p_booking_id) end);
end $$;

-- 접수 고치기 — 20261217a 그대로 + 보정을 시작한 뒤(작업 중·보냄·승인)엔 막는다.
--   고치면 접수가 풀려(submitted_at null) 보정본 화면도 닫힌다. 그 뒤 바꾸고 싶으면 「사진 추가·교체」로 (장당 비용)
create or replace function public.select_edit(p_booking_id uuid)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare x jsonb := private.select_ctx(p_booking_id);
begin
  if not coalesce((x->>'can_edit')::boolean, false) then raise exception 'select_cannot_edit:%', x->>'state'; end if;
  if exists (select 1 from private.retouch r where r.booking_id = p_booking_id and r.status <> 'wait') then
    raise exception 'select_cannot_edit:retouch';
  end if;
  update public.select_state set submitted_at = null, updated_at = now() where booking_id = p_booking_id;
  perform private.otb_push(private.select_tag(p_booking_id) || '✏️ 셀렉 수정 중', private.select_who(p_booking_id) || ' · 신부님이 접수를 고치고 있어요 (다시 접수하면 알려드려요)', '/admin#select', null);
  return jsonb_build_object('ok', true);
end $$;

-- 사진 한 장의 수정 요청 (초안) — 비우면 지운다
create or replace function public.select_rt_note(p_booking_id uuid, p_file text, p_body text)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare r private.retouch := private.rt_row(p_booking_id); t text := btrim(coalesce(p_body, ''));
begin
  if r.status <> 'sent' then raise exception 'rt_not_sent'; end if;
  if not exists (select 1 from private.retouch_files f where f.booking_id = p_booking_id and p_file = any (f.files)) then
    raise exception 'rt_bad_file';
  end if;
  if char_length(t) > 500 then raise exception 'rt_too_long'; end if;
  if t = '' then
    delete from private.retouch_notes where booking_id = p_booking_id and file = p_file and round_id is null;
  else
    insert into private.retouch_notes (booking_id, file, body) values (p_booking_id, p_file, t)
      on conflict (booking_id, file) where round_id is null do update set body = excluded.body, updated_at = now();
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- 수정 요청 보내기 — 적어 둔 초안을 한 건으로
create or replace function public.select_rt_revise(p_booking_id uuid)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare r private.retouch := private.rt_row(p_booking_id); n int; s int; rid bigint;
begin
  if r.status <> 'sent' then raise exception 'rt_not_sent'; end if;
  perform 1 from private.retouch where booking_id = p_booking_id for update;
  select count(*) into n from private.retouch_notes where booking_id = p_booking_id and round_id is null;
  if n = 0 then raise exception 'rt_no_notes'; end if;
  select coalesce(max(seq), 0) + 1 into s from private.retouch_rounds where booking_id = p_booking_id;
  insert into private.retouch_rounds (booking_id, seq, kind, status, n, files)
    values (p_booking_id, s, 'revise', 'wait', n,
            array(select file from private.retouch_notes where booking_id = p_booking_id and round_id is null order by id))
    returning id into rid;
  update private.retouch_notes set round_id = rid, updated_at = now() where booking_id = p_booking_id and round_id is null;
  perform private.otb_push(private.select_tag(p_booking_id) || '✏️ 보정 수정 요청',
    private.select_who(p_booking_id) || ' · ' || n || '장', '/admin#select', null);
  return jsonb_build_object('ok', true, 'seq', s, 'n', n);
end $$;

-- 사진 추가·교체 — 원본에서 새로 고른 사진. 입금 확인 전(unpaid)으로 들어가고, 그 사진은 셀렉 폴더/추가N 으로 복사된다
--   p_album_mode: 앨범이 있을 때만 — pages(앨범 페이지도 추가) · swap(이미 보정된 사진과 바꾸기, p_swap_out 에 같은 장수) · none(보정만)
create or replace function public.select_rt_add(p_booking_id uuid, p_files text[], p_album_mode text, p_swap_out text[])
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare r private.retouch := private.rt_row(p_booking_id); st public.select_state; n int; a int; unit int; mode text;
  sw text[] := coalesce(p_swap_out, '{}'); cost int; s int; rid bigint;
begin
  if r.status <> 'sent' then raise exception 'rt_not_sent'; end if;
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
end $$;

-- 입금 전 추가는 신부가 거둘 수 있다
create or replace function public.select_rt_add_cancel(p_booking_id uuid, p_seq int)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare r private.retouch := private.rt_row(p_booking_id);
begin
  update private.retouch_rounds set status = 'cancel', done_at = now()
   where booking_id = p_booking_id and seq = p_seq and kind = 'add' and status = 'unpaid';
  if not found then raise exception 'rt_cannot_cancel'; end if;
  perform private.otb_push(private.select_tag(p_booking_id) || '↩️ 사진 추가 취소', private.select_who(p_booking_id) || ' · 추가 ' || p_seq, '/admin#select', null);
  return jsonb_build_object('ok', true);
end $$;

-- 최종 승인 — 열린 수정·추가가 없을 때만. 앨범이 있으면 받는 분·연락처·주소가 있어야 한다
create or replace function public.select_rt_approve(p_booking_id uuid, p_name text, p_phone text, p_addr text)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare r private.retouch := private.rt_row(p_booking_id); a int; nm text := btrim(coalesce(p_name, ''));
  ph text := regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g'); ad text := btrim(coalesce(p_addr, ''));
begin
  if r.status <> 'sent' then raise exception 'rt_not_sent'; end if;
  if exists (select 1 from private.retouch_rounds rd where rd.booking_id = p_booking_id and rd.status not in ('done', 'cancel')) then
    raise exception 'rt_open_rounds';
  end if;
  if exists (select 1 from private.retouch_notes nt where nt.booking_id = p_booking_id and nt.round_id is null) then
    raise exception 'rt_unsent_notes';
  end if;
  a := private.rt_albums(p_booking_id);
  if a > 0 then
    if char_length(nm) not between 1 and 40 or char_length(ph) not between 9 and 11 or char_length(ad) not between 5 and 200 then
      raise exception 'rt_need_ship';
    end if;
    insert into private.retouch_ship (booking_id, name, phone, addr) values (p_booking_id, nm, ph, ad)
      on conflict (booking_id) do update set name = excluded.name, phone = excluded.phone, addr = excluded.addr, created_at = now();
  end if;
  update private.retouch set status = 'approved', approved_at = now(), updated_at = now() where booking_id = p_booking_id;
  perform private.otb_push(private.select_tag(p_booking_id) || '✅ 보정 최종 승인',
    private.select_who(p_booking_id) || case when a > 0 then ' · 앨범 ' || a || '권 받는 곳 받음' else '' end, '/admin#select', null);
  return jsonb_build_object('ok', true, 'delete_at', now() + interval '14 days');
end $$;

-- ===== 엣지 함수 (select-photos) 가 쓰는 것 — service_role 만 =====

-- 보정본 목록·썸네일 — 보낸 뒤(sent·approved·shipped)에만. 경로는 신부가 아니라 예약에서 꺼낸다
create or replace function public.svc_rt_ctx(p_booking_id uuid, p_from int default null, p_n int default null, p_idx int[] default null)
returns jsonb language plpgsql stable security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare x jsonb := private.select_ctx(p_booking_id); r private.retouch; f private.retouch_files; part text[]; d text;
begin
  if x->>'state' <> 'done' then return jsonb_build_object('ok', false, 'state', x->>'state'); end if;
  select * into r from private.retouch where booking_id = p_booking_id;
  if r.booking_id is null or r.status not in ('sent', 'approved', 'shipped') then return jsonb_build_object('ok', false, 'state', 'not_sent'); end if;
  select * into f from private.retouch_files where booking_id = p_booking_id;
  d := private.retouch_dest(p_booking_id);
  if p_from is not null then
    part := f.files[greatest(p_from, 0) + 1 : greatest(p_from, 0) + least(greatest(coalesce(p_n, 24), 1), 2000)];
  elsif p_idx is not null then
    part := array(select f.files[i + 1] from unnest(p_idx[1:25]) with ordinality as u(i, o) order by o);
  end if;
  return jsonb_build_object('ok', true, 'token', private.dbx_token(), 'dir', d || '/보정본',
    'ver', coalesce(floor(extract(epoch from f.updated_at))::bigint, 0)::text, 'n', coalesce(cardinality(f.files), 0), 'paths', to_jsonb(part));
end $$;

-- 추가 사진 복사 시작 — 한 번에 하나만 (돌고 있으면 10분 기다림)
create or replace function public.svc_rt_add_start(p_round bigint)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare rd private.retouch_rounds; l public.dropbox_links; d text; st public.select_state;
begin
  select * into rd from private.retouch_rounds where id = p_round and kind = 'add' for update;
  if rd.id is null or rd.status = 'cancel' then return jsonb_build_object('ok', false, 'why', 'none'); end if;
  if rd.copy_status = 'done' then return jsonb_build_object('ok', false, 'why', 'done'); end if;
  if rd.copy_status = 'running' and rd.copy_running_since > now() - interval '10 minutes' then return jsonb_build_object('ok', false, 'why', 'running'); end if;
  select * into l from public.dropbox_links where booking_id = rd.booking_id order by created_at desc limit 1;
  if l.path is null or l.path not like '/온더브라이드 백업/%' then
    update private.retouch_rounds set copy_status = 'failed', copy_err = 'no_folder' where id = p_round;
    return jsonb_build_object('ok', false, 'why', 'no_folder');
  end if;
  begin d := private.retouch_dest(rd.booking_id);
  exception when others then
    update private.retouch_rounds set copy_status = 'failed', copy_err = 'no_dest' where id = p_round;
    return jsonb_build_object('ok', false, 'why', 'no_dest');
  end;
  select * into st from public.select_state where booking_id = rd.booking_id;
  update private.retouch_rounds set copy_status = 'running', copy_attempts = copy_attempts + 1, copy_running_since = now() where id = p_round;
  return jsonb_build_object('ok', true, 'booking_id', rd.booking_id, 'root', l.path, 'token', private.dbx_token(),
    'dest', d || '/추가' || rd.seq, 'seq', rd.seq, 'files', to_jsonb(rd.files), 'swap_out', to_jsonb(rd.swap_out),
    'album_mode', rd.album_mode, 'cost', rd.cost, 'n', rd.n, 'demo', coalesce(st.demo, false),
    'created_at', to_char(rd.created_at at time zone 'Asia/Seoul', 'YYYY-MM-DD HH24:MI'));
end $$;

create or replace function public.svc_rt_add_done(p_round bigint, p_ok boolean, p_dest text, p_missing text[], p_err text)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare rd private.retouch_rounds;
begin
  select * into rd from private.retouch_rounds where id = p_round and kind = 'add';
  if rd.id is null then return jsonb_build_object('ok', false); end if;
  if p_ok then
    if p_dest is null or p_dest !~ '^/(__연동시험__/)?[0-9]{4} 자동셀렉/[^/]+/추가[0-9]+$' then raise exception 'bad_dest'; end if;
    update private.retouch_rounds set copy_status = 'done', copy_dest = p_dest, copy_missing = coalesce(p_missing, '{}'),
      copy_err = null, copy_running_since = null where id = p_round;
  else
    -- 다시 할 수 있으면 queued 로 두고 10분마다 도는 재시도가 다시 부른다
    update private.retouch_rounds set copy_status = case when copy_attempts >= 3 then 'failed' else 'queued' end,
      copy_err = left(coalesce(p_err, 'fail'), 200), copy_running_since = null where id = p_round;
    if rd.copy_attempts >= 3 then
      perform private.otb_push(private.select_tag(rd.booking_id) || '⚠ 추가 사진 복사 안 됨',
        private.select_who(rd.booking_id) || ' · 추가 ' || rd.seq || ' · 관리자 「수정 요청」에서 「다시 복사」', '/admin#select', null);
    end if;
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- 엣지 함수 부르기 (select_job_fire 와 같은 길, 몸에 round 를 더한다)
create or replace function private.rt_add_fire(p_round bigint)
returns bigint language plpgsql security definer set search_path to 'private', 'public', 'extensions', 'pg_temp' as $$
declare sec text; url text; req bigint; b uuid;
begin
  select booking_id into b from private.retouch_rounds where id = p_round;
  select val into sec from private.solapi where key = 'push_secret';
  select val into url from private.solapi where key = 'push_url';
  if sec is null or url is null or b is null then return null; end if;
  url := regexp_replace(url, '/otb-push.*$', '/select-photos') || '?job=1';
  select net.http_post(url := url, body := jsonb_build_object('b', b, 'round', p_round),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-select-secret', sec),
    timeout_milliseconds := 30000) into req;
  return req;
exception when others then return null;
end $$;

-- 10분마다 — 걸려 있는 추가 복사를 다시 부른다 (3번 안 되면 failed + 알림)
create or replace function private.rt_add_retry()
returns int language plpgsql security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare rd record; n int := 0;
begin
  for rd in select id, booking_id, seq, copy_attempts from private.retouch_rounds
             where kind = 'add' and status <> 'cancel'
               and ((copy_status = 'queued' and created_at < now() - interval '3 minutes')
                 or (copy_status = 'running' and copy_running_since < now() - interval '10 minutes'))
  loop
    if rd.copy_attempts >= 3 then
      update private.retouch_rounds set copy_status = 'failed', copy_running_since = null, copy_err = coalesce(copy_err, 'timeout') where id = rd.id;
      perform private.otb_push(private.select_tag(rd.booking_id) || '⚠ 추가 사진 복사 안 됨',
        private.select_who(rd.booking_id) || ' · 추가 ' || rd.seq || ' · 관리자 「수정 요청」에서 「다시 복사」', '/admin#select', null);
    else
      perform private.rt_add_fire(rd.id);
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;

-- 알림톡 — 템플릿이 들어와 있고 시험용 예약이 아닐 때만 (H 보정완료 · I 수정완료)
create or replace function private.rt_alimtalk(p_booking_id uuid, p_tpl text)
returns boolean language plpgsql security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare b public.bookings;
begin
  if p_tpl not in ('H', 'I') then return false; end if;
  if not exists (select 1 from private.solapi where key = 'tpl_' || p_tpl) then return false; end if;
  if coalesce((select s.demo from public.select_state s where s.booking_id = p_booking_id), true) then return false; end if;
  select * into b from public.bookings where id = p_booking_id;
  if b.id is null or coalesce(b.contractor_phone, '') = '' then return false; end if;
  perform private.alimtalk_dispatch(b.id, p_tpl, b.contractor_phone,
    jsonb_build_object('#{고객명}', coalesce(b.contractor_name, ''), '#{예약ID}', b.id::text));   -- 다른 알림톡(B·C·D·F)과 같은 이름
  -- ⚠ bookings.alimtalk_sent 는 안 건드린다 (예약 줄은 읽기만 — 보낸 기록은 alimtalk_outbox 에 남는다)
  return true;
exception when others then return false;
end $$;

-- 관리자가 건넨 보정본 이름 목록 검사 — 폴더 밖을 가리키지 못하게
create or replace function private.rt_names(p_files jsonb)
returns text[] language plpgsql immutable as $$
declare out text[];
begin
  if p_files is null or jsonb_typeof(p_files) <> 'array' then raise exception 'rt_bad_names'; end if;
  out := array(select x from jsonb_array_elements_text(p_files) x);
  if cardinality(out) = 0 then raise exception '보정본 폴더에 사진이 없습니다'; end if;
  if cardinality(out) > 2000 then raise exception 'rt_bad_names'; end if;
  if exists (select 1 from unnest(out) x where x is null or x = '' or x like '%/%' or x like '%\%' or x in ('.', '..')
              or x !~* '\.(jpe?g|png)$') then
    raise exception '사진(JPG·PNG)만 보낼 수 있습니다';
  end if;
  return out;
end $$;

-- ===== 관리자 =====

-- 신부에게 보내기 — 보정본 폴더 목록을 적고 sent. 처음 보낼 때만 알림톡 H
create or replace function public.admin_retouch_send(p_booking_id uuid, p_files jsonb)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare r private.retouch; fs text[] := private.rt_names(p_files); talk boolean := false;
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  select * into r from private.retouch where booking_id = p_booking_id for update;
  if r.booking_id is null or r.status not in ('wait', 'working', 'sent') then raise exception '보낼 수 없는 상태입니다'; end if;
  perform private.retouch_dest(p_booking_id);
  insert into private.retouch_files (booking_id, files, updated_at) values (p_booking_id, fs, clock_timestamp())
    on conflict (booking_id) do update set files = excluded.files, updated_at = clock_timestamp();   -- 썸네일 버전: 한 트랜잭션 안에서도 바뀌게
  update private.retouch set status = 'sent', sent_n = sent_n + 1, sent_at = now(), updated_at = now(),
    started_at = coalesce(started_at, now()) where booking_id = p_booking_id;
  if r.sent_n = 0 then talk := private.rt_alimtalk(p_booking_id, 'H'); end if;
  return jsonb_build_object('ok', true, 'n', cardinality(fs), 'first', r.sent_n = 0, 'alimtalk', talk);
end $$;

-- 수정 요청 목록 — 열린 것(들어온 차례) + 끝난 것(최근 100)
create or replace function public.admin_rt_rounds()
returns jsonb language plpgsql stable security definer set search_path to 'public', 'private', 'pg_temp' as $$
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  return coalesce((select jsonb_agg(x order by (x->>'closed')::boolean, case when not (x->>'closed')::boolean then x->>'created_at' end,
                                                  x->>'done_at' desc) from (
    select jsonb_build_object(
      'id', rd.id, 'booking_id', rd.booking_id, 'name', coalesce(nullif(b.bride_name, ''), b.contractor_name), 'day', b.wedding_date,
      'seq', rd.seq, 'kind', rd.kind, 'status', rd.status, 'n', rd.n, 'cost', rd.cost, 'album_mode', rd.album_mode,
      'files', to_jsonb(array(select regexp_replace(x, '^.*/', '') from unnest(rd.files) x)), 'swap_out', to_jsonb(rd.swap_out),
      'notes', coalesce((select jsonb_agg(jsonb_build_object('file', nt.file, 'body', nt.body) order by nt.id)
                          from private.retouch_notes nt where nt.round_id = rd.id), '[]'::jsonb),
      'created_at', rd.created_at, 'paid_at', rd.paid_at, 'started_at', rd.started_at, 'done_at', rd.done_at,
      'copy_status', rd.copy_status, 'copy_dest', rd.copy_dest, 'copy_err', rd.copy_err, 'copy_missing', to_jsonb(rd.copy_missing),
      'demo', coalesce(s.demo, false), 'closed', rd.status in ('done', 'cancel')) x
    from private.retouch_rounds rd
    join public.bookings b on b.id = rd.booking_id
    left join public.select_state s on s.booking_id = rd.booking_id
    where rd.status not in ('done', 'cancel') or rd.done_at > now() - interval '60 days') q), '[]'::jsonb);
end $$;

-- 추가 입금 확인 — 확인해야 「수정 시작」 (대표 3669 «입금 후 작업시작»)
create or replace function public.admin_rt_round_paid(p_id bigint, p_paid boolean)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  if p_paid then
    update private.retouch_rounds set status = 'wait', paid_at = now() where id = p_id and kind = 'add' and status = 'unpaid';
  else
    update private.retouch_rounds set status = 'unpaid', paid_at = null where id = p_id and kind = 'add' and status = 'wait';
  end if;
  if not found then raise exception '바꿀 수 없는 상태입니다'; end if;
  return jsonb_build_object('ok', true);
end $$;

-- 수정 시작 · 되돌리기 (대표 3669 «수정 시작 버튼 누르면 작업중으로 뜨게»)
create or replace function public.admin_rt_round_status(p_id bigint, p_status text)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  if p_status = 'working' then
    update private.retouch_rounds set status = 'working', started_at = coalesce(started_at, now()) where id = p_id and status = 'wait';
  elsif p_status = 'wait' then
    update private.retouch_rounds set status = 'wait' where id = p_id and status = 'working';
  else
    raise exception 'bad_status';
  end if;
  if not found then raise exception '바꿀 수 없는 상태입니다 (추가는 입금 확인 뒤에 시작)'; end if;
  return jsonb_build_object('ok', true);
end $$;

-- 수정 완료 — 보정본 폴더 목록을 다시 적고(고친 것·새로 더한 것) 끝. 알림톡 I
create or replace function public.admin_rt_round_done(p_id bigint, p_files jsonb)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare rd private.retouch_rounds; fs text[] := private.rt_names(p_files); talk boolean := false;
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  select * into rd from private.retouch_rounds where id = p_id for update;
  if rd.id is null or rd.status <> 'working' then raise exception '「수정 시작」을 누른 것만 끝낼 수 있습니다'; end if;
  update private.retouch_rounds set status = 'done', done_at = now() where id = p_id;
  insert into private.retouch_files (booking_id, files, updated_at) values (rd.booking_id, fs, clock_timestamp())
    on conflict (booking_id) do update set files = excluded.files, updated_at = clock_timestamp();
  -- 열린 것이 더 없을 때만 알림톡 (여러 건을 한꺼번에 끝내면 한 번만)
  if not exists (select 1 from private.retouch_rounds x where x.booking_id = rd.booking_id and x.status not in ('done', 'cancel')) then
    talk := private.rt_alimtalk(rd.booking_id, 'I');
  end if;
  return jsonb_build_object('ok', true, 'alimtalk', talk);
end $$;

-- 입금 전 추가 거두기 (관리자)
create or replace function public.admin_rt_round_cancel(p_id bigint)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  update private.retouch_rounds set status = 'cancel', done_at = now() where id = p_id and kind = 'add' and status = 'unpaid';
  if not found then raise exception '입금 전 추가만 거둘 수 있습니다'; end if;
  return jsonb_build_object('ok', true);
end $$;

-- 추가 사진 다시 복사
create or replace function public.admin_rt_round_recopy(p_id bigint)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  update private.retouch_rounds set copy_status = 'queued', copy_attempts = 0, copy_err = null, copy_running_since = null
   where id = p_id and kind = 'add' and status <> 'cancel';
  if not found then raise exception '추가 건이 아닙니다'; end if;
  perform private.rt_add_fire(p_id);
  return jsonb_build_object('ok', true);
end $$;

-- 추가 사진 받기 — 셀렉 폴더/추가N 공유 링크 (응답은 admin_retouch_link_res)
create or replace function public.admin_rt_round_link_req(p_id bigint)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare tok text; req bigint; d text;
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  select copy_dest into d from private.retouch_rounds where id = p_id and kind = 'add' and copy_status = 'done';
  if d is null or d !~ '^/(__연동시험__/)?[0-9]{4} 자동셀렉/[^/]+/추가[0-9]+$' then raise exception '추가 사진 복사가 아직 안 끝났습니다'; end if;
  tok := private.dbx_token();
  if tok is null then return jsonb_build_object('error', '드롭박스 연결이 준비되지 않았습니다.'); end if;
  select net.http_post(url := 'https://api.dropboxapi.com/2/sharing/create_shared_link_with_settings',
    body := jsonb_build_object('path', d, 'settings', jsonb_build_object('access', 'viewer', 'allow_download', true)),
    headers := jsonb_build_object('Authorization', 'Bearer ' || tok, 'Content-Type', 'application/json')) into req;
  return jsonb_build_object('req', req);
end $$;

-- 작업 목록 — 20261217f 그대로 + 보낸 보정본 수 · 열린 수정 요청 · 승인 · 앨범 받는 곳
create or replace function public.admin_retouch_list()
returns jsonb language plpgsql stable security definer set search_path to 'public', 'private', 'pg_temp' as $$
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  return coalesce((select jsonb_agg(x order by (x->>'done')::boolean, (x->>'key')::double precision, (x->>'end_at') desc nulls last) from (
    select jsonb_build_object(
      'id', r.booking_id, 'name', coalesce(nullif(b.bride_name, ''), b.contractor_name), 'day', b.wedding_date,
      'status', r.status, 'queued_at', r.queued_at, 'started_at', r.started_at, 'sent_n', r.sent_n, 'sent_at', r.sent_at,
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
      'ship', (select jsonb_build_object('name', sp.name, 'phone', sp.phone, 'addr', sp.addr) from private.retouch_ship sp where sp.booking_id = r.booking_id)) x
    from private.retouch r
    join public.bookings b on b.id = r.booking_id
    join public.select_state s on s.booking_id = r.booking_id
    left join private.select_opts o on o.booking_id = r.booking_id
    left join private.retouch_files f on f.booking_id = r.booking_id
    where b.status <> '취소') q), '[]'::jsonb);
end $$;

-- 10분마다 추가 복사 다시 부르기
do $$ begin
  if exists (select 1 from cron.job where jobname = 'otb-retouch-add-retry') then perform cron.unschedule('otb-retouch-add-retry'); end if;
end $$;
select cron.schedule('otb-retouch-add-retry', '*/10 * * * *', 'select private.rt_add_retry()');

-- ===== 권한 =====
do $$ declare f text; begin
  foreach f in array array['private.rt_albums(uuid)', 'private.rt_row(uuid)', 'private.rt_public(uuid)', 'private.rt_add_fire(bigint)',
    'private.rt_add_retry()', 'private.rt_alimtalk(uuid,text)', 'private.rt_names(jsonb)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  -- 신부 (예약 링크로 들어온 사람 — 예약 id 가 열쇠)
  foreach f in array array['select_rt_note(uuid,text,text)', 'select_rt_revise(uuid)', 'select_rt_add(uuid,text[],text,text[])',
    'select_rt_add_cancel(uuid,int)', 'select_rt_approve(uuid,text,text,text)'] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to anon, authenticated', f);
  end loop;
  -- 엣지 함수
  foreach f in array array['svc_rt_ctx(uuid,int,int,int[])', 'svc_rt_add_start(bigint)', 'svc_rt_add_done(bigint,boolean,text,text[],text)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
  -- 관리자
  foreach f in array array['admin_retouch_send(uuid,jsonb)', 'admin_rt_rounds()', 'admin_rt_round_paid(bigint,boolean)',
    'admin_rt_round_status(bigint,text)', 'admin_rt_round_done(bigint,jsonb)', 'admin_rt_round_cancel(bigint)',
    'admin_rt_round_recopy(bigint)', 'admin_rt_round_link_req(bigint)', 'admin_retouch_list()'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
