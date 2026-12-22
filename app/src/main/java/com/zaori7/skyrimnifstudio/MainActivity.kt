package com.zaori7.skyrimnifstudio

import android.app.Activity
import android.os.Bundle
import android.content.Intent
import android.webkit.*
import android.net.Uri
import android.provider.DocumentsContract
import android.util.Base64
import android.view.View
class MainActivity : Activity() {

    private lateinit var webView: WebView
    private var fileCallback: ValueCallback<Array<Uri>>? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        webView = WebView(this)

        webView.settings.javaScriptEnabled = true
        webView.settings.domStorageEnabled = true
        webView.settings.allowFileAccess = true
        webView.settings.allowContentAccess = true

        webView.addJavascriptInterface(object {
            @JavascriptInterface
            fun setFolder(kind: String) {
                if (kind != "mesh" && kind != "texture") return
                runOnUiThread {
                    startActivityForResult(
                        Intent(Intent.ACTION_OPEN_DOCUMENT_TREE),
                        if (kind == "mesh") 101 else 102
                    )
                }
            }

            @JavascriptInterface
            fun readTexture(path: String): String? {
                return try {
                    val saved = getPreferences(MODE_PRIVATE).getString("texture", null) ?: return null
                    val treeUri = Uri.parse(saved)
                    val treeDocId = DocumentsContract.getTreeDocumentId(treeUri)
                    val norm = path.replace("\\", "/").trimStart('/')
                    val candidates = listOf(
                        norm,
                        norm.substringAfter("textures/", norm),
                        "textures/" + norm.substringAfterLast('/')
                    ).distinct()
                    for (rel in candidates) {
                        val docUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, "$treeDocId/$rel")
                        try {
                            contentResolver.openInputStream(docUri)?.use { input ->
                                return Base64.encodeToString(input.readBytes(), Base64.NO_WRAP)
                            }
                        } catch (_: Exception) {}
                    }
                    null
                } catch (e: Exception) { null }
            }
        }, "Android")

        webView.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                view: WebView?,
                callback: ValueCallback<Array<Uri>>?,
                params: FileChooserParams?
            ): Boolean {
                fileCallback?.onReceiveValue(null)
                fileCallback = callback

                val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = "*/*"
                    putExtra(
                        Intent.EXTRA_ALLOW_MULTIPLE,
                        params?.mode == FileChooserParams.MODE_OPEN_MULTIPLE
                    )
                }

                val isTexture = params?.acceptTypes?.any { it.contains("dds") } == true
                val key = if (isTexture) "texture" else "mesh"
                val saved = getPreferences(MODE_PRIVATE).getString(key, null)
                if (saved != null && android.os.Build.VERSION.SDK_INT >= 26) {
                    val tree = Uri.parse(saved)
                    intent.putExtra(
                        DocumentsContract.EXTRA_INITIAL_URI,
                        DocumentsContract.buildDocumentUriUsingTree(
                            tree, DocumentsContract.getTreeDocumentId(tree)
                        )
                    )
                }

                startActivityForResult(intent, 100)
                return true
            }
        }

            setContentView(webView)

    webView.loadUrl("file:///android_asset/index.html")

    // ===== ซ่อน status bar & รองรับ fullscreen =====
    window.decorView.systemUiVisibility = (
        android.view.View.SYSTEM_UI_FLAG_LAYOUT_STABLE
        or android.view.View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
        or android.view.View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
        or android.view.View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
        or android.view.View.SYSTEM_UI_FLAG_FULLSCREEN
        or android.view.View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
    )
}

    @Deprecated("Legacy file chooser callback")
    override fun onActivityResult(
        requestCode: Int,
        resultCode: Int,
        data: Intent?
    ) {
        super.onActivityResult(requestCode, resultCode, data)

        if (requestCode == 101 || requestCode == 102) {
            val tree = data?.data
            if (resultCode == RESULT_OK && tree != null) {
                contentResolver.takePersistableUriPermission(
                    tree, Intent.FLAG_GRANT_READ_URI_PERMISSION
                )
                val key = if (requestCode == 101) "mesh" else "texture"
                getPreferences(MODE_PRIVATE).edit().putString(key, tree.toString()).apply()
            }
        }

        if (requestCode == 100) {
            val clip = data?.clipData
            val result: Array<Uri>? = when {
                resultCode != RESULT_OK -> null
                clip != null -> Array(clip.itemCount) { clip.getItemAt(it).uri }
                else -> data?.data?.let { arrayOf(it) }
            }

            fileCallback?.onReceiveValue(result)
            fileCallback = null
        }
    }

    override fun onDestroy() {
        webView.destroy()
        super.onDestroy()
    }
}