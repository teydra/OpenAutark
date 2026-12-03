# One unsigned Store Simulator test: WKWebView channel handoff

The hosted test uses the real iOS Entrance, PageBridge, WKWebView and PageLink. Two authenticated, encrypted in-memory channels and a tiny sync document are test fixtures. It does not replace the real Desktop/relay interop check or the earlier full-app bundled-PWA smoke test.

On a separately approved macOS runner, prepare Store UI assets as in the existing E2E workflow, then from apps/ios:
```sh
xcodegen generate
xcodebuild test -project Autark.xcodeproj -scheme Autark \
  -destination "id=$SIMULATOR_UDID" -parallel-testing-enabled NO \
  -only-testing:AutarkTests/WKWebViewChannelHandoffTests/testFreshListsAfterChannelHandoffWithoutAStaleReply \
  CODE_SIGNING_ALLOWED=NO 'SWIFT_ACTIVE_COMPILATION_CONDITIONS=DEBUG APP_STORE'
```

One selected test only: initial lists on A; hold both callbacks in WebKit; close A while B remains open; only one genuine lists reply on B, no A/duplicate; have/units answered on B; fresh fixture datum visible in WKWebView. No signing or distribution steps. Not a real-device authentication test or an explanation of the historical CI hang.
