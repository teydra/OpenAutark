// The lock and Siri calls of the test, all in one place, because a phone service may allow one and not the other.
#import <Foundation/Foundation.h>
#include <notify.h>

/// 1 locked, 0 open, as SpringBoard posts it.
int LabLockState(void);
/// Presses the side button the way WebDriverAgent does; returns what it did or why it could not.
NSString *LabLock(void);
/// Starts Siri with typed words. Returns nil when the call went through.
NSString *LabSiri(NSString *words);
/// Runs a step and returns the reason when XCTest broke it off with an exception.
NSString *LabTry(void (NS_NOESCAPE ^step)(void));
/// Holds the home button for two seconds; returns what it did or why it could not.
NSString *LabHoldHome(void);
