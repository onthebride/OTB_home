-- 웹 셀렉 — 접수 되돌리기 뒤 다시 접수 (2026-12-27 대표 4268)
-- 바꾸는 것 둘, 표·권한은 그대로
--   private.select_ctx  : closed 는 한 번도 접수하지 않은 예약에만
--   public.select_info  : 그때는 deadline 을 내보내지 않는다 (화면은 deadline 이 없으면 기한 줄을 안 적는다)
-- 바탕: select_ctx = 20261217e · select_info = 20261218a

create or replace function private.select_ctx(p_booking_id uuid)
returns jsonb language plpgsql stable security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare b public.bookings; l public.dropbox_links; sent date; rule jsonb; st public.select_state; o private.select_opts; state text;
  today date := (now() at time zone 'Asia/Seoul')::date; allow boolean;
begin
  select * into b from public.bookings where id = p_booking_id;
  if not found or b.status = '취소' then return jsonb_build_object('state', 'none'); end if;
  allow := b.wedding_date >= date '2027-01-01' or exists (select 1 from private.select_allow a where a.booking_id = p_booking_id);
  select * into l from public.dropbox_links where booking_id = p_booking_id order by created_at desc limit 1;
  select (min(ob.created_at) at time zone 'Asia/Seoul')::date into sent
    from private.alimtalk_outbox ob where ob.booking_id = p_booking_id and ob.template = 'E' and ob.status = 'completed';
  if sent is null and l.booking_id is not null then sent := (l.created_at at time zone 'Asia/Seoul')::date; end if;
  rule := private.select_rule(b.wedding_date, sent, today);
  select * into st from public.select_state where booking_id = p_booking_id;
  select * into o from private.select_opts where booking_id = p_booking_id;
  state := case
    when not allow then 'old'
    when not (coalesce(b.balance_paid, false) and b.download_link is not null) then 'wait'
    when st.submitted_at is not null then 'done'
    when l.booking_id is null then 'nofolder'
    when not (rule->>'open')::boolean and coalesce(st.submit_n, 0) = 0 then 'closed'
    else 'open' end;
  return jsonb_build_object('state', state, 'root', case when allow then l.path end, 'rule', rule,
    'wedding_date', b.wedding_date, 'albums', private.select_albums(p_booking_id),
    'picks', to_jsonb(coalesce(st.picks, '{}')), 'finals', to_jsonb(coalesce(st.finals, '{}')),
    'strength', st.strength, 'memo', st.memo, 'submitted_at', st.submitted_at, 'submit_n', coalesce(st.submit_n, 0),
    'fast', coalesce(o.fast, false), 'albums_add', coalesce(o.albums_add, 0), 'album_pages', coalesce(o.album_pages, true),
    'can_edit', state = 'done' and l.booking_id is not null and (rule->>'open')::boolean);
end $$;

create or replace function public.select_info(p_booking_id uuid)
returns jsonb language plpgsql stable security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare x jsonb := private.select_ctx(p_booking_id); pr jsonb := private.select_prices();
begin
  if x->>'state' = 'none' then return null; end if;
  if x->>'state' = 'old' then return jsonb_build_object('state', 'old'); end if;
  return jsonb_build_object(
    'state', x->>'state', 'wedding_date', x->'wedding_date',
    'new_rule', x->'rule'->'new_rule',
    'deadline', case when x->>'state' = 'open' and not (x->'rule'->>'open')::boolean then null else x->'rule'->'deadline' end, 'fee', x->'rule'->'fee',
    'base_count', pr->'base', 'unit', pr->'unit', 'fast_fee', pr->'fast', 'album_fee', pr->'album', 'albums', x->'albums',
    'picks', x->'picks', 'finals', x->'finals', 'strength', x->'strength', 'memo', x->'memo',
    'fast', x->'fast', 'albums_add', x->'albums_add', 'album_pages', x->'album_pages',
    'submitted_at', x->'submitted_at', 'submit_n', x->'submit_n', 'can_edit', x->'can_edit',
    'rt', case when x->>'state' = 'done' then private.rt_public(p_booking_id) end);
end $$;
