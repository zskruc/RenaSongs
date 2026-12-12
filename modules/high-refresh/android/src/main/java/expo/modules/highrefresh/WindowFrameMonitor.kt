package expo.modules.highrefresh

import android.os.Build
import android.os.Handler
import android.os.SystemClock
import android.view.FrameMetrics
import android.view.Window

/** Native measurements are collected only in diagnostic sessions. All accesses run on main. */
internal class WindowFrameMonitor(private val handler: Handler) {
  private val attached = mutableMapOf<Window, String>()
  private val completed = ArrayDeque<Map<String, Any?>>()
  var enabled = false
    private set
  private var started = SystemClock.elapsedRealtime()
  private var frames = 0
  private var missed = 0
  private var lost = 0
  private var worst = 0L
  private var measuredWindow: Window? = null
  private var windowType: String? = null

  private val listener = Window.OnFrameMetricsAvailableListener { window, metrics, dropped ->
    if (!enabled || window !in attached || !window.decorView.hasWindowFocus()) return@OnFrameMetricsAvailableListener
    focus(window, SystemClock.elapsedRealtime())
    lost += dropped
    val duration = metrics.getMetric(FrameMetrics.TOTAL_DURATION)
    if (duration > 0L) {
      val deadline = if (Build.VERSION.SDK_INT >= 31) metrics.getMetric(FrameMetrics.DEADLINE) else -1L
      val budget = if (deadline > 0L) deadline else refreshRate(window)?.let { (1_000_000_000 / it).toLong() }
      frames++
      if (budget != null && duration > budget) missed++
      worst = maxOf(worst, duration)
    }
  }

  fun setEnabled(value: Boolean) {
    if (enabled == value) return
    enabled = value
    measuredWindow = null
    windowType = null
    completed.clear()
    reset(SystemClock.elapsedRealtime())
  }

  fun observe(windows: Map<Window, String>) {
    val desired = if (enabled) windows else emptyMap()
    measuredWindow?.let { if (it !in desired) focus(null, SystemClock.elapsedRealtime()) }
    for (window in attached.keys.filter { it !in desired }) {
      attached.remove(window)
      try { window.removeOnFrameMetricsAvailableListener(listener) } catch (_: IllegalArgumentException) { }
    }
    for ((window, type) in desired) {
      if (window in attached) continue
      val view = window.decorView
      if (view.isAttachedToWindow && !view.isHardwareAccelerated) continue
      try {
        window.addOnFrameMetricsAvailableListener(listener, handler)
        attached[window] = type
      } catch (_: IllegalArgumentException) { }
    }
  }

  fun takeSample(window: Window?): Map<String, Any?>? {
    if (!enabled || window == null) return null
    val now = SystemClock.elapsedRealtime()
    focus(window, now)
    val sample = sample(window, now)
    val previous = completed.toList()
    completed.clear()
    reset(now)
    return mapOf("current" to sample, "completed" to previous)
  }

  private fun sample(window: Window, now: Long) = mapOf("displayHz" to refreshRate(window),
    "elapsedMs" to now - started, "frames" to frames, "overBudget" to missed,
    "lostReports" to lost, "worstMs" to worst / 1_000_000.0,
    "at" to System.currentTimeMillis(), "window" to windowType)

  private fun refreshRate(window: Window) = window.decorView.display?.refreshRate?.takeIf { it.isFinite() && it > 0 }

  private fun focus(window: Window?, now: Long) {
    if (measuredWindow == window) return
    val previous = measuredWindow
    if (previous != null && (frames > 0 || lost > 0)) {
      completed.addLast(sample(previous, now))
      if (completed.size > 12) completed.removeFirst()
    }
    measuredWindow = window
    windowType = window?.let { attached[it] }
    reset(now)
  }

  private fun reset(now: Long) {
    started = now
    frames = 0
    missed = 0
    lost = 0
    worst = 0L
  }
}
