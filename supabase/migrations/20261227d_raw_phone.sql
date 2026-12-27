-- 예약 없는 예전 신부님(「직접 링크」) — 번호를 적어 두면 알림톡 (2026-12-27 대표 4330)
-- 대표 «예약이 없으면 번호를 입력하면 알림톡 가게» · 템플릿은 보정완료(H)·수정완료(I) 그대로 (4332 «1번»)
-- 바꾸는 것
--   private.retouch_raw.phone        : 새 칸 (숫자만 · 휴대폰 모양만) — 관리자만 적고 읽는다
--   private.rr_talk                  : 그 열쇠·번호로 나간 H 알림톡 (안 나갔거나 실패뿐이면 null)
--   public.admin_retouch_raw_phone   : 번호 적기·지우기 — 예약 없는 폴더만 (예약이 있으면 예약 번호로 간다)
--   private.rt_alimtalk              : 예약 없는 폴더도 번호가 있으면 보낸다
--   public.admin_retouch_send        : 번호를 나중에 적었으면 「보정본 다시 보내기」 때 간다
--   public.admin_retouch_raw_list    : phone · talk(마지막 한 통) · talk_due(보내면 이번에 가는지) 칸
--   private.alimtalk_retry_due · alimtalk_check_delivery : 못 갔다는 알림에 이름 — 예약이 없으면 보낼 때 쓴 이름 (보내고 확인하는 일은 그대로)
--   private.atk_kname                : H 보정완료 · I 수정완료 (알림에 글자만 나오던 것)
-- 바탕: rt_alimtalk·send·raw_list = 20261223d · retry_due = 20261022a · check_delivery = 20261031d · atk_kname = 20260819

alter table private.retouch_raw add column if not exists phone text;
alter table private.retouch_raw drop constraint if exists retouch_raw_phone_check;
alter table private.retouch_raw add constraint retouch_raw_phone_check check (phone ~ '^(010[0-9]{8}|01[16789][0-9]{7,8})$');

-- p_any: 화면용 — 실패한 것도 포함해 마지막 한 통 {at, status}. 아니면 «갔거나 가는 중» 인 것만
create or replace function private.rr_talk(p_key uuid, p_phone text, p_any boolean default false)
returns jsonb language sql stable security definer set search_path to 'public', 'private', 'pg_temp' as $$
  select jsonb_build_object('at', o.created_at, 'status', o.status, 'tpl', o.template)
    from private.alimtalk_outbox o
   where o.booking_id is null and o.phone = p_phone and o.vars ->> '#{예약ID}' = p_key::text
     and (p_any or (o.template = 'H' and o.status not in ('failed', 'gaveup')))
   order by o.id desc limit 1
$$;
revoke all on function private.rr_talk(uuid, text, boolean) from public, anon, authenticated;

create or replace function public.admin_retouch_raw_phone(p_id text, p_phone text)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare f private.raw_folders; ph text := regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g');
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  select * into f from private.raw_folders where dbx_id = p_id;
  if f.dbx_id is null or not private.raw_folder_ok(p_id) then raise exception 'no_folder'; end if;
  if f.booking_id is not null then raise exception 'has_booking'; end if;
  if ph ~ '^8210' then ph := '0' || substr(ph, 3); end if;   -- +82 10-…
  if ph = '' then ph := null; elsif ph !~ '^(010[0-9]{8}|01[16789][0-9]{7,8})$' then   -- 010 은 꼭 열한 자리 (한 자리 빠뜨린 번호를 막는다)
    raise exception 'bad_phone'; end if;
  insert into private.retouch_raw (dbx_id, phone, updated_at) values (p_id, ph, now())
  on conflict (dbx_id) do update set phone = excluded.phone, updated_at = now();
  return jsonb_build_object('ok', true, 'phone', ph);
end $$;
revoke all on function public.admin_retouch_raw_phone(text, text) from public, anon;
grant execute on function public.admin_retouch_raw_phone(text, text) to authenticated;

create or replace function private.atk_kname(p text) returns text language sql immutable as $fn$
  select case p when 'A' then '계약안내' when 'B' then '한달전' when 'C' then '잔금안내' when 'D' then '최종안내'
                when 'E' then '링크안내' when 'F' then '입금확인' when 'G' then '촬영 설문'
                when 'H' then '보정완료' when 'I' then '수정완료'
                when 'S' then '작가 스케줄확인' when 'T' then '작가 설문안내' else p end;
$fn$;

create or replace function private.rt_alimtalk(p_booking_id uuid, p_tpl text)
returns boolean language plpgsql security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare b public.bookings; bk uuid; rawk boolean; ph text; nm text;
begin
  if p_tpl not in ('H', 'I') then return false; end if;
  if not exists (select 1 from private.solapi where key = 'tpl_' || p_tpl) then return false; end if;
  select true, f.booking_id into rawk, bk from private.raw_folders f where f.rt_key = p_booking_id;
  if coalesce(rawk, false) then
    if bk is null then
      -- 예약 없는 폴더 — 대표가 적어 둔 번호가 있으면 그리로, 없으면 링크를 직접 (대표 4048 · 4330)
      -- 단추 주소의 예약ID 자리에 열쇠를 넣는다 → 내 예약 확인(portal.js)이 열쇠인 줄 알고 보정본 화면으로 넘긴다
      select r.phone, coalesce(substring(private.raw_folder_name(f.name) from '^[가-힣]{2,4}'), private.raw_folder_name(f.name)) into ph, nm
        from private.raw_folders f join private.retouch_raw r on r.dbx_id = f.dbx_id where f.rt_key = p_booking_id;
      if ph is null then return false; end if;
      perform private.alimtalk_dispatch(null, p_tpl, ph, jsonb_build_object('#{고객명}', nm, '#{예약ID}', p_booking_id::text));
      return true;
    end if;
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
    started_at = coalesce(started_at, now()) where booking_id = p_booking_id;
  if r.sent_n = 0 then talk := private.rt_alimtalk(p_booking_id, 'H'); end if;
  return jsonb_build_object('ok', true, 'n', cardinality(fs), 'first', r.sent_n = 0, 'alimtalk', talk);
end $$;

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
      'phone', case when e.booking_id is null then r.phone end,
      'talk', case when e.booking_id is null and r.phone is not null then private.rr_talk(e.rt_key, r.phone, true) end,
      'talk_due', e.booking_id is null and r.phone is not null and private.rr_talk(e.rt_key, r.phone) is null,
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

create or replace function private.alimtalk_retry_due()
 returns integer
 language plpgsql
 security definer
 set search_path to 'private', 'public', 'extensions', 'pg_temp'
as $function$
declare r record; resp record; v record; ok boolean; confirmed_fail boolean; n int := 0; newreq bigint;
  tpl text; mid text; parsed boolean; got boolean; ml jsonb;
begin
  for r in
    select * from private.alimtalk_outbox
    where status = 'sent' and last_attempt_at < now() - interval '1 minute'
    order by id limit 100
  loop
    -- (가) 「나갔나」 물어본 것이 있으면 그 답부터 본다
    if r.verify_req_id is not null then
      select status_code, timed_out, error_msg, content into v from net._http_response where id = r.verify_req_id;
      got := found;   -- ⚠ 아래 select 들이 found 를 덮는다. 여기서 붙잡아 둔다
      mid := null; parsed := false;
      if got and v.status_code between 200 and 299 and left(coalesce(v.content, ''), 1) = '{' then
        select val into tpl from private.solapi where key = 'tpl_' || r.template;
        begin
          ml := (v.content::jsonb) -> 'messageList';
          -- 아무것도 없으면 {} 로 온다 (재 봄). 다른 모양이면 「없다」 로 단정하지 않는다 — 아래 예외로 간다
          if ml is null or jsonb_typeof(ml) <> 'object' then raise exception 'messageList 모양이 다르다'; end if;
          select e.key into mid
            from jsonb_each(ml) e
           where regexp_replace(coalesce(e.value ->> 'to', ''), '[^0-9]', '', 'g') = regexp_replace(r.phone, '[^0-9]', '', 'g')
             and e.value #>> '{kakaoOptions,templateId}' = tpl
             and (e.value ->> 'dateCreated')::timestamptz >= r.last_attempt_at - interval '1 minute'
           order by e.value ->> 'dateCreated'
           limit 1;
          parsed := true;
        exception when others then
          parsed := false;   -- 답 모양이 이상하다 → 아래에서 다시 묻는다 (한 줄 때문에 전체가 멈추지 않게)
        end;
      end if;

      if parsed and mid is not null then
        -- 이미 나가 있었다 — 다시 보내지 않는다
        update private.alimtalk_outbox
          set status = 'delivered', message_id = mid, checked_at = now(),
              verify_req_id = null, verify_result = 'sent'
          where id = r.id;
      elsif parsed then
        -- 정말 안 나갔다 — 이제 다시 보낸다
        if r.attempts >= 3 then
          update private.alimtalk_outbox set status = 'gaveup', checked_at = now(),
            verify_req_id = null, verify_result = 'not_sent' where id = r.id;
          perform private.otb_push('⚠️ 알림톡 발송 실패',
            coalesce((select contractor_name from public.bookings where id=r.booking_id), r.vars ->> '#{고객명}', '') || ' · ' || private.atk_kname(r.template) || ' 발송실패(접수오류)', '/admin');
        else
          newreq := private.solapi_send(r.phone, 'tpl_' || r.template, r.vars);
          update private.alimtalk_outbox
            set req_id = newreq, attempts = attempts + 1, last_attempt_at = now(), checked_at = now(),
                verify_req_id = null, verify_result = 'not_sent'
            where id = r.id;
          n := n + 1;
        end if;
      elsif not got and r.last_attempt_at > now() - interval '30 minutes' then
        null;  -- 아직 답이 없다 → 다음 차례에 다시 본다
      elsif r.last_attempt_at < now() - interval '30 minutes' then
        -- 30분 넘게 나갔는지 모른다 — 짐작으로 또 보내지 않고 대표께 알린다
        update private.alimtalk_outbox set status = 'gaveup', checked_at = now(), verify_req_id = null where id = r.id;
        perform private.otb_push('⚠️ 알림톡 발송 확인 안 됨',
          coalesce((select contractor_name from public.bookings where id=r.booking_id), r.vars ->> '#{고객명}', '') || ' · ' || private.atk_kname(r.template) || ' 나갔는지 확인 안 됨', '/admin');
      else
        -- 묻는 것이 실패했다 (시간 초과·2xx 아님·이상한 답) → 다시 묻는다
        update private.alimtalk_outbox
          set verify_req_id = private.solapi_list_req(r.phone, r.last_attempt_at - interval '1 minute'), checked_at = now()
          where id = r.id;
      end if;
      continue;
    end if;

    select status_code, error_msg, timed_out, content into resp from net._http_response where id = r.req_id;
    got := found;
    if got then
      ok := (resp.status_code between 200 and 299) and coalesce(resp.timed_out, false) = false and resp.error_msg is null;
      confirmed_fail := not ok;  -- 응답 왔는데 2xx 아님 = 확실한 실패(발송 안 됨)
    else
      ok := false; confirmed_fail := false;  -- 응답 없음 = 지연/대기 (실패 단정 안 함)
    end if;

    if ok then
      update private.alimtalk_outbox set status = 'delivered', checked_at = now(),
        message_id = coalesce(message_id, case when left(resp.content,1)='{' then (resp.content::jsonb)->>'messageId' end)
        where id = r.id;
    elsif got and coalesce(resp.timed_out, false) then
      -- ★ 시간 초과 = 솔라피가 받았는지 모른다 (2026-10-22: 이것을 실패로 보고 다시 보내 두 통이 갔다)
      --   다시 보내기 전에 나갔는지부터 묻는다. 답은 다음 차례에 (가) 에서 본다
      update private.alimtalk_outbox
        set verify_req_id = private.solapi_list_req(r.phone, r.last_attempt_at - interval '1 minute'), checked_at = now()
        where id = r.id;
    elsif confirmed_fail then
      if r.attempts >= 3 then
        update private.alimtalk_outbox set status = 'gaveup', checked_at = now() where id = r.id;
        perform private.otb_push('⚠️ 알림톡 발송 실패',
          coalesce((select contractor_name from public.bookings where id=r.booking_id), r.vars ->> '#{고객명}', '') || ' · ' || private.atk_kname(r.template) || ' 발송실패(접수오류)', '/admin');
      else
        newreq := private.solapi_send(r.phone, 'tpl_' || r.template, r.vars);
        update private.alimtalk_outbox
          set req_id = newreq, attempts = attempts + 1, last_attempt_at = now(), checked_at = now()
          where id = r.id;
        n := n + 1;
      end if;
    else
      -- 응답 없음(지연): 15분까지 대기 후에도 없으면 재발송 없이 실패표시(중복 방지, 수동 확인용)
      if r.created_at < now() - interval '15 minutes' then
        update private.alimtalk_outbox set status = 'gaveup', checked_at = now() where id = r.id;
        perform private.otb_push('⚠️ 알림톡 발송 실패',
          coalesce((select contractor_name from public.bookings where id=r.booking_id), r.vars ->> '#{고객명}', '') || ' · ' || private.atk_kname(r.template) || ' 발송실패(무응답)', '/admin');
      end if;
      -- 그 외엔 그대로 두고 다음 분에 재확인
    end if;
  end loop;
  return n;
end$function$;

create or replace function private.alimtalk_check_delivery()
 returns integer
 language plpgsql
 security definer
 set search_path to 'private', 'public', 'extensions', 'pg_temp'
as $function$
declare r record; resp record; sc text; n int := 0; req bigint;
  k text; s text; dt text; salt text; sig text; hdr text;
  m jsonb; reps jsonb; rid text; rsc text; upd timestamptz;
begin
  select val into k from private.solapi where key='api_key';
  select val into s from private.solapi where key='api_secret';
  if k is null or s is null then return 0; end if;

  -- (A) 조회 응답 수집
  for r in
    select id, message_id, report_req_id, booking_id, template, via, vars from private.alimtalk_outbox
    where status='delivered' and report_req_id is not null order by id limit 100
  loop
    select status_code, content into resp from net._http_response where id = r.report_req_id;
    if not found then
      continue;  -- 아직 응답 없음 → 다음 사이클
    end if;
    if resp.status_code between 200 and 299 and left(resp.content,1)='{' then
      m := (resp.content::jsonb) #> array['messageList', r.message_id];
      sc := m ->> 'statusCode';
      reps := case when jsonb_typeof(m -> 'replacements') = 'array' then m -> 'replacements' else '[]'::jsonb end;
      if sc = '4000' then
        update private.alimtalk_outbox set status='completed', report_checked_at=now(), report_req_id=null,
          via = case when m ->> 'replacement' = 'true' then 'sms' else via end
          where id=r.id;
      elsif sc is null or sc in ('2000','3000') then
        update private.alimtalk_outbox set report_req_id=null where id=r.id;  -- 진행중 → 재조회
      elsif jsonb_array_length(reps) > 0 then
        -- 알림톡은 실패했고 솔라피가 문자로 대신 보냈다
        select coalesce(e ->> 'messageId', e ->> '_id') into rid from jsonb_array_elements(reps) e
         where coalesce(e ->> 'messageId', e ->> '_id') is not null and coalesce(e ->> 'messageId', e ->> '_id') <> r.message_id
         limit 1;
        select e ->> 'statusCode' into rsc from jsonb_array_elements(reps) e where e ->> 'statusCode' is not null limit 1;
        if rid is not null then
          -- 그 문자를 따라간다 — 다음 사이클에 문자 번호로 결과를 묻는다
          update private.alimtalk_outbox set via='sms', sms_info=reps,
            ata_message_id = coalesce(ata_message_id, message_id), ata_fail_code = coalesce(ata_fail_code, sc),
            message_id = rid, report_req_id=null where id=r.id;
        elsif rsc = '4000' then
          update private.alimtalk_outbox set status='completed', via='sms', sms_info=reps,
            ata_fail_code = coalesce(ata_fail_code, sc), report_checked_at=now(), report_req_id=null where id=r.id;
        elsif rsc is null or rsc in ('2000','3000') then
          update private.alimtalk_outbox set via='sms', sms_info=reps,
            ata_fail_code = coalesce(ata_fail_code, sc), report_req_id=null where id=r.id;  -- 문자 진행중 → 재조회
        else
          update private.alimtalk_outbox set status='failed', fail_code=rsc, via='sms', sms_info=reps,
            ata_fail_code = coalesce(ata_fail_code, sc),
            rendered_text = m ->> 'text', report_checked_at=now(), report_req_id=null where id=r.id;
          perform private.otb_push('⚠️ 알림톡 전달 실패',
            coalesce((select contractor_name from public.bookings where id=r.booking_id), r.vars ->> '#{고객명}', '') || ' · ' || private.atk_kname(r.template) || ' 알림톡·문자 모두 전달실패', '/admin');
          n := n + 1;
        end if;
      else
        begin upd := (m ->> 'dateUpdated')::timestamptz; exception when others then upd := null; end;
        if m ->> 'type' = 'ATA' and m #>> '{kakaoOptions,disableSms}' = 'false'
           and coalesce(m ->> 'unavailableSenderNumber', 'false') = 'false'
           and upd > now() - interval '10 minutes' then
          -- 알림톡이 막 실패했다 — 대신 보낼 문자가 아직 안 붙었을 수 있다. 조금 더 기다린다
          update private.alimtalk_outbox set report_req_id=null where id=r.id;
        else
          update private.alimtalk_outbox set status='failed', fail_code=sc,
            rendered_text = m ->> 'text',
            report_checked_at=now(), report_req_id=null where id=r.id;
          perform private.otb_push('⚠️ 알림톡 전달 실패',
            coalesce((select contractor_name from public.bookings where id=r.booking_id), r.vars ->> '#{고객명}', '') || ' · ' || private.atk_kname(r.template)
              || case when r.via = 'sms' then ' 알림톡·문자 모두 전달실패' else ' 전달실패' end, '/admin');
          n := n + 1;
        end if;
      end if;
    else
      update private.alimtalk_outbox set report_req_id=null where id=r.id;  -- 비정상 응답 → 재조회
    end if;
  end loop;

  -- (B) 미확인 접수건 조회요청 발사 (접수 2분 경과, 3일 이내)
  for r in
    select id, message_id from private.alimtalk_outbox
    where status='delivered' and message_id is not null and report_req_id is null and report_checked_at is null
      and created_at < now() - interval '2 minutes' and created_at > now() - interval '3 days'
    order by id limit 50
  loop
    dt := to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
    salt := encode(gen_random_bytes(32), 'hex');
    sig := encode(hmac(dt || salt, s, 'sha256'), 'hex');
    hdr := 'HMAC-SHA256 apiKey=' || k || ', date=' || dt || ', salt=' || salt || ', signature=' || sig;
    select net.http_get(
      url := 'https://api.solapi.com/messages/v4/list?messageId=' || r.message_id,
      headers := jsonb_build_object('Authorization', hdr)
    ) into req;
    update private.alimtalk_outbox set report_req_id = req where id = r.id;
  end loop;

  return n;
end$function$;
