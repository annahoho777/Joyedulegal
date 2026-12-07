/* ==========================================================================
   조이 보드 설정 파일
   --------------------------------------------------------------------------
   1) Supabase를 연결하려면 아래 두 값을 채워 주세요.
      Supabase 프로젝트 → Settings → API 에서 확인할 수 있습니다.

      SUPABASE_URL      : https://xxxxxxxx.supabase.co
      SUPABASE_ANON_KEY : eyJhbGciOiJIUzI1NiIsInR5cCI6... (anon public)

   2) 값을 비워 두면 '데모 모드'로 동작합니다.
      (이 브라우저에만 저장되고, 링크를 공유해도 다른 사람에게 보이지 않습니다.)

   3) Supabase에서 schema.sql 을 먼저 실행해야 테이블·저장소·실시간이 만들어집니다.
      SQL Editor → New query → schema.sql 전체 붙여넣기 → RUN

   4) ADMIN_PIN 은 관리자 화면의 기본 잠금 번호입니다.
      앱의 [설정] 화면에서 언제든 바꿀 수 있습니다.
   ========================================================================== */

window.JOY_BOARD_CONFIG = {
  SUPABASE_URL: 'https://peurtezdswuigbydogum.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_aGanIH4ygGdhQ7PSLtLEGg_ZzaB2UYM',
  ADMIN_PIN: '1234',
  STORAGE_BUCKET: 'board-files'
};
