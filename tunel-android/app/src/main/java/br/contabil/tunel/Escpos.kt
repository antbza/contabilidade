package br.contabil.tunel

import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import java.io.ByteArrayOutputStream

/** Mensagem que pode ser mostrada para quem pediu a impressao. */
class PrinterError(message: String) : Exception(message)

/** Mesmos bytes de agent/contabil_agent/impressora.py; os vetores de teste vem de la. */
object Escpos {
    private const val MAX_LINES = 1500
    private const val ESC = 0x1b
    private const val GS = 0x1d

    // Caracteres 128..255 da pagina de codigo 850.
    private const val ALTA = "\u00c7\u00fc\u00e9\u00e2\u00e4\u00e0\u00e5\u00e7\u00ea\u00eb\u00e8\u00ef\u00ee\u00ec\u00c4\u00c5\u00c9\u00e6\u00c6\u00f4\u00f6\u00f2\u00fb\u00f9\u00ff\u00d6\u00dc\u00f8\u00a3\u00d8\u00d7\u0192\u00e1\u00ed\u00f3\u00fa\u00f1\u00d1\u00aa\u00ba\u00bf\u00ae\u00ac\u00bd\u00bc\u00a1\u00ab\u00bb\u2591\u2592\u2593\u2502\u2524\u00c1\u00c2\u00c0\u00a9\u2563\u2551\u2557\u255d\u00a2\u00a5\u2510\u2514\u2534\u252c\u251c\u2500\u253c\u00e3\u00c3\u255a\u2554\u2569\u2566\u2560\u2550\u256c\u00a4\u00f0\u00d0\u00ca\u00cb\u00c8\u0131\u00cd\u00ce\u00cf\u2518\u250c\u2588\u2584\u00a6\u00cc\u2580\u00d3\u00df\u00d4\u00d2\u00f5\u00d5\u00b5\u00fe\u00de\u00da\u00db\u00d9\u00fd\u00dd\u00af\u00b4\u00ad\u00b1\u2017\u00be\u00b6\u00a7\u00f7\u00b8\u00b0\u00a8\u00b7\u00b9\u00b3\u00b2\u25a0\u00a0"

    fun render(content: String): ByteArray {
        val job = ByteArrayOutputStream()
        fun put(vararg bytes: Int) = bytes.forEach { job.write(it) }
        try {
            val lines = JSONArray(content)
            if (lines.length() !in 1..MAX_LINES) invalid()
            put(ESC, '@'.code, ESC, 't'.code, 2) // inicia, pagina de codigo 850
            put(ESC, 'E'.code, 1) // tudo em negrito
            for (index in 0 until lines.length()) {
                val line = lines.getJSONObject(index)
                val (size, columns) = when (line.opt("s")) {
                    "a" -> 0x12 to 24
                    "x" -> 0x22 to 16
                    else -> 0x11 to 24
                }
                var text = printable(line.get("t") as? String ?: invalid(), columns)
                val inverse = truthy(line, "i")
                if (inverse) text = center(text, columns) // a tarja vai de ponta a ponta
                val align = if (truthy(line, "c")) 1 else if (truthy(line, "d")) 2 else 0
                put(ESC, 'a'.code, align, GS, '!'.code, size)
                put(GS, 'B'.code, if (inverse) 1 else 0)
                encode(text, job)
                put('\n'.code, GS, 'B'.code, 0)
            }
        } catch (e: JSONException) {
            invalid()
        }
        put(ESC, '@'.code, 10, 10, 10, 10, GS, 'V'.code, 'B'.code, 0) // avanca e corta
        return job.toByteArray()
    }

    private fun invalid(): Nothing = throw PrinterError("Conte\u00fado de impress\u00e3o inv\u00e1lido.")

    private fun truthy(line: JSONObject, key: String): Boolean = when (val value = line.opt(key)) {
        null, JSONObject.NULL -> false
        is Boolean -> value
        is Number -> value.toDouble() != 0.0
        is String -> value.isNotEmpty()
        else -> true
    }

    /** So o texto vem da nuvem: caracteres de controle sao descartados. */
    private fun printable(text: String, columns: Int): String {
        val result = StringBuilder()
        var count = 0
        var i = 0
        while (i < text.length && count < columns) {
            val point = text.codePointAt(i)
            i += Character.charCount(point)
            val hidden = when (Character.getType(point).toByte()) {
                Character.CONTROL, Character.FORMAT, Character.SURROGATE, Character.PRIVATE_USE,
                Character.UNASSIGNED, Character.LINE_SEPARATOR, Character.PARAGRAPH_SEPARATOR -> true
                Character.SPACE_SEPARATOR -> point != ' '.code
                else -> false
            }
            if (!hidden) {
                result.appendCodePoint(point)
                count++
            }
        }
        return result.toString()
    }

    private fun center(text: String, width: Int): String {
        val pad = width - text.codePointCount(0, text.length)
        if (pad <= 0) return text
        val left = pad / 2 + (pad and width and 1)
        return " ".repeat(left) + text + " ".repeat(pad - left)
    }

    private fun encode(text: String, out: ByteArrayOutputStream) {
        var i = 0
        while (i < text.length) {
            val point = text.codePointAt(i)
            i += Character.charCount(point)
            val high = if (point in 128..0xffff) ALTA.indexOf(point.toChar()) else -1
            out.write(if (point < 128) point else if (high >= 0) 128 + high else '?'.code)
        }
    }
}
