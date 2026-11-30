import Foundation
import DeviceCheck
import CryptoKit

@objc(AppAttest)
class AppAttest: NSObject {

  private let service = DCAppAttestService.shared

  @objc static func requiresMainQueueSetup() -> Bool { return false }

  @objc(isSupported:rejecter:)
  func isSupported(_ resolve: RCTPromiseResolveBlock, rejecter reject: RCTPromiseRejectBlock) {
    resolve(service.isSupported)
  }

  @objc(generateKey:rejecter:)
  func generateKey(_ resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
    service.generateKey { keyId, error in
      if let error = error { Self.rejectError(error, reject); return }
      guard let keyId = keyId else { reject("NO_KEY", "generateKey returned no keyId", nil); return }
      resolve(keyId)
    }
  }

  @objc(attest:challenge:resolver:rejecter:)
  func attest(_ keyId: String, challenge: String,
              resolver resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
    let clientDataHash = Data(SHA256.hash(data: Data(challenge.utf8)))
    service.attestKey(keyId, clientDataHash: clientDataHash) { attestation, error in
      if let error = error { Self.rejectError(error, reject); return }
      guard let attestation = attestation else { reject("NO_ATTESTATION", "attestKey returned no object", nil); return }
      resolve(attestation.base64EncodedString())
    }
  }

  @objc(generateAssertionToken:userId:duelId:resolver:rejecter:)
  func generateAssertionToken(_ keyId: String, userId: String, duelId: String,
                              resolver resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
    // nonce = base64url(SHA256("userId:duelId")) — MUST match the server + the JS known-vector.
    let nonceDigest = Data(SHA256.hash(data: Data("\(userId):\(duelId)".utf8)))
    let nonce = Self.base64url(nonceDigest)
    // The device signs over clientDataHash = SHA256(nonce).
    let clientDataHash = Data(SHA256.hash(data: Data(nonce.utf8)))
    service.generateAssertion(keyId, clientDataHash: clientDataHash) { assertion, error in
      if let error = error { Self.rejectError(error, reject); return }
      guard let assertion = assertion else { reject("NO_ASSERTION", "generateAssertion returned no object", nil); return }
      let payload: [String: String] = ["keyId": keyId, "assertion": assertion.base64EncodedString()]
      guard let jsonData = try? JSONSerialization.data(withJSONObject: payload, options: []) else {
        reject("ENCODE_FAILED", "could not encode assertion token", nil); return
      }
      resolve(jsonData.base64EncodedString()) // token = base64(JSON{keyId, assertion})
    }
  }

  private static func base64url(_ data: Data) -> String {
    return data.base64EncodedString()
      .replacingOccurrences(of: "+", with: "-")
      .replacingOccurrences(of: "/", with: "_")
      .replacingOccurrences(of: "=", with: "")
  }

  // Map Apple's invalid-key error to a distinguishable JS code so the JS layer can
  // clear the stored keyId and re-register.
  private static func rejectError(_ error: Error, _ reject: RCTPromiseRejectBlock) {
    if let dcError = error as? DCError, dcError.code == .invalidKey {
      reject("INVALID_KEY", "App Attest key is invalid", error)
    } else {
      reject("APP_ATTEST_ERROR", error.localizedDescription, error)
    }
  }
}
