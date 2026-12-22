package expo.modules.audioeq

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import android.media.audiofx.AudioEffect
import android.media.audiofx.Equalizer
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.concurrent.thread

private const val WARMUP_SAMPLE_RATE = 44100
private const val WARMUP_MS = 800

/**
 * The system equaliser (android.media.audiofx.Equalizer) over the app's audio.
 * Android's framework does the processing; all that happens here is creating
 * the effect and handing it the gains.
 *
 * One effect per audio SESSION: the player alternates between two ExoPlayers
 * for the crossfade, so two sessions are alive at once and both have to be
 * equalised the same. The state, meaning whether it is on and what the gains
 * are, lives here and is applied to every session that attaches, including the
 * ones that turn up later when a player is recreated.
 */
class AudioEqModule : Module() {
  /** Effect by session id. They only exist while the equaliser is on. */
  private val effects = mutableMapOf<Int, Equalizer>()
  /**
   * The player's live sessions, with an effect on them or not.
   *
   * Kept apart because an attached effect is not free even when it is bypassed:
   * while one is there, Android takes that session off the path that offloads
   * to the DSP and mixes it on the CPU instead. Everyone was paying for that,
   * and the equaliser ships off, so almost nobody was getting anything back.
   */
  private val sessions = linkedSetOf<Int>()
  private val speechSessions = mutableSetOf<Int>()
  private var enabled = false
  private var warmupPending = false
  private var warmupSession = 0
  private var warmupCancelled: AtomicBoolean? = null

  /** Gain per band in millibels; null means not set up yet, so flat. */
  private var levels: ShortArray? = null

  private fun applyLevels(sessionId: Int, eq: Equalizer) {
    val speech = sessionId in speechSessions
    val range = eq.bandLevelRange
    for (i in 0 until eq.numberOfBands) {
      val base = if (enabled) (levels?.getOrNull(i)?.toInt() ?: 0) else 0
      val emphasis = if (speech) voiceGain(eq.getCenterFreq(i.toShort()) / 1000) else 0
      eq.setBandLevel(i.toShort(), (base + emphasis).coerceIn(range[0].toInt(), range[1].toInt()).toShort())
    }
  }

  private fun voiceGain(hz: Int): Int = when (hz) {
    in 0..150 -> -600
    in 151..350 -> -250
    in 650..3600 -> 350
    in 3601..5500 -> 150
    in 8500..Int.MAX_VALUE -> -250
    else -> 0
  }

  /** A session needs an effect only while one of its equalizers is requested. */
  private fun syncEffect(sessionId: Int) {
    if (!enabled && sessionId !in speechSessions) {
      effects.remove(sessionId)?.let { runCatching { it.release() } }
      return
    }
    val existing = effects[sessionId]
    if (existing != null) {
      runCatching { applyLevels(sessionId, existing) }
      if (enabled && warmupPending) primeOutput(sessionId)
      return
    }
    val eq = runCatching { Equalizer(0, sessionId) }.getOrNull() ?: return
    val configured = runCatching {
      applyLevels(sessionId, eq)
      eq.setEnabled(true) == AudioEffect.SUCCESS
    }.getOrDefault(false)
    if (configured) {
      effects[sessionId] = eq
      if (enabled && warmupPending) primeOutput(sessionId)
    } else {
      runCatching { eq.release() }
    }
  }

  /** First cold-start session only. The player's real output still uses its native gain ramp. */
  private fun primeOutput(sessionId: Int) {
    warmupPending = false
    warmupSession = sessionId
    val cancelled = AtomicBoolean(false)
    warmupCancelled = cancelled
    thread(name = "eq-startup", isDaemon = true) {
      if (cancelled.get()) return@thread
      runCatching {
        // Dither at -78 dB reaches effects that skip digital silence.
        val samples = ShortArray(WARMUP_SAMPLE_RATE * WARMUP_MS / 1000 * 2) {
          kotlin.random.Random.nextInt(-4, 5).toShort()
        }
        val track = AudioTrack.Builder()
          .setAudioAttributes(AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build())
          .setAudioFormat(AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT)
            .setSampleRate(WARMUP_SAMPLE_RATE).setChannelMask(AudioFormat.CHANNEL_OUT_STEREO).build())
          .setTransferMode(AudioTrack.MODE_STATIC)
          .setBufferSizeInBytes(samples.size * 2)
          .setSessionId(sessionId)
          .build()
        try {
          // No media session or audio focus, and no wait on the player's startup.
          if (cancelled.get() || track.write(samples, 0, samples.size) != samples.size) return@runCatching
          if (cancelled.get()) return@runCatching
          track.play()
          val deadline = android.os.SystemClock.elapsedRealtime() + WARMUP_MS + 100L
          while (!cancelled.get() && android.os.SystemClock.elapsedRealtime() < deadline) Thread.sleep(20)
        } finally {
          track.release()
        }
      }
    }
  }

  /** Releases every effect; the sessions stay on the books. */
  private fun closeEffects() {
    effects.values.forEach { runCatching { it.release() } }
    effects.clear()
  }

  /**
   * A loose effect on a made-up session, for asking the device about things that
   * are the device's own (its bands, ranges and presets) and not any one piece
   * of playback. It works with the equaliser off too, which is exactly when
   * there is no live effect to ask.
   */
  private fun <T> withScratchEffect(block: (Equalizer) -> T): T? = runCatching {
    val am = appContext.reactContext?.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
      ?: return@runCatching null
    val eq = Equalizer(0, am.generateAudioSessionId())
    try {
      block(eq)
    } finally {
      runCatching { eq.release() }
    }
  }.getOrNull()

  override fun definition() = ModuleDefinition {
    Name("AudioEq")

    OnDestroy {
      warmupCancelled?.set(true)
      closeEffects()
      sessions.clear()
      speechSessions.clear()
    }

    /**
     * What the device's equaliser can do: its bands, their frequencies, the gain
     * range and the presets. Asked through a temporary effect on a spare
     * session, since the answers belong to the device and not to anything
     * playing.
     */
    Function("getInfo") {
      withScratchEffect { eq ->
        val range = eq.bandLevelRange // [min, max] in millibels
        mapOf(
          "supported" to true,
          "bands" to (0 until eq.numberOfBands.toInt()).map { i ->
            mapOf(
              "index" to i,
              // getCenterFreq answers in millihertz.
              "centerFreq" to eq.getCenterFreq(i.toShort()) / 1000,
            )
          },
          "minLevel" to range[0].toInt(),
          "maxLevel" to range[1].toInt(),
          "presets" to (0 until eq.numberOfPresets.toInt()).map { eq.getPresetName(it.toShort()) },
        )
      } ?: mapOf("supported" to false)
    }

    /**
     * Takes note of a player session, called as each player is created. The
     * effect is only created if the equaliser is on; turning it on later
     * attaches it to whatever is playing then.
     */
    Function("attach") { sessionId: Int ->
      if (sessionId <= 0) return@Function
      sessions.add(sessionId)
      syncEffect(sessionId)
    }

    /** Lets a session go, as its player is destroyed. */
    Function("detach") { sessionId: Int ->
      sessions.remove(sessionId)
      speechSessions.remove(sessionId)
      if (warmupSession == sessionId) warmupCancelled?.set(true)
      effects.remove(sessionId)?.let { runCatching { it.release() } }
    }

    Function("prepareStartup") {
      warmupPending = true
    }

    Function("setEnabled") { on: Boolean ->
      if (!on) {
        warmupPending = false
        warmupCancelled?.set(true)
      }
      enabled = on
      sessions.forEach(::syncEffect)
    }

    Function("setSpeechEnhancement") { sessionId: Int, on: Boolean ->
      if (sessionId <= 0) return@Function
      sessions.add(sessionId)
      val changed = if (on) speechSessions.add(sessionId) else speechSessions.remove(sessionId)
      if (changed) syncEffect(sessionId)
    }

    /** Sets every gain (in millibels), as when restoring what was saved. */
    Function("setBandLevels") { millibels: List<Int> ->
      levels = ShortArray(millibels.size) { millibels[it].toShort() }
      sessions.forEach(::syncEffect)
    }

    /** Sets one band, which is a slider being moved. */
    Function("setBandLevel") { band: Int, millibels: Int ->
      val cur = levels
      if (cur != null && band in cur.indices) {
        cur[band] = millibels.toShort()
      }
      sessions.forEach(::syncEffect)
    }

    /** Applies one of the device's presets and answers with the gains it left. */
    Function("usePreset") { preset: Int ->
      // Read the raw preset curve without changing a session's speech gains.
      val next = withScratchEffect { eq ->
        eq.usePreset(preset.toShort())
        (0 until eq.numberOfBands.toInt()).map { eq.getBandLevel(it.toShort()).toInt() }
      } ?: levels?.map { it.toInt() }.orEmpty()
      levels = ShortArray(next.size) { next[it].toShort() }
      sessions.forEach(::syncEffect)
      next
    }

    /** The gains as they are now, in millibels. */
    Function("getBandLevels") { levels?.map { it.toInt() }.orEmpty() }
  }
}
