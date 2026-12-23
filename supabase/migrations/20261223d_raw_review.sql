-- 예전 신부님(RAW 찾기 셀렉)도 보정본 확인 · 사진마다 수정 요청 · 최종 승인 (대표 2026-12-23 4083 «수정 요청 최종승인까지 넣어줘»)
--
-- 앞 이야기: 4046 «홈페이지 새로 만들기 전 신부들도 페이지로 보정파일 보여줄 수 있을까?» → 4048 «쓰는 알림톡으로는 아무래도 어렵겠지? /
--   그럼 내가 직접 링크를 줘야하는건 알 수 있게 구분을 좀 해줘» (예약 없는 줄 「직접 링크」 — 20261223a·b)
--
-- · 열쇠: private.raw_folders.rt_key (uuid) — 신부 주소 /retouch?r=<rt_key>. 예약 id 는 주지 않는다 (링크가 퍼져도 내 예약 확인은 안 열린다)
-- · 보정본 목록 · 수정 요청 · 수정 라운드 · 앨범 받는 곳은 웹 셀렉(2027)과 같은 표를 쓴다 — retouch_files·retouch_notes·retouch_rounds·
--   retouch_ship 의 booking_id 칸에 rt_key 가 들어간다 (네 표 다 FK 없음, 열쇠는 무작위 uuid 라 예약 id 와 안 겹친다)
-- · 상태는 private.retouch_raw: wait · working · sent(신부 확인 중) · approved(최종 승인) · done(화면 없이 따로 마무리)
-- · 관리자 쪽은 웹 셀렉 손잡이를 그대로 쓴다 — private.retouch_dest 가 rt_key 도 받아(그 폴더 지금 길) 보정본 올리기·세기·받기 링크가 같이 되고,
--   admin_retouch_send 가 rt_key 면 RAW 쪽으로 보낸다. 수정 요청 탭(admin_rt_rounds)에도 같이 뜬다
-- · 알림톡: 예약이 이어진 폴더만 — 보정완료(H) 처음 보낼 때 · 수정완료(I). 버튼은 내 예약 확인 → 「보정본 확인하기」(portal_raw_rt)
--   예약 없는 폴더(대표 4048 「직접 링크」)는 안 보낸다 — 대표가 링크를 카톡으로
-- · 승인 뒤 삭제 없음 (예전 신부님은 예전 방식대로) · 사진 추가·교체 없음 (대표 4083 은 수정 요청·최종 승인)
-- · 앨범: 대표가 보정본 올릴 때 「앨범 있음 · 없음」 을 고른다 (대표 4099 «당분간 보정파일 올릴때 앨범이 있는지 없는지를 내가 적을께 /
--   앨범이 있으면 주소 나오게 해주고 아니면 빼주고») — retouch_raw.album. 안 골랐으면 예약의 앨범 수(select_albums), 예약도 없으면 모름.
--   모르면 「신부에게 보내기」 를 막는다 (album_unset). 있음 → 최종 승인 때 받는 곳 필수 · 없음 → 받는 곳 칸 없음
-- ⚠ 예약(bookings)은 읽기만. 드롭박스는 읽기·보정본 올리기(관리자)·받기 링크만

alter table private.raw_folders add column if not exists rt_key uuid not null default gen_random_uuid();
create unique index if not exists raw_folders_rt_key on private.raw_folders (rt_key);

alter table private.retouch_raw drop constraint if exists retouch_raw_status_check;
alter table private.retouch_raw add constraint retouch_raw_status_check check (status in ('wait', 'working', 'sent', 'approved', 'done'));
alter table private.retouch_raw add column if not exists sent_n int not null default 0;
alter table private.retouch_raw add column if not exists sent_at timestamptz;
alter table private.retouch_raw add column if not exists approved_at timestamptz;
alter table private.retouch_raw add column if not exists album boolean;   -- 대표가 고른 앨범 있음·없음 (null = 아직 안 고름)

-- 열쇠 → 폴더 (줄로 쓰는 폴더만 — 사라졌거나 시험·웹셀렉이면 닫힘)
create or replace function private.rr_folder(p_key uuid)
returns private.raw_folders language plpgsql stable security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare f private.raw_folders;
begin
  select * into f from private.raw_folders where rt_key = p_key;
  if f.dbx_id is null or not private.raw_folder_ok(f.dbx_id) then raise exception 'rt_closed'; end if;
  return f;
end $$;

-- 앨범 몇 권 — 대표가 고른 것(있음 = 예약 권수와 1 중 큰 것 · 없음 = 0) → 안 골랐으면 예약의 권수 → 예약도 없으면 모름(null)
create or replace function private.rr_albums(p_key uuid)
returns int language sql stable security definer set search_path to 'public', 'private', 'pg_temp' as $$
  select case when r.album is true then greatest(1, coalesce(case when f.booking_id is not null then private.select_albums(f.booking_id) end, 0))
              when r.album is false then 0
              when f.booking_id is not null then private.select_albums(f.booking_id) end
    from private.raw_folders f left join private.retouch_raw r on r.dbx_id = f.dbx_id where f.rt_key = p_key
$$;

-- 알림 제목에 붙일 이름 — 예약의 신부, 없으면 폴더 이름
create or replace function private.rr_who(p_key uuid)
returns text language sql stable security definer set search_path to 'public', 'private', 'pg_temp' as $$
  select coalesce(nullif(btrim(b.bride_name), ''), nullif(b.contractor_name, ''), private.raw_folder_name(f.name)) || ' · RAW 찾기'
    from private.raw_folders f left join public.bookings b on b.id = f.booking_id where f.rt_key = p_key
$$;

-- 셀렉 폴더 — 웹 셀렉은 예약에서, RAW 찾기 셀렉은 열쇠(rt_key)로 그 폴더 지금 길 (20261217f + 20261223d)
create or replace function private.retouch_dest(p_booking_id uuid)
returns text language plpgsql stable security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare d text;
begin
  select s.copy_dest into d from public.select_state s join private.retouch r on r.booking_id = s.booking_id
   where s.booking_id = p_booking_id;
  if d is null then
    select f.path into d from private.raw_folders f where f.rt_key = p_booking_id and private.raw_folder_ok(f.dbx_id);
  end if;
  if d is null or d !~ '^/(__연동시험__/)?[0-9]{4} 자동셀렉/[^/]+$' then raise exception '셀렉 폴더가 아직 없습니다 (복사가 끝나면 생겨요)'; end if;
  return d;
end $$;

-- 알림톡 H·I — RAW 찾기 열쇠면 이어진 예약으로 (예약이 없으면 안 보냄). 취소된 예약엔 안 보냄 (20261218a + 20261223d)
create or replace function private.rt_alimtalk(p_booking_id uuid, p_tpl text)
returns boolean language plpgsql security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare b public.bookings; bk uuid; rawk boolean;
begin
  if p_tpl not in ('H', 'I') then return false; end if;
  if not exists (select 1 from private.solapi where key = 'tpl_' || p_tpl) then return false; end if;
  select true, f.booking_id into rawk, bk from private.raw_folders f where f.rt_key = p_booking_id;
  if coalesce(rawk, false) then
    if bk is null then return false; end if;                   -- 예약 없는 폴더 — 대표가 링크를 직접 (대표 4048)
  else
    bk := p_booking_id;
    if coalesce((select s.demo from public.select_state s where s.booking_id = bk), true) then return false; end if;
  end if;
  select * into b from public.bookings where id = bk;
  if b.id is null or b.status = '취소' or coalesce(b.contractor_phone, '') = '' then return false; end if;
  perform private.alimtalk_dispatch(b.id, p_tpl, b.contractor_phone,
    jsonb_build_object('#{고객명}', coalesce(b.contractor_name, ''), '#{예약ID}', b.id::text));   -- 다른 알림톡(B·C·D·F)과 같은 이름
  -- ⚠ bookings.alimtalk_sent 는 안 건드린다 (예약 줄은 읽기만 — 보낸 기록은 alimtalk_outbox 에 남는다)
  return true;
exception when others then return false;
end $$;

-- 신부 화면에 줄 것 — 웹 셀렉의 rt_public 과 같은 모양 (raw: true · 삭제일 없음 · 추가 없음)
create or replace function private.rr_public(p_key uuid)
returns jsonb language plpgsql stable security definer set search_path to 'public', 'private', 'pg_temp' as $$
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
end $$;

-- ===== 신부 (열쇠가 있는 사람) =====

create or replace function public.raw_rt_info(p_token uuid)
returns jsonb language plpgsql stable security definer set search_path to 'public', 'private', 'pg_temp' as $$
begin
  return jsonb_build_object('raw', true, 'rt', private.rr_public(p_token));
exception when others then
  if sqlerrm = 'rt_closed' then return null; end if;
  raise;
end $$;

-- 신부 쪽이 다 쓰는 문 — 보낸 상태(sent)에서만 고칠 수 있다
create or replace function private.rr_sent(p_key uuid)
returns private.raw_folders language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare f private.raw_folders := private.rr_folder(p_key); st text;
begin
  select status into st from private.retouch_raw where dbx_id = f.dbx_id for update;
  if coalesce(st, 'wait') <> 'sent' then raise exception 'rt_not_sent'; end if;
  return f;
end $$;

create or replace function public.raw_rt_note(p_token uuid, p_file text, p_body text)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare f private.raw_folders := private.rr_sent(p_token); t text := btrim(coalesce(p_body, ''));
begin
  if not exists (select 1 from private.retouch_files x where x.booking_id = p_token and p_file = any (x.files)) then
    raise exception 'rt_bad_file';
  end if;
  if char_length(t) > 500 then raise exception 'rt_too_long'; end if;
  if t = '' then
    delete from private.retouch_notes where booking_id = p_token and file = p_file and round_id is null;
  else
    insert into private.retouch_notes (booking_id, file, body) values (p_token, p_file, t)
      on conflict (booking_id, file) where round_id is null do update set body = excluded.body, updated_at = now();
  end if;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.raw_rt_revise(p_token uuid)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare f private.raw_folders := private.rr_sent(p_token); n int; s int; rid bigint;
begin
  select count(*) into n from private.retouch_notes where booking_id = p_token and round_id is null;
  if n = 0 then raise exception 'rt_no_notes'; end if;
  select coalesce(max(seq), 0) + 1 into s from private.retouch_rounds where booking_id = p_token;
  insert into private.retouch_rounds (booking_id, seq, kind, status, n, files)
    values (p_token, s, 'revise', 'wait', n,
            array(select file from private.retouch_notes where booking_id = p_token and round_id is null order by id))
    returning id into rid;
  update private.retouch_notes set round_id = rid, updated_at = now() where booking_id = p_token and round_id is null;
  perform private.otb_push('✏️ 보정 수정 요청', private.rr_who(p_token) || ' · ' || n || '장', '/admin#select', null);
  return jsonb_build_object('ok', true, 'seq', s, 'n', n);
end $$;

-- 최종 승인 — 열린 수정이 없고 적어 두고 안 보낸 요청도 없을 때. 앨범: 아는 권수가 있으면 받는 곳 필수, 모르면 적었을 때만 검사·저장
create or replace function public.raw_rt_approve(p_token uuid, p_name text, p_phone text, p_addr text)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare f private.raw_folders := private.rr_sent(p_token); a int := private.rr_albums(p_token); nm text := btrim(coalesce(p_name, ''));
  ph text := regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g'); ad text := btrim(coalesce(p_addr, '')); want boolean;
begin
  if exists (select 1 from private.retouch_rounds rd where rd.booking_id = p_token and rd.status not in ('done', 'cancel')) then
    raise exception 'rt_open_rounds';
  end if;
  if exists (select 1 from private.retouch_notes nt where nt.booking_id = p_token and nt.round_id is null) then
    raise exception 'rt_unsent_notes';
  end if;
  want := coalesce(a, 0) > 0 or (a is null and (nm <> '' or ph <> '' or ad <> ''));
  if want then
    if char_length(nm) not between 1 and 40 or char_length(ph) not between 9 and 11 or char_length(ad) not between 5 and 200 then
      raise exception 'rt_need_ship';
    end if;
    insert into private.retouch_ship (booking_id, name, phone, addr) values (p_token, nm, ph, ad)
      on conflict (booking_id) do update set name = excluded.name, phone = excluded.phone, addr = excluded.addr, created_at = now();
  end if;
  update private.retouch_raw set status = 'approved', approved_at = now(), updated_at = now() where dbx_id = f.dbx_id;
  perform private.otb_push('✅ 보정 최종 승인', private.rr_who(p_token) || case when want then ' · 앨범 받는 곳 받음' else '' end, '/admin#select', null);
  return jsonb_build_object('ok', true);
end $$;

-- 내 예약 확인 — 이 예약에 이어진 RAW 찾기 셀렉 보정본이 도착했으면 그 열쇠 (가장 최근 보낸 것)
create or replace function public.portal_raw_rt(p_booking_id uuid)
returns jsonb language sql stable security definer set search_path to 'public', 'private', 'pg_temp' as $$
  select jsonb_build_object('key', f.rt_key, 'status', r.status)
    from private.raw_folders f join private.retouch_raw r on r.dbx_id = f.dbx_id
   where f.booking_id = p_booking_id and r.status in ('sent', 'approved') and private.raw_folder_ok(f.dbx_id)
   order by r.sent_at desc nulls last limit 1
$$;

-- ===== 엣지 함수 (select-photos) — service_role 만 =====
-- 보정본 목록·썸네일 — 보낸 뒤(sent·approved)에만. 길은 열쇠에서 꺼낸다 (svc_rt_ctx 와 같은 모양)
create or replace function public.svc_rr_ctx(p_token uuid, p_from int default null, p_n int default null, p_idx int[] default null)
returns jsonb language plpgsql stable security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare f private.raw_folders; st text; fl private.retouch_files; part text[];
begin
  select * into f from private.raw_folders where rt_key = p_token;
  if f.dbx_id is null or not private.raw_folder_ok(f.dbx_id) then return jsonb_build_object('ok', false, 'state', 'none'); end if;
  select status into st from private.retouch_raw where dbx_id = f.dbx_id;
  if coalesce(st, 'wait') not in ('sent', 'approved') then return jsonb_build_object('ok', false, 'state', 'not_sent'); end if;
  select * into fl from private.retouch_files where booking_id = p_token;
  if p_from is not null then
    part := fl.files[greatest(p_from, 0) + 1 : greatest(p_from, 0) + least(greatest(coalesce(p_n, 24), 1), 2000)];
  elsif p_idx is not null then
    part := array(select fl.files[i + 1] from unnest(p_idx[1:25]) with ordinality as u(i, o) order by o);
  end if;
  return jsonb_build_object('ok', true, 'token', private.dbx_token(), 'dir', f.path || '/보정본',
    'ver', coalesce(floor(extract(epoch from fl.updated_at))::bigint, 0)::text, 'n', coalesce(cardinality(fl.files), 0), 'paths', to_jsonb(part));
end $$;

-- ===== 관리자 =====

-- 신부에게 보내기 — 웹 셀렉(예약 id)과 RAW 찾기(열쇠) 둘 다. 처음 보낼 때만 알림톡 H (RAW 는 예약이 있을 때만)
create or replace function public.admin_retouch_send(p_booking_id uuid, p_files jsonb)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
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
    if rr.sent_n = 0 then talk := private.rt_alimtalk(p_booking_id, 'H'); end if;
    return jsonb_build_object('ok', true, 'n', cardinality(fs), 'first', rr.sent_n = 0, 'alimtalk', talk, 'raw', true, 'manual', f.booking_id is null);
  end if;
  if r.status not in ('wait', 'working', 'sent') then raise exception '보낼 수 없는 상태입니다'; end if;
  perform private.retouch_dest(p_booking_id);
  insert into private.retouch_files (booking_id, files, updated_at) values (p_booking_id, fs, clock_timestamp())
    on conflict (booking_id) do update set files = excluded.files, updated_at = clock_timestamp();   -- 썸네일 버전: 한 트랜잭션 안에서도 바뀌게
  update private.retouch set status = 'sent', sent_n = sent_n + 1, sent_at = now(), updated_at = now(),
    started_at = coalesce(started_at, now()) where booking_id = p_booking_id;
  if r.sent_n = 0 then talk := private.rt_alimtalk(p_booking_id, 'H'); end if;
  return jsonb_build_object('ok', true, 'n', cardinality(fs), 'first', r.sent_n = 0, 'alimtalk', talk);
end $$;

-- 앨범 있음 · 없음 (대표 4099) — 승인 전(기다림·작업 중·보냄)에만. null 이면 다시 「안 고름」
create or replace function public.admin_retouch_raw_album(p_id text, p_album boolean)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare st text;
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  if not private.raw_folder_ok(p_id) then raise exception 'no_folder'; end if;
  select status into st from private.retouch_raw where dbx_id = p_id;
  if st in ('approved', 'done') then raise exception 'album_locked'; end if;
  insert into private.retouch_raw (dbx_id, album, updated_at) values (p_id, p_album, now())
  on conflict (dbx_id) do update set album = excluded.album, updated_at = now();
  return jsonb_build_object('ok', true, 'album', p_album);
end $$;

-- 작업 시작 · 멈춤 · 작업 끝 · 되돌리기 — 보정본을 보낸 줄(sent·approved)은 여기서 안 바꾼다 (20261223b + d)
create or replace function public.admin_retouch_raw_status(p_id text, p_status text)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare st text;
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  if p_status is null or p_status not in ('wait', 'working', 'done') then raise exception 'bad_status'; end if;
  if not private.raw_folder_ok(p_id) then raise exception 'no_folder'; end if;
  select status into st from private.retouch_raw where dbx_id = p_id;
  if st in ('sent', 'approved') then raise exception 'sent_locked'; end if;
  insert into private.retouch_raw (dbx_id, status, started_at, done_at, updated_at)
  values (p_id, p_status, case when p_status = 'working' then now() end, case when p_status = 'done' then now() end, now())
  on conflict (dbx_id) do update set
    status = excluded.status,
    started_at = case when excluded.status = 'working' then coalesce(private.retouch_raw.started_at, now()) else private.retouch_raw.started_at end,
    done_at = case when excluded.status = 'done' then now() end,
    updated_at = now();
  return jsonb_build_object('ok', true, 'status', p_status);
end $$;

-- 목록 — 20261223c 그대로 + 열쇠 · 보낸 것 · 열린 수정 · 승인 · 받는 곳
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
      'album', r.album, 'album_auto', case when e.booking_id is not null then private.select_albums(e.booking_id) end) x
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

-- 수정 요청 목록 — 20261218a 그대로 + RAW 찾기 셀렉 (raw · 이름은 예약 또는 폴더)
create or replace function public.admin_rt_rounds()
returns jsonb language plpgsql stable security definer set search_path to 'public', 'private', 'pg_temp' as $$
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
      'demo', coalesce(s.demo, false), 'closed', rd.status in ('done', 'cancel')) x
    from private.retouch_rounds rd
    left join public.bookings b on b.id = rd.booking_id
    left join private.raw_folders rf on rf.rt_key = rd.booking_id
    left join public.bookings rb on rb.id = rf.booking_id
    left join public.select_state s on s.booking_id = rd.booking_id
    where (b.id is not null or rf.dbx_id is not null)
      and (rd.status not in ('done', 'cancel') or rd.done_at > now() - interval '60 days')) q), '[]'::jsonb);
end $$;

-- ===== 권한 =====
do $$ declare f text; begin
  foreach f in array array['private.rr_folder(uuid)', 'private.rr_albums(uuid)', 'private.rr_who(uuid)', 'private.rr_public(uuid)', 'private.rr_sent(uuid)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  -- 신부 (열쇠 · 예약 id 가 열쇠)
  foreach f in array array['raw_rt_info(uuid)', 'raw_rt_note(uuid,text,text)', 'raw_rt_revise(uuid)', 'raw_rt_approve(uuid,text,text,text)', 'portal_raw_rt(uuid)'] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to anon, authenticated', f);
  end loop;
  -- 엣지 함수
  execute 'revoke all on function public.svc_rr_ctx(uuid,int,int,int[]) from public, anon, authenticated';
  execute 'grant execute on function public.svc_rr_ctx(uuid,int,int,int[]) to service_role';
  -- 관리자
  foreach f in array array['admin_retouch_send(uuid,jsonb)', 'admin_retouch_raw_status(text,text)', 'admin_retouch_raw_list()', 'admin_rt_rounds()',
    'admin_retouch_raw_album(text,boolean)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
