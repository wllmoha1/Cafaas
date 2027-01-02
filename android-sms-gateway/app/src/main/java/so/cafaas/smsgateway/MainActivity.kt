package so.cafaas.smsgateway

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.widget.ArrayAdapter
import android.widget.Button
import android.widget.EditText
import android.widget.Spinner
import android.widget.TextView
import android.widget.Toast

class MainActivity : Activity() {
    private lateinit var prefs: SmsGatewayPrefs
    private lateinit var tvStatusPill: TextView
    private lateinit var tvSentCount: TextView
    private lateinit var tvFailedCount: TextView
    private lateinit var tvConnState: TextView
    private lateinit var tvSimSummary: TextView
    private lateinit var tvPermStatus: TextView
    private lateinit var tvLogs: TextView
    private lateinit var etServerUrl: EditText
    private lateinit var etGatewayKey: EditText
    private lateinit var spSimSlot: Spinner
    private lateinit var etTestPhone: EditText
    private lateinit var btnTestSms: Button

    private val statusReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            renderState()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)
        prefs = SmsGatewayPrefs(this)

        tvStatusPill = findViewById(R.id.tvStatusPill)
        tvSentCount = findViewById(R.id.tvSentCount)
        tvFailedCount = findViewById(R.id.tvFailedCount)
        tvConnState = findViewById(R.id.tvConnState)
        tvSimSummary = findViewById(R.id.tvSimSummary)
        tvPermStatus = findViewById(R.id.tvPermStatus)
        tvLogs = findViewById(R.id.tvLogs)
        etServerUrl = findViewById(R.id.etServerUrl)
        etGatewayKey = findViewById(R.id.etGatewayKey)
        spSimSlot = findViewById(R.id.spSimSlot)
        etTestPhone = findViewById(R.id.etTestPhone)
        btnTestSms = findViewById(R.id.btnTestSms)

        val simOptions = listOf("Default (SIM-ka caadiga ah)", "SIM 1", "SIM 2")
        spSimSlot.adapter = ArrayAdapter(this, android.R.layout.simple_spinner_dropdown_item, simOptions)

        etServerUrl.setText(prefs.serverUrl)
        etGatewayKey.setText(prefs.gatewayKey)
        spSimSlot.setSelection(prefs.defaultSimSlot.coerceIn(0, 2))

        findViewById<Button>(R.id.btnStart).setOnClickListener { saveAndStart() }
        findViewById<Button>(R.id.btnStop).setOnClickListener {
            SmsGatewayService.stop(this)
            toast("Adeeggii waa la joojiyay.")
            renderState()
        }
        findViewById<Button>(R.id.btnGrantPerms).setOnClickListener { requestNeededPermissions() }
        findViewById<Button>(R.id.btnBattery).setOnClickListener { openBatteryExemption() }
        btnTestSms.setOnClickListener { sendLocalTestSms() }
        findViewById<TextView>(R.id.tvClearLogs).setOnClickListener {
            prefs.clearLogs()
            renderState()
        }

        renderState()
    }

    override fun onStart() {
        super.onStart()
        val filter = IntentFilter(SmsGatewayService.ACTION_STATUS_UPDATE)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            registerReceiver(statusReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
        } else {
            registerReceiver(statusReceiver, filter)
        }
        renderState()
    }

    override fun onStop() {
        super.onStop()
        try {
            unregisterReceiver(statusReceiver)
        } catch (_: Throwable) {
            // ignore
        }
    }

    private fun saveAndStart() {
        val url = SmsGatewayPrefs.normalizeServerUrl(etServerUrl.text.toString())
        etServerUrl.setText(url)
        val key = etGatewayKey.text.toString().trim()
        val slot = spSimSlot.selectedItemPosition.coerceIn(0, 2)

        if (!url.startsWith("https://")) {
            toast("Server URL waa inuu ku bilaabmaa https:// si amnigu u ilaalsanaado.")
            return
        }
        if (key.length < 10) {
            toast("Fadlan ku dheji Gateway API Key-ga Admin Panel-ka.")
            return
        }

        prefs.serverUrl = url
        prefs.gatewayKey = key
        prefs.defaultSimSlot = slot

        if (!SmsSender.hasSendSmsPermission(this)) {
            requestNeededPermissions()
            toast("Fadlan marka hore ogolow SMS permission, ka dibna mar kale taabo Bilow 24/7.")
            return
        }

        SmsGatewayService.start(this)
        toast("CAFAAS SMS Gateway wuu bilaabmay!")
        renderState()
    }

    private fun sendLocalTestSms() {
        val phone = etTestPhone.text.toString().trim()
        if (phone.replace(Regex("\\D"), "").length < 7) {
            toast("Fadlan geli lambar taleefan oo sax ah.")
            return
        }
        if (!SmsSender.hasSendSmsPermission(this)) {
            requestNeededPermissions()
            return
        }
        val slot = spSimSlot.selectedItemPosition.coerceIn(0, 2)
        btnTestSms.isEnabled = false
        btnTestSms.text = "Dirayaa..."
        Thread {
            val res = SmsSender.sendSms(
                this,
                phone,
                "CAFAAS: Tijaabo toos ah oo SIM Card SMS Gateway ah! Wuu shaqeynayaa!",
                slot,
            )
            if (res.ok) {
                prefs.sentCount += 1
                prefs.addLog("Tijaabo LA DIRAY ✓ → $phone")
            } else {
                prefs.failedCount += 1
                prefs.addLog("Tijaabo FASHILMAY ✗ → $phone: ${res.errorMessage}")
            }
            runOnUiThread {
                btnTestSms.isEnabled = true
                btnTestSms.text = "Dir Tijaabo"
                toast(if (res.ok) "Tijaabada SMS waa la diray!" else "Khalad: ${res.errorMessage}")
                renderState()
            }
        }.start()
    }

    private fun requestNeededPermissions() {
        val perms = mutableListOf(
            Manifest.permission.SEND_SMS,
            Manifest.permission.READ_PHONE_STATE,
        )
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            perms.add(Manifest.permission.POST_NOTIFICATIONS)
        }
        val missing = perms.filter { checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }
        if (missing.isEmpty()) {
            toast("Dhammaan ogolaanshaha waa la siiyay ✓")
            renderState()
            return
        }
        requestPermissions(missing.toTypedArray(), REQ_PERMS)
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        renderState()
    }

    @SuppressLint("BatteryLife")
    private fun openBatteryExemption() {
        try {
            val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
            if (pm.isIgnoringBatteryOptimizations(packageName)) {
                toast("Battery Optimization hore ayuu uga saaran yahay ✓")
                return
            }
            val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
                data = Uri.parse("package:$packageName")
            }
            startActivity(intent)
        } catch (_: Throwable) {
            try {
                startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
            } catch (_: Throwable) {
                toast("Tag Settings → Battery → CAFAAS SMS → Unrestricted.")
            }
        }
    }

    private fun renderState() {
        val active = SmsGatewayService.isRunning
        val sse = SmsGatewayService.sseConnected
        val err = SmsGatewayService.lastError

        // Keep URL input synced when Auto-Discovery switches to a fresh tunnel URL
        val savedUrl = prefs.serverUrl
        if (!etServerUrl.hasFocus() && etServerUrl.text.toString() != savedUrl) {
            etServerUrl.setText(savedUrl)
        }

        tvStatusPill.text = when {
            active && sse -> "● Shaqeynaya 24/7 — Xiriir toos ah (SSE)"
            active -> "● Shaqeynaya — Dib ugu xirmaya server-ka..."
            err != null -> "● Joogsaday — $err"
            else -> "● Waa joogsaday"
        }
        tvConnState.text = when {
            active && sse -> "SSE ✓"
            active -> "POLL"
            else -> "OFF"
        }
        tvSentCount.text = prefs.sentCount.toString()
        tvFailedCount.text = prefs.failedCount.toString()
        tvSimSummary.text = "SIM: ${SmsSender.getSimSummary(this)}"

        val smsOk = SmsSender.hasSendSmsPermission(this)
        val phoneOk = SmsSender.hasPhoneStatePermission(this)
        val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
        val batOk = pm.isIgnoringBatteryOptimizations(packageName)
        tvPermStatus.text = buildString {
            append(if (smsOk) "SEND_SMS ✓" else "SEND_SMS ✗")
            append("  •  ")
            append(if (phoneOk) "SIM Info ✓" else "SIM Info (ikhtiyaari)")
            append("  •  ")
            append(if (batOk) "Battery Unlimited ✓" else "Battery Restricted!")
        }

        tvLogs.text = prefs.getLogsText()
    }

    private fun toast(msg: String) {
        Toast.makeText(this, msg, Toast.LENGTH_LONG).show()
    }

    companion object {
        private const val REQ_PERMS = 1001
    }
}
