/* ==========================================================================
   히든워드 · 한국어 단어 유사도 엔진 (sim.js)
   40,000개 한국어 단어 × 64차원 int8 임베딩 (fastText wiki.ko → 평균중심화 →
   고정 랜덤투영 → int8 양자화) 을 내려받아 코사인 유사도를 0~100% 로 보정한다.
   - 사전에 있는 단어끼리  : 임베딩 코사인 → 보정 곡선
   - 한 단어가 다른 단어를 포함 : 최소 82~95% (예: 나무 / 소나무)
   - 사전에 없는 단어       : 자모 2-gram Dice 유사도로 대체
   ========================================================================== */
(function (global) {
  'use strict';

  var DIMS = 64;
  var ANCHORS = [
    [0.00, 0], [0.10, 9], [0.20, 21], [0.30, 36], [0.40, 52], [0.50, 66],
    [0.60, 78], [0.70, 87], [0.80, 93], [0.90, 97], [1.00, 100]
  ];

  var S = {
    ready: false,
    loading: null,
    error: null,
    words: null,
    index: null,
    data: null,      // Int8Array
    scale: null,     // Float32Array
    count: 0,
    norms: null      // Float32Array cache
  };

  function percentFromCos(c) {
    if (c == null || isNaN(c)) return null;
    if (c <= ANCHORS[0][0]) return ANCHORS[0][1];
    for (var i = 1; i < ANCHORS.length; i++) {
      var x0 = ANCHORS[i - 1][0], y0 = ANCHORS[i - 1][1];
      var x1 = ANCHORS[i][0], y1 = ANCHORS[i][1];
      if (c <= x1) return y0 + (c - x0) * (y1 - y0) / (x1 - x0);
    }
    return 100;
  }

  /* ---------- 정규화 ---------- */
  function normalize(s) {
    return (s || '')
      .toLowerCase()
      .replace(/\s+/g, '')
      .replace(/[^0-9a-z가-힣]/g, '');
  }

  /* ---------- 자모 분해 (한글 음절 → 초성/중성/종성) ---------- */
  var CHO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
  var JUNG = 'ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ';
  var JONG = ' ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ';

  function toJamo(str) {
    var out = '';
    for (var i = 0; i < str.length; i++) {
      var code = str.charCodeAt(i);
      if (code >= 0xAC00 && code <= 0xD7A3) {
        var n = code - 0xAC00;
        var cho = Math.floor(n / 588);
        var jung = Math.floor((n % 588) / 28);
        var jong = n % 28;
        out += CHO.charAt(cho) + JUNG.charAt(jung) + (jong ? JONG.charAt(jong) : '');
      } else {
        out += str.charAt(i);
      }
    }
    return out;
  }

  function bigrams(str) {
    var s = toJamo(str), m = {};
    for (var i = 0; i < s.length - 1; i++) {
      var g = s.substr(i, 2);
      m[g] = (m[g] || 0) + 1;
    }
    return m;
  }

  function diceScore(a, b) {
    if (!a || !b) return 0;
    var A = bigrams(a), B = bigrams(b);
    var total = 0, common = 0, k;
    for (k in A) total += A[k];
    for (k in B) total += B[k];
    for (k in A) if (B[k]) common += Math.min(A[k], B[k]);
    return total ? (2 * common / total) : 0;
  }

  /* 자모 유사도 → % (사전에 없는 단어용, 최대 72%) */
  function charPercent(a, b) {
    var d = diceScore(a, b);
    return Math.min(72, 76 * Math.pow(d, 1.15));
  }

  /* 한 단어가 다른 단어를 포함 (예: 나무 / 소나무) */
  function containmentPercent(a, b) {
    if (a.length < 2 || b.length < 2) return null;
    var shortW = a.length <= b.length ? a : b;
    var longW = a.length <= b.length ? b : a;
    if (longW.indexOf(shortW) < 0) return null;
    if (shortW.length < 2) return null;
    return Math.min(96, 82 + 13 * (shortW.length / longW.length));
  }

  /* ---------- 벡터 ---------- */
  function normOf(i) {
    var n = S.norms[i];
    if (n !== 0) return n;
    var base = i * DIMS, sum = 0, v;
    for (var d = 0; d < DIMS; d++) {
      v = S.data[base + d] * S.scale[d];
      sum += v * v;
    }
    n = Math.sqrt(sum) || 1e-9;
    S.norms[i] = n;
    return n;
  }

  function cosineOf(i, j) {
    var bi = i * DIMS, bj = j * DIMS, dot = 0, v;
    for (var d = 0; d < DIMS; d++) {
      v = S.data[bi + d] * S.data[bj + d] * S.scale[d] * S.scale[d];
      dot += v;
    }
    return dot / (normOf(i) * normOf(j));
  }

  function lookup(word) {
    if (!S.index) return -1;
    var i = S.index[word];
    return (i === undefined) ? -1 : i;
  }

  /* 공개 API ------------------------------------------------------------- */
  function load() {
    if (S.ready) return Promise.resolve(true);
    if (S.loading) return S.loading;
    S.loading = Promise.all([
      fetch('vocab.txt', { cache: 'force-cache' }).then(function (r) {
        if (!r.ok) throw new Error('vocab ' + r.status);
        return r.text();
      }),
      fetch('vecs.bin', { cache: 'force-cache' }).then(function (r) {
        if (!r.ok) throw new Error('vecs ' + r.status);
        return r.arrayBuffer();
      })
    ]).then(function (res) {
      var lines = res[0].split('\n');
      var words = [], index = {}, data = new Int8Array(res[1]);
      for (var i = 0; i < lines.length; i++) {
        var w = lines[i].trim();
        if (!w) continue;
        words.push(w);
        index[w] = words.length - 1;
      }
      if (words.length !== data.length / DIMS) {
        throw new Error('vocab/vector mismatch ' + words.length + ' vs ' + (data.length / DIMS));
      }
      /* 차원별 양자화 스케일: 빌드 시 vecs.bin 앞 64바이트에 Float32로 저장 */
      S.words = words;
      S.index = index;
      S.count = words.length;
      S.data = data;
      S.scale = S.scaleArray;
      S.norms = new Float32Array(S.count);
      S.ready = true;
      return true;
    }).catch(function (e) {
      S.error = e;
      S.loading = null;
      throw e;
    });
  }

  /* 스케일은 meta.json 에서 받아온다 (vecs.bin 바이트 수를 그대로 유지) */
  function loadScale() {
    return fetch('meta.json', { cache: 'force-cache' }).then(function (r) {
      if (!r.ok) throw new Error('meta ' + r.status);
      return r.json();
    }).then(function (m) {
      S.scaleArray = Float32Array.from(m.scale);
      S.dims = m.dims || DIMS;
      return true;
    });
  }

  function ready() { return S.ready; }
  function status() {
    return { ready: S.ready, loading: !!S.loading, error: S.error ? String(S.error.message || S.error) : null, count: S.count };
  }

  /* 사전에 있는 단어인지 */
  function has(word) { return lookup(normalize(word)) >= 0; }

  /* 핵심: 유사도 (%) */
  function similarity(a, b) {
    var na = normalize(a), nb = normalize(b);
    if (!na || !nb) return { pct: 0, method: 'none', cos: null };
    if (na === nb) return { pct: 100, method: 'exact', cos: 1 };

    var ia = lookup(na), ib = lookup(nb);
    var cos = (ia >= 0 && ib >= 0) ? cosineOf(ia, ib) : null;
    var pct = (cos != null) ? percentFromCos(cos) : null;
    var method = (cos != null) ? 'emb' : 'char';

    var cont = containmentPercent(na, nb);
    if (cont != null) {
      if (pct == null || cont > pct) { pct = cont; method = (cos != null) ? 'emb+contain' : 'contain'; }
    } else if (pct == null) {
      pct = charPercent(na, nb);
    }

    if (pct == null) pct = 0;
    pct = Math.max(0, Math.min(99.9, pct));
    return { pct: Math.round(pct * 10) / 10, method: method, cos: cos };
  }

  var API = {
    load: function () { return loadScale().then(load); },
    ready: ready,
    status: status,
    has: has,
    normalize: normalize,
    similarity: similarity,
    percentFromCos: percentFromCos,
    dims: DIMS
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  global.HWSim = API;
})(typeof window !== 'undefined' ? window : globalThis);
