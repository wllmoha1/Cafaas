package so.cafaas.smsgateway

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

class SmsGatewayPrefs(context: Context) {
    private val prefs = context.getSharedPreferences("cafaas_sms_gw", Context.MODE_PRIVATE)

    var serverUrl: String
        get() {
            val saved = (prefs.getString("server_url", DEFAULT_SERVER_URL) ?: DEFAULT_SERVER_URL).trim()
            val cleaned = normalizeServerUrl(saved)
            return if (cleaned.isBlank() ||
                cleaned.contains("cafaas-api-production.up.railway.app") ||
                cleaned.contains("taught-demographic-raleigh-emphasis.trycloudflare.com")
            ) {
                DEFAULT_SERVER_URL
            } else {
                cleaned
            }
        }
        set(value) = prefs.edit().putString("server_url", normalizeServerUrl(value)).apply()

    var gatewayKey: String
        get() = prefs.getString("gateway_key", "") ?: ""
        set(value) = prefs.edit().putString("gateway_key", value.trim()).apply()

    /** 0 = Default SIM, 1 = SIM 1, 2 = SIM 2 */
    var defaultSimSlot: Int
        get() = prefs.getInt("default_sim_slot", 0)
        set(value) = prefs.edit().putInt("default_sim_slot", if (value in 0..2) value else 0).apply()

    var enabled: Boolean
        get() = prefs.getBoolean("enabled", false)
        set(value) = prefs.edit().putBoolean("enabled", value).apply()

    var sentCount: Int
        get() = prefs.getInt("sent_count", 0)
        set(value) = prefs.edit().putInt("sent_count", value).apply()

    var failedCount: Int
        get() = prefs.getInt("failed_count", 0)
        set(value) = prefs.edit().putInt("failed_count", value).apply()

    @Synchronized
    fun isProcessed(id: String): Boolean {
        val arr = readJsonArray("processed_ids")
        for (i in 0 until arr.length()) {
            if (arr.optString(i) == id) return true
        }
        return false
    }

    @Synchronized
    fun markProcessed(id: String) {
        if (isProcessed(id)) return
        val arr = readJsonArray("processed_ids")
        arr.put(id)
        val trimmed = JSONArray()
        val start = maxOf(0, arr.length() - 250)
        for (i in start until arr.length()) {
            trimmed.put(arr.getString(i))
        }
        prefs.edit().putString("processed_ids", trimmed.toString()).apply()
    }

    @Synchronized
    fun enqueuePendingAck(id: String, ok: Boolean, externalId: String?, errorMessage: String?, simSlot: Int) {
        val arr = readJsonArray("pending_acks")
        val filtered = JSONArray()
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            if (o.optString("id") != id) filtered.put(o)
        }
        val item = JSONObject().apply {
            put("id", id)
            put("ok", ok)
            if (externalId != null) put("externalId", externalId)
            if (errorMessage != null) put("errorMessage", errorMessage)
            put("simSlot", simSlot)
        }
        filtered.put(item)
        prefs.edit().putString("pending_acks", filtered.toString()).apply()
    }

    @Synchronized
    fun getPendingAcks(): List<JSONObject> {
        val arr = readJsonArray("pending_acks")
        val out = ArrayList<JSONObject>(arr.length())
        for (i in 0 until arr.length()) {
            arr.optJSONObject(i)?.let { out.add(it) }
        }
        return out
    }

    @Synchronized
    fun removePendingAck(id: String) {
        val arr = readJsonArray("pending_acks")
        val filtered = JSONArray()
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            if (o.optString("id") != id) filtered.put(o)
        }
        prefs.edit().putString("pending_acks", filtered.toString()).apply()
    }

    @Synchronized
    fun addLog(message: String) {
        val stamp = SimpleDateFormat("HH:mm:ss", Locale.US).format(Date())
        val safe = "[$stamp] ${SmsSender.scrubOtp(message)}"
        val arr = readJsonArray("logs")
        arr.put(safe)
        val trimmed = JSONArray()
        val start = maxOf(0, arr.length() - 35)
        for (i in start until arr.length()) {
            trimmed.put(arr.getString(i))
        }
        prefs.edit().putString("logs", trimmed.toString()).apply()
    }

    @Synchronized
    fun getLogsText(): String {
        val arr = readJsonArray("logs")
        if (arr.length() == 0) return "Wali wax dhaqdhaqaaq ah ma jiraan."
        val sb = StringBuilder()
        for (i in arr.length() - 1 downTo 0) {
            if (sb.isNotEmpty()) sb.append('\n')
            sb.append(arr.optString(i))
        }
        return sb.toString()
    }

    @Synchronized
    fun clearLogs() {
        prefs.edit().putString("logs", "[]").apply()
    }

    private fun readJsonArray(key: String): JSONArray {
        val raw = prefs.getString(key, "[]") ?: "[]"
        return try {
            JSONArray(raw)
        } catch (_: Throwable) {
            JSONArray()
        }
    }

    companion object {
        const val DEFAULT_SERVER_URL = "https://applications-customized-diane-timer.trycloudflare.com"

        val DISCOVERY_URLS = listOf(
            "https://raw.githubusercontent.com/wllmoha1/Cafaas/main/server.json",
            "https://cdn.jsdelivr.net/gh/wllmoha1/Cafaas@main/server.json",
        )

        fun normalizeServerUrl(raw: String): String {
            var u = raw.trim().trimEnd('/')
            if (u.endsWith("/admin", ignoreCase = true)) {
                u = u.substring(0, u.length - "/admin".length).trimEnd('/')
            }
            return u
        }

        fun isTrustedServerUrl(raw: String): Boolean {
            val clean = normalizeServerUrl(raw)
            if (!clean.startsWith("https://")) return false
            val host = try {
                java.net.URI(clean).host?.lowercase() ?: return false
            } catch (_: Throwable) {
                return false
            }
            return host.endsWith(".trycloudflare.com") ||
                host.endsWith(".lhr.life") ||
                host.endsWith(".railway.app") ||
                host.endsWith(".onrender.com") ||
                host.endsWith(".fly.dev") ||
                host == "cafaas.so" ||
                host.endsWith(".cafaas.so")
        }
    }
}
