# 조이 보드 (Joy Board)

강의 현장에서 쓰는 패들렛 스타일 보드 웹앱입니다.
수강생은 **로그인 없이** 링크·QR만 열면 글·사진·동영상·파일·링크를 올릴 수 있습니다.

- 주소: https://annahoho777.github.io/Joyedulegal/board/
- 관리자: https://annahoho777.github.io/Joyedulegal/board/ (기본 PIN `1234`)
- 수강생: `https://annahoho777.github.io/Joyedulegal/board/?b=<보드 ID>` (보드 설정 → 공유/QR)

## 주요 기능

**관리자(선생님)**
- 보드 여러 개 생성·검색·정렬
- 보드 통째 복제(업체별 복사) · **칼럼 하나만 복사** · **카드 골라서 복사(여러 개 선택)**
- 보드 설정: 이름·설명·레이아웃(칼럼형/메모형)·테마(라이트/다크)·배경색·썸네일 색
- 공유 링크 + QR 모달(QR PNG 저장 가능)
- **내보내기**: CSV(엑셀 호환 UTF-8 BOM) · 인쇄/PDF 보기
- 칼럼 추가·이름변경·삭제, 모든 카드 수정·삭제, 댓글 삭제
- 관리자 PIN 변경, Supabase 키 입력(설정 화면)

**수강생(참여자)**
- 링크·QR로 바로 입장, 이름은 선택 입력(브라우저에 기억)
- 글 / 링크(유튜브 임베드) / 사진 / 동영상 / 파일 업로드
- 카드 색상 선택, 좋아요(하트), 댓글
- 내가 올린 카드는 수정·삭제 가능
- Supabase Realtime으로 새 글·댓글·좋아요가 새로고침 없이 반영

## Supabase 연결 (실제 수업용)

1. https://supabase.com → New project (무료 플랜)
2. **SQL Editor → New query** 에 `schema.sql` 전체를 붙여 넣고 **RUN**
   - 테이블 · `board-files` 버킷 · Realtime · RLS 정책이 한 번에 만들어집니다.
3. **Settings → API** 에서 `Project URL` 과 `anon public` 키를 복사
4. 이 폴더의 `config.js` 에 값을 넣고 커밋하거나,
   앱 → **설정 → Supabase 연결** 에 붙여 넣고 저장(브라우저에 저장됨)

값이 비어 있으면 **데모 모드**로 동작합니다(이 브라우저에만 저장, 링크 공유 안 됨).

## 파일 구성

| 파일 | 설명 |
| --- | --- |
| `index.html` | 화면 골격, Pretendard 폰트 |
| `styles.css` | 전체 디자인(카드 UI, 칼럼/메모 레이아웃, 모바일 대응) |
| `app.js` | 앱 로직(데모/Supabase 저장소, 카드·복사·내보내기·QR) |
| `config.js` | Supabase URL/Key, 기본 PIN |
| `schema.sql` | Supabase 초기 설정 SQL |
| `vendor/qrcode.min.js` | QR 코드 생성 라이브러리(qrcode-generator, MIT) |

## 보안 안내

수강생이 로그인 없이 글을 올려야 하므로, `anon` 키에는 **읽기/쓰기를 모두 허용**하는 RLS 정책이 들어 있습니다.
관리자 PIN은 화면 잠금용 편의 기능이며 서버 보안 장치가 아닙니다.
민감한 개인정보가 담긴 보드는 만들지 말고, 수업이 끝나면 필요 없는 보드는 삭제해 주세요.
