/* ===== 디지털 앨범 (2026-12-29 대표 4631 «앨범 페이지 확정되면 디지털앨범으로도 다운로드 … 언제든 열어볼 수 있게») =====
   앨범 순서대로 책장을 넘겨 보는 HTML 파일 하나 (4675 «PDF는 영 안예쁘네» · 4689 «책장넘어가듯이»).
   사진을 파일 안에 다 넣어, 받아 두면 인터넷 없이도 · 보정본이 지워진 뒤에도 열린다. 크게 보기 크기(2048)라 40장 17MB쯤 — 인화용이 아니다.
   아이폰 「파일」 앱은 저장한 HTML 의 스크립트를 끈다. 그래서 책장은 스크립트 없이 CSS 만으로 넘긴다 — 옆으로 민 만큼을 책장 각도에 묶는다(scroll-timeline).
   그 앱은 위쪽 막대만큼 화면을 아래로 밀어 놓고 높이는 화면 전체로 알려 준다(대표 4696·4702 — 세로로 밀리거나 아래로 붙었다). 물어볼 길이 없어,
   스크립트가 꺼져 있으면 그 앱으로 보고 막대 높이(--bar)를 빼고 가운데를 잡는다 · 세로로는 안 밀리게(touch-action).
   세우면 한 장씩, 눕히거나 컴퓨터면 펼친 책(1쪽은 오른쪽). 그걸 모르는 옛 브라우저에서는 그냥 옆으로 밀어 넘긴다. 스크립트는 단추·화살표 키만 거든다.
   신부님 화면(retouch.js)과 관리자 「앨범」(admin.js)이 같이 쓴다. 글은 부르는 쪽에서 — 여기서는 까닭만(changed · closed · net · list) 던진다 */
(function () {
  // 페이지마다 넣을 사진. 빈 페이지는 안내한 대로 남은 사진을 시간 순서대로 · 순서를 안 정했으면 전부 시간 순서대로
  function plan(l, files) {
    const ok = files.filter((f) => !((l && l.skip) || []).includes(f));
    if (!l || !l.pages) return ok;
    const rest = ok.filter((f) => !l.pages.includes(f));
    return l.pages.map((f) => f || rest.shift() || '').filter(Boolean);
  }

  async function photo(u) {
    for (let k = 0; ; k++) {
      let st = 0;
      try { const r = await fetch(u); st = r.status; if (r.ok) return new Uint8Array(await r.arrayBuffer()); } catch { /* 다시 */ }
      if (st === 409) throw new Error('changed');
      if (st === 403) throw new Error('closed');
      if (k === 3) throw new Error('net');
      await new Promise((r) => setTimeout(r, 1500 * (k + 1)));
    }
  }

  // 사진을 글자(base64)로. 바로 Blob 에 담아 폰의 메모리를 덜 쓴다
  function b64(b) {
    let s = '';
    for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
    return btoa(s);
  }
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  /* N 쪽 → 앞뒤 면 [표지, 빈 면, 1, 2, … N] 을 두 면씩 한 장(잎)으로. 펼치면 1쪽이 오른쪽 · 2-3쪽 · 4-5쪽 …
     눕히면 잎이 넘어가고(L 장), 세우면 면이 한 장씩 넘어간다(N 번). 자리는 전부 밀어 온 거리의 % 로 적는다 */
  function css(N) {
    const L = Math.ceil((N + 2) / 2), T = N % 2 ? L - 1 : L, pc = (v, t) => (v / t * 100).toFixed(4) + '%', rg = (i, t) => pc(i, t) + ' ' + pc(i + 1, t);
    let kf = '', land = '', port = '';
    // 가까운 장만 보인다(폰이 사진 40장을 한꺼번에 안 풀게). ⚠ 구간 밖을 «끝난 움직임» 에 맡기면 사파리는 맨 끝에서 지난 장이 다 보인다 — 처음부터 끝까지 적는다
    const vis = (n, a, b, t) => {
      kf += '@keyframes ' + n + '{' + (a > 0 ? '0%,' + pc(a, t) + '{visibility:hidden}' + pc(a + .001, t) : '0%')
        + (b < t ? ',' + pc(b, t) + '{visibility:visible}' + pc(b + .001, t) + ',100%{visibility:hidden}' : ',100%{visibility:visible}') + '}';
      return n;
    };
    for (let i = 0; i < L; i++) {
      const l = '.l' + i;
      land += l + '{--a:' + (L - i) + ';--b:' + (i + 1) + ';z-index:' + (L - i) + ';' + (i < T ? 'animation-range:' + rg(i, T) + ',' + rg(i, T) : 'animation:none') + '}'
        + l + ' .fc::before{' + (i < T ? 'animation-range:' + rg(i, T) : 'animation:none') + '}'
        + l + ' .f{animation-name:' + vis('f' + i, i - 2, i < T ? i + .5 : i + 2, T) + '}' + l + ' .b{animation-name:' + vis('b' + i, i + .5, i + 2.4, T) + '}';
    }
    for (let j = 0; j <= N; j++) {
      const p = '.p' + j, s = vis('s' + j, j - 2, j + 1, N), nth = '.s:nth-child(' + (j + 1) + '){left:';
      port += p + '{z-index:' + (N + 1 - j) + ';' + (j < N ? 'animation-name:sheet,' + s + ';animation-range:' + rg(j, N) + ',0% 100%' : 'animation-name:none,' + s) + '}'
        + p + '::before{' + (j < N ? 'animation-range:' + rg(j, N) : 'animation:none') + '}' + nth + j * 100 + 'vw}';
      land += nth + (j ? Math.floor(j / 2) + 1 : 0) * 100 + 'vw}';
    }
    return `
    *{box-sizing:border-box;margin:0;padding:0;-webkit-tap-highlight-color:transparent;touch-action:pan-x}
    html,body{overflow:hidden;overscroll-behavior:none;background:#e4e4e7}
    html{--bar:113px;--pad:36px}
    @media (max-height:846px){html{--bar:101px}}@media (max-height:740px){html{--bar:74px}}@media (min-width:700px){html{--bar:78px}}@media (max-height:500px){html{--bar:58px}}
    html.js{--bar:0px;--pad:76px}
    @media (max-aspect-ratio:1/1){html:not(.js),html:not(.js) body{background:#fff}}
    body{color:#18181b;font-family:-apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Malgun Gothic","Noto Sans KR",sans-serif;-webkit-text-size-adjust:100%;-webkit-user-select:none;user-select:none}
    .run{position:fixed;inset:0;container-type:size;overflow-x:auto;overflow-y:hidden;scroll-snap-type:x mandatory;scrollbar-width:none;overscroll-behavior-x:contain}.run::-webkit-scrollbar{display:none}
    .track{height:100%;display:flex}.stage,.book,.lf{display:contents}.snaps,.nav{display:none}
    .fc{position:relative;flex:0 0 100vw;height:100%;background:#fff;overflow:hidden;display:flex;align-items:center;justify-content:center;padding-bottom:var(--bar);scroll-snap-align:center;scroll-snap-stop:always}
    .fc>img{display:block;max-width:calc(100% - 28px);max-height:calc(100% - 96px);-webkit-user-drag:none}
    .fc small{position:absolute;left:0;right:0;bottom:calc(22px + var(--bar));text-align:center;font-size:.82rem;color:#a1a1aa}
    .cv{width:100%;display:flex;flex-direction:column;align-items:center;text-align:center}.cv img{width:46%;max-width:290px}.cv b{margin-top:34px;font-size:1.05rem;font-weight:600;letter-spacing:.02em}.cv p{margin-top:6px;font-size:.86rem;color:#71717a;letter-spacing:.06em}.cv img+p{margin-top:28px}
    .hint{position:absolute;left:0;right:0;bottom:calc(40px + var(--bar));text-align:center;font-size:.86rem;line-height:1.6;color:#71717a}
    @media (max-aspect-ratio:1/1){.fc.none{display:none}}
    @media (min-aspect-ratio:1/1){.fc{flex-basis:50vw}.fc.cover{flex-basis:100vw}.fc.b{scroll-snap-align:start}.fc.f:not(.cover){scroll-snap-align:none}.fc>img{max-width:100%;max-height:100%}.fc small,.hint{display:none}}
    @keyframes turn{to{transform:rotateY(-180deg)}}@keyframes sheet{to{transform:rotateY(-102deg)}}
    @keyframes zz{0%{z-index:var(--a)}.1%,99.9%{z-index:900}100%{z-index:var(--b)}}
    ${kf}@keyframes shade{0%,100%{opacity:0}50%{opacity:1}}@keyframes shade1{to{opacity:1}}
    @keyframes mid{0%{transform:translateX(-25%)}${pc(1,T)}{transform:none}${N%2?'':pc(T-1,T)+'{transform:none}'}100%{transform:${N%2?'none':'translateX(25%)'}}}
    @supports (animation-timeline:scroll()){
    .run{scroll-timeline:--run x}.track{display:block;position:relative}
    .stage{display:flex;align-items:center;justify-content:center;position:sticky;left:0;width:100vw;height:100%;overflow:hidden}
    .book{display:block;position:relative}
    .snaps{display:block;position:absolute;inset:0;z-index:2}.s{position:absolute;top:0;width:100vw;height:100%;scroll-snap-align:start;scroll-snap-stop:always}
    .fc{scroll-snap-align:none!important;position:absolute;inset:0;backface-visibility:hidden;-webkit-backface-visibility:hidden}
    .fc::before{content:'';position:absolute;inset:0;z-index:2;opacity:0;pointer-events:none}
    .fc::after{content:'';position:absolute;top:0;bottom:0;z-index:1;pointer-events:none}
    @media (max-aspect-ratio:1/1){
    .track{width:${(N+1)*100}vw}
    .book{width:100vw;height:100%;perspective:1500px;perspective-origin:60% calc(50% - var(--bar)/2)}
    .fc{visibility:hidden;transform-origin:0 50%;box-shadow:0 0 30px rgba(9,9,11,.28);animation:sheet linear(0,.24 10%,.43 25%,.65 50%,.84 75%,1) both,s0 linear both;animation-timeline:--run,--run}
    .fc::before{background:linear-gradient(to right,rgba(9,9,11,.02),rgba(9,9,11,.1) 45%,rgba(255,255,255,.12) 62%,rgba(9,9,11,.3));animation:shade1 linear both;animation-timeline:--run}
    .fc::after{left:0;width:22px;background:linear-gradient(to right,rgba(9,9,11,.16),rgba(9,9,11,.04) 50%,transparent)}
    ${port}}
    @media (min-aspect-ratio:1/1){
    .track{width:${(T+1)*100}vw}
    .stage{--pw:min(calc((100cqw - 56px)/2),calc((100cqh - var(--bar) - var(--pad))*14/11));--ph:calc(var(--pw)*11/14);padding-bottom:var(--bar)}.fc{padding-bottom:0}
    .book{width:calc(var(--pw)*2);height:var(--ph);perspective:2600px;animation:mid linear both;animation-timeline:--run}
    .lf{display:block;position:absolute;left:50%;top:0;width:50%;height:100%;transform-origin:0 50%;transform-style:preserve-3d;-webkit-transform-style:preserve-3d;animation:turn linear(0,.17 10%,.31 25%,.5 50%,.69 75%,.83 90%,1) both,zz linear both;animation-timeline:--run,--run}
    .fc{visibility:hidden;box-shadow:0 8px 26px rgba(9,9,11,.13);animation:f0 linear both;animation-timeline:--run}.fc.b{transform:rotateY(180deg)}.fc.none{background:#d9d9de}
    .fc>img{width:100%;height:100%;object-fit:contain}.cover .cv img{width:46%}
    .fc::before{animation:shade linear both;animation-timeline:--run}
    .fc.f::before{background:linear-gradient(to right,rgba(9,9,11,.04),rgba(255,255,255,.14) 55%,rgba(9,9,11,.34))}.fc.b::before{background:linear-gradient(to left,rgba(9,9,11,.04),rgba(255,255,255,.14) 55%,rgba(9,9,11,.34))}
    .fc::after{width:9%}.fc.f::after{left:0;background:linear-gradient(to right,rgba(9,9,11,.2),rgba(9,9,11,.05) 45%,transparent)}.fc.b::after{right:0;background:linear-gradient(to left,rgba(9,9,11,.2),rgba(9,9,11,.05) 45%,transparent)}
    .fc.cover::after{width:18px;background:linear-gradient(to right,rgba(9,9,11,.13),rgba(9,9,11,.02) 60%,rgba(9,9,11,.09) 78%,transparent)}
    ${land}}}
    @media (min-aspect-ratio:1/1){.js .book{margin-bottom:26px}.js .nav{display:flex;position:fixed;z-index:9;left:0;right:0;bottom:8px;align-items:center;justify-content:center;gap:14px;font-size:.88rem;font-variant-numeric:tabular-nums}}
    .nav button{width:48px;height:40px;border:0;background:none;font-size:1.5rem;color:inherit;cursor:pointer}.nav button:disabled{opacity:.25}.nav span{min-width:96px;text-align:center}`;
  }

  // 받은 파일 안에서 도는 것 — 단추 · 화살표 키 · 누르면 넘기기 · 돌렸을 때 이어 보기. 꺼져 있어도 밀어서 넘어간다
  const script = (N) => `(function(){var d=document,E=d.documentElement,$=function(i){return d.getElementById(i)},run=$('run'),N=${N},T=${N % 2 ? (N + 1) / 2 : N / 2 + 1},mq=matchMedia('(min-aspect-ratio:1/1)'),land=mq.matches,k=0,raf=0,to=0;
E.classList.add('js');function max(){return land?T:N}
function label(){$('pv').disabled=!k;$('nx').disabled=k>=max();var a=k*2-2,b=k*2-1;$('no').textContent=!k?'표지':[a,b].filter(function(p){return p>=1&&p<=N}).join(' · ')+' / '+N}
run.addEventListener('scroll',function(){if(mq.matches!==land)return;var n=Math.round(run.scrollLeft/run.clientWidth);if(n!==k){k=n;label()}},{passive:true});
function go(n){n=Math.max(0,Math.min(max(),n));var a=run.scrollLeft,b=n*run.clientWidth,t0=performance.now();to=n;if(a===b)return;cancelAnimationFrame(raf);run.style.scrollSnapType='none';
(function f(t){var p=Math.min(1,Math.max(0,(t-t0)/850)),e=p<.5?2*p*p:1-Math.pow(-2*p+2,2)/2;run.scrollLeft=a+(b-a)*e;if(p<1)raf=requestAnimationFrame(f);else{raf=0;run.style.scrollSnapType=''}})(t0)}
function step(s){go((raf?to:k)+s)}
$('pv').onclick=function(){step(-1)};$('nx').onclick=function(){step(1)};run.addEventListener('click',function(e){step(e.clientX>innerWidth/2?1:-1)});
d.addEventListener('keydown',function(e){if(e.key==='ArrowRight'||e.key===' '){e.preventDefault();step(1)}if(e.key==='ArrowLeft'){e.preventDefault();step(-1)}});
function flip(){if(mq.matches===land)return;var p=k;land=mq.matches;k=land?(p?Math.floor(p/2)+1:0):(p?Math.max(1,p*2-2):0);run.scrollLeft=k*run.clientWidth;label()}
mq.addEventListener?mq.addEventListener('change',flip):mq.addListener(flip);label();window.__go=go})()`;

  function book(shots, logo, { title, name, date }) {
    const N = shots.length, F = [0, -1], parts = [];
    for (let i = 1; i <= N; i++) F.push(i);
    if (F.length % 2) F.push(-1);
    parts.push('<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>', esc(title), '</title><style>', css(N),
      '</style></head><body><div class="run" id="run"><div class="track"><div class="stage"><div class="book">');
    F.forEach((x, i) => {
      if (i % 2 === 0) parts.push('<div class="lf l' + i / 2 + '">');
      parts.push('<div class="fc ' + (i % 2 ? 'b' : 'f') + (x < 0 ? ' none">' : ' p' + x + (x ? '">' : ' cover">')));
      if (x > 0) parts.push('<img alt="' + x + '페이지" src="data:image/jpeg;base64,', shots[x - 1], '"><small>' + x + '</small>');
      if (x === 0) parts.push('<div class="cv"><img alt="온더브라이드" src="data:image/png;base64,', logo, '">' + (name ? '<b>' + esc(name) + '</b>' : '') + (date ? '<p>' + esc(date) + '</p>' : '') + '</div><p class="hint">옆으로 밀어 넘겨 보세요<br>휴대폰을 눕히면 펼친 앨범으로 보입니다</p>');
      parts.push(i % 2 ? '</div></div>' : '</div>');
    });
    parts.push('</div></div><div class="snaps" aria-hidden="true">' + '<i class="s"></i>'.repeat(N + 1) + '</div></div></div>',
      '<div class="nav"><button id="pv" aria-label="앞 페이지">‹</button><span id="no"></span><button id="nx" aria-label="다음 페이지">›</button></div><script>', script(N), '</scr' + 'ipt></body></html>');
    return new Blob(parts, { type: 'application/octet-stream' });   // 화면에서 바로 열지 않고 파일로 받게
  }

  // u = 엣지 함수 주소 + 열쇠 · files = 보정본 목록 · v = 목록 판 · pages = 쪽마다 사진 이름. 네 장씩 같이 받는다
  async function make({ u, files, v, pages, title, name, date, step }) {
    if (!pages.length || pages.some((f) => !files.includes(f))) throw new Error('list');
    const out = []; let next = 0, done = 0;
    const work = async () => {
      while (next < pages.length) {
        const i = next++;
        out[i] = new Blob([b64(await photo(u + '&rtbig=' + files.indexOf(pages[i]) + '&v=' + encodeURIComponent(v)))]);
        step(++done, pages.length);
      }
    };
    step(0, pages.length);
    const logo = b64(await photo('/assets/logo-black.png'));
    await Promise.all([work(), work(), work(), work()]).catch((e) => { next = pages.length; throw e; });
    return book(out, logo, { title, name, date });
  }

  window.OTB_ALBUM = { plan, make };
})();
