# 히든워드 (Hidden Word) — 데블스플랜3 히든워드 게임

강의 현장에서 조별로 즐기는 실시간 단어 추리 게임입니다. 참가자는 로그인 없이 링크/QR로 접속해 조만 고르면 됩니다.

- 참가자: `https://annahoho777.github.io/Joyedulegal/hidden-word/`
- 강사: `https://annahoho777.github.io/Joyedulegal/hidden-word/?admin=1` (PIN `1234`)

## 게임 방식
1. **출제조**가 정답(히든워드)을 정합니다. 정답은 강사가 공개하기 전까지 다른 조에 보이지 않습니다.
2. 출제조가 **힌트 단어**를 하나씩 냅니다. 힌트마다 정답과의 유사도(%)가 자동 계산되어 모든 조 화면에 즉시 표시됩니다.
3. **추리조**가 예상 정답을 제출합니다. 다른 조의 답안은 결과 공개 전까지 보이지 않습니다.
4. 강사가 결과를 공개하고 채점합니다.
   - 정답 조가 있으면 → 정답 조마다 +1점 (2라운드는 ×2)
   - 정답 조가 없으면 → 출제조에 차수 점수 (1차 +1, 2차 +2, 3차 +3, 2라운드는 ×2)
5. 힌트가 **95% 이상**이면 "힌트 자동 종료"로 결과 공개 단계로 넘어갑니다.

## 유사도 계산 방식 (2026-12-20 AI 엔진 교체)
- 기본: Supabase Edge Function **`hidden-word-sim`** (`supabase/functions/hidden-word-sim/index.ts`)이 정답·힌트 두 단어를 Google Gemini(`gemini-3.5-flash-lite`, 한도 시 `gemini-3.1-flash-lite`)에게 보내 의미 유사도를 0~99.9%로 평가받습니다.
  - 한글·한자어(이중어)·영어·외래어·동의어·반의어·상하위어·다의어를 문맥으로 판단합니다. 예: `나무↔가지` 약 75%, `태양↔sun` 98%, `가옥↔집` 98%, `겨울↔여름` 85%, `나무↔컴퓨터` 10%.
  - 대소문자·띄어쓰기만 다른 같은 단어는 서버에서 바로 `100%`.
  - Edge Function 환경 변수 `GEMINI_API_KEY` 필요(앱 코드에는 키 없음). 로그인 없이 호출(`verify_jwt=false`), IP당 분당 120회 제한, 결과는 12시간 메모리 캐시·브라우저 7일 캐시.
  - 응답 형식: `{ "pct": 75, "method": "ai" }` (정규화 일치 시 `method: "exact", pct: 100`)
- 폴백: AI 호출이 타임아웃·오류·무료 한도(분당 15회)로 실패하면, 기존 오프라인 fastText 엔진(`sim.js`, 한국어 40,000단어 × 64차원)으로 자동 대체합니다.
- 강사 화면에서 힌트의 %를 눌러 직접 수정할 수도 있습니다.

## 파일
| 파일 | 설명 |
|---|---|
| `index.html` | 참가자·강사 화면 전체 (단일 파일) |
| `sim.js` | (오프라인 폴백용) 한국어 단어 유사도 엔진 |
| `vocab.txt` / `vecs.bin` / `meta.json` | 단어 목록·임베딩·양자화 스케일 |
| `../supabase/functions/hidden-word-sim/index.ts` | AI 유사도 Edge Function 소스 (Gemini 호출·캐시·폴백 프롬프트) |

## 데이터
Supabase `joyedu-board`(`peurtezdswuigbydogum`)의 `hw_*` 테이블과 RPC, 그리고 Edge Function `hidden-word-sim`을 사용합니다.
테이블 직접 접근은 막혀 있고, 모든 읽기·쓰기는 함수로만 이뤄집니다. 강사 기능은 PIN(`1234`)으로 서버에서 확인합니다.
Edge Function 비밀 값 `GEMINI_API_KEY`는 Supabase 프로젝트 secrets에 저장되어 있습니다.
