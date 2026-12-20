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
  var STORE = { RECENT: 'sunpuzzle:recent:v1', LOCK: 'sunpuzzle:lock:v1' };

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
    team: 0, region: null, order: [], startedAt: 0, completed: false, elapsedSec: 0, solved: 0,
    sel: null, lock: true, hint: false, drag: null, timer: null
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

  /* ================================================================== PLAY (16조각 4×4 / 36조각 6×6 퍼즐) */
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
  function isPerm(a, n) {
    n = n || totalPieces();
    if (!Array.isArray(a) || a.length !== n) return false;
    var seen = {};
    for (var i = 0; i < a.length; i++) { var v = a[i]; if (!Number.isInteger(v) || v < 0 || v >= n || seen[v]) return false; seen[v] = true; }
    return true;
  }
  function playKey() { return 'sunpuzzle:v2:' + App.room.id + ':g' + App.gridSize + ':t' + play.team; }
  function legacyPlayKey() { return 'sunpuzzle:v1:' + App.room.id + ':t' + play.team; }
  function savePlayLocal() {
    try { localStorage.setItem(playKey(), JSON.stringify({ order: play.order, startedAt: play.startedAt, completed: play.completed, elapsedSec: play.elapsedSec })); } catch (e) { }
  }
  function loadPlayLocal() {
    try {
      var v = localStorage.getItem(playKey());
      // 업데이트 전 36조각 방 참여자가 저장해 둔 진행은 예전 키에서 이어 받는다
      if (!v && App.gridSize === 6) v = localStorage.getItem(legacyPlayKey());
      return v ? JSON.parse(v) : null;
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
    var ar = (region.w * CFG.IMG_W) / (region.h * CFG.IMG_H);
    var board = $('#board');
    board.style.setProperty('--ar', ar.toFixed(6));
    board.setAttribute('aria-label', App.gridSize + '×' + App.gridSize + ' 퍼즐판');
    buildBoardDOM(board, region);

    var lp = null; try { lp = localStorage.getItem(STORE.LOCK); } catch (e) { }
    play.lock = (lp === null) ? true : lp === '1';
    $('#chkLock').checked = play.lock;

    var saved = loadPlayLocal();
    if (saved && isPerm(saved.order, App.pieces)) {
      play.order = saved.order.slice();
      play.startedAt = Number(saved.startedAt) || Date.now();
      play.completed = !!saved.completed;
      play.elapsedSec = Number(saved.elapsedSec) || 0;
    } else {
      play.order = shuffled(App.pieces);
      play.startedAt = Date.now();
      play.completed = false; play.elapsedSec = 0;
    }
    play.sel = null; play.hint = false; play.hintView = 'region';

    var s = App.states[play.team];
    if (s && s.completed && !play.completed) {
      play.order = identity(App.pieces); play.completed = true; play.elapsedSec = s.elapsedSec || play.elapsedSec || 1;
      savePlayLocal();
    }

    bindPlayHandlers();
    syncPlayHintUI();
    renderBoard();
    updatePlayTimer();
    clearInterval(play.timer);
    play.timer = setInterval(function () { if (!play.completed) updatePlayTimer(); }, 500);

    if (play.completed) {
      showCelebrate();
      if (!s || !s.completed) pushTeamState(play.team, makePayload(play.team, App.pieces, true, play.elapsedSec));
    } else if (s && s.solved > 0 && !saved) {
      toast('다른 기기에서 ' + s.solved + '/' + App.pieces + '까지 맞춰 두었어요. 이 화면에서 이어서 맞춰 주세요.');
    }
  }

  var SVG_NS = 'http://www.w3.org/2000/svg';
  function buildBoardDOM(board, region) {
    board.innerHTML = '';
    var grid = document.createElement('div'); grid.className = 'boardgrid';
    for (var i = 0; i < App.pieces; i++) {
      var el = document.createElement('div'); el.className = 'piece'; el.dataset.slot = i;
      var svg = document.createElementNS(SVG_NS, 'svg');
      svg.setAttribute('class', 'psvg');
      svg.setAttribute('preserveAspectRatio', 'none');
      svg.setAttribute('aria-hidden', 'true');
      svg.setAttribute('focusable', 'false');
      var defs = document.createElementNS(SVG_NS, 'defs');
      var cp = document.createElementNS(SVG_NS, 'clipPath');
      cp.setAttribute('id', 'sunclip-' + i);
      cp.setAttribute('clipPathUnits', 'userSpaceOnUse');
      var cpath = document.createElementNS(SVG_NS, 'path'); cpath.setAttribute('class', 'clip-path');
      cp.appendChild(cpath); defs.appendChild(cp); svg.appendChild(defs);
      var base = document.createElementNS(SVG_NS, 'path');
      base.setAttribute('class', 'base'); base.setAttribute('fill', '#1b1209'); base.setAttribute('pointer-events', 'none');
      svg.appendChild(base);
      /* 조각 그림은 클립 그룹 안에 넣는다. 원화 가장자리 조각이 가장자리 밖 탭을 가진 칸에 놓이면
         그림이 없는 탭 부분이 생기므로, 원화 경계를 축으로 거울 반사한 그림(pmx/pmy)으로 그 부분을 채운다. */
      var clipG = document.createElementNS(SVG_NS, 'g');
      clipG.setAttribute('class', 'pclip');
      clipG.setAttribute('clip-path', 'url(#sunclip-' + i + ')');
      var addImg = function (parent, cls) {
        var im = document.createElementNS(SVG_NS, 'image');
        im.setAttribute('class', cls);
        im.setAttribute('href', CFG.IMG);
        im.setAttribute('preserveAspectRatio', 'none');
        im.setAttribute('pointer-events', 'none');
        parent.appendChild(im);
        return im;
      };
      addImg(clipG, 'pimg');
      var mxG = document.createElementNS(SVG_NS, 'g'); mxG.setAttribute('class', 'pmir pmx'); mxG.style.display = 'none';
      addImg(mxG, 'pimg'); clipG.appendChild(mxG);
      var myG = document.createElementNS(SVG_NS, 'g'); myG.setAttribute('class', 'pmir pmy'); myG.style.display = 'none';
      addImg(myG, 'pimg'); clipG.appendChild(myG);
      svg.appendChild(clipG);
      var outline = document.createElementNS(SVG_NS, 'path');
      outline.setAttribute('class', 'outline'); outline.setAttribute('pointer-events', 'none');
      svg.appendChild(outline);
      var hit = document.createElementNS(SVG_NS, 'path');
      hit.setAttribute('class', 'hit'); hit.setAttribute('pointer-events', 'all');
      svg.appendChild(hit);
      el.appendChild(svg);
      grid.appendChild(el);
    }
    board.appendChild(grid);
    var compWrap = document.createElement('div'); compWrap.className = 'completewrap';
    var comp = document.createElement('img');
    comp.id = 'completeImg'; comp.className = 'completeimg';
    comp.src = CFG.IMG; comp.alt = ''; comp.draggable = false;
    comp.style.cssText = cropStyle(region);
    compWrap.appendChild(comp); board.appendChild(compWrap);
    App.pieceEls = $$('.piece', grid);
    App.boardGrid = grid;
  }

  function renderBoard() {
    var els = App.pieceEls; if (!els) return;
    var region = play.region; if (!region) return;
    var board = $('#board'); if (!board) return;
    // clientWidth/Height 는 정수로 반올림돼 칸 경계가 최대 0.5px씩 어긋난다 → 소수점 그대로의 실제 크기를 쓴다
    var brect = board.getBoundingClientRect();
    var bw = brect.width || board.clientWidth, bh = brect.height || board.clientHeight;
    if (!bw || !bh) return;
    var solved = 0;
    var G = App.gridSize || CFG.GRID, total = totalPieces();
    var cellW = bw / G, cellH = bh / G;
    var pad = Math.ceil(0.30 * Math.min(cellW, cellH) + 2);
    var boxW = cellW + pad * 2, boxH = cellH + pad * 2;
    var tables = getJigsawTables(G);
    // 전체 그림을 이 조 구역 크기에 맞춰 확대한 픽셀 크기
    var imgW = bw / region.w, imgH = bh / region.h;
    for (var i = 0; i < total; i++) {
      var el = els[i], pid = play.order[i];
      var slotR = Math.floor(i / G), slotC = i % G;
      el.style.left = (slotC * cellW) + 'px';
      el.style.top = (slotR * cellH) + 'px';
      el.style.width = cellW + 'px';
      el.style.height = cellH + 'px';
      var svg = el.firstElementChild;
      if (svg) {
        svg.setAttribute('viewBox', (-pad) + ' ' + (-pad) + ' ' + f2(boxW) + ' ' + f2(boxH));
        svg.style.left = (-pad) + 'px'; svg.style.top = (-pad) + 'px';
        svg.style.width = f2(boxW) + 'px'; svg.style.height = f2(boxH) + 'px';
        // 조각 모양(탭·오목)은 조각이 놓인 '칸'을 따른다 → 제자리에 있든 아니든 판이 빈틈없이 맞물린다
        var edges = pieceEdgesFor(i, G, tables);
        var d = pieceShapePath(cellW, cellH, edges);
        ['clip-path', 'base', 'outline', 'hit'].forEach(function (cls) {
          var p = svg.querySelector('.' + cls); if (p) p.setAttribute('d', d);
        });
        var pr = Math.floor(pid / G), pc = pid % G;
        var ix = -(region.x * imgW + pc * cellW), iy = -(region.y * imgH + pr * cellH);
        var imgs = svg.querySelectorAll('.pimg');
        for (var k = 0; k < imgs.length; k++) {
          imgs[k].setAttribute('x', String(f2(ix)));
          imgs[k].setAttribute('y', String(f2(iy)));
          imgs[k].setAttribute('width', String(f2(imgW)));
          imgs[k].setAttribute('height', String(f2(imgH)));
        }
        // 원화 가장자리 조각이 그 가장자리 밖으로 탭이 튀어나온 칸에 놓인 경우: 원화 경계를 축으로 거울 반사해 채운다
        var mxG = svg.querySelector('.pmx'), myG = svg.querySelector('.pmy');
        if (mxG) {
          var needX = false, mxT = 0;
          if (edges.left > 0 && pc === 0) { needX = true; mxT = 2 * ix; }
          else if (edges.right > 0 && pc === G - 1) { needX = true; mxT = 2 * (ix + imgW); }
          mxG.setAttribute('transform', 'matrix(-1 0 0 1 ' + f2(mxT) + ' 0)');
          mxG.style.display = needX ? '' : 'none';
        }
        if (myG) {
          var needY = false, myT = 0;
          if (edges.top > 0 && pr === 0) { needY = true; myT = 2 * iy; }
          else if (edges.bottom > 0 && pr === G - 1) { needY = true; myT = 2 * (iy + imgH); }
          myG.setAttribute('transform', 'matrix(1 0 0 -1 0 ' + f2(myT) + ')');
          myG.style.display = needY ? '' : 'none';
        }
      }
      var ok = (pid === i); if (ok) solved++;
      el.classList.toggle('correct', ok);
      el.classList.toggle('locked', ok && play.lock);
      el.classList.toggle('sel', play.sel === i);
    }
    play.solved = solved;
    var ps = $('#playSolved'); if (ps) ps.textContent = solved;
    var pb = $('#playBar'); if (pb) pb.style.width = (solved / total * 100) + '%';
    board.classList.toggle('is-complete', !!play.completed || solved === total);
  }
  function renderSelOnly() {
    var els = App.pieceEls; if (!els) return;
    for (var i = 0; i < els.length; i++) els[i].classList.toggle('sel', play.sel === i);
  }
  function isLockedSlot(slot) { return play.lock && play.order[slot] === slot; }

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

  function swapSlots(a, b) {
    if (a === b) return;
    var t = play.order[a]; play.order[a] = play.order[b]; play.order[b] = t;
    var els = App.pieceEls;
    [a, b].forEach(function (slot) {
      var el = els[slot]; if (!el) return;
      el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop');
      setTimeout(function () { el.classList.remove('pop'); }, 330);
    });
    renderBoard();
    savePlayLocal();
    if (play.solved === totalPieces() && !play.completed) { completeLocal(); return; }
    queueProgress(false);
  }

  function completeLocal() {
    play.completed = true;
    play.elapsedSec = Math.max(1, Math.floor((Date.now() - play.startedAt) / 1000));
    savePlayLocal();
    renderBoard();
    showCelebrate();
    lastSent = Date.now();
    pushTeamState(play.team, makePayload(play.team, App.pieces, true, play.elapsedSec));
  }

  function resetBoardFresh() {
    play.order = shuffled(App.pieces); play.startedAt = Date.now(); play.completed = false; play.elapsedSec = 0; play.sel = null;
    var cel = $('#celebrate'); if (cel) cel.classList.add('hide');
    savePlayLocal(); renderBoard(); updatePlayTimer();
  }

  function syncPlayFromServer() {
    if (App.route !== 'play' || !App.room) return;
    var s = App.states[play.team]; if (!s) return;
    if (s.completed && !play.completed) {
      play.order = identity(App.pieces); play.completed = true; play.elapsedSec = s.elapsedSec || Math.max(1, elapsedSec());
      savePlayLocal(); renderBoard(); updatePlayTimer(); showCelebrate();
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
    board.addEventListener('pointerdown', onBoardPointerDown);
    board.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    window.addEventListener('pointermove', onBoardPointerMove, { passive: false });
    window.addEventListener('pointerup', onBoardPointerUp);
    window.addEventListener('pointercancel', onBoardPointerCancel);
    $('#btnHint').addEventListener('click', function () {
      if (!hintAllowed()) { toast('강사가 허용하면 원본 힌트를 볼 수 있어요.'); return; }
      if (play.hint) closeHintModal(); else openHintModal();
    });
    var hc = $('#btnHintClose'); if (hc) hc.addEventListener('click', closeHintModal);
    var hb = $('#hintBackdrop'); if (hb) hb.addEventListener('click', closeHintModal);
    var hr = $('#btnHintRegion'); if (hr) hr.addEventListener('click', function () { setHintView('region'); });
    var hf = $('#btnHintFull'); if (hf) hf.addEventListener('click', function () { setHintView('full'); });
    window.addEventListener('keydown', function (e) { if (e.key === 'Escape' && play.hint) closeHintModal(); });
    $('#chkLock').addEventListener('change', function (e) {
      play.lock = !!e.target.checked;
      try { localStorage.setItem(STORE.LOCK, play.lock ? '1' : '0'); } catch (err) { }
      renderBoard();
    });
    $('#btnBackJoin').addEventListener('click', function () { location.href = buildUrl(App.room.id); });
    $('#btnCelClose').addEventListener('click', function () { var c = $('#celebrate'); if (c) c.classList.add('hide'); });
    window.addEventListener('resize', function () { if (App.route === 'play') renderBoard(); });
    window.addEventListener('orientationchange', function () { setTimeout(function () { if (App.route === 'play') renderBoard(); }, 120); });
  }

  function pieceSlotFromTarget(target) {
    if (!target || !target.closest) return null;
    var el = target.closest('.piece');
    if (!el || el.dataset.slot === undefined) return null;
    if (App.pieceEls && App.pieceEls.indexOf(el) < 0) return null;
    return el;
  }
  function onBoardPointerDown(e) {
    if (App.route !== 'play' || play.completed) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    var el = pieceSlotFromTarget(e.target);
    if (!el) return;
    play.drag = { slot: parseInt(el.dataset.slot, 10), el: el, x: e.clientX, y: e.clientY, moved: false, pid: e.pointerId, target: null, ghost: null };
  }
  function onBoardPointerMove(e) {
    var d = play.drag; if (!d || e.pointerId !== d.pid) return;
    var dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (!d.moved) {
      if (Math.sqrt(dx * dx + dy * dy) < 8) return;
      if (isLockedSlot(d.slot)) { play.drag = null; toast('이미 제자리에 맞은 조각이라 잠겨 있어요.'); return; }
      d.moved = true;
      d.el.classList.add('dragging');
      var rect = d.el.getBoundingClientRect();
      var g = d.el.cloneNode(true);
      g.removeAttribute('data-slot'); g.removeAttribute('id');
      g.className = 'piece drag-ghost';
      g.style.width = rect.width + 'px'; g.style.height = rect.height + 'px';
      g.style.left = e.clientX + 'px'; g.style.top = e.clientY + 'px';
      document.body.appendChild(g); d.ghost = g;
      if (play.sel !== null) { play.sel = null; renderSelOnly(); }
    }
    if (e.cancelable) e.preventDefault();
    if (d.ghost) { d.ghost.style.left = e.clientX + 'px'; d.ghost.style.top = e.clientY + 'px'; }
    var under = document.elementFromPoint(e.clientX, e.clientY);
    var tel = pieceSlotFromTarget(under);
    var tslot = (tel && tel !== d.el) ? parseInt(tel.dataset.slot, 10) : null;
    if (tslot !== d.target) {
      if (d.target !== null && App.pieceEls[d.target]) App.pieceEls[d.target].classList.remove('droptarget');
      d.target = tslot;
      if (d.target !== null && App.pieceEls[d.target]) App.pieceEls[d.target].classList.add('droptarget');
    }
  }
  function endDragCleanup(d) {
    if (d.ghost && d.ghost.parentNode) d.ghost.parentNode.removeChild(d.ghost);
    if (d.el) d.el.classList.remove('dragging');
    if (d.target !== null && App.pieceEls && App.pieceEls[d.target]) App.pieceEls[d.target].classList.remove('droptarget');
  }
  function onBoardPointerUp(e) {
    var d = play.drag; if (!d || e.pointerId !== d.pid) return;
    play.drag = null;
    endDragCleanup(d);
    if (d.moved) {
      if (d.target !== null && d.target !== d.slot) {
        if (isLockedSlot(d.target)) toast('그 자리는 이미 맞은 조각이라 잠겨 있어요.');
        else { play.sel = null; renderSelOnly(); swapSlots(d.slot, d.target); }
      }
      return;
    }
    handleTap(d.slot);
  }
  function onBoardPointerCancel(e) {
    var d = play.drag; if (!d || (e && e.pointerId !== undefined && e.pointerId !== d.pid)) return;
    play.drag = null; endDragCleanup(d);
  }
  function handleTap(slot) {
    if (isLockedSlot(slot)) { toast('이미 제자리에 맞은 조각이에요 — 다른 조각을 옮겨 보세요.'); return; }
    if (play.sel === null) { play.sel = slot; renderSelOnly(); return; }
    if (play.sel === slot) { play.sel = null; renderSelOnly(); return; }
    var a = play.sel; play.sel = null;
    swapSlots(a, slot);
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
    jigsawEdgeTables: jigsawEdgeTables, pieceEdgesFor: pieceEdgesFor, pieceShapePath: pieceShapePath
  };
})();
