package br.contabil.tunel

import org.json.JSONArray
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class EscposTest {
    @Test
    fun mesmosBytesDoAgente() {
        val cases = JSONArray(javaClass.getResource("/vetores.json")!!.readText())
        for (i in 0 until cases.length()) {
            val case = cases.getJSONObject(i)
            val hex = Escpos.render(case.getString("conteudo")).joinToString("") { "%02x".format(it) }
            assertEquals("caso $i", case.getString("hex"), hex)
        }
    }

    @Test
    fun conteudoInvalido() {
        val big = "[" + List(1501) { """{"t":"a"}""" }.joinToString(",") + "]"
        for (content in listOf("", "{}", "[]", "[1]", """[{"s":"a"}]""", big)) {
            assertThrows(PrinterError::class.java) { Escpos.render(content) }
        }
    }
}
