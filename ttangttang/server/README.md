# 땅땅 서버 세팅

Cloudflare Worker + D1 로 국회 법안 API 서버를 세운다. 한 번 세팅하면 매시간 자동으로 신규 법안을 수집·요약한다.

## 0. 준비

- Node.js 20+
- Cloudflare 계정 (무료)
- 열린국회정보 인증키 — https://open.assembly.go.kr
- Anthropic API 키 — https://console.anthropic.com (요약용, 선택)

키는 환경변수로만 다룬다.

```powershell
$env:ASSEMBLY_KEY = "발급받은_국회_인증키"
$env:ANTHROPIC_API_KEY = "발급받은_앤트로픽_키"
```

## 1. 수집

```bash
cd scripts
node backfill.mjs --dry     # 계획·통계 (무료)
node backfill.mjs
```

## 2. 배포

```bash
cd ../worker
npm i -g wrangler
wrangler login
wrangler d1 create ttangttang
# 나온 database_id 를 wrangler.toml 에 붙여넣기 (에디터로, 인코딩 주의)
wrangler d1 execute ttangttang --remote --file=schema.sql
wrangler secret put ASSEMBLY_KEY
wrangler secret put ANTHROPIC_API_KEY
wrangler secret put SYNC_TOKEN
wrangler deploy
```

## 3. 적재

```powershell
# 법안 본문
node ../scripts/reseed.mjs
Get-ChildItem ..\scripts\data\seed-*.sql | Sort-Object Name | ForEach-Object { wrangler d1 execute ttangttang --remote --file="$($_.FullName)" --yes }

# 정당 (BILLINFOPPSR 의 PPSR_POLY_NM)
node ../scripts/party-direct.mjs
Get-ChildItem ..\scripts\data\party-*.sql | Sort-Object Name | ForEach-Object { wrangler d1 execute ttangttang --remote --file="$($_.FullName)" --yes }

# 쉬운 설명 (Anthropic Batch, 통과 법안만)
node ../scripts/summarize-byname.mjs submit 4541
node ../scripts/summarize-byname.mjs poll      # ended 될 때까지
node ../scripts/summarize-byname.mjs collect
node ../scripts/summary-sql.mjs
Get-ChildItem ..\scripts\data\summary-*.sql | Sort-Object Name | ForEach-Object { wrangler d1 execute ttangttang --remote --file="$($_.FullName)" --yes }

# (선택) 18개 분류 체계로 재분류
node ../scripts/recategorize.mjs submit
node ../scripts/recategorize.mjs poll
node ../scripts/recategorize.mjs collect
node ../scripts/summary-sql.mjs
Get-ChildItem ..\scripts\data\summary-*.sql | Sort-Object Name | ForEach-Object { wrangler d1 execute ttangttang --remote --file="$($_.FullName)" --yes }
```

## 4. 확인

```bash
curl "https://ttangttang-api.YOUR_SUBDOMAIN.workers.dev/api/health"
curl "https://ttangttang-api.YOUR_SUBDOMAIN.workers.dev/api/bills?stage=2&size=3"
```

## 자동 운영

배포 후 워커가 매시 17분에:
1. 신규 발의·처리결과 동기화
2. 설명 없는 법안 요약 (월 예산 상한까지)

`/api/health` 로 상태·지출 확인. 사용자 개입 불필요.

## 스크립트

| 파일 | 용도 |
|---|---|
| `backfill.mjs` | 초기 백필 (수집→통계) |
| `reseed.mjs` | 법안 적재 SQL |
| `party-direct.mjs` | 정당 수집·적재 SQL |
| `summarize-byname.mjs` | 법안명 기반 요약 (submit/poll/collect) |
| `summary-sql.mjs` | 요약 적재 SQL |
| `recategorize.mjs` | 18개 분류 재태깅 |
| `detail-probe.mjs` / `member-probe.mjs` / `reason-probe.mjs` | API 필드 확인용 |

## API 필드 참고

- 발의법률안 목록 `nzmimeepazxkubdpn`: 정당 필드 없음
- 의안 상세 `BILLINFOPPSR`: `PPSR_POLY_NM` = 정당, `PPSR_NM` = 대표발의자
- 제안이유 원문: 어느 API에도 없음 (의안 페이지 동적 로딩 + 직접 접근 차단). 앱은 원문 링크로 연결.

## 앱 연동 주의사항

- 앱은 각 단계 최신 100~800건만 로드한다(전량 14,000건 로딩 금지). 통계는 서버가 계산한 `stats` 값을 사용.
- 카테고리 이름은 앱(`CATS`)과 서버 요약 프롬프트가 일치해야 한다. 불일치 시 앱은 기본 아이콘으로 안전 처리하지만, 필터 정확도를 위해 `recategorize.mjs` 로 맞추는 것을 권장.
