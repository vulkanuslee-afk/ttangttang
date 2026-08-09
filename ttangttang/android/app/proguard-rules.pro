# WebView JavascriptInterface 를 쓰게 되면 아래 규칙이 필요하다
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
-keep class com.hyunmin.ttang.BuildConfig { *; }
