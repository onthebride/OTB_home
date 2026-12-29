/* ===== 디지털 앨범 (2026-12-29 대표 4631 «앨범 페이지 확정되면 디지털앨범으로도 다운로드 … 언제든 열어볼 수 있게») =====
   앨범 순서대로 한 쪽에 사진 한 장씩, 화면에서 보는 PDF 파일 하나. 받아 두면 인터넷 없이도 · 보정본이 지워진 뒤에도 열린다.
   쪽은 앨범과 같은 14×11인치 흰 바탕에 비율대로. 사진은 크게 보기 크기(2048)를 그대로 담아 가볍다 (40장 13MB쯤 — 인화용이 아니다).
   PDF 에 「두 쪽씩 · 1쪽은 오른쪽」 을 적어 두어, 그걸 따르는 프로그램에서는 진짜 앨범처럼 펼쳐진다. 폰에서는 한 장씩.
   신부님 화면(retouch.js)과 관리자 「앨범」(admin.js)이 같이 쓴다. 글은 부르는 쪽에서 — 여기서는 까닭만(changed · closed · net · list) 던진다 */
(function () {
  const W = 14 * 72, H = 11 * 72;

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

  // JPG 의 가로·세로·색 칸 수
  function size(b) {
    for (let p = 2; p + 9 < b.length && b[p] === 0xff;) {
      const m = b[p + 1];
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { h: b[p + 5] << 8 | b[p + 6], w: b[p + 7] << 8 | b[p + 8], n: b[p + 9] };
      p += 2 + (b[p + 2] << 8 | b[p + 3]);
    }
    throw new Error('net');
  }

  /* 물건 번호: 1 목록 · 2 쪽 묶음 · 3 제목 · 그 뒤 쪽마다 셋(쪽 · 사진 · 그리기 명령). 끝의 xref 에 각 물건이 몇 바이트째인지 */
  function pdf(shots, title) {
    const enc = new TextEncoder(), parts = [], offs = []; let len = 0;
    const put = (x) => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); len += b.length; };
    const obj = (n, ...xs) => { offs[n] = len; put(n + ' 0 obj\n'); xs.forEach(put); put('\nendobj\n'); };
    const hex = [...title].map((c) => c.charCodeAt(0).toString(16).padStart(4, '0')).join('');
    put('%PDF-1.4\n%âãÏÓ\n');
    obj(1, '<< /Type /Catalog /Pages 2 0 R /PageLayout /TwoPageRight >>');
    obj(2, '<< /Type /Pages /Kids [' + shots.map((_, i) => (4 + 3 * i) + ' 0 R').join(' ') + '] /Count ' + shots.length + ' /MediaBox [0 0 ' + W + ' ' + H + '] >>');
    obj(3, '<< /Title <feff' + hex + '> /Author (ontheBride) >>');
    shots.forEach((b, i) => {
      const s = size(b), k = Math.min(W / s.w, H / s.h), w = s.w * k, h = s.h * k, p = 4 + 3 * i;
      const cmd = 'q ' + [w, 0, 0, h, (W - w) / 2, (H - h) / 2].map((v) => v.toFixed(2)).join(' ') + ' cm /P Do Q';
      obj(p, '<< /Type /Page /Parent 2 0 R /Resources << /XObject << /P ' + (p + 1) + ' 0 R >> >> /Contents ' + (p + 2) + ' 0 R >>');
      obj(p + 1, '<< /Type /XObject /Subtype /Image /Width ' + s.w + ' /Height ' + s.h + ' /ColorSpace /Device' + (s.n === 1 ? 'Gray' : 'RGB') + ' /BitsPerComponent 8 /Filter /DCTDecode /Length ' + b.length + ' >>\nstream\n', b, '\nendstream');
      obj(p + 2, '<< /Length ' + cmd.length + ' >>\nstream\n' + cmd + '\nendstream');
    });
    const n = 4 + 3 * shots.length, at = len;
    put('xref\n0 ' + n + '\n0000000000 65535 f \n' + offs.slice(1).map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join(''));
    put('trailer\n<< /Size ' + n + ' /Root 1 0 R /Info 3 0 R >>\nstartxref\n' + at + '\n%%EOF\n');
    return new Blob(parts, { type: 'application/pdf' });
  }

  // u = 엣지 함수 주소 + 열쇠 · files = 보정본 목록 · v = 목록 판 · pages = 쪽마다 사진 이름. 네 장씩 같이 받는다
  async function make({ u, files, v, pages, title, step }) {
    if (!pages.length || pages.some((f) => !files.includes(f))) throw new Error('list');
    const out = []; let next = 0, done = 0;
    const work = async () => {
      while (next < pages.length) {
        const i = next++;
        out[i] = await photo(u + '&rtbig=' + files.indexOf(pages[i]) + '&v=' + encodeURIComponent(v));
        step(++done, pages.length);
      }
    };
    step(0, pages.length);
    await Promise.all([work(), work(), work(), work()]).catch((e) => { next = pages.length; throw e; });
    return pdf(out, title);
  }

  window.OTB_ALBUM = { plan, make };
})();
