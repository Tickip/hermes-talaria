package com.tickip.talaria.watch

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class AskPreviewTest {
    private fun req(method: String, params: String) = JSONObject("""{"id":"srq-1","method":"$method","params":$params}""")

    @Test
    fun `approval shows why and the first line of the command`() {
        val p = AskPreview.describe(req("approval", """{"command":"sudo systemctl restart auditor-console","description":"stop/restart system service"}"""))!!
        assertEquals("Approve: stop/restart system service", p.heading)
        assertEquals("sudo systemctl restart auditor-console", p.detail)
    }

    @Test
    fun `a long multi-line command is cut and marked as more`() {
        val long = "python3 - <<'EOF'\\n" + "x = 1\\n".repeat(40) + "EOF"
        val p = AskPreview.describe(req("approval", """{"command":"$long","description":"run a script"}"""))!!
        assertEquals("python3 - <<'EOF' …", p.detail)
    }

    @Test
    fun `clarify shows the first question`() {
        val p = AskPreview.describe(req("clarify", """{"questions":[{"qid":"q1","question":"Which environment?"},{"qid":"q2","question":"When?"}]}"""))!!
        assertEquals("Hermes has 2 questions", p.heading)
        assertEquals("Which environment?", p.detail)
    }

    @Test
    fun `passwords say what they are for, never anything else`() {
        assertEquals("Sudo password needed", AskPreview.describe(req("sudo", """{"command":"apt-get install -y htop"}"""))!!.heading)
        assertNull(AskPreview.describe(req("preview.read", "{}")))
        assertNull(AskPreview.describe(null))
    }
}
