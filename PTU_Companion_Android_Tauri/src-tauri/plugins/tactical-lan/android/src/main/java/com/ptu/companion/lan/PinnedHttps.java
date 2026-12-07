package com.ptu.companion.lan;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Proxy;
import java.net.URI;
import java.net.URL;
import java.net.URISyntaxException;
import java.util.Locale;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLContext;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;

final class PinnedHttps {
    private static final int MAX_RESPONSE_BYTES = 16 * 1024 * 1024;

    private PinnedHttps() {}

    static String request(String origin, String fingerprint, String path, String body, String token)
            throws IOException, GeneralSecurityException {
        return request(origin, fingerprint, path, body, token,
                url -> (HttpsURLConnection) url.openConnection(Proxy.NO_PROXY));
    }

    @FunctionalInterface
    interface ConnectionFactory {
        HttpsURLConnection open(URL url) throws IOException;
    }

    static String request(String origin, String fingerprint, String path, String body, String token,
                          ConnectionFactory factory) throws IOException, GeneralSecurityException {
        URI endpoint = endpoint(origin, path);
        X509TrustManager trust = trustManager(fingerprint);
        SSLContext context = tlsContext(trust);

        HttpsURLConnection connection = factory.open(endpoint.toURL());
        try {
            connection.setSSLSocketFactory(context.getSocketFactory());
            // Preserve Android's HTTPS hostname verifier, including IP SAN checks.
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(5000);
            connection.setReadTimeout(10000);
            connection.setUseCaches(false);
            connection.setRequestProperty("Accept", "application/json");
            if (path.equals("/v1/snapshot")) {
                connection.setRequestProperty("X-PTU-View-Delta", "1");
                connection.setRequestProperty("X-PTU-Action-Intent", "1");
            }
            if (body != null) {
                byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
                connection.setRequestMethod("POST");
                connection.setRequestProperty("Content-Type", "application/json");
                connection.setDoOutput(true);
                connection.setFixedLengthStreamingMode(bytes.length);
                try (OutputStream output = connection.getOutputStream()) {
                    output.write(bytes);
                }
            } else {
                connection.setRequestProperty("Authorization", "Bearer " + token);
            }
            int status = connection.getResponseCode();
            if (status != 200) throw new HttpStatusException(status);
            if (connection.getContentLengthLong() > MAX_RESPONSE_BYTES) {
                throw new IOException("Tactical LAN response exceeds size limit.");
            }
            try (InputStream input = connection.getInputStream()) {
                return readBounded(input);
            }
        } finally {
            connection.disconnect();
        }
    }

    static X509TrustManager trustManager(String fingerprint) {
        return new LeafPinTrustManager(parseFingerprint(fingerprint));
    }

    static SSLContext tlsContext(X509TrustManager trust) throws GeneralSecurityException {
        SSLContext context = SSLContext.getInstance("TLS");
        context.init(null, new TrustManager[]{trust}, null);
        return context;
    }

    static URI endpoint(String origin, String path) {
        try {
            URI base = new URI(origin);
            String basePath = base.getRawPath();
            if (!"https".equalsIgnoreCase(base.getScheme()) || base.getHost() == null
                    || base.getRawUserInfo() != null || base.getRawQuery() != null
                    || base.getRawFragment() != null || base.getPort() == 0 || base.getPort() > 65535
                    || !(basePath.isEmpty() || "/".equals(basePath))) {
                throw new IllegalArgumentException("Use an HTTPS host origin without credentials or a path.");
            }
            String host = base.getHost().toLowerCase(Locale.ROOT).replace("[", "").replace("]", "");
            if (host.equals("localhost") || host.endsWith(".localhost") || host.equals("::1")
                    || host.matches("127(?:\\.[0-9]{1,3}){3}")) {
                throw new IllegalArgumentException("This invitation points back to this phone. Ask the GM to share the Windows PC’s LAN address or generate a new QR code.");
            }
            return new URI("https", null, base.getHost(), base.getPort(), path, null, null);
        } catch (URISyntaxException error) {
            throw new IllegalArgumentException("Invalid tactical LAN HTTPS origin.");
        }
    }

    private static byte[] parseFingerprint(String value) {
        if (!value.matches("(?i)([0-9a-f]{64}|[0-9a-f]{2}(:[0-9a-f]{2}){31})")) {
            throw new IllegalArgumentException("Enter the host certificate SHA-256 fingerprint.");
        }
        String hex = value.replace(":", "");
        byte[] bytes = new byte[32];
        for (int i = 0; i < bytes.length; i++) {
            bytes[i] = (byte) Integer.parseInt(hex.substring(2 * i, 2 * i + 2), 16);
        }
        return bytes;
    }

    private static String readBounded(InputStream input) throws IOException {
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        byte[] buffer = new byte[8192];
        int read;
        while ((read = input.read(buffer)) != -1) {
            if (read > MAX_RESPONSE_BYTES - output.size()) {
                throw new IOException("Tactical LAN response exceeds size limit.");
            }
            output.write(buffer, 0, read);
        }
        return output.toString(StandardCharsets.UTF_8.name());
    }

    static final class HttpStatusException extends IOException {
        final int status;

        HttpStatusException(int status) {
            super("Non-successful HTTP status");
            this.status = status;
        }
    }

    private static final class LeafPinTrustManager implements X509TrustManager {
        private final byte[] pin;

        LeafPinTrustManager(byte[] pin) {
            this.pin = pin;
        }

        @Override
        public void checkServerTrusted(X509Certificate[] chain, String authType)
                throws CertificateException {
            if (chain == null || chain.length == 0) throw new CertificateException("Missing leaf certificate.");
            try {
                X509Certificate leaf = chain[0];
                leaf.checkValidity();
                byte[] actual = MessageDigest.getInstance("SHA-256").digest(leaf.getEncoded());
                if (!MessageDigest.isEqual(pin, actual)) {
                    throw new CertificateException("Invalid leaf certificate fingerprint.");
                }
            } catch (GeneralSecurityException error) {
                throw new CertificateException("Pinned TLS certificate rejected.", error);
            }
        }

        @Override
        public void checkClientTrusted(X509Certificate[] chain, String authType)
                throws CertificateException {
            throw new CertificateException("Client certificates are not used.");
        }

        @Override
        public X509Certificate[] getAcceptedIssuers() {
            return new X509Certificate[0];
        }
    }
}
