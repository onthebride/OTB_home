// 신부 셀렉 화면의 사진 (Supabase Edge Function, Deno) — 하는 일은 handler.js 에 있다.
// 배포: npx supabase functions deploy select-photos --project-ref cthpxcgesorvtgjdgrtu --no-verify-jwt
//   (신부 화면이 그냥 <img>·fetch 로 부르므로 JWT 를 받지 않는다. 대신 예약 id 로만, 그 예약 폴더만 본다)
// DB 는 service_role 로만 부른다 — svc_select_* 는 anon 에게 닫혀 있다.
import { makeHandler } from './handler.js';

const SUPA = Deno.env.get('SUPABASE_URL')!;
const KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

const rpc = async (name: string, args: Record<string, unknown>) => {
  const r = await fetch(`${SUPA}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  if (!r.ok) throw new Error(`${name} ${r.status} ${(await r.text()).slice(0, 200)}`);
  return r.json();
};

// 접수 복사(?job=1)는 DB 만 부른다 — 푸시와 같은 비밀 값 (private.solapi push_secret = 함수 비밀 PUSH_SECRET)
Deno.serve(makeHandler({ rpc, secret: Deno.env.get('PUSH_SECRET') || '' }));
