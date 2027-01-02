package so.cafaas.smsgateway

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.util.concurrent.atomic.AtomicBoolean

class SmsGatewayService : Service() {
    private lateinit var prefs: SmsGatewayPrefs
    private val running = AtomicBoolean(false)
    private val draining = AtomicBoolean(false)
    private val sentTimestamps = ArrayDeque<Long>()

    @Volatile private var sseThread: Thread? = null
    @Volatile private var pollThread: Thread? = null
    @Volatile private var currentSseConn: HttpURLConnection? = null
    @Volatile private var wakeLock: PowerManager.WakeLock? = null

    @Volatile private var serverDelaySec = 3
    @Volatile private var serverMaxPerMin = 15
    @Volatile private var serverDefaultSlot = 0
    @Volatile private var lastDiscoveryMs = 0L

    override fun onCreate() {
        super.onCreate()
        prefs = SmsGatewayPrefs(this)
        ensureNotificationChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            prefs.enabled = false
            prefs.addLog("Adeegga SIM SMS Gateway waa la joojiyay.")
            stopWorkers()
            stopForegroundCompat()
            stopSelf()
            return START_NOT_STICKY
        }

        // Always enter foreground immediately to satisfy Android 12+ strict requirements
        startForegroundCompat("Wuxuu ku xirmayaa CAFAAS...")

        if (prefs.gatewayKey.isBlank()) {
            prefs.enabled = false
            lastError = "Gateway API Key wali lama gelin."
            prefs.addLog("Khalad: Gateway API Key waa madhan yahay.")
            emitStatus()
            stopForegroundCompat()
            stopSelf()
            return START_NOT_STICKY
        }

        prefs.enabled = true
        if (running.compareAndSet(false, true)) {
            isRunning = true
            lastError = null
            acquireWakeLock()
            prefs.addLog("SIM SMS Gateway wuxuu u bilaabmay 24/7 → ${prefs.serverUrl}")
            updateNotification("Online — Sugaya SMS-yada CAFAAS...")
            emitStatus()

            sseThread = Thread({ runSseLoop() }, "cafaas-sse").apply {
                isDaemon = true
                start()
            }
            pollThread = Thread({ runPollLoop() }, "cafaas-poll").apply {
                isDaemon = true
                start()
            }
        } else {
            // Wake immediate check on re-start
            triggerImmediateDrain()
        }

        return START_STICKY
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        super.onTaskRemoved(rootIntent)
        if (prefs.enabled && prefs.gatewayKey.isNotBlank()) {
            start(this)
        }
    }

    override fun onDestroy() {
        stopWorkers()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun stopWorkers() {
        running.set(false)
        isRunning = false
        sseConnected = false
        try {
            currentSseConn?.disconnect()
        } catch (_: Throwable) {
            // ignore
        }
        sseThread?.interrupt()
        pollThread?.interrupt()
        sseThread = null
        pollThread = null
        releaseWakeLock()
        emitStatus()
    }

    private fun acquireWakeLock() {
        try {
            val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
            if (wakeLock == null) {
                wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "cafaas:smsgateway")
            }
            if (wakeLock?.isHeld != true) {
                wakeLock?.acquire()
            }
        } catch (_: Throwable) {
            // Non-fatal
        }
    }

    private fun releaseWakeLock() {
        try {
            if (wakeLock?.isHeld == true) {
                wakeLock?.release()
            }
        } catch (_: Throwable) {
            // Non-fatal
        }
    }

    private fun buildDeviceQuery(): String {
        val (battery, charging) = SmsSender.getBatteryStatus(this)
        val model = "${Build.MANUFACTURER} ${Build.MODEL}".trim()
        val simInfo = SmsSender.getSimSummary(this)
        val parts = mutableListOf(
            "deviceName=${enc(model)}",
            "charging=${charging}",
            "simInfo=${enc(simInfo)}",
            "simSlot=${prefs.defaultSimSlot}",
            "appVersion=1.0.0",
        )
        if (battery >= 0) parts.add("battery=$battery")
        return parts.joinToString("&")
    }

    private fun runSseLoop() {
        var backoffMs = 3_000L
        while (running.get()) {
            var conn: HttpURLConnection? = null
            try {
                val url = URL("${prefs.serverUrl}/api/sms-gateway/stream?${buildDeviceQuery()}")
                conn = (url.openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    connectTimeout = 15_000
                    readTimeout = 60_000
                    setRequestProperty("Accept", "text/event-stream")
                    setRequestProperty("Cache-Control", "no-cache")
                    setRequestProperty("X-Gateway-Key", prefs.gatewayKey)
                }
                currentSseConn = conn

                val code = conn.responseCode
                if (code == 401) {
                    lastError = "Gateway Key ma saxna (HTTP 401)."
                    sseConnected = false
                    prefs.addLog("HTTP 401: Hubi Gateway API Key-ga Admin Panel-ka.")
                    updateNotification("Khalad: Gateway Key ma saxna")
                    emitStatus()
                    sleepQuiet(15_000)
                    continue
                }
                if (code == 530 || code == 502 || code == 503 || code == 404) {
                    discoverLatestServerUrl(force = true)
                    throw IllegalStateException("SSE HTTP $code (raadinaya URL cusub...)")
                }
                if (code !in 200..299) {
                    throw IllegalStateException("SSE HTTP $code")
                }

                sseConnected = true
                lastError = null
                backoffMs = 3_000L
                updateNotification("Online (SSE 0ms) — Sugaya SMS-yada CAFAAS")
                prefs.addLog("SSE toos ah wuu xirmay (0ms push!).")
                emitStatus()

                // Catch anything queued while offline
                triggerImmediateDrain()

                val reader = BufferedReader(InputStreamReader(conn.inputStream, Charsets.UTF_8))
                var lastEvent = ""
                while (running.get()) {
                    val line = reader.readLine() ?: break
                    if (line.startsWith("event:")) {
                        lastEvent = line.substring(6).trim()
                    } else if (line.startsWith("data:") && lastEvent == "sms_queued") {
                        triggerImmediateDrain()
                        lastEvent = ""
                    } else if (line.isBlank()) {
                        lastEvent = ""
                    }
                }
            } catch (t: Throwable) {
                sseConnected = false
                if (running.get()) {
                    lastError = t.message ?: "SSE connection error"
                    discoverLatestServerUrl(force = false)
                    emitStatus()
                    sleepQuiet(backoffMs)
                    backoffMs = minOf(30_000L, backoffMs * 2L)
                }
            } finally {
                sseConnected = false
                try {
                    conn?.disconnect()
                } catch (_: Throwable) {
                    // ignore
                }
                if (currentSseConn === conn) currentSseConn = null
            }
        }
    }

    private fun discoverLatestServerUrl(force: Boolean): Boolean {
        val now = System.currentTimeMillis()
        if (!force && now - lastDiscoveryMs < 20_000L) return false
        lastDiscoveryMs = now
        for (ptr in SmsGatewayPrefs.DISCOVERY_URLS) {
            try {
                val url = URL("$ptr?t=$now")
                val conn = (url.openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    connectTimeout = 8_000
                    readTimeout = 8_000
                    setRequestProperty("Accept", "application/json")
                    setRequestProperty("Cache-Control", "no-cache")
                }
                val body = try {
                    if (conn.responseCode !in 200..299) continue
                    conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
                } finally {
                    conn.disconnect()
                }
                val cleanBody = body.removePrefix("\uFEFF").trimStart()
                val candidate = SmsGatewayPrefs.normalizeServerUrl(JSONObject(cleanBody).optString("apiUrl", ""))
                if (!SmsGatewayPrefs.isTrustedServerUrl(candidate)) continue

                // Confirm candidate actually responds healthy before switching
                val hConn = (URL("$candidate/api/health").openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    connectTimeout = 8_000
                    readTimeout = 8_000
                }
                val ok = try {
                    hConn.responseCode in 200..299 &&
                        hConn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }.contains("CAFAAS")
                } finally {
                    hConn.disconnect()
                }
                if (ok && candidate != prefs.serverUrl) {
                    prefs.serverUrl = candidate
                    lastError = null
                    prefs.addLog("URL cusub si otomaatig ah ayaa loo helay ✓ → $candidate")
                    emitStatus()
                    return true
                }
            } catch (_: Throwable) {
                // Try next discovery URL
            }
        }
        return false
    }

    private fun runPollLoop() {
        discoverLatestServerUrl(force = true)
        while (running.get()) {
            try {
                flushPendingAcks()
                pollAndDrain()
            } catch (t: Throwable) {
                if (running.get()) {
                    lastError = t.message ?: "Poll error"
                    discoverLatestServerUrl(force = false)
                    emitStatus()
                }
            }
            sleepQuiet(if (sseConnected) 10_000L else 4_000L)
        }
    }

    private fun triggerImmediateDrain() {
        if (!running.get()) return
        Thread({
            try {
                flushPendingAcks()
                pollAndDrain()
            } catch (_: Throwable) {
                // Poll loop will retry
            }
        }, "cafaas-drain").apply {
            isDaemon = true
            start()
        }
    }

    private fun pollAndDrain() {
        if (!draining.compareAndSet(false, true)) return
        try {
            val res = httpGetJson("${prefs.serverUrl}/api/sms-gateway/pending?${buildDeviceQuery()}")
            if (res.code == 401) {
                lastError = "Gateway Key ma saxna (401)."
                emitStatus()
                return
            }
            if (res.code == 530 || res.code == 502 || res.code == 503 || res.code == 404) {
                discoverLatestServerUrl(force = true)
                return
            }
            if (res.code !in 200..299) return

            val json = JSONObject(res.body)
            serverDelaySec = json.optInt("delaySeconds", serverDelaySec).coerceIn(1, 30)
            serverMaxPerMin = json.optInt("maxPerMinute", serverMaxPerMin).coerceIn(1, 40)
            serverDefaultSlot = json.optInt("defaultSimSlot", 0).coerceIn(0, 2)

            val items = json.optJSONArray("items") ?: JSONArray()
            for (i in 0 until items.length()) {
                if (!running.get()) break
                val item = items.optJSONObject(i) ?: continue
                val id = item.optString("id")
                val toPhone = item.optString("to_phone")
                val message = item.optString("message")
                val template = item.optString("template", "SMS")
                val itemSlot = item.optInt("sim_slot", 0)
                if (id.isBlank() || toPhone.isBlank()) continue

                if (prefs.isProcessed(id)) {
                    // Already sent locally; never duplicate SMS!
                    continue
                }

                // Sliding 60-second anti-spam rate cap
                waitForRateWindow()
                if (!running.get()) break

                val chosenSlot = when {
                    itemSlot == 1 || itemSlot == 2 -> itemSlot
                    prefs.defaultSimSlot == 1 || prefs.defaultSimSlot == 2 -> prefs.defaultSimSlot
                    else -> serverDefaultSlot
                }

                prefs.addLog("Diraya ($template) → $toPhone (SIM ${if (chosenSlot == 0) "default" else chosenSlot})...")
                emitStatus()

                val sendRes = SmsSender.sendSms(this, toPhone, message, chosenSlot)
                prefs.markProcessed(id)
                synchronized(sentTimestamps) {
                    sentTimestamps.addLast(System.currentTimeMillis())
                }

                if (sendRes.ok) {
                    prefs.sentCount += 1
                    prefs.addLog("LA DIRAY ✓ → $toPhone")
                    updateNotification("Online — La diray: ${prefs.sentCount}")
                } else {
                    prefs.failedCount += 1
                    prefs.addLog("FASHILMAY ✗ → $toPhone: ${sendRes.errorMessage}")
                }
                emitStatus()

                val acked = sendAck(id, sendRes.ok, sendRes.externalId, sendRes.errorMessage, sendRes.usedSlot)
                if (!acked) {
                    prefs.enqueuePendingAck(id, sendRes.ok, sendRes.externalId, sendRes.errorMessage, sendRes.usedSlot)
                }

                if (i < items.length() - 1 && running.get()) {
                    sleepQuiet(serverDelaySec * 1000L)
                }
            }
        } finally {
            draining.set(false)
        }
    }

    private fun waitForRateWindow() {
        while (running.get()) {
            val waitMs: Long = synchronized(sentTimestamps) {
                val now = System.currentTimeMillis()
                while (sentTimestamps.isNotEmpty() && now - sentTimestamps.first() > 60_000L) {
                    sentTimestamps.removeFirst()
                }
                if (sentTimestamps.size < serverMaxPerMin) {
                    0L
                } else {
                    maxOf(500L, 60_000L - (now - sentTimestamps.first()))
                }
            }
            if (waitMs <= 0L) return
            sleepQuiet(minOf(waitMs, 5_000L))
        }
    }

    private fun flushPendingAcks() {
        val list = prefs.getPendingAcks()
        for (item in list) {
            val id = item.optString("id")
            val ok = item.optBoolean("ok", false)
            val extId = if (item.has("externalId")) item.optString("externalId") else null
            val err = if (item.has("errorMessage")) item.optString("errorMessage") else null
            val slot = item.optInt("simSlot", 0)
            if (sendAck(id, ok, extId, err, slot)) {
                prefs.removePendingAck(id)
            }
        }
    }

    private fun sendAck(
        id: String,
        ok: Boolean,
        externalId: String?,
        errorMessage: String?,
        simSlot: Int,
    ): Boolean {
        return try {
            val (battery, charging) = SmsSender.getBatteryStatus(this)
            val payload = JSONObject().apply {
                put("ok", ok)
                put("status", if (ok) "SENT" else "FAILED")
                if (externalId != null) put("externalId", externalId)
                if (errorMessage != null) put("errorMessage", errorMessage)
                put("simSlot", simSlot)
                put("deviceName", "${Build.MANUFACTURER} ${Build.MODEL}".trim())
                if (battery >= 0) put("battery", battery)
                put("charging", charging)
                put("simInfo", SmsSender.getSimSummary(this@SmsGatewayService))
            }
            val code = httpPostJson("${prefs.serverUrl}/api/sms-gateway/ack/$id", payload.toString())
            code in 200..299
        } catch (_: Throwable) {
            false
        }
    }

    private data class HttpResp(val code: Int, val body: String)

    private fun httpGetJson(urlStr: String): HttpResp {
        val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            connectTimeout = 15_000
            readTimeout = 15_000
            setRequestProperty("Accept", "application/json")
            setRequestProperty("X-Gateway-Key", prefs.gatewayKey)
        }
        return try {
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val body = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: ""
            HttpResp(code, body)
        } finally {
            conn.disconnect()
        }
    }

    private fun httpPostJson(urlStr: String, jsonBody: String): Int {
        val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            doOutput = true
            connectTimeout = 15_000
            readTimeout = 15_000
            setRequestProperty("Content-Type", "application/json")
            setRequestProperty("X-Gateway-Key", prefs.gatewayKey)
        }
        return try {
            OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use {
                it.write(jsonBody)
                it.flush()
            }
            conn.responseCode
        } finally {
            conn.disconnect()
        }
    }

    private fun sleepQuiet(ms: Long) {
        try {
            Thread.sleep(ms)
        } catch (_: InterruptedException) {
            // Wake cleanly
        }
    }

    private fun enc(value: String): String = URLEncoder.encode(value, "UTF-8")

    private fun ensureNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val mgr = getSystemService(NotificationManager::class.java)
            val ch = NotificationChannel(
                CHANNEL_ID,
                getString(R.string.notif_channel_name),
                NotificationManager.IMPORTANCE_LOW,
            ).apply {
                description = getString(R.string.notif_channel_desc)
                setShowBadge(false)
            }
            mgr.createNotificationChannel(ch)
        }
    }

    @Suppress("DEPRECATION")
    private fun buildNotification(text: String): Notification {
        val pi = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(this, CHANNEL_ID)
        } else {
            Notification.Builder(this)
        }
        return builder
            .setContentTitle("CAFAAS SIM SMS Gateway")
            .setContentText(text)
            .setSmallIcon(R.drawable.ic_launcher)
            .setContentIntent(pi)
            .setOngoing(true)
            .build()
    }

    private fun startForegroundCompat(text: String) {
        val notif = buildNotification(text)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        } else {
            startForeground(NOTIF_ID, notif)
        }
    }

    private fun updateNotification(text: String) {
        try {
            val mgr = getSystemService(NotificationManager::class.java)
            mgr.notify(NOTIF_ID, buildNotification(text))
        } catch (_: Throwable) {
            // ignore
        }
    }

    @Suppress("DEPRECATION")
    private fun stopForegroundCompat() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            stopForeground(STOP_FOREGROUND_REMOVE)
        } else {
            stopForeground(true)
        }
    }

    private fun emitStatus() {
        sendBroadcast(Intent(ACTION_STATUS_UPDATE).setPackage(packageName))
    }

    companion object {
        const val ACTION_START = "so.cafaas.smsgateway.START"
        const val ACTION_STOP = "so.cafaas.smsgateway.STOP"
        const val ACTION_STATUS_UPDATE = "so.cafaas.smsgateway.STATUS_UPDATE"
        private const val CHANNEL_ID = "cafaas_sms_gateway"
        private const val NOTIF_ID = 4201

        @Volatile var isRunning: Boolean = false
        @Volatile var sseConnected: Boolean = false
        @Volatile var lastError: String? = null

        fun start(context: Context) {
            val intent = Intent(context, SmsGatewayService::class.java).setAction(ACTION_START)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent)
            } else {
                context.startService(intent)
            }
        }

        fun stop(context: Context) {
            val intent = Intent(context, SmsGatewayService::class.java).setAction(ACTION_STOP)
            context.startService(intent)
        }
    }
}
