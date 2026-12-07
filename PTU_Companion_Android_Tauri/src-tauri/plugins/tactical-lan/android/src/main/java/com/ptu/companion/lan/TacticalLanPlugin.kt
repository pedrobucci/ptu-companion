package com.ptu.companion.lan

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.activity.result.ActivityResult
import androidx.appcompat.app.AppCompatActivity
import app.tauri.PermissionState
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Permission
import app.tauri.annotation.PermissionCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Channel
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import com.google.zxing.client.android.Intents
import com.journeyapps.barcodescanner.ScanOptions
import okhttp3.Dns
import org.json.JSONObject
import java.net.Proxy
import java.net.SocketTimeoutException
import java.security.MessageDigest
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SSLException

@InvokeArg
internal class LanEvents {
    lateinit var events: Channel
}

@TauriPlugin(permissions = [Permission(alias = "localNetwork", strings = ["android.permission.ACCESS_LOCAL_NETWORK"])])
class TacticalLanPlugin(private val activity: Activity) : Plugin(activity) {
    private val store = LanCredentialStore(activity.applicationContext)
    private val wifi = LanWifi(activity.applicationContext)
    private val discovery = LanDiscovery(activity.applicationContext)
    @Volatile private var events: Channel? = null
    @Volatile private var destroyed = false
    private val watch = LanWatch { message -> events?.send(JSObject(message.toString())) }
    private var credential: LanCredential? = null
    private var scanOpen = false

    @Command
    fun scanInvitation(invoke: Invoke) = activity.runOnUiThread {
        if (activity.isFinishing || activity.isDestroyed || scanOpen) {
            invoke.reject("Unable to open the QR scanner.")
            return@runOnUiThread
        }
        scanOpen = true
        try {
            val intent = ScanOptions()
                .setDesiredBarcodeFormats(ScanOptions.QR_CODE)
                .setPrompt("Scan the GM's invitation QR code")
                .setBeepEnabled(false)
                .setBarcodeImageEnabled(false)
                .createScanIntent(activity)
            startActivityForResult(invoke, intent, "invitationScanResult")
        } catch (_: Exception) {
            scanOpen = false
            invoke.reject("Unable to open the QR scanner.")
        }
    }

    @ActivityCallback
    fun invitationScanResult(invoke: Invoke, result: ActivityResult) {
        scanOpen = false
        val data = result.data
        if (data?.getBooleanExtra(Intents.Scan.MISSING_CAMERA_PERMISSION, false) == true) {
            invoke.reject("Camera permission is required to scan an invitation.")
            return
        }
        if (result.resultCode != Activity.RESULT_OK) {
            invoke.resolve(JSObject().apply { put("cancelled", true) })
            return
        }
        val text = data?.getStringExtra(Intents.Scan.RESULT)
        if (text.isNullOrEmpty() || text.length > 2048 ||
            data?.getStringExtra(Intents.Scan.RESULT_FORMAT) != ScanOptions.QR_CODE
        ) {
            invoke.reject("Invalid invitation QR code.")
            return
        }
        invoke.resolve(JSObject().apply { put("text", text) })
    }

    private fun localNetworkStatus(): String {
        if (Build.VERSION.SDK_INT < 37 || activity.applicationInfo.targetSdkVersion < 37) return "allowed"
        return when (getPermissionState("localNetwork")) {
            PermissionState.GRANTED -> "allowed"
            PermissionState.DENIED -> "blocked"
            else -> "prompt"
        }
    }

    private fun requireLocalNetworkAccess() {
        require(localNetworkStatus() == "allowed") { "LAN_PERMISSION_REQUIRED" }
    }

    @Command
    fun localNetworkAccess(invoke: Invoke) = activity.runOnUiThread {
        try {
            val status = localNetworkStatus()
            when {
                invoke.getArgs().getString("action") == "request" && status == "prompt" ->
                    requestPermissionForAlias("localNetwork", invoke, "localNetworkPermissionResult")
                invoke.getArgs().getString("action") == "settings" && status == "blocked" -> {
                    activity.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.fromParts("package", activity.packageName, null)))
                    localNetworkPermissionResult(invoke)
                }
                else -> localNetworkPermissionResult(invoke)
            }
        } catch (_: Exception) {
            invoke.reject("Local network permission is unavailable.")
        }
    }

    @PermissionCallback
    fun localNetworkPermissionResult(invoke: Invoke) {
        invoke.resolve(JSObject().apply { put("status", localNetworkStatus()) })
    }

    @Command
    fun wifiStatus(invoke: Invoke) = enqueue(invoke) {
        invoke.resolve(wifi.status())
    }

    @Command
    fun selectWifi(invoke: Invoke) = enqueue(invoke) {
        wifi.choose(invoke.getArgs().getString("id"))
        discovery.stop()
        watch.stop()
        invoke.resolve(wifi.status())
    }

    @Command
    fun discoverTables(invoke: Invoke) = enqueue(invoke) {
        requireLocalNetworkAccess()
        discovery.start(wifi.network(), invoke)
    }

    @Command
    fun stopDiscovery(invoke: Invoke) = enqueue(invoke) {
        discovery.stop()
        invoke.resolve()
    }

    @Command
    fun subscribe(invoke: Invoke) = enqueue(invoke) {
        val channel = invoke.parseArgs(LanEvents::class.java).events
        events = channel
        val saved = credential ?: store.load()?.also { credential = it }
        invoke.resolve(saved?.metadata())
    }

    @Command
    fun pair(invoke: Invoke) = enqueue(invoke) {
        val args = invoke.getArgs()
        val origin = args.getString("origin")
        val fingerprint = args.getString("fingerprint")
        val invite = args.getString("invite")
        require(SECRET.matches(invite)) { "Invalid tactical LAN invitation." }
        check(credential == null && store.load() == null) { "Disconnect the saved session before pairing again." }
        val body = JSONObject().put("invite", invite).toString()
        val result = JSONObject(requestOnWifi(origin, fingerprint, "/v1/pair", body, null))
        val paired = LanCredential.fromReceipt(origin, fingerprint, result)
        store.save(paired)
        credential = paired
        invoke.resolve(paired.metadata())
    }

    @Command
    fun snapshot(invoke: Invoke) = enqueue(invoke) {
        val saved = checkNotNull(credential) { "Pair with the GM first." }
        val result = requestOnWifi(saved.origin, saved.fingerprint, "/v1/snapshot", null, saved.token)
        val snapshot = JSObject(result)
        check(snapshot.getString("sessionId") == saved.sessionId) { "The host returned a different session." }
        invoke.resolve(snapshot)
    }

    @Command
    fun setActive(invoke: Invoke) = enqueue(invoke) {
        val saved = credential
        if (invoke.getArgs().getBoolean("active") && saved != null && !destroyed) {
            requireLocalNetworkAccess()
            val network = wifi.network()
            val dns = object : Dns {
                override fun lookup(hostname: String) = network.getAllByName(hostname).asList()
            }
            watch.start(saved, network.socketFactory, dns)
            if (destroyed) watch.stop()
        } else watch.stop()
        invoke.resolve()
    }

    @Command
    fun shareSheet(invoke: Invoke) = enqueue(invoke) {
        val saved = checkNotNull(credential) { "Pair with the GM first." }
        val draft = invoke.getArgs().getJSONObject("submission")
        if (draft.has("characterId") && !draft.isNull("characterId")) {
            val localKey = draft.getString("characterId")
            require(localKey.length in 1..1024) { "Invalid local Pokémon reference." }
            val digest = MessageDigest.getInstance("SHA-256").digest(localKey.toByteArray(Charsets.UTF_8))
            draft.put("characterId", digest.joinToString("") { "%02x".format(it.toInt() and 255) })
        }
        val path = if (draft.optString("operation") == "review") {
            draft.remove("operation")
            "/v1/sheet-review"
        } else "/v1/share-sheet"
        val submission = draft.toString()
        require(submission.toByteArray(Charsets.UTF_8).size <= 4096) { "Sheet exceeds the LAN size limit." }
        val reply = requestOnWifi(saved.origin, saved.fingerprint, path, submission, saved.token)
        invoke.resolve(JSObject(reply))
    }

    @Command
    fun sendMove(invoke: Invoke) = enqueue(invoke) {
        requireLocalNetworkAccess()
        val saved = checkNotNull(credential) { "Pair with the GM first." }
        val command = invoke.getArgs().getJSONObject("command")
        require(command.optString("type") == "MoveIntent" && command.optString("sessionId") == saved.sessionId &&
            command.toString().length <= 4096) { "Invalid tactical LAN move." }
        if (!watch.send(command)) {
            invoke.reject("The move has not been confirmed by the host.")
        } else {
            invoke.resolve()
        }
    }

    @Command
    fun sendAttack(invoke: Invoke) = enqueue(invoke) {
        requireLocalNetworkAccess()
        val saved = checkNotNull(credential) { "Pair with the GM first." }
        val command = invoke.getArgs().getJSONObject("command")
        val payload = command.optJSONObject("payload")
        val id = Regex("[A-Za-z0-9_-]{1,128}")
        val move = Regex("[a-z0-9]+(?:-[a-z0-9]+)*")
        val revision = Regex("[A-Za-z0-9_-]{43}")
        val actor = payload?.opt("unitId") as? String
        val target = payload?.opt("targetId") as? String
        val moveId = payload?.opt("moveId") as? String
        val validPayload = payload?.length() == 3 || (payload?.length() == 4 &&
            payload.opt("weaponAttack") == true && (moveId == "shadow-punch" || moveId == "shadow-sneak"))
        require(command.length() == 6 && command.opt("v") == 1 &&
            command.opt("type") == "DeclareAction" && command.opt("sessionId") == saved.sessionId &&
            id.matches(command.opt("commandId") as? String ?: "") &&
            revision.matches(command.opt("expectedRevision") as? String ?: "") &&
            validPayload && actor != null && target != null && actor != target &&
            id.matches(actor) && id.matches(target) && moveId != null && moveId.length <= 128 &&
            move.matches(moveId) && command.toString().length <= 4096) { "Invalid tactical LAN attack." }
        if (!watch.send(command)) invoke.reject("The attack declaration has not been confirmed by the host.")
        else invoke.resolve()
    }

    @Command
    fun forget(invoke: Invoke) = enqueue(invoke) {
        watch.stop()
        store.forget()
        credential = null
        invoke.resolve()
    }

    override fun onDestroy(activity: AppCompatActivity) {
        destroyed = true
        discovery.stop()
        watch.stop()
        events = null
        requests.shutdownNow()
    }

    private fun requestOnWifi(origin: String, fingerprint: String, path: String, body: String?, token: String?): String {
        requireLocalNetworkAccess()
        val network = wifi.network()
        return PinnedHttps.request(origin, fingerprint, path, body, token) { url ->
            network.openConnection(url, Proxy.NO_PROXY) as HttpsURLConnection
        }
    }

    private fun enqueue(invoke: Invoke, action: () -> Unit) {
        try {
            requests.execute {
                try {
                    action()
                } catch (error: IllegalArgumentException) {
                    invoke.reject(error.message ?: "Invalid tactical LAN request.")
                } catch (error: PinnedHttps.HttpStatusException) {
                    invoke.reject("Tactical LAN host returned HTTP ${error.status}.")
                } catch (_: SSLException) {
                    invoke.reject("Tactical LAN TLS identity could not be verified.")
                } catch (_: SocketTimeoutException) {
                    invoke.reject("Tactical LAN host timed out.")
                } catch (_: Exception) {
                    invoke.reject("Tactical LAN request or secure storage failed.")
                }
            }
        } catch (_: RejectedExecutionException) {
            invoke.reject("Tactical LAN client is busy.")
        }
    }

    private val requests = ThreadPoolExecutor(
        1, 1, 30, TimeUnit.SECONDS, ArrayBlockingQueue(4)
    ).apply { allowCoreThreadTimeOut(true) }

    companion object {
        private val SECRET = Regex("[A-Za-z0-9_-]{43}")
    }
}
