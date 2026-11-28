-- 들어온 곳 통계를 자세히 (대표 2026-11-29 «어디서 들어온거 본 통계 더 디테일하게 · 바로직전 싸이트» → «둘 다하고 / b는 인스타랑 유튜브»)
--
-- 두 가지를 한다.
--
-- ① 링크 꼬리표 저장 (B)
--    대표가 인스타 프로필·유튜브 설명에 단 링크 끝의 ?src=이름 (예: https://onthebride.com/?src=insta) 을
--    pageviews.src 에 남긴다. 지금까지는 주소 꼬리를 통째로 버려서 달아도 안 세어졌다.
--    · 영문 소문자·숫자·-·_ 만, 30자까지 — 손님이 주소에 아무 글이나 넣어도 이상한 글이 쌓이지 않게
--    · 개인 정보가 아니다. 대표가 정한 링크 이름표일 뿐 (privacy.html 제9조에 한 줄 적었다)
--    · 함수에 칸을 더하므로 옛 서식(4칸)을 먼저 지운다. 새 칸은 기본값(null)이라 옛 화면이 4칸만 보내도 그대로 돈다
--      → 순서가 어긋나도(화면 먼저·DB 나중) 꼬리표 없는 방문은 문제없고, 꼬리표 붙은 방문만 기록이 빠진다.
--        그래서 DB 를 먼저 돌리고 화면을 올린다.
--
-- ② 관리자 「들어온 곳」 표를 바르게 (A) — public.admin_sources
--    지금 admin_analytics.refs 는 «행마다 ref 로 묶어 방문 수» 를 센다. 네이버에서 들어와 사이트 안에서 한 쪽 더
--    넘기면 그 방문이 「직접」 칸에도 또 세어진다 (2026-11-29 실제 30일: 직접 1,003 ↔ 출처 없는 방문 913, 합계 1,451 ↔ 방문 1,361).
--    여기서는 방문(세션) 하나를 한 칸에만 넣는다.
--      · 방문의 출처 = 그 방문의 «처음 연 쪽» 행의 ref (사이트 안 이동은 ref 가 null 이라 첫 행만 본다)
--      · 방문의 꼬리표 = 그 방문에서 처음 나온 src (꼬리표는 첫 쪽 주소에만 있다)
--      · 로봇으로 보이는 방문은 뺀다 — 컴퓨터 · 출처 없음 · 꼬리표 없음 · 한 쪽만 · 구역 머묾 없음.
--        (2026-10-27 읽어 본 «컴퓨터·출처 없음·한 쪽» 이 수집기였다. 몇 건 뺐는지는 bots 로 알려 준다 — 조용히 빼지 않는다)
--      · 예약 = 그 방문이 예약 페이지(/booking)까지 갔나, 카톡 = 카톡 상담 단추를 눌렀나
--    관리자만 부른다 (auth.uid() 없으면 거절). 날짜 창은 admin_analytics 와 같은 규칙(오늘 빼기 포함).
--    시험: .backups/tests/pgrun/pageviewsrc.test.mjs · .backups/tests/pageviewsrcui.test.mjs
--
-- ⚠ admin_analytics 는 안 건드린다. 그 안의 refs 는 이제 화면이 안 쓴다(틀린 숫자를 더는 안 보여준다).

alter table public.pageviews add column if not exists src text;

drop function if exists public.log_pageview(text, text, boolean, text);
create or replace function public.log_pageview(p_path text, p_ref text, p_mobile boolean, p_sid text, p_src text default null)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_path is null or length(p_path) = 0 or length(p_path) > 200 then return; end if;
  insert into public.pageviews (path, ref, mobile, sid, src)
  values (
    left(split_part(p_path, '?', 1), 200),
    nullif(left(coalesce(p_ref, ''), 100), ''),
    coalesce(p_mobile, false),
    nullif(left(coalesce(p_sid, ''), 40), ''),
    nullif(left(regexp_replace(lower(coalesce(p_src, '')), '[^a-z0-9_-]', '', 'g'), 30), '')
  );
end; $$;
revoke all on function public.log_pageview(text, text, boolean, text, text) from public;
grant execute on function public.log_pageview(text, text, boolean, text, text) to anon, authenticated;

create or replace function public.admin_sources(p_days integer default 30, p_skip_today boolean default false)
returns jsonb language plpgsql security definer set search_path to 'public', 'pg_temp' as $$
declare
  n_days int := least(greatest(coalesce(p_days, 30), 1), 365);
  kst_today date := (now() at time zone 'Asia/Seoul')::date;
  last_day date := case when coalesce(p_skip_today, false) then kst_today - 1 else kst_today end;
  first_day date := last_day - (n_days - 1);
  res jsonb;
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;

  with r as (
    select coalesce(sid, 'row-' || id::text) as s, ts, id, path, ref, src, mobile
      from public.pageviews
     where ts >= first_day::timestamp at time zone 'Asia/Seoul'
       and ts <  (last_day + 1)::timestamp at time zone 'Asia/Seoul'
  ), v as (
    select s,
           (array_agg(ref order by ts, id))[1] as ref,
           (array_agg(src order by ts, id) filter (where src is not null))[1] as src,
           bool_or(mobile) as mobile,
           count(*) filter (where path not like '%#%') as pages,
           count(*) filter (where path like '%#%') as marks,
           bool_or(path like '/booking%') as bk,
           bool_or(path like '%#kakao-chat') as kk
      from r group by s
  ), w as (
    select v.*, (not mobile and ref is null and src is null and pages <= 1 and marks = 0) as bot from v
  )
  select jsonb_build_object(
    'days', n_days,
    'skip_today', coalesce(p_skip_today, false),
    'last_day', last_day,
    'visits', (select count(*) from w),
    'bots', (select count(*) from w where bot),
    'refs', coalesce((
      select jsonb_agg(t) from (
        select ref, count(*) as visits, count(*) filter (where bk) as booking, count(*) filter (where kk) as kakao
          from w where not bot group by ref order by count(*) desc, ref limit 60) t), '[]'::jsonb),
    'tags', coalesce((
      select jsonb_agg(t) from (
        select src as tag, count(*) as visits, count(*) filter (where bk) as booking, count(*) filter (where kk) as kakao
          from w where not bot and src is not null group by src order by count(*) desc, src limit 30) t), '[]'::jsonb)
  ) into res;
  return res;
end$$;
revoke all on function public.admin_sources(integer, boolean) from public, anon;
grant execute on function public.admin_sources(integer, boolean) to authenticated;
