# Traffic Overlay Setup (Google Maps)

The app uses **Google Maps** for the map and traffic overlay when `EXPO_PUBLIC_GOOGLE_MAPS_API_KEY` is set.

## 1. Add API key to .env

```
EXPO_PUBLIC_GOOGLE_MAPS_API_KEY=your_google_maps_api_key
```

The same key is used for weather, drive time, and maps.

## 2. Enable APIs in Google Cloud Console

1. Go to [Google Cloud Console](https://console.cloud.google.com)
2. Select your project
3. **APIs & Services** → **Library**
4. Enable:
   - **Maps JavaScript API** – required for the map and traffic layer
   - **Distance Matrix API** – required for accurate drive times (matches Google Maps; traffic-aware)
   - **Traffic Layer** is built into Maps JavaScript API (no separate enablement)

> **Drive times:** Without Distance Matrix API, the app falls back to OSRM (no traffic data). Times will be wrong in traffic. Enable Distance Matrix API for Google Maps–accurate drive times.

## 3. Restart with cache clear

```bash
npx expo start --clear
```

## 4. Fallback

If no Google key is set, the app falls back to Leaflet + Carto (no traffic overlay).

## Traffic display

- Green = free flow
- Yellow = moderate traffic
- Red = heavy traffic

Google's TrafficLayer does not support custom colors. A CSS `filter: saturate(0.6) brightness(1.02)` is applied to the map container to give traffic lines a softer, Apple Maps–like appearance.
