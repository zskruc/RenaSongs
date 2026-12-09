package expo.modules.upnpcast

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SoapResultTest {
  @Test fun readsBareAndNamespacedUpnpFaultCodes() {
    val invalidAction = Soap.Result(null, "<errorCode>401</errorCode>")
    assertTrue(invalidAction.unsupportedAction)
    assertEquals(401, invalidAction.errorCode)

    val missingSeek = Soap.Result(null, "<u:errorCode xmlns:u=\"urn:example\"> 710 </u:errorCode>")
    assertEquals(710, missingSeek.errorCode)
    assertFalse(missingSeek.unsupportedAction)
  }

  @Test fun transportErrorsAndUnrecognizedBodiesHaveNoUpnpFaultCode() {
    assertNull(Soap.Result(null, null).errorCode)
    assertNull(Soap.Result(null, "<errorCodeHint>710</errorCodeHint>").errorCode)
    assertNull(Soap.Result(null, "<errorCode>timeout</errorCode>").errorCode)
  }
}
