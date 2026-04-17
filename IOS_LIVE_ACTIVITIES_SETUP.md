# iOS Live Activities Setup Guide

This guide explains how to set up and use iOS Live Activities (ActivityKit) for booking countdown timers in the Wakelink app.

## Overview

Live Activities display real-time booking countdown timers on the iPhone Lock Screen and Dynamic Island (iPhone 14 Pro and later). The timer automatically updates using iOS's native timer functionality, showing:
- **"Starts In"** countdown when booking hasn't started yet
- **"Time Remaining"** countdown when booking is in progress
- Automatically ends when booking time expires

## Prerequisites

- iOS 16.1 or later
- Xcode 14.1 or later
- Expo Development Build (custom native code requires dev build)

## Setup Steps

### 1. Prebuild iOS Project

Since this uses custom native code, you need to generate the iOS project:

```bash
npx expo prebuild --platform ios
```

### 2. Add ActivityKit Extension Target in Xcode

1. Open `ios/wakelink.xcworkspace` in Xcode
2. Go to **File > New > Target**
3. Select **Widget Extension**
4. Name it: `WakelinkActivityKit`
5. **Important**: Uncheck "Include Configuration Intent" (we don't need it)
6. Click **Finish** and activate the scheme when prompted

### 3. Configure Widget Extension

1. In Xcode, select the `WakelinkActivityKit` target
2. Go to **Signing & Capabilities**
3. Ensure **Automatically manage signing** is enabled
4. Select your development team

### 4. Update Bundle Identifier

1. Select the `WakelinkActivityKit` target
2. Change Bundle Identifier to: `com.wakelink.app.WakelinkActivityKit`

### 5. Move Swift Files

The ActivityKit files have been created in `ios/WakelinkActivityKit/`:
- `BookingActivityAttributes.swift`
- `BookingActivityWidget.swift`
- `BookingActivityWidgetBundle.swift`
- `BookingLiveActivityManager.swift`

You need to:
1. In Xcode, right-click the `WakelinkActivityKit` folder in the widget extension target
2. Select **Add Files to "WakelinkActivityKit"...**
3. Add all the Swift files from `ios/WakelinkActivityKit/`

### 6. Add ActivityKit Framework

1. Select the `WakelinkActivityKit` target
2. Go to **General > Frameworks, Libraries, and Embedded Content**
3. Click **+** and add `ActivityKit.framework`

### 7. Configure Info.plist

1. Select the `WakelinkActivityKit` target
2. Open `Info.plist`
3. Add:
   ```xml
   <key>NSSupportsLiveActivities</key>
   <true/>
   ```

### 8. Build and Run

```bash
npx expo run:ios
```

## Integration Points

Live Activities are automatically started in these scenarios:

1. **When booking is confirmed** (`app/renter-decision.tsx`):
   - After renter accepts offer, if `startTime` and `endTime` are available

2. **When owner starts booking timer** (`app/owner-hub-booking-timer.tsx`):
   - When owner taps "Start Booking", the Live Activity begins with calculated times

3. **Manual start from Booking Details** (`app/renter-booking-details.tsx`):
   - Button "Show on Lock Screen" allows manual start

4. **Auto-end scenarios**:
   - When booking timer ends (owner ends booking)
   - When booking is completed
   - When user logs out (all activities ended)

## API Usage

The TypeScript service (`services/liveActivityService.ts`) provides:

```typescript
import { liveActivityService } from '../services/liveActivityService';

// Start Live Activity
await liveActivityService.startLiveActivity({
  bookingId: 'request-id',
  startTime: Date.now(), // Unix timestamp in ms
  endTime: Date.now() + (2 * 60 * 60 * 1000), // 2 hours later
  jetSkiName: 'Sea-Doo GTX', // Optional
});

// Update Live Activity (if times change)
await liveActivityService.updateLiveActivity({
  bookingId: 'request-id',
  startTime: newStartTime,
  endTime: newEndTime,
  jetSkiName: 'Updated Name',
});

// End Live Activity
await liveActivityService.endLiveActivity('request-id');

// End all Live Activities (useful for logout)
await liveActivityService.endAllLiveActivities();

// Check if supported
const isSupported = await liveActivityService.isSupported();
```

## UI Features

### Lock Screen
- Large countdown timer
- Jet ski name (if provided)
- "Starts In" or "Time Remaining" label

### Dynamic Island (iPhone 14 Pro+)
- **Compact**: Icon + countdown
- **Expanded**: Full booking details with countdown
- **Minimal**: Icon only

## Troubleshooting

### Live Activity doesn't appear
1. Check iOS version (16.1+ required)
2. Verify ActivityKit framework is linked
3. Check Info.plist has `NSSupportsLiveActivities = true`
4. Ensure widget extension bundle ID matches: `com.wakelink.app.WakelinkActivityKit`

### Build errors
1. Make sure all Swift files are added to the widget extension target
2. Verify `BookingLiveActivityManager.swift` is accessible from the main app target (for bridging)
3. Check that the bridging header is configured correctly

### Timer doesn't update
- The timer uses iOS native `Text(timerInterval:)` which updates automatically
- No JavaScript updates needed - iOS handles it natively

## Notes

- Live Activities are iOS-only (Android unaffected)
- The timer countdown is handled entirely by iOS - no JS polling needed
- Activities persist across app launches
- Maximum 8 activities can be active simultaneously (iOS limitation)

