/* 작가 미리 알림에서 촬영불가 빼기 (대표 2026-12-21 «캘린더에 촬영불가는 확인이 안떠도 될거같은데»)

   ── 그동안 어땠나
   private.staff_remind_send() (매시 정각 크론 otb-staff-remind) 는 그날 일정을
     ① 우리 예식  ② 작가님이 적어두신 일정(staff_busy 셋 다 — 촬영불가 off · 다른 촬영 busy · 개인 일정 personal)
   으로 모아 「📅 오늘·내일 … 일정이 있어요」 를 알림함(= 작가 캘린더 「확인」 칸)과 폰 알림으로 보냈다.
   그래서 「하루 불가」 만 적힌 날도 확인 칸에 떠, 누를 것만 늘었다 (최근 60일 미리 알림 줄 중 80개가 촬영불가).

   ── 무엇을 바꾸나
   ② 에서 kind = 'off' 만 뺀다. 촬영불가는 「그날 안 된다」 는 표시일 뿐 갈 곳이 있는 일정이 아니다.
   ⚠ 다른 촬영 · 개인 일정은 그대로 알린다 — 20260925a 의 약속(«개인 일정이 빠지면 내 캘린더가 안 된다»)은 그대로다.
   ⚠ 촬영불가만 있는 날은 알림함 줄도, 폰 알림도 안 생긴다. 보낸 기록(staff_remind_log)에도 안 남는다.

   ── 이미 떠 있는 것
   안 읽은 미리 알림 중 본문(날짜 줄 뒤)이 「하루 불가」 뿐인 것은 읽은 것으로 둔다 (12/21 아침 18개 · 작가 세 분).
   지우지 않는다 — 알림함 지난 줄에는 그대로 남는다. 우리 예식·다른 촬영·개인 일정이 같이 적힌 줄은 안 건드린다.

   ── 안 바뀌는 것
   보내는 시각·며칠 전·두 번 안 보내기(staff_remind_log)·제목·글 모양 · 크론 · 표 · 예약·배정 */

CREATE OR REPLACE FUNCTION private.staff_remind_send(p_dry boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'private', 'public', 'extensions', 'pg_temp'
AS $function$
declare
  now_kst timestamp := (now() at time zone 'Asia/Seoul');
  today   date := now_kst::date;
  hh      int  := extract(hour from now_kst)::int;
  r record; it record; n int := 0; rows_ jsonb := '[]'::jsonb;
  ttl text; msg text; whenw text; lines text[]; refs text[];
begin
  for r in
    select st.id as staff_id, st.name, a.ahead, (today + a.ahead) as d
      from public.staff st
      cross join lateral unnest(st.remind_ahead) as a(ahead)
     where coalesce(st.active, false)
       and extract(hour from st.remind_at)::int = hh
  loop
    whenw := case r.ahead when 0 then '오늘' when 1 then '내일' when 2 then '모레'
                          else r.ahead || '일 뒤' end;

    lines := '{}'; refs := '{}';
      for it in
        -- ① 우리 예식
        select 'b:' || b.id::text as ref,
               coalesce(public.fmt_ktime(b.wedding_time), '시간 미정')
               || coalesce(' · ' || nullif(b.wedding_venue, ''), '')
               || case when b.assignee_id = r.staff_id then '' else ' (서브)' end as line
          from public.bookings b
         where b.status <> '취소' and not private.pick_hold(b.pick_pin, b.deposit_paid) and b.wedding_date = r.d
           and r.staff_id in (b.assignee_id, b.sub_assignee_id)
        union all
        -- ② 작가님이 적어두신 일정. 제목·메모는 안 싣는다
        --    촬영불가(off, 「하루 불가」)는 뺀다 — 갈 곳이 있는 일정이 아니다 (대표 2026-12-21
        --    «캘린더에 촬영불가는 확인이 안떠도 될거같은데»). 다른 촬영·개인 일정은 그대로 알린다
        select 'p:' || sb.id::text,
               private.busy_label(sb, '')
          from public.staff_busy sb
         where sb.staff_id = r.staff_id and sb.the_date = r.d
           and sb.kind <> 'off'
        order by 2
      loop
        if exists (select 1 from private.staff_remind_log g
                    where g.staff_id = r.staff_id and g.the_date = r.d
                      and g.ref = it.ref and g.ahead = r.ahead) then
          continue;
        end if;
        lines := lines || it.line;
        refs  := refs  || it.ref;
      end loop;

      if array_length(lines, 1) is null then continue; end if;

      ttl := '📅 ' || whenw || ' 일정이 있어요';
      msg := to_char(r.d, 'MM월 DD일') || '(' ||
             (array['일','월','화','수','목','금','토'])[extract(dow from r.d)::int + 1] || ')'
             || E'\n' || array_to_string(lines, E'\n');

      rows_ := rows_ || jsonb_build_object('staff', r.name, 'ahead', r.ahead,
                                           'date', r.d, 'n', array_length(lines, 1));
      n := n + 1;
      if not p_dry then
        insert into public.staff_notice(staff_id, booking_id, kind, title, body)
        values (r.staff_id, null, 'remind', ttl, msg);
        perform private.otb_push(ttl, msg, '/staff-calendar?s=' || r.staff_id::text, r.staff_id);
        insert into private.staff_remind_log(staff_id, the_date, ref, ahead)
        select r.staff_id, r.d, x, r.ahead from unnest(refs) x
        on conflict do nothing;
      end if;
  end loop;

  return jsonb_build_object('ok', true, 'dry', p_dry, 'hour', hh, 'sent', n, 'rows', rows_);
end$function$;

-- 이미 떠 있는 「하루 불가」 만의 미리 알림 — 읽은 것으로 (지우지 않는다)
update public.staff_notice n
   set read_at = now()
 where n.kind = 'remind'
   and n.read_at is null
   and coalesce(array_length(string_to_array(n.body, E'\n'), 1), 0) >= 2
   and (string_to_array(n.body, E'\n'))[2:] <@ array['하루 불가'];
