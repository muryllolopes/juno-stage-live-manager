package com.junostage.livemanager

import android.Manifest
import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothManager
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanFilter
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.ParcelUuid
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.webkit.WebViewAssetLoader
import org.json.JSONObject

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var midiBridge: JunoMidiBridge
    private val mainHandler = Handler(Looper.getMainLooper())

    private var isFullscreen = true
    private var lastBackPressAt = 0L

    private var pendingExportJson: String? = null
    private var pendingFileChooserCallback: ValueCallback<Array<Uri>>? = null

    private var bleScannerCallback: ScanCallback? = null
    private val discoveredBleDevices = linkedMapOf<String, BluetoothDevice>()

    private val createJsonDocLauncher =
        registerForActivityResult(ActivityResultContracts.CreateDocument("application/json")) { uri ->
            val payload = pendingExportJson
            pendingExportJson = null
            if (uri == null || payload == null) return@registerForActivityResult
            try {
                contentResolver.openOutputStream(uri)?.use { out ->
                    out.write(payload.toByteArray(Charsets.UTF_8))
                }
                Toast.makeText(this, "Backup salvo com sucesso.", Toast.LENGTH_SHORT).show()
            } catch (_: Exception) {
                Toast.makeText(this, "Falha ao salvar o arquivo.", Toast.LENGTH_SHORT).show()
            }
        }

    private val openJsonDocLauncher =
        registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
            val cb = pendingFileChooserCallback
            pendingFileChooserCallback = null
            cb?.onReceiveValue(if (uri != null) arrayOf(uri) else null)
        }

    private val requestBlePermsLauncher =
        registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { results ->
            if (results.values.all { it }) {
                showBleMidiPicker()
            } else {
                Toast.makeText(
                    this,
                    "Permissão de Bluetooth necessária para conectar pedal BLE MIDI.",
                    Toast.LENGTH_LONG
                ).show()
            }
        }

    inner class AndroidAppBridge {
        @JavascriptInterface
        fun saveJsonFile(suggestedName: String, content: String) {
            mainHandler.post {
                pendingExportJson = content
                createJsonDocLauncher.launch(suggestedName.ifBlank { "juno_stage_backup.json" })
            }
        }

        @JavascriptInterface
        fun toggleFullscreen() {
            mainHandler.post {
                isFullscreen = !isFullscreen
                applySystemBars()
            }
        }

        @JavascriptInterface
        fun openBleMidi() {
            mainHandler.post { ensureBlePermissionsAndScan() }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        applySystemBars()

        webView = WebView(this).apply {
            setBackgroundColor(Color.parseColor("#0a0a0b"))
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.databaseEnabled = true
            settings.allowFileAccess = false
            settings.allowContentAccess = true
            settings.mediaPlaybackRequiresUserGesture = false
            settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            settings.useWideViewPort = true
            settings.loadWithOverviewMode = true
        }
        setContentView(webView)

        midiBridge = JunoMidiBridge(
            context = this,
            onPortsChanged = {
                webView.evaluateJavascript("window.__androidMidiStateChanged && window.__androidMidiStateChanged()", null)
            },
            onMidiMessage = { portId, bytes ->
                val arrLiteral = bytes.joinToString(prefix = "[", postfix = "]", separator = ",") {
                    (it.toInt() and 0xFF).toString()
                }
                webView.evaluateJavascript(
                    "window.__androidMidiReceive && window.__androidMidiReceive(${JSONObject.quote(portId)}, $arrLiteral)",
                    null
                )
            }
        )

        webView.addJavascriptInterface(midiBridge, "AndroidMidi")
        webView.addJavascriptInterface(AndroidAppBridge(), "AndroidApp")

        val assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView,
                request: WebResourceRequest
            ): WebResourceResponse? {
                return assetLoader.shouldInterceptRequest(request.url)
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>,
                fileChooserParams: FileChooserParams?
            ): Boolean {
                pendingFileChooserCallback?.onReceiveValue(null)
                pendingFileChooserCallback = filePathCallback
                openJsonDocLauncher.launch(arrayOf("application/json", "text/*", "*/*"))
                return true
            }
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                val now = System.currentTimeMillis()
                if (now - lastBackPressAt < 2000L) {
                    finish()
                } else {
                    lastBackPressAt = now
                    Toast.makeText(
                        this@MainActivity,
                        "Toque em Voltar novamente para sair do Juno Live.",
                        Toast.LENGTH_SHORT
                    ).show()
                }
            }
        })

        midiBridge.start()
        webView.loadUrl("https://appassets.androidplatform.net/assets/www/index.html")
    }

    override fun onResume() {
        super.onResume()
        applySystemBars()
    }

    override fun onDestroy() {
        stopBleScan()
        midiBridge.release()
        webView.destroy()
        super.onDestroy()
    }

    private fun applySystemBars() {
        val controller = WindowInsetsControllerCompat(window, window.decorView)
        if (isFullscreen) {
            controller.systemBarsBehavior =
                WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            controller.hide(WindowInsetsCompat.Type.systemBars())
        } else {
            controller.show(WindowInsetsCompat.Type.systemBars())
        }
    }

    private fun ensureBlePermissionsAndScan() {
        val perms = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            arrayOf(Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT)
        } else {
            arrayOf(Manifest.permission.ACCESS_FINE_LOCATION)
        }

        val missing = perms.filter {
            ContextCompat.checkSelfPermission(this, it) != PackageManager.PERMISSION_GRANTED
        }
        if (missing.isEmpty()) {
            showBleMidiPicker()
        } else {
            requestBlePermsLauncher.launch(missing.toTypedArray())
        }
    }

    @SuppressLint("MissingPermission")
    private fun showBleMidiPicker() {
        val btManager = getSystemService(BLUETOOTH_SERVICE) as? BluetoothManager
        val adapter: BluetoothAdapter? = btManager?.adapter
        if (adapter == null || !adapter.isEnabled) {
            Toast.makeText(this, "Ative o Bluetooth do tablet primeiro.", Toast.LENGTH_LONG).show()
            return
        }

        discoveredBleDevices.clear()
        adapter.bondedDevices?.forEach { dev ->
            if (dev.type == BluetoothDevice.DEVICE_TYPE_LE || dev.type == BluetoothDevice.DEVICE_TYPE_DUAL) {
                discoveredBleDevices[dev.address] = dev
            }
        }

        val scanner = adapter.bluetoothLeScanner
        val filter = ScanFilter.Builder()
            .setServiceUuid(ParcelUuid.fromString(BLE_MIDI_SERVICE_UUID))
            .build()
        val settings = ScanSettings.Builder()
            .setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY)
            .build()

        val listLabels = mutableListOf<String>()
        val listDevices = mutableListOf<BluetoothDevice>()
        val adapterUi = android.widget.ArrayAdapter(
            this,
            android.R.layout.simple_list_item_1,
            listLabels
        )

        fun rebuildItems() {
            listLabels.clear()
            listDevices.clear()
            discoveredBleDevices.values.forEach { dev ->
                val label = "${dev.name ?: "Pedal BLE MIDI"} (${dev.address})"
                listLabels.add(label)
                listDevices.add(dev)
            }
            if (listLabels.isEmpty()) {
                listLabels.add("Procurando pedais BLE MIDI próximos...")
            }
            adapterUi.notifyDataSetChanged()
        }
        rebuildItems()

        val dialog = AlertDialog.Builder(this)
            .setTitle("Pedal Bluetooth MIDI (BLE)")
            .setAdapter(adapterUi) { _, which ->
                val target = listDevices.getOrNull(which) ?: return@setAdapter
                stopBleScan()
                Toast.makeText(this, "Conectando a ${target.name ?: target.address}...", Toast.LENGTH_SHORT).show()
                midiBridge.openBluetoothDevice(target) { ok, info ->
                    val msg = if (ok) "BLE MIDI conectado: $info" else info
                    Toast.makeText(this, msg, Toast.LENGTH_LONG).show()
                }
            }
            .setNegativeButton("Fechar") { _, _ -> stopBleScan() }
            .setOnDismissListener { stopBleScan() }
            .create()

        val callback = object : ScanCallback() {
            override fun onScanResult(callbackType: Int, result: ScanResult) {
                val dev = result.device ?: return
                if (!discoveredBleDevices.containsKey(dev.address)) {
                    discoveredBleDevices[dev.address] = dev
                    mainHandler.post {
                        if (dialog.isShowing) rebuildItems()
                    }
                }
            }
        }

        bleScannerCallback = callback
        try {
            scanner?.startScan(listOf(filter), settings, callback)
        } catch (_: Exception) {
        }
        mainHandler.postDelayed({ stopBleScan() }, 8000L)
        dialog.show()
    }

    @SuppressLint("MissingPermission")
    private fun stopBleScan() {
        val cb = bleScannerCallback ?: return
        bleScannerCallback = null
        val btManager = getSystemService(BLUETOOTH_SERVICE) as? BluetoothManager
        try {
            btManager?.adapter?.bluetoothLeScanner?.stopScan(cb)
        } catch (_: Exception) {
        }
    }

    companion object {
        private const val BLE_MIDI_SERVICE_UUID = "03B80E5A-EDE8-4B33-A751-6CE34EC4C700"
    }
}
