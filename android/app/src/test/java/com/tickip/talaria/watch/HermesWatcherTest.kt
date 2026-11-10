package com.tickip.talaria.watch

import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import org.junit.AfterClass
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.BeforeClass
import org.junit.Test
import java.io.File
import java.net.ServerSocket
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.TimeUnit

/** Runs the watcher against the repository's mock Hermes (needs Node). */
class HermesWatcherTest {
    companion object {
        private var server: Process? = null
        private var base = ""
        private val http = OkHttpClient()

        @BeforeClass
        @JvmStatic
        fun startMock() {
            val script = generateSequence(File("").absoluteFile) { it.parentFile }
                .map { File(it, "mock/server.mjs") }.firstOrNull { it.exists() }
            val node = runCatching { ProcessBuilder("node", "--version").start().waitFor() == 0 }.getOrDefault(false)
            assumeTrue("mock server and node are needed", script != null && node)
            val port = ServerSocket(0).use { it.localPort }
            base = "http://127.0.0.1:$port/"
            server = ProcessBuilder("node", script!!.path, "--port", "$port").redirectErrorStream(true)
                .redirectOutput(File(System.getProperty("java.io.tmpdir"), "talaria-mock.log")).start()
            val deadline = System.currentTimeMillis() + 15_000
            while (System.currentTimeMillis() < deadline) {
                val up = runCatching { http.newCall(Request.Builder().url(base + "api/auth/providers").build()).execute().use { it.isSuccessful } }.getOrDefault(false)
                if (up) return
                Thread.sleep(100)
            }
            error("mock server did not start")
        }

        @AfterClass
        @JvmStatic
        fun stopMock() {
            server?.destroy()
        }
    }

    private fun post(path: String, json: String = "{}", cookie: String? = null): okhttp3.Response =
        http.newCall(
            Request.Builder().url(base + path.trimStart('/')).post(json.toRequestBody("application/json".toMediaType()))
                .apply { cookie?.let { header("Cookie", it) } }.build(),
        ).execute()

    private fun login(): String = post("auth/password-login", """{"provider":"basic","username":"hermes","password":"hermes","next":""}""").use {
        it.header("Set-Cookie")!!.substringBefore(';')
    }

    private class Recorder : HermesWatcher.Listener {
        val t = Transitions()
        val alerts = CopyOnWriteArrayList<Alert>()
        val states = CopyOnWriteArrayList<HermesWatcher.State>()
        override fun onChats(chats: List<LiveChat>) { alerts += t.update(chats) }
        override fun onState(state: HermesWatcher.State, detail: String) { states += state }
    }

    private fun waitFor(what: String, ms: Long = 10_000, check: () -> Boolean) {
        val deadline = System.currentTimeMillis() + ms
        while (System.currentTimeMillis() < deadline) {
            if (check()) return
            Thread.sleep(50)
        }
        throw AssertionError("timed out waiting for $what")
    }

    @Test
    fun `notices a question, its answer and a finished reply`() {
        post("__mock/reset").close()
        val cookie = login()
        val stored = post("__mock/seed?messages=4&title=Backups").use { JSONObject(it.body!!.string()).getString("storedId") }
        val rec = Recorder()
        val w = HermesWatcher(base, { cookie }, rec, pollMs = 300)
        try {
            w.start()
            waitFor("connected") { rec.states.contains(HermesWatcher.State.WATCHING) }

            post("__mock/ask?session=$stored&kind=approval").close()
            waitFor("needs you") { rec.alerts.any { it is Alert.NeedsYou } }
            val needs = rec.alerts.first { it is Alert.NeedsYou } as Alert.NeedsYou
            assertEquals(stored, needs.key)
            assertEquals("Backups", needs.title)
            // What it asks, read without joining the chat.
            var asked: org.json.JSONObject? = null
            var done = false
            w.openRequest(needs.liveId) { asked = it; done = true }
            waitFor("open request") { done }
            assertEquals("Approve: Reboot the server", AskPreview.describe(asked)!!.heading)
            assertEquals("shutdown -r now", AskPreview.describe(asked)!!.detail)

            post("__mock/stream?session=$stored&paragraphs=3&interval=20").close()
            waitFor("finished") { rec.alerts.any { it is Alert.Finished } }
            assertTrue(rec.alerts.any { it is Alert.Finished && it.key == stored })
        } finally {
            w.stop()
        }
    }

    @Test
    fun `reports signed out without a login`() {
        val rec = Recorder()
        val w = HermesWatcher(base, { null }, rec, pollMs = 300)
        try {
            w.start()
            waitFor("signed out") { rec.states.contains(HermesWatcher.State.SIGNED_OUT) }
        } finally {
            w.stop()
        }
        TimeUnit.MILLISECONDS.sleep(50)
    }

    @Test
    fun `reconnects after Hermes drops the connection`() {
        post("__mock/reset").close()
        val cookie = login()
        val rec = Recorder()
        val w = HermesWatcher(base, { cookie }, rec, pollMs = 300)
        try {
            w.start()
            waitFor("connected") { rec.states.contains(HermesWatcher.State.WATCHING) }
            post("__mock/drop").close()
            waitFor("offline") { rec.states.contains(HermesWatcher.State.OFFLINE) }
            waitFor("back", 15_000) { rec.states.last() == HermesWatcher.State.WATCHING }
        } finally {
            w.stop()
        }
    }
}
