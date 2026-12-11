package br.contabil.tunel

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.net.Network
import android.net.wifi.WifiManager
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.util.Log
import com.google.android.gms.tasks.Tasks
import com.google.firebase.Timestamp
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.firestore.DocumentReference
import com.google.firebase.firestore.DocumentSnapshot
import com.google.firebase.firestore.FieldValue
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.ListenerRegistration
import java.io.IOException
import java.net.HttpURLConnection
import java.net.InetSocketAddress
import java.net.Socket
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import kotlin.concurrent.thread

private const val TAG = "tunel"
private const val TICK = 60_000L
private const val RETRY = 30_000L
private const val EXPIRES = 24 * 3_600_000L
// Abre o monitor proprio de cameras; se nao estiver instalado, cai no ISIC Lite.
private val CAMERAS = listOf("br.contabil.monitor", "com.intelbras.isiclite")
// Depois de ligar, a tela inicial do aparelho ainda esta abrindo: tenta mais de uma vez.
private val CAMERAS_AFTER = longArrayOf(15_000, 45_000)

/** Escuta a plataforma, imprime e avisa o PC. */
class TunelService : Service() {
    companion object {
        const val BOOTED = "ligou"
    }

    private val handler = Handler(Looper.getMainLooper())
    private val printing = Executors.newSingleThreadExecutor()
    private val poking = Executors.newSingleThreadExecutor()
    private val queued = AtomicInteger()
    private val listeners = mutableListOf<ListenerRegistration>()
    private var pending = listOf<DocumentSnapshot>()
    private var lastRequest = ""
    private var wake: PowerManager.WakeLock? = null
    private var wifi: WifiManager.WifiLock? = null

    private val app get() = application as App
    private val root get() = "empresa/principal"

    /** Entre 22h e 4h (horario local) o ciclo de um minuto nao avisa o PC nem reimprime; so os pedidos em tempo real. */
    private fun noite(): Boolean {
        val hora = java.util.Calendar.getInstance().get(java.util.Calendar.HOUR_OF_DAY)
        return hora >= 22 || hora < 4
    }

    private val tick = object : Runnable {
        override fun run() {
            // Nada aqui pode interromper o ciclo: e ele que religa o tunel.
            try {
                if (listeners.isEmpty()) listen() else if (!noite()) {
                    poke()
                    // O que falhou por falta de rede e tentado de novo, sem empilhar tentativas.
                    if (queued.get() == 0) printPending()
                }
            } catch (e: Exception) {
                Log.w(TAG, "ciclo falhou: ${e.javaClass.simpleName}")
                stopListening()
            }
            handler.postDelayed(this, if (listeners.isEmpty()) RETRY else TICK)
        }
    }

    /** Rede de volta: religa na hora, sem esperar o intervalo crescente do Firestore. */
    private val network = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(available: Network) {
            handler.post {
                stopListening()
                handler.removeCallbacks(tick)
                handler.post(tick)
            }
        }

        override fun onLost(lost: Network) {
            Estado.conexao = "sem rede, aguardando voltar"
        }
    }

    private fun openCameras() {
        val intent = CAMERAS.firstNotNullOfOrNull { pkg ->
            packageManager.getLeanbackLaunchIntentForPackage(pkg) ?: packageManager.getLaunchIntentForPackage(pkg)
        }
        if (intent == null) {
            Log.w(TAG, "app de cameras nao encontrado")
            return
        }
        startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        getSystemService(NotificationManager::class.java).createNotificationChannel(
            NotificationChannel(TAG, "Túnel", NotificationManager.IMPORTANCE_LOW)
        )
        startForeground(
            1,
            Notification.Builder(this, TAG)
                .setSmallIcon(android.R.drawable.stat_sys_upload)
                .setContentTitle("Túnel Contábil ativo")
                .build()
        )
        wake = getSystemService(PowerManager::class.java)
            .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "tunel:ativo").apply { acquire() }
        wifi = (applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager)
            .createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "tunel:wifi").apply { acquire() }
        // Registrar o callback ja avisa a rede atual e dispara o primeiro ciclo.
        getSystemService(ConnectivityManager::class.java).registerDefaultNetworkCallback(network)
        handler.post(tick)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.getBooleanExtra(BOOTED, false) == true) {
            CAMERAS_AFTER.forEach { handler.postDelayed(::openCameras, it) }
        }
        return START_STICKY
    }

    override fun onDestroy() {
        getSystemService(ConnectivityManager::class.java).unregisterNetworkCallback(network)
        handler.removeCallbacksAndMessages(null)
        stopListening()
        wake?.release()
        wifi?.release()
        super.onDestroy()
    }

    private fun stopListening() {
        listeners.forEach { it.remove() }
        listeners.clear()
        pending = emptyList()
    }

    private fun listen() {
        if (!app.start()) return
        if (FirebaseAuth.getInstance().currentUser == null) {
            if (!Estado.conexao.startsWith("falha")) Estado.conexao = "sem login"
            return
        }
        val db = FirebaseFirestore.getInstance()
        listeners += db.document("$root/sincronizacao/pedido").addSnapshotListener { doc, error ->
            if (error != null) return@addSnapshotListener failed(error.code.name)
            Estado.conexao = "conectado"
            val key = doc?.getTimestamp("criadoEm")?.toString() ?: ""
            if (doc?.getString("estado") == "pendente" && key != lastRequest) {
                lastRequest = key
                poke()
            }
        }
        listeners += db.collection("$root/impressoes").whereEqualTo("estado", "pendente").limit(50)
            .addSnapshotListener { snapshot, error ->
                if (error != null) return@addSnapshotListener failed(error.code.name)
                pending = snapshot?.documents.orEmpty()
                printPending()
            }
    }

    /** Um erro encerra a escuta do Firestore: derruba tudo e o proximo ciclo religa. */
    private fun failed(code: String) {
        Log.w(TAG, "escuta recusada: $code")
        Estado.conexao = "erro ($code), nova tentativa em instantes"
        stopListening()
        handler.removeCallbacks(tick)
        handler.postDelayed(tick, RETRY)
    }

    private fun printPending() {
        val jobs = pending.sortedBy { it.getTimestamp("criadoEm") ?: Timestamp.now() }
        if (jobs.isEmpty()) return
        queued.incrementAndGet()
        printing.execute {
            for (job in jobs) {
                try {
                    print(job)
                } catch (e: Exception) {
                    Log.w(TAG, "impressao adiada: ${e.javaClass.simpleName}")
                }
            }
            queued.decrementAndGet()
        }
    }

    private fun print(job: DocumentSnapshot) {
        val created = job.getTimestamp("criadoEm")?.toDate()?.time ?: return
        if (System.currentTimeMillis() - created > EXPIRES) {
            claim(job.reference, "erro", "Pedido expirado. Envie novamente.")
            return
        }
        val socket = connect()
        // Recibo automatico sem impressora fica na fila e e tentado de novo: nao se perde.
        if (socket == null && job.id.startsWith("auto_")) {
            Estado.impressao = "impressora sem resposta às ${now()}, tentando de novo"
            return
        }
        socket.use {
            // Vira "imprimindo" antes do envio: uma queda no meio nunca imprime duas vezes.
            if (!claim(job.reference, "imprimindo", "")) return
            try {
                val data = Escpos.render(job.getString("conteudo") ?: "")
                send(it ?: throw PrinterError("Impressora da rede não respondeu."), data)
                finish(job.reference, "impresso", "", clear = true)
                Estado.impressao = "ok às ${now()}"
            } catch (e: PrinterError) {
                finish(job.reference, "erro", e.message!!)
                Estado.impressao = "erro às ${now()}: ${e.message}"
            } catch (e: Exception) {
                Log.w(TAG, "falha ao imprimir: ${e.javaClass.simpleName}")
                finish(job.reference, "erro", "Falha ao imprimir no aparelho.")
            }
        }
    }

    private fun fields(estado: String, mensagem: String) = mutableMapOf<String, Any>(
        "estado" to estado, "mensagem" to mensagem, "atualizadoEm" to FieldValue.serverTimestamp()
    )

    /** Transacao: exige o servidor e so um consegue tirar o pedido de "pendente". */
    private fun claim(ref: DocumentReference, estado: String, mensagem: String): Boolean = Tasks.await(
        FirebaseFirestore.getInstance().runTransaction { transaction ->
            val free = transaction.get(ref).getString("estado") == "pendente"
            if (free) transaction.update(ref, fields(estado, mensagem))
            free
        },
        30, TimeUnit.SECONDS
    )

    private fun finish(ref: DocumentReference, estado: String, mensagem: String, clear: Boolean = false) {
        val data = fields(estado, mensagem)
        if (clear) data["conteudo"] = "" // nao guarda dado financeiro depois de impresso
        ref.update(data).addOnFailureListener { Log.w(TAG, "estado final nao gravado") }
    }

    private fun connect(): Socket? {
        val host = app.prefs.getString("impressoraHost", "")!!
        val port = app.prefs.getString("impressoraPorta", "9100")!!.toInt()
        val socket = Socket()
        return try {
            socket.connect(InetSocketAddress(host, port), 10_000)
            socket
        } catch (e: IOException) {
            socket.close()
            null
        }
    }

    private fun send(socket: Socket, data: ByteArray) {
        // Escrita nao tem limite proprio: fecha o socket se a impressora travar.
        val watchdog = thread {
            try {
                Thread.sleep(30_000)
                socket.close()
            } catch (_: InterruptedException) {
            }
        }
        try {
            socket.getOutputStream().apply { write(data); flush() }
        } catch (e: IOException) {
            throw PrinterError("A impressora não aceitou os dados. Confira o papel e a tampa.")
        } finally {
            watchdog.interrupt()
        }
    }

    /** O aviso nao leva dados. Se falhar, o proximo ciclo de um minuto cobre. */
    private fun poke() {
        val host = app.prefs.getString("pcHost", "") ?: ""
        val port = app.prefs.getString("pcPorta", "9191")
        if (host.isEmpty()) return
        poking.execute {
            Estado.aviso = try {
                val connection = URL("http://$host:$port/verificar").openConnection() as HttpURLConnection
                try {
                    connection.requestMethod = "POST"
                    connection.connectTimeout = 5_000
                    connection.readTimeout = 5_000
                    connection.instanceFollowRedirects = false
                    connection.doOutput = true
                    connection.setFixedLengthStreamingMode(0)
                    connection.outputStream.close()
                    if (connection.responseCode == 204) "ok às ${now()}"
                    else "recusado (${connection.responseCode}) às ${now()}"
                } finally {
                    connection.disconnect()
                }
            } catch (e: Exception) {
                "PC não respondeu às ${now()}"
            }
            Log.i(TAG, "aviso: ${Estado.aviso}")
        }
    }

    private fun now() = SimpleDateFormat("HH:mm", Locale("pt", "BR")).format(Date())
}
