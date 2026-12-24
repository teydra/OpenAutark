// The iPhone prototype (2.1.120, docs/PHONE_RUNTIME.md "iPhone, plainly"): an app that carries Autark's own headless runtime and runs it on
// a thread of its own process, with Node.js as a framework. The runtime opens its door on 127.0.0.1; drive.mjs talks to it from the Mac.
// Owns: where the runtime's data lies in the app's container, how Node is started, and the few seconds iOS gives after the app is left.
// Never: loads code from outside the app, or writes what the runtime says (its token is in there) anywhere but on a simulator.

#import <TargetConditionals.h>
#import <UIKit/UIKit.h>
#import <NodeMobile/NodeMobile.h>
#include <climits>
#include <cstdlib>
#include <fcntl.h>
#include <string>
#include <unistd.h>
#include <vector>

/// One block of memory for all arguments: libuv takes argv as contiguous.
static int runNode(const std::vector<std::string> &words) {
  std::string all;
  std::vector<size_t> starts;
  for (const auto &word : words) { starts.push_back(all.size()); all += word; all.push_back('\0'); }
  std::vector<char *> argv;
  for (size_t start : starts) argv.push_back(&all[start]);
  argv.push_back(nullptr);
  return node_start(static_cast<int>(words.size()), argv.data());
}

#if TARGET_OS_SIMULATOR
/// File number `number` writes into `file` from now on. Not freopen: Apple's closes the number first, and another thread can take it before the file is open.
static void writeInto(NSString *file, int number) {
  const int opened = open(file.fileSystemRepresentation, O_WRONLY | O_CREAT | O_TRUNC, 0644);
  if (opened >= 0 && opened != number) { dup2(opened, number); close(opened); }
}
#endif

static void startRuntime() {
  NSString *library = NSSearchPathForDirectoriesInDomains(NSLibraryDirectory, NSUserDomainMask, YES).firstObject;
  // Not "Application Support": agents write this path into shell lines, and a space in it breaks the ones that forget the quotes.
  NSString *data = [library stringByAppendingPathComponent:@"Autark"];
  [NSFileManager.defaultManager createDirectoryAtPath:data withIntermediateDirectories:YES attributes:nil error:nil];
  char real[PATH_MAX];
  if (!realpath(data.fileSystemRepresentation, real)) { NSLog(@"no folder for the runtime's data"); return; } // /var is a link on a device
  chdir(real);
  NSString *caches = NSSearchPathForDirectoriesInDomains(NSCachesDirectory, NSUserDomainMask, YES).firstObject;
#if TARGET_OS_SIMULATOR
  writeInto([caches stringByAppendingPathComponent:@"autark-out.jsonl"], STDOUT_FILENO);
  writeInto([caches stringByAppendingPathComponent:@"autark-err.log"], STDERR_FILENO);
  setvbuf(stdout, nullptr, _IONBF, 0);
  setvbuf(stderr, nullptr, _IONBF, 0);
#endif
  setenv("NODE_COMPILE_CACHE", [caches stringByAppendingPathComponent:@"node"].fileSystemRepresentation, 1);
  setenv("NODE_COMPILE_CACHE_PORTABLE", "1", 1); // the container's path changes when the app is installed again
  setenv("AUTARK_NO_COUNT", "1", 1);
  const std::string app = NSBundle.mainBundle.bundlePath.fileSystemRepresentation;
  std::vector<std::string> words = {
    "node", "--disable-warning=ExperimentalWarning", app + "/runtime/app/runtime-cli.mjs",
    "--data", real, "--resources", app + "/runtime/resources", "--port", "0", "--peer", "off", "--relay", "off",
    "--inside", app + "/shell/shell-worker.mjs",
  };
#if TARGET_OS_SIMULATOR
  words.push_back("--log");
#endif
  const int code = runNode(words);
  NSLog(@"the runtime ended with %d", code);
}

@interface AppDelegate : UIResponder <UIApplicationDelegate>
@property(nonatomic, strong) UIWindow *window;
@property(nonatomic) UIBackgroundTaskIdentifier rest;
@end

@implementation AppDelegate
- (BOOL)application:(UIApplication *)application didFinishLaunchingWithOptions:(NSDictionary *)options {
  self.rest = UIBackgroundTaskInvalid;
  self.window = [[UIWindow alloc] initWithFrame:UIScreen.mainScreen.bounds];
  UIViewController *page = [UIViewController new];
  page.view.backgroundColor = UIColor.systemBackgroundColor;
  UILabel *line = [[UILabel alloc] initWithFrame:page.view.bounds];
  line.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
  line.textAlignment = NSTextAlignmentCenter;
  line.text = @"Autark runs inside this iPhone";
  [page.view addSubview:line];
  self.window.rootViewController = page;
  [self.window makeKeyAndVisible];
  NSThread *thread = [[NSThread alloc] initWithBlock:^{ startRuntime(); }];
  thread.stackSize = 8 * 1024 * 1024; // what a main thread has; V8 counts on about one of them
  thread.name = @"autark-runtime";
  thread.qualityOfService = NSQualityOfServiceUserInitiated;
  [thread start];
  return YES;
}

/// A turn under way gets what iOS gives any app that is left: some seconds, not minutes.
- (void)applicationDidEnterBackground:(UIApplication *)application {
  self.rest = [application beginBackgroundTaskWithName:@"agent" expirationHandler:^{ [self endRest]; }];
}
- (void)applicationWillEnterForeground:(UIApplication *)application { [self endRest]; }
- (void)endRest {
  if (self.rest == UIBackgroundTaskInvalid) return;
  [UIApplication.sharedApplication endBackgroundTask:self.rest];
  self.rest = UIBackgroundTaskInvalid;
}
@end

int main(int argc, char *argv[]) {
  @autoreleasepool { return UIApplicationMain(argc, argv, nil, NSStringFromClass(AppDelegate.class)); }
}
