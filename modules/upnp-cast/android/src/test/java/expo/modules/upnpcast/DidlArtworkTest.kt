package expo.modules.upnpcast

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class DidlArtworkTest {
  private val track = Track(
    url = "http://server/song", mime = "audio/flac", title = "Song",
    artist = "Artist", albumArtist = null, album = "Album",
    artworkUrl = "http://server/note.jpg?cover=1&size=160", durationSeconds = 180
  )

  @Test
  fun emitsProfileAndEscapedUrlForTheNormalizedThumbnail() {
    val xml = Didl.forTrack(track.copy(artworkProfile = "JPEG_TN"))
    assertTrue(xml.contains("xmlns:dlna=\"urn:schemas-dlna-org:metadata-1-0/\""))
    assertTrue(xml.contains("dlna:profileID=\"JPEG_TN\">http://server/note.jpg?cover=1&amp;size=160</upnp:albumArtURI>"))
  }

  @Test
  fun doesNotLabelAnUnknownRemoteCoverOrExposeAFilePath() {
    val original = Didl.forTrack(track)
    assertTrue(original.contains("<upnp:albumArtURI>http://"))
    assertFalse(original.contains("profileID"))
    assertFalse(Didl.forTrack(track.copy(artworkUrl = "file:///local.jpg")).contains("albumArtURI"))
  }
}
