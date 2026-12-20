package com.example.nifviewer

import android.net.Uri
import android.os.Bundle
import android.util.Base64
import android.view.Gravity
import android.webkit.JavascriptInterface
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView

    private val pickFileLauncher = registerForActivityResult(
        ActivityResultContracts.OpenDocument()
    ) { uri: Uri? ->
        uri?.let { loadNifFile(it) }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val rootLayout = FrameLayout(this)

        webView = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
            webViewClient = WebViewClient()
            addJavascriptInterface(AndroidBridge(), "AndroidBridge")
            loadUrl("file:///android_asset/index.html")
        }

        val btnSelect = Button(this).apply {
            text = "เลือกไฟล์ .nif"
            setOnClickListener {
                pickFileLauncher.launch(arrayOf("*/*"))
            }
        }

        val btnParams = FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.WRAP_CONTENT,
            FrameLayout.LayoutParams.WRAP_CONTENT
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            setMargins(32, 48, 0, 0)
        }

        rootLayout.addView(webView)
        rootLayout.addView(btnSelect, btnParams)
        setContentView(rootLayout)
    }

    private fun loadNifFile(uri: Uri) {
        Toast.makeText(this, "กำลังอ่านไฟล์...", Toast.LENGTH_SHORT).show()

        lifecycleScope.launch(Dispatchers.IO) {
            try {
                val bytes = contentResolver.openInputStream(uri)?.use { it.readBytes() }
                if (bytes != null) {
                    val base64 = Base64.encodeToString(bytes, Base64.NO_WRAP)
                    withContext(Dispatchers.Main) {
                        val js = "window.loadNifFromBase64(" +
                            org.json.JSONObject.quote(base64) + ")"
                        webView.evaluateJavascript(js, null)
                    }
                }
            } catch (e: Exception) {
                withContext(Dispatchers.Main) {
                    Toast.makeText(
                        this@MainActivity,
                        "อ่านไฟล์ล้มเหลว: ${e.message}",
                        Toast.LENGTH_LONG
                    ).show()
                }
            }
        }
    }

    inner class AndroidBridge {
        @JavascriptInterface
        fun onLoadSuccess() {
            runOnUiThread {
                Toast.makeText(this@MainActivity, "โหลดโมเดลสำเร็จ!", Toast.LENGTH_SHORT).show()
            }
        }

        @JavascriptInterface
        fun onLoadError(msg: String) {
            runOnUiThread {
                Toast.makeText(this@MainActivity, "แสดงผลไม่ได้: $msg", Toast.LENGTH_LONG).show()
            }
        }
    }
}
