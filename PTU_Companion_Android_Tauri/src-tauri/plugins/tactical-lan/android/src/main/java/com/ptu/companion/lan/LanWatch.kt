package com.ptu.companion.lan

import okhttp3.Dns
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import org.json.JSONObject
import java.net.Proxy
import java.util.concurrent.TimeUnit
import java.security.cert.CertificateException
import javax.net.SocketFactory
import javax.net.ssl.SSLPeerUnverifiedException

internal class LanWatch(private val notify: (JSONObject) -> Unit) {
    private var socket: WebSocket? = null
    private var ready = false

    @Synchronized
    fun start(credential: LanCredential, sockets: SocketFactory = SocketFactory.getDefault(), dns: Dns = Dns.SYSTEM) {
        if (socket != null) return
        val trust = PinnedHttps.trustManager(credential.fingerprint)
        val client = OkHttpClient.Builder()
            .socketFactory(sockets)
            .dns(dns)
            .sslSocketFactory(PinnedHttps.tlsContext(trust).socketFactory, trust)
            .proxy(Proxy.NO_PROXY)
            .followRedirects(false)
            .followSslRedirects(false)
            .retryOnConnectionFailure(false)
            .connectTimeout(5, TimeUnit.SECONDS)
            .pingInterval(15, TimeUnit.SECONDS)
            .build()
        val endpoint = PinnedHttps.endpoint(credential.origin, "/v1/ws").toString()
        val request = Request.Builder().url(endpoint)
            .header("Authorization", "Bearer " + credential.token)
            .header("X-PTU-View-Delta", "1")
            .header("X-PTU-Action-Intent", "1")
            .build()
        socket = client.newWebSocket(request, object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                synchronized(this@LanWatch) {
                    if (socket === webSocket) ready = true
                }
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                val message = if (text.length <= 16 * 1024) runCatching { JSONObject(text) }.getOrNull() else null
                val type = message?.optString("type")
                if (message != null && (
                        (type == "SnapshotAvailable" && message.length() == 1) ||
                        (type == "ViewDelta" && message.optInt("v") == 1 &&
                            message.optString("sessionId") == credential.sessionId) ||
                        (type in setOf("MoveQueued", "ActionQueued", "Ack") && text.length <= 1024 && message.optInt("v") == 1 &&
                            COMMAND_ID.matches(message.optString("commandId")))
                    )
                ) event(webSocket, message)
                else finish(webSocket, "ProtocolError")
            }

            override fun onMessage(webSocket: WebSocket, bytes: ByteString) {
                finish(webSocket, "ProtocolError")
            }

            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                finish(webSocket, if (code == 1008 && reason == "Unauthorized") "Unauthorized" else "Offline")
            }

            override fun onFailure(webSocket: WebSocket, error: Throwable, response: Response?) {
                val type = when {
                    response?.code == 401 -> "Unauthorized"
                    generateSequence(error) { it.cause }.any {
                        it is CertificateException || it is SSLPeerUnverifiedException
                    } -> "IdentityError"
                    else -> "Offline"
                }
                finish(webSocket, type)
            }
        })
    }

    @Synchronized
    fun send(command: JSONObject): Boolean {
        val current = socket ?: return false
        return ready && current.queueSize() < 4096 && current.send(command.toString())
    }

    @Synchronized
    fun stop() {
        val previous = socket
        socket = null
        ready = false
        previous?.cancel()
    }

    @Synchronized
    private fun event(peer: WebSocket, message: JSONObject) {
        if (socket === peer) notify(message)
    }

    @Synchronized
    private fun finish(peer: WebSocket, type: String) {
        if (socket !== peer) return
        stop()
        notify(JSONObject().put("type", type))
    }

    companion object {
        private val COMMAND_ID = Regex("[A-Za-z0-9_-]{1,128}")
    }
}
