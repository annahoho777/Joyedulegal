/* ==========================================================================
   뭉크의 《태양》 조별 협동 퍼즐 · app.js
   --------------------------------------------------------------------------
   · 그림: 에드바르 뭉크 《태양 The Sun》(1911), 퍼블릭 도메인 · the-sun.jpg
   · 동기화: Supabase boards / cards (익명 키) + Realtime + 2.5초 폴링
   · 화면: 홈(강사) · 조 선택 · 퍼즐(16조각 4×4 / 36조각 6×6) · 강사 화면(QR) · 빔 프로젝터
   ========================================================================== */
(function () {
  'use strict';

  var CFG = {
    SUPABASE_URL: 'https://peurtezdswuigbydogum.supabase.co',
    SUPABASE_KEY: 'sb_publishable_aGanIH4ygGdhQ7PSLtLEGg_ZzaB2UYM',
    SUPABASE_CDN: 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.js',
    IMG: 'the-sun.jpg',
    IMG_W: 1280,
    IMG_H: 742,
    GRID: 6,          // 기본 격자 (기존 방 호환)
    PIECES: 36,
    DEFAULT_GRID: 6,
    GRID_OPTIONS: [
      { grid: 4, label: '16조각', sub: '4×4 · 쉬움' },
      { grid: 6, label: '36조각', sub: '6×6 · 보통' }
    ],
    APP_TAG: 'sun-puzzle',
    POLL_MS: 2500,
    // 조 수별 행마다의 열 개수 (왼쪽→오른쪽, 위→아래 순으로 1조부터 번호)
    LAYOUTS: { 4: [2, 2], 5: [3, 2], 6: [3, 3], 7: [4, 3], 8: [4, 4], 9: [3, 3, 3], 10: [5, 5] }
  };
  var STORE = { RECENT: 'sunpuzzle:recent:v1', GHOST: 'sunpuzzle:ghost:v1' };

  /* ------------------------------------------------------------------ helpers */
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function fmtTime(sec) {
    sec = Math.max(0, Math.round(Number(sec) || 0));
    var m = Math.floor(sec / 60), s = sec % 60;
    return (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s;
  }
  function layoutName(teams) {
    var rows = CFG.LAYOUTS[teams];
    if (!rows) return '';
    if (rows.length === 2 && rows[0] !== rows[1]) return '상단 ' + rows[0] + '열 + 하단 ' + rows[1] + '열';
    return rows[0] + '열 × ' + rows.length + '행';
  }
  /* 조별 구역(0~1 비율).team 번호는 행 우선(row-major) 순서 */
  function regionsFor(teams) {
    var rows = CFG.LAYOUTS[teams];
    if (!rows) return [];
    var out = [], rowH = 1 / rows.length, team = 1;
    for (var r = 0; r < rows.length; r++) {
      var cols = rows[r], colW = 1 / cols;
      for (var c = 0; c < cols; c++) {
        out.push({ team: team, row: r, col: c, x: c * colW, y: r * rowH, w: colW, h: rowH });
        team++;
      }
    }
    return out;
  }
  /* 조 구역 안에 원본 그림을 잘라 넣을 때 쓰는 <img> 인라인 스타일 (구역 상자 기준) */
  function cropStyle(r) {
    return 'position:absolute;display:block;max-width:none;pointer-events:none;' +
      'width:' + (100 / r.w) + '%;height:' + (100 / r.h) + '%;' +
      'left:' + (-(r.x / r.w) * 100) + '%;top:' + (-(r.y / r.h) * 100) + '%;';
  }
  function piecesOf(grid) { return grid * grid; }
  function gridLabel(grid) { return grid + '×' + grid; }
  /* 방 메타에서 격자 크기(4 또는 6)를 읽는다. gridSize/piecesPerTeam이 없는 기존 방은 6×6 */
  function normalizeGrid(meta) {
    var g = Number(meta && meta.gridSize);
    if (g === 4 || g === 6) return g;
    var p = Number(meta && meta.piecesPerTeam);
    if (p === 16) return 4;
    if (p === 36) return 6;
    return CFG.DEFAULT_GRID;
  }
  function totalPieces() { return App.pieces || CFG.PIECES; }
  function hintAllowed() { return !!(App.room && App.room.allowHint === true); }

  /* ------------------------------------------------------------------ 직소 조각 모양
     · 칸 경계마다 +1(위/왼쪽 칸의 탭이 튀어나옴) 또는 -1(반대쪽 오목)을 결정적으로 배정한다.
     · 안쪽 경계는 이웃한 두 칸이 같은 곡선을 서로 반대로 써서 정확히 맞물린다. 바깥 경계는 0(직선).
     · 판의 실루엣(탭·오목)은 조각이 놓인 '칸'을 따른다 → 어느 조각이 어느 칸에 있든
       판 전체가 빈틈(검은 구멍)·겹침 없이 하나의 직소 퍼즐 판으로 이어진다.
       (조각마다 원래 위치 기준 모양을 쓰면 섞여 있을 때 칸 사이에 검은 빈틈과 겹침이 생겨 그림이 깨져 보였다.)
     · 조각의 그림은 그 조각 고유의 원래 칸 위치(pid)에서 잘라 와 칸 모양에 맞춰 보여 준다. */
  function edgeSign(seed) {
    var x = seed | 0;
    x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
    x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
    x ^= x >>> 16;
    return (x & 1) ? 1 : -1;
  }
  function jigsawEdgeTables(G) {
    var v = [], h = [], r, c;
    for (r = 0; r < G; r++) {
      v[r] = [];
      for (c = 0; c <= G; c++) {
        v[r][c] = (c === 0 || c === G) ? 0 : edgeSign(G * 73856093 + r * 19349663 + c * 83492791);
      }
    }
    for (r = 0; r <= G; r++) {
      h[r] = [];
      for (c = 0; c < G; c++) {
        h[r][c] = (r === 0 || r === G) ? 0 : edgeSign(G * 389017 + r * 2971215073 + c * 49979687 + 17);
      }
    }
    return { v: v, h: h };
  }
  function getJigsawTables(G) {
    if (!App.jigCache || App.jigCache.G !== G) App.jigCache = { G: G, t: jigsawEdgeTables(G) };
    return App.jigCache.t;
  }
  function pieceEdgesFor(pid, G, tables) {
    var r = Math.floor(pid / G), c = pid % G;
    return {
      top: r === 0 ? 0 : -tables.h[r][c],
      right: c === G - 1 ? 0 : tables.v[r][c + 1],
      bottom: r === G - 1 ? 0 : tables.h[r + 1][c],
      left: c === 0 ? 0 : -tables.v[r][c]
    };
  }
  function f2(n) { return Math.round(n * 100) / 100; }
  function jigsawEdgePath(parts, ax, ay, bx, by, outward, cellW, cellH) {
    var dx = bx - ax, dy = by - ay, L = Math.sqrt(dx * dx + dy * dy);
    if (!outward || !L) { parts.push('L' + f2(bx) + ' ' + f2(by)); return; }
    var sgn = outward > 0 ? 1 : -1;
    var ux = dx / L, uy = dy / L;
    var nx = uy, ny = -ux; // 시계 방향 테두리의 바깥쪽 법선
    var minCell = Math.min(cellW, cellH);
    var d = Math.min(0.28 * minCell, 0.30 * L);
    var head = Math.min(0.135 * L, d * 0.62);
    var neck = Math.min(head * 0.55, Math.max(0.045 * L, head * 0.38));
    var c = d - head;
    var K = 0.5522847498;
    function pt(t, n) {
      var along = L / 2 + t, out = n * sgn;
      return f2(ax + ux * along + nx * out) + ' ' + f2(ay + uy * along + ny * out);
    }
    parts.push('L' + pt(-neck, 0));
    parts.push('C' + pt(-neck * 0.95, c * 0.55) + ' ' + pt(-head * 1.02, c * 0.35) + ' ' + pt(-head, c));
    parts.push('C' + pt(-head, c + head * K) + ' ' + pt(-head * K, d) + ' ' + pt(0, d));
    parts.push('C' + pt(head * K, d) + ' ' + pt(head, c + head * K) + ' ' + pt(head, c));
    parts.push('C' + pt(head * 1.02, c * 0.35) + ' ' + pt(neck * 0.95, c * 0.55) + ' ' + pt(neck, 0));
    parts.push('L' + f2(bx) + ' ' + f2(by));
  }
  function pieceShapePath(cellW, cellH, edges) {
    var parts = ['M0 0'];
    jigsawEdgePath(parts, 0, 0, cellW, 0, edges.top || 0, cellW, cellH);
    jigsawEdgePath(parts, cellW, 0, cellW, cellH, edges.right || 0, cellW, cellH);
    jigsawEdgePath(parts, cellW, cellH, 0, cellH, edges.bottom || 0, cellW, cellH);
    jigsawEdgePath(parts, 0, cellH, 0, 0, edges.left || 0, cellW, cellH);
    parts.push('Z');
    return parts.join(' ');
  }
  function uid() {
    if (window.crypto && window.crypto.randomUUID) { try { return window.crypto.randomUUID(); } catch (e) { } }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      var r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
    });
  }

  /* ------------------------------------------------------------------ state */
  var App = {
    route: 'boot',
    room: null,        // {id, title, teams, gridSize, pieces, createdAt}
    teams: 0,
    gridSize: 6,       // 방의 조당 격자 크기 (4 = 16조각, 6 = 36조각)
    pieces: 36,        // 방의 조당 조각 수 (gridSize²)
    regions: [],
    states: {},        // teamNo -> {team, solved, completed, elapsedSec, cardId}
    cardIds: {},       // teamNo -> card uuid
    pendingUntil: {},  // teamNo -> timestamp (내가 방금 보낸 값이 폴링에 덮이지 않도록)
    channel: null, sb: null, pollTimer: null,
    homeTeams: 6,
    homeGrid: 6,
    joinRefs: null, regionEls: null, pieceEls: null,
    playBound: false, allDone: false,
    hintBusy: false, hintPendingUntil: 0, jigCache: null,
    ro: null
  };
  var P = (function () {
    var q = new URLSearchParams(location.search);
    return { room: q.get('room'), mode: q.get('mode'), team: q.get('team') };
  })();

  var play = {
    team: 0, region: null, placed: [], tray: [], startedAt: 0, completed: false, elapsedSec: 0, solved: 0,
    sel: null, ghostStrong: false, hint: false, hintView: 'region', animPid: null, drag: null, timer: null
  };

  /* ------------------------------------------------------------------ URLs */
  function buildUrl(room, extra) {
    var u = new URL(location.href);
    u.search = ''; u.hash = '';
    if (room) u.searchParams.set('room', room);
    if (extra) for (var k in extra) if (extra[k] !== null && extra[k] !== undefined) u.searchParams.set(k, extra[k]);
    return u.toString();
  }
  function joinUrl(room) { return buildUrl(room); }
  function parseRoomInput(v) {
    v = String(v || '').trim();
    if (!v) return null;
    var m = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.exec(v);
    return m ? m[0].toLowerCase() : null;
  }

  /* ------------------------------------------------------------------ toast / boot / screens */
  var toastTimer = null;
  function toast(msg) {
    var t = $('#toast'); if (!t) return;
    t.textContent = msg; t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('show'); }, 2100);
  }
  function setBoot(on, text) {
    var b = $('#boot'); if (!b) return;
    if (text) { var p = $('#bootText'); if (p) p.textContent = text; }
    if (on) { b.classList.remove('off'); b.style.display = ''; }
    else { b.classList.add('off'); setTimeout(function () { b.style.display = 'none'; }, 260); }
  }
  function show(route) {
    App.route = route;
    $$('.screen').forEach(function (s) { s.classList.remove('active'); });
    var el = document.getElementById('scr-' + route);
    if (el) el.classList.add('active');
    document.body.dataset.route = route;
    try { window.scrollTo(0, 0); } catch (e) { }
  }
  function showError(title, msg) {
    var h = $('#scr-error h1'), p = $('#errMsg');
    if (h && title) h.textContent = title;
    if (p && msg) p.textContent = msg;
    show('error');
    setBoot(false);
  }

  /* ------------------------------------------------------------------ Supabase REST */
  function sbRest(path, opts) {
    opts = opts || {};
    var headers = {
      'apikey': CFG.SUPABASE_KEY,
      'Authorization': 'Bearer ' + CFG.SUPABASE_KEY,
      'Content-Type': 'application/json'
    };
    if (opts.headers) for (var k in opts.headers) headers[k] = opts.headers[k];
    return fetch(CFG.SUPABASE_URL + '/rest/v1/' + path, { method: opts.method || 'GET', headers: headers, body: opts.body, cache: 'no-store' })
      .then(function (res) {
        if (!res.ok) return res.text().catch(function () { return ''; }).then(function (t) { throw new Error('Supabase ' + res.status + ' ' + String(t).slice(0, 180)); });
        return res.text().then(function (txt) { if (!txt) return null; try { return JSON.parse(txt); } catch (e) { return null; } });
      });
  }

  function createRoom(teams, gridSize) {
    gridSize = (gridSize === 4 || gridSize === 6) ? gridSize : CFG.DEFAULT_GRID;
    var body = {
      title: '[퍼즐] 뭉크의 태양 (' + teams + '조)',
      description: JSON.stringify({ app: CFG.APP_TAG, teams: teams, gridSize: gridSize, piecesPerTeam: piecesOf(gridSize), allowHint: false, createdAt: new Date().toISOString() }),
      layout: 'wall',
      theme: 'dark'
    };
    return sbRest('boards', { method: 'POST', headers: { 'Prefer': 'return=representation' }, body: JSON.stringify(body) }).then(function (rows) {
      if (!rows || !rows.length) throw new Error('empty response');
      return rows[0];
    });
  }

  function loadRoom(roomId) {
    return sbRest('boards?id=eq.' + encodeURIComponent(roomId) + '&select=id,title,description,created_at').then(function (rows) {
      if (!rows || !rows.length) throw new Error('NOT_FOUND');
      var meta = null;
      try { meta = JSON.parse(rows[0].description || '{}'); } catch (e) { }
      if (!meta || meta.app !== CFG.APP_TAG || !CFG.LAYOUTS[meta.teams]) throw new Error('NOT_FOUND');
      var gridSize = normalizeGrid(meta);
      return {
        id: rows[0].id,
        title: rows[0].title || ('[퍼즐] 뭉크의 태양 (' + meta.teams + '조)'),
        teams: Number(meta.teams), gridSize: gridSize, pieces: piecesOf(gridSize),
        allowHint: meta.allowHint === true,
        meta: meta,
        createdAt: meta.createdAt || rows[0].created_at
      };
    });
  }

  function parseCardRow(c) {
    if (!c || !c.author) return null;
    var m = /^team-(\d+)$/.exec(c.author);
    if (!m) return null;
    var t = parseInt(m[1], 10);
    if (!(t >= 1 && t <= App.teams)) return null;
    var j = null;
    try { j = JSON.parse(c.title || 'null'); } catch (e) { return null; }
    if (!j || typeof j !== 'object') return null;
    var completed = !!j.completed;
    var total = totalPieces();
    var solved = completed ? total : clamp(Math.round(Number(j.solved) || 0), 0, total);
    return { team: t, cardId: c.id, solved: solved, completed: completed, elapsedSec: Math.max(0, Math.round(Number(j.elapsedSec) || 0)) };
  }

  function refreshCards() {
    if (!App.room) return Promise.resolve();
    return sbRest('cards?board_id=eq.' + encodeURIComponent(App.room.id) + '&select=id,author,title&order=created_at.asc')
      .then(function (rows) { applyCards(rows || []); })
      .catch(function (e) { console.warn('refreshCards', e); });
  }

  function applyCards(rows) {
    var now = Date.now(), next = {}, t;
    for (var i = 0; i < rows.length; i++) {
      var st = parseCardRow(rows[i]);
      if (st) { next[st.team] = st; App.cardIds[st.team] = rows[i].id; }
    }
    var changed = false;
    for (t = 1; t <= App.teams; t++) {
      if (App.pendingUntil[t] && now < App.pendingUntil[t] && App.states[t]) continue;
      var a = App.states[t], b = next[t];
      var av = a ? [a.solved, a.completed, a.elapsedSec] : null;
      var bv = b ? [b.solved, b.completed, b.elapsedSec] : null;
      if (JSON.stringify(av) !== JSON.stringify(bv)) changed = true;
      if (b) App.states[t] = { team: t, cardId: b.cardId, solved: b.solved, completed: b.completed, elapsedSec: b.elapsedSec };
      else delete App.states[t];
    }
    if (changed) onStatesChanged();
  }

  function mergeCardRow(c) {
    if (!c || c.board_id !== App.room.id) return;
    var t0 = 0;
    var m = /^team-(\d+)$/.exec(c.author || ''); if (!m) return;
    t0 = parseInt(m[1], 10); if (!(t0 >= 1 && t0 <= App.teams)) return;
    if (App.pendingUntil[t0] && Date.now() < App.pendingUntil[t0]) return;
    var st = parseCardRow(c); if (!st) return;
    var a = App.states[t0];
    App.cardIds[t0] = c.id;
    if (a && a.solved === st.solved && a.completed === st.completed && a.elapsedSec === st.elapsedSec && a.cardId === st.cardId) return;
    App.states[t0] = st;
    onStatesChanged();
  }

  function makePayload(team, solved, completed, elapsedSec) {
    return { team: team, solved: solved, total: totalPieces(), completed: !!completed, elapsedSec: Math.round(Number(elapsedSec) || 0) };
  }

  /* cards: 같은 board_id + author(team-N) 행이 있으면 PATCH, 없으면 POST → 1조 1행 유지 */
  function pushTeamState(team, payload) {
    if (!App.room) return Promise.resolve(false);
    App.pendingUntil[team] = Date.now() + 3000;
    var prev = App.states[team] || {};
    App.states[team] = { team: team, cardId: prev.cardId, solved: payload.solved, completed: payload.completed, elapsedSec: payload.elapsedSec };
    var title = JSON.stringify(payload);
    var idP = Promise.resolve(App.cardIds[team]);
    if (!App.cardIds[team]) {
      idP = sbRest('cards?board_id=eq.' + encodeURIComponent(App.room.id) + '&author=eq.' + encodeURIComponent('team-' + team) + '&select=id&limit=1')
        .then(function (ex) { return (ex && ex.length) ? ex[0].id : null; });
    }
    return idP.then(function (id) {
      if (id) {
        return sbRest('cards?id=eq.' + encodeURIComponent(id), { method: 'PATCH', headers: { 'Prefer': 'return=representation' }, body: JSON.stringify({ title: title }) })
          .then(function () { return id; });
      }
      var row = { board_id: App.room.id, author: 'team-' + team, type: 'text', title: title, body: '', position: team, color: '#1b2a4a', owner_id: 'sun-puzzle' };
      return sbRest('cards', { method: 'POST', headers: { 'Prefer': 'return=representation' }, body: JSON.stringify(row) })
        .then(function (rows) { return rows && rows[0] ? rows[0].id : null; });
    }).then(function (id) {
      if (id) { App.cardIds[team] = id; App.states[team].cardId = id; }
      App.pendingUntil[team] = Date.now() + 500;
      onStatesChanged();
      return true;
    }).catch(function (e) {
      console.warn('pushTeamState', e);
      App.pendingUntil[team] = 0;
      return false;
    });
  }

  /* ------------------------------------------------------------------ 방 메타(원본 힌트 허용) 동기화 */
  function applyRoomMeta(meta) {
    if (!App.room || !meta || typeof meta !== 'object') return;
    App.room.meta = meta;
    var allow = meta.allowHint === true;
    if (allow !== !!App.room.allowHint) {
      App.room.allowHint = allow;
      onHintPermissionChanged();
      if (App.route === 'play') toast(allow ? '강사가 원본 힌트를 허용했어요.' : '강사가 원본 힌트를 잠갔어요.');
    }
  }
  function mergeBoardRow(row) {
    if (!App.room || !row || row.id !== App.room.id) return;
    if (App.hintPendingUntil && Date.now() < App.hintPendingUntil) return;
    var meta = null;
    try { meta = JSON.parse(row.description || '{}'); } catch (e) { return; }
    if (!meta || meta.app !== CFG.APP_TAG) return;
    applyRoomMeta(meta);
  }
  function refreshRoomMeta() {
    if (!App.room) return Promise.resolve();
    return sbRest('boards?id=eq.' + encodeURIComponent(App.room.id) + '&select=id,description')
      .then(function (rows) { if (rows && rows[0]) mergeBoardRow(rows[0]); })
      .catch(function (e) { console.warn('refreshRoomMeta', e); });
  }
  function refreshAll() { return Promise.all([refreshCards(), refreshRoomMeta()]); }

  function hintButtonLabel(allow) {
    return allow ? '🔓 원본 힌트 허용 중 (클릭해 잠금)' : '🔒 원본 힌트 잠금 중 (클릭해 허용)';
  }
  function updateHintControls() {
    var allow = hintAllowed();
    ['#btnHostHint', '#btnProjHint'].forEach(function (sel) {
      var b = $(sel); if (!b) return;
      b.textContent = hintButtonLabel(allow);
      b.classList.toggle('on', allow);
      b.classList.toggle('locked', !allow);
      b.setAttribute('aria-pressed', allow ? 'true' : 'false');
    });
    var state = $('#hostHintState');
    if (state) { state.textContent = allow ? '허용 중' : '잠김'; state.classList.toggle('on', allow); }
  }
  function onHintPermissionChanged() {
    updateHintControls();
    if (App.route === 'play') syncPlayHintUI();
  }
  function setAllowHint(allow) {
    if (!App.room || App.hintBusy) return Promise.resolve(false);
    allow = !!allow;
    var prev = hintAllowed();
    if (prev === allow) return Promise.resolve(true);
    App.hintBusy = true;
    App.hintPendingUntil = Date.now() + 5000;
    App.room.allowHint = allow;
    if (App.room.meta) App.room.meta.allowHint = allow;
    onHintPermissionChanged();
    toast(allow ? '원본 힌트를 허용했어요.' : '원본 힌트를 잠갔어요.');
    return sbRest('boards?id=eq.' + encodeURIComponent(App.room.id) + '&select=id,description')
      .then(function (rows) {
        if (!rows || !rows.length) throw new Error('room not found');
        var latest = null;
        try { latest = JSON.parse(rows[0].description || '{}'); } catch (e) { }
        if (!latest || typeof latest !== 'object') latest = {};
        var merged = Object.assign({}, latest, {
          app: CFG.APP_TAG,
          teams: Number(App.teams),
          gridSize: App.gridSize,
          piecesPerTeam: App.pieces,
          allowHint: allow,
          createdAt: latest.createdAt || (App.room.meta && App.room.meta.createdAt) || App.room.createdAt
        });
        return sbRest('boards?id=eq.' + encodeURIComponent(App.room.id), {
          method: 'PATCH', headers: { 'Prefer': 'return=representation' }, body: JSON.stringify({ description: JSON.stringify(merged) })
        }).then(function (out) {
          var saved = merged;
          if (out && out[0] && out[0].description) { try { saved = JSON.parse(out[0].description) || merged; } catch (e) { } }
          App.room.meta = saved;
          App.room.allowHint = saved.allowHint === true;
          App.hintPendingUntil = Date.now() + 350;
          App.hintBusy = false;
          onHintPermissionChanged();
          return App.room.allowHint === allow;
        });
      }).catch(function (e) {
        console.warn('setAllowHint', e);
        App.hintBusy = false;
        App.hintPendingUntil = 0;
        App.room.allowHint = prev;
        if (App.room.meta) App.room.meta.allowHint = prev;
        onHintPermissionChanged();
        toast('힌트 설정을 저장하지 못했어요. 다시 시도해 주세요.');
        return false;
      });
  }

  /* ------------------------------------------------------------------ realtime + polling */
  function loadScript(src) {
    return new Promise(function (res, rej) {
      var s = document.createElement('script'); s.src = src; s.async = true;
      s.onload = function () { res(); }; s.onerror = function () { rej(new Error('script load failed')); };
      document.head.appendChild(s);
    });
  }
  function startRealtime() {
    if (!App.room || App.sb) return;
    var ready = window.supabase ? Promise.resolve() : loadScript(CFG.SUPABASE_CDN);
    ready.then(function () {
      if (!window.supabase || App.sb || !App.room) return;
      var sb = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_KEY, { auth: { persistSession: false } });
      App.sb = sb;
      try {
        App.channel = sb.channel('sun-puzzle-' + App.room.id)
          .on('postgres_changes', { event: '*', schema: 'public', table: 'cards', filter: 'board_id=eq.' + App.room.id }, function (payload) {
            if (payload && payload.eventType === 'DELETE') { refreshCards(); return; }
            if (payload && payload.new) mergeCardRow(payload.new);
          })
          .on('postgres_changes', { event: '*', schema: 'public', table: 'boards', filter: 'id=eq.' + App.room.id }, function (payload) {
            if (payload && payload.eventType !== 'DELETE' && payload.new) mergeBoardRow(payload.new);
          })
          .subscribe(function (status) { App.rtStatus = status; });
      } catch (e) { console.warn('realtime subscribe', e); }
    }).catch(function (e) { console.warn('realtime unavailable (polling only)', e); });
  }
  function startPolling() {
    if (App.pollTimer) clearInterval(App.pollTimer);
    App.pollTimer = setInterval(function () { if (!document.hidden) refreshAll(); }, CFG.POLL_MS);
  }

  /* ------------------------------------------------------------------ 공통 파생 값 */
  function teamState(t) { return App.states[t] || null; }
  function doneCount() {
    var n = 0; for (var t = 1; t <= App.teams; t++) if (App.states[t] && App.states[t].completed) n++; return n;
  }
  function teamStatusText(t) {
    var s = App.states[t];
    if (!s) return '시작 전';
    if (s.completed) return '완료';
    if (s.solved > 0) return '진행중 ' + s.solved + '/' + totalPieces();
    return '시작 전';
  }
  function onStatesChanged() {
    switch (App.route) {
      case 'host': updateHostDynamic(); break;
      case 'join': updateJoinDynamic(); break;
      case 'projector': updateProjector(); break;
      case 'play': syncPlayFromServer(); break;
    }
  }

  /* ------------------------------------------------------------------ 미니맵 (분할 미리보기) */
  function buildMinimap(container, teams) {
    container.innerHTML = '';
    var map = document.createElement('div'); map.className = 'minimap';
    var base = document.createElement('img'); base.className = 'mm-base'; base.src = CFG.IMG; base.alt = '에드바르 뭉크, 태양'; base.draggable = false;
    map.appendChild(base);
    var refs = {};
    regionsFor(teams).forEach(function (r) {
      var d = document.createElement('div'); d.className = 'mm-region'; d.dataset.team = r.team;
      d.style.left = (r.x * 100) + '%'; d.style.top = (r.y * 100) + '%'; d.style.width = (r.w * 100) + '%'; d.style.height = (r.h * 100) + '%';
      var art = document.createElement('img'); art.className = 'mm-art'; art.src = CFG.IMG; art.alt = ''; art.draggable = false; art.style.cssText = cropStyle(r);
      var lbl = document.createElement('div'); lbl.className = 'mm-lbl'; lbl.innerHTML = '<b>' + r.team + '</b><span>조</span>';
      d.appendChild(art); d.appendChild(lbl);
      map.appendChild(d); refs[r.team] = d;
    });
    container.appendChild(map);
    return refs;
  }

  /* ================================================================== HOME */
  var recentCache = [];
  function getRecent() {
    try { var a = JSON.parse(localStorage.getItem(STORE.RECENT) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; }
  }
  function rememberRecent(item) {
    var a = getRecent().filter(function (x) { return x.id !== item.id; });
    a.unshift(item); a = a.slice(0, 5);
    try { localStorage.setItem(STORE.RECENT, JSON.stringify(a)); } catch (e) { }
    recentCache = a;
  }
  function forgetRecent(id) {
    try { localStorage.setItem(STORE.RECENT, JSON.stringify(getRecent().filter(function (x) { return x.id !== id; }))); } catch (e) { }
  }
  function renderRecent() {
    var box = $('#recentList'); if (!box) return;
    var a = getRecent(); box.innerHTML = '';
    if (!a.length) return;
    var head = document.createElement('p'); head.className = 'tiny'; head.textContent = '이 브라우저에서 최근 만든 방';
    box.appendChild(head);
    a.forEach(function (it) {
      var row = document.createElement('div'); row.className = 'rec';
      row.innerHTML = '<div class="recinfo"><div class="rectitle">' + (it.title || ('[퍼즐] 뭉크의 태양 (' + it.teams + '조)')).replace(/</g, '&lt;') + '</div><div class="recid">' + String(it.id).slice(0, 8) + '… · ' + it.teams + '조' + (it.gridSize ? ' · ' + piecesOf(it.gridSize) + '조각(' + gridLabel(it.gridSize) + ')' : '') + '</div></div>';
      var b1 = document.createElement('button'); b1.type = 'button'; b1.className = 'recbtn'; b1.textContent = '강사 화면';
      b1.addEventListener('click', function () { location.href = buildUrl(it.id, { mode: 'host' }); });
      var b2 = document.createElement('button'); b2.type = 'button'; b2.className = 'recbtn'; b2.textContent = '빔 화면';
      b2.addEventListener('click', function () { location.href = buildUrl(it.id, { mode: 'projector' }); });
      row.appendChild(b1); row.appendChild(b2);
      box.appendChild(row);
    });
  }
  function initHome() {
    App.homeTeams = 6;
    App.homeGrid = CFG.DEFAULT_GRID;
    var picker = $('#teamPicker'); picker.innerHTML = '';
    for (var n = 4; n <= 10; n++) {
      (function (num) {
        var b = document.createElement('button'); b.type = 'button';
        b.className = 'pick' + (num === App.homeTeams ? ' on' : ''); b.dataset.n = num;
        b.innerHTML = '<b>' + num + '</b><span>조</span>';
        b.addEventListener('click', function () {
          App.homeTeams = num;
          $$('.pick', picker).forEach(function (x) { x.classList.toggle('on', +x.dataset.n === num); });
          updateHomePreview();
        });
        picker.appendChild(b);
      })(n);
    }
    var pp = $('#piecePicker');
    if (pp) {
      pp.innerHTML = '';
      CFG.GRID_OPTIONS.forEach(function (opt) {
        var b = document.createElement('button'); b.type = 'button';
        b.className = 'pick' + (opt.grid === App.homeGrid ? ' on' : ''); b.dataset.grid = opt.grid;
        b.innerHTML = '<b>' + opt.label + '</b><span>' + opt.sub + '</span>';
        b.addEventListener('click', function () {
          App.homeGrid = opt.grid;
          $$('.pick', pp).forEach(function (x) { x.classList.toggle('on', +x.dataset.grid === opt.grid); });
          updateHomePreview();
        });
        pp.appendChild(b);
      });
    }
    updateHomePreview();
    $('#btnCreate').addEventListener('click', createRoomFromHome);
    $('#btnOpenRoom').addEventListener('click', openRoomFromInput);
    $('#roomInput').addEventListener('keydown', function (e) { if (e.key === 'Enter') openRoomFromInput(); });
    renderRecent();
  }
  function updateHomePreview() {
    var n = App.homeTeams, g = App.homeGrid, pieces = piecesOf(g);
    $('#homeNote').innerHTML = '<b>' + n + '조</b> · ' + layoutName(n) + ' · 조당 ' + pieces + '조각(' + gridLabel(g) + ') · 전체 <b>' + (n * pieces) + '조각</b>';
    var hs = $('#heroSub');
    if (hs) hs.textContent = '조별로 ' + pieces + '조각(' + gridLabel(g) + ')씩 퍼즐을 맞추면, 빔 프로젝터 속 거대한 태양이 한 조씩 완성됩니다.';
    buildMinimap($('#homePreview'), n);
  }
  function createRoomFromHome() {
    var btn = $('#btnCreate');
    if (btn.disabled) return;
    var teams = App.homeTeams, gridSize = App.homeGrid;
    btn.disabled = true; var old = btn.textContent; btn.textContent = '방을 만드는 중…';
    createRoom(teams, gridSize).then(function (row) {
      rememberRecent({ id: row.id, teams: teams, gridSize: gridSize, title: row.title, at: Date.now() });
      location.href = buildUrl(row.id, { mode: 'host' });
    }).catch(function (e) {
      console.error(e); btn.disabled = false; btn.textContent = old;
      toast('방을 만들지 못했어요. 인터넷 연결을 확인하고 다시 시도해 주세요.');
    });
  }
  function openRoomFromInput() {
    var id = parseRoomInput($('#roomInput').value);
    if (!id) { toast('방 주소나 방 코드(UUID)를 확인해 주세요.'); return; }
    location.href = buildUrl(id, { mode: 'host' });
  }

  /* ================================================================== JOIN (조 선택) */
  function initJoin() {
    document.title = App.room.title + ' · 우리 조 선택 | 조이교육컨설팅';
    $('#joinTitle').textContent = App.room.title;
    $('#joinSub').textContent = App.teams + '조 · ' + layoutName(App.teams) + ' · 한 조가 ' + App.pieces + '조각(' + gridLabel(App.gridSize) + ')을 맞추면 빔 화면에 그림이 채워집니다.';
    $('#linkHost').href = buildUrl(App.room.id, { mode: 'host' });
    App.joinRefs = buildMinimap($('#joinPreview'), App.teams);
    updateJoinDynamic();
  }
  function updateJoinDynamic() {
    var grid = $('#joinTeams'); if (!grid) return;
    grid.innerHTML = '';
    for (var t = 1; t <= App.teams; t++) {
      (function (num) {
        var s = App.states[num] || { solved: 0, completed: false };
        var pct = s.completed ? 100 : Math.round(s.solved / App.pieces * 100);
        var b = document.createElement('button'); b.type = 'button';
        b.className = 'tbtn' + (s.completed ? ' done' : ''); b.dataset.team = num;
        b.innerHTML = '<b>' + num + '조</b><span class="ts">' + teamStatusText(num) + '</span><span class="tbar"><i style="width:' + pct + '%"></i></span>';
        b.addEventListener('click', function () { location.href = buildUrl(App.room.id, { team: num }); });
        grid.appendChild(b);
      })(t);
    }
    $('#joinSummary').textContent = '완성 ' + doneCount() + ' / ' + App.teams + '조';
    if (App.joinRefs) for (var k = 1; k <= App.teams; k++) {
      if (App.joinRefs[k]) App.joinRefs[k].classList.toggle('done', !!(App.states[k] && App.states[k].completed));
    }
  }

  /* ================================================================== HOST (강사 화면) */
  function initHost() {
    document.title = '강사용 · ' + App.room.title + ' | 조이교육컨설팅';
    $('#hostTitle').textContent = App.room.title;
    $('#hostSub').textContent = App.teams + '조 · ' + layoutName(App.teams) + ' · 조당 ' + App.pieces + '조각(' + gridLabel(App.gridSize) + ') · 전체 ' + (App.teams * App.pieces) + '조각';
    var url = joinUrl(App.room.id);
    $('#joinUrlText').textContent = url;
    $('#linkProjector').href = buildUrl(App.room.id, { mode: 'projector' });
    buildQR($('#qrBox'), url);
    $('#btnCopy').addEventListener('click', function () { copyText(url); });
    $('#btnCopy2').addEventListener('click', function () { copyText(url); });
    var sel = $('#testTeamSel'); sel.innerHTML = '';
    for (var t = 1; t <= App.teams; t++) {
      var o = document.createElement('option'); o.value = t; o.textContent = t + '조'; sel.appendChild(o);
    }
    $('#btnForceOne').addEventListener('click', function () { hostForce(parseInt(sel.value, 10), true); });
    $('#btnResetOne').addEventListener('click', function () { hostForce(parseInt(sel.value, 10), false); });
    $('#btnForceAll').addEventListener('click', function () { for (var i = 1; i <= App.teams; i++) hostForce(i, true); });
    $('#btnResetAll').addEventListener('click', function () { for (var i = 1; i <= App.teams; i++) hostForce(i, false); });
    $('#btnDeleteRoom').addEventListener('click', deleteRoom);
    $('#btnHostHint').addEventListener('click', function () { setAllowHint(!hintAllowed()); });
    updateHintControls();
    updateHostDynamic();
  }
  function updateHostDynamic() {
    var list = $('#hostTeams'); if (!list) return;
    var sel = $('#testTeamSel'); var cur = sel ? sel.value : null;
    list.innerHTML = '';
    for (var t = 1; t <= App.teams; t++) {
      var s = App.states[t] || null;
      var completed = !!(s && s.completed);
      var solved = s ? s.solved : 0;
      var row = document.createElement('div'); row.className = 'hrow' + (completed ? ' done' : '');
      row.innerHTML = '<span class="hteam">' + t + '조</span><div class="hmid"><div class="hst">' +
        teamStatusText(t) + (s && s.elapsedSec ? ' · ' + fmtTime(s.elapsedSec) : '') +
        '</div><span class="hbar"><i style="width:' + (completed ? 100 : Math.round(solved / App.pieces * 100)) + '%"></i></span></div>';
      list.appendChild(row);
    }
    var sum = $('#hostSummary'); if (sum) sum.textContent = '완성 ' + doneCount() + ' / ' + App.teams + '조';
    if (sel) {
      Array.prototype.forEach.call(sel.options, function (o) { o.textContent = o.value + '조 · ' + teamStatusText(+o.value); });
      if (cur) sel.value = cur;
    }
  }
  function hostForce(team, complete) {
    var s = App.states[team];
    var payload = complete ? makePayload(team, App.pieces, true, (s && s.elapsedSec) || 0) : makePayload(team, 0, false, 0);
    pushTeamState(team, payload);
  }
  function deleteRoom() {
    if (!confirm('이 방과 조별 기록을 모두 삭제할까요?\n참여자 화면과 빔 화면은 더 이상 열리지 않습니다.')) return;
    var rid = App.room.id;
    sbRest('cards?board_id=eq.' + encodeURIComponent(rid), { method: 'DELETE' })
      .then(function () { return sbRest('boards?id=eq.' + encodeURIComponent(rid), { method: 'DELETE' }); })
      .then(function () { forgetRecent(rid); toast('방을 삭제했어요.'); location.href = buildUrl(null); })
      .catch(function (e) { console.error(e); alert('방을 삭제하지 못했어요: ' + e.message); });
  }
  function buildQR(box, url) {
    box.innerHTML = '';
    if (window.qrcode) {
      try {
        var qr = window.qrcode(0, 'M');
        qr.addData(url); qr.make();
        box.innerHTML = qr.createSvgTag({ cellSize: 8, margin: 1, scalable: true });
        return;
      } catch (e) { console.warn('qr', e); }
    }
    box.innerHTML = '<p class="tiny">QR을 만들지 못했어요. 아래 링크를 복사해 주세요.</p>';
  }
  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { toast('참여 링크를 복사했어요.'); }, function () { fallbackCopy(text); });
    } else fallbackCopy(text);
  }
  function fallbackCopy(text) {
    var ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); toast('참여 링크를 복사했어요.'); } catch (e) { toast('복사하지 못했어요. 링크를 길게 눌러 복사해 주세요.'); }
    ta.remove();
  }

  /* ================================================================== PLAY (16조각 4×4 / 36조각 6×6 퍼즐 · 밑그림 + 아래 조각 트레이) */
  function identity(n) { n = n || totalPieces(); var a = []; for (var i = 0; i < n; i++) a.push(i); return a; }
  function shuffled(n) {
    n = n || totalPieces();
    var a = identity(n);
    var maxFixed = n <= 16 ? 2 : 3;
    for (var attempt = 0; attempt < 60; attempt++) {
      for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; }
      var fixed = 0; for (var k = 0; k < a.length; k++) if (a[k] === k) fixed++;
      if (fixed <= maxFixed) return a;
    }
    return a;
  }
  function emptyPlaced() { var a = []; for (var i = 0; i < totalPieces(); i++) a.push(null); return a; }

  /* 로컬 진행 저장 v3: { placed[slot]=pid|null, tray[pid...], startedAt, completed, elapsedSec }
     업데이트 전 v2/v1(자리바꿈 order[])은 제자리에 맞은 조각만 남기고 나머지를 트레이로 옮겨 이어 간다. */
  function playKey() { return 'sunpuzzle:v3:' + App.room.id + ':g' + App.gridSize + ':t' + play.team; }
  function legacyPlayKeys() {
    return ['sunpuzzle:v2:' + App.room.id + ':g' + App.gridSize + ':t' + play.team,
      'sunpuzzle:v1:' + App.room.id + ':t' + play.team];
  }
  function savePlayLocal() {
    try { localStorage.setItem(playKey(), JSON.stringify({ placed: play.placed, tray: play.tray, startedAt: play.startedAt, completed: play.completed, elapsedSec: play.elapsedSec })); } catch (e) { }
  }
  function loadPlayLocal() {
    var total = totalPieces(), i;
    try {
      var v = localStorage.getItem(playKey());
      if (v) {
        var j = JSON.parse(v);
        if (!j || !Array.isArray(j.placed) || j.placed.length !== total) return null;
        var placed = emptyPlaced(), tray = [], seen = {};
        for (i = 0; i < total; i++) { if (j.placed[i] === i) { placed[i] = i; seen[i] = 1; } }
        var push = function (q) { if (Number.isInteger(q) && q >= 0 && q < total && !seen[q]) { seen[q] = 1; tray.push(q); } };
        if (Array.isArray(j.tray)) j.tray.forEach(push);
        for (i = 0; i < total; i++) push(j.placed[i]);
        for (i = 0; i < total; i++) if (!seen[i]) { seen[i] = 1; tray.push(i); }
        return { placed: placed, tray: tray, startedAt: Number(j.startedAt) || Date.now(), completed: !!j.completed, elapsedSec: Number(j.elapsedSec) || 0 };
      }
      var old = null, keys = legacyPlayKeys();
      for (var k = 0; k < keys.length && !old; k++) {
        var s = localStorage.getItem(keys[k]);
        if (s) { try { old = JSON.parse(s); } catch (e) { old = null; } }
      }
      if (old && Array.isArray(old.order) && old.order.length === total && old.order.every(function (x) { return Number.isInteger(x) && x >= 0 && x < total; })) {
        var pl = emptyPlaced(), tr = [];
        for (i = 0; i < total; i++) { if (old.order[i] === i) pl[i] = i; }
        for (i = 0; i < total; i++) { if (old.order[i] !== i) tr.push(old.order[i]); }
        return { placed: pl, tray: tr, startedAt: Number(old.startedAt) || Date.now(), completed: !!old.completed, elapsedSec: Number(old.elapsedSec) || 0 };
      }
      return null;
    } catch (e) { return null; }
  }
  function elapsedSec() { return play.completed ? play.elapsedSec : Math.max(0, Math.floor((Date.now() - play.startedAt) / 1000)); }
  function updatePlayTimer() { var el = $('#playTimer'); if (el) el.textContent = fmtTime(elapsedSec()); }

  /* 원본 힌트: 강사가 허용한 동안에만 버튼이 열리고, 허용이 풀리면 열려 있던 창도 즉시 닫힌다. */
  function setHintView(view) {
    if (!play.region) return;
    view = view === 'full' ? 'full' : 'region';
    play.hintView = view;
    var hv = $('#hintView'), img = $('#hintBigImg'), cap = $('#hintCap');
    if (!hv || !img) return;
    if (view === 'full') {
      hv.style.aspectRatio = (CFG.IMG_W / CFG.IMG_H).toFixed(6);
      img.style.cssText = 'position:absolute;display:block;max-width:none;width:100%;height:100%;left:0;top:0;object-fit:contain;';
      img.alt = '에드바르 뭉크, 태양 전체 원본';
      if (cap) cap.textContent = '에드바르 뭉크 《태양》 전체 그림입니다.';
    } else {
      hv.style.aspectRatio = ((play.region.w * CFG.IMG_W) / (play.region.h * CFG.IMG_H)).toFixed(6);
      img.style.cssText = cropStyle(play.region);
      img.alt = '우리 조 구역의 원본 그림';
      if (cap) cap.textContent = '우리 조 구역의 원본 그림입니다.';
    }
    var br = $('#btnHintRegion'), bf = $('#btnHintFull');
    if (br) { br.classList.toggle('on', view === 'region'); br.setAttribute('aria-selected', view === 'region' ? 'true' : 'false'); }
    if (bf) { bf.classList.toggle('on', view === 'full'); bf.setAttribute('aria-selected', view === 'full' ? 'true' : 'false'); }
  }
  /* 보드 위 밑그림: 기본은 은은하게, '밑그림 진하게' 또는 강사가 원본 힌트를 허용하면 더 선명하게 */
  function ghostStrongOn() { return !!play.ghostStrong || hintAllowed(); }
  function syncGhostUI() {
    var b = $('#board'); if (b) b.classList.toggle('ghost-strong', ghostStrongOn());
  }
  function syncPlayHintUI() {
    var btn = $('#btnHint'); if (!btn) return;
    var allowed = hintAllowed();
    if (!allowed && play.hint) {
      play.hint = false;
      var m = $('#hintModal'); if (m) m.classList.add('hide');
    }
    btn.disabled = !allowed;
    btn.classList.toggle('locked', !allowed);
    btn.classList.toggle('on', allowed && !!play.hint);
    btn.setAttribute('aria-disabled', allowed ? 'false' : 'true');
    btn.setAttribute('aria-pressed', allowed && play.hint ? 'true' : 'false');
    btn.setAttribute('title', allowed ? '' : '강사가 허용하면 원본 힌트를 볼 수 있어요.');
    var sp = btn.querySelector('span');
    if (sp) sp.textContent = !allowed ? '🔒 원본 힌트 (강사 허용 시)' : (play.hint ? '원본 힌트 닫기' : '원본 힌트 보기');
    syncGhostUI();
  }
  function openHintModal() {
    if (!hintAllowed()) return;
    play.hint = true;
    setHintView(play.hintView || 'region');
    var m = $('#hintModal'); if (m) m.classList.remove('hide');
    syncPlayHintUI();
  }
  function closeHintModal() {
    play.hint = false;
    var m = $('#hintModal'); if (m) m.classList.add('hide');
    syncPlayHintUI();
  }

  /* ------------------------------------------------------------------ 조각 SVG 렌더링
     · 실루엣: 자기 원래 칸(pid) 기준 직소 곡선(탭·오목). 이웃 조각과 정확히 맞물리고 바깥 경계는 직선.
     · 그림: 원화에서 그 칸 부분을 꽉 채우고, 탭으로 튀어나온 곳은 이웃 구역 그림이 자연스럽게 이어진다.
     · 입체감: 아래쪽 두께면(모래빛) + 밝은 베벨 테두리 + 어두운 외곽선 + 광택 그라디언트. */
  var SVG_NS = 'http://www.w3.org/2000/svg';
  function svgEl(tag, attrs) {
    var el = document.createElementNS(SVG_NS, tag);
    if (attrs) for (var k in attrs) if (attrs[k] !== undefined && attrs[k] !== null) el.setAttribute(k, attrs[k]);
    return el;
  }
  function buildPieceSVG(pid, o) {
    var G = App.gridSize || CFG.GRID;
    var tables = getJigsawTables(G);
    var edges = pieceEdgesFor(pid, G, tables);
    var cw = o.cellW, ch = o.cellH, pad = o.pad;
    var boxW = cw + pad * 2, boxH = ch + pad * 2;
    var d = pieceShapePath(cw, ch, edges);
    var ex = pid % G, ey = Math.floor(pid / G);
    var minC = Math.min(cw, ch);
    var bev = clamp(minC * 0.05, 1.4, 3.4);
    var thick = clamp(minC * 0.075, 2.2, 5.5);
    var svg = svgEl('svg', {
      'class': 'psvg', viewBox: (-pad) + ' ' + (-pad) + ' ' + f2(boxW) + ' ' + f2(boxH),
      'aria-hidden': 'true', focusable: 'false'
    });
    var defs = svgEl('defs');
    var cpId = 'sp-' + o.id;
    var cp = svgEl('clipPath', { id: cpId, clipPathUnits: 'userSpaceOnUse' });
    cp.appendChild(svgEl('path', { d: d }));
    defs.appendChild(cp);
    svg.appendChild(defs);
    // 두께면 (아래로 살짝 밀어 깊이감)
    svg.appendChild(svgEl('path', {
      'class': 'pthick', d: d, fill: 'url(#sp-thick)', stroke: '#6f5228', 'stroke-opacity': '0.55',
      'stroke-width': '0.7', 'stroke-linejoin': 'round', transform: 'translate(0 ' + f2(thick) + ')'
    }));
    // 그림 + 광택/음영
    // 그림: 이 조 구역을 보드 크기로 확대한 원화 좌표계에서, 조각 원래 칸(pid) 부분을 채운다
    var reg = o.region || play.region || { x: 0, y: 0, w: 1, h: 1 };
    var imgW = cw * G / reg.w, imgH = ch * G / reg.h;
    var ix = -(reg.x * imgW + ex * cw), iy = -(reg.y * imgH + ey * ch);
    var g = svgEl('g', { 'clip-path': 'url(#' + cpId + ')' });
    g.appendChild(svgEl('image', {
      href: CFG.IMG, x: f2(ix), y: f2(iy), width: f2(imgW), height: f2(imgH),
      preserveAspectRatio: 'none', 'pointer-events': 'none'
    }));
    g.appendChild(svgEl('rect', { x: -pad, y: -pad, width: f2(boxW), height: f2(boxH), fill: 'url(#sp-gloss)', 'pointer-events': 'none' }));
    svg.appendChild(g);
    // 외곽 어두운 선 + 베벨 테두리
    svg.appendChild(svgEl('path', {
      'class': 'prim', d: d, fill: 'none', stroke: '#120a03', 'stroke-opacity': '0.72',
      'stroke-width': f2(bev + 1.5), 'stroke-linejoin': 'round', 'stroke-linecap': 'round'
    }));
    svg.appendChild(svgEl('path', {
      'class': 'pbev', d: d, fill: 'none', stroke: 'url(#sp-bevel)',
      'stroke-width': f2(bev), 'stroke-linejoin': 'round', 'stroke-linecap': 'round'
    }));
    return svg;
  }

  /* ------------------------------------------------------------------ 보드 배치 */
  function boardMetrics() {
    var board = $('#board'); if (!board) return null;
    var r = board.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    var G = App.gridSize || CFG.GRID, total = totalPieces();
    var cellW = r.width / G, cellH = r.height / G;
    var pad = Math.ceil(0.30 * Math.min(cellW, cellH) + 2);
    return { bw: r.width, bh: r.height, G: G, total: total, cellW: cellW, cellH: cellH, pad: pad };
  }
  function layoutBoard() {
    var wrap = $('.play .boardwrap'), board = $('#board');
    if (!wrap || !board || !play.region) return;
    var ar = (play.region.w * CFG.IMG_W) / (play.region.h * CFG.IMG_H);
    board.style.setProperty('--ar', ar.toFixed(6));
    var r = wrap.getBoundingClientRect();
    var availW = Math.max(120, r.width - 20);
    var availH = Math.max(90, r.height - 12);
    var w = Math.min(availW, availH * ar);
    var h = w / ar;
    board.style.width = Math.floor(w) + 'px';
    board.style.height = Math.floor(h) + 'px';
  }

  function buildBoardDOM(board, region) {
    board.innerHTML = '';
    var ghostWrap = document.createElement('div'); ghostWrap.className = 'boardghost';
    var gi = document.createElement('img'); gi.src = CFG.IMG; gi.alt = ''; gi.draggable = false; gi.style.cssText = cropStyle(region);
    ghostWrap.appendChild(gi);
    var sl = svgEl('svg', { 'class': 'slotlines', 'aria-hidden': 'true', focusable: 'false' });
    ghostWrap.appendChild(sl);
    board.appendChild(ghostWrap);
    var grid = document.createElement('div'); grid.className = 'boardgrid';
    board.appendChild(grid);
    var compWrap = document.createElement('div'); compWrap.className = 'completewrap';
    var comp = document.createElement('img');
    comp.id = 'completeImg'; comp.className = 'completeimg';
    comp.src = CFG.IMG; comp.alt = ''; comp.draggable = false;
    comp.style.cssText = cropStyle(region);
    compWrap.appendChild(comp); board.appendChild(compWrap);
    App.boardGrid = grid;
    App.slotLines = sl;
    App.slotPaths = [];
  }

  function renderBoard() {
    var board = $('#board'); if (!board || !play.region) return;
    var m = boardMetrics(); if (!m) return;
    var G = m.G, total = m.total, cellW = m.cellW, cellH = m.cellH, pad = m.pad;
    var tables = getJigsawTables(G);
    // 빈 칸 가이드선(직소 윤곽)
    var sl = App.slotLines;
    if (sl) {
      sl.setAttribute('viewBox', '0 0 ' + f2(m.bw) + ' ' + f2(m.bh));
      if (!App.slotPaths || App.slotPaths.length !== total) {
        sl.innerHTML = ''; App.slotPaths = [];
        for (var i0 = 0; i0 < total; i0++) {
          var p0 = svgEl('path', { 'class': 'slotline', 'data-slot': i0 });
          sl.appendChild(p0); App.slotPaths.push(p0);
        }
      }
      sl.style.setProperty('--slw', clamp(Math.min(cellW, cellH) * 0.022, 0.9, 1.8).toFixed(2));
      for (var i = 0; i < total; i++) {
        var edges = pieceEdgesFor(i, G, tables);
        App.slotPaths[i].setAttribute('d', pieceShapePath(cellW, cellH, edges));
        App.slotPaths[i].setAttribute('transform', 'translate(' + f2((i % G) * cellW) + ' ' + f2(Math.floor(i / G) * cellH) + ')');
      }
    }
    // 놓인 조각
    var grid = App.boardGrid;
    if (grid) {
      grid.innerHTML = '';
      var animPid = play.animPid; play.animPid = null;
      var solved = 0;
      for (var slot = 0; slot < total; slot++) {
        var pid = play.placed[slot];
        if (pid === null || pid === undefined) continue;
        var ok = (pid === slot); if (ok) solved++;
        var el = document.createElement('div');
        el.className = 'piece placed' + (ok ? ' correct' : '') + (animPid === pid ? ' snap' : '');
        el.dataset.pid = pid; el.dataset.slot = slot;
        el.style.left = f2((slot % G) * cellW - pad) + 'px';
        el.style.top = f2(Math.floor(slot / G) * cellH - pad) + 'px';
        el.style.width = f2(cellW + pad * 2) + 'px';
        el.style.height = f2(cellH + pad * 2) + 'px';
        el.appendChild(buildPieceSVG(pid, { cellW: cellW, cellH: cellH, pad: pad, id: 'pl-' + pid }));
        grid.appendChild(el);
      }
      play.solved = solved;
    }
    var ps = $('#playSolved'); if (ps) ps.textContent = play.solved;
    var pb = $('#playBar'); if (pb) pb.style.width = (play.solved / total * 100) + '%';
    board.classList.toggle('is-complete', !!play.completed || play.solved === total);
    syncGhostUI();
  }

  /* ------------------------------------------------------------------ 조각 트레이 */
  function trayDims() {
    var m = boardMetrics();
    if (!m) return { cw: 64, ch: 56, pad: 19 };
    var ch = clamp(m.cellH * 1.14, 52, 80);
    var cw = ch * (m.cellW / m.cellH);
    if (cw > 120) { cw = 120; ch = cw * (m.cellH / m.cellW); }
    var pad = Math.ceil(0.30 * Math.min(cw, ch) + 2);
    return { cw: cw, ch: ch, pad: pad };
  }
  function makeTrayItem(pid, d) {
    var it = document.createElement('div');
    it.className = 'trayitem' + (play.sel === pid ? ' sel' : '');
    it.dataset.pid = pid;
    it.style.width = f2(d.cw + d.pad * 2) + 'px';
    it.style.height = f2(d.ch + d.pad * 2) + 'px';
    it.appendChild(buildPieceSVG(pid, { cellW: d.cw, cellH: d.ch, pad: d.pad, id: 'tc-' + pid }));
    return it;
  }
  function trayRows() { return window.innerWidth <= 900 ? 2 : 1; }
  function renderTray(full) {
    var track = $('#trayTrack'); if (!track) return;
    var d = trayDims();
    App.trayDims = d;
    track.classList.toggle('two-rows', trayRows() === 2);
    if (full) {
      var keep = track.scrollLeft;
      track.innerHTML = '';
      play.tray.forEach(function (pid) { track.appendChild(makeTrayItem(pid, d)); });
      track.scrollLeft = keep;
    }
    updateTrayCount();
  }
  function updateTrayCount() {
    var el = $('#trayLeft'); if (el) el.textContent = play.tray.length;
    var empty = $('#trayEmpty'); if (empty) empty.classList.toggle('hide', play.tray.length > 0);
    var tr = $('#trayTrack'); if (tr) tr.classList.toggle('is-empty', play.tray.length === 0);
  }
  function trayItemEl(pid) {
    var items = $$('#trayTrack .trayitem');
    for (var i = 0; i < items.length; i++) if (+items[i].dataset.pid === pid) return items[i];
    return null;
  }
  function setSel(pid) {
    play.sel = pid;
    $$('#trayTrack .trayitem').forEach(function (x) { x.classList.toggle('sel', +x.dataset.pid === pid); });
    var hint = $('#trayHint');
    if (hint) hint.textContent = (pid === null || pid === undefined) ? '조각을 끌어 밑그림 위에 놓으세요' : '놓을 자리를 위 보드에서 탭하세요';
  }
  function scrollTrayToItem(pid) {
    var el = trayItemEl(pid), tr = $('#trayTrack');
    if (!el || !tr) return;
    var left = el.offsetLeft - (tr.clientWidth - el.offsetWidth) / 2;
    try { tr.scrollTo({ left: Math.max(0, left), behavior: 'smooth' }); } catch (e) { tr.scrollLeft = Math.max(0, left); }
  }

  var progTimer = null, lastSent = 0;
  function queueProgress(force) {
    if (!App.room) return;
    if (play.completed) { sendProgressNow(); return; }
    var now = Date.now();
    if (force || now - lastSent > 1400) sendProgressNow();
    else if (!progTimer) {
      progTimer = setTimeout(function () { progTimer = null; sendProgressNow(); }, Math.max(150, 1400 - (now - lastSent)));
    }
  }
  function sendProgressNow() {
    lastSent = Date.now();
    pushTeamState(play.team, makePayload(play.team, play.solved, play.completed, elapsedSec()));
  }

  function placePiece(pid) {
    if (play.completed) return false;
    if (play.placed[pid] === pid) return false;
    var idx = play.tray.indexOf(pid); if (idx < 0) return false;
    play.tray.splice(idx, 1);
    play.placed[pid] = pid;
    play.animPid = pid;
    try { if (navigator.vibrate) navigator.vibrate(14); } catch (e) { }
    if (play.sel === pid) setSel(null);
    var it = trayItemEl(pid), tr = $('#trayTrack');
    var keepScroll = tr ? tr.scrollLeft : 0;
    if (it) { it.classList.add('gone'); (function (node) { setTimeout(function () { if (node.parentNode) node.parentNode.removeChild(node); }, 230); })(it); }
    renderBoard();
    if (tr) tr.scrollLeft = keepScroll;
    updateTrayCount();
    savePlayLocal();
    if (play.solved === totalPieces() && !play.completed) { completeLocal(); return true; }
    queueProgress(false);
    return true;
  }

  /* ------------------------------------------------------------------ 끌어서 놓기 · 탭해서 놓기 */
  function nearestSlot(x, y) {
    var board = $('#board'); if (!board) return null;
    var m = boardMetrics(); if (!m) return null;
    var br = board.getBoundingClientRect();
    var fx = (x - br.left) / m.cellW, fy = (y - br.top) / m.cellH;
    if (fx < -0.35 || fx > m.G + 0.35 || fy < -0.35 || fy > m.G + 0.35) return null;
    var col = clamp(Math.round(fx - 0.5), 0, m.G - 1), row = clamp(Math.round(fy - 0.5), 0, m.G - 1);
    var dist = Math.max(Math.abs(fx - (col + 0.5)) / 0.5, Math.abs(fy - (row + 0.5)) / 0.5);
    if (dist > 1.75) return null;
    return row * m.G + col;
  }
  function updateSlotMark(slot, correct) {
    if (!App.slotPaths) return;
    for (var i = 0; i < App.slotPaths.length; i++) App.slotPaths[i].classList.remove('near', 'target');
    if (slot !== null && slot !== undefined && App.slotPaths[slot]) {
      App.slotPaths[slot].classList.add(correct ? 'target' : 'near');
    }
  }
  function createGhost(pid) {
    var m = boardMetrics(); if (!m) return null;
    var el = document.createElement('div');
    el.className = 'piece drag-ghost';
    el.style.width = f2(m.cellW + m.pad * 2) + 'px';
    el.style.height = f2(m.cellH + m.pad * 2) + 'px';
    el.appendChild(buildPieceSVG(pid, { cellW: m.cellW, cellH: m.cellH, pad: m.pad, id: 'dg-' + pid }));
    document.body.appendChild(el);
    return el;
  }
  function dragPointerOffset(d) { return d && d.touch ? 34 : 0; }
  function positionGhost(d, x, y, snapSlot) {
    var g = d.ghost; if (!g) return;
    if (snapSlot !== null && snapSlot !== undefined) {
      var br = $('#board').getBoundingClientRect();
      var m = boardMetrics();
      x = br.left + (snapSlot % m.G + 0.5) * m.cellW;
      y = br.top + (Math.floor(snapSlot / m.G) + 0.5) * m.cellH;
      g.classList.add('magnet');
      g.style.transform = 'translate(' + f2(x) + 'px,' + f2(y) + 'px) translate(-50%,-50%) scale(1)';
      return;
    }
    g.classList.remove('magnet');
    g.style.transform = 'translate(' + f2(x) + 'px,' + f2(y) + 'px) translate(-50%,-50%) scale(1.06)';
  }

  function onTrayPointerDown(e) {
    if (App.route !== 'play' || play.completed) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    var t = e.target;
    var item = t && t.closest ? t.closest('.trayitem') : null;
    if (!item) return;
    play.drag = {
      pid: parseInt(item.dataset.pid, 10), item: item, x0: e.clientX, y0: e.clientY,
      x: e.clientX, y: e.clientY, moved: false, pp: e.pointerId, touch: e.pointerType !== 'mouse',
      ghost: null, target: null, mag: false, scroll: false, scrollStart: 0, scrollX0: 0
    };
  }
  function onDragPointerMove(e) {
    var d = play.drag; if (!d || e.pointerId !== d.pp) return;
    var dx = e.clientX - d.x0, dy = e.clientY - d.y0;
    if (!d.moved && !d.scroll) {
      if (dx * dx + dy * dy < 49) return;
      // 터치: 가로로 더 많이 움직이면 조각을 집는 대신 트레이를 옆으로 넘긴다
      if (d.touch && Math.abs(dx) > Math.abs(dy) * 1.25) {
        var tr0 = $('#trayTrack');
        d.scroll = true;
        d.scrollStart = tr0 ? tr0.scrollLeft : 0;
        d.scrollX0 = e.clientX;
        if (tr0) tr0.classList.add('dragging-scroll');
        return;
      }
      d.moved = true;
      d.ghost = createGhost(d.pid);
      if (d.item) d.item.classList.add('lifted');
      if (play.sel !== null) setSel(null);
    }
    if (e.cancelable) e.preventDefault();
    if (d.scroll) {
      var tr = $('#trayTrack');
      if (tr) tr.scrollLeft = d.scrollStart - (e.clientX - d.scrollX0);
      return;
    }
    d.x = e.clientX; d.y = e.clientY;
    var gy = e.clientY - dragPointerOffset(d);
    var slot = nearestSlot(e.clientX, gy);
    if (slot !== null && play.placed[slot] === slot) slot = null;
    var mag = (slot !== null && slot === d.pid);
    if (slot !== d.target || mag !== d.mag) {
      updateSlotMark(slot, mag);
      d.target = slot; d.mag = mag;
    }
    positionGhost(d, e.clientX, gy, mag ? slot : null);
  }
  function removeGhost(g, toRect) {
    if (!g || !g.parentNode) return;
    g.classList.add('returning');
    if (toRect) {
      var cx = toRect.left + toRect.width / 2, cy = toRect.top + toRect.height / 2;
      var sc = toRect.width / (g.offsetWidth || 1);
      g.style.transform = 'translate(' + f2(cx) + 'px,' + f2(cy) + 'px) translate(-50%,-50%) scale(' + sc.toFixed(3) + ')';
    }
    g.style.opacity = '0';
    setTimeout(function () { if (g.parentNode) g.parentNode.removeChild(g); }, 230);
  }
  function finishDrag(place) {
    var d = play.drag; play.drag = null;
    if (!d) return;
    if (d.item) d.item.classList.remove('lifted');
    var trEl = $('#trayTrack'); if (trEl) trEl.classList.remove('dragging-scroll');
    if (d.scroll) return;
    if (!d.moved) { handleTrayTap(d.pid); return; }
    var g = d.ghost;
    updateSlotMark(null, false);
    if (place && d.mag && d.target === d.pid) {
      if (g && g.parentNode) g.parentNode.removeChild(g);
      placePiece(d.pid);
      return;
    }
    if (g) {
      if (d.target !== null) g.classList.add('shake');
      removeGhost(g, d.item ? d.item.getBoundingClientRect() : null);
    }
    if (d.target !== null && d.target !== d.pid) toast('그 자리는 아니에요. 밑그림을 보고 맞는 자리에 놓아 주세요.');
  }
  function onDragPointerUp(e) {
    var d = play.drag; if (!d || e.pointerId !== d.pp) return;
    finishDrag(true);
  }
  function onDragPointerCancel(e) {
    var d = play.drag; if (!d || (e && e.pointerId !== undefined && e.pointerId !== d.pp)) return;
    finishDrag(false);
  }
  function handleTrayTap(pid) {
    if (play.completed) return;
    if (play.sel === pid) { setSel(null); return; }
    setSel(pid);
    scrollTrayToItem(pid);
  }
  function onBoardTapDown(e) {
    if (App.route !== 'play' || play.completed) return;
    if (play.sel === null) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    var board = $('#board'); if (!board) return;
    var br = board.getBoundingClientRect();
    if (e.clientX < br.left || e.clientX > br.right || e.clientY < br.top || e.clientY > br.bottom) return;
    var slot = nearestSlot(e.clientX, e.clientY);
    if (slot === null) return;
    var pid = play.sel;
    if (slot === pid && play.placed[slot] !== slot) {
      if (App.slotPaths && App.slotPaths[slot]) {
        var p = App.slotPaths[slot]; p.classList.add('land');
        setTimeout(function () { p.classList.remove('land'); }, 480);
      }
      placePiece(pid);
    } else {
      if (App.slotPaths && App.slotPaths[slot]) {
        var q = App.slotPaths[slot]; q.classList.add('wrong');
        setTimeout(function () { q.classList.remove('wrong'); }, 420);
      }
      toast('그 자리가 아니에요. 밑그림과 같은 부분을 찾아보세요.');
    }
  }

  function initPlay() {
    App.team = parseInt(P.team, 10);
    play.team = App.team;
    var region = null;
    for (var i = 0; i < App.regions.length; i++) if (App.regions[i].team === play.team) region = App.regions[i];
    if (!region) { showError('조 번호를 찾을 수 없어요', '1조부터 ' + App.teams + '조 사이에서 다시 선택해 주세요.'); return; }
    document.title = play.team + '조 퍼즐 · ' + App.room.title;
    $('#playTeamName').textContent = play.team + '조';
    $('#celTeam').textContent = play.team + '조';
    $('#celTeam2').textContent = play.team + '조';
    var ps_ = $('#playSub'); if (ps_) ps_.textContent = '뭉크의 《태양》 · ' + App.pieces + '조각 퍼즐';
    var pt_ = $('#playTotal'); if (pt_) pt_.innerHTML = '&nbsp;/ ' + App.pieces;
    var cs_ = $('#celSub'); if (cs_) cs_.textContent = App.pieces + '조각을 모두 제자리에 맞췄어요.';
    var cc_ = $('#celScore'); if (cc_) cc_.textContent = App.pieces + ' / ' + App.pieces;

    play.region = region;
    var board = $('#board');
    board.setAttribute('aria-label', App.gridSize + '×' + App.gridSize + ' 퍼즐판 · 밑그림과 조각 트레이');

    try { play.ghostStrong = localStorage.getItem(STORE.GHOST) === '1'; } catch (e) { play.ghostStrong = false; }
    var cg = $('#chkGhost'); if (cg) cg.checked = !!play.ghostStrong;

    buildBoardDOM(board, region);

    var saved = loadPlayLocal();
    if (saved) {
      play.placed = saved.placed.slice();
      play.tray = saved.tray.slice();
      play.startedAt = Number(saved.startedAt) || Date.now();
      play.completed = !!saved.completed;
      play.elapsedSec = Number(saved.elapsedSec) || 0;
      savePlayLocal();
    } else {
      play.placed = emptyPlaced();
      play.tray = shuffled(App.pieces);
      play.startedAt = Date.now();
      play.completed = false; play.elapsedSec = 0;
    }
    play.sel = null; play.hint = false; play.hintView = 'region'; play.drag = null; play.animPid = null;

    var s = App.states[play.team];
    if (s && s.completed && !play.completed) {
      play.placed = identity(App.pieces); play.tray = [];
      play.completed = true; play.elapsedSec = s.elapsedSec || play.elapsedSec || 1;
      savePlayLocal();
    }

    bindPlayHandlers();
    layoutBoard();
    syncPlayHintUI();
    syncGhostUI();
    renderBoard();
    renderTray(true);
    updatePlayTimer();
    clearInterval(play.timer);
    play.timer = setInterval(function () { if (!play.completed) updatePlayTimer(); }, 500);
    setTimeout(refitPlay, 120);
    setTimeout(refitPlay, 600);

    if (play.completed) {
      showCelebrate();
      if (!s || !s.completed) pushTeamState(play.team, makePayload(play.team, App.pieces, true, play.elapsedSec));
    } else if (s && s.solved > 0 && !saved) {
      toast('다른 기기에서 ' + s.solved + '/' + App.pieces + '까지 맞춰 두었어요. 이 화면에서 이어서 맞춰 주세요.');
    }
  }
  function refitPlay() {
    if (App.route !== 'play' || !play.region) return;
    layoutBoard();
    renderBoard();
    if (!play.drag) renderTray(true);
  }

  function completeLocal() {
    play.completed = true;
    play.elapsedSec = Math.max(1, Math.floor((Date.now() - play.startedAt) / 1000));
    savePlayLocal();
    renderBoard();
    updateTrayCount();
    showCelebrate();
    lastSent = Date.now();
    pushTeamState(play.team, makePayload(play.team, App.pieces, true, play.elapsedSec));
  }

  function resetBoardFresh() {
    play.placed = emptyPlaced(); play.tray = shuffled(App.pieces);
    play.startedAt = Date.now(); play.completed = false; play.elapsedSec = 0; play.sel = null; play.animPid = null;
    var cel = $('#celebrate'); if (cel) cel.classList.add('hide');
    savePlayLocal(); renderBoard(); renderTray(true); updatePlayTimer();
  }

  function syncPlayFromServer() {
    if (App.route !== 'play' || !App.room) return;
    var s = App.states[play.team]; if (!s) return;
    if (s.completed && !play.completed) {
      play.placed = identity(App.pieces); play.tray = [];
      play.completed = true; play.elapsedSec = s.elapsedSec || Math.max(1, elapsedSec());
      savePlayLocal(); renderBoard(); renderTray(true); updatePlayTimer(); showCelebrate();
    } else if (!s.completed && s.solved === 0 && play.completed) {
      resetBoardFresh();
    }
  }

  function showCelebrate() {
    var cel = $('#celebrate'); if (!cel) return;
    cel.classList.remove('hide');
    var ct = $('#celTime'); if (ct) ct.textContent = fmtTime(play.elapsedSec || elapsedSec());
    spawnConfetti();
  }
  function spawnConfetti() {
    var box = $('#confetti'); if (!box) return;
    box.innerHTML = '';
    var colors = ['#f0c05a', '#e6783a', '#e94e4e', '#4f8ed6', '#7ecb8f', '#ffffff', '#f7d98b', '#ffb347'];
    for (var i = 0; i < 70; i++) {
      var s = document.createElement('i');
      s.style.left = (Math.random() * 100) + '%';
      s.style.background = colors[i % colors.length];
      s.style.animationDelay = (Math.random() * 0.9) + 's';
      s.style.animationDuration = (2.2 + Math.random() * 2.2) + 's';
      s.style.width = (5 + Math.random() * 7) + 'px';
      s.style.height = (8 + Math.random() * 10) + 'px';
      s.style.setProperty('--rot', Math.round(Math.random() * 720 - 360) + 'deg');
      s.style.setProperty('--drift', Math.round(Math.random() * 160 - 80) + 'px');
      box.appendChild(s);
    }
    setTimeout(function () { if (box) box.innerHTML = ''; }, 6500);
  }

  function bindPlayHandlers() {
    if (App.playBound) return; App.playBound = true;
    var board = $('#board');
    board.addEventListener('pointerdown', onBoardTapDown);
    board.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    var track = $('#trayTrack');
    track.addEventListener('pointerdown', onTrayPointerDown);
    track.addEventListener('wheel', function (e) {
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { e.preventDefault(); track.scrollLeft += e.deltaY; }
    }, { passive: false });
    window.addEventListener('pointermove', onDragPointerMove, { passive: false });
    window.addEventListener('pointerup', onDragPointerUp);
    window.addEventListener('pointercancel', onDragPointerCancel);
    window.addEventListener('blur', function () { if (play.drag) finishDrag(false); });
    var prev = $('#trayPrev'), next = $('#trayNext');
    if (prev) prev.addEventListener('click', function () { track.scrollBy({ left: -Math.max(180, track.clientWidth * 0.72), behavior: 'smooth' }); });
    if (next) next.addEventListener('click', function () { track.scrollBy({ left: Math.max(180, track.clientWidth * 0.72), behavior: 'smooth' }); });
    $('#btnHint').addEventListener('click', function () {
      if (!hintAllowed()) { toast('강사가 허용하면 원본 힌트를 볼 수 있어요.'); return; }
      if (play.hint) closeHintModal(); else openHintModal();
    });
    var hc = $('#btnHintClose'); if (hc) hc.addEventListener('click', closeHintModal);
    var hb = $('#hintBackdrop'); if (hb) hb.addEventListener('click', closeHintModal);
    var hr = $('#btnHintRegion'); if (hr) hr.addEventListener('click', function () { setHintView('region'); });
    var hf = $('#btnHintFull'); if (hf) hf.addEventListener('click', function () { setHintView('full'); });
    window.addEventListener('keydown', function (e) { if (e.key === 'Escape' && play.hint) closeHintModal(); });
    var cg = $('#chkGhost');
    if (cg) cg.addEventListener('change', function (e) {
      play.ghostStrong = !!e.target.checked;
      try { localStorage.setItem(STORE.GHOST, play.ghostStrong ? '1' : '0'); } catch (err) { }
      syncGhostUI();
      toast(play.ghostStrong ? '밑그림을 더 선명하게 보여 드려요.' : '밑그림을 은은하게 보여 드려요.');
    });
    $('#btnBackJoin').addEventListener('click', function () { location.href = buildUrl(App.room.id); });
    $('#btnCelClose').addEventListener('click', function () { var c = $('#celebrate'); if (c) c.classList.add('hide'); });
    window.addEventListener('resize', function () { if (App.route === 'play') refitPlay(); });
    window.addEventListener('orientationchange', function () { setTimeout(function () { if (App.route === 'play') refitPlay(); }, 140); });
  }

  /* ================================================================== PROJECTOR (빔 화면) */
  function buildProjectorDOM() {
    var wrap = $('#projRegions'); wrap.innerHTML = '';
    App.regionEls = {};
    App.regions.forEach(function (r) {
      var d = document.createElement('div'); d.className = 'region'; d.dataset.team = r.team;
      d.style.left = (r.x * 100) + '%'; d.style.top = (r.y * 100) + '%'; d.style.width = (r.w * 100) + '%'; d.style.height = (r.h * 100) + '%';
      var ghost = document.createElement('img'); ghost.className = 'ghost'; ghost.src = CFG.IMG; ghost.alt = ''; ghost.draggable = false; ghost.style.cssText = cropStyle(r);
      var art = document.createElement('img'); art.className = 'art'; art.src = CFG.IMG; art.alt = ''; art.draggable = false; art.style.cssText = cropStyle(r);
      var flash = document.createElement('div'); flash.className = 'flash';
      var badge = document.createElement('div'); badge.className = 'badge';
      badge.innerHTML = '<b>' + r.team + '조</b><span class="st">진행중 0/' + App.pieces + '</span>';
      d.appendChild(ghost); d.appendChild(art); d.appendChild(flash); d.appendChild(badge);
      wrap.appendChild(d);
      App.regionEls[r.team] = d;
    });
  }
  function fitCanvas() {
    var stage = $('#projStage'), canvas = $('#projCanvas');
    if (!stage || !canvas) return;
    var rect = stage.getBoundingClientRect();
    var padX = 26, padY = 8;
    var availW = Math.max(120, rect.width - padX * 2);
    var availH = Math.max(80, rect.height - padY * 2);
    var ratio = CFG.IMG_W / CFG.IMG_H;
    var w = availW, h = w / ratio;
    if (h > availH) { h = availH; w = h * ratio; }
    w = Math.max(120, Math.floor(w)); h = Math.round(w / ratio);
    canvas.style.width = w + 'px'; canvas.style.height = h + 'px';
    canvas.style.setProperty('--cw', w + 'px');
  }
  function initProjector() {
    document.title = '빔 화면 · 뭉크의 태양 (' + App.teams + '조) | 조이교육컨설팅';
    var hl = $('#projHostLink'); if (hl) hl.href = buildUrl(App.room.id, { mode: 'host' });
    var dots = $('#projDots'); dots.innerHTML = '';
    for (var t = 1; t <= App.teams; t++) { var i = document.createElement('i'); i.dataset.team = t; dots.appendChild(i); }
    buildProjectorDOM();
    var pm0 = $('#projMsg'); if (pm0) pm0.textContent = finaleMsg();
    App.allDone = false;
    updateHintControls();
    updateProjector();
    fitCanvas();
    $('#btnFullscreen').addEventListener('click', toggleFullscreen);
    var pjHint = $('#btnProjHint');
    if (pjHint) pjHint.addEventListener('click', function () { setAllowHint(!hintAllowed()); });
    document.addEventListener('fullscreenchange', function () { updateFsLabel(); setTimeout(fitCanvas, 80); setTimeout(fitCanvas, 300); });
    document.addEventListener('webkitfullscreenchange', function () { updateFsLabel(); setTimeout(fitCanvas, 80); });
    window.addEventListener('resize', fitCanvas);
    if (window.ResizeObserver) {
      try { App.ro = new ResizeObserver(function () { fitCanvas(); }); App.ro.observe($('#projStage')); } catch (e) { }
    }
    // 글꼴/이미지 로드 뒤 한 번 더 맞춤
    setTimeout(fitCanvas, 200); setTimeout(fitCanvas, 700);
  }
  function updateFsLabel() {
    var sp = $('#btnFullscreen span');
    if (!sp) return;
    sp.textContent = document.fullscreenElement ? '전체 화면 종료' : '빔 전체 화면';
  }
  function toggleFullscreen() {
    var el = $('#scr-projector');
    try {
      if (!document.fullscreenElement) {
        if (el.requestFullscreen) el.requestFullscreen({ navigationUI: 'hide' }).catch(function () { fsFail(); });
        else if (el.webkitRequestFullscreen) el.webkitRequestFullscreen();
        else fsFail();
      } else if (document.exitFullscreen) document.exitFullscreen();
    } catch (e) { fsFail(); }
  }
  function fsFail() { toast('전체 화면을 켜지 못했어요. 키보드 F11을 눌러 주세요.'); }

  function finaleMsg() {
    return App.teams + '조의 ' + App.teams + '×' + App.pieces + ' = ' + (App.teams * App.pieces) + '조각이 모여 하나의 태양이 되었습니다.';
  }
  function updateProjector() {
    if (!App.regionEls) return;
    var done = 0;
    for (var t = 1; t <= App.teams; t++) {
      var el = App.regionEls[t]; if (!el) continue;
      var s = App.states[t];
      var isDone = !!(s && s.completed);
      var solved = s ? s.solved : 0;
      if (isDone) done++;
      var was = el.classList.contains('done');
      el.classList.toggle('done', isDone);
      var stEl = el.querySelector('.st'); if (stEl) stEl.textContent = isDone ? '완료' : ('진행중 ' + solved + '/' + App.pieces);
      var dot = document.querySelector('#projDots i[data-team="' + t + '"]'); if (dot) dot.classList.toggle('done', isDone);
      if (isDone && !was) {
        el.classList.remove('just-done'); void el.offsetWidth; el.classList.add('just-done');
        (function (node) { clearTimeout(node._jt); node._jt = setTimeout(function () { node.classList.remove('just-done'); }, 2100); })(el);
      }
    }
    var canvas = $('#projCanvas');
    var allDone = (done === App.teams);
    var wasAll = canvas.classList.contains('all-done');
    var cnt = $('#projCount'); if (cnt) cnt.textContent = '완성 ' + done + ' / ' + App.teams + '조';
    canvas.classList.toggle('all-done', allDone);
    var scr = $('#scr-projector'); if (scr) scr.classList.toggle('all-done', allDone);
    if (allDone && !wasAll) {
      var msg = $('#projMsg'); if (msg) msg.textContent = finaleMsg();
      canvas.classList.remove('sweep'); void canvas.offsetWidth; canvas.classList.add('sweep');
      App.allDone = true;
      [40, 400, 900, 1300, 1800].forEach(function (ms) { setTimeout(fitCanvas, ms); });
    } else if (!allDone && wasAll) {
      canvas.classList.remove('sweep');
      App.allDone = false;
      [40, 400, 900].forEach(function (ms) { setTimeout(fitCanvas, ms); });
    }
  }

  /* ================================================================== boot / router */
  function boot() {
    setBoot(true, '불러오는 중…');
    if (!P.room) {
      show('home'); initHome(); setBoot(false); return;
    }
    loadRoom(P.room).then(function (info) {
      App.room = info; App.teams = info.teams;
      App.gridSize = (info.gridSize === 4 || info.gridSize === 6) ? info.gridSize : CFG.DEFAULT_GRID;
      App.pieces = piecesOf(App.gridSize);
      App.regions = regionsFor(info.teams);
      return refreshCards().then(function () { return null; }, function () { return null; });
    }).then(function () {
      setBoot(false);
      if (P.mode === 'projector') { show('projector'); initProjector(); }
      else if (P.mode === 'host') { show('host'); initHost(); }
      else if (P.team && parseInt(P.team, 10) >= 1 && parseInt(P.team, 10) <= App.teams) { show('play'); initPlay(); }
      else { show('join'); initJoin(); }
      startRealtime();
      startPolling();
      document.addEventListener('visibilitychange', function () { if (!document.hidden) refreshAll(); });
    }).catch(function (e) {
      console.warn(e);
      showError('방을 찾을 수 없어요', 'QR 코드나 링크가 만료되었거나 잘못되었어요. 강사에게 새 QR을 요청해 주세요.');
    });
  }

  window.addEventListener('load', boot);

  /* 테스트·디버깅용 공개 API (화면 동작에는 영향 없음) */
  window.SunPuzzle = {
    CFG: CFG, App: App, play: play,
    regionsFor: regionsFor, layoutName: layoutName, cropStyle: cropStyle,
    buildUrl: buildUrl, refreshCards: refreshCards, pushTeamState: pushTeamState,
    makePayload: makePayload, identity: identity, shuffled: shuffled,
    piecesOf: piecesOf, normalizeGrid: normalizeGrid, loadRoom: loadRoom, createRoom: createRoom,
    hintAllowed: hintAllowed, setAllowHint: setAllowHint, setHintView: setHintView,
    jigsawEdgeTables: jigsawEdgeTables, pieceEdgesFor: pieceEdgesFor, pieceShapePath: pieceShapePath,
    placePiece: placePiece, renderBoard: renderBoard, renderTray: renderTray, layoutBoard: layoutBoard,
    refitPlay: refitPlay, boardMetrics: boardMetrics, buildPieceSVG: buildPieceSVG, nearestSlot: nearestSlot,
    syncGhostUI: syncGhostUI, loadPlayLocal: loadPlayLocal
  };
})();
