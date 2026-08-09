package com.hyunmin.ttang

import android.annotation.SuppressLint
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.view.View
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout

/**
 * 땅땅 — assets/index.html 을 띄우는 얇은 껍데기.
 *
 * 화면·로직은 전부 웹에 있고, 여기서는 세 가지만 한다.
 *   1) 워커 주소를 페이지가 파싱되기 전에 주입
 *   2) 시스템 바 여백 처리
 *   3) 바깥 링크는 브라우저로 넘기기
 */
class MainActivity : AppCompatActivity() {

    private lateinit var web: WebView
    private lateinit var refresh: SwipeRefreshLayout

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        refresh = findViewById(R.id.refresh)
        web = findViewById(R.id.web)

        // 상태바·내비게이션바 영역만큼 안쪽으로 밀어 준다
        ViewCompat.setOnApplyWindowInsetsListener(refresh) { v: View, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            insets
        }

        web.setBackgroundColor(Color.parseColor("#E8E9E3"))
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            cacheMode = android.webkit.WebSettings.LOAD_DEFAULT
            textZoom = 100                     // 시스템 글자 크기에 흔들리지 않게
            mediaPlaybackRequiresUserGesture = true
            allowFileAccess = false
            allowContentAccess = false
            // local(file://) 페이지에서 https 서버로 fetch 하려면 혼합 콘텐츠 허용이 필요
            mixedContentMode = android.webkit.WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
        }

        web.webViewClient = object : WebViewClient() {
            override fun onPageFinished(view: WebView, url: String) {
                refresh.isRefreshing = false
                // 주소는 index.html 에 이미 박혀 있으므로 별도 주입하지 않는다.
                // 자동 로드는 HTML 쪽 autoLoad() 가 처리한다.
            }

            override fun shouldOverrideUrlLoading(
                view: WebView, request: WebResourceRequest
            ): Boolean {
                val url = request.url
                // 앱 안에서는 로컬 자산만. 바깥 주소는 브라우저로 넘긴다.
                return if (url.scheme == "file") {
                    false
                } else {
                    runCatching { startActivity(Intent(Intent.ACTION_VIEW, url)) }
                    true
                }
            }
        }

        refresh.setColorSchemeColors(Color.parseColor("#1B4D7A"))
        refresh.setOnRefreshListener {
            web.evaluateJavascript(
                "window.__ttangLoad && window.__ttangLoad(window.__TTANG_API)", null
            )
            refresh.postDelayed({ refresh.isRefreshing = false }, 1200)
        }
        // 스크롤이 맨 위일 때만 당겨서 새로고침
        web.viewTreeObserver.addOnScrollChangedListener {
            refresh.isEnabled = web.scrollY == 0
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (web.canGoBack()) web.goBack() else finish()
            }
        })

        if (savedInstanceState == null) {
            web.loadUrl("file:///android_asset/index.html")
        } else {
            web.restoreState(savedInstanceState)
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        web.saveState(outState)
    }

}
