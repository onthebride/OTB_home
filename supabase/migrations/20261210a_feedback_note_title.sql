-- 촬영 설문 알림 제목 — 「다음 촬영 요청」 → 「신부님이 남긴 말」 (대표 2026-11-29 «이건 알림이 원래 뜨는거였나?» → 12-10 «가자»)
--
-- 설문의 «다음에 또 촬영하신다면 미리 부탁드리고 싶은 게 있으실까요?» 칸에 뭐라도 적히면 대표 폰이 울리고 홈 「오늘 할 일」 에도 뜬다.
-- 그런데 그 칸에 거의 다 칭찬이나 «없습니다» 를 적으신다 — 제목만 보면 무슨 요청이 들어온 줄 알게 된다.
-- 알림은 그대로 간다 (점수는 만점인데 여기에만 불편이 적힐 수 있다). 제목만 바꾼다.
--
-- ⚠ 운영 본문에서 제목 한 곳(과 그 위 설명 한 줄)만 바꿨다 (.backups/tests/pgrun/_1210_gen.mjs). 권한은 create or replace 라 그대로다.

CREATE OR REPLACE FUNCTION public.feedback_submit(p_booking_id uuid, payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare b public.bookings; r int; rec int; sub int; subname text;
begin
  select * into b from public.bookings where id = p_booking_id;
  if not found then raise exception 'booking not found'; end if;
  if b.status = '취소' then raise exception 'cancelled booking'; end if;
  if exists(select 1 from public.feedback where booking_id = p_booking_id) then
    return jsonb_build_object('ok', true, 'already', true);
  end if;

  -- 0 도 뜻이 있는 답이라 nullif 로 «빈 문자열» 만 걸러야 한다.
  -- 범위를 벗어나면 버린다 (안 받은 것으로 본다)
  rec := nullif(payload->>'recommend', '')::int;
  if rec is not null and (rec < 0 or rec > 10) then rec := null; end if;

  -- 서브가 배정된 예식일 때만 받는다. 배정이 없으면 별점이 와도 버린다
  sub := case when b.sub_assignee_id is null then null
              else nullif(payload->>'sub_stars', '')::int end;
  if sub is not null and (sub < 1 or sub > 10) then sub := null; end if;

  insert into public.feedback (booking_id, staff_id, overall, arrival, kindness, requests, flow,
                               family, recommend, next_req, issue, issue_text, message, scale,
                               sub_staff_id, sub_stars)
  values (
    p_booking_id, b.assignee_id,
    (payload->>'overall')::smallint,
    coalesce(nullif(payload->>'arrival', ''), 'ontime'),
    (payload->>'kindness')::smallint,
    (payload->>'requests')::smallint,
    (payload->>'flow')::smallint,
    nullif(payload->>'family', '')::smallint,
    rec,
    -- 화면에서도 다듬지만 서버에서도 다듬는다. 빈칸만 적어 보내면 «없음» 으로 봐야 한다
    nullif(left(trim(coalesce(payload->>'next_req', '')), 1000), ''),
    coalesce((payload->>'issue')::boolean, false),
    nullif(left(trim(coalesce(payload->>'issue_text', '')), 1000), ''),
    nullif(left(trim(coalesce(payload->>'message', '')), 1000), ''),
    10,
    case when sub is null then null else b.sub_assignee_id end,
    sub
  );

  -- 낮은 점수는 대표에게 바로 알림(놓치지 않게) — 10점 만점에서 6점 이하
  r := (payload->>'overall')::int;
  if r <= 6 then
    perform private.otb_push('⚠️ 촬영 설문 낮은 평가',
      coalesce(b.contractor_name, '') || ' · 전체 ' || r || '점 (10점 만점)', '/admin');
  end if;
  -- 별점은 높은데 추천은 안 하겠다는 경우 — 지금 문항들이 못 잡는 자리가 여기다.
  -- 「불만은 없지만 다시 부르진 않겠다」 가 지정 근거에서 제일 중요한 신호다.
  -- 전체 점수가 이미 낮으면 위에서 알렸으니 두 번 울리지 않는다
  if rec is not null and rec <= 6 and r > 6 then
    perform private.otb_push('⚠️ 추천 의향 낮음',
      coalesce(b.contractor_name, '') || ' · 전체는 ' || r || '점인데 추천은 ' || rec || '점', '/admin');
  end if;
  -- 「다음에 부탁드리고 싶은 것」 이 적혀 오면 대표가 바로 보게 한다.
  -- 점수는 만점인데 여기에만 적히는 경우가 있을 것이다 — 그게 이 항목을 넣은 이유다
  -- ⚠ 제목에 「요청」 이라 적지 않는다 — 칭찬이나 «없습니다» 도 이 칸으로 온다 (대표 2026-11-29 «이건 알림이 원래 뜨는거였나?»)
  if nullif(trim(coalesce(payload->>'next_req', '')), '') is not null then
    perform private.otb_push('📝 촬영 설문 — 신부님이 남긴 말',
      coalesce(b.contractor_name, '') || ' · ' || left(trim(payload->>'next_req'), 60), '/admin');
  end if;
  -- 서브 별점이 낮으면 그것도 알린다. 메인 점수만 보면 안 보이는 것이다.
  -- 10점 만점이 됐으니 메인과 같은 기준(6점 이하)으로 본다
  if sub is not null and sub <= 6 then
    select name into subname from public.staff where id = b.sub_assignee_id;
    perform private.otb_push('⚠️ 서브 작가 낮은 평가',
      coalesce(b.contractor_name, '') || ' · ' || coalesce(subname, '서브') || ' ' || sub || '점 (10점 만점)', '/admin');
  end if;

  return jsonb_build_object('ok', true);
end$function$;
