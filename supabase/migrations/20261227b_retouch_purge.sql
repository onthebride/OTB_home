-- 최종 승인 2주 뒤 원본·보정본 삭제 — 자동으로 지우지 않고 관리자 홈에서 여쭤본다 (2026-12-27)
--
-- 대표 4275 «2주뒤 자동삭제는 말고 관리자에서 승인 2주 되었고 삭제할지 알림을 띄워줘»
-- (12/17 3616·3619 의 「2주 뒤 자동 삭제」 를 이걸로 바꾼다. cron 은 만들지 않는다 — 대표가 누를 때만 지운다)
--
-- 흐름
--   승인한 날 + 14일이 되면 admin_retouch_list 의 purge_ask 가 켜진다 → 홈 「원본·보정본 삭제」 칸
--   「삭제」 → admin_rt_purge_plan(지울 폴더 이름을 보여 준다) → 「지우기」 → admin_rt_purge_start(드롭박스 delete_batch)
--   → admin_rt_purge_step 을 거듭 불러 끝까지 (launch → check → verify → done). 창을 닫아도 드롭박스는 계속 지우고, 다시 열면 이어서 확인한다
--   「일주일 뒤 다시」 → admin_rt_purge_snooze
--
-- 지우는 것 = 그 예약의 원본 폴더(dropbox_links) + 셀렉 폴더(보정본·추가N 이 그 안에 있다). 드롭박스 휴지통으로 간다 (permanently_delete 안 씀).
--
-- 안전 규칙 (private.rt_purge_paths)
--   · 최종 승인 + 14일이 지난 것만. 승인 전이면 몇 달이 지나도 안 된다 (12/18 대표 3714). 열린 수정 요청이 있어도 안 된다
--   · 2027 예식부터만. 폴더 경로는 화면이 아니라 예약에서 꺼내고, 화면이 보여 준 것과 글자까지 같아야 지운다
--   · 원본 폴더는 «그 예식 날짜 폴더 바로 밑» 이고 이름에 이 예약의 이름이 든 것만 · 다른 예약과 겹치면 안 된다
--   · 시험용(select_state.demo)은 빌려 쓴 진짜 신부 예약이다 — 원본은 절대 안 지우고 시험 폴더(/__연동시험__/)만
--   · 드롭박스 말만 듣지 않고 폴더가 정말 없어졌는지 읽어 보고 끝낸다 (20261118b 와 같은 까닭)
-- ⚠ 예약(bookings)은 읽기만 한다.

create table if not exists private.retouch_purge (
  booking_id   uuid primary key,
  snooze_until date,                                   -- 「일주일 뒤 다시」 — 이날부터 다시 여쭤본다
  state        text check (state in ('launch', 'check', 'verify', 'done', 'failed')),
  paths        text[] not null default '{}',           -- 지운(지우는) 폴더
  missing      text[] not null default '{}',           -- 지우려니 이미 그 자리에 없던 폴더
  job          text,                                   -- 드롭박스 delete_batch 작업 번호
  reqs         bigint[] not null default '{}',         -- 기다리는 pg_net 요청
  tries        int not null default 0,
  asked_by     uuid,
  asked_at     timestamptz,
  step_at      timestamptz,
  done_at      timestamptz,
  err          text,
  updated_at   timestamptz not null default now()
);

-- 2주가 됐나 — 신부 화면에 알려 준 삭제일(승인 + 14일)과 같은 날부터
create or replace function private.rt_purge_due(p_status text, p_approved timestamptz)
returns boolean language sql stable as $$
  select p_status in ('approved', 'shipped') and p_approved is not null
     and (now() at time zone 'Asia/Seoul')::date >= ((p_approved + interval '14 days') at time zone 'Asia/Seoul')::date
$$;

-- 지울 폴더 — 하나라도 어긋나면 까닭을 말하고 멈춘다
create or replace function private.rt_purge_paths(p_booking_id uuid)
returns text[] language plpgsql stable security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare r private.retouch; s public.select_state; wd date; src text; dest text;
begin
  select * into r from private.retouch where booking_id = p_booking_id;
  if r.booking_id is null or r.status not in ('approved', 'shipped') or r.approved_at is null then
    raise exception '최종 승인이 끝난 예약만 지울 수 있습니다';
  end if;
  if not private.rt_purge_due(r.status, r.approved_at) then raise exception '최종 승인 2주가 지나야 지울 수 있습니다'; end if;
  if exists (select 1 from private.retouch_rounds rd where rd.booking_id = p_booking_id and rd.status not in ('done', 'cancel')) then
    raise exception '열린 수정 요청이 있어 지울 수 없습니다';
  end if;
  dest := private.retouch_dest(p_booking_id);   -- 「자동셀렉」 바로 아래 폴더가 아니면 여기서 멈춘다
  if exists (select 1 from public.select_state x where x.booking_id <> p_booking_id and lower(x.copy_dest) = lower(dest)) then
    raise exception '셀렉 폴더가 다른 예약과 겹쳐 지우지 않습니다';
  end if;
  select * into s from public.select_state where booking_id = p_booking_id;
  if coalesce(s.demo, true) then
    if not starts_with(dest, '/__연동시험__/') then raise exception '시험용 예약인데 시험 폴더가 아니라 지우지 않습니다'; end if;
    return array[dest];
  end if;
  if starts_with(dest, '/__연동시험__/') then raise exception '시험 폴더로 복사된 예약이라 지우지 않습니다'; end if;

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
  return array[src, dest];
end $$;

-- 드롭박스 답 — JSON 이 아닌 글(400)도 온다
create or replace function private.rt_try_json(p text)
returns jsonb language plpgsql immutable as $$
begin return p::jsonb; exception when others then return null; end $$;

create or replace function private.rt_purge_post(p_route text, p_body jsonb)
returns bigint language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare tok text := private.dbx_token(); req bigint;
begin
  if tok is null then return null; end if;
  select net.http_post(url := 'https://api.dropboxapi.com/2/files/' || p_route, body := p_body,
    headers := jsonb_build_object('Authorization', 'Bearer ' || tok, 'Content-Type', 'application/json'),
    timeout_milliseconds := 30000) into req;
  return req;
end $$;

-- 무엇을 지우는지 먼저 보여 준다 (아무것도 안 바꾼다)
create or replace function public.admin_rt_purge_plan(p_booking_id uuid)
returns jsonb language plpgsql stable security definer set search_path to 'public', 'private', 'pg_temp' as $$
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  return jsonb_build_object('paths', to_jsonb(private.rt_purge_paths(p_booking_id)));
end $$;

-- 지우기 — p_paths 는 화면이 보여 준 그 폴더들
create or replace function public.admin_rt_purge_start(p_booking_id uuid, p_paths jsonb)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare ps text[]; g private.retouch_purge; req bigint;
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  perform 1 from private.retouch where booking_id = p_booking_id for update;
  select * into g from private.retouch_purge where booking_id = p_booking_id;
  if g.state in ('launch', 'check', 'verify') then return jsonb_build_object('ok', true, 'running', true); end if;
  ps := private.rt_purge_paths(p_booking_id);
  if to_jsonb(ps) is distinct from p_paths then raise exception '지울 폴더가 그사이 바뀌었습니다. 다시 눌러 확인해 주세요'; end if;
  req := private.rt_purge_post('delete_batch',
    jsonb_build_object('entries', (select jsonb_agg(jsonb_build_object('path', x) order by o) from unnest(ps) with ordinality u(x, o))));
  if req is null then return jsonb_build_object('error', '드롭박스 연결이 준비되지 않았습니다.'); end if;
  insert into private.retouch_purge as t (booking_id, state, paths, reqs, asked_by, asked_at, step_at)
    values (p_booking_id, 'launch', ps, array[req], auth.uid(), now(), now())
    on conflict (booking_id) do update set state = 'launch', paths = excluded.paths, missing = '{}', job = null, reqs = excluded.reqs,
      tries = 0, asked_by = excluded.asked_by, asked_at = excluded.asked_at, step_at = excluded.step_at, done_at = null, err = null, updated_at = now();
  return jsonb_build_object('ok', true);
end $$;

-- 한 걸음 — 답이 왔으면 다음으로. 화면이 0.6초마다 부른다 (끝나면 done, 안 되면 error)
create or replace function public.admin_rt_purge_step(p_booking_id uuid)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare g private.retouch_purge; h record; body jsonb; tag text; e jsonb; i int; left_ text[] := '{}'; bad int := 0; req bigint; rs bigint[] := '{}'; p text;
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  select * into g from private.retouch_purge where booking_id = p_booking_id for update;
  if g.booking_id is null or g.state is null then raise exception '지우는 중인 예약이 아닙니다'; end if;
  if g.state = 'done' then return jsonb_build_object('done', true, 'missing', to_jsonb(g.missing)); end if;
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
    update private.retouch set status = 'deleted', deleted_at = now(), updated_at = now() where booking_id = p_booking_id and status in ('approved', 'shipped');
    return jsonb_build_object('done', true, 'missing', to_jsonb(g.missing));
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
end $$;

-- 「일주일 뒤 다시」
create or replace function public.admin_rt_purge_snooze(p_booking_id uuid, p_days int default 7)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare d date := (now() at time zone 'Asia/Seoul')::date + p_days;
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  if p_days is null or p_days not between 1 and 90 then raise exception 'bad_days'; end if;
  if not exists (select 1 from private.retouch r where r.booking_id = p_booking_id and private.rt_purge_due(r.status, r.approved_at)) then
    raise exception '미룰 수 없는 상태입니다';
  end if;
  insert into private.retouch_purge as t (booking_id, snooze_until) values (p_booking_id, d)
    on conflict (booking_id) do update set snooze_until = excluded.snooze_until, updated_at = now()
      where t.state is null or t.state = 'failed';
  if not found then raise exception '지금 지우는 중입니다'; end if;
  return jsonb_build_object('ok', true, 'until', d);
end $$;

-- 작업 목록 — 20261218a 그대로 + 삭제(purge_due · purge_ask · purge)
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
end $$;

-- ===== 권한 =====
revoke all on table private.retouch_purge from public, anon, authenticated;
do $$ declare f text; begin
  foreach f in array array['private.rt_purge_due(text,timestamptz)', 'private.rt_purge_paths(uuid)', 'private.rt_try_json(text)', 'private.rt_purge_post(text,jsonb)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['admin_rt_purge_plan(uuid)', 'admin_rt_purge_start(uuid,jsonb)', 'admin_rt_purge_step(uuid)',
    'admin_rt_purge_snooze(uuid,int)', 'admin_retouch_list()'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
