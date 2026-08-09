# 땅땅 (TtangTtang) 🔨

> 조용히 통과된 법을 찾습니다.

국회에서 어떤 법안이 **얼마나 빠르게, 조용히 통과됐는지**를 추적하는 Android 앱입니다. 발의 → 심사 → 통과 → 공포의 네 단계를 한 화면에서 보여주고, 발의부터 통과까지 유난히 빨랐던 법안에 `⚡ 초고속` 뱃지를 붙여 소리 소문 없이 지나간 입법을 눈에 띄게 합니다.

## 핵심: 처리 속도 감시

이 앱의 무기는 "법안이 무슨 내용이냐"가 아니라 **"얼마나 빨리 처리됐느냐"** 입니다.

- 22대 통과 법안의 처리 소요일 분포를 실시간 계산 (중앙값·p10 등)
- 하위 10% 안에 드는 초고속 처리에 `⚡` 뱃지
- 밤 10시 이후 표결(`🌙`), 회기 종료 임박 처리(`📅`), 반대 5% 미만(`🤝`) 감시 뱃지
- **뱃지는 사실만 표시합니다.** 빠른 게 곧 잘못은 아니며, 판단은 사용자 몫입니다.

각 법안이 대략 무엇을 다루고 누구에게 관련되는지는 AI가 요약해 제공하되, 구체적 조문·수치는 **국회 의안 원문 링크**로 연결합니다. 확실하지 않은 내용을 지어내지 않는 것이 국회 감시 앱의 원칙입니다.

## 기능

- **4단계 파이프라인** — 발의 · 심사중 · 통과 · 공포
- **처리 속도 분석** — 소요일 분포, 빠른 순 랭킹, 감시 뱃지
- **쉬운 설명** — 법안이 무엇을 다루고 누구에게 관련되는지 (AI 요약)
- **정당별 분석** — 각 당이 실제로 통과시킨 법안의 분야 구성 (시그니처 색상)
- **생활 분야 필터** — 집·전월세, 배달·플랫폼노동, 세금 등 18개 분야로 분류·필터
- **저장함** — 관심 법안 추적

공공데이터를 가공 없이 보여주는 정보 뷰어입니다. 특정 정당·인물을 지지하거나 반대하지 않으며, 모든 발의 주체를 동일한 기준으로 표시합니다.

## 구조

```
ttangttang/
├── android/          Android 앱 (WebView 껍데기 + 웹 UI)
│   └── app/src/main/assets/index.html   ← 화면·로직 전부 여기
└── server/
    ├── worker/       Cloudflare Worker + D1 (API 서버, 자동 동기화)
    └── scripts/      데이터 수집·요약·적재 스크립트
```

앱은 얇은 WebView 껍데기이고 화면·로직은 `index.html` 한 파일에 있습니다. 서버가 국회 API 인증키를 들고 있고 앱은 서버에만 붙습니다. 배포 후 워커가 매시간 자동으로 신규 법안을 수집·요약합니다.

## 데이터 출처

- [열린국회정보 Open API](https://open.assembly.go.kr/portal/openapi/main.do) (국회사무처)
- [국가법령정보 공동활용](https://open.law.go.kr/LSO/openApi/guideList.do) (법제처)

## 세팅

전체 순서는 [`server/README.md`](server/README.md) 참고.

1. 열린국회정보 인증키, Anthropic API 키 발급
2. `server/scripts/backfill.mjs` 로 22대 발의법률안 수집
3. `wrangler d1 create` → 스키마 → 적재 → `wrangler deploy`
4. `android/app/build.gradle.kts` 의 `apiBase` 를 워커 주소로 바꾸고 AAB 빌드

## 비밀값

이 저장소에는 어떤 키도 포함되어 있지 않습니다.

| 값 | 등록 |
|---|---|
| `ASSEMBLY_KEY` | `wrangler secret put ASSEMBLY_KEY` |
| `ANTHROPIC_API_KEY` | `wrangler secret put ANTHROPIC_API_KEY` |
| `SYNC_TOKEN` | `wrangler secret put SYNC_TOKEN` |

서명 키스토어(`*.jks`)와 `keystore.properties` 도 커밋하지 마세요. `.gitignore` 에 제외되어 있습니다.

## 기술 스택

- **앱**: Android (Kotlin) + WebView, 바닐라 JS/CSS
- **서버**: Cloudflare Workers + D1 (SQLite)
- **요약·분류**: Anthropic Claude (Batch API)

## 알려진 한계

- 제안이유·조문 원문은 국회 API로 제공되지 않아(의안 페이지 동적 로딩 + 직접 접근 차단), "달라지는 것"의 구체적 수치는 앱에서 생성하지 않고 원문 링크로 연결합니다.
- 위원회 회부일·표결 수치·심야/회기말 판정은 추가 API 연동이 필요한 항목입니다.

## 라이선스

MIT

---

공공데이터 기반 개인 프로젝트입니다.
