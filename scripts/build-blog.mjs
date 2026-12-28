// ============================================================
//  온더브라이드 블로그 정적 생성기 (무의존 · Node 18+)
//
//  blog/content/*.md (프론트매터 + 마크다운) → 진짜 HTML 페이지로 변환.
//  AI SEO를 위해 본문이 HTML에 그대로 박히고, JSON-LD 구조화데이터
//  (BlogPosting · BreadcrumbList · FAQPage), 시맨틱 마크업, 답변-우선
//  요약 박스, sitemap.xml, robots.txt(AI 크롤러 허용)를 함께 생성한다.
//
//  실행:  node scripts/build-blog.mjs
//  설치 필요 없음(외부 패키지 0개).
// ============================================================
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FAQ, FAQ_UPDATED } from './faq-data.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

// ---- 사이트 설정 ------------------------------------------------
// ⚠️ 실제 도메인으로 바꾸세요. canonical·OG·sitemap 절대주소에 쓰입니다.
const SITE = {
  origin: 'https://onthebride.com',           // ← 실제 도메인 확정 후 수정
  brand: '온더브라이드',
  brandEn: 'ONTHEBRIDE',
  blogName: '온더브라이드 블로그',
  tagline: '본식스냅 정보와 웨딩 준비 가이드',
  logo: '/assets/logo-black.png',
  /* 링크 미리보기 그림 (대표 2026-10-11 «쓰레드 … 링크 걸면 사진이 안나오고 로고가 잘려서 나오는데»).
     로고는 가로로 너무 길어(1010×219) 쓰레드·카톡이 칸에 맞춰 잘랐다. 자기 cover 가 없는 글은 이 사진을 쓴다.
     카톡은 가로 2.31:1 로 가운데만 보여 위아래 55px 씩 잘린다(10/12 대표 «로고가 쪼끔 짤리네») — 로고는 그 안쪽.
     ⚠ 그림을 바꾸면 파일 이름도 바꾼다 — 쓰레드·페이스북·카톡은 그림 주소로 기억한다 */
  ogDefault: '/assets/og/onthebride-20261012.jpg',
  ogDefaultSize: [1200, 630],
  ogDefaultAlt: '스테인드글라스 창 아래의 신랑·신부 — 온더브라이드 본식스냅',
  locale: 'ko_KR',
  instagram: 'https://www.instagram.com/onthebride/',
  email: 'onthebride@naver.com',
  // 홈 문의하기 큰 단추·가격 칸 「카톡 문의」 와 같은 채널. 카톡이 주 상담 창구다 (대표 2026-10-05)
  kakao: 'https://pf.kakao.com/_SeRsK/chat',
};

const CONTENT_DIR = path.join(ROOT, 'blog', 'content');
const POSTS_OUT = path.join(ROOT, 'blog', 'posts');
const BLOG_INDEX = path.join(ROOT, 'blog', 'index.html');

// ---- 유틸 -------------------------------------------------------
const esc = (s = '') => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const attr = (s = '') => esc(s).replace(/"/g, '&quot;');
const stripMd = (s = '') => String(s)
  .replace(/`([^`]+)`/g, '$1')
  .replace(/\*\*([^*]+)\*\*/g, '$1')
  .replace(/\*([^*]+)\*/g, '$1')
  .replace(/_([^_]+)_/g, '$1')
  .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
  .trim();
const abs = (p) => (p && p.startsWith('http')) ? p : SITE.origin + (p && p.startsWith('/') ? p : '/' + (p || ''));
// <script> 안 JSON-LD 안전 삽입
const ld = (obj) => JSON.stringify(obj, null, 2).replace(/</g, '\\u003c');

function fmtDateK(iso) {
  if (!iso) return '';
  const d = new Date(iso + (iso.length <= 10 ? 'T00:00:00' : ''));
  if (isNaN(d)) return iso;
  const wd = ['일', '월', '화', '수', '목', '금', '토'][d.getDay()];
  return `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일 (${wd})`;
}

// ---- 프론트매터 파서 (간단 key: value, faq는 본문에서 추출) --------
function parseFront(raw) {
  const m = raw.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!m) return { meta: {}, body: raw };
  const meta = {};
  for (const line of m[1].split('\n')) {
    const mm = line.match(/^([a-zA-Z_]+):\s*(.*)$/);
    if (!mm) continue;
    const key = mm[1];
    let val = mm[2].trim();
    if (key === 'tags') meta.tags = val ? val.split(',').map((t) => t.trim()).filter(Boolean) : [];
    else meta[key] = val;
  }
  return { meta, body: m[2] };
}

/* ---- 유튜브 아이디 뽑기 (대표 2026-09-22) ----------------------
   대표가 주소를 통째로 붙여넣으실 수 있게 한다. 주소 모양이 네 가지나 된다 —
   youtu.be/xxx · watch?v=xxx · shorts/xxx · embed/xxx.
   「아이디만 적어주세요」라고 해두면 그걸 지키느라 한 번 더 손이 간다.
   ⚠ 아이디는 영문·숫자·-·_ 만 쓴다. 이상한 게 오면 **아무것도 안 넣는다** —
     그대로 끼우면 남의 주소를 페이지에 박는 길이 된다 */
function ytId(s) {
  const v = String(s || '').trim();
  if (!v) return '';
  const m = v.match(/(?:youtu\.be\/|v=|\/shorts\/|\/embed\/)([A-Za-z0-9_-]{6,20})/)
    || v.match(/^([A-Za-z0-9_-]{6,20})$/);
  return m ? m[1] : '';
}
/* 「2:30」 처럼 적으신 길이를 검색엔진이 읽는 모양(PT2M30S)으로 바꾼다.
   ⚠ 안 적으셔도 된다 — 없으면 그 칸을 아예 안 넣는다 */
function isoDur(s) {
  const v = String(s || '').trim();
  if (!v) return '';
  if (/^PT/i.test(v)) return v.toUpperCase();
  const p = v.split(':').map((x) => parseInt(x, 10));
  if (p.some((x) => !Number.isFinite(x))) return '';
  const [h, m, sec] = p.length === 3 ? p : [0, p[0] || 0, p[1] || 0];
  return 'PT' + (h ? h + 'H' : '') + (m ? m + 'M' : '') + (sec ? sec + 'S' : '');
}
/* 영상 올린 때(uploadDate) — 구글은 「날짜 + 시각 + 시간대」 를 원한다 (2026-10-10).
   서치 콘솔이 대표께 「datetime 속성(uploadDate)에 시간대가 누락됨 · datetime 값이 잘못됨」 메일을 보냈다.
   날짜만(2026-10-06) 적어 내보내서다.
   · 2026-10-06T20:36:30+09:00 처럼 다 적었으면 그대로
   · 시간대가 없으면(2026-10-06T20:36:30) 서울(+09:00)을 붙인다
   · 날짜만 있으면 그날 0시 서울로 — 모르는 시각을 지어내지 않는다
   · 그 밖의 모양이면 **짓기를 멈춘다.** 깨진 값을 내보내면 또 경고가 온다
   ⚠ 진짜 올린 때는 유튜브 watch 페이지의 uploadDate 에 있다. video_date 에 서울 시각으로 옮겨 적는다 */
function isoDateTime(s, what) {
  const v = String(s || '').trim();
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(Z|[+-]\d{2}:\d{2})$/.test(v)) return v;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(v)) return v + '+09:00';
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v + 'T00:00:00+09:00';
  throw new Error(`${what}: 날짜 모양이 이상합니다 — 「${v}」 (예: 2026-10-06 또는 2026-10-06T20:36:30+09:00)`);
}

// ---- 인라인 마크다운 -------------------------------------------
function inline(t) {
  t = esc(t);
  t = t.replace(/`([^`]+)`/g, (_, c) => `<code>${c}</code>`);
  t = t.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, a, s) => `<img src="${attr(s)}" alt="${attr(a)}" loading="lazy" />`);
  t = t.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, x, u) => {
    const ext = /^https?:\/\//.test(u) && !u.includes('onthebride');
    return `<a href="${attr(u)}"${ext ? ' target="_blank" rel="noopener"' : ''}>${x}</a>`;
  });
  t = t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  t = t.replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, '$1<em>$2</em>');
  return t;
}

// ---- 블록 마크다운 → HTML (+ FAQ 추출) --------------------------
const FAQ_TITLES = ['자주 묻는 질문', '자주하는 질문', 'faq', 'q&a', '자주 하는 질문'];
function mdToHtml(md) {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const blocks = [];
  let i = 0;
  const special = /^(#{1,4}\s|>\s?|\d+\.\s|[-*]\s|(?:---|\*\*\*|___)\s*$)/;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    let m;
    if ((m = line.match(/^(#{1,4})\s+(.*)$/))) { blocks.push({ type: 'h', level: m[1].length, text: m[2].trim() }); i++; continue; }
    if (/^(?:---|\*\*\*|___)\s*$/.test(line)) { blocks.push({ type: 'hr' }); i++; continue; }
    if (/^>\s?/.test(line)) {
      const buf = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) { buf.push(lines[i].replace(/^>\s?/, '')); i++; }
      // 줄바꿈을 살린다 — 문단과 같다. 「하나. / 둘.」처럼 줄을 나눠 강조하는 자리가 있다
      blocks.push({ type: 'quote', lines: buf.slice(), text: buf.join(' ') }); continue;
    }
    if (/^\d+\.\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i])) { items.push(lines[i].replace(/^\d+\.\s+/, '')); i++; }
      blocks.push({ type: 'ol', items }); continue;
    }
    if (/^[-*]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i])) { items.push(lines[i].replace(/^[-*]\s+/, '')); i++; }
      blocks.push({ type: 'ul', items }); continue;
    }
    if (/^!\[[^\]]*\]\([^)]+\)\s*$/.test(line)) { blocks.push({ type: 'img', text: line.trim() }); i++; continue; }
    const buf = [line]; i++;
    while (i < lines.length && lines[i].trim() && !special.test(lines[i])) { buf.push(lines[i]); i++; }
    blocks.push({ type: 'p', text: buf.join(' '), lines: buf.slice() });
  }

  const faq = [];
  let inFaq = false, curQ = null;
  const out = [];
  for (const b of blocks) {
    if (b.type === 'h') {
      const norm = b.text.toLowerCase().replace(/\s+/g, ' ').trim();
      if (b.level === 2) inFaq = FAQ_TITLES.some((t) => norm === t || norm.includes(t));
      if (inFaq && b.level === 3) { curQ = { q: stripMd(b.text), a: '' }; faq.push(curQ); }
      out.push(`<h${b.level} id="${slugifyHeading(b.text)}">${inline(b.text)}</h${b.level}>`);
    } else if (b.type === 'p') {
      if (inFaq && curQ && !curQ.a) curQ.a = stripMd(b.text);
      // 문단 내 줄바꿈은 <br>로 보존(에세이 형식)
      out.push('<p>' + (b.lines || [b.text]).map((l) => inline(l)).join('<br>\n') + '</p>');
    } else if (b.type === 'ul') {
      out.push(`<ul>${b.items.map((x) => `<li>${inline(x)}</li>`).join('')}</ul>`);
    } else if (b.type === 'ol') {
      out.push(`<ol>${b.items.map((x) => `<li>${inline(x)}</li>`).join('')}</ol>`);
    } else if (b.type === 'quote') {
      out.push(`<blockquote>${(b.lines || [b.text]).map((l) => inline(l)).join('<br>\n')}</blockquote>`);
    } else if (b.type === 'img') {
      out.push(`<figure>${inline(b.text)}</figure>`);
    } else if (b.type === 'hr') {
      out.push('<hr />');
    }
  }
  return { html: out.join('\n'), faq };
}
function slugifyHeading(t) {
  return stripMd(t).toLowerCase().replace(/[^\w가-힣]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
}

// ---- 공통 헤더/푸터 --------------------------------------------
// 메인 사이트 헤더와 동일한 구조·클래스(.site-header). 블로그는 히어로가 없어 항상 솔리드.
function siteHeader() {
  return `<header class="site-header">
    <nav class="nav">
      <a href="/" class="brand"><img src="${SITE.logo}" alt="${attr(SITE.brand)}" class="brand-logo brand-logo-dark" /></a>
      <button class="nav-toggle" aria-label="메뉴 열기"><span></span><span></span><span></span></button>
      <ul class="nav-menu">
        <li><a href="/gallery">갤러리</a></li>
        <li><a href="/reviews">후기</a></li>
        <li><a href="/price">가격</a></li>
        <li><a href="/event">이벤트</a></li>
        <li><a href="/blog" aria-current="page">블로그</a></li>
        <li><a href="/#contact">문의</a></li>
        <li><a href="/booking" class="nav-cta">예약하기</a></li>
      </ul>
    </nav>
  </header>`;
}
function siteFooter() {
  return `<footer class="blog-footer">
    <div class="blog-footer-inner">
      <p class="bf-brand">${esc(SITE.brand)} · ${esc(SITE.brandEn)}</p>
      <p class="bf-links">
        <a href="/">홈</a> · <a href="/blog">블로그</a> · <a href="/reviews">후기</a> · <a href="/price">가격</a> · <a href="/faq">자주 묻는 질문</a> ·
        <a href="/booking">예약</a> · <a href="${SITE.instagram}" target="_blank" rel="noopener">인스타그램</a>
      </p>
      <p class="bf-copy">© 2014 ${esc(SITE.brandEn)}. All rights reserved.</p>
    </div>
  </footer>
  <script>(function(){var t=document.querySelector('.nav-toggle'),m=document.querySelector('.nav-menu');if(t&&m){t.addEventListener('click',function(){m.classList.toggle('open');});m.querySelectorAll('a').forEach(function(a){a.addEventListener('click',function(){m.classList.remove('open');});});}})();</script>`;
}
function headCommon({ title, description, canonical, image, type = 'website', published, modified }) {
  const img = abs(image || SITE.ogDefault);
  // 기본 그림은 크기를 안다 — 적어 두면 처음 거는 사람에게도 그림이 바로 뜬다 (메타 안내). cover 는 크기를 몰라 안 적는다
  const imgMeta = image ? '' : `\n  <meta property="og:image:width" content="${SITE.ogDefaultSize[0]}" />` +
    `\n  <meta property="og:image:height" content="${SITE.ogDefaultSize[1]}" />` +
    `\n  <meta property="og:image:alt" content="${attr(SITE.ogDefaultAlt)}" />`;
  return `  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${esc(title)}</title>
  <meta name="description" content="${attr(description)}" />
  <link rel="canonical" href="${attr(canonical)}" />
  <meta name="robots" content="index, follow, max-image-preview:large" />
  <link rel="icon" type="image/png" href="/assets/favicon.png" />
  <meta property="og:type" content="${type}" />
  <meta property="og:site_name" content="${attr(SITE.blogName)}" />
  <meta property="og:locale" content="${SITE.locale}" />
  <meta property="og:title" content="${attr(title)}" />
  <meta property="og:description" content="${attr(description)}" />
  <meta property="og:url" content="${attr(canonical)}" />
  <meta property="og:image" content="${attr(img)}" />${imgMeta}${published ? `\n  <meta property="article:published_time" content="${attr(published)}" />` : ''}${modified ? `\n  <meta property="article:modified_time" content="${attr(modified)}" />` : ''}
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${attr(title)}" />
  <meta name="twitter:description" content="${attr(description)}" />
  <meta name="twitter:image" content="${attr(img)}" />
  <link rel="alternate" type="application/rss+xml" title="${attr(SITE.blogName)}" href="${SITE.origin}/blog/rss.xml" />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@500;600&family=Noto+Serif+KR:wght@400;500;600;700&family=Noto+Sans+KR:wght@400;500;700&display=swap" rel="stylesheet" />
  <link rel="stylesheet" href="/blog.css?v=1" />`;
}

// ---- 포스트 페이지 ---------------------------------------------
function renderPost(post, allPosts) {
  const canonical = `${SITE.origin}/blog/posts/${post.slug}`;
  const { html, faq } = post.rendered;
  const related = allPosts.filter((p) => p.slug !== post.slug).slice(0, 3);

  const jsonldPost = {
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    headline: post.title,
    description: post.description,
    datePublished: post.date,
    dateModified: post.updated || post.date,
    /* 글은 모두 대표 1인칭이라 사람으로 둔다. 이름은 안 쓴다 (대표 2026-12-13 «대표는 그냥 대표로») */
    author: { '@type': 'Person', name: SITE.brand + ' 대표', jobTitle: '대표', worksFor: { '@type': 'Organization', name: SITE.brand, url: SITE.origin } },
    publisher: { '@type': 'Organization', name: SITE.brand, logo: { '@type': 'ImageObject', url: abs(SITE.logo) } },
    mainEntityOfPage: { '@type': 'WebPage', '@id': canonical },
    image: abs(post.cover || SITE.ogDefault),
    inLanguage: 'ko-KR',
    ...(post.tags && post.tags.length ? { keywords: post.tags.join(', ') } : {}),
  };
  const jsonldCrumb = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: '홈', item: SITE.origin + '/' },
      { '@type': 'ListItem', position: 2, name: '블로그', item: SITE.origin + '/blog' },
      { '@type': 'ListItem', position: 3, name: post.title, item: canonical },
    ],
  };
  /* 영상이 있으면 검색엔진에 「여기 영상이 있다」고 알린다 (대표 2026-09-22).
     ⚠ 구글·네이버는 영상 **안**을 못 읽는다. 이 딱지와 본문 글이 없으면 그 글은 거의 안 잡힌다.
       그래서 영상만 올리지 말고 글을 같이 적으시라고 안내한다.
     ⚠ duration 은 ISO 8601(PT2M30S)이다. video_len: 2:30 으로 적으시면 여기서 바꿔 넣는다.
     ⚠ 없는 칸은 아예 안 넣는다 — 빈 값을 넣으면 구조화자료가 깨진 것으로 잡힌다 */
  const jsonldVideo = post.videoId ? {
    '@context': 'https://schema.org',
    '@type': 'VideoObject',
    name: post.videoName || post.title,
    description: post.videoCap || post.description,
    thumbnailUrl: [`https://i.ytimg.com/vi/${post.videoId}/maxresdefault.jpg`],
    uploadDate: isoDateTime(post.videoDate || post.date, post.slug + ' 의 video_date'),
    embedUrl: `https://www.youtube-nocookie.com/embed/${post.videoId}`,
    contentUrl: `https://www.youtube.com/watch?v=${post.videoId}`,
    publisher: { '@type': 'Organization', name: SITE.brand, logo: { '@type': 'ImageObject', url: abs(SITE.logo) } },
    inLanguage: 'ko-KR',
    ...(post.videoDur ? { duration: post.videoDur } : {}),
  } : null;
  const jsonldFaq = faq.length ? {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faq.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })),
  } : null;

  const tagsHtml = (post.tags || []).map((t) => `<span class="post-tag">#${esc(t)}</span>`).join('');
  const summaryBox = post.summary
    ? `<aside class="post-tldr"><p class="tldr-label">한눈에</p><p>${inline(post.summary)}</p></aside>`
    : '';
  const coverHtml = post.cover
    ? `<figure class="post-cover"><img src="${attr(post.cover)}" alt="${attr(post.title)}" /></figure>` : '';
  /* 영상 (대표 2026-09-22 «그냥 블로그에 하나씩 올릴까?» → «응 만들어줘»).
     ⚠⚠ 유튜브를 그냥 끼우면 **보지도 않는 분에게** 1MB 가까이 받아오게 한다.
       그래서 사진 한 장에 ▶ 만 얹어 두고, 누르셨을 때 그때 부른다(아래 ytScript).
     ⚠ 표지 사진은 유튜브 것을 쓴다. maxres 가 없는 영상도 있어 hq 로 떨어지게 해둔다.
       cover: 를 적어두시면 그걸 먼저 쓴다.
     ⚠ 자동재생은 **누르신 뒤에만**이다. 소리가 먼저 나는 일은 없다. */
  const videoHtml = post.videoId ? `
      <figure class="post-video">
        <button type="button" class="pv-play" data-yt="${attr(post.videoId)}"
          aria-label="${attr(post.title)} 영상 재생">
          <img src="https://i.ytimg.com/vi/${attr(post.videoId)}/maxresdefault.jpg"
            onerror="this.onerror=null;this.src='https://i.ytimg.com/vi/${attr(post.videoId)}/hqdefault.jpg'"
            alt="${attr(post.title)}" loading="lazy" />
          <span class="pv-btn" aria-hidden="true">▶</span>
        </button>
        ${post.videoCap ? `<figcaption>${inline(post.videoCap)}</figcaption>` : ''}
      </figure>` : '';
  const relatedHtml = related.length ? `
    <section class="post-related">
      <h2>함께 보면 좋은 글</h2>
      <ul>${related.map((p) => `<li><a href="/blog/posts/${p.slug}">${esc(p.title)}</a></li>`).join('')}</ul>
    </section>` : '';
  // 하단 사진 그리드 + 갤러리(해당 예식장으로 검색된 채) 보러가기
  // 갤러리는 제 페이지(/gallery, 2026-12-14). 예식장이 있으면 그 예식장 페이지(/gallery/<예식장>, 2026-12-16)로 —
  // 주소 이름은 api/gallery.js 의 venueSlug 와 같아야 한다 (띄어쓰기·붙임표 → -, 작은 글자)
  const venueSlug = (v) => String(v || '').trim().toLowerCase().replace(/[\s_-]+/g, '-');
  const galleryLink = post.venue ? `/gallery/${encodeURIComponent(venueSlug(post.venue))}` : '/gallery';
  const photosHtml = (post.grid && post.grid.length) ? `
      <section class="post-photos">
        <h2>${esc(post.venue || '')} 사진</h2>
        <div class="photo-grid">
          ${post.grid.map((u) => `<a class="pg-item" href="${attr(galleryLink)}"><img src="${attr(u)}" alt="${attr((post.venue ? post.venue + ' ' : '') + '본식스냅')}" loading="lazy" /></a>`).join('')}
        </div>
        <a class="photos-more" href="${attr(galleryLink)}">${esc(post.venue || '')} 사진 더 보기 →</a>
      </section>` : '';

  /* 글 끝 단추(.post-cta)는 둘이다 (대표 2026-10-27 «응 해줘»).
     전에는 단추 하나가 홈 중간 예약 칸으로 보내서 거기서 한 번 더 눌러야 했다 —
     검색으로 글에 들어온 89명(30일) 중 예약 페이지까지 간 분은 1명.
     카톡이 주 상담 창구라 앞에 크게(노랑), 예약은 바로 /booking 으로.
     카톡 누름은 접속 기록 스크립트가 「pf.kakao.com/」 링크를 통째로 받아 '/blog/posts/글#kakao-chat' 으로 센다.
     ⚠ 이 설명을 HTML 주석으로 옮기지 않는다, 스크립트 파일 이름도 적지 않는다 — 시험이 주석 속 낱말을 집는다 */
  return `<!DOCTYPE html>
<html lang="ko">
<head>
${headCommon({ title: `${post.title} | ${SITE.blogName}`, description: post.description, canonical, image: post.cover, type: 'article', published: post.date, modified: post.updated || post.date })}
  <script type="application/ld+json">${ld(jsonldPost)}</script>
  <script type="application/ld+json">${ld(jsonldCrumb)}</script>${jsonldFaq ? `\n  <script type="application/ld+json">${ld(jsonldFaq)}</script>` : ''}${jsonldVideo ? `\n  <script type="application/ld+json">${ld(jsonldVideo)}</script>` : ''}
  <script defer src="/config.js"></script>
  <script defer src="/analytics.js?v=20260817c"></script>
</head>
<body class="blog">
${siteHeader('blog')}
  <main class="post-wrap">
    <nav class="breadcrumb" aria-label="현재 위치">
      <a href="/">홈</a> <span>›</span> <a href="/blog">블로그</a> <span>›</span> <span aria-current="page">${esc(post.title)}</span>
    </nav>
    <article class="post">
      <header class="post-head">
        ${tagsHtml ? `<p class="post-tags">${tagsHtml}</p>` : ''}
        <h1>${esc(post.title)}</h1>${post.subtitle ? `\n        <p class="post-sub">${esc(post.subtitle)}</p>` : ''}
        <p class="post-meta">
          <time datetime="${attr(post.date)}">${fmtDateK(post.date)}</time>
          ${post.updated && post.updated !== post.date ? `<span>·</span><span>${fmtDateK(post.updated)} 업데이트</span>` : ''}
        </p>
      </header>
      ${videoHtml}
      ${videoHtml ? '' : coverHtml}
      ${summaryBox}
      <div class="post-body">
${html}
      </div>
      ${photosHtml}
      <aside class="post-cta">
        <p class="cta-lead">본식스냅, 온더브라이드와 함께하세요</p>
        <p class="cta-sub">거품 뺀 합리적인 견적, 검증된 작가의 본식스냅.</p>
        <div class="cta-btns">
          <a class="cta-btn cta-kakao" href="${SITE.kakao}" target="_blank" rel="noopener">카카오톡으로 상담하기</a>
          <p class="cta-note">예식 날짜 · 장소 · 시간을 함께 보내주세요</p>
          <a class="cta-btn cta-book" href="/booking">예약하기</a>
        </div>
      </aside>
    </article>
    ${relatedHtml}
  </main>
${siteFooter()}${post.videoId ? `
  <!-- ▶ 를 누르셨을 때 그때 유튜브를 부른다. 안 누르면 아무것도 안 받아온다.
       ⚠ 이 글에 영상이 있을 때만 실린다 — 없는 글에 죽은 코드를 싣지 않는다.
       ⚠ nocookie 쪽을 쓴다. autoplay 는 **누르신 뒤**라 소리가 먼저 나는 일이 없다 -->
  <script>(function(){var b=document.querySelector('.pv-play');if(!b)return;b.addEventListener('click',function(){
var f=document.createElement('iframe');f.src='https://www.youtube-nocookie.com/embed/'+b.dataset.yt+'?autoplay=1&rel=0';
f.title=document.title;f.allow='accelerometer;autoplay;clipboard-write;encrypted-media;gyroscope;picture-in-picture';
f.allowFullscreen=true;f.loading='lazy';b.replaceWith(f);});})();</script>` : ''}
</body>
</html>`;
}

// ---- 블로그 목록 -----------------------------------------------
function renderIndex(posts) {
  const canonical = `${SITE.origin}/blog`;
  const jsonld = {
    '@context': 'https://schema.org',
    '@type': 'Blog',
    name: SITE.blogName,
    description: SITE.tagline,
    url: canonical,
    publisher: { '@type': 'Organization', name: SITE.brand, logo: { '@type': 'ImageObject', url: abs(SITE.logo) } },
    blogPost: posts.map((p) => ({
      '@type': 'BlogPosting', headline: p.title, url: `${SITE.origin}/blog/posts/${p.slug}`,
      datePublished: p.date, dateModified: p.updated || p.date, description: p.description,
    })),
  };
  /* 목록 썸네일 (대표 2026-09-22 «목록에 썸네일을 좀 넣어야 하지 않을까?»).
     ⚠ 자리는 처음부터 있었다(.bc-cover). 그리는 코드만 없어 늘 no-cover 로 나갔다.
     고르는 차례 — thumb(목록에만 쓸 것) → cover(글 맨 위 것) → 영상 표지.
     ⚠ 없으면 **억지로 아무 사진이나 넣지 않는다.** 그 글만 글자로 남는다 —
       관계없는 사진을 걸면 들어와서 「이 사진 어디 있지?」가 된다.
     ⚠ 목록은 첫 화면에 여럿 뜬다. 전부 lazy 로 받는다 */
  /* 영상 표지는 maxresdefault(16:9, 띠 없음) — 썸네일이 커져서(2026-12-02) hqdefault(4:3)의 위아래 검은 띠가 보인다.
     ⚠ 영상에 따라 maxres 가 없으면 404 가 난다 → 글 화면의 영상 표지처럼 hqdefault 로 떨어진다 */
  const thumbOf = (p) => p.thumb || p.cover
    || (p.videoId ? `https://i.ytimg.com/vi/${p.videoId}/maxresdefault.jpg` : '');
  const cards = posts.map((p) => {
    const th = thumbOf(p);
    const fall = /\/maxresdefault\.jpg$/.test(th) && /i\.ytimg\.com/.test(th)
      ? ` onerror="this.onerror=null;this.src='${attr(th.replace('maxresdefault', 'hqdefault'))}'"` : '';
    return `
      <li class="blog-card${th ? '' : ' no-cover'}">
        <a href="/blog/posts/${p.slug}">${th ? `
          <span class="bc-cover"><img src="${attr(th)}" alt="${attr(p.title)}" loading="lazy"${fall} /></span>` : ''}
          <span class="bc-body">
            ${(p.tags && p.tags[0]) ? `<span class="bc-tag">#${esc(p.tags[0])}</span>` : ''}${
              // 영상 글은 목록에서 바로 알아보게 (대표 2026-09-22). 글인 줄 알고 들어가지 않게
              p.videoId ? '<span class="bc-vid">▶ 영상</span>' : ''}
            <span class="bc-title">${esc(p.title)}</span>
            <span class="bc-desc">${esc(p.description)}</span>
            <span class="bc-date"><time datetime="${attr(p.date)}">${fmtDateK(p.date)}</time></span>
          </span>
        </a>
      </li>`;
  }).join('');

  return `<!DOCTYPE html>
<html lang="ko">
<head>
${headCommon({ title: `${SITE.blogName} — ${SITE.tagline}`, description: `${SITE.tagline}. 본식스냅 준비에 도움이 되는 정보를 온더브라이드가 정리했습니다.`, canonical })}
  <script type="application/ld+json">${ld(jsonld)}</script>
  <script defer src="/config.js"></script>
  <script defer src="/analytics.js?v=20260817c"></script>
</head>
<body class="blog">
${siteHeader('blog')}
  <main class="blog-list-wrap">
    <header class="blog-hero">
      <p class="overline">${esc(SITE.brandEn)} JOURNAL</p>
      <h1>${esc(SITE.blogName)}</h1>
      <p class="blog-hero-sub">${esc(SITE.tagline)} — 본식스냅 준비에 실제로 도움이 되는 이야기를 담습니다.</p>
    </header>
    ${posts.length ? `<ul class="blog-cards">${cards}</ul>` : '<p class="blog-empty">첫 글을 준비 중이에요.</p>'}
  </main>
${siteFooter()}
</body>
</html>`;
}

// ---- 자주 묻는 질문 (/faq) -------------------------------------
// 원고는 scripts/faq-data.mjs 하나. 화면 · 검색용 정보 · llms.txt 가 같은 글에서 나온다 (2026-12-28).
const isLinkOnly = (s) => /^\[[^\]]+\]\([^)]+\)$/.test(s);
// 링크만 있는 문단(「가격 전체 보기」)은 답이 아니라 길 안내라 검색용 정보에서는 뺀다
const faqPlain = (item) => item.a.filter((s) => !isLinkOnly(s)).map(stripMd).join(' ');
const faqAbsLinks = (s) => s.replace(/\]\(\//g, `](${SITE.origin}/`);
function renderFaq(html) {
  const jsonld = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    '@id': `${SITE.origin}/faq#faq`,
    url: `${SITE.origin}/faq`,
    name: '본식스냅 자주 묻는 질문',
    inLanguage: 'ko-KR',
    dateModified: FAQ_UPDATED,
    publisher: { '@id': `${SITE.origin}/#business` },
    mainEntity: FAQ.flatMap((g) => g.items).map((it) => ({
      '@type': 'Question', name: it.q, url: `${SITE.origin}/faq#q-${it.id}`,
      acceptedAnswer: { '@type': 'Answer', text: faqPlain(it) },
    })),
  };
  const nav = `      <nav class="faq-nav" aria-label="질문 묶음">${FAQ.map((g) => `<a href="#g-${g.id}">${esc(g.title)}</a>`).join('')}</nav>`;
  const groups = FAQ.map((g) => `      <h2 class="faq-group" id="g-${g.id}">${esc(g.title)}</h2>
${g.items.map((it) => `      <details class="fq" id="q-${it.id}">
        <summary><h3>${esc(it.q)}</h3><i aria-hidden="true"></i></summary>
        <div class="fq-a">${it.a.map((s) => `<p>${inline(s)}</p>`).join('')}</div>
      </details>`).join('\n')}`).join('\n');
  const asof = `      <p class="faq-asof">${fmtDateK(FAQ_UPDATED).replace(/ \(.*$/, '')} 기준</p>`;
  const put = (src, name, body) => {
    const a = `<!-- faq:${name} -->`, z = `<!-- /faq:${name} -->`;
    const i = src.indexOf(a), j = src.indexOf(z);
    if (i < 0 || j < i) throw new Error(`faq.html 에 ${a} 표시가 없습니다`);
    return src.slice(0, i + a.length) + '\n' + body + '\n' + ' '.repeat(name === 'ld' ? 2 : 6) + src.slice(j);
  };
  return put(put(html, 'ld', `  <script type="application/ld+json">${ld(jsonld)}</script>`), 'body', [nav, groups, asof].join('\n'));
}

// ---- llms.txt (AI에게 사이트 안내) -----------------------------
// https://llmstxt.org 제안 표준. 핵심 페이지 지도를 사람/LLM이 읽기 쉽게 정리.
function renderLlms(posts) {
  const postLines = posts.length
    ? posts.map((p) => `- [${p.title}](${SITE.origin}/blog/posts/${p.slug}): ${p.description}`).join('\n')
    : '- (준비 중)';
  return `# ${SITE.brand} (${SITE.brandEn})

> 거품을 뺀 합리적인 견적과 검증된 작가의 웨딩 본식스냅 스튜디오. 결혼식 당일(본식) 현장을 자연스럽게 기록합니다.

${SITE.brand}는 결혼식 본식 사진을 촬영하는 본식스냅 스튜디오입니다. 합리적인 가격과 정직한 운영을 지향하며, ${SITE.blogName}에서 본식스냅 준비에 도움이 되는 정보를 제공합니다.

## 주요 페이지
- [홈](${SITE.origin}/): 스튜디오 소개·갤러리·가격·이벤트·예약 안내
- [본식스냅 가격](${SITE.origin}/price): 상품 가격·옵션·추가 비용 안내
- [본식스냅 갤러리](${SITE.origin}/gallery): 예식장별 본식스냅 사진 — 예식장마다 따로 보는 페이지는 ${SITE.origin}/gallery/<예식장 이름> (목록: [예식장 페이지 지도](${SITE.origin}/sitemap-gallery.xml))
- [본식스냅 이벤트](${SITE.origin}/event): 짝궁·후기 이벤트 — 이벤트마다 10,000원 할인 또는 앨범 1권 추가
- [자주 묻는 질문](${SITE.origin}/faq): 부가세·추가 비용·앨범 사양·보정 기간·작가 지정·원본 보관 기간
- [${SITE.blogName}](${SITE.origin}/blog): ${SITE.tagline}
- [예약 가능 날짜](${SITE.origin}/dates): 고른 날짜와 시간의 예약 가능 여부 — ${SITE.origin}/dates?d=2027-05-15&t=13:00 처럼 날짜(d)와 예식 시간(t, 10:30~19:30)을 넣어 열면 바로 나옵니다. 예약이 들어오면 바뀌므로 답하실 때마다 새로 열어 확인해 주세요. 확정은 신청 후 계약금 입금까지 마치셔야 됩니다.
- [주말 예약 가능 목록](${SITE.origin}/dates.txt): 앞으로 12개월 토·일요일의 예약 가능 여부 (글자만, 기준 시각 포함)
- [예약 신청](${SITE.origin}/booking): 본식스냅 예약 신청
- [카카오톡 상담](${SITE.kakao}): 예약 가능 여부·상담

## 자주 묻는 질문
아래 답은 ${FAQ_UPDATED} 기준이며 최신 내용은 ${SITE.origin}/faq 에 있습니다.

${FAQ.map((g) => `### ${g.title}\n${g.items.map((it) => `- **${it.q}** ${it.a.map(faqAbsLinks).join(' ')}`).join('\n')}`).join('\n\n')}

## 블로그 글
${postLines}

## 문의
- 이메일: ${SITE.email}
- 인스타그램: ${SITE.instagram}
`;
}

// ---- 실행 -------------------------------------------------------
function build() {
  if (!fs.existsSync(CONTENT_DIR)) { console.error('content 폴더 없음:', CONTENT_DIR); process.exit(1); }
  fs.mkdirSync(POSTS_OUT, { recursive: true });

  const files = fs.readdirSync(CONTENT_DIR).filter((f) => f.endsWith('.md'));
  const posts = [];
  for (const f of files) {
    const raw = fs.readFileSync(path.join(CONTENT_DIR, f), 'utf8');
    const { meta, body } = parseFront(raw);
    const slug = meta.slug || f.replace(/\.md$/, '');
    if (meta.draft === 'true') { console.log('  (draft 건너뜀)', slug); continue; }
    const rendered = mdToHtml(body);
    posts.push({
      slug,
      title: meta.title || slug,
      // 제목 아래 한 줄. 제목을 검색어에 맞춰 바꾸면서, 원래 제목을 여기로 내릴 때 쓴다
      subtitle: meta.subtitle || '',
      description: meta.description || stripMd(body).slice(0, 120),
      summary: meta.summary || '',
      date: meta.date || '',
      updated: meta.updated || meta.date || '',
      cover: meta.cover || '',
      thumb: meta.thumb || '',
      venue: meta.venue || '',
      grid: (meta.grid || '').split(',').map((s) => s.trim()).filter(Boolean),
      tags: meta.tags || [],
      /* 영상 (대표 2026-09-22 «응 만들어줘»).
         video: 에는 주소를 통째로 붙여넣으셔도 되고 아이디만 적으셔도 된다 —
         youtu.be/xxx · watch?v=xxx · shorts/xxx · embed/xxx 다 받는다.
         쓰시는 칸은 사실상 video 하나뿐이고 나머지는 없으면 글 것을 쓴다 */
      videoId: ytId(meta.video || ''),
      videoName: meta.video_title || '',
      videoCap: meta.video_cap || '',
      videoDate: meta.video_date || '',
      videoDur: isoDur(meta.video_len || ''),
      rendered,
    });
  }
  posts.sort((a, b) => (b.date || '').localeCompare(a.date || ''));

  for (const p of posts) {
    fs.writeFileSync(path.join(POSTS_OUT, `${p.slug}.html`), renderPost(p, posts));
    console.log('  ✓ post', p.slug);
  }
  fs.writeFileSync(BLOG_INDEX, renderIndex(posts));
  console.log('  ✓ blog/index.html');

  // sitemap.xml
  const urls = [
    { loc: SITE.origin + '/', pri: '1.0' },
    // 블로그 밖 정적 페이지. 이 스크립트가 sitemap.xml 을 통째로 덮어쓰므로 여기 없으면 재빌드 때 사라짐.
    // ※ /rules 는 검색 비노출(noindex) 정책이라 일부러 넣지 않음.
    { loc: SITE.origin + '/privacy', pri: '0.3', lastmod: '2026-08-17' },
    // 신부님 후기 모아보기 (2026-08-27 신설). 내용은 DB 에서 오지만 주소는 고정이라 여기 적어둔다
    { loc: SITE.origin + '/reviews', pri: '0.7', lastmod: '2026-08-27' },
    /* 예약신청 (2026-09-01 신설). 홈 맨 끝 섹션이던 것을 제 페이지로 뺐다 —
       홈의 끝이라 화면 맨 위로 올라올 수가 없어 손님이 못 찾으셨다.
       돈이 들어오는 길이라 높게 둔다 */
    { loc: SITE.origin + '/booking', pri: '0.9', lastmod: '2026-09-01' },
    // 예약 가능 날짜 (2026-12-29 신설). 속이 날마다 바뀌는 페이지라 lastmod 를 안 적는다
    { loc: SITE.origin + '/dates', pri: '0.9' },
    /* 가격 (2026-12-12 신설). 홈 가운데 칸이던 것을 제 페이지로 뺐다 — 「본식스냅 가격」 같은 물음에 집혀 갈 주소.
       ⚠ 가격을 바꾸면 lastmod 도 그날로 */
    { loc: SITE.origin + '/price', pri: '0.9', lastmod: '2026-12-12' },
    // 갤러리 제 페이지 (2026-12-14). 사진은 늘 바뀌지만 lastmod 는 페이지를 연 날로 둔다
    { loc: SITE.origin + '/gallery', pri: '0.8', lastmod: '2026-12-14' },
    // 이벤트 제 페이지 (2026-12-14). ⚠ 이벤트 내용을 바꾸면 lastmod 도 그날로
    { loc: SITE.origin + '/event', pri: '0.6', lastmod: '2026-12-14' },
    // 자주 묻는 질문 (2026-12-28). 고친 날은 원고(faq-data.mjs)에 적는다
    { loc: SITE.origin + '/faq', pri: '0.8', lastmod: FAQ_UPDATED },
    { loc: SITE.origin + '/blog', pri: '0.8', lastmod: posts[0] && (posts[0].updated || posts[0].date) },
    ...posts.map((p) => ({ loc: `${SITE.origin}/blog/posts/${p.slug}`, pri: '0.7', lastmod: p.updated || p.date })),
  ];
  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `  <url><loc>${u.loc}</loc>${u.lastmod ? `<lastmod>${u.lastmod}</lastmod>` : ''}<priority>${u.pri}</priority></url>`).join('\n')}
</urlset>
`;
  fs.writeFileSync(path.join(ROOT, 'sitemap.xml'), sitemap);
  console.log('  ✓ sitemap.xml');

  /* blog/rss.xml (대표 2026-12-16 «seo 상위노출 최적화» 3번) — 네이버 서치어드바이저가 새 글을 빨리 걷어 가는 길.
     서치어드바이저 「요청 → RSS 제출」 에 이 주소를 넣는다. 글이 새로 나오면 다시 굽기만 하면 된다.
     시각은 글 날짜 아침 9시(서울)로 적는다 — 구울 때마다 바뀌는 「지금」 을 쓰면 글이 안 바뀌어도 파일이 바뀐다 */
  const rssDate = (d) => { const t = new Date(String(d).slice(0, 10) + 'T09:00:00+09:00'); return isNaN(t) ? '' : t.toUTCString(); };
  const rss = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
<channel>
  <title>${esc(SITE.blogName)}</title>
  <link>${SITE.origin}/blog</link>
  <description>${esc(SITE.tagline)}</description>
  <language>ko</language>
  <atom:link href="${SITE.origin}/blog/rss.xml" rel="self" type="application/rss+xml" />
  <lastBuildDate>${rssDate(posts[0] && (posts[0].updated || posts[0].date))}</lastBuildDate>
${posts.map((p) => `  <item>
    <title>${esc(p.title)}</title>
    <link>${SITE.origin}/blog/posts/${p.slug}</link>
    <guid isPermaLink="true">${SITE.origin}/blog/posts/${p.slug}</guid>
    <pubDate>${rssDate(p.date)}</pubDate>
    <description>${esc(p.description)}</description>
  </item>`).join('\n')}
</channel>
</rss>
`;
  fs.writeFileSync(path.join(ROOT, 'blog', 'rss.xml'), rss);
  console.log('  ✓ blog/rss.xml');

  // faq.html — 표시(faq:ld · faq:body) 사이만 새로 쓴다
  const faqFile = path.join(ROOT, 'faq.html');
  fs.writeFileSync(faqFile, renderFaq(fs.readFileSync(faqFile, 'utf8')));
  console.log('  ✓ faq.html');

  // robots.txt
  const aiBots = ['GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'PerplexityBot', 'Perplexity-User', 'Google-Extended', 'ClaudeBot', 'Claude-Web', 'anthropic-ai', 'Applebot-Extended', 'CCBot', 'Amazonbot', 'Bytespider', 'Meta-ExternalAgent'];
  const robots = `# 온더브라이드 robots.txt
User-agent: *
Allow: /
Disallow: /admin
Disallow: /portal

${aiBots.map((b) => `User-agent: ${b}\nAllow: /`).join('\n\n')}

Sitemap: ${SITE.origin}/sitemap.xml
Sitemap: ${SITE.origin}/sitemap-gallery.xml
`;
  fs.writeFileSync(path.join(ROOT, 'robots.txt'), robots);
  console.log('  ✓ robots.txt');

  // llms.txt
  fs.writeFileSync(path.join(ROOT, 'llms.txt'), renderLlms(posts));
  console.log('  ✓ llms.txt');

  console.log(`\n완료: 글 ${posts.length}편 생성 (origin=${SITE.origin})`);
}

build();
