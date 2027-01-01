package so.cafaas.smsgateway

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.os.BatteryManager
import android.os.Build
import android.telephony.SmsManager
import android.telephony.SubscriptionManager
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference

data class SmsSendResult(
    val ok: Boolean,
    val externalId: String? = null,
    val errorMessage: String? = null,
    val usedSlot: Int = 0,
)

object SmsSender {
    private val otpRegex = Regex("(?<!\\d)\\d{6}(?!\\d)")

    fun scrubOtp(text: String): String = otpRegex.replace(text, "••••••")

    fun hasSendSmsPermission(context: Context): Boolean {
        return context.checkSelfPermission(Manifest.permission.SEND_SMS) == PackageManager.PERMISSION_GRANTED
    }

    fun hasPhoneStatePermission(context: Context): Boolean {
        return context.checkSelfPermission(Manifest.permission.READ_PHONE_STATE) == PackageManager.PERMISSION_GRANTED
    }

    fun getBatteryStatus(context: Context): Pair<Int, Boolean> {
        return try {
            val intent = context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
            val level = intent?.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) ?: -1
            val scale = intent?.getIntExtra(BatteryManager.EXTRA_SCALE, -1) ?: -1
            val pct = if (level >= 0 && scale > 0) (level * 100) / scale else -1
            val status = intent?.getIntExtra(BatteryManager.EXTRA_STATUS, -1) ?: -1
            val charging = status == BatteryManager.BATTERY_STATUS_CHARGING ||
                status == BatteryManager.BATTERY_STATUS_FULL
            pct to charging
        } catch (_: Throwable) {
            -1 to false
        }
    }

    @SuppressLint("MissingPermission")
    fun getSimSummary(context: Context): String {
        if (!hasPhoneStatePermission(context)) {
            return "SIM (ogolow READ_PHONE_STATE)"
        }
        return try {
            val subMgr = context.getSystemService(Context.TELEPHONY_SUBSCRIPTION_SERVICE) as? SubscriptionManager
            val list = subMgr?.activeSubscriptionInfoList.orEmpty()
            if (list.isEmpty()) {
                "SIM lama helin"
            } else {
                list.sortedBy { it.simSlotIndex }
                    .joinToString(" | ") { info ->
                        val carrier = (info.carrierName ?: info.displayName ?: "SIM").toString().trim()
                        "SIM${info.simSlotIndex + 1}: $carrier"
                    }
            }
        } catch (_: Throwable) {
            "SIM default"
        }
    }

    @SuppressLint("MissingPermission")
    @Suppress("DEPRECATION")
    private fun resolveSmsManager(context: Context, requestedSlot: Int): Pair<SmsManager, Int> {
        if (requestedSlot == 1 || requestedSlot == 2) {
            val targetIndex = requestedSlot - 1
            if (hasPhoneStatePermission(context)) {
                try {
                    val subMgr = context.getSystemService(Context.TELEPHONY_SUBSCRIPTION_SERVICE) as? SubscriptionManager
                    val match = subMgr?.activeSubscriptionInfoList
                        ?.firstOrNull { it.simSlotIndex == targetIndex }
                    if (match != null) {
                        val mgr = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                            context.getSystemService(SmsManager::class.java)
                                ?.createForSubscriptionId(match.subscriptionId)
                        } else {
                            SmsManager.getSmsManagerForSubscriptionId(match.subscriptionId)
                        }
                        if (mgr != null) return mgr to requestedSlot
                    }
                } catch (_: Throwable) {
                    // Gracefully fall back to default SIM
                }
            }
        }
        val defMgr = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            context.getSystemService(SmsManager::class.java) ?: SmsManager.getDefault()
        } else {
            SmsManager.getDefault()
        }
        return defMgr to 0
    }

    fun sendSms(context: Context, toPhone: String, message: String, simSlot: Int): SmsSendResult {
        if (!hasSendSmsPermission(context)) {
            return SmsSendResult(ok = false, errorMessage = "Ogolaanshaha SEND_SMS ma jiro.", usedSlot = simSlot)
        }
        val cleanPhone = toPhone.trim()
        if (cleanPhone.replace(Regex("\\D"), "").length < 7) {
            return SmsSendResult(ok = false, errorMessage = "Lambarka taleefanku ma saxna: $cleanPhone", usedSlot = simSlot)
        }
        if (message.isBlank()) {
            return SmsSendResult(ok = false, errorMessage = "Fariinta SMS-ku waa madhan tahay.", usedSlot = simSlot)
        }

        val (smsManager, usedSlot) = try {
            resolveSmsManager(context, simSlot)
        } catch (t: Throwable) {
            return SmsSendResult(ok = false, errorMessage = t.message ?: "SmsManager error", usedSlot = simSlot)
        }

        val parts = try {
            smsManager.divideMessage(message)
        } catch (_: Throwable) {
            arrayListOf(message)
        }
        val totalParts = maxOf(1, parts.size)
        val latch = CountDownLatch(totalParts)
        val okCount = AtomicInteger(0)
        val firstErr = AtomicReference<String?>(null)
        val uniqueAction = "so.cafaas.smsgateway.SENT.${UUID.randomUUID()}"

        val receiver = object : BroadcastReceiver() {
            override fun onReceive(ctx: Context?, intent: Intent?) {
                if (resultCode == Activity.RESULT_OK) {
                    okCount.incrementAndGet()
                } else {
                    firstErr.compareAndSet(null, smsErrorLabel(resultCode))
                }
                latch.countDown()
            }
        }

        val filter = IntentFilter(uniqueAction)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            context.registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED)
        } else {
            context.registerReceiver(receiver, filter)
        }

        return try {
            val piFlags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            val sentIntents = ArrayList<PendingIntent>(totalParts)
            for (i in 0 until totalParts) {
                val iSent = Intent(uniqueAction).setPackage(context.packageName)
                sentIntents.add(PendingIntent.getBroadcast(context, i + (System.nanoTime().toInt() and 0x7FFF), iSent, piFlags))
            }

            if (totalParts == 1) {
                smsManager.sendTextMessage(cleanPhone, null, message, sentIntents[0], null)
            } else {
                smsManager.sendMultipartTextMessage(cleanPhone, null, parts, sentIntents, null)
            }

            val completed = latch.await(18, TimeUnit.SECONDS)
            when {
                !completed -> SmsSendResult(
                    ok = okCount.get() == totalParts,
                    externalId = if (okCount.get() == totalParts) "SIM-${System.currentTimeMillis()}" else null,
                    errorMessage = if (okCount.get() == totalParts) null else "Wakhtiga xaqiijinta SIM-ka wuu dhacay (timeout).",
                    usedSlot = usedSlot,
                )
                firstErr.get() != null -> SmsSendResult(
                    ok = false,
                    errorMessage = firstErr.get(),
                    usedSlot = usedSlot,
                )
                else -> SmsSendResult(
                    ok = true,
                    externalId = "SIM-${System.currentTimeMillis()}",
                    usedSlot = usedSlot,
                )
            }
        } catch (t: Throwable) {
            SmsSendResult(
                ok = false,
                errorMessage = t.message ?: "SIM send exception",
                usedSlot = usedSlot,
            )
        } finally {
            try {
                context.unregisterReceiver(receiver)
            } catch (_: Throwable) {
                // Already unregistered
            }
        }
    }

    @Suppress("DEPRECATION")
    private fun smsErrorLabel(code: Int): String {
        return when (code) {
            SmsManager.RESULT_ERROR_GENERIC_FAILURE -> "RESULT_ERROR_GENERIC_FAILURE (Hubi haraaga SMS / shabakadda)"
            SmsManager.RESULT_ERROR_NO_SERVICE -> "RESULT_ERROR_NO_SERVICE (Anteen/shabakad ma jirto)"
            SmsManager.RESULT_ERROR_NULL_PDU -> "RESULT_ERROR_NULL_PDU"
            SmsManager.RESULT_ERROR_RADIO_OFF -> "RESULT_ERROR_RADIO_OFF (Airplane mode ama SIM xiran)"
            SmsManager.RESULT_ERROR_LIMIT_EXCEEDED -> "RESULT_ERROR_LIMIT_EXCEEDED (Xadka SMS-ka Android)"
            else -> "SMS error code $code"
        }
    }
}
