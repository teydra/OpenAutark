#import "Lock.h"
#import <XCTest/XCTest.h>

// Private calls of XCTest, named as in WebDriverAgent (BSD licence).
@interface NSObject (Lab)
- (void)pressLockButton;
- (BOOL)performDeviceEvent:(id)event error:(NSError **)error;
+ (id)deviceEventWithPage:(unsigned int)page usage:(unsigned int)usage duration:(double)duration;
@end

int LabLockState(void) {
  static int token = 0;
  static dispatch_once_t once;
  dispatch_once(&once, ^{ notify_register_check("com.apple.springboard.lockstate", &token); });
  uint64_t state = 9;
  notify_get_state(token, &state);
  return (int)state;
}

NSString *LabLock(void) {
  if (LabLockState() == 1) return @"was locked already";
  XCUIDevice *phone = XCUIDevice.sharedDevice;
  NSString *how;
  @try {
    // From iOS 27 on pressLockButton no longer locks; a held power key does.
    Class event = NSClassFromString(@"XCDeviceEvent");
    if (@available(iOS 27.0, *)) {
      if (event && [(id)phone respondsToSelector:@selector(performDeviceEvent:error:)]) {
        NSError *error = nil;
        BOOL ok = [(id)phone performDeviceEvent:[event deviceEventWithPage:0x0C usage:0x30 duration:0.5] error:&error];
        how = [NSString stringWithFormat:@"power key ok=%d %@", ok, error.localizedDescription ?: @""];
      } else { how = @"no power key call"; }
    } else if ([(id)phone respondsToSelector:@selector(pressLockButton)]) {
      [(id)phone pressLockButton];
      how = @"pressLockButton";
    } else { how = @"no pressLockButton"; }
  } @catch (NSException *e) { how = [NSString stringWithFormat:@"refused: %@", e.reason]; }
  for (int i = 0; i < 50 && LabLockState() != 1; i++) [NSRunLoop.currentRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.1]];
  return [NSString stringWithFormat:@"%@, lock=%d", how, LabLockState()];
}

NSString *LabSiri(NSString *words) {
  @try {
    [XCUIDevice.sharedDevice.siriService activateWithVoiceRecognitionText:words];
    return nil;
  } @catch (NSException *e) { return e.reason ?: e.name; }
}

NSString *LabTry(void (NS_NOESCAPE ^step)(void)) {
  @try { step(); return nil; } @catch (NSException *e) { return [NSString stringWithFormat:@"%@ %@", e.name, e.reason ?: @""]; }
}

NSString *LabHoldHome(void) {
  Class event = NSClassFromString(@"XCDeviceEvent");
  XCUIDevice *phone = XCUIDevice.sharedDevice;
  if (!event || ![(id)phone respondsToSelector:@selector(performDeviceEvent:error:)]) return @"no call to hold the home button";
  @try {
    NSError *error = nil;
    BOOL ok = [(id)phone performDeviceEvent:[event deviceEventWithPage:0x0C usage:0x40 duration:2.0] error:&error];
    return [NSString stringWithFormat:@"home held ok=%d %@", ok, error.localizedDescription ?: @""];
  } @catch (NSException *e) { return [NSString stringWithFormat:@"refused: %@", e.reason]; }
}
