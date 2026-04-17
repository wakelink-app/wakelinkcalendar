# Testing Live Activities - Quick Guide

## ⚠️ Important: Expo Go Won't Work

**Live Activities require custom native code and cannot run in Expo Go.** You must use a development build.

## ✅ Option 1: Local Development Build (Recommended for Testing)

This builds and installs the app on your iOS device/simulator with the custom native code included.

### Step 1: Generate iOS Project

```bash
npx expo prebuild --platform ios
```

This creates the `ios/` folder with your Xcode project.

### Step 2: Build and Run on Device/Simulator

**For Physical iPhone:**
```bash
npx expo run:ios --device
```

**For iOS Simulator:**
```bash
npx expo run:ios
```

This will:
1. Build the app with your custom native code
2. Install it on your device/simulator
3. Start the Metro bundler
4. Launch the app

### Step 3: Test Live Activities

1. **Start a booking** that has `startTime` and `endTime`
2. The Live Activity should automatically appear on:
   - **Lock Screen**: Lock your phone to see it
   - **Dynamic Island** (iPhone 14 Pro+): Look at the top of the screen

### Requirements for Testing

- **iOS 16.1 or later** on your device/simulator
- **Xcode 14.1+** installed on your Mac
- **Apple Developer Account** (free account works for development)
- Physical device requires USB connection or same Wi-Fi network

---

## Option 2: EAS Build (For Testing on Multiple Devices)

If you want to build once and install on multiple devices without Xcode:

### Step 1: Install EAS CLI

```bash
npm install -g eas-cli
```

### Step 2: Configure EAS (if not already done)

```bash
eas build:configure
```

### Step 3: Create Development Build

```bash
eas build --profile development --platform ios
```

This creates a development build you can install on any iOS device via TestFlight or direct install.

---

## Troubleshooting

### "Module not found" or "Native module not available"

- Make sure you're using `npx expo run:ios` (development build), NOT Expo Go
- Verify the iOS project was generated: `npx expo prebuild --platform ios`
- Check that all native files are in place (see `IOS_LIVE_ACTIVITIES_SETUP.md`)

### Live Activity doesn't appear

1. **Check iOS version**: Must be iOS 16.1+
   - Go to Settings > General > About > iOS Version

2. **Check permissions**: 
   - Settings > [Your App] > Allow Live Activities (should be enabled)

3. **Check in code**: Add this to see if supported:
   ```typescript
   import { liveActivityService } from './services/liveActivityService';
   const isSupported = await liveActivityService.isSupported();
   console.log('Live Activities supported:', isSupported);
   ```

4. **Test on physical device**: Some features don't work in simulator
   - Lock Screen Live Activities work in simulator
   - Dynamic Island only works on real iPhone 14 Pro+

### Build errors

If you get build errors related to ActivityKit:

1. Open `ios/wakelink.xcworkspace` in Xcode
2. Verify the Widget Extension target exists
3. Check that `ActivityKit.framework` is linked
4. Ensure bundle identifiers are correct

---

## Quick Test Flow

1. **Build and install**:
   ```bash
   npx expo prebuild --platform ios
   npx expo run:ios --device
   ```

2. **In the app**: 
   - Go through booking flow until you have a booking with start/end times
   - Or use the "Show on Lock Screen" button in Booking Details

3. **Check Live Activity**:
   - Lock your phone → See countdown on Lock Screen
   - (iPhone 14 Pro+) → See Dynamic Island animation

4. **Verify it updates**:
   - Timer should countdown automatically (no app refresh needed)
   - Unlock phone → Activity may appear as a banner at top

---

## Note About Development vs Production

- **Development build** (`npx expo run:ios`): Includes custom native code, connects to Metro bundler
- **Expo Go**: Does NOT include custom native code, cannot test Live Activities
- **Production build**: Will need proper signing and App Store setup

For now, use the development build to test Live Activities!

