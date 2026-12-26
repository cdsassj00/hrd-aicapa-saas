#!/usr/bin/env bash
# RLS/RBAC 동작 검증 (supabase/tests/rbac_smoke.sql). 전부 롤백됩니다.
#
#   ./scripts/db-test.sh
#   DB_URL=postgresql://... ./scripts/db-test.sh
set -euo pipefail

DB_URL="${DB_URL:-postgresql://postgres:postgres@127.0.0.1:54322/postgres}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if ! command -v psql >/dev/null 2>&1; then
  echo "psql 이 필요합니다 (postgresql-client)" >&2
  exit 127
fi

echo "▶ RBAC 스모크 테스트: ${DB_URL%%\?*}"
psql "$DB_URL" \
  --no-psqlrc \
  --quiet \
  --tuples-only \
  -v ON_ERROR_STOP=1 \
  -f "$ROOT/supabase/tests/rbac_smoke.sql"

echo "▶ 결제 생애주기 테스트(재결제·해지·포함 인원·환불): ${DB_URL%%\?*}"
psql "$DB_URL" \
  --no-psqlrc \
  --quiet \
  --tuples-only \
  -v ON_ERROR_STOP=1 \
  -f "$ROOT/supabase/tests/billing_lifecycle.sql"

echo "▶ 대행 운영 테스트(운영자 참여·해제·대행 조직): ${DB_URL%%\?*}"
psql "$DB_URL" \
  --no-psqlrc \
  --quiet \
  --tuples-only \
  -v ON_ERROR_STOP=1 \
  -f "$ROOT/supabase/tests/managed_operation.sql"

echo "▶ 테스트 회차 신청 테스트(운영자 체험 응시·재응시): ${DB_URL%%\?*}"
psql "$DB_URL" \
  --no-psqlrc \
  --quiet \
  --tuples-only \
  -v ON_ERROR_STOP=1 \
  -f "$ROOT/supabase/tests/test_exam_apply.sql"

echo "▶ 리포트 분석 테스트(사고 과정·면접 질문 읽기 권한): ${DB_URL%%\?*}"
psql "$DB_URL" \
  --no-psqlrc \
  --quiet \
  --tuples-only \
  -v ON_ERROR_STOP=1 \
  -f "$ROOT/supabase/tests/report_insights.sql"

echo "▶ 판단력 문항·함정 대조 테스트(시드·읽기 권한·조직 경계): ${DB_URL%%\?*}"
psql "$DB_URL" \
  --no-psqlrc \
  --quiet \
  --tuples-only \
  -v ON_ERROR_STOP=1 \
  -f "$ROOT/supabase/tests/answer_trap_checks.sql"

echo "▶ 연속 과제 테스트(시드·작업 공간 묶음·샌드박스 공유): ${DB_URL%%\?*}"
psql "$DB_URL" \
  --no-psqlrc \
  --quiet \
  --tuples-only \
  -v ON_ERROR_STOP=1 \
  -f "$ROOT/supabase/tests/chain_questions.sql"

echo "▶ 비활성 문항 출제 가드 테스트(고객사 신규 출제 차단·플랫폼 관리자·순서 변경 허용): ${DB_URL%%\?*}"
psql "$DB_URL" \
  --no-psqlrc \
  --quiet \
  --tuples-only \
  -v ON_ERROR_STOP=1 \
  -f "$ROOT/supabase/tests/inactive_question_guard.sql"
