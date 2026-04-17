# ⚠️ Expo Go Limitations - Push Notifications

## The Problem

**Push notifications DO NOT work in Expo Go starting with SDK 53+**. You're using Expo SDK 54, so push notifications will not work in Expo Go.

You'll see warnings like:
```
WARN  expo-notifications: Android Push notifications (remote notifications) functionality provided by expo-notifications was removed from Expo Go with the release of SDK 53.
```

## The Solution: Create a Development Build

You need to create a **development build** instead of using Expo Go. This gives you a custom build of your app that includes all native modules.

### Option 1: Local Development Build (Recommended for Testing)

1. **Install EAS CLI** (if not already installed):
   ```bash
   npm install -g eas-cli
   ```

2. **Login to Expo**:
   ```bash
   eas login
   ```

3. **Create a development build for iOS**:
   ```bash
   eas build --profile development --platform ios
   ```
   
   Or for **Android**:
   ```bash
   eas build --profile development --platform android
   ```

4. **Install on your device**:
   - iOS: Download from the build link or use TestFlight
   - Android: Download the APK and install

5. **Run your app**:
   ```bash
   npx expo start --dev-client
   ```

### Option 2: Local Build (Faster, but requires more setup)

For iOS (requires Mac + Xcode):
```bash
npx expo run:ios
```

For Android:
```bash
npx expo run:android
```

## Why This Happens

Expo Go is a generic app that can't include all native modules. Push notifications require native code that must be compiled into your app, which is why you need a development build.

## Testing Push Notifications

Once you have a development build:

1. **Make sure both devices are using the development build** (not Expo Go)
2. **Owner device**: Go to Owner Hub and toggle online
3. **Renter device**: Create a booking request
4. **Owner device**: Should receive push notification even if app is closed

## Quick Test Without Development Build

If you can't create a development build right now, you can test the **local notification fallback**:

- The code will automatically fall back to local notifications if push fails
- These work in Expo Go but only when the app is open
- They won't work when the app is closed (that's why you need a dev build)

## Next Steps

1. ✅ Your code is correct - the edge function is working
2. ✅ Push tokens are being registered
3. ❌ You just need a development build to receive actual push notifications

See: https://docs.expo.dev/develop/development-builds/introduction/

