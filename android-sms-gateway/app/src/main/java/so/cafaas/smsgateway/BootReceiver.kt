package so.cafaas.smsgateway

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        val action = intent?.action ?: return
        if (action == Intent.ACTION_BOOT_COMPLETED || action == Intent.ACTION_MY_PACKAGE_REPLACED) {
            val prefs = SmsGatewayPrefs(context)
            if (prefs.enabled && prefs.gatewayKey.isNotBlank()) {
                prefs.addLog("Boot: dib u bilowday SIM SMS Gateway si otomaatig ah.")
                try {
                    SmsGatewayService.start(context)
                } catch (_: Throwable) {
                    // Android 12+ background restrictions may delay until app open
                }
            }
        }
    }
}
