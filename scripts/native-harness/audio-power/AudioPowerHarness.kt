@file:OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)

package expo.modules.audio

import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer
import expo.modules.kotlin.AppContext
import java.lang.reflect.Proxy
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestCoroutineScheduler
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain

private class NativePlayer {
  var playing = false
  var state = Player.STATE_IDLE
  var position = 0L
  var volume = 1f
  var released = false
  val listeners = mutableListOf<Player.Listener>()
  val player = Proxy.newProxyInstance(ExoPlayer::class.java.classLoader, arrayOf(ExoPlayer::class.java)) { _, method, args ->
    when (method.name) {
      "addListener" -> { listeners.add(args!![0] as Player.Listener); null }
      "removeListener" -> { listeners.remove(args!![0]); null }
      "isPlaying" -> playing
      "getPlaybackState" -> state
      "getCurrentPosition" -> position
      "getDuration" -> 600_000L
      "getVolume" -> volume
      "setVolume" -> { volume = args!![0] as Float; null }
      "release" -> { released = true; null }
      "toString" -> "TestExoPlayer"
      "hashCode" -> System.identityHashCode(this)
      "equals" -> false
      else -> error("Unexpected ExoPlayer call: ${method.name}")
    }
  } as ExoPlayer

  fun playing(value: Boolean) { playing = value; listeners.toList().forEach { it.onIsPlayingChanged(value) } }
  fun state(value: Int) { state = value; listeners.toList().forEach { it.onPlaybackStateChanged(value) } }
}

private class Probe(native: NativePlayer, context: AppContext) : BaseAudioPlayer(native.player, context, 500.0, "status") {
  init { installPlayerListeners(); startUpdating() }
  override fun currentStatus(): Map<String, Any?> = mapOf("position" to ref.currentPosition)
  override fun setPlaybackRate(rate: Float) {}
  fun hasTicker() = hasPeriodicStatusUpdates
  fun policy(background: Boolean, precise: Boolean) {
    setStatusUpdateInterval(PlaybackPowerPolicy(background, precise).statusInterval(500L))
  }
}

fun main() {
  var checks = 0
  fun verified(message: String, block: () -> Unit) { block(); checks++; println("PASS $message") }
  verified("local/remote/unknown source classification and JS next-source fence") {
    val local = PlaybackPowerPolicy(networkRequired = false)
    check(local.wakeMode(listOf("file:///offline/song.m4a")) == PlaybackWakeMode.LOCAL)
    check(local.wakeMode(listOf("android.resource://app/raw/a", "asset:///next.mp3")) == PlaybackWakeMode.LOCAL)
    check(local.wakeMode(listOf("file:///a", "https://server/next")) == PlaybackWakeMode.NETWORK)
    check(local.wakeMode(listOf("https://server/current", "file:///next")) == PlaybackWakeMode.NETWORK)
    check(local.wakeMode(listOf("content://cloud/provider")) == PlaybackWakeMode.NETWORK)
    check(local.wakeMode(listOf(null)) == PlaybackWakeMode.NETWORK)
    check(local.wakeMode(emptyList()) == PlaybackWakeMode.NETWORK)
    check(PlaybackPowerPolicy().wakeMode(listOf("file:///a")) == PlaybackWakeMode.NETWORK)
  }
  verified("offload requires explicit single-item background permission and rejects gapless/repeat/effects") {
    val enabled = PlaybackPowerPolicy(background = true, precise = false, allowOffload = true)
    check(enabled.offloadAllowed(1, false, 1f, 1f, false))
    check(!enabled.offloadAllowed(2, false, 1f, 1f, false))
    check(!enabled.offloadAllowed(1, true, 1f, 1f, false))
    check(!enabled.offloadAllowed(1, false, 1.25f, 1f, false))
    check(!enabled.offloadAllowed(1, false, 1f, 0.9f, false))
    check(!enabled.offloadAllowed(1, false, 1f, 1f, true))
    check(!enabled.copy(precise = true).offloadAllowed(1, false, 1f, 1f, false))
    check(!enabled.copy(background = false).offloadAllowed(1, false, 1f, 1f, false))
    check(!enabled.copy(allowOffload = false).offloadAllowed(1, false, 1f, 1f, false))
  }
  verified("equalizer soft start waits past READY for the audio output to advance") {
    val gain = EqualizerStartupGain()
    gain.configure(true, 11, false)
    check(gain.gain(11, false, 0) == 0f)
    check(gain.gain(11, true, 12_000) == 0f)
    check(gain.nextUpdateDelay(12_000) == 1_000L)
    // The S25 may report READY well before there is audio at the output.
    check(gain.gain(11, true, 12_160) == 0f)
    check(gain.gain(11, true, 12_160, outputAdvancing = true) == 0f)
    check(gain.nextUpdateDelay(12_160) == 20L)
    check(gain.gain(11, true, 12_260, outputAdvancing = true) == 0.5f)
    check(gain.gain(11, true, 12_360) == 1f)
    check(gain.gain(11, false, 14_000) == 1f)
    check(gain.gain(11, true, 16_000) == 1f)
    check(gain.gain(13, false, 18_000) == 0f)
    check(gain.gain(13, true, 21_000) == 0f)
  }
  verified("equalizer fallback waits for a fresh READY period and still fades in") {
    val gain = EqualizerStartupGain()
    gain.configure(true, 11, false)
    check(gain.gain(11, true, 0) == 0f)
    check(gain.gain(11, false, 400, outputAdvancing = true) == 0f)
    check(gain.gain(11, true, 1_200) == 0f)
    check(gain.gain(11, true, 2_199) == 0f)
    check(gain.gain(11, true, 2_200) == 0f)
    check(gain.gain(11, true, 2_300) == 0.5f)
    check(gain.gain(11, true, 2_400) == 1f)
  }
  verified("an interrupted startup waits for audio again before warming the session") {
    val gain = EqualizerStartupGain()
    gain.configure(true, 11, false)
    check(gain.gain(11, true, 100, outputAdvancing = true) == 0f)
    check(gain.gain(11, true, 160) == 0.3f)
    check(gain.gain(11, false, 170) == 0f)
    check(gain.gain(11, true, 900) == 0f)
    check(gain.gain(11, true, 1_100, outputAdvancing = true) == 0f)
    check(gain.gain(11, true, 1_200) == 0.5f)
    check(gain.gain(11, true, 1_300) == 1f)
  }
  verified("toggling equalizer during audible playback keeps the current gain") {
    val gain = EqualizerStartupGain()
    gain.configure(true, 11, true)
    check(gain.gain(11, true, 0) == 1f)
    gain.configure(false, 11, false)
    check(gain.gain(11, false, 20) == 1f)
    gain.configure(true, 11, false)
    check(gain.gain(11, true, 40) == 1f)
    check(playbackOutputVolume(0.8f, muted = false, ducked = true, startupGain = 0.5f) == 0.2f)
  }
  val clock = TestCoroutineScheduler()
  val dispatcher = StandardTestDispatcher(clock)
  Dispatchers.setMain(dispatcher)
  try {
    val native = NativePlayer()
    val probe = Probe(native, AppContext(CoroutineScope(dispatcher)))
    verified("idle actual BaseAudioPlayer owns no polling job") {
      clock.runCurrent(); check(!probe.hasTicker())
      clock.advanceTimeBy(60_000); clock.runCurrent(); check(probe.emitted.isEmpty())
    }
    native.state(Player.STATE_READY); native.playing(true); clock.runCurrent()
    verified("ducking reduces audio without changing play, mute or requested volume") {
      probe.setVolume(0.8f); clock.runCurrent()
      probe.updateFocusDuck(true)
      probe.updateFocusDuck(true)
      check(native.playing && !probe.isPaused && !probe.isMuted)
      check(probe.volume == 0.8f && native.volume == 0.4f)
      probe.setVolume(0.6f); clock.runCurrent()
      check(probe.volume == 0.6f && native.volume == 0.3f)
      probe.isMuted = true
      probe.applyOutputVolume()
      check(native.volume == 0f)
      probe.updateFocusDuck(false)
      check(native.volume == 0f)
      probe.isMuted = false
      probe.applyOutputVolume()
      check(probe.volume == 0.6f && native.volume == 0.6f)
    }
    var start = probe.emitted.size
    verified("foreground actual ticker remains500ms") {
      clock.advanceTimeBy(2_000); clock.runCurrent(); check(probe.emitted.size - start == 4)
    }
    probe.policy(background = true, precise = false); clock.runCurrent(); start = probe.emitted.size
    verified("ordinary background actual ticker sends exactly2beats over10seconds") {
      clock.advanceTimeBy(10_000); clock.runCurrent(); check(probe.emitted.size - start == 2)
    }
    probe.policy(background = true, precise = true); clock.runCurrent(); start = probe.emitted.size
    verified("precision guard restores500ms even in background") {
      clock.advanceTimeBy(2_000); clock.runCurrent(); check(probe.emitted.size - start == 4)
    }
    verified("seek/loading/end and pause remain immediate; paused ticker stops") {
      start = probe.emitted.size
      native.listeners.single().onPositionDiscontinuity(Player.PositionInfo(Any(),0,null,Any(),0,0L,0L,0,0), Player.PositionInfo(Any(),0,null,Any(),0,0L,0L,0,0), Player.DISCONTINUITY_REASON_SEEK)
      check(probe.emitted.size == start + 1)
      native.listeners.single().onIsLoadingChanged(true); check(probe.emitted.size == start + 2)
      native.playing(false); check(probe.emitted.size == start + 3)
      clock.runCurrent(); check(!probe.hasTicker())
      val pausedCount = probe.emitted.size
      clock.advanceTimeBy(60_000); clock.runCurrent(); check(probe.emitted.size == pausedCount)
      native.state(Player.STATE_ENDED); check(probe.emitted.size == pausedCount + 1)
      val last = probe.emitted.last().second as Map<*, *>; check(last["didJustFinish"] == true)
    }
    native.state(Player.STATE_READY); native.playing(true); clock.runCurrent()
    verified("actual release cancels pending ticks and detaches native listener") {
      probe.sharedObjectDidRelease(); clock.runCurrent()
      val count = probe.emitted.size
      clock.advanceTimeBy(60_000); clock.runCurrent()
      check(probe.emitted.size == count); check(native.listeners.isEmpty()); check(native.released); check(!probe.hasTicker())
    }
  } finally { Dispatchers.resetMain() }
  println("Audio power: $checks production-policy/ticker checks passed")
}
