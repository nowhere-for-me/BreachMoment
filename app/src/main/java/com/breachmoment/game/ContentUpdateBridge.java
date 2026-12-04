package com.breachmoment.game;

import android.util.Base64;
import android.util.JsonReader;
import android.util.JsonToken;
import android.webkit.JavascriptInterface;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.StringReader;
import java.net.URI;
import java.net.URISyntaxException;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.MessageDigest;
import java.security.PublicKey;
import java.security.Signature;
import java.security.interfaces.RSAPublicKey;
import java.security.spec.X509EncodedKeySpec;
import java.util.Arrays;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Pattern;

import javax.net.ssl.HttpsURLConnection;

/** The only network and signature-verification entry point for the packaged WebView. */
public final class ContentUpdateBridge {
    private static final int MANIFEST_LIMIT = 4096;
    private static final int PACK_LIMIT = 131072;
    private static final int CONNECT_TIMEOUT_MS = 5000;
    private static final int READ_TIMEOUT_MS = 5000;
    private static final long TRANSFER_TIMEOUT_NANOS = 15000000000L;
    private static final int MAX_REDIRECTS = 5;
    private static final String FAILED = "{\"ok\":false}";
    private static final Pattern REPO = Pattern.compile("[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9_.-]{1,100}");

    private final String repo;
    private final RSAPublicKey key;
    private final ExecutorService worker;
    private volatile boolean closed;
    // Guarded by this. A completed result occupies the slot until the page reads it.
    private boolean pending;
    private String result = "";

    ContentUpdateBridge(String repo, String publicKey) {
        this.repo = repo;
        key = validRepo(repo) ? parsePublicKey(publicKey) : null;
        worker = key == null ? null : Executors.newSingleThreadExecutor();
    }

    @JavascriptInterface
    public boolean configured() {
        return key != null && !closed;
    }

    @JavascriptInterface
    public synchronized boolean start(String kind, double revision) {
        if (!configured() || pending || !result.isEmpty()) return false;
        final boolean manifest = "manifest".equals(kind);
        final URI uri = requestUri(repo, kind, revision);
        if (uri == null) return false;
        pending = true;
        worker.execute(() -> {
            String reply = FAILED;
            try {
                String text = fetch(uri, manifest ? MANIFEST_LIMIT : PACK_LIMIT);
                reply = "{\"ok\":true,\"text\":" + JSONObject.quote(text) + "}";
            } catch (IOException | RuntimeException ignored) {
                // Do not expose request URLs, TLS details or server replies to the page.
            } finally {
                synchronized (this) {
                    if (!closed) result = reply;
                    pending = false;
                }
            }
        });
        return true;
    }

    @JavascriptInterface
    public synchronized String take() {
        String reply = result;
        result = "";
        return reply;
    }

    @JavascriptInterface
    public String verify(String envelope) {
        if (!configured() || !isAsciiJson(envelope)) return "";

        try (JsonReader reader = new JsonReader(new StringReader(envelope))) {
            String payloadBase64 = null;
            String signatureBase64 = null;
            reader.beginObject();
            while (reader.hasNext()) {
                String name = reader.nextName();
                if (reader.peek() != JsonToken.STRING) return "";
                if ("payload".equals(name) && payloadBase64 == null) {
                    payloadBase64 = reader.nextString();
                } else if ("signature".equals(name) && signatureBase64 == null) {
                    signatureBase64 = reader.nextString();
                } else {
                    return "";
                }
            }
            reader.endObject();
            if (reader.peek() != JsonToken.END_DOCUMENT || payloadBase64 == null || signatureBase64 == null) return "";

            byte[] payload = decodeBase64(payloadBase64);
            byte[] signature = decodeBase64(signatureBase64);
            if (signature.length != (key.getModulus().bitLength() + 7) / 8) return "";
            Signature verifier = Signature.getInstance("SHA256withRSA");
            verifier.initVerify(key);
            verifier.update(payload);
            if (!verifier.verify(signature)) return "";

            String text = decodeUtf8(payload);
            String sha256 = hex(MessageDigest.getInstance("SHA-256").digest(payload));
            return "{\"payload\":" + JSONObject.quote(text) + ",\"sha256\":\"" + sha256 + "\"}";
        } catch (IOException | GeneralSecurityException | IllegalArgumentException | IllegalStateException ignored) {
            return "";
        }
    }

    synchronized void close() {
        closed = true;
        result = "";
        if (worker != null) worker.shutdownNow();
    }

    private static boolean validRepo(String repo) {
        return repo != null && REPO.matcher(repo).matches() && !repo.endsWith("/.") && !repo.endsWith("/..");
    }

    private static RSAPublicKey parsePublicKey(String encoded) {
        if (encoded == null || encoded.isEmpty() || encoded.length() > 8192) return null;
        try {
            byte[] der = decodeBase64(encoded);
            PublicKey parsed = KeyFactory.getInstance("RSA").generatePublic(new X509EncodedKeySpec(der));
            if (!(parsed instanceof RSAPublicKey) || !Arrays.equals(der, parsed.getEncoded())) return null;
            RSAPublicKey rsa = (RSAPublicKey) parsed;
            return rsa.getModulus().bitLength() >= 2048 ? rsa : null;
        } catch (GeneralSecurityException | IllegalArgumentException ignored) {
            return null;
        }
    }

    private static boolean isAsciiJson(String envelope) {
        if (envelope == null || envelope.length() > PACK_LIMIT) return false;
        boolean inString = false;
        for (int i = 0; i < envelope.length(); i++) {
            char c = envelope.charAt(i);
            if (c == '"') {
                inString = !inString;
            } else if (c == '\\' && inString) {
                // Some JsonReader versions accept non-JSON escapes even in strict mode.
                if (++i == envelope.length() || "\"\\/bfnrtu".indexOf(envelope.charAt(i)) < 0) return false;
            } else if ((c < ' ' || c > '~') && (inString || (c != '\t' && c != '\r' && c != '\n'))) {
                return false;
            }
        }
        return !inString;
    }

    private static byte[] decodeBase64(String encoded) {
        byte[] bytes = Base64.decode(encoded, Base64.NO_WRAP);
        if (!Base64.encodeToString(bytes, Base64.NO_WRAP).equals(encoded)) {
            throw new IllegalArgumentException("Noncanonical base64");
        }
        return bytes;
    }

    static URI requestUri(String repo, String kind, double revision) {
        if (!validRepo(repo)) return null;
        String path;
        if ("manifest".equals(kind) && revision == 0) {
            path = "/releases/latest/download/content-manifest.json";
        } else if ("pack".equals(kind) && revision >= 1 && revision <= Integer.MAX_VALUE
                && revision == (int) revision) {
            path = "/releases/download/content-v" + (int) revision + "/content-pack.json";
        } else {
            return null;
        }
        return URI.create("https://github.com/" + repo + path);
    }

    static boolean allowedUri(URI uri) {
        if (!"https".equalsIgnoreCase(uri.getScheme()) || uri.getHost() == null
                || uri.getRawUserInfo() != null || uri.getRawFragment() != null) return false;
        String host = uri.getHost().toLowerCase(Locale.ROOT);
        String authority = uri.getRawAuthority().toLowerCase(Locale.ROOT);
        if (!authority.equals(host) && !authority.equals(host + ":443")) return false;
        return host.equals("github.com") || host.equals("release-assets.githubusercontent.com")
                || host.equals("objects.githubusercontent.com") || host.equals("github-releases.githubusercontent.com");
    }

    static URI redirectUri(URI current, String location) throws IOException {
        if (location == null || location.isEmpty() || location.length() > 8192) {
            throw new IOException("Missing or oversized redirect");
        }
        try {
            URI next = current.resolve(new URI(location));
            if (!allowedUri(next)) throw new IOException("Disallowed redirect");
            return next;
        } catch (URISyntaxException | IllegalArgumentException e) {
            throw new IOException("Invalid redirect", e);
        }
    }

    private static String fetch(URI initialUri, int limit) throws IOException {
        URI uri = initialUri;
        long deadline = System.nanoTime() + TRANSFER_TIMEOUT_NANOS;
        for (int redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
            if (!allowedUri(uri)) throw new IOException("Disallowed endpoint");
            checkDeadline(deadline);
            HttpsURLConnection connection = (HttpsURLConnection) uri.toURL().openConnection();
            try {
                connection.setInstanceFollowRedirects(false);
                connection.setRequestMethod("GET");
                connection.setConnectTimeout(CONNECT_TIMEOUT_MS);
                connection.setReadTimeout(READ_TIMEOUT_MS);
                connection.setUseCaches(false);
                connection.setRequestProperty("Accept-Encoding", "identity");
                int status = connection.getResponseCode();
                if (status == 301 || status == 302 || status == 303 || status == 307 || status == 308) {
                    if (redirects == MAX_REDIRECTS) throw new IOException("Too many redirects");
                    uri = redirectUri(uri, connection.getHeaderField("Location"));
                    continue;
                }
                if (status != 200) throw new IOException("Unexpected HTTP status");
                long length = connection.getContentLengthLong();
                String encoding = connection.getContentEncoding();
                if (length > limit || (encoding != null && !"identity".equalsIgnoreCase(encoding))) {
                    throw new IOException("Unsupported response size or encoding");
                }
                try (InputStream body = connection.getInputStream()) {
                    byte[] bytes = readBounded(body, limit, deadline);
                    if (length >= 0 && length != bytes.length) throw new IOException("Incomplete response");
                    return decodeUtf8(bytes);
                }
            } finally {
                connection.disconnect();
            }
        }
        throw new IOException("Too many redirects");
    }

    static byte[] readBounded(InputStream stream, int limit, long deadline) throws IOException {
        ByteArrayOutputStream output = new ByteArrayOutputStream(Math.min(4096, limit));
        byte[] buffer = new byte[4096];
        while (true) {
            checkDeadline(deadline);
            int remaining = limit - output.size();
            int count = stream.read(buffer, 0, Math.min(buffer.length, remaining + 1));
            checkDeadline(deadline);
            if (count < 0) return output.toByteArray();
            if (count > remaining) throw new IOException("Oversized response");
            output.write(buffer, 0, count);
        }
    }

    private static void checkDeadline(long deadline) throws IOException {
        if (Thread.currentThread().isInterrupted() || System.nanoTime() - deadline >= 0) {
            throw new IOException("Request expired");
        }
    }

    static String decodeUtf8(byte[] bytes) throws CharacterCodingException {
        return StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes)).toString();
    }

    private static String hex(byte[] bytes) {
        String digits = "0123456789abcdef";
        StringBuilder text = new StringBuilder(bytes.length * 2);
        for (byte value : bytes) {
            text.append(digits.charAt((value & 0xff) >>> 4));
            text.append(digits.charAt(value & 0x0f));
        }
        return text.toString();
    }
}
