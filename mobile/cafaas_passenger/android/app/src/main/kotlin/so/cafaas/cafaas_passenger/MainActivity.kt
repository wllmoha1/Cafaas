package so.cafaas.cafaas_passenger

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

class MainActivity : FlutterActivity() {
    private val channelName = "so.cafaas/ussd"
    private val reqCallPhone = 7102

    private var pendingCode: String? = null
    private var pendingResult: MethodChannel.Result? = null

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)

        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, channelName)
            .setMethodCallHandler { call, result ->
                if (call.method == "callUssd") {
                    val code = call.argument<String>("code")?.trim() ?: ""
                    if (code.isEmpty()) {
                        result.error("EMPTY_CODE", "USSD code is empty", null)
                        return@setMethodCallHandler
                    }
                    handleCallUssd(code, result)
                } else {
                    result.notImplemented()
                }
            }
    }

    private fun handleCallUssd(code: String, result: MethodChannel.Result) {
        val hasPermission = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.CALL_PHONE,
        ) == PackageManager.PERMISSION_GRANTED

        if (hasPermission) {
            result.success(placeUssdIntent(code, directCall = true))
        } else {
            pendingCode = code
            pendingResult = result
            ActivityCompat.requestPermissions(
                this,
                arrayOf(Manifest.permission.CALL_PHONE),
                reqCallPhone,
            )
        }
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray,
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == reqCallPhone) {
            val code = pendingCode
            val res = pendingResult
            pendingCode = null
            pendingResult = null
            if (code != null && res != null) {
                val granted = grantResults.isNotEmpty() &&
                    grantResults[0] == PackageManager.PERMISSION_GRANTED
                res.success(placeUssdIntent(code, directCall = granted))
            }
        }
    }

    private fun placeUssdIntent(rawCode: String, directCall: Boolean): String {
        // Encode '#' as '%23' so Android preserves the trailing '#' of USSD codes (*812*phone*amount#)
        val encoded = rawCode.replace("#", Uri.encode("#"))
        val uri = Uri.parse("tel:$encoded")
        return try {
            if (directCall) {
                startActivity(Intent(Intent.ACTION_CALL, uri))
                "called"
            } else {
                startActivity(Intent(Intent.ACTION_DIAL, uri))
                "dialed"
            }
        } catch (_: SecurityException) {
            startActivity(Intent(Intent.ACTION_DIAL, uri))
            "dialed"
        } catch (_: Exception) {
            "failed"
        }
    }
}
