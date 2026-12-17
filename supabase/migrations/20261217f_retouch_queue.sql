-- 보정 작업 1단계 — 관리자 작업 목록 (2026-12-17 대표 3616 · 3619)
--
-- «접수되면 순서대로 보정작업 탭에 작업 스케줄이 뜨는거지 순서대로 / 작업 할 순서가 되면 바로 다운로드 버튼으로 다운로드 하고
--  작업하고 보정파일 올리는것도 거기로» · «셀렉에 빠른작업 옵션 … 체크 하면 순서를 앞으로 자동으로»
--
-- private.retouch — 접수 하나 = 한 줄. 처음 접수한 때(queued_at)로 줄을 세운다 (수정 접수로 뒤로 밀리지 않게).
--   차례: 끝나지 않은 것 중 ⚡ 빠른 작업 먼저, 그다음 rank(대표가 ↑↓ 로 바꾼 자리, 없으면 queued_at 의 초) 순.
--   상태: wait(기다림) → working(작업 중) → sent(신부 확인 중) ⇄ revise(수정 요청) → approved(최종 승인) → shipped(앨범 발송) → deleted
--   1단계는 wait·working 만 손댄다. 보내기·승인·발송·삭제는 2·3단계.
-- 셀렉 파일 받기 — 그 셀렉 폴더의 공유 링크 (dl=1 이면 통째로 묶여 내려온다). 신부 원본 링크(bookings.download_link)는 안 건드린다.
-- 보정본 올리기 — 그 셀렉 폴더 안 「보정본」 으로만. 폴더는 예약에서 꺼낸다 (화면이 경로를 정하지 못한다).
--   같은 이름이면 덮어쓴다 (고친 사진을 다시 올릴 때).
-- ⚠ 예약(bookings)은 읽기만 한다.

create table if not exists private.retouch (
  booking_id  uuid primary key,
  queued_at   timestamptz not null default now(),   -- 처음 접수한 때
  rank        double precision,                     -- 대표가 옮긴 자리 (없으면 queued_at)
  status      text not null default 'wait' check (status in ('wait', 'working', 'sent', 'revise', 'approved', 'shipped', 'deleted')),
  started_at  timestamptz,
  sent_n      int not null default 0,
  sent_at     timestamptz,
  approved_at timestamptz,
  shipped_at  timestamptz,
  deleted_at  timestamptz,
  updated_at  timestamptz not null default now()
);

-- 이미 접수된 것도 줄에 넣는다 (처음 접수한 때는 모르니 지금 접수 때로)
insert into private.retouch (booking_id, queued_at)
  select s.booking_id, coalesce(s.submitted_at, s.updated_at) from public.select_state s
   where s.submit_n > 0 on conflict do nothing;

-- 접수 — 20261217e 그대로 + 처음 접수면 작업 줄에 넣는다
create or replace function public.select_submit(p_booking_id uuid)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare x jsonb := private.select_ctx(p_booking_id); st public.select_state; o private.select_opts; n int; extra int;
begin
  if x->>'state' <> 'open' then raise exception 'select_closed:%', x->>'state'; end if;
  select * into st from public.select_state where booking_id = p_booking_id for update;
  select * into o from private.select_opts where booking_id = p_booking_id;
  n := coalesce(cardinality(st.picks), 0);
  if n < 40 then raise exception 'select_too_few'; end if;
  if n > 400 then raise exception 'select_too_many'; end if;
  if st.strength is null then raise exception 'select_no_strength'; end if;
  update public.select_state set finals = picks, submitted_at = now(), updated_at = now(), submit_n = submit_n + 1,
    copy_status = 'queued', copy_attempts = 0, copy_started_at = null, copy_err = null
   where booking_id = p_booking_id;
  insert into private.retouch (booking_id, queued_at) values (p_booking_id, now()) on conflict do nothing;
  extra := greatest(n - 40, 0);
  perform private.otb_push(private.select_tag(p_booking_id) || case when st.submit_n >= 1 then '✏️ 셀렉 수정 접수' else '💗 셀렉 접수' end,
    private.select_who(p_booking_id) || ' · ' || n || '장' || case when extra > 0 then ' (추가 ' || extra || '장)' else '' end
      || ' · 보정 ' || st.strength
      || case when coalesce(o.fast, false) then ' · ⚡ 빠른 작업' else '' end
      || case when coalesce(o.albums_add, 0) > 0 then ' · 앨범 +' || o.albums_add || '권' else '' end, '/admin#select', null);
  perform private.select_job_fire(p_booking_id);
  return jsonb_build_object('ok', true, 'n', n);
end $$;

-- 줄 세우는 열쇠 — ⚡ 먼저, 그다음 rank
create or replace function private.retouch_key(p_fast boolean, p_rank double precision, p_queued timestamptz)
returns double precision language sql immutable as $$
  select (case when coalesce(p_fast, false) then 0 else 1e12 end) + coalesce(p_rank, extract(epoch from p_queued))
$$;

-- 작업 목록 — 끝나지 않은 것(차례대로) + 끝난 것 (최근 것부터)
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
      'end_at', coalesce(r.deleted_at, r.shipped_at, r.approved_at)) x
    from private.retouch r
    join public.bookings b on b.id = r.booking_id
    join public.select_state s on s.booking_id = r.booking_id
    left join private.select_opts o on o.booking_id = r.booking_id
    where b.status <> '취소') q), '[]'::jsonb);
end $$;

-- ↑↓ — 끝나지 않은 것끼리 옆 줄과 자리를 바꾼다 (⚡ 와 아닌 것 사이는 못 넘는다 — 빠른 작업은 늘 앞)
create or replace function public.admin_retouch_move(p_booking_id uuid, p_dir int)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare me record; nb record;
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  if p_dir not in (-1, 1) then raise exception 'bad_dir'; end if;
  select r.booking_id, coalesce(o.fast, false) fast, coalesce(r.rank, extract(epoch from r.queued_at)) rk,
         private.retouch_key(o.fast, r.rank, r.queued_at) k
    into me from private.retouch r left join private.select_opts o on o.booking_id = r.booking_id
   where r.booking_id = p_booking_id and r.status not in ('approved', 'shipped', 'deleted');
  if me.booking_id is null then raise exception '움직일 작업이 없습니다'; end if;
  select r.booking_id, coalesce(r.rank, extract(epoch from r.queued_at)) rk, private.retouch_key(o.fast, r.rank, r.queued_at) k
    into nb from private.retouch r left join private.select_opts o on o.booking_id = r.booking_id
    join public.bookings b on b.id = r.booking_id
   where r.status not in ('approved', 'shipped', 'deleted') and b.status <> '취소'
     and coalesce(o.fast, false) = me.fast
     and case when p_dir < 0 then private.retouch_key(o.fast, r.rank, r.queued_at) < me.k else private.retouch_key(o.fast, r.rank, r.queued_at) > me.k end
   order by case when p_dir < 0 then -private.retouch_key(o.fast, r.rank, r.queued_at) else private.retouch_key(o.fast, r.rank, r.queued_at) end
   limit 1;
  if nb.booking_id is null then return jsonb_build_object('ok', false, 'edge', true); end if;
  update private.retouch set rank = nb.rk, updated_at = now() where booking_id = me.booking_id;
  update private.retouch set rank = me.rk, updated_at = now() where booking_id = nb.booking_id;
  return jsonb_build_object('ok', true);
end $$;

-- 작업 시작 · 되돌리기 (1단계는 wait ⇄ working 만)
create or replace function public.admin_retouch_status(p_booking_id uuid, p_status text)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  if p_status not in ('wait', 'working') then raise exception 'bad_status'; end if;
  update private.retouch set status = p_status, updated_at = now(),
    started_at = case when p_status = 'working' then coalesce(started_at, now()) else started_at end
   where booking_id = p_booking_id and status in ('wait', 'working');
  if not found then raise exception '바꿀 수 없는 상태입니다'; end if;
  return jsonb_build_object('ok', true);
end $$;

-- ⚡ 빠른 작업 입금 확인
create or replace function public.admin_retouch_fast_paid(p_booking_id uuid, p_paid boolean)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  update private.select_opts set fast_paid_at = case when p_paid then coalesce(fast_paid_at, now()) end, updated_at = now()
   where booking_id = p_booking_id and fast;
  if not found then raise exception '빠른 작업을 신청한 접수가 아닙니다'; end if;
  return jsonb_build_object('ok', true);
end $$;

-- 그 접수의 셀렉 폴더 (자동셀렉 바로 아래 것만) — 화면이 경로를 정하지 못하게 예약에서 꺼낸다
create or replace function private.retouch_dest(p_booking_id uuid)
returns text language plpgsql stable security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare d text;
begin
  select s.copy_dest into d from public.select_state s join private.retouch r on r.booking_id = s.booking_id
   where s.booking_id = p_booking_id;
  if d is null or d !~ '^/(__연동시험__/)?[0-9]{4} 자동셀렉/[^/]+$' then raise exception '셀렉 폴더가 아직 없습니다 (복사가 끝나면 생겨요)'; end if;
  return d;
end $$;

-- 셀렉 파일 받기 — 셀렉 폴더 공유 링크 요청 (응답은 admin_retouch_link_res)
create or replace function public.admin_retouch_link_req(p_booking_id uuid)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare tok text; req bigint;
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  tok := private.dbx_token();
  if tok is null then return jsonb_build_object('error', '드롭박스 연결이 준비되지 않았습니다.'); end if;
  select net.http_post(url := 'https://api.dropboxapi.com/2/sharing/create_shared_link_with_settings',
    body := jsonb_build_object('path', private.retouch_dest(p_booking_id), 'settings', jsonb_build_object('access', 'viewer', 'allow_download', true)),
    headers := jsonb_build_object('Authorization', 'Bearer ' || tok, 'Content-Type', 'application/json')) into req;
  return jsonb_build_object('req', req);
end $$;

create or replace function public.admin_retouch_link_res(p_req bigint)
returns jsonb language plpgsql stable security definer set search_path to 'public', 'pg_temp' as $$
declare st int; body jsonb; link text;
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  select status_code, content::jsonb into st, body from net._http_response where id = p_req;
  if st is null then return jsonb_build_object('pending', true); end if;
  if st = 200 then link := body->>'url';
  elsif body::text like '%shared_link_already_exists%' then link := body #>> '{error,shared_link_already_exists,metadata,url}';
  end if;
  if link is null then return jsonb_build_object('error', coalesce(body->>'error_summary', st::text)); end if;
  return jsonb_build_object('url', link);
end $$;

-- 보정본 올리기 — 「셀렉 폴더/보정본/이름」 임시 링크 (한 번에 8장). 응답은 admin_dbx_up_res 를 같이 쓴다
create or replace function public.admin_retouch_up_req(p_booking_id uuid, p_names jsonb)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare tok text; n int; nm text; req bigint; dest text; out jsonb := '[]'::jsonb;
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  dest := private.retouch_dest(p_booking_id) || '/보정본';
  select count(*) into n from jsonb_array_elements_text(p_names);
  if n = 0 then raise exception '올릴 파일이 없습니다'; end if;
  if n > 8 then raise exception '한 번에 8장까지만 됩니다'; end if;
  tok := private.dbx_token();
  if tok is null then return jsonb_build_object('error', '드롭박스 연결이 준비되지 않았습니다.'); end if;
  for nm in select * from jsonb_array_elements_text(p_names) loop
    if nm is null or nm = '' or nm like '%/%' or nm like '%\%' or nm = '.' or nm = '..' then
      raise exception '파일 이름이 올바르지 않습니다: %', nm;
    end if;
    select net.http_post(url := 'https://api.dropboxapi.com/2/files/get_temporary_upload_link',
      body := jsonb_build_object('commit_info', jsonb_build_object('path', dest || '/' || nm, 'mode', 'overwrite', 'mute', true)),
      headers := jsonb_build_object('Authorization', 'Bearer ' || tok, 'Content-Type', 'application/json')) into req;
    out := out || jsonb_build_object('name', nm, 'req', req);
  end loop;
  return jsonb_build_object('reqs', out);
end $$;

-- 보정본 폴더 안 — 몇 장 올렸나 (응답은 admin_dbx_ls_res 를 같이 쓴다. 폴더가 없으면 missing)
create or replace function public.admin_retouch_ls_req(p_booking_id uuid)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare tok text; req bigint;
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  tok := private.dbx_token();
  if tok is null then return jsonb_build_object('error', '드롭박스 연결이 준비되지 않았습니다.'); end if;
  select net.http_post(url := 'https://api.dropboxapi.com/2/files/list_folder',
    body := jsonb_build_object('path', private.retouch_dest(p_booking_id) || '/보정본', 'limit', 2000),
    headers := jsonb_build_object('Authorization', 'Bearer ' || tok, 'Content-Type', 'application/json')) into req;
  return jsonb_build_object('req', req);
end $$;

revoke all on function private.retouch_key(boolean, double precision, timestamptz) from public, anon, authenticated;
revoke all on function private.retouch_dest(uuid) from public, anon, authenticated;
do $$ declare f text; begin
  foreach f in array array['admin_retouch_list()', 'admin_retouch_move(uuid,int)', 'admin_retouch_status(uuid,text)',
    'admin_retouch_fast_paid(uuid,boolean)', 'admin_retouch_link_req(uuid)', 'admin_retouch_link_res(bigint)',
    'admin_retouch_up_req(uuid,jsonb)', 'admin_retouch_ls_req(uuid)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
