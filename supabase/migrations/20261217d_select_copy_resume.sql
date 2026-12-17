-- 웹 셀렉 복사 — 오래 걸려도 끊기지 않고 같은 폴더에 이어서 (2026-12-17 대표 시험 접수에서 찾음, 3607·3608)
--
-- 그날 일: RAW 40장(약 2GB) 복사에 드롭박스가 2분 반을 썼다. 엣지 함수는 150초쯤에 끊긴다 —
--   사진은 다 들어갔는데 셀렉정보.txt 와 「끝」 을 못 적었고, 넣은 폴더(copy_dest)도 「끝」 에서야 적는 바람에
--   10분 재시도가 새 번호 폴더를 또 만들 뻔했다 (손으로 막음).
-- 고친 것:
--   · svc_select_job_dest — 넣을 폴더를 정하자마자 적는다 (재시도는 그 폴더를 맞춘다)
--   · svc_select_job_wait — 드롭박스 복사가 아직 돌면 그 일 번호를 적고 손을 놓는다.
--     기다림은 「시도」 로 세지 않는다. 10분마다 도는 재시도가 다시 와서 그 일이 끝났나 보고 마무리한다.
--     접수한 지 6시간이 넘도록 못 끝내면 failed + 대표 알림
--   · 그 일 번호는 private.select_jobs 에 둔다 — select_state 에 칸을 더하면(alter table) 표가 통째로 잠겨
--     그동안 신부가 고르는 것이 멈춘다. svc_select_job_start 는 그 번호도 넘기고, svc_select_job_done 은 끝나면 지운다
-- ⚠ 예약(bookings)은 읽기만 한다.

create table if not exists private.select_jobs (   -- 드롭박스 copy/move_batch 일 번호 (돌고 있을 때만)
  booking_id uuid primary key,
  job        text not null,          -- 'copy:<id>' · 'move:<id>'
  at         timestamptz not null default now()
);

create or replace function public.svc_select_job_start(p_booking_id uuid)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare st public.select_state; f private.select_files; b public.bookings; l public.dropbox_links; fin text[];
begin
  select * into st from public.select_state where booking_id = p_booking_id for update;
  if st.booking_id is null or st.submitted_at is null then return jsonb_build_object('ok', false, 'why', 'not_submitted'); end if;
  if st.copy_running_since > now() - interval '10 minutes' then return jsonb_build_object('ok', false, 'why', 'running'); end if;
  if st.copy_status = 'done' and st.copy_gen = st.submit_n then return jsonb_build_object('ok', false, 'why', 'done'); end if;
  select * into b from public.bookings where id = p_booking_id;
  select * into l from public.dropbox_links where booking_id = p_booking_id order by created_at desc limit 1;
  if l.path is null or l.path not like '/온더브라이드 백업/%' then
    update public.select_state set copy_status = 'failed', copy_err = 'no_folder' where booking_id = p_booking_id;
    return jsonb_build_object('ok', false, 'why', 'no_folder');
  end if;
  select * into f from private.select_files where booking_id = p_booking_id;
  fin := array(select p from unnest(st.finals) with ordinality u(p, o)
               order by coalesce(array_position(f.files, p), 2147483647), o);
  update public.select_state set copy_status = 'running', copy_attempts = copy_attempts + 1,
    copy_started_at = now(), copy_running_since = now()
   where booking_id = p_booking_id;
  return jsonb_build_object('ok', true, 'gen', st.submit_n, 'root', l.path, 'token', private.dbx_token(), 'picks', to_jsonb(fin),
    'dest', st.copy_dest, 'job', (select j.job from private.select_jobs j where j.booking_id = p_booking_id), 'wedding_date', b.wedding_date,
    'name', coalesce(nullif(btrim(b.bride_name), ''), nullif(btrim(b.contractor_name), ''), '신부님'),
    'strength', st.strength, 'memo', st.memo, 'submit_n', st.submit_n,
    'submitted_at', to_char(st.submitted_at at time zone 'Asia/Seoul', 'YYYY-MM-DD HH24:MI'),
    'year', to_char(now() at time zone 'Asia/Seoul', 'YYYY'), 'demo', st.demo);
end $$;

-- 넣을 폴더를 정하자마자 — 끊겨도 다음 번이 같은 폴더를 맞춘다
create or replace function public.svc_select_job_dest(p_booking_id uuid, p_gen int, p_dest text)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
begin
  if p_dest is null or p_dest !~ '^/(__연동시험__/)?[0-9]{4} 자동셀렉/[^/]+$' then raise exception 'select_bad_dest'; end if;
  update public.select_state set copy_dest = p_dest where booking_id = p_booking_id;
  return jsonb_build_object('ok', found);
end $$;

-- 드롭박스 복사가 아직 돈다 — 일 번호를 적고 손을 놓는다 (시도로 세지 않음). 재시도(10분마다)가 다시 와서 마무리한다
create or replace function public.svc_select_job_wait(p_booking_id uuid, p_gen int, p_job text)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare st public.select_state;
begin
  select * into st from public.select_state where booking_id = p_booking_id for update;
  if st.booking_id is null then return jsonb_build_object('ok', false); end if;
  if st.submitted_at is not null and st.submitted_at < now() - interval '6 hours' then
    update public.select_state set copy_status = 'failed', copy_running_since = null, copy_err = 'copy_too_long'
     where booking_id = p_booking_id;
    perform private.otb_push(private.select_tag(p_booking_id) || '⚠ 셀렉 복사 안 됨', private.select_who(p_booking_id) || ' · 6시간이 넘도록 복사가 안 끝났어요 (관리자 셀렉 탭)', '/admin#select', null);
    return jsonb_build_object('ok', true, 'failed', true);
  end if;
  insert into private.select_jobs (booking_id, job, at) values (p_booking_id, p_job, now())
    on conflict (booking_id) do update set job = excluded.job, at = now();
  update public.select_state set copy_status = 'queued', copy_running_since = null, copy_started_at = now(),
    copy_attempts = greatest(copy_attempts - 1, 0), copy_err = null
   where booking_id = p_booking_id;
  return jsonb_build_object('ok', true);
end $$;

-- 끝 — 다 됐으면 걸어 둔 일 번호를 지우는 것만 더했다 (나머지는 20261217a 그대로)
create or replace function public.svc_select_job_done(p_booking_id uuid, p_gen int, p_ok boolean, p_dest text,
  p_jpg int, p_raw int, p_moved int, p_missing text[], p_err text)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare st public.select_state; stale boolean;
begin
  select * into st from public.select_state where booking_id = p_booking_id for update;
  if st.booking_id is null then return jsonb_build_object('ok', false); end if;
  stale := st.submitted_at is not null and p_gen is distinct from st.submit_n;
  if p_ok then
    update public.select_state set copy_running_since = null, copy_dest = p_dest, copy_jpg = p_jpg, copy_raw = p_raw,
      copy_moved = p_moved, copy_missing = coalesce(p_missing, '{}'), copy_err = null, copy_at = now(), copy_gen = p_gen,
      copy_status = case when stale then 'queued' else 'done' end,
      copy_attempts = case when stale then 0 else copy_attempts end
     where booking_id = p_booking_id;
    delete from private.select_jobs where booking_id = p_booking_id;
    if not st.demo then   -- 시험용은 「최근에 복사한 것」에 안 남긴다
      insert into public.dropbox_copy_log (booking_id, dest, n_files, n_uploaded) values (p_booking_id, p_dest, coalesce(p_raw, 0), coalesce(p_jpg, 0));
    end if;
    if not stale and coalesce(cardinality(p_missing), 0) > 0 then
      perform private.otb_push(private.select_tag(p_booking_id) || '⚠ 셀렉 복사 — 못 찾은 파일', private.select_who(p_booking_id) || ' · ' || cardinality(p_missing)
        || '개를 못 찾았어요 (관리자 셀렉 탭)', '/admin#select', null);
    end if;
    if stale then perform private.select_job_fire(p_booking_id); end if;
  else
    update public.select_state set copy_running_since = null, copy_err = left(coalesce(p_err, '?'), 300),
      copy_status = case when stale then 'queued' when st.copy_attempts >= 3 then 'failed' else 'queued' end,
      copy_attempts = case when stale then 0 else copy_attempts end
     where booking_id = p_booking_id;
    if not stale and st.copy_attempts >= 3 then
      perform private.otb_push(private.select_tag(p_booking_id) || '⚠ 셀렉 복사 안 됨', private.select_who(p_booking_id) || ' · 관리자 셀렉 탭에서 「다시 복사」를 눌러 주세요', '/admin#select', null);
    end if;
  end if;
  return jsonb_build_object('ok', true, 'stale', stale);
end $$;

revoke all on function public.svc_select_job_dest(uuid, int, text) from public, anon, authenticated;
revoke all on function public.svc_select_job_wait(uuid, int, text) from public, anon, authenticated;
grant execute on function public.svc_select_job_dest(uuid, int, text) to service_role;
grant execute on function public.svc_select_job_wait(uuid, int, text) to service_role;
