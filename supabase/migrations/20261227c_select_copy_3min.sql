-- 웹 셀렉 복사 — 끝났는지 3분마다 확인 · 시작도 못 하면 알림 (2026-12-27 대표 4310)
-- 드롭박스 복사는 2분 반이면 끝나는데 확인이 10분마다라 「끝」 표시가 8분 반 뒤에 떴다.
-- 바꾸는 것 (표·권한·일정 수는 그대로)
--   cron otb-select-copy-retry   : 10분 → 3분
--   private.select_job_retry     : 복사 중인 것만 빨리 본다. 실패한 것은 예전처럼 10분쯤 쉬었다가 (세 번 안 되면 알림 — 그대로)
--                                  + 복사 서버가 20분 넘게 답이 없으면 한 번 알리고 계속 부른다 (예전엔 말없이 계속 부르기만 했다)
--   public.admin_select_recopy   : 「다시 복사」 를 누른 때부터 센다 (옛 접수 시각으로 세면 누르자마자 헛알림)
--   public.svc_select_job_start  : 원본 폴더를 못 찾아 멈출 때도 알림
--   public.svc_select_job_done · svc_select_job_wait : 알림 글의 탭 이름만 (셀렉 탭 → 「보정」 탭)
--   private.rt_add_retry         : 추가 사진도 20분 넘게 시작을 못 하면 한 번 알림 (간격 10분은 그대로)
-- 바탕: select_job_retry·admin_select_recopy = 20261217a · job_done·job_wait = 20261217d · job_start = 20261217e · rt_add_retry = 20261218a

create or replace function private.select_job_retry()
returns int language plpgsql security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare r record; n int := 0;
begin
  for r in select booking_id, copy_attempts, copy_status, copy_err, coalesce(copy_started_at, submitted_at) last_at from public.select_state
            where submitted_at is not null
              and ((copy_status = 'queued' and copy_started_at is null and submitted_at < now() - interval '3 minutes')
                -- 드롭박스가 복사하는 중(copy_err 없음) — 다음 차례에 바로 끝났나 본다
                or (copy_status = 'queued' and coalesce(copy_err, 'no_answer') = 'no_answer' and copy_started_at < now() - interval '1 minute')
                -- 실패한 것 — 예전처럼 10분쯤 쉬었다가 다시 (드롭박스가 잠깐 막힌 것에 세 번을 몰아 쓰지 않게)
                or (copy_status = 'queued' and copy_started_at < now() - interval '9 minutes')
                or (copy_status = 'running' and copy_running_since < now() - interval '10 minutes'))
  loop
    if r.copy_attempts >= 3 then
      update public.select_state set copy_status = 'failed', copy_running_since = null, copy_err = coalesce(copy_err, 'timeout')
       where booking_id = r.booking_id;
      perform private.otb_push(private.select_tag(r.booking_id) || '⚠ 셀렉 복사 안 됨', private.select_who(r.booking_id) || ' · 관리자 「보정」 탭에서 「다시 복사」를 눌러 주세요', '/admin#select', null);
    else
      -- 복사 서버가 답하면 copy_started_at 이 새로 적힌다. 20분 넘게 그대로면 답이 없는 것 — 한 번만 알리고 계속 부른다
      if r.copy_status = 'queued' and r.last_at < now() - interval '20 minutes' and r.copy_err is distinct from 'no_answer' then
        update public.select_state set copy_err = 'no_answer' where booking_id = r.booking_id;
        perform private.otb_push(private.select_tag(r.booking_id) || '⚠ 셀렉 복사가 시작되지 않음', private.select_who(r.booking_id) || ' · 20분 넘게 복사 서버가 답이 없어요. 3분마다 저절로 다시 해보고 있어요 (관리자 「보정」 탭)', '/admin#select', null);
      end if;
      perform private.select_job_fire(r.booking_id);
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;

create or replace function public.admin_select_recopy(p_booking_id uuid)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  update public.select_state set copy_status = 'queued', copy_attempts = 0, copy_started_at = now(),
    copy_running_since = null, copy_err = null, copy_gen = null
   where booking_id = p_booking_id and submitted_at is not null;
  if not found then raise exception '접수된 셀렉이 없습니다'; end if;
  perform private.select_job_fire(p_booking_id);
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.svc_select_job_start(p_booking_id uuid)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare st public.select_state; f private.select_files; b public.bookings; l public.dropbox_links; o private.select_opts; fin text[];
begin
  select * into st from public.select_state where booking_id = p_booking_id for update;
  if st.booking_id is null or st.submitted_at is null then return jsonb_build_object('ok', false, 'why', 'not_submitted'); end if;
  if st.copy_running_since > now() - interval '10 minutes' then return jsonb_build_object('ok', false, 'why', 'running'); end if;
  if st.copy_status = 'done' and st.copy_gen = st.submit_n then return jsonb_build_object('ok', false, 'why', 'done'); end if;
  select * into b from public.bookings where id = p_booking_id;
  select * into l from public.dropbox_links where booking_id = p_booking_id order by created_at desc limit 1;
  if l.path is null or l.path not like '/온더브라이드 백업/%' then
    update public.select_state set copy_status = 'failed', copy_err = 'no_folder' where booking_id = p_booking_id;
    perform private.otb_push(private.select_tag(p_booking_id) || '⚠ 셀렉 복사 안 됨', private.select_who(p_booking_id) || ' · 원본 폴더를 못 찾았어요 (관리자 「보정」 탭)', '/admin#select', null);
    return jsonb_build_object('ok', false, 'why', 'no_folder');
  end if;
  select * into f from private.select_files where booking_id = p_booking_id;
  select * into o from private.select_opts where booking_id = p_booking_id;
  fin := array(select p from unnest(st.finals) with ordinality u(p, o2)
               order by coalesce(array_position(f.files, p), 2147483647), o2);
  update public.select_state set copy_status = 'running', copy_attempts = copy_attempts + 1,
    copy_started_at = now(), copy_running_since = now()
   where booking_id = p_booking_id;
  return jsonb_build_object('ok', true, 'gen', st.submit_n, 'root', l.path, 'token', private.dbx_token(), 'picks', to_jsonb(fin),
    'dest', st.copy_dest, 'job', (select j.job from private.select_jobs j where j.booking_id = p_booking_id), 'wedding_date', b.wedding_date,
    'name', coalesce(nullif(btrim(b.bride_name), ''), nullif(btrim(b.contractor_name), ''), '신부님'),
    'strength', st.strength, 'memo', st.memo, 'submit_n', st.submit_n,
    'submitted_at', to_char(st.submitted_at at time zone 'Asia/Seoul', 'YYYY-MM-DD HH24:MI'),
    'year', to_char(now() at time zone 'Asia/Seoul', 'YYYY'), 'demo', st.demo,
    'fast', coalesce(o.fast, false), 'albums_add', coalesce(o.albums_add, 0), 'album_pages', coalesce(o.album_pages, true),
    'albums', private.select_albums(p_booking_id));
end $$;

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
        || '개를 못 찾았어요 (관리자 「보정」 탭)', '/admin#select', null);
    end if;
    if stale then perform private.select_job_fire(p_booking_id); end if;
  else
    update public.select_state set copy_running_since = null, copy_err = left(coalesce(p_err, '?'), 300),
      copy_status = case when stale then 'queued' when st.copy_attempts >= 3 then 'failed' else 'queued' end,
      copy_attempts = case when stale then 0 else copy_attempts end
     where booking_id = p_booking_id;
    if not stale and st.copy_attempts >= 3 then
      perform private.otb_push(private.select_tag(p_booking_id) || '⚠ 셀렉 복사 안 됨', private.select_who(p_booking_id) || ' · 관리자 「보정」 탭에서 「다시 복사」를 눌러 주세요', '/admin#select', null);
    end if;
  end if;
  return jsonb_build_object('ok', true, 'stale', stale);
end $$;

create or replace function public.svc_select_job_wait(p_booking_id uuid, p_gen int, p_job text)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare st public.select_state;
begin
  select * into st from public.select_state where booking_id = p_booking_id for update;
  if st.booking_id is null then return jsonb_build_object('ok', false); end if;
  if st.submitted_at is not null and st.submitted_at < now() - interval '6 hours' then
    update public.select_state set copy_status = 'failed', copy_running_since = null, copy_err = 'copy_too_long'
     where booking_id = p_booking_id;
    perform private.otb_push(private.select_tag(p_booking_id) || '⚠ 셀렉 복사 안 됨', private.select_who(p_booking_id) || ' · 6시간이 넘도록 복사가 안 끝났어요 (관리자 「보정」 탭)', '/admin#select', null);
    return jsonb_build_object('ok', true, 'failed', true);
  end if;
  insert into private.select_jobs (booking_id, job, at) values (p_booking_id, p_job, now())
    on conflict (booking_id) do update set job = excluded.job, at = now();
  update public.select_state set copy_status = 'queued', copy_running_since = null, copy_started_at = now(),
    copy_attempts = greatest(copy_attempts - 1, 0), copy_err = null
   where booking_id = p_booking_id;
  return jsonb_build_object('ok', true);
end $$;

create or replace function private.rt_add_retry()
returns int language plpgsql security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare rd record; n int := 0;
begin
  for rd in select id, booking_id, seq, copy_attempts, copy_status, copy_err, created_at from private.retouch_rounds
             where kind = 'add' and status <> 'cancel'
               and ((copy_status = 'queued' and created_at < now() - interval '3 minutes')
                 or (copy_status = 'running' and copy_running_since < now() - interval '10 minutes'))
  loop
    if rd.copy_attempts >= 3 then
      update private.retouch_rounds set copy_status = 'failed', copy_running_since = null, copy_err = coalesce(copy_err, 'timeout') where id = rd.id;
      perform private.otb_push(private.select_tag(rd.booking_id) || '⚠ 추가 사진 복사 안 됨',
        private.select_who(rd.booking_id) || ' · 추가 ' || rd.seq || ' · 관리자 「수정 요청」에서 「다시 복사」', '/admin#select', null);
    else
      if rd.copy_status = 'queued' and rd.copy_attempts = 0 and rd.created_at < now() - interval '20 minutes' and rd.copy_err is distinct from 'no_answer' then
        update private.retouch_rounds set copy_err = 'no_answer' where id = rd.id;
        perform private.otb_push(private.select_tag(rd.booking_id) || '⚠ 추가 사진 복사가 시작되지 않음',
          private.select_who(rd.booking_id) || ' · 추가 ' || rd.seq || ' · 20분 넘게 복사 서버가 답이 없어요. 10분마다 저절로 다시 해보고 있어요', '/admin#select', null);
      end if;
      perform private.rt_add_fire(rd.id);
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;

select cron.alter_job(jobid, schedule := '*/3 * * * *') from cron.job where jobname = 'otb-select-copy-retry';
