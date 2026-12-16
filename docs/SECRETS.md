# 외부 서비스 키 목록

> 코드가 실제로 참조하는 값만 적었습니다. 근거: `grep -r "Deno.env.get" supabase/functions`
> 작성 기준: 마이그레이션 `0007` 시점

## 대원칙 — 원본과 계정 공간을 분리한다

기존 러버블 프로젝트(`champion-monito` / aicapa.kr)는 **운영 중인 NIA 납품 시스템**입니다.
그 프로젝트의 키를 이 레포에서 재사용하면 안 됩니다.

| 이유 | 설명 |
|---|---|
| 사고 전파 | 한쪽에서 키가 유출돼 폐기하면 다른 쪽이 같이 죽습니다 |
| 데이터 혼입 | 특히 R2·Daily 는 버킷/방이 섞이면 NIA 응시자 녹화와 신규 고객사 녹화가 한 곳에 쌓입니다 |
| 요금 분리 | 어느 쪽이 얼마 썼는지 나눌 수 없으면 고객사 청구 근거가 없습니다 |
| 보안심사 | "다른 서비스와 자격증명을 공유하는가"는 실제 심사 문항입니다 |

**계정 자체는 재사용해도 됩니다.** 분리해야 하는 것은 그 안의
프로젝트/버킷/도메인/키입니다. 아래 "분리 단위" 열이 그 기준입니다.

## 넣는 위치는 세 곳뿐

| 위치 | 무엇 | 왜 |
|---|---|---|
| **Supabase → Edge Functions → Secrets** | 서버 전용 키 전부 | Edge Function 이 Supabase 에서 돌기 때문 |
| **Cloudflare Workers → Build variables** | `VITE_*` 3개 | 빌드 시점에 번들에 박히므로 런타임 변수가 아니라 **빌드** 변수 |
| **로컬 `.env`** | `VITE_*` 3개 | `.gitignore` 로 커밋되지 않습니다 |

`service_role` 키는 `.env` 에도 Cloudflare 에도 **절대** 넣지 마세요.
브라우저로 나가는 순간 RLS 가 통째로 우회됩니다.

---

## 1. 지금 당장 필요 — 이미 설정됨

| 키 | 값 | 위치 |
|---|---|---|
| `VITE_SUPABASE_URL` | `https://auth.ai-hrd.com` (커스텀 도메인, 아래 참고) | 빌드 변수 + `.env` |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | `sb_publishable_...` | 빌드 변수 + `.env` |
| `VITE_SUPABASE_PROJECT_ID` | `eoeiqpgzoyltrawfflhj` | 빌드 변수 + `.env` |

`SUPABASE_URL` / `SUPABASE_ANON_KEY` / `SUPABASE_SERVICE_ROLE_KEY` 는
**등록할 필요가 없습니다.** Supabase 가 Edge Function 에 자동 주입합니다.

### Supabase 커스텀 도메인 — `auth.ai-hrd.com` (2026-10-13 활성화)

구글·카카오 동의 화면과 비밀번호 재설정 메일 링크에 `eoeiqpgzoyltrawfflhj.supabase.co` 대신
`auth.ai-hrd.com` 이 보이게 하려고 붙였다. 기존 supabase.co 주소도 계속 동작한다.

| 위치 | 설정 |
|---|---|
| Cloudflare DNS | `auth` CNAME → `eoeiqpgzoyltrawfflhj.supabase.co` (**DNS only, 회색 구름** — 프록시면 인증서 발급 실패), `_acme-challenge.auth` TXT |
| Google OAuth 클라이언트 | 승인된 리디렉션 URI `https://auth.ai-hrd.com/auth/v1/callback` |
| 카카오 앱(REST 키 `299b366f…`) | 카카오 로그인 리다이렉트 URI `https://auth.ai-hrd.com/auth/v1/callback` |

OAuth 공급자를 새로 붙이면 리다이렉트 URI 는 반드시 `auth.ai-hrd.com` 쪽으로 등록한다.

## 2. 다음 차례 — 초대 메일

| 키 | 발급처 | 분리 단위 | 비고 |
|---|---|---|---|
| `RESEND_API_KEY` | Resend → API Keys | **키를 새로 발급** | 원본과 다른 키. 권한은 `Sending access` 만 |
| `MAIL_FROM` | 직접 지정 | **발신 도메인 분리** | 예: `AI 역량평가 <noreply@ai-hrd.com>` |

**서비스 도메인: `ai-hrd.com`** (확정). 원본이 쓰는 `aicapa.kr` 과 완전히 분리된
별도 도메인이라 발신자·평판·DKIM 이 섞이지 않습니다.

**추가로 필요한 것: 발신 도메인 인증.** Resend 에 `ai-hrd.com`(또는 서브도메인
`mail.ai-hrd.com`)를 등록하고 SPF·DKIM·DMARC DNS 레코드를 넣어야 합니다.
DNS 반영에 시간이 걸리니 미리 걸어두세요. 네임서버를 Cloudflare 로 두면
이 레코드와 Supabase `auth.ai-hrd.com` CNAME 을 한 화면에서 관리합니다.

## 3. SMS 본인확인 — 네이버 클라우드 SENS

| 키 | 발급처 | 분리 단위 |
|---|---|---|
| `NCP_ACCESS_KEY` | NCP → 마이페이지 → 인증키 관리 | 계정 재사용 가능 |
| `NCP_SECRET_KEY` | 같은 화면 | 계정 재사용 가능 |
| `NCP_SENS_SERVICE_ID` | SENS → Project → SMS | **서비스(프로젝트)를 새로 생성** |
| `NCP_SMS_SEND_NO` | 사전등록·승인된 발신번호 | 원본과 같은 번호 가능 |
| `SEND_SMS_HOOK_SECRET` | Supabase → Auth → Hooks 등록 시 자동 발급 | — |

**추가로 필요한 것: 발신번호 사전등록.** 통신서비스 이용증명원 등 서류가 필요하고
승인에 1~2일 걸립니다. 미리 신청하세요.

`SEND_SMS_HOOK_SECRET` 을 빠뜨리면 훅이 500 을 반환하며 문자를 보내지 않습니다 —
검증 없이 발송하지 않는 안전 실패입니다.

## 4. AI 채점 — 공급자 중립

| 키 | 기본값 | 비고 |
|---|---|---|
| `AI_API_KEY` | 없음(필수) | OpenAI 호환 엔드포인트의 키 |
| `AI_BASE_URL` | `https://api.openai.com/v1` | 다른 공급자면 여기만 바꿉니다 |
| `AI_MODEL` | `gpt-4o-mini` | 호출부에서 개별 지정 가능 |

원본은 러버블 AI 게이트웨이를 썼고 그건 제거했습니다. **어느 공급자를 쓸지는
아직 정해지지 않았습니다** — 결정되면 이 세 개만 채우면 됩니다.

## 5. 감독·녹화 — `0008` 착지할 때

| 서비스 | 키 | 분리 단위 | 주의 |
|---|---|---|---|
| Cloudflare R2 | `R2_ACCOUNT_ID` `R2_BUCKET` `R2_ACCESS_KEY_ID` `R2_SECRET_ACCESS_KEY` | **버킷을 새로 생성** | 원본 버킷 공유 시 NIA 운영 녹화와 신규 고객사 녹화가 섞입니다. CORS 설정도 별도 |
| Daily.co | `DAILY_API_KEY` | **도메인(서브도메인) 분리 권장** | 방 이름 충돌·동시 참가자 한도를 나누기 위해 |
| AWS Rekognition | `AWS_REKOGNITION_ACCESS_KEY_ID` `AWS_REKOGNITION_SECRET_ACCESS_KEY` | **IAM 사용자를 새로 생성** | 최소 권한: `rekognition:CompareFaces` 만 |
| Face++ | `FACEPP_API_KEY` `FACEPP_API_SECRET` | 키 새로 발급 | 무료 티어는 QPS 제한이 낮아 대규모 응시에 부적합 |

## 6. 결정 필요 — Zoom

| 키 | 상태 |
|---|---|
| `ZOOM_ACCOUNT_ID` `ZOOM_CLIENT_ID` `ZOOM_CLIENT_SECRET` | Server-to-Server OAuth 앱 |
| `ZOOM_SDK_KEY` `ZOOM_SDK_SECRET` | Meeting SDK 앱 |

원본에 **Daily.co 와 Zoom 이 둘 다** 들어 있습니다. 화상 감독을 둘 중
무엇으로 갈지 정하지 않으면 키를 다섯 개 더 관리해야 합니다.
정리하고 하나만 남기시길 권합니다.

---

## 7. 결제 — 토스페이먼츠 빌링(카드 정기결제)

| 키 | 발급처 | 위치 | 비고 |
|---|---|---|---|
| `VITE_TOSS_CLIENT_KEY` | 토스 개발자센터 → API 키 → 클라이언트 키 | Cloudflare **빌드 변수** + `.env` | 브라우저에 노출돼도 되는 키. 비어 있으면 결제 버튼이 비활성화된다 |
| `TOSS_SECRET_KEY` | 같은 화면 → 시크릿 키 | **Supabase Edge Function Secrets 만** | 빌링키 발급·결제 승인용. `.env`·Cloudflare 에 절대 넣지 말 것 |

**반드시 빌링 계약 MID(신청 건 `bill_aihrdye9r`)의 키를 쓴다.** 일반결제 MID(`lrealvttu2`)나
다른 신청 건의 키를 넣으면 결제·정산이 엉뚱한 상점으로 연결된다. 두 키는 같은 MID 의
한 쌍이어야 하며, 테스트(`test_ck_`/`test_sk_`) → 운영(`live_ck_`/`live_sk_`) 전환 시에도 둘을 같이 바꾼다.

Cloudflare 의 `hrd-aicapa-saas` 는 정적 자산 Worker 라 런타임 시크릿을 둘 곳이 없다. 클라이언트 키만
빌드 변수(`VITE_*`)로 번들에 들어가고, 시크릿 키는 결제를 처리하는 Edge Function(`billing-subscribe`)이
도는 Supabase 에만 둔다. `TOSS_SECRET_KEY` 를 `VITE_` 이름으로 만들면 그 순간 브라우저에 노출된다.

빌링 MID 의 키는 빌링 계약이 진행된 뒤에야 개발자센터 키 목록에 나타난다(추가 계약마다 MID·키 세트가
새로 발급). 목록에 없으면 다른 MID 키로 대체하지 말고 계약 상태부터 확인한다.

### 7-1. 자동 재결제·웹훅·응시권 판매 스위치 (0048 이후)

| 이름 | 위치 | 없으면 | 비고 |
|---|---|---|---|
| `BILLING_CRON_SECRET` | Supabase Secrets | `billing-renew` 가 항상 503 — **자동 재결제 꺼짐** | 스케줄러가 `x-cron-secret` 헤더로 보낸다. 임의의 긴 난수 |
| `TOSS_WEBHOOK_SECRET` | Supabase Secrets | `toss-webhook` 503(토스가 최대 7회 재전송) | 빌링 MID 의 **보안 키**(개발자센터 → API 키 → 보안 키). 웹훅 서명 검증용 |
| `TOSS_PAYMENT_WEBHOOK_SECRET` | Supabase Secrets | 응시권 결제 웹훅 서명 검증 불가 | 일반결제 MID 의 보안 키(응시권 판매를 켤 때만) |
| `TOSS_BILLING_MID` / `TOSS_PAYMENT_MID` | Supabase Secrets(선택) | mId 대조 생략 | 예: `bill_aihrdye9r`. 조회된 결제의 mId 가 다르면 반영하지 않는다 |
| `SEAT_SALES_ENABLED` | Supabase Secrets | **응시권 결제 닫힘** | 일반 MID 의 응시권 판매 승인 범위를 사람이 확인한 뒤에만 `true` |
| `TOSS_PAYMENT_SECRET_KEY` | Supabase Secrets | 응시권 결제 닫힘 | 일반결제 MID 의 시크릿 키. **빌링 키와 같으면 닫힘**(대체 금지) |
| `VITE_TOSS_PAYMENT_CLIENT_KEY` | Cloudflare 빌드 변수 | 응시권 결제 버튼 비활성 | 일반결제 MID 의 클라이언트 키. 빌링 클라이언트 키와 같으면 비활성 |

응시권(단건) 결제는 더 이상 빌링 키로 대체하지 않는다. 운영 절차는 `docs/BILLING_OPERATIONS.md`.

## 요약 — 서비스별 "추가로 만들어야 하는 것"

키 발급만으로 끝나지 않는 항목입니다.

| 서비스 | 키 외에 필요한 것 | 리드타임 |
|---|---|---|
| Resend | 발신 도메인 등록 + SPF/DKIM DNS | 수 시간 |
| 네이버 SENS | **발신번호 사전등록(서류 심사)** | **1~2일** |
| Cloudflare R2 | 새 버킷 + CORS 규칙 | 즉시 |
| Daily.co | 전용 서브도메인 | 즉시 |
| AWS | 전용 IAM 사용자 + 최소 권한 정책 | 즉시 |
| Google OAuth | 동의 화면 + 클라이언트 (완료) | 완료 |
| 카카오 | 앱 + Client Secret 활성화 (완료) | 완료 |
| 카카오(추가) | **비즈 앱 전환** — 이메일 필수 동의를 받으려면 필요 | 사업자 심사 |

카카오 항목은 초대 수락과 직결됩니다. 이메일이 선택 동의면 이메일 없는 계정이
생기고, `accept_org_invitation` 이 이메일 일치를 요구하므로 초대를 수락할 수
없습니다.
