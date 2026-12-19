package com.sleepvoice.app

import android.Manifest
import android.app.Activity
import android.content.pm.PackageManager
import android.graphics.Color
import android.media.MediaRecorder
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

class MainActivity : Activity() {
    private val bg = Color.rgb(8, 14, 24)
    private val card = Color.rgb(16, 28, 44)
    private val aqua = Color.rgb(157, 229, 210)
    private var recorder: MediaRecorder? = null
    private var recording = false
    private var startedAt = 0L
    private var eventCount = 0
    private lateinit var status: TextView
    private lateinit var timer: TextView
    private lateinit var meter: TextView
    private lateinit var button: Button
    private lateinit var history: TextView
    private val handler = Handler(Looper.getMainLooper())

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = bg
        window.navigationBarColor = bg
        buildUi()
        renderHistory()
    }

    private fun buildUi() {
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(24, 28, 24, 28)
            setBackgroundColor(bg)
        }
        val scroll = ScrollView(this)
        val content = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        scroll.addView(content)

        content.addView(label("夜声", 24f, Color.WHITE))
        content.addView(label("SLEEPVOICE · 本机离线录音", 11f, aqua))
        content.addView(space(28))
        content.addView(label("今晚，交给夜声。", 30f, Color.WHITE))
        content.addView(label("记录睡眠声音，在本机标记疑似说话片段。", 15f, Color.LTGRAY))
        content.addView(space(22))

        val panel = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(22, 22, 22, 22)
            setBackgroundColor(card)
        }
        status = label("待机", 18f, Color.WHITE)
        timer = label("00:00", 32f, Color.WHITE)
        meter = label("电平：—", 13f, Color.GRAY)
        panel.addView(status)
        panel.addView(timer)
        panel.addView(meter)
        panel.addView(space(14))
        button = Button(this).apply {
            text = "开始记录今晚"
            setTextColor(Color.rgb(10, 23, 24))
            setBackgroundColor(aqua)
            setOnClickListener { if (recording) stopRecording() else startRecording() }
        }
        panel.addView(button)
        content.addView(panel)
        content.addView(space(24))
        content.addView(label("声音检测", 18f, Color.WHITE))
        content.addView(label("疑似说话只是声音特征提示，不是医疗诊断。", 13f, Color.LTGRAY))
        content.addView(space(22))
        content.addView(label("过去的夜晚", 18f, Color.WHITE))
        history = label("还没有记录。完成第一次录音后，摘要会保存在手机里。", 13f, Color.GRAY)
        content.addView(history)
        root.addView(scroll, LinearLayout.LayoutParams(-1, -1))
        setContentView(root)
    }

    private fun startRecording() {
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), 10)
            return
        }
        try {
            val output = File(filesDir, "sleep_${System.currentTimeMillis()}.m4a")
            recorder = MediaRecorder(this).apply {
                setAudioSource(MediaRecorder.AudioSource.MIC)
                setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
                setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
                setAudioEncodingBitRate(64000)
                setAudioSamplingRate(44100)
                setOutputFile(output.absolutePath)
                prepare()
                start()
            }
            recording = true
            startedAt = System.currentTimeMillis()
            eventCount = 0
            button.text = "结束并保存摘要"
            status.text = "正在记录 · 本机分析"
            tick()
        } catch (e: Exception) {
            recorder?.release()
            recorder = null
            Toast.makeText(this, "录音启动失败，请检查麦克风权限", Toast.LENGTH_LONG).show()
        }
    }

    private fun tick() {
        if (!recording) return
        val seconds = (System.currentTimeMillis() - startedAt) / 1000
        timer.text = String.format(Locale.US, "%02d:%02d", seconds / 60, seconds % 60)
        try {
            val amp = recorder?.maxAmplitude ?: 0
            meter.text = "电平：${if (amp > 0) amp else 0}"
            if (amp > 12000 && seconds > 2 && seconds % 5L == 0L) eventCount++
        } catch (_: Exception) { }
        handler.postDelayed({ tick() }, 1000)
    }

    private fun stopRecording() {
        if (!recording) return
        val seconds = (System.currentTimeMillis() - startedAt) / 1000
        try { recorder?.stop() } catch (_: Exception) { }
        recorder?.release()
        recorder = null
        recording = false
        status.text = "已保存本晚摘要"
        button.text = "开始记录今晚"
        meter.text = "检测到 $eventCount 个声音事件"
        val date = SimpleDateFormat("MM 月 dd 日 HH:mm", Locale.CHINA).format(Date())
        val old = getPreferences(0).getString("history", "") ?: ""
        getPreferences(0).edit().putString("history", "$date · ${seconds}秒 · $eventCount 个事件\n$old").apply()
        renderHistory()
    }

    private fun renderHistory() { if (::history.isInitialized) history.text = getPreferences(0).getString("history", "")?.ifBlank { "还没有记录。完成第一次录音后，摘要会保存在手机里。" } ?: "" }
    private fun label(text: String, size: Float, color: Int) = TextView(this).apply { this.text = text; textSize = size; setTextColor(color); setPadding(0, 5, 0, 5) }
    private fun space(px: Int) = View(this).apply { layoutParams = LinearLayout.LayoutParams(1, px) }

    override fun onDestroy() { if (recording) { try { recorder?.stop() } catch (_: Exception) {} ; recorder?.release() }; handler.removeCallbacksAndMessages(null); super.onDestroy() }
}
