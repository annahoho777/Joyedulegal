// ============================================================================
// 히든워드 · AI 단어 유사도 Edge Function (hidden-word-sim) — v5 채점 엔진
// 정답 단어(wordA)와 힌트 단어(wordB)의 의미 유사도를 Gemini에게 평가받아
// { pct, score, valid, reason, method: "ai" } 로 돌려준다.
// 로그인 없이 호출 가능(verify_jwt=false).
// 환경 변수(secrets): GEMINI_API_KEY (필수), GEMINI_MODELS (선택)
//
// v5 업그레이드(2026-12-22): hidden-word-solo 와 같은 품질 기준의 프롬프트
// (동음이의어·다의어 한자/영어 뜻 senses 먼저 → 뜻별 독립 채점 → 최고 점수 채택,
// 직접 연관어 95점 이상 너그러운 채점, 보정 예시 전체, temperature 0, 정답 비노출
// reason, 고유명사 반려)를 사용한다.
// 하위 호환: 기존 /hidden-word/ 클라이언트가 기대하는 pct·method·model·cached 를
// 그대로 돌려주고, score(=pct)·valid·invalidReason·reason 을 함께 돌려준다.
// nounOnly 는 클라이언트가 명시적으로 true 를 보낼 때만 적용한다. 기본값(false/
// 생략)에서는 영어·한자어 동의어(예: 태양↔sun, 가옥↔집)를 그대로 채점한다.
// ============================================================================

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Max-Age': '86400',
};

const MODELS: string[] = (
  Deno.env.get('GEMINI_MODELS') || 'gemini-3.5-flash-lite,gemini-3.1-flash-lite'
)
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

const API_KEY = Deno.env.get('GEMINI_API_KEY') || '';
const ENGINE_VERSION = 'v5';
const CACHE_MAX = 800;
const CACHE_TTL_MS = 12 * 60 * 60 * 1000; // 12시간
const MAX_CONCURRENT = 4;
const IP_LIMIT_PER_MIN = 120;
const MODEL_TIMEOUT_MS = 18000;
const MAX_WORD_CHARS = 40;
const MAX_BODY_CHARS = 2000;

type SimOk = { valid: true; pct: number; score: number; reason: string };
type SimBad = { valid: false; invalidReason: string };
type SimResult = SimOk | SimBad;

type CacheEntry = { r: SimResult; at: number };
const cache = new Map<string, CacheEntry>();
const inflight = new Map<string, Promise<{ r: SimResult; model: string }>>();
const ipHits = new Map<string, number[]>();

let active = 0;
const waiters: Array<() => void> = [];
async function acquire(): Promise<void> {
  if (active < MAX_CONCURRENT) {
    active++;
    return;
  }
  await new Promise<void>((resolve) => waiters.push(resolve));
  active++;
}
function release(): void {
  active--;
  const next = waiters.shift();
  if (next) next();
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function cleanWord(input: unknown): string {
  return String(input == null ? '' : input)
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_WORD_CHARS);
}

/** 대소문자·띄어쓰기·문장부호 차이만 무시하고 같은 단어인지 비교하기 위한 정규화 */
function normalize(s: string): string {
  return s
    .normalize('NFC')
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/[^0-9a-z\uac00-\ud7a3\u4e00-\u9fff\u3040-\u30ff]/g, '');
}

function ipAllowed(ip: string): boolean {
  const now = Date.now();
  const arr = (ipHits.get(ip) || []).filter((t) => now - t < 60000);
  if (arr.length >= IP_LIMIT_PER_MIN) {
    ipHits.set(ip, arr);
    return false;
  }
  arr.push(now);
  ipHits.set(ip, arr);
  if (ipHits.size > 3000) {
    // 오래된 항목 정리
    for (const [k, v] of ipHits) {
      if (!v.length || now - v[v.length - 1] > 60000) ipHits.delete(k);
      if (ipHits.size <= 1500) break;
    }
  }
  return true;
}

function setCache(key: string, r: SimResult): void {
  if (cache.size >= CACHE_MAX) {
    const first = cache.keys().next().value;
    if (first !== undefined) cache.delete(first);
  }
  cache.set(key, { r, at: Date.now() });
}

class GeminiError extends Error {
  status: number;
  retryable: boolean;
  constructor(message: string, status: number, retryable = false) {
    super(message);
    this.status = status;
    this.retryable = retryable;
  }
}

/** hidden-word-solo(v5) 프롬프트 그대로. nounOnly 는 명시적으로 요청할 때만 붙는다. */
function buildPrompt(answer: string, word: string, nounOnly: boolean): string {
  return `너는 한국어 단어 게임 '히든 워드'의 공정한 채점관이다.
정답 단어: ${JSON.stringify(answer)}
힌트 단어: ${JSON.stringify(word)}

채점 순서:
1단계. 표준국어대사전 기준으로 정답 단어의 뜻을 동음이의어와 다의어까지 빠짐없이 떠올려 senses에 적는다. 한자어라면 한자가 다른 동음이의어를 각각 따로 적고(예: 대기 → 大氣 / 待機), 뜻마다 한자와 영어 뜻을 함께 적는다(예: "大氣: 지구를 둘러싼 공기층, atmosphere", "待機: 때나 차례를 기다림, waiting·standby"). 흔한 뜻, 덜 흔한 뜻, 합성어·관용 표현 속 쓰임(예: 대기열, 대기권)까지 모두 포함한다.
한자와 영어 뜻은 의미를 판단하는 데 쓴다. 힌트가 그 뜻의 영어를 한글로 적은 외래어(예: 스탠바이, 에어)이거나 같은 한자를 나눠 쓰는 말이어도 그 뜻과 가깝게 본다.
2단계. 힌트를 각 뜻과 하나씩 따로 비교한다. 이때 그 뜻이 정답의 유일한 뜻이라고 가정하고 점수를 매긴다. 대표 뜻이 아니라는 이유로, 또는 뜻이 여러 개라는 이유로 점수를 절대 깎지 않는다.
3단계. 뜻별 점수 중 가장 높은 점수를 score로 한다.

함께 볼 것: ① 뜻이 얼마나 겹치는가 ② 같은 상황에서 얼마나 자주 함께 쓰이는가 ③ 두 단어가 서로 어떤 관계인가(동의어, 상하위어, 부분과 전체, 쓰임새, 속성, 원인과 결과, 합성어의 일부 등)
이것은 연상 게임이다. 아주 너그럽게 채점한다.
핵심 규칙: 힌트가 정답의 어느 한 뜻의 '직접 연관어'(듣자마자 그 뜻이 곧바로 떠오르는 말: 그 뜻의 대표적인 활동, 부분, 재료, 속성, 짝이 되는 말)이면, 동의어가 아니어도 반드시 95점 이상을 준다. 애매하면 높은 쪽 점수를 고른다. 관련 없는 말만 낮게 준다.
점수 구간:
- 95~99: 그 뜻의 동의어, 직접 대응하는 말(영어 대응어를 한글로 적은 외래어 포함), 또는 그 뜻의 직접 연관어(예: 배 → 항해, 돛, 과즙, 뱃살)
- 85~94: 그 뜻과 강하게 연관됨(종류, 쓰임새, 부분, 속성, 함께 떠오르는 장면)
- 60~84: 분명히 관련은 있지만 한 단계 떨어짐
- 30~59: 느슨하게, 간접적으로 관련됨
- 10~29: 거의 관련 없음
- 0~9: 어느 뜻과도 관련 없음
정답과 철자가 완전히 같을 때만 100을 준다.

보정 예시(정답 → 힌트: 점수). 이 감각에 맞춰 채점할 것:
- 배 → 선박 99, 보트 98, 항해 96, 돛 96, 선원 95, 여객선 98, 복부 98, 뱃살 96, 배꼽 95, 배탈 95, 갑절 98, 곱절 98, 과즙 95, 과일 92, 바다 92, 항구 93, 노 93, 교통 90, 단맛 88, 사과 88, 수단 86, 복통 92, 임신 86, 디저트 78, 자전거 45, 연필 5
- 대기 → 대기권 99, 기다림 98, 스탠바이 98, 대기열 99, 공기 97, 줄서기 96, 차례 92, 열 92, 순번 92, 기상 92, 오존 92, 미세먼지 92, 오염 90, 하늘 90, 우주 84, 예약 80, 정체 76, 바다 35, 자동차 12
- 눈 → 눈동자 99, 시력 96, 눈사람 97, 폭설 97, 눈물 95, 안경 92, 겨울 92, 눈금 95, 새싹 86, 얼굴 78, 책상 5
- 다리 → 교량 99, 무릎 95, 허벅지 95, 징검다리 96, 강 88, 걷기 88, 의자 78, 구름 8
- 밤 → 야간 99, 밤송이 97, 군밤 96, 낮 92, 별 90, 도토리 86, 가을 80, 연필 5
- 차 → 자동차 99, 녹차 98, 운전 95, 찻잔 95, 격차 96, 바퀴 90, 커피 88, 도로 88
- 말 → 언어 97, 망아지 96, 승마 96, 대화 95, 경마 96, 속담 90, 거짓 88, 월말 90, 장기 86
- 병 → 질병 99, 유리병 98, 환자 95, 의사 92, 감기 92, 뚜껑 92, 병원 95, 와인 90, 약 92, 술 90

힌트 단어가 고유명사(사람 이름, 지명, 상호, 상표, 작품 제목 등)이면 채점하지 말고 valid를 false로, invalidReason을 "고유명사는 쓸 수 없어요"로 한다.${nounOnly ? '\n힌트 단어가 한글 일반 명사가 아니면(동사, 형용사, 부사, 문장, 로마자 같은 외국 문자 등. 한글로 적은 외래어 명사는 허용) valid를 false로, invalidReason을 "한글 명사만 쓸 수 있어요"로 한다.' : ''}
reason은 25자 이내 한국어 한 문장. 정답 단어와 그 동의어, 어떤 뜻으로 연결됐는지, 정답을 짐작하게 하는 직접 단서를 절대 쓰지 말고, 가까운 정도만 말할 것(예: "아주 가까운 말이에요", "연결 고리가 약해요").
JSON만 출력, senses를 가장 먼저 쓸 것: {"senses": ["한자: 뜻, 영어", ...], "valid": true 또는 false, "score": 정수, "reason": "문장", "invalidReason": "문장 또는 빈 문자열"}`;
}

/** 모델 응답 JSON을 화면이 쓰는 결과 형태로 다듬는다 (senses 는 돌려주지 않는다) */
function finalize(v: any, answer: string, word: string): SimResult {
  if (v && v.valid === false) {
    let why = String(v.invalidReason || '쓸 수 없는 단어예요')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 40);
    if (!why) why = '쓸 수 없는 단어예요';
    return { valid: false, invalidReason: why };
  }
  const raw = Math.round(Number(v && (v.score ?? v.pct)));
  if (!Number.isFinite(raw)) throw new GeminiError('gemini_bad_shape', 502, true);
  let score = Math.max(0, Math.min(100, raw));
  let reason = String((v && v.reason) || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
  // 정답 단어가 reason 에 드러나면 이유를 지운다 (정답 비노출)
  const na = normalize(answer);
  if (na && normalize(reason).includes(na)) reason = '';
  if (score >= 100 && na !== normalize(word)) score = 99;
  return { valid: true, pct: score, score, reason };
}

async function askModel(
  model: string,
  promptText: string,
  answer: string,
  word: string,
): Promise<SimResult> {
  const url =
    `https://generativelanguage.googleapis.com/v1beta/models/${
      encodeURIComponent(model)
    }:generateContent`;

  const makeBody = (withMime: boolean) =>
    JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: promptText }] }],
      generationConfig: withMime
        ? { responseMimeType: 'application/json', temperature: 0 }
        : { temperature: 0 },
    });

  let res: Response | null = null;
  let lastErr: unknown = null;
  for (const withMime of [true, false]) {
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': API_KEY,
        },
        body: makeBody(withMime),
        signal: AbortSignal.timeout(MODEL_TIMEOUT_MS),
      });
    } catch (_e) {
      lastErr = new GeminiError('gemini_timeout', 504, true);
      res = null;
      break;
    }
    if (res.status === 400 && withMime) continue; // responseMimeType 거부 시 한 번 더
    break;
  }
  if (!res) throw lastErr || new GeminiError('gemini_timeout', 504, true);

  if (!res.ok) {
    const retryable = res.status === 429 || res.status >= 500;
    throw new GeminiError(`gemini_${res.status}`, res.status, retryable);
  }

  let text = '';
  try {
    const data = await res.json();
    const parts = data?.candidates?.[0]?.content?.parts || [];
    text = parts.map((p: any) => p?.text || '').join('');
  } catch (_e) {
    throw new GeminiError('gemini_bad_json', 502, true);
  }
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) throw new GeminiError('gemini_empty', 502, true);
  let parsed: any;
  try {
    parsed = JSON.parse(m[0]);
  } catch (_e) {
    throw new GeminiError('gemini_bad_json', 502, true);
  }
  return finalize(parsed, answer, word);
}

async function evaluateWithFallback(
  promptText: string,
  answer: string,
  word: string,
): Promise<{ r: SimResult; model: string }> {
  let lastErr: unknown = null;
  for (const model of MODELS) {
    await acquire();
    try {
      const r = await askModel(model, promptText, answer, word);
      return { r, model };
    } catch (e) {
      lastErr = e;
      // 404(모델 없음)·429(한도)·5xx·타임아웃·형식 오류면 다음 모델로 넘어간다
    } finally {
      release();
    }
  }
  throw lastErr || new GeminiError('ai_failed', 502, true);
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders });
  }
  if (req.method === 'GET') {
    return json({
      ok: true,
      service: 'hidden-word-sim',
      version: ENGINE_VERSION,
      models: MODELS,
    });
  }
  if (req.method !== 'POST') {
    return json({ error: 'method_not_allowed' }, 405);
  }

  try {
    const ip =
      (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() ||
      req.headers.get('cf-connecting-ip') ||
      'unknown';
    if (!ipAllowed(ip)) return json({ error: 'rate_limited' }, 429);

    if (!API_KEY) return json({ error: 'server_not_configured' }, 500);

    let body: any;
    try {
      const raw = await req.text();
      if (!raw || raw.length > MAX_BODY_CHARS) {
        return json({ error: 'bad_request' }, 400);
      }
      body = JSON.parse(raw);
    } catch (_e) {
      return json({ error: 'bad_request' }, 400);
    }

    const rawA =
      body?.wordA ?? body?.word_a ?? body?.target ?? body?.answer ?? '';
    const rawB = body?.wordB ?? body?.word_b ?? body?.hint ?? body?.word ?? '';
    const wordA = cleanWord(rawA);
    const wordB = cleanWord(rawB);
    const na = normalize(wordA);
    const nb = normalize(wordB);
    if (!na || !nb) return json({ error: 'words_required' }, 400);

    // 명시적으로 nounOnly=true 를 보낸 경우에만 한글 명사 제한을 적용한다.
    // 기본(false/생략)에서는 영어·한자어 동의어도 그대로 채점한다.
    const nounOnly =
      body?.nounOnly === true ||
      body?.noun_only === true ||
      body?.nounOnly === 'true';

    // 정규화 일치(대소문자·띄어쓰기만 다름) → 100%
    if (na === nb) {
      return json({
        pct: 100,
        score: 100,
        valid: true,
        reason: '',
        method: 'exact',
      });
    }

    const key = `${ENGINE_VERSION}|${na}|${nb}|${nounOnly ? 'n' : 'x'}`;
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
      return json({ ...hit.r, method: 'ai', cached: true });
    }

    let p = inflight.get(key);
    if (!p) {
      const promptText = buildPrompt(wordA, wordB, nounOnly);
      p = evaluateWithFallback(promptText, wordA, wordB)
        .then((x) => {
          setCache(key, x.r);
          return x;
        })
        .finally(() => {
          inflight.delete(key);
        });
      inflight.set(key, p);
    }

    const x = await p;
    return json({ ...x.r, method: 'ai', model: x.model });
  } catch (e) {
    const err = e as GeminiError;
    if (err && err.status === 429) return json({ error: 'rate_limited' }, 429);
    if (err && (err.status === 404 || err.status === 400)) {
      return json({ error: 'ai_unavailable' }, 502);
    }
    return json({ error: 'ai_failed' }, 502);
  }
});
