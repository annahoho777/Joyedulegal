/* ==========================================================================
   조이 보드 — 강의용 패들렛 스타일 보드 웹앱
   · Supabase(config.js)가 비어 있으면 이 브라우저 저장소(localStorage)로 동작하는 데모 모드
   · 기존 퀴즈 웹앱과 같은 저장소(Joyedulegal)의 /board/ 경로에서 실행
   ========================================================================== */
(function () {
  'use strict';

  /* ------------------------------------------------------------------
     1. 설정
     ------------------------------------------------------------------ */
  const CFG = Object.assign({
    SUPABASE_URL: '',
    SUPABASE_ANON_KEY: '',
    ADMIN_PIN: '1234',
    STORAGE_BUCKET: 'board-files'
  }, window.JOY_BOARD_CONFIG || {});

  const OWNER = '조안나';
  const SUPABASE_CDN = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.js';
  const APP_NAME = '조이 보드';

  const CARD_COLORS = ['#ffffff', '#fff3b8', '#ffdbe5', '#d9f2e3', '#dcecff', '#ece0ff', '#ffe3cf'];
  const LIGHT_BGS = [
    { c: '#f4f5f8', n: '기본' }, { c: '#f7f1e7', n: '크림' }, { c: '#e9f4ee', n: '민트' },
    { c: '#eaf2fc', n: '하늘' }, { c: '#f1ecfb', n: '라일락' }, { c: '#fdeef4', n: '블러시' },
    { c: '#f3f0e6', n: '모래' }, { c: '#eceef1', n: '안개' }
  ];
  const DARK_BGS = [
    { c: '#15171b', n: '차콜' }, { c: '#1b1f2a', n: '미드나잇' }, { c: '#16211d', n: '포레스트' },
    { c: '#241a20', n: '와인' }, { c: '#1a1d24', n: '오닉스' }
  ];
  const COVERS = ['#3b8f7d', '#5b6ee1', '#e2626f', '#d9a441', '#8a6fb8', '#2f8fa8', '#b56a4b', '#6b7280'];
  const TYPE_LABEL = { text: '글', link: '링크', image: '사진', video: '동영상', file: '파일' };

  const LSKEY = {
    device: 'joyboard.device.v1',
    name: 'joyboard.name.v1',
    pin: 'joyboard.pin.v1',
    admin: 'joyboard.admin.v1',
    demo: 'joyboard.demo.v1',
    sb: 'joyboard.supabase.v1'
  };

  /* ------------------------------------------------------------------
     2. 작은 유틸
     ------------------------------------------------------------------ */
  const app = document.getElementById('app');
  const root = document.getElementById('modal-root');

  function $(sel, from) { return (from || document).querySelector(sel); }
  function $$(sel, from) { return Array.prototype.slice.call((from || document).querySelectorAll(sel)); }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function uid() {
    try {
      if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
      if (window.crypto && crypto.getRandomValues) {
        const a = new Uint8Array(16);
        crypto.getRandomValues(a);
        a[6] = (a[6] & 0x0f) | 0x40; a[8] = (a[8] & 0x3f) | 0x80;
        const h = Array.prototype.map.call(a, function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
        return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
      }
    } catch (e) { /* ignore */ }
    return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  function fmtDateTime(iso) {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    const k = new Date(d.getTime() + 9 * 3600 * 1000); // KST
    return k.getUTCFullYear() + '-' + pad2(k.getUTCMonth() + 1) + '-' + pad2(k.getUTCDate()) +
      ' ' + pad2(k.getUTCHours()) + ':' + pad2(k.getUTCMinutes());
  }

  function timeAgo(iso) {
    const t = new Date(iso).getTime();
    if (!t || isNaN(t)) return '';
    const diff = Math.max(0, Date.now() - t);
    const m = Math.floor(diff / 60000);
    if (m < 1) return '방금 전';
    if (m < 60) return m + '분 전';
    const h = Math.floor(m / 60);
    if (h < 24) return h + '시간 전';
    const d = Math.floor(h / 24);
    if (d < 30) return d + '일 전';
    return fmtDateTime(iso).slice(0, 10);
  }

  function fmtBytes(n) {
    if (!n) return '';
    if (n < 1024) return n + 'B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(0) + 'KB';
    return (n / 1024 / 1024).toFixed(1) + 'MB';
  }

  function initials(name) {
    const s = String(name || '').trim();
    if (!s) return '?';
    return s.slice(0, 1).toUpperCase();
  }

  function safeFile(name) {
    return String(name || '보드').replace(/[\\/:*?"<>|]/g, '_').slice(0, 60);
  }

  function debounce(fn, ms) {
    let t = null;
    return function () {
      const args = arguments, self = this;
      clearTimeout(t);
      t = setTimeout(function () { fn.apply(self, args); }, ms);
    };
  }

  function startOfBoardName(title) {
    return String(title || '').trim().replace(/\s+/g, ' ');
  }

  let toastTimer = [];
  function toast(msg, kind) {
    const host = document.getElementById('toast-root');
    if (!host) return;
    const el = document.createElement('div');
    el.className = 'toast' + (kind === 'err' ? ' err' : '');
    el.textContent = msg;
    host.appendChild(el);
    const t = setTimeout(function () { el.remove(); }, 3100);
    toastTimer.push(t);
  }

  /* ------------------------------------------------------------------
     3. 아이콘
     ------------------------------------------------------------------ */
  function svg(inner, extra) {
    return '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" ' +
      'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"' + (extra || '') + '>' + inner + '</svg>';
  }
  const I = {
    plus: svg('<path d="M12 5v14M5 12h14"/>'),
    left: svg('<path d="M15 5l-7 7 7 7"/>'),
    right: svg('<path d="M9 5l7 7-7 7"/>'),
    dots: svg('<circle cx="12" cy="5" r="1.6" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="12" cy="19" r="1.6" fill="currentColor" stroke="none"/>'),
    x: svg('<path d="M6 6l12 12M18 6L6 18"/>'),
    heart: svg('<path d="M12 20.3l-1.1-1C6 15 3 12.3 3 8.9 3 6.2 5.1 4 7.8 4c1.6 0 3.1.8 4.2 2.1C13.1 4.8 14.6 4 16.2 4 18.9 4 21 6.2 21 8.9c0 3.4-3 6.1-7.9 10.4l-1.1 1z"/>'),
    comment: svg('<path d="M21 11.5a8.4 8.4 0 0 1-9 8.4 9.6 9.6 0 0 1-3.3-.6L4 21l1.7-4a8.2 8.2 0 0 1-1.7-5A8.4 8.4 0 0 1 12.5 3 8.4 8.4 0 0 1 21 11.5z"/>'),
    share: svg('<path d="M12 15V3m0 0L8 7m4-4l4 4"/><path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/>'),
    gear: svg('<circle cx="12" cy="12" r="3.1"/><path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3H9a1.6 1.6 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8V9a1.6 1.6 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1z"/>'),
    search: svg('<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.6-3.6"/>'),
    trash: svg('<path d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M6 7l1 13a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-13M10 11v6M14 11v6"/>'),
    copy: svg('<rect x="9" y="9" width="12" height="12" rx="2.4"/><path d="M6 15H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v1"/>'),
    download: svg('<path d="M12 3v12m0 0l-4-4m4 4l4-4"/><path d="M4 18v1a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-1"/>'),
    printer: svg('<path d="M7 8V3h10v5"/><rect x="3" y="8" width="18" height="8" rx="2"/><path d="M7 16h10v5H7z"/>'),
    check: svg('<path d="M4 12.5l5 5L20 6.5"/>'),
    columns: svg('<rect x="3" y="4" width="5.4" height="16" rx="1.6"/><rect x="9.9" y="4" width="5.4" height="16" rx="1.6"/><rect x="16.8" y="4" width="4.2" height="16" rx="1.6"/>'),
    grid: svg('<rect x="3" y="3" width="8" height="8" rx="2"/><rect x="13" y="3" width="8" height="8" rx="2"/><rect x="3" y="13" width="8" height="8" rx="2"/><rect x="13" y="13" width="8" height="8" rx="2"/>'),
    link: svg('<path d="M10 13.5a4 4 0 0 0 5.7 0l3-3a4 4 0 1 0-5.7-5.7l-1.5 1.5"/><path d="M14 10.5a4 4 0 0 0-5.7 0l-3 3a4 4 0 1 0 5.7 5.7l1.5-1.5"/>'),
    file: svg('<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>'),
    image: svg('<rect x="3" y="4" width="18" height="16" rx="2.4"/><circle cx="8.5" cy="9.5" r="1.6"/><path d="M4 17l4.5-4.5a2 2 0 0 1 2.8 0L20 21"/>'),
    video: svg('<rect x="3" y="5" width="13" height="14" rx="2.4"/><path d="M16 10l5-3v10l-5-3z"/>'),
    play: svg('<path d="M7 4.5v15l13-7.5z" fill="currentColor" stroke="none"/>'),
    lock: svg('<rect x="4.5" y="10.5" width="15" height="10" rx="2.4"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>'),
    user: svg('<circle cx="12" cy="8.5" r="3.7"/><path d="M4.5 20.5a7.5 7.5 0 0 1 15 0"/>'),
    select: svg('<rect x="3.5" y="3.5" width="17" height="17" rx="3"/><path d="M8 12.2l2.7 2.8L16 9.4"/>'),
    table: svg('<rect x="3" y="4" width="18" height="16" rx="2.2"/><path d="M3 9.5h18M3 15h18M9 4v16"/>'),
    refresh: svg('<path d="M20 11a8 8 0 1 0-2.3 6.3"/><path d="M20 5.5V11h-5.5"/>')
  };

  /* ------------------------------------------------------------------
     4. 브라우저 저장소 / 세션
     ------------------------------------------------------------------ */
  function deviceId() {
    let v = localStorage.getItem(LSKEY.device);
    if (!v) { v = uid(); localStorage.setItem(LSKEY.device, v); }
    return v;
  }
  function myName() { return localStorage.getItem(LSKEY.name) || ''; }
  function setMyName(n) {
    const v = String(n || '').trim().slice(0, 20);
    if (v) localStorage.setItem(LSKEY.name, v); else localStorage.removeItem(LSKEY.name);
  }
  function currentPin() { return localStorage.getItem(LSKEY.pin) || CFG.ADMIN_PIN || '1234'; }
  function isAdmin() { try { return sessionStorage.getItem(LSKEY.admin) === '1'; } catch (e) { return false; } }
  function setAdmin(v) {
    try { if (v) sessionStorage.setItem(LSKEY.admin, '1'); else sessionStorage.removeItem(LSKEY.admin); } catch (e) { /* ignore */ }
  }

  function sbConfig() {
    try {
      const o = JSON.parse(localStorage.getItem(LSKEY.sb) || '{}');
      if (o && o.url && o.key) return { url: String(o.url).trim().replace(/\/+$/, ''), key: String(o.key).trim() };
    } catch (e) { /* ignore */ }
    return { url: String(CFG.SUPABASE_URL || '').trim().replace(/\/+$/, ''), key: String(CFG.SUPABASE_ANON_KEY || '').trim() };
  }

  /* ------------------------------------------------------------------
     5. 상태 & 저장소 (데모 / Supabase)
     ------------------------------------------------------------------ */
  const state = {
    mode: 'demo',
    storeError: '',
    boards: [],
    bd: null,          // { board, columns, cards, comments, likes }
    boardId: null,
    select: { on: false, ids: new Set() },
    detail: null,      // { cardId, wrap }
    presence: 0,
    composerColumn: null
  };

  let sb = null;          // supabase client
  let bc = null;          // BroadcastChannel (데모 모드 실시간)
  let channel = null;     // supabase realtime channel
  let refreshTimer = null;

  try { bc = new BroadcastChannel('joyboard-realtime'); } catch (e) { bc = null; }

  function ping() {
    if (bc) { try { bc.postMessage({ t: 'change', boardId: state.boardId }); } catch (e) { /* ignore */ } }
  }

  function demoRead() {
    try {
      const raw = localStorage.getItem(LSKEY.demo);
      if (raw) {
        const doc = JSON.parse(raw);
        if (doc && Array.isArray(doc.boards)) return doc;
      }
    } catch (e) { /* ignore */ }
    const seed = demoSeed();
    try { localStorage.setItem(LSKEY.demo, JSON.stringify(seed)); } catch (e) { /* ignore */ }
    return seed;
  }

  function demoWrite(doc) {
    try {
      localStorage.setItem(LSKEY.demo, JSON.stringify(doc));
    } catch (e) {
      throw new Error('브라우저 저장 공간이 부족해요. 데모 모드에서는 큰 파일을 올릴 수 없어요. Supabase를 연결해 주세요.');
    }
    ping();
  }

  function demoSeed() {
    const now = Date.now();
    const iso = function (t) { return new Date(t).toISOString(); };
    function board(o) {
      return Object.assign({
        id: uid(), title: '새 보드', description: '', layout: 'columns', theme: 'light',
        background: '#f4f5f8', cover: COVERS[0], created_at: iso(now), updated_at: iso(now)
      }, o);
    }
    const b1 = board({
      title: '26 AI (PC실습반)-시설공단', description: 'AI 실습반 · 사이트 주소와 개인설정',
      layout: 'columns', theme: 'dark', background: '#15171b', cover: '#3b8f7d',
      created_at: iso(now - 15 * 60000), updated_at: iso(now - 15 * 60000)
    });
    const b1c1 = { id: uid(), board_id: b1.id, title: '사이트 주소', position: 0 };
    const b1c2 = { id: uid(), board_id: b1.id, title: '개인설정', position: 1 };

    const b2 = board({
      title: '국방감찰본부', description: '2026.12.07 · 오후 1시 30분',
      layout: 'columns', theme: 'light', background: '#f7f1e7', cover: '#b56a4b',
      created_at: iso(now - 2 * 86400000), updated_at: iso(now - 2 * 86400000)
    });
    const b2c1 = { id: uid(), board_id: b2.id, title: '사이트 주소', position: 0 };
    const b2c2 = { id: uid(), board_id: b2.id, title: '개인설정', position: 1 };

    const b3 = board({
      title: '지방자치ai 과제12/8', description: '메모형 보드 · 강의 중 아이디어 담벼락',
      layout: 'wall', theme: 'light', background: '#e9f4ee', cover: '#d9a441',
      created_at: iso(now - 5 * 86400000), updated_at: iso(now - 5 * 86400000)
    });

    const prompt = [
      '공공기관에서 일하는 나를 도와줘.',
      '업무마다 법령, 규정, 예규, 지침, 매뉴얼을 찾아 인용해 주고 실제 사례를 2~3개씩 예시해 줘.',
      '보고서, 회의자료, 검토서 초안을 만들어 줘.',
      '',
      '- 항상 한국어로 해줘',
      '- 전문 용어는 쉽게 설명하고 예시를 3가지씩 들어 줘',
      '- 답변 마지막에는 더 자세히 알고 싶은 꼬리 질문을 3가지 제안해 줘',
      '- 긴 글보다는 핵심 위주로 짧게 써 줘',
      '- 모르면 모른다고 해 줘',
      '- 확인되지 않은 사실, 통계, 출처는 만들어 내지 마',
      '- 불확실한 내용은 ‘확인 필요’, 추정은 ‘추정’이라고 표시해 줘',
      '- 출처를 확인한 경우에는 링크를 함께 알려 줘'
    ].join('\n');

    const cards = [
      {
        id: uid(), board_id: b1.id, column_id: b1c1.id, type: 'link',
        title: 'ChatGPT', body: '', url: 'https://chatgpt.com', color: '#ffffff',
        author: OWNER, owner_id: 'owner', position: 0, created_at: iso(now - 14 * 60000)
      },
      {
        id: uid(), board_id: b1.id, column_id: b1c1.id, type: 'link',
        title: 'Google Gemini', body: '', url: 'https://gemini.google.com', color: '#ffffff',
        author: OWNER, owner_id: 'owner', position: 1, created_at: iso(now - 13 * 60000)
      },
      {
        id: uid(), board_id: b1.id, column_id: b1c2.id, type: 'text',
        title: '나의 AI 개인설정 프롬프트', body: prompt, color: '#fff3b8',
        author: OWNER, owner_id: 'owner', position: 0, created_at: iso(now - 12 * 60000)
      },
      {
        id: uid(), board_id: b3.id, column_id: null, type: 'text',
        title: '오늘의 질문', body: '공공기관에서 AI를 쓸 때 가장 먼저 정해야 하는 것은 무엇일까요?',
        color: '#dcecff', author: OWNER, owner_id: 'owner', position: 0, created_at: iso(now - 5 * 86400000)
      },
      {
        id: uid(), board_id: b3.id, column_id: null, type: 'text',
        title: '과제 안내', body: '12/8까지 내 부서 업무 중 AI로 줄일 수 있는 일 3가지를 적어 오세요.',
        color: '#ffdbe5', author: OWNER, owner_id: 'owner', position: 1, created_at: iso(now - 4.5 * 86400000)
      }
    ];

    const comments = [
      {
        id: uid(), card_id: cards[2].id, board_id: b1.id, author: '김선민',
        body: '이 프롬프트로 회의자료 초안 만들어 봤는데 훨씬 깔끔하게 나와요!', owner_id: 'demo',
        created_at: iso(now - 8 * 60000)
      }
    ];

    return {
      v: 1,
      boards: [b1, b2, b3],
      columns: [b1c1, b1c2, b2c1, b2c2],
      cards: cards,
      comments: comments,
      likes: [{ id: uid(), card_id: cards[2].id, board_id: b1.id, device_id: 'demo', created_at: iso(now - 9 * 60000) }]
    };
  }

  /* ---------------- 데모 모드 API ---------------- */
  function nowISO() { return new Date().toISOString(); }

  function demoBoards() {
    return demoRead().boards.slice().sort(function (a, b) {
      return String(b.updated_at).localeCompare(String(a.updated_at));
    });
  }

  function demoBoardData(id) {
    const doc = demoRead();
    const board = doc.boards.filter(function (b) { return b.id === id; })[0];
    if (!board) return null;
    return {
      board: board,
      columns: doc.columns.filter(function (c) { return c.board_id === id; })
        .sort(function (a, b) { return (a.position || 0) - (b.position || 0); }),
      cards: doc.cards.filter(function (c) { return c.board_id === id; })
        .sort(function (a, b) { return String(a.created_at).localeCompare(String(b.created_at)); }),
      comments: doc.comments.filter(function (c) { return c.board_id === id; })
        .sort(function (a, b) { return String(a.created_at).localeCompare(String(b.created_at)); }),
      likes: doc.likes.filter(function (l) { return l.board_id === id; })
    };
  }

  /* ---------------- Supabase API ---------------- */
  function sbCheck(res, what) {
    if (res.error) {
      const err = new Error(describeError(res.error));
      err.raw = res.error;
      throw err;
    }
    return res.data;
  }

  function describeError(err) {
    const msg = (err && (err.message || err.error_description || err.hint)) || String(err || '');
    if (/Could not find the table|relation .* does not exist|schema cache/i.test(msg)) {
      return 'Supabase에 테이블이 없어요. SQL Editor에서 schema.sql을 실행해 주세요.';
    }
    if (/row-level security|RLS|permission denied/i.test(msg)) {
      return 'Supabase 보안 정책(RLS)에 막혔어요. schema.sql을 다시 실행해 주세요.';
    }
    if (/Bucket not found|bucket/i.test(msg)) {
      return 'board-files 저장소(버킷)가 없어요. schema.sql을 실행해 주세요.';
    }
    if (/Failed to fetch|NetworkError|Load failed|fetch/i.test(msg)) {
      return '인터넷 연결이나 Supabase 주소를 확인해 주세요.';
    }
    if (/duplicate key|23505/i.test(msg)) return '이미 처리된 요청이에요.';
    return msg || '알 수 없는 오류가 발생했어요.';
  }

  async function nextColumnPosition(boardId) {
    if (state.mode === 'demo') {
      const cols = demoRead().columns.filter(function (c) { return c.board_id === boardId; });
      return cols.reduce(function (m, c) { return Math.max(m, c.position || 0); }, -1) + 1;
    }
    const data = await sbCheck(await sb.from('columns').select('position').eq('board_id', boardId));
    const max = (data || []).reduce(function (m, c) { return Math.max(m, c.position || 0); }, -1);
    return max + 1;
  }

  const api = {
    /* --- 보드 목록/조회 --- */
    async listBoards() {
      if (state.mode === 'demo') return demoBoards();
      return sbCheck(await sb.from('boards').select('*').order('updated_at', { ascending: false }));
    },

    async boardData(id) {
      if (state.mode === 'demo') return demoBoardData(id);
      const rs = await Promise.all([
        sb.from('boards').select('*').eq('id', id).maybeSingle(),
        sb.from('columns').select('*').eq('board_id', id).order('position', { ascending: true }),
        sb.from('cards').select('*').eq('board_id', id).order('created_at', { ascending: true }),
        sb.from('comments').select('*').eq('board_id', id).order('created_at', { ascending: true }),
        sb.from('likes').select('card_id,device_id').eq('board_id', id)
      ]);
      const board = sbCheck(rs[0]);
      if (!board) return null;
      return {
        board: board,
        columns: sbCheck(rs[1]) || [],
        cards: sbCheck(rs[2]) || [],
        comments: sbCheck(rs[3]) || [],
        likes: sbCheck(rs[4]) || []
      };
    },

    async createBoard(patch) {
      const row = Object.assign({
        title: '새 보드', description: '', layout: 'columns', theme: 'light',
        background: '#f4f5f8', cover: COVERS[Math.floor(Math.random() * COVERS.length)]
      }, patch, { created_at: nowISO(), updated_at: nowISO() });

      if (state.mode === 'demo') {
        const doc = demoRead();
        row.id = uid();
        doc.boards.push(row);
        demoWrite(doc);
        return row;
      }
      return sbCheck(await sb.from('boards').insert(row).select('*').single());
    },

    async updateBoard(id, patch) {
      const row = Object.assign({}, patch, { updated_at: nowISO() });
      if (state.mode === 'demo') {
        const doc = demoRead();
        const b = doc.boards.filter(function (x) { return x.id === id; })[0];
        if (b) Object.assign(b, row);
        demoWrite(doc);
        return b;
      }
      return sbCheck(await sb.from('boards').update(row).eq('id', id).select('*').single());
    },

    async deleteBoard(id) {
      if (state.mode === 'demo') {
        const doc = demoRead();
        const cardIds = doc.cards.filter(function (c) { return c.board_id === id; }).map(function (c) { return c.id; });
        doc.boards = doc.boards.filter(function (b) { return b.id !== id; });
        doc.columns = doc.columns.filter(function (c) { return c.board_id !== id; });
        doc.cards = doc.cards.filter(function (c) { return c.board_id !== id; });
        doc.comments = doc.comments.filter(function (c) { return c.board_id !== id; });
        doc.likes = doc.likes.filter(function (l) { return l.board_id !== id; });
        demoWrite(doc);
        return true;
      }
      sbCheck(await sb.from('boards').delete().eq('id', id));
      return true;
    },

    /* --- 칼럼 --- */
    async addColumn(boardId, title) {
      const position = await nextColumnPosition(boardId);
      const row = { board_id: boardId, title: title || '새 칼럼', position: position };
      if (state.mode === 'demo') {
        const doc = demoRead();
        const col = Object.assign({ id: uid(), created_at: nowISO() }, row);
        doc.columns.push(col);
        demoWrite(doc);
        return col;
      }
      return sbCheck(await sb.from('columns').insert(row).select('*').single());
    },

    async renameColumn(id, title) {
      if (state.mode === 'demo') {
        const doc = demoRead();
        const c = doc.columns.filter(function (x) { return x.id === id; })[0];
        if (c) c.title = title;
        demoWrite(doc);
        return c;
      }
      return sbCheck(await sb.from('columns').update({ title: title }).eq('id', id).select('*').single());
    },

    async deleteColumn(id) {
      if (state.mode === 'demo') {
        const doc = demoRead();
        const cardIds = doc.cards.filter(function (c) { return c.column_id === id; }).map(function (c) { return c.id; });
        doc.columns = doc.columns.filter(function (c) { return c.id !== id; });
        doc.cards = doc.cards.filter(function (c) { return c.column_id !== id; });
        doc.comments = doc.comments.filter(function (c) { return cardIds.indexOf(c.card_id) < 0; });
        doc.likes = doc.likes.filter(function (l) { return cardIds.indexOf(l.card_id) < 0; });
        demoWrite(doc);
        return true;
      }
      sbCheck(await sb.from('columns').delete().eq('id', id));
      return true;
    },

    /* --- 카드 --- */
    async touchBoard(boardId) {
      if (!boardId) return;
      try {
        if (state.mode === 'demo') {
          const doc = demoRead();
          const b = doc.boards.filter(function (x) { return x.id === boardId; })[0];
          if (b) { b.updated_at = nowISO(); demoWrite(doc); }
        } else {
          await sb.from('boards').update({ updated_at: nowISO() }).eq('id', boardId);
        }
      } catch (e) { /* 통계용 시각 업데이트는 실패해도 무시 */ }
    },

    async addCard(row) {
      const data = Object.assign({
        type: 'text', title: '', body: '', url: null, file_path: null, file_name: null,
        file_size: null, color: '#ffffff', author: '익명', owner_id: deviceId(), position: 0
      }, row, { created_at: row.created_at || nowISO() });

      if (state.mode === 'demo') {
        const doc = demoRead();
        const card = Object.assign({ id: uid() }, data);
        doc.cards.push(card);
        const bo = doc.boards.filter(function (x) { return x.id === data.board_id; })[0];
        if (bo) bo.updated_at = data.created_at;
        demoWrite(doc);
        return card;
      }
      const created = sbCheck(await sb.from('cards').insert(data).select('*').single());
      api.touchBoard(data.board_id);
      return created;
    },

    async updateCard(id, patch) {
      if (state.mode === 'demo') {
        const doc = demoRead();
        const c = doc.cards.filter(function (x) { return x.id === id; })[0];
        if (c) Object.assign(c, patch);
        demoWrite(doc);
        return c;
      }
      return sbCheck(await sb.from('cards').update(patch).eq('id', id).select('*').single());
    },

    async deleteCard(id) {
      if (state.mode === 'demo') {
        const doc = demoRead();
        const target = doc.cards.filter(function (c) { return c.id === id; })[0];
        doc.cards = doc.cards.filter(function (c) { return c.id !== id; });
        doc.comments = doc.comments.filter(function (c) { return c.card_id !== id; });
        doc.likes = doc.likes.filter(function (l) { return l.card_id !== id; });
        if (target) {
          const bo = doc.boards.filter(function (x) { return x.id === target.board_id; })[0];
          if (bo) bo.updated_at = nowISO();
        }
        demoWrite(doc);
        return true;
      }
      sbCheck(await sb.from('cards').delete().eq('id', id));
      api.touchBoard(state.boardId);
      return true;
    },

    /* --- 댓글 / 좋아요 --- */
    async addComment(row) {
      const data = Object.assign({
        author: '익명', owner_id: deviceId(), created_at: nowISO()
      }, row);
      if (state.mode === 'demo') {
        const doc = demoRead();
        const c = Object.assign({ id: uid() }, data);
        doc.comments.push(c);
        demoWrite(doc);
        return c;
      }
      return sbCheck(await sb.from('comments').insert(data).select('*').single());
    },

    async deleteComment(id) {
      if (state.mode === 'demo') {
        const doc = demoRead();
        doc.comments = doc.comments.filter(function (c) { return c.id !== id; });
        demoWrite(doc);
        return true;
      }
      sbCheck(await sb.from('comments').delete().eq('id', id));
      return true;
    },

    async like(cardId, on) {
      const dev = deviceId();
      if (state.mode === 'demo') {
        const doc = demoRead();
        if (on) {
          if (!doc.likes.some(function (l) { return l.card_id === cardId && l.device_id === dev; })) {
            doc.likes.push({ id: uid(), card_id: cardId, board_id: state.boardId, device_id: dev, created_at: nowISO() });
          }
        } else {
          doc.likes = doc.likes.filter(function (l) { return !(l.card_id === cardId && l.device_id === dev); });
        }
        demoWrite(doc);
        return true;
      }
      if (on) {
        const res = await sb.from('likes').insert({ card_id: cardId, board_id: state.boardId, device_id: dev });
        if (res.error && !/duplicate|23505/i.test(res.error.message || '')) throw new Error(describeError(res.error));
      } else {
        sbCheck(await sb.from('likes').delete().eq('card_id', cardId).eq('device_id', dev));
      }
      return true;
    },

    /* --- 파일 업로드 --- */
    async upload(file, boardId) {
      const prepared = await compressImage(file);
      if (state.mode === 'demo') {
        if (prepared.size > 1600 * 1024) {
          throw new Error('데모 모드에서는 1.5MB 이하 파일만 올릴 수 있어요. Supabase를 연결하면 큰 파일도 됩니다.');
        }
        const dataUrl = await readAsDataURL(prepared);
        return { file_path: dataUrl, file_name: prepared.name, file_size: prepared.size };
      }
      if (prepared.size > 45 * 1024 * 1024) {
        throw new Error('파일은 45MB까지 올릴 수 있어요. 동영상은 유튜브 링크로 올려 주세요.');
      }
      const ext = (String(prepared.name).split('.').pop() || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8);
      const path = boardId + '/' + Date.now() + '-' + Math.random().toString(36).slice(2, 8) + '.' + (ext || 'bin');
      const up = await sb.storage.from(CFG.STORAGE_BUCKET).upload(path, prepared, {
        contentType: prepared.type || undefined, cacheControl: '31536000', upsert: false
      });
      if (up.error) throw new Error(describeError(up.error));
      return { file_path: path, file_name: prepared.name, file_size: prepared.size };
    },

    /* --- 복사 --- */
    async copyCards(sourceCards, targetBoardId, targetColumnId) {
      let n = 0;
      for (let i = 0; i < sourceCards.length; i++) {
        const c = sourceCards[i];
        await api.addCard({
          board_id: targetBoardId,
          column_id: targetColumnId || null,
          type: c.type, title: c.title || '', body: c.body || '',
          url: c.url || null, file_path: c.file_path || null,
          file_name: c.file_name || null, file_size: c.file_size || null,
          color: c.color || '#ffffff',
          author: c.author || '익명',
          owner_id: deviceId(),
          position: i
        });
        n++;
      }
      await api.updateBoard(targetBoardId, {});
      return n;
    },

    async copyColumn(column, cards, targetBoardId, wall) {
      if (wall) {
        const n = await api.copyCards(cards, targetBoardId, null);
        return { column: null, count: n };
      }
      const newCol = await api.addColumn(targetBoardId, column.title);
      const n = await api.copyCards(cards, targetBoardId, newCol.id);
      return { column: newCol, count: n };
    }
  };

  function fileUrl(card) {
    if (!card || !card.file_path) return '';
    const p = card.file_path;
    if (/^(data:|blob:|https?:)/.test(p)) return p;
    if (state.mode === 'live' && sb) {
      try { return sb.storage.from(CFG.STORAGE_BUCKET).getPublicUrl(p).data.publicUrl; } catch (e) { return p; }
    }
    return p;
  }

  function readAsDataURL(file) {
    return new Promise(function (resolve, reject) {
      const fr = new FileReader();
      fr.onload = function () { resolve(fr.result); };
      fr.onerror = function () { reject(new Error('파일을 읽지 못했어요.')); };
      fr.readAsDataURL(file);
    });
  }

  async function compressImage(file) {
    try {
      if (!/^image\//.test(file.type) || file.type === 'image/gif' || file.size < 700 * 1024) return file;
      const bitmap = await createImageBitmap(file);
      const max = 1600;
      const longest = Math.max(bitmap.width, bitmap.height);
      if (longest <= max && file.size < 2.5 * 1024 * 1024) return file;
      const scale = Math.min(1, max / longest);
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(bitmap.width * scale);
      canvas.height = Math.round(bitmap.height * scale);
      canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise(function (r) { canvas.toBlob(r, 'image/jpeg', 0.86); });
      if (!blob) return file;
      const name = String(file.name || 'photo').replace(/\.[^.]+$/, '') + '.jpg';
      return new File([blob], name, { type: 'image/jpeg' });
    } catch (e) {
      return file;
    }
  }

  /* ------------------------------------------------------------------
     6. 모달 기초
     ------------------------------------------------------------------ */
  const modalStack = [];
  let suppressingPop = false;

  function openModal(html, opts) {
    opts = opts || {};
    const wrap = document.createElement('div');
    wrap.className = 'modal-backdrop';
    wrap.innerHTML = '<div class="modal ' + (opts.cls || '') + '" role="dialog" aria-modal="true">' + html + '</div>';
    root.appendChild(wrap);
    document.body.classList.add('modal-open');
    modalStack.push(wrap);
    // 이미 모달용 엔트리 위에 있으면 또 쌓지 않아요(뒤로가기 한 번에 모든 창을 닫기 위함)
    if (!(history.state && history.state.jbModal)) {
      try { history.pushState({ jbModal: 1 }, ''); } catch (e) { /* ignore */ }
    }
    wrap.addEventListener('click', function (e) {
      if (e.target === wrap && opts.dismissable !== false) closeModal(wrap);
    });
    $$('[data-close]', wrap).forEach(function (b) {
      b.addEventListener('click', function () { closeModal(wrap); });
    });
    wrap._onClose = opts.onClose || null;
    if (opts.onMount) opts.onMount(wrap);
    return wrap;
  }

  function closeModal(wrap) {
    const i = modalStack.indexOf(wrap);
    if (i < 0) return;
    modalStack.splice(i, 1);
    wrap.remove();
    if (wrap._onClose) { try { wrap._onClose(); } catch (e) { /* ignore */ } }
    if (!modalStack.length) {
      document.body.classList.remove('modal-open');
      if (history.state && history.state.jbModal) {
        suppressingPop = true;
        try { history.back(); } catch (e) { suppressingPop = false; }
      }
    }
  }

  window.addEventListener('popstate', function () {
    if (suppressingPop) {
      suppressingPop = false;
    }
    if (modalStack.length) {
      while (modalStack.length) {
        const w = modalStack.pop();
        w.remove();
        if (w._onClose) { try { w._onClose(); } catch (e) { /* ignore */ } }
      }
      document.body.classList.remove('modal-open');
    }
    // 모달을 닫으며 바뀈 히스토리 엔트리에 보드 주소를 다시 맞춰 둡니다
    applyDesiredUrl();
  });

  function modalHead(title) {
    return '<div class="modal-head"><h2>' + esc(title) + '</h2>' +
      '<button class="icon-btn" data-close aria-label="닫기">' + I.x + '</button></div>';
  }

  function confirmDialog(o) {
    return new Promise(function (resolve) {
      let done = false;
      const wrap = openModal(
        modalHead(o.title || '확인') +
        '<div class="modal-body"><p class="confirm-msg">' + (o.html || esc(o.message || '')) + '</p></div>' +
        '<div class="modal-foot"><button class="btn" data-close>취소</button>' +
        '<button class="btn ' + (o.danger ? 'danger' : 'primary') + '" id="cfOk">' + esc(o.confirm || '확인') + '</button></div>',
        {
          cls: 'sheet',
          onClose: function () { if (!done) { done = true; resolve(false); } },
          onMount: function (w) {
            $('#cfOk', w).addEventListener('click', function () {
              done = true; resolve(true); closeModal(w);
            });
          }
        }
      );
      return wrap;
    });
  }

  function askText(o) {
    return new Promise(function (resolve) {
      let done = false;
      const val = o.value == null ? '' : o.value;
      const wrap = openModal(
        modalHead(o.title || '입력') +
        '<div class="modal-body"><div class="field"><label>' + esc(o.label || '') +
        (o.required === false ? ' <span>(선택)</span>' : '') + '</label>' +
        (o.multiline
          ? '<textarea id="atInput" rows="4" placeholder="' + esc(o.placeholder || '') + '">' + esc(val) + '</textarea>'
          : '<input id="atInput" type="text" value="' + esc(val) + '" placeholder="' + esc(o.placeholder || '') + '" autocomplete="off">') +
        (o.hint ? '<p class="hint">' + esc(o.hint) + '</p>' : '') +
        '</div></div>' +
        '<div class="modal-foot"><button class="btn" data-close>취소</button>' +
        '<button class="btn primary" id="atOk">' + esc(o.confirm || '확인') + '</button></div>',
        {
          cls: 'sheet',
          onClose: function () { if (!done) { done = true; resolve(null); } },
          onMount: function (w) {
            const input = $('#atInput', w);
            function submit() {
              const v = input.value.trim();
              if (!v && o.required !== false) { input.focus(); return; }
              done = true; resolve(v); closeModal(w);
            }
            $('#atOk', w).addEventListener('click', submit);
            input.addEventListener('keydown', function (e) {
              if (e.key === 'Enter' && !o.multiline) { e.preventDefault(); submit(); }
            });
            setTimeout(function () { input.focus(); try { input.select(); } catch (e) { /* ignore */ } }, 80);
          }
        }
      );
      return wrap;
    });
  }

  function actionSheet(o) {
    const items = (o.items || []).filter(Boolean);
    return new Promise(function (resolve) {
      const wrap = openModal(
        modalHead(o.title || '메뉴') +
        '<div class="sheet-list">' + items.map(function (it, idx) {
          return '<button data-idx="' + idx + '" class="' + (it.danger ? 'danger' : '') + '">' +
            (it.icon || '') + '<span>' + esc(it.label) + '</span></button>';
        }).join('') + '</div>' +
        '<div class="modal-foot"><button class="btn" data-close>닫기</button></div>',
        {
          cls: 'sheet',
          onMount: function (w) {
            $$('[data-idx]', w).forEach(function (b) {
              b.addEventListener('click', function () {
                const it = items[Number(b.getAttribute('data-idx'))];
                closeModal(w);
                if (it && it.onClick) setTimeout(it.onClick, 30);
                resolve(it);
              });
            });
          }
        }
      );
      return wrap;
    });
  }

  /* ------------------------------------------------------------------
     7. 화면 라우팅
     ------------------------------------------------------------------ */
  function hideBoot() {
    const b = document.getElementById('boot');
    if (b) b.remove();
  }

  let desiredUrl = null;
  let urlTimers = [];

  function setUrl(params) {
    desiredUrl = Object.assign({}, desiredUrl || {}, params);
    applyDesiredUrl();
    // 모달을 닫으며 history.back()이 뒤늦게 실행되는 경우가 있어, 몇 번 더 맞춰 둡니다.
    urlTimers.forEach(clearTimeout);
    urlTimers = [];
    [60, 200, 600].forEach(function (ms) { urlTimers.push(setTimeout(applyDesiredUrl, ms)); });
  }

  function applyDesiredUrl() {
    if (!desiredUrl) return;
    try {
      const u = new URL(location.href);
      Object.keys(desiredUrl).forEach(function (k) {
        const v = desiredUrl[k];
        if (v == null || v === '') u.searchParams.delete(k);
        else u.searchParams.set(k, v);
      });
      if (u.toString() !== location.href) history.replaceState(history.state, '', u.toString());
    } catch (e) { /* ignore */ }
  }

  async function initStore() {
    const c = sbConfig();
    if (!c.url || !c.key) { state.mode = 'demo'; return; }
    try {
      if (!window.supabase) await loadScript(SUPABASE_CDN);
      sb = window.supabase.createClient(c.url, c.key, { auth: { persistSession: false } });
      const test = await sb.from('boards').select('id', { count: 'exact', head: true }).limit(1);
      if (test.error) throw new Error(describeError(test.error));
      state.mode = 'live';
    } catch (err) {
      console.warn('[조이 보드] Supabase 연결 실패 → 데모 모드', err);
      state.mode = 'demo';
      state.storeError = (err && err.message) || 'Supabase에 연결하지 못했어요.';
      sb = null;
    }
  }

  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      const s = document.createElement('script');
      s.src = src;
      s.onload = function () { resolve(); };
      s.onerror = function () { reject(new Error('스크립트를 불러오지 못했어요.')); };
      document.head.appendChild(s);
    });
  }

  async function boot() {
    deviceId();
    const q = new URLSearchParams(location.search);
    if (q.get('resetpin') === '1') {
      localStorage.removeItem(LSKEY.pin);
      setUrl({ resetpin: null });
      toast('관리자 PIN을 기본값 1234로 되돌렸어요.');
    }
    const boardId = q.get('b');
    await initStore();

    if (boardId) {
      await openBoard(boardId, true);
      return;
    }
    if (q.get('admin') === '1' && !isAdmin()) {
      renderLanding(true);
      return;
    }
    if (isAdmin()) { await renderDashboard(); return; }
    renderLanding(false);
  }

  /* ---------------- 시작 화면 ---------------- */
  function renderLanding(focusPin) {
    hideBoot();
    document.title = APP_NAME + ' · 강의용 보드';
    const demo = state.mode === 'demo';
    app.innerHTML =
      '<div class="landing"><div class="landing-inner">' +
        '<div class="brand"><span class="brand-mark">J</span><span>' + APP_NAME + '</span></div>' +
        '<h1>강의 현장에서<br>로그인 없이 함께 채우는 보드</h1>' +
        '<p class="lead">수강생은 링크나 QR만 열면 글·사진·링크·파일을 바로 올릴 수 있어요. ' +
        '업체별로 보드를 복제해 두고 수업마다 꺼내 쓰세요.</p>' +

        '<div class="landing-card">' +
          '<div class="field" style="margin-bottom:12px">' +
            '<label>관리자 PIN</label>' +
            '<div class="pin-row">' +
              '<input id="pinInput" inputmode="numeric" maxlength="6" type="password" placeholder="PIN 입력" autocomplete="off">' +
              '<button class="btn primary" id="pinGo">들어가기</button>' +
            '</div>' +
            (localStorage.getItem(LSKEY.pin)
              ? '<p class="hint">PIN을 잊으셨다면 주소 뒤에 <b>?resetpin=1</b>을 붙여 다시 열면 기본값 <b>1234</b>로 되돌릴 수 있어요.</p>'
              : '<p class="hint">처음 기본 PIN은 <b>1234</b>예요. 들어간 뒤 <b>설정</b>에서 바꿀 수 있어요.</p>') +
          '</div>' +
          '<p class="hint" style="margin:0">수강생은 PIN 없이 선생님이 보내드린 <b>보드 링크</b>로 바로 들어옵니다.</p>' +
        '</div>' +

        (demo
          ? '<div class="demo-banner">지금은 <b>데모 모드</b>예요 — 서버 연결 없이 이 브라우저에만 저장되며, 실제 수업에 쓰려면 Supabase를 연결해 주세요.</div>' +
            '<div class="landing-links"><button id="demoEnter">데모 보드 먼저 둘러보기 →</button></div>'
          : '') +
        (state.storeError
          ? '<div class="demo-banner" style="background:rgba(240,57,122,.12);border-color:rgba(240,57,122,.28);color:#ffc3d6">' +
            'Supabase에 연결하지 못했어요 — ' + esc(state.storeError) + '<br>관리자로 들어가 <b>설정</b>에서 연결을 확인해 주세요.</div>'
          : '') +
      '</div></div>';

    const input = $('#pinInput');
    const go = function () {
      const v = (input.value || '').trim();
      if (v === currentPin()) {
        setAdmin(true);
        setUrl({ admin: null });
        renderDashboard();
      } else {
        input.value = '';
        input.focus();
        toast('PIN이 맞지 않아요.', 'err');
      }
    };
    $('#pinGo').addEventListener('click', go);
    input.addEventListener('keydown', function (e) { if (e.key === 'Enter') go(); });
    if (focusPin) setTimeout(function () { input.focus(); }, 200);

    const demoBtn = $('#demoEnter');
    if (demoBtn) {
      demoBtn.addEventListener('click', function () {
        setAdmin(true);
        renderDashboard();
      });
    }
  }

  /* ---------------- 보드 목록 (관리자 대시보드) ---------------- */
  async function renderDashboard() {
    if (!isAdmin()) { renderLanding(false); return; }
    hideBoot();
    document.title = '내 보드 · ' + APP_NAME;
    setUrl({ admin: null, b: null });

    let boards;
    try {
      boards = await api.listBoards();
    } catch (err) {
      app.innerHTML = '<div class="landing"><div class="landing-inner">' +
        '<div class="brand"><span class="brand-mark">J</span><span>' + APP_NAME + '</span></div>' +
        '<h1 style="font-size:24px">보드를 불러오지 못했어요</h1>' +
        '<p class="lead">' + esc((err && err.message) || '') + '</p>' +
        '<div class="landing-links"><button id="toSettings">설정 확인하기</button></div></div></div>';
      const b = $('#toSettings');
      if (b) b.addEventListener('click', openAppSettings);
      return;
    }
    state.boards = boards || [];

    app.innerHTML =
      '<div class="dash">' +
        '<div class="topbar">' +
          '<h1>최근</h1><div class="spacer"></div>' +
          '<div class="actions">' +
            '<button class="icon-btn" data-act="settings-app" aria-label="설정">' + I.gear + '</button>' +
          '</div>' +
        '</div>' +
        '<div class="dash-title"><h2>최근</h2><span class="count" id="boardCount"></span></div>' +
        '<div class="toolbar">' +
          '<label class="search-box">' + I.search +
            '<input id="boardSearch" type="search" placeholder="보드 검색" autocomplete="off">' +
          '</label>' +
          '<select class="sort-select" id="boardSort" aria-label="정렬">' +
            '<option value="updated">최근 수정</option>' +
            '<option value="created">최근 만든</option>' +
            '<option value="title">이름순</option>' +
          '</select>' +
        '</div>' +
        '<div id="boardListWrap"></div>' +
        '<button class="fab" data-act="new-board" aria-label="보드 만들기">' + I.plus + '</button>' +
        '<div class="bottom-bar">' +
          '<button class="on" data-act="noop">' + I.grid + '<span>보드</span></button>' +
          '<button data-act="new-board">' + I.plus + '<span>만들기</span></button>' +
          '<button data-act="settings-app">' + I.gear + '<span>설정</span></button>' +
        '</div>' +
      '</div>';

    const search = $('#boardSearch');
    const sort = $('#boardSort');
    const paint = function () {
      const q = (search.value || '').trim().toLowerCase();
      let list = state.boards.slice();
      if (q) {
        list = list.filter(function (b) {
          return (b.title || '').toLowerCase().indexOf(q) >= 0 || (b.description || '').toLowerCase().indexOf(q) >= 0;
        });
      }
      const sv = sort.value;
      list.sort(function (a, b) {
        if (sv === 'title') return String(a.title).localeCompare(String(b.title), 'ko');
        if (sv === 'created') return String(b.created_at).localeCompare(String(a.created_at));
        return String(b.updated_at).localeCompare(String(a.updated_at));
      });
      const wrap = $('#boardListWrap');
      $('#boardCount').textContent = state.boards.length ? state.boards.length + '개' : '';
      if (!list.length) {
        wrap.innerHTML = '<div class="empty"><div class="empty-emoji">📋</div>' +
          '<h3>' + (q ? '검색 결과가 없어요' : '첫 보드를 만들어 보세요') + '</h3>' +
          '<p>' + (q ? '다른 이름으로 찾아보세요.' : '업체별로 보드를 만들고, 필요할 때 통째로 복제해 쓰면 돼요.') + '</p>' +
          (q ? '' : '<div style="margin-top:18px"><button class="btn primary" data-act="new-board">보드 만들기</button></div>') +
          '</div>';
        return;
      }
      wrap.innerHTML = '<ul class="board-list">' + list.map(boardRow).join('') + '</ul>';
    };
    search.addEventListener('input', paint);
    sort.addEventListener('change', paint);
    paint();
  }

  function boardRow(b) {
    const isWall = b.layout === 'wall';
    return '<li class="board-row" data-act="open-board" data-id="' + b.id + '">' +
      '<div class="thumb" style="background-color:' + esc(b.cover || '#3b8f7d') + '">' +
        (isWall ? I.grid : I.columns) + '</div>' +
      '<div class="board-row-main">' +
        '<h3>' + esc(b.title) + '</h3>' +
        '<p>' + esc(OWNER) + ' · ' + esc(timeAgo(b.updated_at)) + ' · ' + (isWall ? '메모형' : '칼럼형') + '</p>' +
      '</div>' +
      '<button class="kebab" data-act="board-menu" data-id="' + b.id + '" aria-label="보드 메뉴">' + I.dots + '</button>' +
    '</li>';
  }

  /* ---------------- 보드 화면 ---------------- */
  async function openBoard(id, initial) {
    hideBoot();
    state.boardId = id;
    state.select = { on: false, ids: new Set() };
    app.innerHTML = '<div class="board theme-light"><div style="padding:80px 20px;text-align:center;color:#8b93a1">' +
      '<div class="spinner"></div>보드를 불러오는 중…</div></div>';
    try {
      const data = await api.boardData(id);
      if (!data) {
        app.innerHTML = '<div class="landing"><div class="landing-inner" style="text-align:center">' +
          '<div class="brand" style="justify-content:center"><span class="brand-mark">J</span><span>' + APP_NAME + '</span></div>' +
          '<h1 style="font-size:24px">보드를 찾을 수 없어요</h1>' +
          '<p class="lead">링크가 정확한지 확인해 주세요. 삭제되었거나 주소가 잘못되었을 수 있어요.</p>' +
          (isAdmin() ? '<div class="landing-links" style="justify-content:center"><button id="goDash">내 보드로 가기</button></div>' : '') +
          '</div></div>';
        const g = $('#goDash');
        if (g) g.addEventListener('click', function () { setUrl({ b: null }); renderDashboard(); });
        return;
      }
      state.bd = data;
      state.storeError = '';
      renderBoard(true);
      if (initial) setUrl({ b: id });
      setupRealtime();
    } catch (err) {
      app.innerHTML = '<div class="landing"><div class="landing-inner"><div class="brand">' +
        '<span class="brand-mark">J</span><span>' + APP_NAME + '</span></div>' +
        '<h1 style="font-size:23px">보드를 열지 못했어요</h1>' +
        '<p class="lead">' + esc((err && err.message) || '') + '</p></div></div>';
    }
  }

  function layoutLabel(b) { return b.layout === 'wall' ? '메모형' : '칼럼형'; }

  function commentsFor(cardId) {
    if (!state.bd) return [];
    return state.bd.comments.filter(function (c) { return c.card_id === cardId; });
  }
  function likesFor(cardId) {
    if (!state.bd) return [];
    return state.bd.likes.filter(function (l) { return l.card_id === cardId; });
  }

  function renderBoard(resetScroll) {
    const d = state.bd;
    if (!d) return;
    const b = d.board;
    const admin = isAdmin();
    const wall = b.layout === 'wall';
    const bg = b.background || '#f4f5f8';
    const scrollX = window.scrollX || 0, scrollY = window.scrollY || 0;
    const bodyEl = $('.board-body');
    const bodyScroll = bodyEl ? bodyEl.scrollLeft : 0;

    document.title = b.title + ' · ' + APP_NAME;

    app.innerHTML =
      '<div class="board theme-' + (b.theme === 'dark' ? 'dark' : 'light') + '" style="--bg:' + esc(bg) + '" id="boardRoot">' +
        '<header class="board-top">' +
          '<div class="bt-left">' +
            (admin ? '<button class="icon-btn" data-act="back-dash" aria-label="보드 목록">' + I.left + '</button>' : '') +
            '<div class="bt-title">' +
              '<h1>' + esc(b.title) + '</h1>' +
              '<p>' + esc(layoutLabel(b)) + ' · ' + d.cards.length + '개 글' +
                (state.mode === 'live' ? ' · 실시간' : ' · 데모') +
                (state.presence > 1 ? ' · ' + state.presence + '명 접속' : '') + '</p>' +
            '</div>' +
          '</div>' +
          '<div class="bt-actions">' +
            '<button class="avatar-btn" data-act="my-name" aria-label="내 이름">' + esc(initials(myName() || '?')) + '</button>' +
            (admin ? '<button class="icon-btn wide-only" data-act="export" aria-label="내보내기" title="CSV · 인쇄로 내보내기">' + I.download + '</button>' : '') +
            '<button class="icon-btn" data-act="share" aria-label="공유">' + I.share + '</button>' +
            (admin ? '<button class="icon-btn" data-act="board-menu" aria-label="보드 메뉴">' + I.dots + '</button>' : '') +
          '</div>' +
        '</header>' +
        (wall ? wallBody(d, admin) : columnsBody(d, admin)) +
        (state.select.on ? selectBar() : '') +
      '</div>';

    if (!resetScroll) {
      window.scrollTo(scrollX, scrollY);
      const nb = $('.board-body');
      if (nb) nb.scrollLeft = bodyScroll;
    }

    if (state.detail && state.detail.wrap && document.body.contains(state.detail.wrap)) {
      renderDetailBody(state.detail.wrap, state.detail.cardId);
    }
  }

  function columnsBody(d, admin) {
    if (!d.columns.length) {
      return '<div class="board-body"><div class="board-empty" style="flex:1">' +
        '<div class="big">🧩</div>' +
        (admin
          ? '아직 칼럼이 없어요.<br>칼럼을 추가하고 카드를 모아 보세요.'
          : '아직 칼럼이 없어요.<br>선생님이 칼럼을 준비 중이에요.') +
        (admin ? '<div style="margin-top:18px"><button class="btn primary" data-act="add-column">칼럼 추가</button></div>' : '') +
        '</div></div>';
    }
    return '<div class="board-body">' +
      d.columns.map(function (col) {
        const cards = d.cards.filter(function (c) { return c.column_id === col.id; });
        return '<section class="column" data-col="' + col.id + '">' +
          '<div class="col-head">' +
            '<h2>' + esc(col.title) + '</h2>' +
            (admin ? '<button class="icon-btn" data-act="col-menu" data-col="' + col.id + '" aria-label="칼럼 메뉴">' + I.dots + '</button>' : '') +
          '</div>' +
          '<button class="col-add" data-act="add-card" data-col="' + col.id + '" aria-label="카드 추가">' + I.plus + '</button>' +
          '<div class="col-cards">' + cards.map(cardHtml).join('') + '</div>' +
        '</section>';
      }).join('') +
      (admin ? '<button class="add-column" data-act="add-column">' + I.plus + '<span>칼럼 추가</span></button>' : '') +
    '</div>';
  }

  function wallBody(d, admin) {
    return '<div class="wall">' +
      (d.cards.length
        ? d.cards.map(cardHtml).join('')
        : '<div class="board-empty"><div class="big">🪧</div>아직 올라온 글이 없어요.<br>' +
          (admin ? '오른쪽 아래 <b>+</b> 버튼으로 첫 글을 남겨 보세요.' : '첫 글을 남겨 보세요!') + '</div>') +
      '</div>' +
      (state.select.on ? '' : '<button class="fab" data-act="add-card" data-col="" aria-label="카드 추가">' + I.plus + '</button>');
  }

  function selectBar() {
    const n = state.select.ids.size;
    return '<div class="select-bar">' +
      '<span class="sel-count">' + n + '개 선택</span>' +
      '<button class="btn small" data-act="select-all">전체</button>' +
      '<button class="btn small primary" data-act="copy-selected"' + (n ? '' : ' disabled') + '>복사</button>' +
      '<button class="btn small ghost" data-act="cancel-select">취소</button>' +
    '</div>';
  }

  /* ---------------- 카드 HTML ---------------- */
  function cardHtml(c) {
    const dev = deviceId();
    const liked = state.bd.likes.some(function (l) { return l.card_id === c.id && l.device_id === dev; });
    const likeN = likesFor(c.id).length;
    const cmtN = commentsFor(c.id).length;
    const mine = c.owner_id && c.owner_id === dev;
    const canManage = isAdmin() || mine;
    const selecting = state.select.on;
    const picked = state.select.ids.has(c.id);
    const copyable = canCopyCard(c);
    const hasFile = hasCardFile(c);

    return '<article class="card' + (selecting ? ' selectable' : '') + (picked ? ' sel' : '') +
      '" data-card="' + c.id + '" style="--card-bg:' + esc(c.color || '#ffffff') + '">' +
      (selecting ? '<span class="sel-check">' + I.check + '</span>' : '') +
      '<div class="card-main' + (c.type === 'text' ? '' : ' pad0') + '">' + cardBody(c) + '</div>' +
      '<div class="card-foot">' +
        '<button class="card-act like ' + (liked ? 'on' : '') + '" data-act="like" data-card="' + c.id + '" aria-label="좋아요">' +
          I.heart + '<span class="like-n">' + (likeN || '') + '</span></button>' +
        '<button class="card-act" data-act="comments" data-card="' + c.id + '" aria-label="댓글">' +
          I.comment + '<span>' + (cmtN || '') + '</span></button>' +
        (copyable ? '<button class="card-act mini copy-act" data-act="copy-card" data-card="' + c.id + '" aria-label="글 복사" title="글 복사">' + I.copy + '</button>' : '') +
        (hasFile ? '<button class="card-act mini" data-act="save-file" data-card="' + c.id + '" aria-label="파일 저장" title="파일 저장">' + I.download + '</button>' : '') +
        '<span class="card-author">' + esc(c.author || '익명') + '</span>' +
        (canManage && !selecting ? '<button class="card-act menu" data-act="card-menu" data-card="' + c.id + '" aria-label="카드 메뉴">' + I.dots + '</button>' : '') +
      '</div>' +
    '</article>';
  }

  function ytId(url) {
    const m = String(url || '').match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([\w-]{6,})/);
    return m ? m[1] : null;
  }

  function safeHref(u) {
    const s = String(u || '').trim();
    return /^https?:\/\//i.test(s) ? s : '#';
  }

  function safeMedia(u) {
    const s = String(u || '').trim();
    return /^(https?:|data:|blob:)/i.test(s) ? s : '';
  }
  function domainOf(url) {
    try { return new URL(url).hostname.replace(/^www\./, ''); } catch (e) { return String(url || ''); }
  }
  function faviconFor(domain) {
    return 'https://www.google.com/s2/favicons?domain=' + encodeURIComponent(domain) + '&sz=64';
  }

  function cardBody(c) {
    const title = c.title ? '<h3>' + esc(c.title) + '</h3>' : '';
    const text = c.body ? '<div class="card-text">' + esc(c.body) + '</div>' : '';

    if (c.type === 'image') {
      const u = safeMedia(fileUrl(c));
      return '<div class="card-media" data-act="lightbox" data-src="' + esc(u) + '" role="button" tabindex="0">' +
          '<img src="' + esc(u) + '" alt="' + esc(c.title || c.file_name || '사진') + '" loading="lazy">' +
        '</div>' + ((title || text) ? '<div class="card-extra">' + title + text + '</div>' : '');
    }

    if (c.type === 'video') {
      const u = safeMedia(fileUrl(c));
      return '<div class="card-media"><video src="' + esc(u) + '" controls playsinline preload="metadata"></video></div>' +
        ((title || text) ? '<div class="card-extra">' + title + text + '</div>' : '');
    }

    if (c.type === 'file') {
      const u = safeMedia(fileUrl(c));
      return '<a class="file-row" href="' + esc(u) + '" download="' + esc(c.file_name || '') + '" target="_blank" rel="noopener">' +
          '<span class="file-icon">' + I.file + '</span>' +
          '<span class="file-meta"><span class="file-name">' + esc(c.file_name || c.title || '첨부파일') + '</span>' +
          '<span class="file-size">' + esc(fmtBytes(c.file_size)) + '</span></span>' +
        '</a>' + (text ? '<div style="padding:0 14px 12px">' + text + '</div>' : '');
    }

    if (c.type === 'link') {
      const yt = ytId(c.url);
      const dom = domainOf(c.url);
      if (yt) {
        return '<div class="link-thumb" data-act="play-yt" data-yt="' + esc(yt) + '" role="button" tabindex="0" ' +
            'style="background-image:url(\'https://i.ytimg.com/vi/' + esc(yt) + '/hqdefault.jpg\')">' +
            '<span class="play"><span>' + I.play + '</span></span>' +
          '</div>' +
          '<a class="link-body" href="' + esc(safeHref(c.url)) + '" target="_blank" rel="noopener">' +
            '<span class="link-meta"><span class="link-title">' + esc(c.title || 'YouTube 영상') + '</span>' +
            '<span class="link-domain">' + esc(dom) + '</span></span>' +
          '</a>' + (text ? '<div style="padding:0 14px 12px">' + text + '</div>' : '');
      }
      return '<a class="link-body" href="' + esc(safeHref(c.url)) + '" target="_blank" rel="noopener">' +
          '<span class="link-favicon"><img src="' + esc(faviconFor(dom)) + '" alt="" loading="lazy" ' +
            'onerror="this.style.display=\'none\'"></span>' +
          '<span class="link-meta">' +
            '<span class="link-title">' + esc(c.title || dom) + '</span>' +
            '<span class="link-domain">' + esc(dom) + '</span>' +
          '</span>' +
        '</a>' + (text ? '<div style="padding:0 14px 12px">' + text + '</div>' : '');
    }

    return title + text;
  }

  /* ------------------------------------------------------------------
     8. 보드 액션 (카드 작성·수정·삭제·복사)
     ------------------------------------------------------------------ */
  async function refreshBoard(silent) {
    if (!state.boardId) return;
    try {
      const data = await api.boardData(state.boardId);
      if (!data) return;
      state.bd = data;
      renderBoard(false);
    } catch (err) {
      if (!silent) toast(err.message || '새로고침에 실패했어요.', 'err');
    }
  }

  const scheduleRefresh = debounce(function () { refreshBoard(true); }, 220);

  function setupRealtime() {
    teardownRealtime();
    if (state.mode === 'demo') {
      if (bc) {
        bc.onmessage = function (e) {
          if (e && e.data && e.data.boardId === state.boardId) scheduleRefresh();
        };
      }
      return;
    }
    if (!sb) return;
    channel = sb.channel('board-' + state.boardId, { config: { presence: { key: deviceId() } } })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'cards', filter: 'board_id=eq.' + state.boardId }, scheduleRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'comments', filter: 'board_id=eq.' + state.boardId }, scheduleRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'likes', filter: 'board_id=eq.' + state.boardId }, scheduleRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'columns', filter: 'board_id=eq.' + state.boardId }, scheduleRefresh)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'boards', filter: 'id=eq.' + state.boardId }, scheduleRefresh)
      .on('presence', { event: 'sync' }, function () {
        try {
          const st = channel.presenceState();
          let n = 0;
          Object.keys(st).forEach(function (k) { n += (st[k] || []).length; });
          if (n !== state.presence) { state.presence = n; updatePresenceLabel(); }
        } catch (e) { /* ignore */ }
      });

    channel.subscribe(function (status) {
      if (status === 'SUBSCRIBED') {
        try { channel.track({ device: deviceId(), name: myName() || '익명' }); } catch (e) { /* ignore */ }
      }
    });
  }

  function teardownRealtime() {
    if (channel && sb) { try { sb.removeChannel(channel); } catch (e) { /* ignore */ } }
    channel = null;
    state.presence = 0;
  }

  function updatePresenceLabel() {
    const d = state.bd; if (!d) return;
    const p = $('.bt-title p');
    if (!p) return;
    p.textContent = layoutLabel(d.board) + ' · ' + d.cards.length + '개 글' +
      (state.mode === 'live' ? ' · 실시간' : ' · 데모') +
      (state.presence > 1 ? ' · ' + state.presence + '명 접속' : '');
  }

  function openComposer(columnId, editCard) {
    const isEdit = !!editCard;
    const c = editCard || {};
    const type0 = isEdit ? (c.type === 'link' ? 'link' : c.type === 'text' ? 'text' : 'file') : 'text';
    const colName = (function () {
      if (!state.bd) return '';
      const col = state.bd.columns.filter(function (x) { return x.id === columnId; })[0];
      return col ? col.title : (state.bd.board.layout === 'wall' ? '메모' : '');
    })();

    const wrap = openModal(
      modalHead(isEdit ? '카드 수정' : '카드 추가') +
      '<div class="modal-body composer">' +
        (colName ? '<p class="composer-where">' + esc(colName) + ' 칼럼에 ' + (isEdit ? '수정' : '추가') + '</p>' : '') +
        '<div class="seg tabs" id="cpTabs">' +
          '<button data-tab="text" class="' + (type0 === 'text' ? 'on' : '') + '">글</button>' +
          '<button data-tab="link" class="' + (type0 === 'link' ? 'on' : '') + '">링크</button>' +
          '<button data-tab="file" class="' + (type0 === 'file' ? 'on' : '') + '">사진·영상·파일</button>' +
        '</div>' +
        '<div class="pane ' + ((type0 === 'text' || type0 === 'link') ? 'on' : '') + '" data-pane="text link" style="margin-top:16px">' +
          '<div class="field"><label>제목 <span>(선택)</span></label>' +
            '<input id="cpTitle" type="text" value="' + esc(c.title || '') + '" placeholder="예: ChatGPT, 오늘의 질문"></div>' +
        '</div>' +
        '<div class="pane ' + (type0 === 'text' ? 'on' : '') + '" data-pane="text">' +
          '<div class="field"><label>내용</label>' +
            '<textarea id="cpBody" rows="6" placeholder="수강생과 나누고 싶은 내용을 적어 주세요.">' + esc(c.body || '') + '</textarea></div>' +
        '</div>' +
        '<div class="pane ' + (type0 === 'link' ? 'on' : '') + '" data-pane="link">' +
          '<div class="field"><label>링크 주소</label>' +
            '<input id="cpUrl" type="url" value="' + esc(c.url || '') + '" placeholder="https://" inputmode="url">' +
            '<p class="hint">유튜브 링크는 카드에서 바로 재생되고, 다른 링크는 미리보기 카드로 보여요.</p></div>' +
        '</div>' +
        '<div class="pane ' + (type0 === 'file' ? 'on' : '') + '" data-pane="file">' +
          '<div class="field"><label>사진 · 동영상 · 파일</label>' +
            '<label class="file-drop" id="cpDrop"><input type="file" id="cpFile" hidden>' +
              '<span id="cpDropText">' + (isEdit && c.file_name ? esc(c.file_name) : '파일을 선택하거나 여기로 끌어다 놓으세요') + '</span>' +
            '</label>' +
            '<div class="file-preview" id="cpPreview"></div>' +
            '<p class="hint">사진 · 동영상 · 문서 모두 올릴 수 있어요. 큰 사진은 자동으로 줄여서 올려요.</p>' +
          '</div>' +
        '</div>' +
        '<div class="field"><label>카드 색상</label><div class="swatches" id="cpColors">' +
          CARD_COLORS.map(function (col) {
            return '<button class="swatch ' + ((c.color || '#ffffff') === col ? 'on' : '') + '" data-color="' + col + '" style="background:' + col + '" aria-label="카드 색"></button>';
          }).join('') +
        '</div></div>' +
        '<div class="field"><label>이름 <span>(선택)</span></label>' +
          '<input id="cpAuthor" type="text" value="' + esc(isEdit ? (c.author || '') : (myName() || (isAdmin() ? OWNER : ''))) + '" placeholder="익명" maxlength="20"></div>' +
      '</div>' +
      '<div class="modal-foot">' +
        '<button class="btn" data-close>취소</button>' +
        '<button class="btn primary" id="cpSubmit">' + (isEdit ? '저장' : '올리기') + '</button>' +
      '</div>',
      { cls: 'wide' }
    );

    let tab = type0;
    let color = c.color || '#ffffff';
    let file = null;
    let previewUrl = '';

    const tabs = $$('#cpTabs button', wrap);
    const panes = $$('.pane', wrap);
    function showTab(t) {
      tab = t;
      tabs.forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-tab') === t); });
      panes.forEach(function (p) { p.classList.toggle('on', p.getAttribute('data-pane').split(' ').indexOf(t) >= 0); });
    }
    tabs.forEach(function (b) {
      b.addEventListener('click', function () { showTab(b.getAttribute('data-tab')); });
    });

    $$('#cpColors .swatch', wrap).forEach(function (s) {
      s.addEventListener('click', function () {
        color = s.getAttribute('data-color');
        $$('#cpColors .swatch', wrap).forEach(function (x) { x.classList.toggle('on', x === s); });
      });
    });

    const preview = $('#cpPreview', wrap);
    function paintPreview() {
      preview.innerHTML = '';
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      previewUrl = '';
      if (!file && isEdit && c.type && c.type !== 'text' && c.type !== 'link') {
        const u = fileUrl(c);
        if (c.type === 'image') preview.innerHTML = '<img src="' + esc(u) + '" alt="">';
        else if (c.type === 'video') preview.innerHTML = '<video src="' + esc(u) + '" controls playsinline></video>';
        else preview.innerHTML = '<div class="file-chip">' + I.file + '<span>' + esc(c.file_name || '첨부파일') + '</span></div>';
      }
      if (file) {
        previewUrl = URL.createObjectURL(file);
        if (/^image\//.test(file.type)) preview.innerHTML = '<img src="' + previewUrl + '" alt="">';
        else if (/^video\//.test(file.type)) preview.innerHTML = '<video src="' + previewUrl + '" controls playsinline></video>';
        else preview.innerHTML = '<div class="file-chip">' + I.file + '<span>' + esc(file.name) + ' · ' + fmtBytes(file.size) + '</span></div>';
      }
      $('#cpDropText', wrap).textContent = file ? file.name : (isEdit && c.file_name ? c.file_name : '파일을 선택하거나 여기로 끌어다 놓으세요');
      const drop = $('#cpDrop', wrap);
      if (drop) drop.classList.toggle('has', !!file || (isEdit && !!c.file_name));
    }
    paintPreview();

    $('#cpFile', wrap).addEventListener('change', function (e) {
      file = (e.target.files || [])[0] || null;
      paintPreview();
    });

    const submit = $('#cpSubmit', wrap);
    submit.addEventListener('click', async function () {
      const title = ($('#cpTitle', wrap) ? $('#cpTitle', wrap).value : '').trim();
      const body = ($('#cpBody', wrap) ? $('#cpBody', wrap).value : '').trim();
      let url = ($('#cpUrl', wrap) ? $('#cpUrl', wrap).value : '').trim();
      const author = ($('#cpAuthor', wrap) ? $('#cpAuthor', wrap).value : '').trim() || '익명';

      let type = tab;
      let fileData = null;

      if (tab === 'text' && !title && !body) { toast('제목이나 내용을 적어 주세요.', 'err'); return; }
      if (tab === 'link') {
        if (!url) { toast('링크 주소를 입력해 주세요.', 'err'); return; }
        if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
        try { new URL(url); } catch (e) { toast('링크 주소 형식이 올바르지 않아요.', 'err'); return; }
      }
      if (tab === 'file') {
        if (!file && !(isEdit && c.file_path)) { toast('올릴 파일을 선택해 주세요.', 'err'); return; }
        if (file) {
          const mime = file.type || '';
          type = /^image\//.test(mime) ? 'image' : /^video\//.test(mime) ? 'video' : 'file';
        } else {
          type = c.type;
        }
      }

      submit.disabled = true;
      const oldText = submit.textContent;
      submit.textContent = file ? '올리는 중…' : '저장 중…';
      try {
        if (file) {
          const up = await api.upload(file, state.boardId);
          fileData = up;
        }
        const payload = {
          type: type,
          title: title,
          body: body,
          url: tab === 'link' ? url : null,
          color: color,
          author: author
        };
        if (fileData) {
          payload.file_path = fileData.file_path;
          payload.file_name = fileData.file_name;
          payload.file_size = fileData.file_size;
        } else if (tab !== 'file') {
          payload.file_path = null; payload.file_name = null; payload.file_size = null;
        }

        setMyName(author);

        if (isEdit) {
          await api.updateCard(c.id, payload);
        } else {
          payload.board_id = state.boardId;
          payload.column_id = columnId || null;
          payload.owner_id = deviceId();
          await api.addCard(payload);
        }
        closeModal(wrap);
        toast(isEdit ? '카드를 수정했어요.' : '카드를 올렸어요.');
        await refreshBoard(true);
        if (state.mode === 'demo' && bc) { /* ping은 저장 시 자동 */ }
      } catch (err) {
        toast(err.message || '저장하지 못했어요.', 'err');
        submit.disabled = false;
        submit.textContent = oldText;
      }
    });
  }

  function openCardDetail(cardId, focusComments) {
    const card = state.bd.cards.filter(function (c) { return c.id === cardId; })[0];
    if (!card) return;
    const wrap = openModal(
      modalHead(card.title || TYPE_LABEL[card.type] || '카드') +
      '<div class="modal-body" id="detailBody"></div>' +
      '<div class="modal-foot"><button class="btn" data-close>닫기</button>' +
        (card.type === 'link' && card.url ? '<a class="btn primary auto" href="' + esc(safeHref(card.url)) + '" target="_blank" rel="noopener">링크 열기</a>' : '') +
      '</div>',
      { cls: 'wide' }
    );
    state.detail = { cardId: cardId, wrap: wrap };
    wrap._onClose = function () { state.detail = null; };
    renderDetailBody(wrap, cardId);
    if (focusComments) {
      setTimeout(function () {
        const ta = $('#cmtInput', wrap);
        if (!ta) return;
        try { ta.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) { /* ignore */ }
        ta.focus();
      }, 120);
    }
  }

  function renderDetailBody(wrap, cardId) {
    const card = state.bd.cards.filter(function (c) { return c.id === cardId; })[0];
    if (!card) return;
    const body = $('#detailBody', wrap);
    if (!body) return;
    const u = fileUrl(card);
    const cmts = commentsFor(cardId);
    const likeN = likesFor(cardId).length;
    const dev = deviceId();
    const liked = state.bd.likes.some(function (l) { return l.card_id === cardId && l.device_id === dev; });

    let media = '';
    if (card.type === 'image' && u) media = '<div class="card-detail-media"><img src="' + esc(u) + '" alt=""></div>';
    if (card.type === 'video' && u) media = '<div class="card-detail-media"><video src="' + esc(u) + '" controls playsinline></video></div>';
    if (card.type === 'file' && u) {
      media = '<a class="file-row" href="' + esc(safeMedia(u)) + '" download="' + esc(card.file_name || '') + '" target="_blank" rel="noopener" style="padding:0 0 14px">' +
        '<span class="file-icon">' + I.file + '</span><span class="file-meta">' +
        '<span class="file-name">' + esc(card.file_name || '첨부파일') + '</span>' +
        '<span class="file-size">' + esc(fmtBytes(card.file_size)) + '</span></span></a>';
    }
    if (card.type === 'link' && card.url) {
      media = '<a class="link-body" href="' + esc(safeHref(card.url)) + '" target="_blank" rel="noopener" style="padding:0 0 14px">' +
        '<span class="link-favicon"><img src="' + esc(faviconFor(domainOf(card.url))) + '" alt=""></span>' +
        '<span class="link-meta"><span class="link-title">' + esc(card.title || domainOf(card.url)) + '</span>' +
        '<span class="link-domain">' + esc(card.url) + '</span></span></a>';
    }

    const actions =
      '<div class="detail-actions">' +
        (canCopyCard(card) ? '<button class="btn small primary copy-cta" data-act="copy-card" data-card="' + card.id + '">' +
          I.copy + '글 복사</button>' : '') +
        (hasCardFile(card) ? '<button class="btn small save-cta" data-act="save-file" data-card="' + card.id + '">' +
          I.download + '파일 저장</button>' : '') +
      '</div>';

    body.innerHTML = media + actions +
      (card.title ? '<h3 style="font-size:19px;margin-bottom:8px">' + esc(card.title) + '</h3>' : '') +
      (card.body ? '<div class="detail-text">' + esc(card.body) + '</div>' : '') +
      '<div class="detail-meta">' + esc(card.author || '익명') + ' · ' + esc(fmtDateTime(card.created_at)) +
        ' · <button class="card-act like ' + (liked ? 'on' : '') + '" data-act="like" data-card="' + card.id + '">' +
        I.heart + '<span class="like-n">' + (likeN || '') + '</span></button></div>' +
      '<div class="cmt-list" id="cmtList">' +
        (cmts.length ? cmts.map(commentHtml).join('') : '<p class="cmt-empty">아직 댓글이 없어요. 첫 댓글을 남겨 보세요.</p>') +
      '</div>' +
      '<div class="cmt-form">' +
        '<textarea id="cmtInput" rows="1" placeholder="댓글 남기기…"></textarea>' +
        '<button class="btn primary small" id="cmtSend">등록</button>' +
      '</div>';

    const send = function () {
      const ta = $('#cmtInput', body);
      const text = (ta.value || '').trim();
      if (!text) return;
      api.addComment({
        card_id: card.id, board_id: state.boardId, body: text,
        author: myName() || '익명', owner_id: deviceId()
      }).then(function () {
        ta.value = '';
        return refreshBoard(true);
      }).then(function () {
        renderDetailBody(wrap, cardId);
      }).catch(function (err) {
        toast(err.message || '댓글을 남기지 못했어요.', 'err');
      });
    };
    $('#cmtSend', body).addEventListener('click', send);
    $('#cmtInput', body).addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
    });
  }

  function commentHtml(c) {
    return '<div class="cmt"><span class="cmt-avatar" style="background:' + avatarColor(c.author) + '">' +
      esc(initials(c.author)) + '</span>' +
      '<div class="cmt-main"><div class="cmt-top"><span class="cmt-name">' + esc(c.author || '익명') + '</span>' +
      '<span class="cmt-time">' + esc(timeAgo(c.created_at)) + '</span>' +
      (isAdmin() ? '<button class="cmt-del" data-act="del-comment" data-id="' + c.id + '" aria-label="댓글 삭제">' + I.x + '</button>' : '') +
      '</div><div class="cmt-body">' + esc(c.body) + '</div></div></div>';
  }

  function avatarColor(name) {
    const palette = ['#7c8ae0', '#4fa887', '#d4768a', '#c79a4b', '#8b7bc4', '#4f9bb5', '#b5735a'];
    let h = 0;
    String(name || '').split('').forEach(function (ch) { h = (h * 31 + ch.charCodeAt(0)) % 997; });
    return palette[h % palette.length];
  }

  function toggleLike(cardId, btn) {
    const dev = deviceId();
    const liked = state.bd.likes.some(function (l) { return l.card_id === cardId && l.device_id === dev; });
    const next = !liked;
    if (next) state.bd.likes.push({ card_id: cardId, board_id: state.boardId, device_id: dev });
    else state.bd.likes = state.bd.likes.filter(function (l) { return !(l.card_id === cardId && l.device_id === dev); });
    syncLikeButtons(cardId);
    api.like(cardId, next).catch(function (err) {
      if (next) state.bd.likes = state.bd.likes.filter(function (l) { return !(l.card_id === cardId && l.device_id === dev); });
      else state.bd.likes.push({ card_id: cardId, board_id: state.boardId, device_id: dev });
      syncLikeButtons(cardId);
      toast('좋아요를 저장하지 못했어요.', 'err');
    });
  }

  function syncLikeButtons(cardId) {
    const dev = deviceId();
    const n = likesFor(cardId).length;
    const liked = state.bd.likes.some(function (l) { return l.card_id === cardId && l.device_id === dev; });
    $$('[data-act="like"][data-card="' + cardId + '"]').forEach(function (b) {
      b.classList.toggle('on', liked);
      const s = $('.like-n', b);
      if (s) s.textContent = n || '';
    });
  }

  /* ------------------------------------------------------------------
     9. 복사 / 다중 선택
     ------------------------------------------------------------------ */
  function enterSelectMode() {
    state.select = { on: true, ids: new Set() };
    renderBoard(false);
    toast('복사할 카드를 선택하세요. 카드를 누르면 선택돼요.');
  }

  function exitSelectMode() {
    state.select = { on: false, ids: new Set() };
    renderBoard(false);
  }

  function toggleSelect(cardId) {
    if (state.select.ids.has(cardId)) state.select.ids.delete(cardId);
    else state.select.ids.add(cardId);
    const el = $('.card[data-card="' + cardId + '"]');
    if (el) el.classList.toggle('sel', state.select.ids.has(cardId));
    const bar = $('.select-bar');
    if (bar) {
      $('.sel-count', bar).textContent = state.select.ids.size + '개 선택';
      const btn = $('[data-act="copy-selected"]', bar);
      if (btn) btn.disabled = !state.select.ids.size;
    }
  }

  async function openCopyTarget(payload) {
    // payload: { kind:'cards', cards:[...] } | { kind:'column', column, cards }
    let boards;
    try { boards = await api.listBoards(); } catch (err) { toast(err.message, 'err'); return; }

    const currentId = state.boardId;
    const wrap = openModal(
      modalHead('어디로 복사할까요?') +
      '<div class="modal-body">' +
        '<p class="copy-lead">' + (payload.kind === 'column'
          ? '‘' + esc(payload.column.title) + '’ 칼럼과 카드 ' + payload.cards.length + '개를 복사해요.'
          : '선택한 카드 ' + payload.cards.length + '개를 복사해요.') + '</p>' +
        '<div class="field"><label>대상 보드</label><div class="board-picker" id="cpBoards">' +
          boards.map(function (b) {
            return '<button class="pick-row' + (b.id === currentId ? ' current' : '') + '" data-board="' + b.id + '">' +
              '<span class="pick-dot" style="background:' + esc(b.cover || '#3b8f7d') + '"></span>' +
              '<span class="pick-main"><b>' + esc(b.title) + '</b><i>' +
                (b.id === currentId ? '현재 보드 · ' : '') + layoutLabel(b) + '</i></span>' +
              '<span class="pick-check">' + I.check + '</span>' +
            '</button>';
          }).join('') +
        '</div></div>' +
        '<div class="field hidden" id="cpColWrap"><label>칼럼 선택</label><div class="chip-list" id="cpCols"></div></div>' +
        '<p class="hint" id="cpNote"></p>' +
      '</div>' +
      '<div class="modal-foot"><button class="btn" data-close>취소</button>' +
        '<button class="btn primary" id="cpGo" disabled>복사</button></div>',
      { cls: 'wide' }
    );

    let target = null;
    let targetCol = null;
    let targetBoard = null;

    function paintCols() {
      const colWrap = $('#cpColWrap', wrap);
      const colHost = $('#cpCols', wrap);
      const note = $('#cpNote', wrap);
      if (!targetBoard) { colWrap.classList.add('hidden'); return; }

      if (payload.kind === 'column') {
        colWrap.classList.add('hidden');
        note.textContent = targetBoard.layout === 'wall'
          ? '메모형 보드로 복사돼요. 카드가 담벼락에 추가됩니다.'
          : '같은 이름의 새 칼럼을 만들어 복사해요.';
        return;
      }

      if (targetBoard.layout === 'wall') {
        colWrap.classList.add('hidden');
        note.textContent = '메모형 보드라 담벼락에 그대로 추가돼요.';
        targetCol = null;
        return;
      }

      colWrap.classList.remove('hidden');
      note.textContent = '카드를 넣을 칼럼을 골라 주세요.';
      if (target === currentId) {
        colHost.innerHTML = state.bd.columns.map(function (c) {
          return '<button class="chip' + (targetCol === c.id ? ' on' : '') + '" data-col="' + c.id + '">' + esc(c.title) + '</button>';
        }).join('') + '<button class="chip" data-col="__new">+ 새 칼럼</button>';
        bindChips();
      } else {
        colHost.innerHTML = '<span class="chip-load">칼럼을 불러오는 중…</span>';
        api.boardData(target).then(function (d) {
          if (!d || !$('#cpCols', wrap)) return;
          colHost.innerHTML = (d.columns.length ? d.columns.map(function (c) {
            return '<button class="chip' + (targetCol === c.id ? ' on' : '') + '" data-col="' + c.id + '">' + esc(c.title) + '</button>';
          }).join('') : '') + '<button class="chip" data-col="__new">+ 새 칼럼</button>';
          bindChips();
        }).catch(function () {
          colHost.innerHTML = '<button class="chip" data-col="__new">+ 새 칼럼</button>';
          bindChips();
        });
      }
    }

    function bindChips() {
      $$('#cpCols [data-col]', wrap).forEach(function (ch) {
        ch.addEventListener('click', function () {
          const v = ch.getAttribute('data-col');
          targetCol = v === '__new' ? '__new' : v;
          $$('#cpCols [data-col]', wrap).forEach(function (x) { x.classList.toggle('on', x === ch); });
        });
      });
    }

    $$('#cpBoards [data-board]', wrap).forEach(function (btn) {
      btn.addEventListener('click', function () {
        target = btn.getAttribute('data-board');
        targetBoard = boards.filter(function (b) { return b.id === target; })[0];
        targetCol = null;
        $$('#cpBoards [data-board]', wrap).forEach(function (x) { x.classList.toggle('on', x === btn); });
        $('#cpGo', wrap).disabled = false;
        paintCols();
      });
    });

    $('#cpGo', wrap).addEventListener('click', async function () {
      if (!target) return;
      const btn = $('#cpGo', wrap);
      btn.disabled = true;
      btn.textContent = '복사 중…';
      try {
        if (payload.kind === 'column') {
          await api.copyColumn(payload.column, payload.cards, target, targetBoard.layout === 'wall');
          toast('칼럼과 카드 ' + payload.cards.length + '개를 복사했어요.');
        } else {
          let colId = targetCol;
          if (targetBoard.layout !== 'wall') {
            if (colId === '__new' || !colId) {
              const col = await api.addColumn(target, '복사한 카드');
              colId = col.id;
            }
          } else {
            colId = null;
          }
          await api.copyCards(payload.cards, target, colId);
          toast('카드 ' + payload.cards.length + '개를 복사했어요.');
        }
        closeModal(wrap);
        if (state.select.on) exitSelectMode();
        if (target === state.boardId) refreshBoard(true);
      } catch (err) {
        toast(err.message || '복사하지 못했어요.', 'err');
        btn.disabled = false;
        btn.textContent = '복사';
      }
    });
  }

  /* ------------------------------------------------------------------
     10. 내보내기 (CSV · 인쇄)
     ------------------------------------------------------------------ */
  function csvCell(v) {
    const s = String(v == null ? '' : v);
    if (/[",\n\r]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  function exportCsv() {
    const d = state.bd;
    if (!d) return;
    const b = d.board;
    const rows = [
      ['보드', '칼럼', '유형', '제목', '내용', '링크', '첨부파일 URL', '작성자', '작성시각', '좋아요', '댓글수', '댓글']
    ];
    d.cards.forEach(function (c) {
      const col = d.columns.filter(function (x) { return x.id === c.column_id; })[0];
      const cmts = commentsFor(c.id);
      const u = fileUrl(c);
      rows.push([
        b.title,
        col ? col.title : (b.layout === 'wall' ? '(메모)' : ''),
        TYPE_LABEL[c.type] || c.type,
        c.title || '',
        c.body || '',
        c.url || '',
        u && /^https?:/.test(u) ? u : (u ? '(데모 모드: 브라우저에 저장된 파일)' : ''),
        c.author || '익명',
        fmtDateTime(c.created_at),
        likesFor(c.id).length,
        cmts.length,
        cmts.map(function (m) { return (m.author || '익명') + ': ' + m.body; }).join(' / ')
      ]);
    });

    const csv = '\ufeff' + rows.map(function (r) { return r.map(csvCell).join(','); }).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    downloadBlob(safeFile(b.title) + '_' + fmtDateTime(new Date().toISOString()).slice(0, 10) + '.csv', blob);
    toast('CSV 파일로 내려받았어요.');
  }

  function downloadBlob(filename, blob) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }

  function printBoard() {
    const d = state.bd;
    if (!d) return;
    const b = d.board;
    const win = window.open('', '_blank');
    if (!win) {
      toast('팝업이 차단되어 인쇄 화면을 열지 못했어요. 브라우저의 팝업 차단을 풀어 주세요.', 'err');
      return;
    }
    const wall = b.layout === 'wall';
    const groups = wall
      ? [{ title: '메모', cards: d.cards }]
      : d.columns.map(function (col) {
          return { title: col.title, cards: d.cards.filter(function (c) { return c.column_id === col.id; }) };
        });

    function cardHtmlForPrint(c) {
      const u = fileUrl(c);
      const cmts = commentsFor(c.id);
      let media = '';
      if (c.type === 'image' && u) media = '<img src="' + esc(u) + '" alt="">';
      if (c.type === 'video' && u) media = '<div class="ph">동영상 · ' + esc(c.file_name || '') + '</div>';
      if (c.type === 'file') media = '<div class="ph">첨부파일 · ' + esc(c.file_name || '') + '</div>';
      return '<article class="pc">' +
        (media || '') +
        (c.title ? '<h3>' + esc(c.title) + '</h3>' : '') +
        (c.body ? '<p>' + esc(c.body) + '</p>' : '') +
        (c.type === 'link' && c.url ? '<p class="url">' + esc(c.url) + '</p>' : '') +
        '<div class="meta">' + esc(c.author || '익명') + ' · ' + esc(fmtDateTime(c.created_at)) +
          ' · 좋아요 ' + likesFor(c.id).length + ' · 댓글 ' + cmts.length + '</div>' +
        (cmts.length ? '<ul class="cm">' + cmts.map(function (m) {
          return '<li><b>' + esc(m.author || '익명') + '</b> ' + esc(m.body) + '</li>';
        }).join('') + '</ul>' : '') +
      '</article>';
    }

    const html = '<!doctype html><html lang="ko"><head><meta charset="utf-8">' +
      '<title>' + esc(b.title) + ' · 보드 내보내기</title>' +
      '<style>' +
      '@page{size:A4;margin:13mm}' +
      'body{font-family:"Malgun Gothic","Apple SD Gothic Neo",sans-serif;color:#16181c;margin:0;padding:24px;background:#fff}' +
      'h1{font-size:22px;margin:0 0 6px;letter-spacing:-.02em}' +
      '.sub{color:#6b7280;font-size:12px;margin-bottom:22px}' +
      'h2{font-size:15px;margin:24px 0 10px;padding:8px 12px;background:#f2f3f6;border-radius:8px}' +
      '.pc{border:1px solid #e5e7ec;border-radius:10px;padding:12px 14px;margin-bottom:10px;break-inside:avoid}' +
      '.pc h3{font-size:13.5px;margin:0 0 6px}' +
      '.pc p{font-size:12.5px;line-height:1.6;white-space:pre-wrap;margin:0 0 6px}' +
      '.pc .url{font-size:11px;color:#2563eb;word-break:break-all}' +
      '.pc img{max-width:100%;max-height:220px;border-radius:6px;margin-bottom:8px;display:block}' +
      '.pc .ph{font-size:11.5px;color:#6b7280;background:#f7f8fa;border-radius:6px;padding:8px 10px;margin-bottom:8px}' +
      '.meta{font-size:10.5px;color:#8b93a1;margin-top:4px}' +
      '.cm{margin:6px 0 0;padding-left:14px;font-size:11.5px;color:#4b5563}' +
      '.cm li{margin-bottom:2px}' +
      '@media print{body{padding:0}.pc{box-shadow:none}}' +
      '</style></head><body>' +
      '<h1>' + esc(b.title) + '</h1>' +
      '<div class="sub">' + esc(b.description || '') + ' · ' + (wall ? '메모형' : '칼럼형') +
        ' · 카드 ' + d.cards.length + '개 · 내보낸 시각 ' + esc(fmtDateTime(new Date().toISOString())) + '</div>' +
      groups.map(function (g) {
        if (wall) return g.cards.map(cardHtmlForPrint).join('');
        return '<h2>' + esc(g.title) + ' <span style="font-weight:400;color:#8b93a1">(' + g.cards.length + ')</span></h2>' +
          (g.cards.length ? g.cards.map(cardHtmlForPrint).join('') : '<p style="font-size:12px;color:#9aa1ad">카드 없음</p>');
      }).join('') +
      '</body></html>';

    win.document.open();
    win.document.write(html);
    win.document.close();
    win.focus();
    setTimeout(function () { try { win.print(); } catch (e) { /* ignore */ } }, 600);
    toast('인쇄 창을 열었어요. PDF로 저장하면 자료로 남길 수 있어요.');
  }

  function openExport() {
    const d = state.bd;
    if (!d) return;
    const wrap = openModal(
      modalHead('보드 내보내기') +
      '<div class="modal-body">' +
        '<p class="copy-lead">‘' + esc(d.board.title) + '’의 카드 ' + d.cards.length + '개를 내려받아요. ' +
        '글·작성자·칼럼·링크·첨부파일 주소·좋아요·댓글·작성시각이 모두 들어갑니다.</p>' +
        '<div class="export-grid">' +
          '<button class="export-card" id="exCsv">' +
            '<span class="export-icon">' + I.table + '</span>' +
            '<b>CSV로 내려받기</b><i>엑셀에서 바로 열려요 (UTF-8)</i>' +
          '</button>' +
          '<button class="export-card" id="exPrint">' +
            '<span class="export-icon">' + I.printer + '</span>' +
            '<b>인쇄 · PDF로 저장</b><i>깔끔한 결과자료 보기</i>' +
          '</button>' +
        '</div>' +
        '<p class="hint" style="margin-top:14px">인쇄 화면에서 프린터 대신 <b>PDF로 저장</b>을 고르면 강의 결과자료 파일이 됩니다.</p>' +
      '</div>' +
      '<div class="modal-foot"><button class="btn" data-close>닫기</button></div>',
      { cls: 'wide' }
    );
    $('#exCsv', wrap).addEventListener('click', function () { exportCsv(); });
    $('#exPrint', wrap).addEventListener('click', function () { closeModal(wrap); printBoard(); });
  }

  /* ------------------------------------------------------------------
     11. 공유 · 설정
     ------------------------------------------------------------------ */
  function shareUrl(boardId) {
    const u = new URL(location.href);
    u.search = '';
    u.hash = '';
    u.searchParams.set('b', boardId);
    return u.toString();
  }

  function openShare() {
    const d = state.bd; if (!d) return;
    const url = shareUrl(d.board.id);
    const wrap = openModal(
      modalHead('수강생에게 공유하기') +
      '<div class="modal-body share">' +
        '<div class="qr-box" id="qrBox"></div>' +
        '<div class="share-url"><input id="shareInput" readonly value="' + esc(url) + '">' +
          '<button class="btn small primary" id="copyLink">복사</button></div>' +
        '<div class="share-actions">' +
          '<button class="btn small" id="qrSave">QR 이미지 저장</button>' +
          '<a class="btn small" href="' + esc(url) + '" target="_blank" rel="noopener">새 창에서 열기</a>' +
        '</div>' +
        '<p class="hint">이 링크를 연 수강생은 <b>로그인 없이</b> 글·사진·링크를 올릴 수 있어요.<br>' +
          '화면의 QR을 프로젝터에 띄우면 바로 접속됩니다.</p>' +
      '</div>' +
      '<div class="modal-foot"><button class="btn" data-close>닫기</button></div>'
    );

    const box = $('#qrBox', wrap);
    if (window.qrcode) {
      try {
        const qr = window.qrcode(0, 'M');
        qr.addData(url);
        qr.make();
        box.innerHTML = qr.createSvgTag({ cellSize: 6, margin: 1, scalable: true });
      } catch (e) {
        box.innerHTML = '<p style="font-size:12px;color:#8b93a1;word-break:break-all">' + esc(url) + '</p>';
      }
    } else {
      box.innerHTML = '<p style="font-size:12px;color:#8b93a1;word-break:break-all">QR을 만들지 못했어요.<br>' + esc(url) + '</p>';
    }

    $('#copyLink', wrap).addEventListener('click', function () { copyText(url); });
    $('#qrSave', wrap).addEventListener('click', function () {
      const svgEl = box.querySelector('svg');
      if (!svgEl) { toast('QR 이미지를 만들지 못했어요.', 'err'); return; }
      svgToPng(svgEl, safeFile(d.board.title) + '_QR.png');
    });
  }

  function copyText(text) {
    copyToClipboard(text, '링크를 복사했어요.', '복사하지 못했어요. 주소를 길게 눌러 복사해 주세요.');
  }

  function copyToClipboard(text, okMsg, failMsg) {
    const done = function () { toast(okMsg || '복사했어요.'); };
    const fail = function () { if (failMsg) toast(failMsg, 'err'); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () {
        if (fallbackCopy(text)) done(); else fail();
      });
    } else if (fallbackCopy(text)) done();
    else fail();
  }

  function fallbackCopy(text) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '0';
    ta.style.left = '-9999px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    let ok = false;
    try {
      ta.focus();
      ta.select();
      ta.setSelectionRange(0, text.length);
      ok = document.execCommand('copy');
    } catch (e) { ok = false; }
    ta.remove();
    return ok;
  }

  /* --- 카드 글 복사 / 파일 저장 (수강생도 사용) --- */
  function canCopyCard(c) {
    if (!c) return false;
    return !!(String(c.title || '').trim() || String(c.body || '').trim() || String(c.url || '').trim());
  }

  function cardCopyText(c) {
    const parts = [];
    if (String(c.title || '').trim()) parts.push(String(c.title).trim());
    if (String(c.body || '').trim()) parts.push(String(c.body).trim());
    if (String(c.url || '').trim()) parts.push(String(c.url).trim());
    return parts.join('\n\n');
  }

  function copyCardContent(cardId) {
    const c = state.bd && state.bd.cards.filter(function (x) { return x.id === cardId; })[0];
    if (!c) return;
    const text = cardCopyText(c);
    if (!text) { toast('복사할 내용이 없어요.', 'err'); return; }
    copyToClipboard(text, '내용을 복사했어요.', '복사하지 못했어요. 내용을 길게 눌러 복사해 주세요.');
  }

  function hasCardFile(c) {
    return !!(c && c.file_path && (c.type === 'image' || c.type === 'video' || c.type === 'file'));
  }

  function extFromUrl(u) {
    try {
      const p = new URL(u, location.href).pathname;
      const m = p.match(/\.([a-z0-9]{1,8})$/i);
      return m ? '.' + m[1].toLowerCase() : '';
    } catch (e) { return ''; }
  }

  function saveFileName(card) {
    const base = safeFile(card.file_name || card.title || '보드파일');
    if (/\.[a-z0-9]{1,8}$/i.test(base)) return base;
    return base + extFromUrl(fileUrl(card));
  }

  async function saveCardFile(cardId) {
    const c = state.bd && state.bd.cards.filter(function (x) { return x.id === cardId; })[0];
    if (!c) return;
    const u = fileUrl(c);
    if (!u) { toast('저장할 파일이 없어요.', 'err'); return; }
    const name = saveFileName(c);
    try {
      // Supabase Storage는 cross-origin이라 <a download>가 새 탭으로 열릴 수 있어
      // fetch → blob → downloadBlob 순서로 실제 파일 저장을 시도합니다.
      const res = await fetch(u, { mode: 'cors' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const blob = await res.blob();
      if (!blob || !blob.size) throw new Error('빈 파일');
      downloadBlob(name, blob.type ? blob : new Blob([blob], { type: 'application/octet-stream' }));
      toast('파일을 저장했어요.');
    } catch (err) {
      const w = window.open(u, '_blank', 'noopener');
      if (w) toast('저장을 지원하지 않는 형식이에요. 새 탭에서 길게 눌러 저장해 주세요.');
      else toast('파일을 저장하지 못했어요. 새 탭이 차단되었는지 확인해 주세요.', 'err');
    }
  }

  function svgToPng(svgEl, filename) {
    const svgText = new XMLSerializer().serializeToString(svgEl);
    const img = new Image();
    const blob = new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    img.onload = function () {
      const size = 1000;
      const canvas = document.createElement('canvas');
      canvas.width = size; canvas.height = size;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, size, size);
      ctx.drawImage(img, 0, 0, size, size);
      URL.revokeObjectURL(url);
      canvas.toBlob(function (b) {
        if (b) downloadBlob(filename, b);
      }, 'image/png');
    };
    img.onerror = function () { URL.revokeObjectURL(url); toast('QR 이미지를 저장하지 못했어요.', 'err'); };
    img.src = url;
  }

  function openBoardMenu() {
    const d = state.bd; if (!d) return;
    actionSheet({
      title: d.board.title,
      items: [
        { label: '보드 설정 (이름·레이아웃·테마)', icon: I.gear, onClick: openBoardSettings },
        { label: '내보내기 (CSV · 인쇄/PDF)', icon: I.download, onClick: openExport },
        { label: '카드 선택해서 복사', icon: I.select, onClick: enterSelectMode },
        { label: '공유 링크 · QR', icon: I.share, onClick: openShare },
        { label: '보드 목록으로', icon: I.grid, onClick: function () { setUrl({ b: null }); renderDashboard(); } },
        { label: '관리자 잠금', icon: I.lock, onClick: function () { setAdmin(false); setUrl({ b: null }); renderLanding(false); } }
      ]
    });
  }

  function openBoardSettings() {
    const b = state.bd.board;
    const wrap = openModal(
      modalHead('보드 설정') +
      '<div class="modal-body">' +
        '<div class="field"><label>보드 이름</label><input id="bsTitle" type="text" value="' + esc(b.title) + '" maxlength="80"></div>' +
        '<div class="field"><label>설명 <span>(선택)</span></label><input id="bsDesc" type="text" value="' + esc(b.description || '') + '" placeholder="예: 2026 AI 실습반 · 시설공단" maxlength="120"></div>' +
        '<div class="field"><label>레이아웃</label><div class="seg" id="bsLayout">' +
          '<button data-v="columns" class="' + (b.layout !== 'wall' ? 'on' : '') + '">칼럼형</button>' +
          '<button data-v="wall" class="' + (b.layout === 'wall' ? 'on' : '') + '">메모형</button>' +
        '</div><p class="hint" id="bsLayoutHint"></p></div>' +
        '<div class="field"><label>테마</label><div class="seg" id="bsTheme">' +
          '<button data-v="light" class="' + (b.theme !== 'dark' ? 'on' : '') + '">라이트</button>' +
          '<button data-v="dark" class="' + (b.theme === 'dark' ? 'on' : '') + '">다크</button>' +
        '</div></div>' +
        '<div class="field"><label>배경</label><div class="swatches lg" id="bsBg"></div></div>' +
        '<div class="field"><label>목록 썸네일 색</label><div class="swatches" id="bsCover"></div></div>' +
      '</div>' +
      '<div class="modal-foot"><button class="btn" data-close>취소</button>' +
        '<button class="btn primary" id="bsSave">저장</button></div>',
      { cls: 'wide' }
    );

    let layout = b.layout === 'wall' ? 'wall' : 'columns';
    let theme = b.theme === 'dark' ? 'dark' : 'light';
    let background = b.background || '#f4f5f8';
    let cover = b.cover || '#3b8f7d';

    function paintBgs() {
      const list = theme === 'dark' ? DARK_BGS : LIGHT_BGS;
      if (!list.some(function (x) { return x.c === background; })) background = list[0].c;
      const host = $('#bsBg', wrap);
      host.innerHTML = list.map(function (x) {
        return '<button class="swatch ' + (x.c === background ? 'on' : '') + '" data-bg="' + x.c + '" style="background:' + x.c + '" title="' + esc(x.n) + '"></button>';
      }).join('');
      $$('#bsBg .swatch', wrap).forEach(function (s) {
        s.addEventListener('click', function () {
          background = s.getAttribute('data-bg');
          $$('#bsBg .swatch', wrap).forEach(function (x) { x.classList.toggle('on', x === s); });
        });
      });
    }
    paintBgs();

    $('#bsCover', wrap).innerHTML = COVERS.map(function (cc) {
      return '<button class="swatch ' + (cc === cover ? 'on' : '') + '" data-cover="' + cc + '" style="background:' + cc + '"></button>';
    }).join('');
    $$('#bsCover .swatch', wrap).forEach(function (s) {
      s.addEventListener('click', function () {
        cover = s.getAttribute('data-cover');
        $$('#bsCover .swatch', wrap).forEach(function (x) { x.classList.toggle('on', x === s); });
      });
    });

    $$('#bsLayout button', wrap).forEach(function (btn) {
      btn.addEventListener('click', function () {
        layout = btn.getAttribute('data-v');
        $$('#bsLayout button', wrap).forEach(function (x) { x.classList.toggle('on', x === btn); });
        paintLayoutHint();
      });
    });
    function paintLayoutHint() {
      const hint = $('#bsLayoutHint', wrap);
      hint.textContent = layout === 'wall'
        ? '담벼락처럼 카드가 자유롭게 쌓여요. 칼럼 없이도 카드를 올릴 수 있습니다.'
        : '칼럼(섹션)별로 카드를 모아요. 지금까지 올라온 카드는 그대로 남습니다.';
    }
    paintLayoutHint();

    $$('#bsTheme button', wrap).forEach(function (btn) {
      btn.addEventListener('click', function () {
        theme = btn.getAttribute('data-v');
        $$('#bsTheme button', wrap).forEach(function (x) { x.classList.toggle('on', x === btn); });
        paintBgs();
      });
    });

    $('#bsSave', wrap).addEventListener('click', async function () {
      const title = ($('#bsTitle', wrap).value || '').trim() || '새 보드';
      const description = ($('#bsDesc', wrap).value || '').trim();
      const btn = $('#bsSave', wrap);
      btn.disabled = true;
      btn.textContent = '저장 중…';
      try {
        await api.updateBoard(b.id, {
          title: title, description: description, layout: layout,
          theme: theme, background: background, cover: cover
        });
        state.bd.board = Object.assign(state.bd.board, {
          title: title, description: description, layout: layout,
          theme: theme, background: background, cover: cover
        });
        closeModal(wrap);
        renderBoard(false);
        toast('보드 설정을 저장했어요.');
      } catch (err) {
        toast(err.message || '저장하지 못했어요.', 'err');
        btn.disabled = false;
        btn.textContent = '저장';
      }
    });
  }

  function openAppSettings() {
    const demo = state.mode === 'demo';
    const c = sbConfig();
    const wrap = openModal(
      modalHead('설정') +
      '<div class="modal-body">' +
        '<div class="field"><label>현재 모드</label>' +
          (demo
            ? '<p class="setting-line"><span class="mode-chip">데모 모드</span> 이 브라우저에만 저장돼요.</p>'
            : '<p class="setting-line"><span class="mode-chip live">Supabase 연결됨</span> 실시간으로 모두와 공유돼요.</p>') +
          (state.storeError ? '<p class="hint" style="color:#c22a44">' + esc(state.storeError) + '</p>' : '') +
        '</div>' +
        '<hr class="sep">' +
        '<div class="field"><label>관리자 PIN 변경</label>' +
          '<div class="pin-mini"><input id="stPin" type="password" inputmode="numeric" maxlength="6" placeholder="새 PIN (4~6자리)">' +
          '<button class="btn small primary" id="stPinSave">변경</button></div>' +
          '<p class="hint">수강생은 PIN을 몰라도 되고, 보드 링크로만 들어옵니다.</p>' +
        '</div>' +
        '<hr class="sep">' +
        '<div class="field"><label>Supabase 연결 <span>(선택)</span></label>' +
          '<input id="stSbUrl" type="text" value="' + esc(c.url) + '" placeholder="https://xxxx.supabase.co" style="margin-bottom:8px">' +
          '<input id="stSbKey" type="text" value="' + esc(c.key) + '" placeholder="anon public 키 또는 publishable 키" autocomplete="off">' +
          '<button class="btn small" id="stSbSave" style="margin-top:9px">저장 후 새로고침</button>' +
          '<p class="hint">Supabase → SQL Editor에서 <b>schema.sql</b>을 먼저 실행해 주세요. ' +
          '키를 비우면 데모 모드로 돌아갑니다. 데모 보드는 Supabase로 옮겨지지 않아요.</p>' +
        '</div>' +
        '<hr class="sep">' +
        '<div class="field"><label>데모 데이터</label>' +
          '<button class="btn small danger" id="stReset">데모 보드 초기화</button>' +
          '<p class="hint">이 브라우저에 저장된 데모 보드·카드를 처음 상태로 되돌려요. Supabase 데이터는 지우지 않습니다.</p>' +
        '</div>' +
        '<p class="hint" style="margin-top:18px">' + APP_NAME + ' · ' + esc(OWNER) + ' · 강의용 보드 웹앱</p>' +
      '</div>' +
      '<div class="modal-foot"><button class="btn" data-close>닫기</button></div>',
      { cls: 'wide' }
    );

    $('#stPinSave', wrap).addEventListener('click', function () {
      const v = ($('#stPin', wrap).value || '').trim();
      if (!/^\d{4,6}$/.test(v)) { toast('숫자 4~6자리로 정해 주세요.', 'err'); return; }
      localStorage.setItem(LSKEY.pin, v);
      toast('PIN을 바꿨어요.');
      $('#stPin', wrap).value = '';
    });

    $('#stSbSave', wrap).addEventListener('click', function () {
      const url = ($('#stSbUrl', wrap).value || '').trim();
      const key = ($('#stSbKey', wrap).value || '').trim();
      if (!url && !key) {
        localStorage.removeItem(LSKEY.sb);
      } else {
        if (!/^https?:\/\//.test(url)) { toast('Supabase 주소는 https://로 시작해야 해요.', 'err'); return; }
        localStorage.setItem(LSKEY.sb, JSON.stringify({ url: url.replace(/\/+$/, ''), key: key }));
      }
      location.reload();
    });

    $('#stReset', wrap).addEventListener('click', async function () {
      const ok = await confirmDialog({
        title: '데모 데이터 초기화',
        message: '이 브라우저의 데모 보드를 처음 예시 상태로 되돌릴까요? 올린 카드는 사라집니다.',
        confirm: '초기화', danger: true
      });
      if (!ok) return;
      localStorage.removeItem(LSKEY.demo);
      location.reload();
    });
  }

  /* ------------------------------------------------------------------
     12. 이벤트 위임
     ------------------------------------------------------------------ */
  document.addEventListener('click', function (e) {
    // 선택(복사) 모드에서는 카드 어디를 눌러도 선택 토글 — 링크 이동도 막아요
    if (state.select.on) {
      const picked = e.target.closest('.card');
      if (picked) { e.preventDefault(); toggleSelect(picked.getAttribute('data-card')); return; }
    }
    const actEl = e.target.closest('[data-act]');
    if (!actEl) {
      const card = e.target.closest('.card');
      if (!card || e.target.closest('button,a,video,iframe,input,textarea')) return;
      openCardDetail(card.getAttribute('data-card'));
      return;
    }
    const act = actEl.getAttribute('data-act');

    switch (act) {
      case 'noop':
        break;

      case 'open-board':
        if (isAdmin()) { setUrl({ b: actEl.getAttribute('data-id') }); openBoard(actEl.getAttribute('data-id'), true); }
        break;

      case 'board-menu':
        e.stopPropagation();
        if (!isAdmin()) return;
        if (state.bd && actEl.closest('.board-top, .board')) openBoardMenu();
        else openBoardRowMenu(actEl.getAttribute('data-id'));
        break;

      case 'new-board':
        openNewBoard();
        break;

      case 'settings-app':
        openAppSettings();
        break;

      case 'back-dash':
        setUrl({ b: null });
        state.bd = null;
        teardownRealtime();
        renderDashboard();
        break;

      case 'share':
        openShare();
        break;

      case 'export':
        openExport();
        break;

      case 'my-name':
        askText({
          title: '내 이름', label: '보드에 표시할 이름', value: myName(),
          placeholder: '예: 김선민', confirm: '저장', required: false,
          hint: '이 브라우저에 기억해 두고, 카드와 댓글에 자동으로 채워요.'
        }).then(function (v) {
          if (v === null) return;
          setMyName(v);
          toast(v ? '이름을 ' + v + '(으)로 설정했어요.' : '이름을 지웠어요. 카드에는 익명으로 표시돼요.');
          if (state.bd) renderBoard(false);
        });
        break;

      case 'add-card':
        if (state.bd && state.bd.board.layout === 'wall') openComposer(null, null);
        else openComposer(actEl.getAttribute('data-col'), null);
        break;

      case 'add-column':
        addColumnFlow();
        break;

      case 'col-menu':
        openColumnMenu(actEl.getAttribute('data-col'));
        break;

      case 'card-menu':
        e.stopPropagation();
        openCardMenu(actEl.getAttribute('data-card'));
        break;

      case 'like':
        e.stopPropagation();
        toggleLike(actEl.getAttribute('data-card'), actEl);
        break;

      case 'comments':
        e.stopPropagation();
        openCardDetail(actEl.getAttribute('data-card'), true);
        break;

      case 'copy-card':
        e.stopPropagation();
        copyCardContent(actEl.getAttribute('data-card'));
        break;

      case 'save-file':
        e.stopPropagation();
        saveCardFile(actEl.getAttribute('data-card'));
        break;

      case 'lightbox':
        openLightbox(actEl.getAttribute('data-src'));
        break;

      case 'play-yt':
        playYoutube(actEl);
        break;

      case 'del-comment':
        e.stopPropagation();
        if (!isAdmin()) return;
        (function (id) {
          api.deleteComment(id).then(function () { return refreshBoard(true); })
            .then(function () { if (state.detail) renderDetailBody(state.detail.wrap, state.detail.cardId); })
            .catch(function (err) { toast(err.message, 'err'); });
        })(actEl.getAttribute('data-id'));
        break;

      case 'select-all':
        state.select.ids = new Set(state.bd.cards.map(function (c) { return c.id; }));
        renderBoard(false);
        break;

      case 'cancel-select':
        exitSelectMode();
        break;

      case 'copy-selected':
        if (!state.select.ids.size) return;
        var picked = state.bd.cards.filter(function (c) { return state.select.ids.has(c.id); });
        openCopyTarget({ kind: 'cards', cards: picked });
        break;

      default:
        break;
    }
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && modalStack.length) {
      closeModal(modalStack[modalStack.length - 1]);
    }
  });

  function openLightbox(src) {
    if (!src) return;
    const el = document.createElement('div');
    el.className = 'lightbox';
    el.innerHTML = '<button class="icon-btn" aria-label="닫기">' + I.x + '</button><img src="' + esc(src) + '" alt="">';
    el.addEventListener('click', function (e) {
      if (e.target === el || e.target.closest('.icon-btn')) el.remove();
    });
    document.body.appendChild(el);
  }

  function playYoutube(el) {
    const id = el.getAttribute('data-yt');
    if (!id) return;
    const frame = document.createElement('iframe');
    frame.className = 'embed-frame';
    frame.src = 'https://www.youtube.com/embed/' + encodeURIComponent(id) + '?autoplay=1&rel=0';
    frame.allow = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture';
    frame.allowFullscreen = true;
    el.parentNode.replaceChild(frame, el);
  }

  async function addColumnFlow() {
    const title = await askText({
      title: '칼럼 추가', label: '칼럼 이름', value: '', placeholder: '예: 사이트 주소, 개인설정, 질문',
      confirm: '추가'
    });
    if (!title) return;
    try {
      await api.addColumn(state.boardId, title);
      await refreshBoard(true);
      toast('칼럼을 추가했어요.');
    } catch (err) { toast(err.message, 'err'); }
  }

  function openColumnMenu(colId) {
    const col = state.bd.columns.filter(function (c) { return c.id === colId; })[0];
    if (!col) return;
    actionSheet({
      title: col.title,
      items: [
        {
          label: '이름 바꾸기', icon: I.gear, onClick: async function () {
            const t = await askText({ title: '칼럼 이름', label: '새 이름', value: col.title, confirm: '저장' });
            if (!t) return;
            try { await api.renameColumn(col.id, t); await refreshBoard(true); toast('칼럼 이름을 바꿨어요.'); }
            catch (err) { toast(err.message, 'err'); }
          }
        },
        {
          label: '칼럼 복사 (다른 보드로)', icon: I.copy, onClick: function () {
            const cards = state.bd.cards.filter(function (c) { return c.column_id === col.id; });
            openCopyTarget({ kind: 'column', column: col, cards: cards });
          }
        },
        {
          label: '칼럼 삭제', icon: I.trash, danger: true, onClick: async function () {
            const n = state.bd.cards.filter(function (c) { return c.column_id === col.id; }).length;
            const ok = await confirmDialog({
              title: '칼럼 삭제',
              html: '‘' + esc(col.title) + '’ 칼럼' + (n ? '과 안의 카드 <b>' + n + '개</b>가' : '이') + ' 삭제됩니다.<br>되돌릴 수 없어요.',
              confirm: '삭제', danger: true
            });
            if (!ok) return;
            try { await api.deleteColumn(col.id); await refreshBoard(true); toast('칼럼을 삭제했어요.'); }
            catch (err) { toast(err.message, 'err'); }
          }
        }
      ]
    });
  }

  function openCardMenu(cardId) {
    const card = state.bd.cards.filter(function (c) { return c.id === cardId; })[0];
    if (!card) return;
    const admin = isAdmin();
    const mine = card.owner_id && card.owner_id === deviceId();
    const items = [];
    if (admin || mine) {
      items.push({
        label: '수정', icon: I.gear, onClick: function () { openComposer(card.column_id, card); }
      });
    }
    if (admin) {
      items.push({
        label: '복사해서 다른 보드로', icon: I.copy, onClick: function () {
          openCopyTarget({ kind: 'cards', cards: [card] });
        }
      });
    }
    if (admin || mine) {
      items.push({
        label: '삭제', icon: I.trash, danger: true, onClick: async function () {
          const ok = await confirmDialog({
            title: '카드 삭제', message: '이 카드와 댓글이 삭제됩니다. 되돌릴 수 없어요.', confirm: '삭제', danger: true
          });
          if (!ok) return;
          try { await api.deleteCard(card.id); await refreshBoard(true); toast('카드를 삭제했어요.'); }
          catch (err) { toast(err.message, 'err'); }
        }
      });
    }
    if (!items.length) { toast('내가 올린 카드만 수정할 수 있어요.', 'err'); return; }
    actionSheet({ title: card.title || TYPE_LABEL[card.type] || '카드', items: items });
  }

  function openBoardRowMenu(boardId) {
    const b = state.boards.filter(function (x) { return x.id === boardId; })[0];
    if (!b) return;
    actionSheet({
      title: b.title,
      items: [
        { label: '보드 열기', icon: I.right, onClick: function () { setUrl({ b: b.id }); openBoard(b.id, true); } },
        {
          label: '공유 링크 · QR', icon: I.share, onClick: function () {
            setUrl({ b: b.id });
            openBoard(b.id, true).then(function () { setTimeout(openShare, 350); });
          }
        },
        { label: '통째로 복제 (업체별 복사)', icon: I.copy, onClick: function () { duplicateBoardFlow(b); } },
        {
          label: '이름·레이아웃 설정', icon: I.gear, onClick: function () {
            setUrl({ b: b.id });
            openBoard(b.id, true).then(function () { setTimeout(openBoardSettings, 350); });
          }
        },
        {
          label: '삭제', icon: I.trash, danger: true, onClick: async function () {
            const ok = await confirmDialog({
              title: '보드 삭제',
              html: '‘' + esc(b.title) + '’ 보드와 안의 카드·댓글이 모두 삭제됩니다.<br>되돌릴 수 없어요.',
              confirm: '삭제', danger: true
            });
            if (!ok) return;
            try {
              await api.deleteBoard(b.id);
              toast('보드를 삭제했어요.');
              renderDashboard();
            } catch (err) { toast(err.message, 'err'); }
          }
        }
      ]
    });
  }

  async function duplicateBoardFlow(b) {
    const wrap = openModal(
      modalHead('보드 통째로 복제') +
      '<div class="modal-body">' +
        '<p class="copy-lead">‘' + esc(b.title) + '’의 칼럼 구조와 카드를 새 보드로 복사해요. 업체별로 꺼내 쓰기 좋아요.</p>' +
        '<div class="field"><label>새 보드 이름</label>' +
          '<input id="dupTitle" type="text" value="' + esc(b.title + ' 복사') + '" maxlength="80"></div>' +
        '<label class="check-row"><input type="checkbox" id="dupCards" checked>' +
          '<span>카드도 함께 복사</span></label>' +
        '<p class="hint">끄면 칼럼 구조만 복사돼요(지난 수업의 수강생 글을 빼고 새로 시작할 때). 좋아요·댓글은 새 보드에 담기지 않습니다.</p>' +
      '</div>' +
      '<div class="modal-foot"><button class="btn" data-close>취소</button>' +
        '<button class="btn primary" id="dupGo">복제</button></div>'
    );
    setTimeout(function () { const t = $('#dupTitle', wrap); if (t) t.focus(); }, 80);

    $('#dupGo', wrap).addEventListener('click', async function () {
      const title = ($('#dupTitle', wrap).value || '').trim();
      const withCards = $('#dupCards', wrap).checked;
      if (!title) { toast('새 보드 이름을 적어 주세요.', 'err'); return; }
      const btn = $('#dupGo', wrap);
      btn.disabled = true;
      btn.textContent = '복제 중…';
      try {
        const src = await api.boardData(b.id);
        if (!src) throw new Error('원본 보드를 읽지 못했어요.');
        const created = await api.createBoard({
          title: title, description: src.board.description || '',
          layout: src.board.layout, theme: src.board.theme,
          background: src.board.background, cover: src.board.cover
        });
        const colMap = {};
        for (let i = 0; i < src.columns.length; i++) {
          const nc = await api.addColumn(created.id, src.columns[i].title);
          colMap[src.columns[i].id] = nc.id;
        }
        if (withCards) {
          for (let j = 0; j < src.cards.length; j++) {
            const c = src.cards[j];
            await api.addCard({
              board_id: created.id,
              column_id: c.column_id ? colMap[c.column_id] || null : null,
              type: c.type, title: c.title || '', body: c.body || '',
              url: c.url || null, file_path: c.file_path || null,
              file_name: c.file_name || null, file_size: c.file_size || null,
              color: c.color || '#ffffff', author: c.author || OWNER,
              owner_id: deviceId(), position: j
            });
          }
        }
        closeModal(wrap);
        toast('‘' + title + '’ 보드를 만들었어요.');
        setUrl({ b: created.id });
        openBoard(created.id, true);
      } catch (err) {
        toast(err.message || '복제하지 못했어요.', 'err');
        btn.disabled = false;
        btn.textContent = '복제';
      }
    });
  }

  function openNewBoard() {
    const wrap = openModal(
      modalHead('새 보드 만들기') +
      '<div class="modal-body">' +
        '<div class="field"><label>보드 이름</label><input id="nbTitle" type="text" placeholder="예: 26 AI (PC실습반)-한국공학대" maxlength="80"></div>' +
        '<div class="field"><label>설명 <span>(선택)</span></label><input id="nbDesc" type="text" placeholder="예: 2026.12.10 · 오후 2시" maxlength="120"></div>' +
        '<div class="field"><label>레이아웃</label><div class="seg" id="nbLayout">' +
          '<button data-v="columns" class="on">칼럼형</button><button data-v="wall">메모형</button></div>' +
          '<p class="hint" id="nbHint">칼럼(섹션)별로 카드를 모아요. 강의에서 과제·사이트 주소를 나눌 때 좋아요.</p></div>' +
      '</div>' +
      '<div class="modal-foot"><button class="btn" data-close>취소</button>' +
        '<button class="btn primary" id="nbCreate">만들기</button></div>'
    );
    let layout = 'columns';
    $$('#nbLayout button', wrap).forEach(function (btn) {
      btn.addEventListener('click', function () {
        layout = btn.getAttribute('data-v');
        $$('#nbLayout button', wrap).forEach(function (x) { x.classList.toggle('on', x === btn); });
        $('#nbHint', wrap).textContent = layout === 'wall'
          ? '담벼락처럼 카드가 자유롭게 쌓여요. 아이디어 모으기에 좋아요.'
          : '칼럼(섹션)별로 카드를 모아요. 강의에서 과제·사이트 주소를 나눌 때 좋아요.';
      });
    });
    setTimeout(function () { const t = $('#nbTitle', wrap); if (t) t.focus(); }, 80);

    $('#nbCreate', wrap).addEventListener('click', async function () {
      const title = ($('#nbTitle', wrap).value || '').trim();
      const desc = ($('#nbDesc', wrap).value || '').trim();
      if (!title) { toast('보드 이름을 적어 주세요.', 'err'); return; }
      const btn = $('#nbCreate', wrap);
      btn.disabled = true; btn.textContent = '만드는 중…';
      try {
        const created = await api.createBoard({
          title: title, description: desc, layout: layout,
          theme: 'light', background: layout === 'wall' ? '#e9f4ee' : '#f4f5f8',
          cover: COVERS[Math.floor(Math.random() * COVERS.length)]
        });
        if (layout === 'columns') {
          await api.addColumn(created.id, '아이디어');
          await api.addColumn(created.id, '질문');
        }
        closeModal(wrap);
        toast('보드를 만들었어요.');
        setUrl({ b: created.id });
        openBoard(created.id, true);
      } catch (err) {
        toast(err.message || '보드를 만들지 못했어요.', 'err');
        btn.disabled = false; btn.textContent = '만들기';
      }
    });
  }

  /* ------------------------------------------------------------------
     13. 시작
     ------------------------------------------------------------------ */
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && state.bd && state.mode === 'live') refreshBoard(true);
  });

  window.addEventListener('online', function () {
    if (state.bd && state.mode === 'live') refreshBoard(true);
  });

  boot();
})();
