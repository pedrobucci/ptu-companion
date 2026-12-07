package com.ptu.companion.lan

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import app.tauri.plugin.JSObject
import org.json.JSONArray
import java.net.Inet4Address

internal class LanWifi(context: Context) {
    private val connections = context.getSystemService(ConnectivityManager::class.java)
    private var selected: String? = null

    // Query on user actions and immediately before opening a LAN connection.
    @Suppress("DEPRECATION")
    private fun available(): List<Pair<Network, String>> = connections.allNetworks.mapNotNull { network ->
        val capabilities = connections.getNetworkCapabilities(network)
        if (capabilities?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) != true ||
            capabilities.hasTransport(NetworkCapabilities.TRANSPORT_VPN)
        ) return@mapNotNull null
        val address = connections.getLinkProperties(network)?.linkAddresses?.firstOrNull {
            it.address is Inet4Address && !it.address.isLoopbackAddress
        }?.address?.hostAddress ?: return@mapNotNull null
        network to address
    }

    fun status() = JSObject().apply {
        put("selected", selected ?: "")
        put("networks", JSONArray().apply {
            for ((network, address) in available()) {
                put(JSObject().put("id", network.networkHandle.toString()).put("address", address))
            }
        })
    }

    fun choose(id: String) {
        require(id.isEmpty() || available().any { it.first.networkHandle.toString() == id }) {
            "This Wi-Fi is no longer available. Refresh the list and select a network."
        }
        selected = id.ifEmpty { null }
    }

    fun network(): Network {
        val wifi = available().map { it.first }
        val explicit = selected
        if (explicit != null) return requireNotNull(wifi.firstOrNull { it.networkHandle.toString() == explicit }) {
            "The selected Wi-Fi is unavailable. Reconnect or choose another Wi-Fi."
        }
        if (wifi.isEmpty()) throw IllegalArgumentException("Connect to the GM's Wi-Fi first.")
        if (wifi.size == 1) return wifi.single()
        return requireNotNull(wifi.firstOrNull { it == connections.activeNetwork }) {
            "Choose a Wi-Fi network for this encounter."
        }
    }
}
