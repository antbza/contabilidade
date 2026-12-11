package br.contabil.tunel

import android.app.Activity
import android.app.Application
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.widget.TextView
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.FirebaseFirestoreSettings
import com.google.firebase.firestore.MemoryCacheSettings
import org.json.JSONObject
import java.io.File

/** Estado mostrado na tela; nunca leva conteudo de recibo. */
object Estado {
    @Volatile var conexao = "iniciando"
    @Volatile var impressao = "nenhuma"
    @Volatile var aviso = "nenhum"
}

/**
 * Configuracao do aparelho. Chega em files/provisao.json, gravado por provisionar.ps1 via adb, e
 * o arquivo e apagado depois do login: a senha nao fica guardada.
 */
class App : Application() {
    val prefs by lazy { getSharedPreferences("tunel", Context.MODE_PRIVATE) }

    override fun onCreate() {
        super.onCreate()
        start()
    }

    /** Liga o Firebase se ja houver configuracao; le a provisao pendente. */
    @Synchronized
    fun start(): Boolean {
        val file = File(filesDir, "provisao.json")
        val provision = if (file.exists()) runCatching { JSONObject(file.readText()) }.getOrNull() else null
        if (provision != null) {
            prefs.edit().apply {
                for (key in KEYS) putString(key, provision.getString(key))
            }.apply()
        }
        if (!prefs.contains("apiKey")) {
            Estado.conexao = "aguardando provisionamento"
            return false
        }
        if (FirebaseApp.getApps(this).isEmpty()) {
            FirebaseApp.initializeApp(
                this,
                FirebaseOptions.Builder()
                    .setApiKey(prefs.getString("apiKey", "")!!)
                    .setApplicationId(prefs.getString("appId", "")!!)
                    .setProjectId(prefs.getString("projectId", "")!!)
                    .build()
            )
            // Sem cache em disco: o texto dos recibos nao fica no aparelho.
            FirebaseFirestore.getInstance().firestoreSettings = FirebaseFirestoreSettings.Builder()
                .setLocalCacheSettings(MemoryCacheSettings.newBuilder().build())
                .build()
        }
        if (provision != null) {
            FirebaseAuth.getInstance()
                .signInWithEmailAndPassword(provision.getString("email"), provision.getString("senha"))
                .addOnSuccessListener { file.delete() }
                .addOnFailureListener { Estado.conexao = "falha no login: ${it.javaClass.simpleName}" }
        }
        return true
    }

    private companion object {
        val KEYS = listOf(
            "apiKey", "appId", "projectId", "pcHost", "pcPorta", "impressoraHost", "impressoraPorta"
        )
    }
}

class Boot : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val booted = intent.action == Intent.ACTION_BOOT_COMPLETED
        if (booted || intent.action == Intent.ACTION_MY_PACKAGE_REPLACED) {
            context.startForegroundService(
                Intent(context, TunelService::class.java).putExtra(TunelService.BOOTED, booted)
            )
        }
    }
}

/** Tela unica de estado. Nao le nenhum dado de quem a abre. */
class Inicio : Activity() {
    private val handler = Handler(Looper.getMainLooper())
    private lateinit var text: TextView
    private val refresh = object : Runnable {
        override fun run() {
            text.text = "Túnel Contábil\n\nPlataforma: ${Estado.conexao}\n" +
                "Última impressão: ${Estado.impressao}\nÚltimo aviso ao PC: ${Estado.aviso}"
            handler.postDelayed(this, 2000)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        text = TextView(this).apply {
            textSize = 24f
            setPadding(64, 64, 64, 64)
        }
        setContentView(text)
        startForegroundService(Intent(this, TunelService::class.java))
    }

    override fun onResume() {
        super.onResume()
        refresh.run()
    }

    override fun onPause() {
        handler.removeCallbacks(refresh)
        super.onPause()
    }
}
