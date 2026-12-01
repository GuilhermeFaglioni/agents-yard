#import <AppKit/AppKit.h>
#import <ApplicationServices/ApplicationServices.h>
#import <CoreGraphics/CoreGraphics.h>
#include <string.h>
#include "desktop_darwin.h"

static void copyStr(NSString *s, char *dst, int n) {
	if (n <= 0) return;
	const char *c = s ? [s UTF8String] : "";
	strncpy(dst, c ? c : "", n - 1);
	dst[n - 1] = 0;
}

int yd_ax_trusted(void) { return AXIsProcessTrusted() ? 1 : 0; }

int yd_screen_access(void) { return CGPreflightScreenCaptureAccess() ? 1 : 0; }

int yd_screen_size(double *w, double *h) {
	CGRect b = CGDisplayBounds(CGMainDisplayID());
	if (b.size.width <= 0 || b.size.height <= 0) return -1;
	*w = b.size.width;
	*h = b.size.height;
	return 0;
}

int yd_frontmost(char *bundle, int bl, char *name, int nl) {
	@autoreleasepool {
		NSRunningApplication *app = [[NSWorkspace sharedWorkspace] frontmostApplication];
		if (!app) return -1;
		copyStr(app.bundleIdentifier, bundle, bl);
		copyStr(app.localizedName, name, nl);
		return bundle[0] ? 0 : -1;
	}
}

// 1 = achou, 0 = nenhuma janela sob o ponto, -1 = erro. A lista vem da frente para trás.
int yd_window_owner(double x, double y, char *bundle, int bl, char *name, int nl) {
	@autoreleasepool {
		CFArrayRef list = CGWindowListCopyWindowInfo(kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements, kCGNullWindowID);
		if (!list) return -1;
		int result = 0;
		pid_t self = getpid();
		CGPoint pt = CGPointMake(x, y);
		for (NSDictionary *w in (__bridge NSArray *)list) {
			CGRect r;
			if (!CGRectMakeWithDictionaryRepresentation((__bridge CFDictionaryRef)w[(id)kCGWindowBounds], &r)) continue;
			if (!CGRectContainsPoint(r, pt)) continue;
			pid_t pid = [w[(id)kCGWindowOwnerPID] intValue];
			if (pid == self) continue;
			NSString *owner = w[(id)kCGWindowOwnerName];
			if ([owner isEqualToString:@"Window Server"]) {
				copyStr(@"com.apple.systemuiserver", bundle, bl);
				copyStr(@"Barra de menus", name, nl);
				result = 1;
				break;
			}
			NSRunningApplication *app = [NSRunningApplication runningApplicationWithProcessIdentifier:pid];
			NSString *bid = app.bundleIdentifier;
			if (!bid) bid = [@"unknown:" stringByAppendingString:owner ? owner : @"?"];
			copyStr(bid, bundle, bl);
			copyStr(app.localizedName ? app.localizedName : owner, name, nl);
			result = 1;
			break;
		}
		CFRelease(list);
		return result;
	}
}

static NSString *axString(AXUIElementRef el, CFStringRef attr) {
	CFTypeRef v = NULL;
	if (AXUIElementCopyAttributeValue(el, attr, &v) != kAXErrorSuccess || !v) return nil;
	NSString *out = nil;
	if (CFGetTypeID(v) == CFStringGetTypeID()) out = [(__bridge NSString *)v copy];
	CFRelease(v);
	return out;
}

// 0 = foco conhecido; -1 = indeterminado (sem Acessibilidade ou sem elemento focado).
int yd_focus(int *secure, char *role, int rl) {
	@autoreleasepool {
		*secure = 0;
		role[0] = 0;
		if (!AXIsProcessTrusted()) return -1;
		CFTypeRef focused = NULL;
		NSRunningApplication *front = [[NSWorkspace sharedWorkspace] frontmostApplication];
		if (front) {
			AXUIElementRef app = AXUIElementCreateApplication(front.processIdentifier);
			if (app) {
				AXUIElementCopyAttributeValue(app, kAXFocusedUIElementAttribute, &focused);
				CFRelease(app);
			}
		}
		if (!focused) {
			AXUIElementRef sys = AXUIElementCreateSystemWide();
			AXUIElementCopyAttributeValue(sys, kAXFocusedUIElementAttribute, &focused);
			CFRelease(sys);
		}
		if (!focused) return -1;
		AXUIElementRef el = (AXUIElementRef)focused;
		NSString *r = axString(el, kAXRoleAttribute);
		NSString *sub = axString(el, kAXSubroleAttribute);
		if ([r isEqualToString:@"AXSecureTextField"] || [sub isEqualToString:@"AXSecureTextField"]) *secure = 1;
		CFTypeRef protectedContent = NULL;
		if (AXUIElementCopyAttributeValue(el, CFSTR("AXIsSecure"), &protectedContent) == kAXErrorSuccess && protectedContent) {
			if (CFGetTypeID(protectedContent) == CFBooleanGetTypeID() && CFBooleanGetValue(protectedContent)) *secure = 1;
			CFRelease(protectedContent);
		}
		copyStr(r, role, rl);
		CFRelease(focused);
		return r ? 0 : -1;
	}
}

static int post(CGEventRef e) {
	if (!e) return -1;
	CGEventPost(kCGHIDEventTap, e);
	CFRelease(e);
	return 0;
}

static CGEventType downType(int b) { return b == 1 ? kCGEventRightMouseDown : b == 2 ? kCGEventOtherMouseDown : kCGEventLeftMouseDown; }
static CGEventType upType(int b) { return b == 1 ? kCGEventRightMouseUp : b == 2 ? kCGEventOtherMouseUp : kCGEventLeftMouseUp; }
static CGMouseButton cgButton(int b) { return b == 1 ? kCGMouseButtonRight : b == 2 ? kCGMouseButtonCenter : kCGMouseButtonLeft; }

int yd_mouse_click(double x, double y, int button) {
	CGPoint p = CGPointMake(x, y);
	if (post(CGEventCreateMouseEvent(NULL, kCGEventMouseMoved, p, kCGMouseButtonLeft)) != 0) return -1;
	usleep(15000);
	CGEventRef down = CGEventCreateMouseEvent(NULL, downType(button), p, cgButton(button));
	if (!down) return -1;
	CGEventSetIntegerValueField(down, kCGMouseEventClickState, 1);
	post(down);
	usleep(15000);
	CGEventRef up = CGEventCreateMouseEvent(NULL, upType(button), p, cgButton(button));
	if (!up) return -1;
	CGEventSetIntegerValueField(up, kCGMouseEventClickState, 1);
	return post(up);
}

int yd_mouse_up(int button, double x, double y) {
	return post(CGEventCreateMouseEvent(NULL, upType(button), CGPointMake(x, y), cgButton(button)));
}

int yd_key(int keycode, uint64_t flags, int down) {
	CGEventRef e = CGEventCreateKeyboardEvent(NULL, (CGKeyCode)keycode, down ? true : false);
	if (!e) return -1;
	CGEventSetFlags(e, (CGEventFlags)flags);
	return post(e);
}

int yd_type_utf16(const uint16_t *chars, int n) {
	CGEventRef down = CGEventCreateKeyboardEvent(NULL, 0, true);
	CGEventRef up = CGEventCreateKeyboardEvent(NULL, 0, false);
	int rc = -1;
	if (down && up) {
		CGEventSetFlags(down, 0);
		CGEventSetFlags(up, 0);
		CGEventKeyboardSetUnicodeString(down, n, chars);
		CGEventKeyboardSetUnicodeString(up, n, chars);
		CGEventPost(kCGHIDEventTap, down);
		CGEventPost(kCGHIDEventTap, up);
		rc = 0;
	}
	if (down) CFRelease(down);
	if (up) CFRelease(up);
	return rc;
}

int yd_scroll(double x, double y, int dx, int dy) {
	if (post(CGEventCreateMouseEvent(NULL, kCGEventMouseMoved, CGPointMake(x, y), kCGMouseButtonLeft)) != 0) return -1;
	usleep(15000);
	return post(CGEventCreateScrollWheelEvent(NULL, kCGScrollEventUnitPixel, 2, dy, dx));
}
