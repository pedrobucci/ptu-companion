package com.ptu.companion.lan

import android.content.Context
import android.net.Network
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.net.wifi.WifiManager
import android.os.Build
import android.os.ext.SdkExtensions
import android.os.Handler
import android.os.Looper
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import org.json.JSONArray
import java.net.Inet4Address
import java.util.ArrayDeque
import java.util.concurrent.Executor

@Suppress("DEPRECATION")
internal class LanDiscovery(context: Context) {
    private val nsd = context.getSystemService(NsdManager::class.java)
    private val wifi = context.getSystemService(WifiManager::class.java)
    private val main = Handler(Looper.getMainLooper())
    private val executor = Executor { task -> main.post(task) }
    private var active: Scan? = null
    private var resolution: NsdManager.ResolveListener? = null

    private fun platformManagesMulticast() =
        Build.VERSION.SDK_INT >= 33 && SdkExtensions.getExtensionVersion(33) >= 7

    fun start(network: Network, invoke: Invoke) = main.post {
        if (active != null) {
            invoke.reject("A search is already active.")
            return@post
        }
        val scan = Scan(network, invoke)
        active = scan
        try {
            scan.acquireMulticast()
            if (Build.VERSION.SDK_INT >= 33) {
                nsd.discoverServices(SERVICE_TYPE, NsdManager.PROTOCOL_DNS_SD, network, executor, scan)
            } else {
                nsd.discoverServices(SERVICE_TYPE, NsdManager.PROTOCOL_DNS_SD, scan)
            }
            main.postDelayed(scan.timeout, 4500)
        } catch (_: Exception) {
            scan.finish(error = "Nearby table discovery is unavailable.")
        }
    }

    fun stop() = main.post { active?.finish(cancelled = true) }

    private inner class Scan(val network: Network, val invoke: Invoke) : NsdManager.DiscoveryListener {
        val timeout = Runnable { finish() }
        private val candidates = ArrayDeque<NsdServiceInfo>()
        private val names = mutableSetOf<String>()
        private val results = linkedMapOf<String, JSObject>()
        private var lock: WifiManager.MulticastLock? = null

        fun acquireMulticast() {
            if (!platformManagesMulticast()) {
                lock = wifi.createMulticastLock("ptu-tactical-discovery").apply {
                    setReferenceCounted(false)
                    acquire()
                }
            }
        }

        override fun onDiscoveryStarted(serviceType: String) = Unit

        override fun onStartDiscoveryFailed(serviceType: String, errorCode: Int) {
            main.post { finish(error = "Nearby table discovery could not start.") }
        }

        override fun onDiscoveryStopped(serviceType: String) = Unit
        override fun onStopDiscoveryFailed(serviceType: String, errorCode: Int) = Unit

        override fun onServiceFound(service: NsdServiceInfo) {
            main.post {
                if (active !== this || names.size >= 24 ||
                    !service.serviceType.trimEnd('.').equals(SERVICE_TYPE.trimEnd('.'), ignoreCase = true) ||
                    !names.add(service.serviceName)
                ) return@post
                candidates.add(service)
                resolveNext()
            }
        }

        override fun onServiceLost(service: NsdServiceInfo) {
            main.post {
                names.remove(service.serviceName)
                candidates.removeIf { it.serviceName == service.serviceName }
                results.remove(service.serviceName)
            }
        }

        fun resolveNext() {
            if (active !== this || resolution != null) return
            val service = candidates.poll() ?: return
            val listener = object : NsdManager.ResolveListener {
                override fun onResolveFailed(info: NsdServiceInfo, code: Int) {
                    main.post { resolved(this, service.serviceName, null) }
                }

                override fun onServiceResolved(info: NsdServiceInfo) {
                    main.post { resolved(this, service.serviceName, info) }
                }

                override fun onResolutionStopped(info: NsdServiceInfo) {
                    main.post { resolved(this, service.serviceName, null) }
                }
            }
            resolution = listener
            try {
                nsd.resolveService(service, listener)
            } catch (_: Exception) {
                resolved(listener, service.serviceName, null)
            }
        }

        private fun resolved(listener: NsdManager.ResolveListener, name: String, info: NsdServiceInfo?) {
            if (resolution !== listener) return
            resolution = null
            if (active === this && name in names && info != null) {
                val record = readService(info)
                if (record != null) results[name] = record
            }
            active?.resolveNext()
        }

        private fun readService(info: NsdServiceInfo): JSObject? {
            if (Build.VERSION.SDK_INT >= 33 && info.network != null && info.network != network) return null
            if (info.attributes["v"]?.toString(Charsets.US_ASCII) != "1") return null
            val id = info.attributes["id"]?.toString(Charsets.US_ASCII) ?: return null
            if (!SESSION_ID.matches(id) || info.port !in 1..65535) return null
            val addresses = if (Build.VERSION.SDK_INT >= 34) info.hostAddresses else listOfNotNull(info.host)
            val address = addresses.firstOrNull { it is Inet4Address && it.isSiteLocalAddress }?.hostAddress ?: return null
            return JSObject().apply {
                put("sessionId", id)
                put("origin", "https://$address:${info.port}")
            }
        }

        fun finish(cancelled: Boolean = false, error: String? = null) {
            if (active !== this) return
            active = null
            main.removeCallbacks(timeout)
            runCatching { nsd.stopServiceDiscovery(this) }
            if (Build.VERSION.SDK_INT >= 34) {
                val listener = resolution
                resolution = null
                if (listener != null) runCatching { nsd.stopServiceResolution(listener) }
            }
            lock?.release()
            lock = null
            if (error != null) {
                invoke.reject(error)
                return
            }
            invoke.resolve(JSObject().apply {
                put("cancelled", cancelled)
                put("tables", JSONArray().apply {
                    if (!cancelled) results.values.distinctBy { it.getString("sessionId") }.forEach { put(it) }
                })
            })
        }
    }

    companion object {
        private const val SERVICE_TYPE = "_ptucompanion._tcp."
        private val SESSION_ID = Regex("[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}")
    }
}
