# 땅땅 안드로이드 — AAB 만들기

WebView 껍데기입니다. 화면과 로직은 전부 `app/src/main/assets/index.html` 안에 있고, 코틀린 코드는 100줄 남짓입니다.

```
android/
├── settings.gradle.kts
├── build.gradle.kts
├── gradle.properties
├── keystore.properties.example
└── app/
    ├── build.gradle.kts          ← 워커 주소를 여기서 바꿉니다
    └── src/main/
        ├── AndroidManifest.xml
        ├── assets/index.html     ← 땅땅 UI
        ├── java/com/hyunmin/ttang/MainActivity.kt
        └── res/…
```

- 패키지: `com.hyunmin.ttang`
- minSdk 26 · targetSdk 35 · versionCode 1 · versionName 1.0.0

---

## 1. 워커 주소 넣기

`app/build.gradle.kts` 12번째 줄 하나만 고치면 됩니다.

```kotlin
val apiBase = "https://ttangttang-api.내계정.workers.dev"
```

이 값이 `BuildConfig.API_BASE` 로 들어가고, `MainActivity` 가 페이지 파싱 전에 주입합니다. HTML 파일은 손댈 필요 없습니다.

## 2. 키스토어

**따봉로드나 페이미터 키스토어를 재사용하지 마세요.** 앱마다 따로 두는 편이 안전합니다.

Android Studio → Build → Generate Signed App Bundle → Create new…

만든 뒤 `keystore.properties.example` 을 `keystore.properties` 로 복사해서 채웁니다.

```properties
storeFile=C:\\keystores\\ttang.jks
storePassword=…
keyAlias=ttang
keyPassword=…
```

이 파일은 `.gitignore` 에 들어 있습니다. 절대 커밋하지 마세요. **jks 파일을 잃어버리면 앱 업데이트를 영원히 못 올립니다.** 구글 드라이브에 백업해 두세요.

## 3. 빌드

Android Studio 로 `android` 폴더를 엽니다. Gradle 래퍼가 없다고 하면 **Use Gradle wrapper → OK** 를 누르면 자동으로 받습니다.

```powershell
cd C:\dev\ttangttang\android
.\gradlew bundleRelease
```

결과물:

```
app\build\outputs\bundle\release\app-release.aab
```

APK로 먼저 확인하고 싶으면:

```powershell
.\gradlew assembleDebug
```

---

## 4. Play Console 등록에 필요한 것

| 항목 | 준비 |
|---|---|
| 앱 이름 | 땅땅 |
| 짧은 설명 (80자) | 국회에서 어떤 법이 발의되고 통과됐는지, 내 삶에 뭘 바꾸는지 쉬운 말로 |
| 카테고리 | 뉴스 및 잡지 |
| 아이콘 512×512 | 의사봉 벡터를 PNG로 뽑아 사용 |
| 스크린샷 | 폰 최소 2장 (법안 목록 / 속도 탭) |
| 개인정보처리방침 URL | **필수.** 아래 참고 |
| 데이터 보안 양식 | 수집 항목 없음으로 신고 가능 |

### 개인정보처리방침

이 앱은 계정도 없고 수집하는 개인정보도 없습니다. 저장함은 기기 안에만 남고요. 그래서 아주 짧게 쓸 수 있습니다. GitHub Pages 에 한 장 올리면 됩니다 — 페이미터 때 쓰신 방식 그대로요.

담을 내용:
- 개인정보를 수집·저장·전송하지 않음
- 공공데이터(국회사무처·법제처)만 조회
- 광고·분석 SDK 없음
- 문의 이메일

### 심사에서 걸릴 만한 곳

정치 관련 앱이라 **중립성**을 문의받을 수 있습니다. 앱 설명에 이렇게 써 두세요.

> 공공데이터를 가공 없이 보여주는 정보 뷰어입니다. 특정 정당이나 인물을 지지하거나 반대하지 않으며, 모든 발의 주체를 동일한 기준으로 표시합니다.

실제로 그렇게 만들어져 있으니 사실 그대로입니다. ⚡ 초고속 같은 뱃지도 판단이 아니라 숫자만 표시합니다.

---

## 5. 다듬을 것

- **글꼴** — 지금은 Google Fonts 를 네트워크로 받습니다. 비행기 모드면 시스템 글꼴로 떨어집니다. 신경 쓰이면 woff2 두 개를 `assets/fonts/` 에 넣고 `@font-face` 로 바꾸세요. 용량 약 1.5MB 증가.
- **알림** — 관심분야 법안이 통과되면 푸시. WorkManager + 워커의 `/api/bills?stage=2` 폴링이면 됩니다. 라이더 웨더와 같은 구조입니다.
- **위젯** — 이번 주 통과 건수 + 초고속 건수. 이것도 기존 앱 코드를 그대로 씁니다.

---

## 알아두실 것

**AAB 파일 자체는 여기서 만들어 드릴 수 없습니다.** 안드로이드 SDK와 서명 키가 있어야 하는데, 키스토어는 님만 가지고 계셔야 하는 것이고 남이 만든 서명으로는 업데이트를 못 올립니다.

대신 프로젝트는 완성 상태입니다. Android Studio 로 폴더 열고 → 키스토어 만들고 → `gradlew bundleRelease` 세 단계면 AAB가 나옵니다. 워커 주소만 미리 바꿔 두세요.
