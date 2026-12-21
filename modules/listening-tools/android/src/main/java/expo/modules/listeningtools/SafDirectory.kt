package expo.modules.listeningtools

import android.content.ContentResolver
import android.net.Uri
import android.provider.DocumentsContract
import android.provider.DocumentsContract.Document

private const val MAX_DIRECTORY_ROWS = 200_000
private val COLUMNS = arrayOf(
  Document.COLUMN_DOCUMENT_ID,
  Document.COLUMN_DISPLAY_NAME,
  Document.COLUMN_MIME_TYPE,
  Document.COLUMN_LAST_MODIFIED,
  Document.COLUMN_SIZE
)

/** Read metadata from the user's granted tree without opening any audio files. */
internal fun listSafDirectory(resolver: ContentResolver, uri: Uri): List<Map<String, Any>>? {
  if (uri.scheme != ContentResolver.SCHEME_CONTENT || !DocumentsContract.isTreeUri(uri)) return null
  val documentId = try {
    if (uri.pathSegments.size == 2) DocumentsContract.getTreeDocumentId(uri)
    else DocumentsContract.getDocumentId(uri)
  } catch (_: IllegalArgumentException) {
    return null
  }
  val children = DocumentsContract.buildChildDocumentsUriUsingTree(uri, documentId)
  val cursor = try {
    resolver.query(children, COLUMNS, null, null, null)
  } catch (_: IllegalArgumentException) {
    // Some providers cannot accept this projection. Let Expo's legacy URI
    // listing handle those providers, and leave its per-file reads in place.
    return null
  } ?: error("Cannot read music directory")
  val rows = cursor.use { records ->
    val state = records.extras
    check(!state.getBoolean(DocumentsContract.EXTRA_LOADING) && state.getString(DocumentsContract.EXTRA_ERROR).isNullOrEmpty()) {
      "Music directory listing is incomplete"
    }
    val id = records.getColumnIndexOrThrow(Document.COLUMN_DOCUMENT_ID)
    val name = records.getColumnIndex(Document.COLUMN_DISPLAY_NAME)
    val mime = records.getColumnIndex(Document.COLUMN_MIME_TYPE)
    val modified = records.getColumnIndex(Document.COLUMN_LAST_MODIFIED)
    val size = records.getColumnIndex(Document.COLUMN_SIZE)
    buildList {
      while (records.moveToNext()) {
        check(this.size < MAX_DIRECTORY_ROWS) { "Music directory has too many entries" }
        val childId = records.getString(id)?.takeIf(String::isNotBlank) ?: error("Missing music document ID")
        val childUri = DocumentsContract.buildDocumentUriUsingTree(uri, childId)
        val row = mutableMapOf<String, Any>("uri" to childUri.toString())
        if (name >= 0) records.getString(name)?.takeIf(String::isNotBlank)?.let { row["name"] = it }
        if (mime >= 0) records.getString(mime)?.takeIf(String::isNotBlank)?.let {
          row["directory"] = it == Document.MIME_TYPE_DIR
        }
        if (modified >= 0 && !records.isNull(modified)) records.getLong(modified).takeIf { it > 0 }?.let {
          row["modifiedMs"] = it.toDouble()
        }
        if (size >= 0 && !records.isNull(size)) records.getLong(size).takeIf { it > 0 }?.let {
          row["size"] = it.toDouble()
        }
        add(row)
      }
    }
  }
  // Some providers return an empty child cursor for a deleted or unavailable
  // directory. Only an empty directory that still exists is a complete scan.
  if (rows.isEmpty()) {
    val document = DocumentsContract.buildDocumentUriUsingTree(uri, documentId)
    val isDirectory = resolver.query(document, arrayOf(Document.COLUMN_MIME_TYPE), null, null, null)?.use {
      it.moveToFirst() && it.getString(0) == Document.MIME_TYPE_DIR
    } == true
    check(isDirectory) { "Music directory is no longer available" }
  }
  return rows
}
