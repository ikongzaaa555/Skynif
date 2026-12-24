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
            fun saveFile(name: String, data: String) {
                runOnUiThread {
                    pendingSave = Base64.decode(data, Base64.DEFAULT)
                    startActivityForResult(
                        Intent(Intent.ACTION_CREATE_DOCUMENT)
                            .addCategory(Intent.CATEGORY_OPENABLE)
                            .setType("application/octet-stream")
                            .putExtra(Intent.EXTRA_TITLE, name),
                        103
                    )
                }
            }

            @JavascriptInterface
            fun readTexture(path: String): String? = try {
                val baseName = path.replace('\\', '/').substringAfterLast('/')
                readBySavedUri(baseName) ?: findTexture(path)?.let { uri ->
                    contentResolver.openInputStream(uri)?.use {
                        Base64.encodeToString(it.readBytes(), Base64.NO_WRAP)
                    }
                }
            } catch (e: Exception) {
                null
            }

            @JavascriptInterface
            fun readMesh(name: String): String? = try {
                readBySavedUri(name) ?: findMesh(name)?.let { uri ->
                    contentResolver.openInputStream(uri)?.use {
                        Base64.encodeToString(it.readBytes(), Base64.NO_WRAP)
                    }
                }
            } catch (e: Exception) {
                null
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

    // file name -> (path inside the chosen folder, uri); built once per folder
    @Volatile private var textureIndex: Map<String, List<Pair<String, Uri>>>? = null

    private fun buildIndex(): Map<String, List<Pair<String, Uri>>> {
        val index = HashMap<String, MutableList<Pair<String, Uri>>>()
        val saved = getPreferences(MODE_PRIVATE).getString("texture", null) ?: return index
        val tree = Uri.parse(saved)
        val queue = ArrayDeque<Pair<String, String>>()
        queue.add(DocumentsContract.getTreeDocumentId(tree) to "")
        val columns = arrayOf(
            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE
        )
        while (queue.isNotEmpty()) {
            val (id, dir) = queue.removeFirst()
            val children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, id)
            contentResolver.query(children, columns, null, null, null)?.use { c ->
                while (c.moveToNext()) {
                    val name = c.getString(1)?.lowercase() ?: continue
                    if (c.getString(2) == DocumentsContract.Document.MIME_TYPE_DIR) {
                        queue.add(c.getString(0) to "$dir$name/")
                    } else if (name.endsWith(".dds")) {
                        val uri = DocumentsContract.buildDocumentUriUsingTree(tree, c.getString(0))
                        index.getOrPut(name) { mutableListOf() }.add("$dir$name" to uri)
                    }
                }
            }
        }
        return index
    }

    // among files with the same name, prefer the one whose folders match the NIF path
    @Volatile private var meshIndex: Map<String, List<Pair<String, Uri>>>? = null

    private fun buildMeshIndex(): Map<String, List<Pair<String, Uri>>> {
        val index = HashMap<String, MutableList<Pair<String, Uri>>>()
        val saved = getPreferences(MODE_PRIVATE).getString("mesh", null) ?: return index
        val tree = Uri.parse(saved)
        val queue = ArrayDeque<Pair<String, String>>()
        queue.add(DocumentsContract.getTreeDocumentId(tree) to "")
        val columns = arrayOf(
            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE
        )
        while (queue.isNotEmpty()) {
            val (id, dir) = queue.removeFirst()
            val children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, id)
            contentResolver.query(children, columns, null, null, null)?.use { c ->
                while (c.moveToNext()) {
                    val name = c.getString(1)?.lowercase() ?: continue
                    if (c.getString(2) == DocumentsContract.Document.MIME_TYPE_DIR) {
                        queue.add(c.getString(0) to "$dir$name/")
                    } else if (name.endsWith(".nif")) {
                        val uri = DocumentsContract.buildDocumentUriUsingTree(tree, c.getString(0))
                        index.getOrPut(name) { mutableListOf() }.add("$dir$name" to uri)
                    }
                }
            }
        }
        return index
    }

    private fun findMesh(path: String): Uri? {
        val wanted = path.replace('\\', '/').lowercase().split('/').reversed()
        val index = meshIndex ?: buildMeshIndex().also { meshIndex = it }
        return index[wanted.first()]?.maxByOrNull { (found, _) ->
            found.split('/').reversed().zip(wanted).takeWhile { it.first == it.second }.size
        }?.second
    }

    private fun findTexture(path: String): Uri? {
        val wanted = path.replace('\\', '/').lowercase().split('/').reversed()
        val index = textureIndex ?: buildIndex().also { textureIndex = it }
        return index[wanted.first()]?.maxByOrNull { (found, _) ->
            found.split('/').reversed().zip(wanted).takeWhile { it.first == it.second }.size
        }?.second
    }

    // ===== จำ URI ถาวรของไฟล์ที่เคยเลือก (ไม่ต้องตั้งโฟลเดอร์พื้นฐาน) =====
    private fun saveFileUri(name: String, uri: Uri) {
        try {
            contentResolver.takePersistableUriPermission(
                uri, Intent.FLAG_GRANT_READ_URI_PERMISSION
            )
        } catch (_: Exception) {}
        getPreferences(MODE_PRIVATE).edit()
            .putString("uri:${name.lowercase()}", uri.toString())
            .apply()
    }

    private fun readBySavedUri(name: String): String? {
        val saved = getPreferences(MODE_PRIVATE)
            .getString("uri:${name.lowercase()}", null) ?: return null
        return try {
            contentResolver.openInputStream(Uri.parse(saved))?.use {
                Base64.encodeToString(it.readBytes(), Base64.NO_WRAP)
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun getFileName(uri: Uri): String? {
        contentResolver.query(
            uri, arrayOf(DocumentsContract.Document.COLUMN_DISPLAY_NAME), null, null, null
        )?.use { c ->
            if (c.moveToFirst()) return c.getString(0)
        }
        return uri.lastPathSegment?.substringAfterLast('/')
    }

    private var pendingSave: ByteArray? = null

    @Deprecated("Legacy file chooser callback")
    override fun onActivityResult(
        requestCode: Int,
        resultCode: Int,
        data: Intent?
    ) {
        super.onActivityResult(requestCode, resultCode, data)

        if (requestCode == 103) {
            val target = data?.data
            val bytes = pendingSave
            pendingSave = null
            if (resultCode == RESULT_OK && target != null && bytes != null) {
                val ok = try {
                    contentResolver.openOutputStream(target, "wt")?.use { it.write(bytes) } != null
                } catch (e: Exception) {
                    false
                }
                android.widget.Toast.makeText(
                    this, if (ok) "บันทึกไฟล์แล้ว" else "บันทึกไฟล์ไม่สำเร็จ",
                    android.widget.Toast.LENGTH_SHORT
                ).show()
            }
        }

        if (requestCode == 101 || requestCode == 102) {
            val tree = data?.data
            if (resultCode == RESULT_OK && tree != null) {
                contentResolver.takePersistableUriPermission(
                    tree, Intent.FLAG_GRANT_READ_URI_PERMISSION
                )
                val key = if (requestCode == 101) "mesh" else "texture"
                getPreferences(MODE_PRIVATE).edit().putString(key, tree.toString()).apply()
                if (key == "texture") {
                    textureIndex = null
                    webView.evaluateJavascript("autoReload()", null)
                } else {
                    meshIndex = null
                }
            }
        }

        if (requestCode == 100) {
            val clip = data?.clipData
            val result: Array<Uri>? = when {
                resultCode != RESULT_OK -> null
                clip != null -> Array(clip.itemCount) { clip.getItemAt(it).uri }
                else -> data?.data?.let { arrayOf(it) }
            }

            // จดจำตำแหน่งไฟล์ถาวรทุกไฟล์ที่ผู้ใช้เลือก
            result?.forEach { uri ->
                getFileName(uri)?.let { name -> saveFileUri(name, uri) }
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