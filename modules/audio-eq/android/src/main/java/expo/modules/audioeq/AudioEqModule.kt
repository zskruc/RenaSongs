package expo.modules.audioeq

import android.content.Context
import android.media.AudioManager
import android.media.audiofx.AudioEffect
import android.media.audiofx.Equalizer
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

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
      return
    }
    val eq = runCatching { Equalizer(0, sessionId) }.getOrNull() ?: return
    val configured = runCatching {
      applyLevels(sessionId, eq)
      eq.setEnabled(true) == AudioEffect.SUCCESS
    }.getOrDefault(false)
    if (configured) {
      effects[sessionId] = eq
    } else {
      runCatching { eq.release() }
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
      effects.remove(sessionId)?.let { runCatching { it.release() } }
    }

    Function("setEnabled") { on: Boolean ->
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
