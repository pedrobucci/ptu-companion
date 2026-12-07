package com.ptu.companion.lan

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import app.tauri.plugin.JSObject
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

internal class LanCredential(
    val origin: String,
    val fingerprint: String,
    val sessionId: String,
    val token: String
) {
    fun metadata() = JSObject().apply { put("sessionId", sessionId) }

    fun json() = JSONObject().put("origin", origin).put("fingerprint", fingerprint)
        .put("sessionId", sessionId).put("token", token)

    companion object {
        private val secret = Regex("[A-Za-z0-9_-]{43}")

        fun fromReceipt(origin: String, fingerprint: String, json: JSONObject): LanCredential {
            require(json.getInt("v") == 1) { "Unsupported tactical LAN pairing response." }
            return parse(json.put("origin", origin).put("fingerprint", fingerprint))
        }

        fun parse(json: JSONObject): LanCredential {
            val origin = json.getString("origin")
            val fingerprint = json.getString("fingerprint")
            val token = json.getString("token")
            val sessionId = json.getString("sessionId")
            require(secret.matches(token) && sessionId.isNotBlank() && sessionId.length <= 128)
            PinnedHttps.endpoint(origin, "/v1/snapshot")
            PinnedHttps.trustManager(fingerprint)
            return LanCredential(origin, fingerprint, sessionId, token)
        }
    }
}

internal class LanCredentialStore(context: Context) {
    private val file = AtomicFile(File(context.noBackupFilesDir, "tactical-lan-credential"))
    private val alias = "ptu.tactical-lan.aes.v1"

    fun load(): LanCredential? {
        if (!file.baseFile.exists() && !File(file.baseFile.path + ".bak").exists()) return null
        val data = file.openRead().use { input ->
            val bytes = ByteArray(4097)
            var size = 0
            while (size < bytes.size) {
                val count = input.read(bytes, size, bytes.size - size)
                if (count == -1) break
                size += count
            }
            require(size in 29..4096 && bytes[0] == 1.toByte())
            bytes.copyOf(size)
        }
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key(false), GCMParameterSpec(128, data, 1, 12))
        val plaintext = cipher.doFinal(data, 13, data.size - 13)
        return LanCredential.parse(JSONObject(plaintext.toString(Charsets.UTF_8)))
    }

    fun save(credential: LanCredential) {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key(true))
        check(cipher.iv.size == 12)
        val encrypted = cipher.doFinal(credential.json().toString().toByteArray(Charsets.UTF_8))
        file.startWrite().let { output ->
            try {
                output.write(1)
                output.write(cipher.iv)
                output.write(encrypted)
                file.finishWrite(output)
            } catch (error: Exception) {
                file.failWrite(output)
                throw error
            }
        }
    }

    fun forget() {
        // Remove the Keystore key as well, so leftover ciphertext cannot restore the credential.
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        store.deleteEntry(alias)
        file.delete()
    }

    private fun key(create: Boolean): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(alias, null) as? SecretKey)?.let { return it }
        if (!create) throw IOException("Tactical LAN credential key is unavailable.")
        val spec = KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build()
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").run {
            init(spec)
            generateKey()
        }
    }
}
