import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Image,
  Animated,
  InteractionManager,
  PanResponder,
} from 'react-native';
import { WebView } from 'react-native-webview';
import { router, useLocalSearchParams, useFocusEffect } from 'expo-router';
import { Theme } from '../constants/Theme';
import {
  MAP_LOCATION_CONFIRM_ATTRIBUTION_LINE_1,
  MAP_LOCATION_CONFIRM_ATTRIBUTION_LINE_2,
} from '../constants/mapAttribution';
import { Ionicons } from '@expo/vector-icons';
import * as Location from 'expo-location';
import { supabase } from '../utils/supabase';
import { getUserProfile } from '../services/profileService';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { s, ms } from '../utils/scale';
import { AnimatedLoadingSpinner } from '../components/AnimatedLoadingSpinner';
import { getAvailableOwnersForMap, AvailableOwner, AvailableListing } from '../services/mapAvailabilityService';
import { formatTimeToString } from '../utils/dateTime';
import { LinearGradient } from 'expo-linear-gradient';
import { OwnerListingsBottomSheet } from '../components/OwnerListingsBottomSheet';
import { getCachedLocation, updateCachedLocation, isDefaultLocation } from '../utils/locationCache';
import Constants from 'expo-constants';
import { preloadMultipleListings } from '../utils/viewListingCache';
import { useOrientationCorrectedHeading } from '../hooks/useOrientationCorrectedHeading';


// Type declaration for React Native/Expo global
declare const __DEV__: boolean;

// Helper function to safely convert values to numbers
function toNum(v: any): number | null {
  const n = typeof v === 'string' ? parseFloat(v) : v;
  return Number.isFinite(n) ? n : null;
}

/** Stable string for comparing auth user id to owner_pickup_locations.owner_id across devices/DB formats. */
function normalizeOwnerIdForMap(id: unknown): string {
  if (id == null) return '';
  return String(id).trim().toLowerCase();
}

function getTierFromJetSkiType(type: string | undefined): 'standard' | 'lux' | 'grande' | null {
  if (!type || type === 'two-skis') return null;
  if (type === 'wakelink-lux') return 'lux';
  if (type === 'wakelink-grande') return 'grande';
  if (type === 'wakelink') return 'standard';
  return null;
}

interface PingCenter {
  latitude: number;
  longitude: number;
}


export default function LocationConfirmScreen() {
  const params = useLocalSearchParams();
  const hours = parseInt(params.hours as string, 10) || 1;
  const durationMinutes = parseInt(params.durationMinutes as string, 10) || hours * 60;
  const startTime = params.startTime as string;
  const selectedType = params.selectedType as string | undefined; // 'standard', 'lux', 'grande' (normalized lowercase)
  const jetSkiType = params.jetSkiType as string | undefined; // Legacy support: 'wakelink', 'wakelink-lux', 'wakelink-grande', or 'two-skis'
  
  // Check if this is a 2-ski booking
  const isTwoSkiBooking = jetSkiType === 'two-skis';
  
  // Use selectedType if available (new time-only flow), otherwise fallback to legacy mapping
  const selectedTier = selectedType ? (selectedType as 'standard' | 'lux' | 'grande') : getTierFromJetSkiType(jetSkiType);
  const insets = useSafeAreaInsets();
  const webViewRef = useRef<WebView>(null);
  const emptyPullTranslateY = useRef(new Animated.Value(0)).current;
  const fadeAnim = useRef(new Animated.Value(0)).current;
  const noListingsFadeAnim = useRef(new Animated.Value(0)).current;
  
  const [userName, setUserName] = useState<string>('Guest');
  const [availableOwners, setAvailableOwners] = useState<AvailableOwner[]>([]);
  /** True on first paint when we will fetch pins, so markers are not shown under the loading chip. */
  const shouldFetchOwnersOnMount = Boolean(
    startTime && (selectedType || (jetSkiType && jetSkiType !== 'two-skis'))
  );
  const [isLoadingOwners, setIsLoadingOwners] = useState(shouldFetchOwnersOnMount);
  const [selectedOwner, setSelectedOwner] = useState<AvailableOwner | null>(null);
  const [showBottomSheet, setShowBottomSheet] = useState(false);
  const [ownerNames, setOwnerNames] = useState<Record<string, string>>({});
  // Preserve selected owner when navigating away so we can reopen bottom sheet on return
  const preservedOwnerRef = useRef<AvailableOwner | null>(null);
  // Current user info for owner's own pin detection
  const [currentUser, setCurrentUser] = useState<{ id: string; role: string } | null>(null);
  const [profileLoaded, setProfileLoaded] = useState(false);
  const [ownerOwnPickupLocations, setOwnerOwnPickupLocations] = useState<Array<{ lat: number; lng: number; owner_id: string }>>([]);
  // Get cached location immediately for instant map display
  const cachedLoc = getCachedLocation();
  // Use ref to track initial location - this prevents map HTML regeneration on location updates
  const initialLocationRef = useRef<{ lat: number; lng: number }>({
    lat: cachedLoc.latitude,
    lng: cachedLoc.longitude,
  });
  const [userLocation, setUserLocation] = useState<{ lat: number; lng: number }>({
    lat: cachedLoc.latitude,
    lng: cachedLoc.longitude,
  });
  const userHeading = useOrientationCorrectedHeading();

  // Process owners with safety checks and convert coordinates to numbers
  const ownersForMap = useMemo(() => {
    const ownersRaw = availableOwners;
    console.log('[MAP] ownersRaw count:', ownersRaw?.length || 0);
    
    const processed = ownersRaw
      .map((o: any) => {
        const lat = toNum(o.pickup_lat ?? o.pickupLocation?.lat ?? o.lat);
        const lng = toNum(o.pickup_lng ?? o.pickupLocation?.lng ?? o.lng ?? o.lon);
        return { ...o, lat, lng };
      })
      .filter((o: any) => o.lat !== null && o.lng !== null);
    
    console.log('[MAP] ownersForMap count:', processed.length);
    if (processed.length > 0) {
      console.log('[MAP] sample owner:', processed[0]);
    }
    
    return processed;
  }, [availableOwners]);

  /** True if there is at least one map pin the user can actually book (excludes own owner rows). */
  const hasBookableOtherOwnerPins = useMemo(() => {
    if (ownersForMap.length === 0) return false;
    if (currentUser?.role === 'owner' && currentUser?.id) {
      const self = String(currentUser.id);
      return ownersForMap.some((o) => String(o.owner_id) !== self);
    }
    return true;
  }, [ownersForMap, currentUser]);

  /** Empty-map copy: headline + short hint for clearer layout. */
  const noListingsStatusCopy = useMemo(() => {
    if (isTwoSkiBooking) {
      return {
        title: 'No two jet ski rentals for the selected time.',
        hint: 'Try another time or pick a single jet ski type.',
      };
    }
    const tierLabel =
      selectedTier === 'lux'
        ? 'Lux'
        : selectedTier === 'grande'
          ? 'Grande'
          : 'Standard';
    return {
      title: `No ${tierLabel} jet skis for the selected time.`,
      hint: 'Try another time or tier.',
    };
  }, [isTwoSkiBooking, selectedTier]);

  const showNoListingsOverlay = useMemo(
    () =>
      !isLoadingOwners &&
      profileLoaded &&
      !hasBookableOtherOwnerPins &&
      !!startTime &&
      !!(selectedType || (jetSkiType && jetSkiType !== 'two-skis')),
    [
      isLoadingOwners,
      profileLoaded,
      hasBookableOtherOwnerPins,
      startTime,
      selectedType,
      jetSkiType,
    ]
  );

  useEffect(() => {
    if (showNoListingsOverlay) {
      noListingsFadeAnim.setValue(0);
      Animated.timing(noListingsFadeAnim, {
        toValue: 1,
        duration: 420,
        useNativeDriver: true,
      }).start();
    } else {
      noListingsFadeAnim.setValue(0);
    }
  }, [showNoListingsOverlay, noListingsFadeAnim]);

  // Google Maps API key for map + traffic overlay (Google traffic layer)
  const googleMapsKey = Constants.expoConfig?.extra?.googleMapsApiKey || process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY || '';
  if (__DEV__ && googleMapsKey) {
    console.log('[Map] Google Maps with traffic: key present');
  } else if (__DEV__ && !googleMapsKey) {
    console.log('[Map] Google Maps: no EXPO_PUBLIC_GOOGLE_MAPS_API_KEY - add to .env and restart with npx expo start --clear');
  }

  // Generate base map HTML (without markers - loads immediately)
  // Only regenerate when selectedTier changes (for marker color), not when userLocation updates
  const mapHTML = useMemo(() => {
    // Use initial cached location - don't regenerate HTML when location updates
    const defaultLat = initialLocationRef.current.lat;
    const defaultLng = initialLocationRef.current.lng;

    // Determine marker color based on selected tier
    const markerColor = selectedTier === 'grande' 
      ? '#00FF7F'
      : selectedTier === 'standard'
      ? '#00B4DB'
      : '#FFD700';
    
    // Charcoal color for owner's own pins (non-interactive)
    const charcoalColor = '#36454F';

    // Convert hex to rgba for glow effect
    const hexToRgba = (hex: string, alpha: number): string => {
      const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
      if (!result) return `rgba(0, 212, 255, ${alpha})`;
      const r = parseInt(result[1], 16);
      const g = parseInt(result[2], 16);
      const b = parseInt(result[3], 16);
      return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    };

    const glowColor = hexToRgba(markerColor, 0.6);

    const useGoogleMaps = !!googleMapsKey;

    return useGoogleMaps ? `
<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
  <script src="https://maps.googleapis.com/maps/api/js?key=${googleMapsKey}&callback=initGoogleMap" async defer></script>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body, html { width: 100%; height: 100%; overflow: hidden; }
    #map { width: 100%; height: 100%; filter: saturate(0.72) brightness(1.03); }
    .gm-style-cc, .gm-style-cc a, .gm-style-pbc, .gm-style-pbc a, .gm-style-tt, a[title*="Google Maps"], [aria-label*="Google"], .gm-style img[src*="logo"] { display: none !important; }
    .pin-marker {
      background: transparent;
      border: none;
      cursor: pointer;
      filter: drop-shadow(0 0 3px ${glowColor}) drop-shadow(0 1px 2px rgba(0, 0, 0, 0.2));
      pointer-events: auto;
      transform-origin: center bottom;
    }
    .user-location-marker {
      filter: drop-shadow(0 0 3px rgba(0, 212, 255, 0.4)) drop-shadow(0 1px 2px rgba(0, 0, 0, 0.2));
      transform-origin: center center;
      will-change: transform;
    }
    .user-location-container {
      position: relative;
      width: 60px;
      height: 60px;
    }
    .user-location-container .user-dot {
      position: absolute;
      left: 50%;
      top: 50%;
      margin-left: -12px;
      margin-top: -12px;
    }
    .heading-cone {
      position: absolute;
      left: 50%;
      top: 50%;
      width: 64px;
      height: 64px;
      margin-left: -32px;
      margin-top: -32px;
      transform-origin: center center;
      background: conic-gradient(from -90deg, transparent 0deg 67.5deg, rgba(0, 212, 255, 0.65) 67.5deg 112.5deg, transparent 112.5deg);
      border-radius: 50%;
      pointer-events: none;
      -webkit-mask-image: radial-gradient(circle at center, black 0%, black 12%, transparent 70%);
      mask-image: radial-gradient(circle at center, black 0%, black 12%, transparent 70%);
      will-change: transform;
    }
  </style>
</head>
<body>
  <div id="map"></div>
  <script>
    const markerColor = '${markerColor}';
    const charcoalColor = '${charcoalColor}';
    const defaultLat = ${defaultLat};
    const defaultLng = ${defaultLng};
    let map = null;
    let markerLayer = [];
    let markerFadeGen = 0;
    let userLocationMarker = null;
    let userMoveFrame = null;
    let visualHeadingUnwrapped = null;
    
    function initGoogleMap() {
      const LABELS_ZOOM_MIN = 14;
      const baseStyle = [
        { featureType: 'road', elementType: 'geometry', stylers: [{ visibility: 'on' }, { color: '#e2e8f0' }] },
        { featureType: 'road.arterial', elementType: 'geometry', stylers: [{ visibility: 'on' }, { color: '#d4dce4' }] },
        { featureType: 'road.highway', elementType: 'geometry', stylers: [{ visibility: 'on' }, { color: '#c4ced8' }] },
        { featureType: 'water', elementType: 'geometry.fill', stylers: [{ color: '#00A8D4' }] },
        { featureType: 'landscape', elementType: 'geometry', stylers: [{ color: '#fafcfd' }] },
        { featureType: 'landscape.natural.landcover', elementType: 'geometry.fill', stylers: [{ color: '#f5f9fc' }] },
      ];
      const labelsStyle = (show) => [
        { featureType: 'poi', stylers: [{ visibility: 'off' }] },
        { featureType: 'poi.park', stylers: [{ visibility: show ? 'simplified' : 'off' }] },
        { featureType: 'transit', stylers: [{ visibility: 'off' }] },
        { featureType: 'administrative', elementType: 'labels', stylers: [{ visibility: show ? 'simplified' : 'off' }] },
        { featureType: 'road', elementType: 'labels', stylers: [{ visibility: show ? 'on' : 'off' }] },
      ];
      function getStylesForZoom(z) {
        return baseStyle.concat(labelsStyle(z >= LABELS_ZOOM_MIN));
      }
      map = new google.maps.Map(document.getElementById('map'), {
        center: { lat: defaultLat, lng: defaultLng },
        zoom: 10,
        disableDefaultUI: true,
        gestureHandling: 'greedy',
        mapTypeControl: false,
        zoomControl: false,
        scaleControl: false,
        streetViewControl: false,
        fullscreenControl: false,
        maxZoom: 19,
        minZoom: 4,
        styles: getStylesForZoom(10),
      });
      
      const trafficLayer = new google.maps.TrafficLayer();
      const TRAFFIC_ZOOM_MIN = 14;
      function updateZoomDependentLayers() {
        const z = map.getZoom();
        trafficLayer.setMap(z >= TRAFFIC_ZOOM_MIN ? map : null);
        map.setOptions({ styles: getStylesForZoom(z) });
      }
      map.addListener('zoom_changed', updateZoomDependentLayers);
      updateZoomDependentLayers();
      
      // User location overlay with heading cone (custom OverlayView)
      function normalizeDeg(deg) {
        return ((deg % 360) + 360) % 360;
      }
      function unwrapToNearest(currentUnwrapped, targetNormalized) {
        const currentNormalized = normalizeDeg(currentUnwrapped);
        const shortestDelta = ((targetNormalized - currentNormalized + 540) % 360) - 180;
        return currentUnwrapped + shortestDelta;
      }
      function UserLocationOverlay(position) {
        this.position = position;
        this.div = null;
        this.cone = null;
      }
      UserLocationOverlay.prototype = new google.maps.OverlayView();
      UserLocationOverlay.prototype.onAdd = function() {
        const div = document.createElement('div');
        div.className = 'user-location-container';
        div.style.cssText = 'position:absolute;left:0;top:0;width:68px;height:68px;margin-left:-34px;margin-top:-34px;pointer-events:none;';
        div.innerHTML = '<div class="heading-cone" style="position:absolute;left:50%;top:50%;width:64px;height:64px;margin-left:-32px;margin-top:-32px;transform-origin:center center;background:conic-gradient(from -90deg, transparent 0deg 67.5deg, rgba(0,212,255,0.65) 67.5deg 112.5deg, transparent 112.5deg);border-radius:50%;-webkit-mask-image:radial-gradient(circle at center, black 0%, black 12%, transparent 70%);mask-image:radial-gradient(circle at center, black 0%, black 12%, transparent 70%);"></div><svg class="user-dot" width="24" height="24" viewBox="0 0 24 24" fill="none" style="position:absolute;left:50%;top:50%;margin-left:-12px;margin-top:-12px;filter:drop-shadow(0 0 3px rgba(0,212,255,0.4));"><circle cx="12" cy="12" r="9" fill="#00D4FF" stroke="#FFFFFF" stroke-width="3"/></svg>';
        this.div = div;
        this.cone = div.querySelector('.heading-cone');
        const panes = this.getPanes();
        if (panes) panes.overlayMouseTarget.appendChild(div);
      };
      UserLocationOverlay.prototype.draw = function() {
        if (!this.div || !this.position) return;
        const proj = this.getProjection();
        if (!proj) return;
        const point = proj.fromLatLngToDivPixel(this.position);
        if (point) {
          this.div.style.left = point.x + 'px';
          this.div.style.top = point.y + 'px';
        }
      };
      UserLocationOverlay.prototype.onRemove = function() {
        if (this.div && this.div.parentNode) this.div.parentNode.removeChild(this.div);
        this.div = null;
        this.cone = null;
      };
      UserLocationOverlay.prototype.setPosition = function(latLng) {
        this.position = latLng;
        this.draw();
      };
      UserLocationOverlay.prototype.setHeading = function(headingDeg) {
        if (!this.cone) return;
        const target = normalizeDeg(headingDeg ?? 0);
        if (visualHeadingUnwrapped == null) {
          visualHeadingUnwrapped = target;
          this.cone.style.transition = 'none';
        } else {
          visualHeadingUnwrapped = unwrapToNearest(visualHeadingUnwrapped, target);
          this.cone.style.transition = 'transform 280ms ease-out';
        }
        this.cone.style.transform = 'rotate(' + visualHeadingUnwrapped + 'deg)';
      };
      userLocationMarker = new UserLocationOverlay(new google.maps.LatLng(defaultLat, defaultLng));
      userLocationMarker.setMap(map);
      window._lastDeviceHeading = null;
      function applyDeviceHeadingToCone() {
        if (!userLocationMarker || !userLocationMarker.setHeading) return;
        if (window._lastDeviceHeading == null || window._lastDeviceHeading === '') return;
        var mapH = 0;
        try {
          if (map && typeof map.getHeading === 'function') {
            var mh = Number(map.getHeading());
            if (isFinite(mh)) mapH = ((mh % 360) + 360) % 360;
          }
        } catch (e) {}
        var d = Number(window._lastDeviceHeading);
        if (!isFinite(d)) return;
        var coneGraphicOffset = -90;
        userLocationMarker.setHeading(d - mapH + coneGraphicOffset);
      }
      map.addListener('heading_changed', applyDeviceHeadingToCone);
      map.addListener('idle', applyDeviceHeadingToCone);
      map.addListener('bounds_changed', function() {
        if (userLocationMarker && userLocationMarker.draw) userLocationMarker.draw();
        applyDeviceHeadingToCone();
      });
      
      function easeInOutQuad(t) {
        return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      }
      function animateUserLocationTo(lat, lng) {
        if (!userLocationMarker) return;
        const start = userLocationMarker.position;
        const startLat = start.lat();
        const startLng = start.lng();
        const d = Math.sqrt(Math.pow(lat - startLat, 2) + Math.pow(lng - startLng, 2)) * 111320;
        const durationMs = Math.max(300, Math.min(1200, d * 20));
        const startedAt = performance.now();
        if (userMoveFrame != null) cancelAnimationFrame(userMoveFrame);
        const tick = (now) => {
          const t = Math.min(1, (now - startedAt) / durationMs);
          const eased = easeInOutQuad(t);
          userLocationMarker.setPosition(new google.maps.LatLng(
            startLat + (lat - startLat) * eased,
            startLng + (lng - startLng) * eased
          ));
          if (t < 1) userMoveFrame = requestAnimationFrame(tick);
          else userMoveFrame = null;
        };
        userMoveFrame = requestAnimationFrame(tick);
      }
      
      window.updateUserLocation = function(lat, lng) {
        if (typeof lat === 'number' && typeof lng === 'number' && !isNaN(lat) && !isNaN(lng)) {
          if (!userLocationMarker) return;
          if (userLocationMarker.position) {
            animateUserLocationTo(lat, lng);
          } else {
            userLocationMarker.setPosition(new google.maps.LatLng(lat, lng));
          }
        }
      };
      
      window.updateUserHeading = function(headingDeg) {
        window._lastDeviceHeading = headingDeg;
        applyDeviceHeadingToCone();
      };
    
      function easeOutQuad(t) {
        return 1 - (1 - t) * (1 - t);
      }
      // Function to add markers dynamically (called from React Native)
      window.addMarkers = function(markersData) {
        markerFadeGen++;
        const fadeGen = markerFadeGen;
        markerLayer.forEach(m => m.setMap(null));
        markerLayer = [];
        if (!markersData || markersData.length === 0 || !map) return;
        
        const currentUserInfo = window.currentUserInfo || null;
        const isSameOwner = (a, b) => a && b && String(a).toLowerCase().trim() === String(b).toLowerCase().trim();
        const sortedMarkers = markersData.slice().sort((a, b) => {
          const aIsOwner = currentUserInfo && currentUserInfo.role === 'owner' && isSameOwner(a.id, currentUserInfo.id);
          const bIsOwner = currentUserInfo && currentUserInfo.role === 'owner' && isSameOwner(b.id, currentUserInfo.id);
          if (aIsOwner && !bIsOwner) return -1;
          if (!aIsOwner && bIsOwner) return 1;
          return 0;
        });
        const fadeDurationMs = 300;
        
        sortedMarkers.forEach((marker) => {
          const lat = parseFloat(marker.lat);
          const lng = parseFloat(marker.lng);
          if (isNaN(lat) || isNaN(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) return;
          
          const isOwnerOwnPin = currentUserInfo && currentUserInfo.role === 'owner' && isSameOwner(marker.id, currentUserInfo.id);
          const pinColor = isOwnerOwnPin ? charcoalColor : markerColor;
          
          const pinSvg = 'data:image/svg+xml,' + encodeURIComponent(
            '<svg width="26" height="34" xmlns="http://www.w3.org/2000/svg">' +
            '<path d="M12 1 C7.58 1 4 4.58 4 9 C4 15 12 33 12 33 C12 33 20 15 20 9 C20 4.58 16.42 1 12 1 Z" fill="' + pinColor + '" stroke="#FFF" stroke-width="2"/>' +
            '<circle cx="12" cy="11" r="3.5" fill="#FFF"/>' +
            '</svg>'
          );
          
          const m = new google.maps.Marker({
            position: { lat: lat, lng: lng },
            map: map,
            icon: { url: pinSvg, scaledSize: new google.maps.Size(26, 34), anchor: new google.maps.Point(13, 34) },
            zIndex: isOwnerOwnPin ? 250 : 1000,
            opacity: 0,
            // default optimized:true merges markers into a canvas — opacity tweens often flash a "ghost" pin; DOM markers fade cleanly
            optimized: false,
          });
          
          if (!isOwnerOwnPin) {
            m.addListener('click', function() {
              map.panTo({ lat: lat, lng: lng });
              map.setZoom(18);
              const rn = window.ReactNativeWebView || window.parent?.ReactNativeWebView;
              if (rn) rn.postMessage(JSON.stringify({ type: 'ownerMarkerClicked', owner_id: marker.id, lat: lat, lng: lng }));
            });
          }
          markerLayer.push(m);
          const runFade = function() {
            if (fadeGen !== markerFadeGen) return;
            const start = performance.now();
            const tick = function(now) {
              if (fadeGen !== markerFadeGen) return;
              const t = Math.min(1, (now - start) / fadeDurationMs);
              m.setOpacity(easeOutQuad(t));
              if (t < 1) requestAnimationFrame(tick);
            };
            requestAnimationFrame(tick);
          };
          runFade();
        });
      };
      
      function hideGoogleLogo() {
        const mapEl = document.getElementById('map');
        if (!mapEl) return;
        const sel = 'a[title*="Google"], a[href*="google.com/maps"], [aria-label*="Google"], .gm-style-cc, .gm-style-pbc, .gm-style-tt';
        mapEl.querySelectorAll(sel).forEach(function(el) {
          el.style.cssText = 'display:none!important';
          if (el.parentElement && el.parentElement.childNodes.length <= 2) el.parentElement.style.cssText = 'display:none!important';
        });
      }
      map.addListener('tilesloaded', hideGoogleLogo);
      setTimeout(hideGoogleLogo, 500);
      const rn = window.ReactNativeWebView || window.parent?.ReactNativeWebView;
      if (rn) rn.postMessage(JSON.stringify({ type: 'mapReady' }));
    }
  </script>
</body>
</html>
    ` : `
<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body, html { width: 100%; height: 100%; overflow: hidden; }
    #map { width: 100%; height: 100%; }
    .leaflet-control-zoom { display: none !important; }
    .leaflet-control-attribution { display: none !important; }
    .pin-marker { background: transparent; border: none; cursor: pointer; }
  </style>
</head>
<body>
  <div id="map"></div>
  <script>
    const markerColor = '${markerColor}';
    const charcoalColor = '${charcoalColor}';
    let map = L.map('map', { zoomControl: false, attributionControl: false }).setView([${defaultLat}, ${defaultLng}], 10);
    L.tileLayer('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png', { subdomains: 'abcd', maxZoom: 19 }).addTo(map);
    let markerLayer = L.layerGroup().addTo(map);
    let markerFadeGen = 0;
    let userLocationLayer = L.layerGroup().addTo(map);
    let userLocationMarker = null;
    const userIcon = L.divIcon({ className: 'pin-marker', html: '<div style="width:24px;height:24px;border-radius:50%;background:#00D4FF;border:3px solid #FFF;box-shadow:0 0 4px rgba(0,212,255,0.5)"></div>', iconSize: [24,24], iconAnchor: [12,12] });
    userLocationMarker = L.marker([${defaultLat}, ${defaultLng}], { icon: userIcon }).addTo(userLocationLayer);
    window.updateUserLocation = function(lat, lng) {
      if (typeof lat === 'number' && typeof lng === 'number' && !isNaN(lat) && !isNaN(lng) && userLocationMarker) userLocationMarker.setLatLng([lat, lng]);
    };
    window.updateUserHeading = function() {};
    function easeOutQuadLeaflet(t) {
      return 1 - (1 - t) * (1 - t);
    }
    window.addMarkers = function(markersData) {
      markerFadeGen++;
      var fadeGen = markerFadeGen;
      markerLayer.clearLayers();
      if (!markersData || markersData.length === 0) return;
      const currentUserInfo = window.currentUserInfo || null;
      const isSameOwner = (a, b) => a && b && String(a).toLowerCase().trim() === String(b).toLowerCase().trim();
      const sortedMarkers = markersData.slice().sort(function(a, b) {
        const aIsOwner = currentUserInfo && currentUserInfo.role === 'owner' && isSameOwner(a.id, currentUserInfo.id);
        const bIsOwner = currentUserInfo && currentUserInfo.role === 'owner' && isSameOwner(b.id, currentUserInfo.id);
        if (aIsOwner && !bIsOwner) return -1;
        if (!aIsOwner && bIsOwner) return 1;
        return 0;
      });
      var fadeDurationMs = 300;
      sortedMarkers.forEach(function(marker) {
        const lat = parseFloat(marker.lat);
        const lng = parseFloat(marker.lng);
        if (isNaN(lat) || isNaN(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) return;
        const isOwnerOwnPin = currentUserInfo && currentUserInfo.role === 'owner' && isSameOwner(marker.id, currentUserInfo.id);
        const pinColor = isOwnerOwnPin ? charcoalColor : markerColor;
        const pinSvg = '<svg width="26" height="34" xmlns="http://www.w3.org/2000/svg"><path d="M12 1 C7.58 1 4 4.58 4 9 C4 15 12 33 12 33 C12 33 20 15 20 9 C20 4.58 16.42 1 12 1 Z" fill="' + pinColor + '" stroke="#FFF" stroke-width="2"/><circle cx="12" cy="11" r="3.5" fill="#FFF"/></svg>';
        var pinSvgUrl = 'data:image/svg+xml;charset=UTF-8,' + encodeURIComponent(pinSvg);
        var m = L.marker([lat, lng], {
          icon: L.icon({
            iconUrl: pinSvgUrl,
            iconSize: [26, 34],
            iconAnchor: [13, 34],
            shadowUrl: '',
            shadowSize: [0, 0],
          }),
          zIndexOffset: isOwnerOwnPin ? 250 : 1000,
          opacity: 0,
        }).addTo(markerLayer);
        if (!isOwnerOwnPin) m.on('click', function() {
          map.setView([lat, lng], 18, { animate: true });
          const rn = window.ReactNativeWebView || window.parent?.ReactNativeWebView;
          if (rn) rn.postMessage(JSON.stringify({ type: 'ownerMarkerClicked', owner_id: marker.id, lat: lat, lng: lng }));
        });
        function runFade() {
          if (fadeGen !== markerFadeGen) return;
          var start = performance.now();
          function tick(now) {
            if (fadeGen !== markerFadeGen) return;
            var t = Math.min(1, (now - start) / fadeDurationMs);
            m.setOpacity(easeOutQuadLeaflet(t));
            if (t < 1) requestAnimationFrame(tick);
          }
          requestAnimationFrame(tick);
        }
        runFade();
      });
    };
    const rn = window.ReactNativeWebView || window.parent?.ReactNativeWebView;
    if (rn) rn.postMessage(JSON.stringify({ type: 'mapReady' }));
  </script>
</body>
</html>
    `;
  }, [selectedTier, googleMapsKey]); // Regenerate only when visual map style inputs change

  // Clear owner pins while availability is loading; inject only after load completes (matches loading overlay).
  const buildClearMarkersScript = useCallback(() => {
    const currentUserJson = currentUser ? JSON.stringify(currentUser) : 'null';
    return `
      window.currentUserInfo = ${currentUserJson};
      if (typeof window.addMarkers === 'function') {
        window.addMarkers([]);
      }
    `;
  }, [currentUser]);

  useEffect(() => {
    if (!webViewRef.current) return;
    if (!profileLoaded) return;
    if (isLoadingOwners) {
      webViewRef.current.injectJavaScript(buildClearMarkersScript());
      return;
    }
    webViewRef.current.injectJavaScript(buildMarkerInjectScript());
  }, [
    ownersForMap,
    ownerNames,
    startTime,
    durationMinutes,
    currentUser,
    ownerOwnPickupLocations,
    profileLoaded,
    isLoadingOwners,
    buildMarkerInjectScript,
    buildClearMarkersScript,
  ]);

  // Update green current-location marker when user location is refined (e.g. after GPS fix)
  useEffect(() => {
    if (!webViewRef.current) return;
    const injectScript = `window.updateUserLocation && window.updateUserLocation(${userLocation.lat}, ${userLocation.lng});`;
    webViewRef.current.injectJavaScript(injectScript);
  }, [userLocation.lat, userLocation.lng]);

  // Update heading cone when compass heading changes
  useEffect(() => {
    if (!webViewRef.current || userHeading == null) return;
    const injectScript = `window.updateUserHeading && window.updateUserHeading(${userHeading});`;
    webViewRef.current.injectJavaScript(injectScript);
  }, [userHeading]);

  const handleMarkerPress = useCallback((owner: AvailableOwner) => {
    // Log the owner object being stored
    console.log('[PIN_TAP] stored selectedOwner', { 
      ownerId: owner.owner_id,
      pickup_lat: owner.pickup_lat, 
      pickup_lng: owner.pickup_lng 
    });
    
    setSelectedOwner(owner);
    setShowBottomSheet(true);
  }, []);

  // Build marker injection script (used by both the marker effect and mapReady handler)
  const buildMarkerInjectScript = useCallback(() => {
    const existingOwnerIds = new Set(ownersForMap.map((o) => normalizeOwnerIdForMap(o.owner_id)));
    const ownerOwnLocationsToAdd = ownerOwnPickupLocations.filter((loc) => {
      const locOwner = normalizeOwnerIdForMap(loc.owner_id);
      if (!locOwner || !Number.isFinite(loc.lat) || !Number.isFinite(loc.lng)) return false;
      return (
        !existingOwnerIds.has(locOwner) ||
        !ownersForMap.some(
          (o) =>
            normalizeOwnerIdForMap(o.owner_id) === locOwner &&
            Number.isFinite(o.lat) &&
            Number.isFinite(o.lng) &&
            Math.abs(Number(o.lat) - loc.lat) < 0.0001 &&
            Math.abs(Number(o.lng) - loc.lng) < 0.0001
        )
      );
    });
    const formatTime = (timeString: string) => {
      try {
        const date = new Date(timeString);
        return date.toLocaleString('en-US', {
          month: 'short',
          day: 'numeric',
          hour: 'numeric',
          minute: '2-digit',
          hour12: true,
        });
      } catch {
        return timeString;
      }
    };
    const startTimeFormatted = startTime ? formatTime(startTime) : '';
    const endTimeFormatted = startTime ? formatTime(new Date(new Date(startTime).getTime() + durationMinutes * 60000).toISOString()) : '';
    const allMarkers = [
      ...ownersForMap.map((o) => ({
        id: o.owner_id,
        lat: o.lat,
        lng: o.lng,
        ownerName: ownerNames[o.owner_id] || 'Owner',
        listings: o.available_listings || [],
        startTime: startTimeFormatted,
        endTime: endTimeFormatted,
      })),
      ...ownerOwnLocationsToAdd.map((loc) => ({
        id: loc.owner_id,
        lat: loc.lat,
        lng: loc.lng,
        ownerName: ownerNames[loc.owner_id] || 'Owner',
        listings: [],
        startTime: startTimeFormatted,
        endTime: endTimeFormatted,
      })),
    ].filter(
      (m) =>
        Number.isFinite(m.lat) &&
        Number.isFinite(m.lng) &&
        m.lat >= -90 &&
        m.lat <= 90 &&
        m.lng >= -180 &&
        m.lng <= 180
    );
    const markersJson = JSON.stringify(allMarkers);
    const currentUserJson = currentUser ? JSON.stringify(currentUser) : 'null';
    return `
      window.currentUserInfo = ${currentUserJson};
      if (typeof window.addMarkers === 'function') {
        window.addMarkers(${markersJson});
      }
    `;
  }, [ownersForMap, ownerNames, startTime, durationMinutes, currentUser, ownerOwnPickupLocations]);

  // Handle WebView messages from map
  const handleWebViewMessage = useCallback((event: any) => {
    try {
      const data = JSON.parse(event.nativeEvent.data);
      if (data.type === 'mapReady') {
        // Re-apply latest live values after any WebView remount/reload.
        // Owner pins only after profile + availability load so pins never appear under the loading chip.
        const headingScript = userHeading != null
          ? `window.updateUserHeading && window.updateUserHeading(${userHeading});`
          : '';
        const markerScript =
          profileLoaded && !isLoadingOwners
            ? buildMarkerInjectScript()
            : buildClearMarkersScript();
        const injectScript = `
          window.updateUserLocation && window.updateUserLocation(${userLocation.lat}, ${userLocation.lng});
          ${headingScript}
          ${markerScript}
        `;
        webViewRef.current?.injectJavaScript(injectScript);
        return;
      }
      if (data.type === 'ownerMarkerClicked') {
        // Don't handle clicks on owner's own pins (they're non-interactive)
        if (
          currentUser &&
          currentUser.role === 'owner' &&
          normalizeOwnerIdForMap(data.owner_id) === normalizeOwnerIdForMap(currentUser.id)
        ) {
          return;
        }
        
        // Find the owner from availableOwners
        const owner = availableOwners.find(o => o.owner_id === data.owner_id);
        if (owner) {
          // CRITICAL: Use the exact lat/lng sent from the WebView marker click
          // This is the most reliable source - the exact coordinates from the marker that was clicked
          const exactPinLat = data.lat !== undefined ? parseFloat(String(data.lat)) : NaN;
          const exactPinLng = data.lng !== undefined ? parseFloat(String(data.lng)) : NaN;
          
          // Fallback to marker data or owner data if WebView didn't send coords (shouldn't happen)
          const finalLat = !isNaN(exactPinLat) && isFinite(exactPinLat)
            ? exactPinLat 
            : (ownersForMap.find(o => o.owner_id === data.owner_id)?.lat ?? owner.pickup_lat);
          const finalLng = !isNaN(exactPinLng) && isFinite(exactPinLng)
            ? exactPinLng 
            : (ownersForMap.find(o => o.owner_id === data.owner_id)?.lng ?? owner.pickup_lng);
          
          // Log the raw pin coords that were tapped
          console.log('[PIN_TAP] raw pin coords', { 
            lat: finalLat, 
            lng: finalLng, 
            ownerId: owner.owner_id,
            fromWebView: data.lat !== undefined && data.lng !== undefined,
            fromMarkerData: data.lat === undefined || data.lng === undefined
          });
          
          // Create owner object with exact pin coordinates
          const ownerWithExactPin = {
            ...owner,
            pickup_lat: finalLat,
            pickup_lng: finalLng,
          };
          
          handleMarkerPress(ownerWithExactPin);
        }
      }
    } catch (error) {
      console.error('[MAP] Error handling WebView message:', error);
    }
  }, [
    availableOwners,
    ownersForMap,
    handleMarkerPress,
    currentUser,
    userHeading,
    userLocation.lat,
    userLocation.lng,
    buildMarkerInjectScript,
    buildClearMarkersScript,
    profileLoaded,
    isLoadingOwners,
  ]);

  useEffect(() => {
    // Load profile in background
    loadUserProfile();
    // Update location in background (map already shows cached location)
    updateCurrentLocation();
    
    // Fade in animation
    Animated.timing(fadeAnim, {
      toValue: 1,
      duration: 400,
      useNativeDriver: true,
    }).start();
  }, []);

  // Reload owner's own pickup locations when selected tier changes
  useEffect(() => {
    if (currentUser && currentUser.role === 'owner' && currentUser.id) {
      loadOwnerOwnPickupLocations(currentUser.id, selectedTier);
    }
  }, [selectedTier, currentUser?.id, currentUser?.role]);

  // Update user's current location in background (map already shows cached location)
  const updateCurrentLocation = async () => {
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        console.warn('[Location Confirm] Location permission denied, using cached location');
        return;
      }

      const location = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.High,
      });

      const { latitude, longitude } = location.coords;
      setUserLocation({ lat: latitude, lng: longitude });
      updateCachedLocation(latitude, longitude);
      console.log('[Location Confirm] Updated user location:', location.coords.latitude, location.coords.longitude);
    } catch (error) {
      console.error('[Location Confirm] Error updating location:', error);
      // Keep using cached location on error
    }
  };

  // Watch location for live updates (heading comes from useOrientationCorrectedHeading)
  useEffect(() => {
    let locationSub: Location.LocationSubscription | null = null;

    const startWatching = async () => {
      try {
        const { status } = await Location.requestForegroundPermissionsAsync();
        if (status !== 'granted') return;

        locationSub = await Location.watchPositionAsync(
          {
            accuracy: Location.Accuracy.High,
            distanceInterval: 50,
            timeInterval: 10000,
          },
          (loc) => {
            const { latitude, longitude } = loc.coords;
            setUserLocation({ lat: latitude, lng: longitude });
            updateCachedLocation(latitude, longitude);
          }
        );
      } catch (err) {
        console.warn('[Location Confirm] Location watch failed:', err);
      }
    };

    startWatching();

    return () => {
      locationSub?.remove();
    };
  }, []);

  const fetchAvailableOwners = useCallback(
    async (mode: 'initial' | 'manual') => {
      const manual = mode === 'manual';
      // Only fetch if we have valid time and type (skip two-skis for now)
      if (!startTime || (!selectedType && (!jetSkiType || jetSkiType === 'two-skis'))) {
        setAvailableOwners([]);
        if (!manual) setIsLoadingOwners(false);
        return;
      }

      setIsLoadingOwners(true);

      try {
        let startTimeDate: Date;
        try {
          startTimeDate = new Date(startTime);
          if (isNaN(startTimeDate.getTime())) {
            console.error('[Location Confirm] Invalid startTime timestamp:', startTime);
            setAvailableOwners([]);
            return;
          }
        } catch (error) {
          console.error('[Location Confirm] Error parsing startTime:', startTime, error);
          setAvailableOwners([]);
          return;
        }

        const now = new Date();
        if (startTimeDate < now) {
          console.warn('[Location Confirm] Start time is in the past, blocking booking');
          setAvailableOwners([]);
          return;
        }

        const endTimeDate = new Date(startTimeDate.getTime() + durationMinutes * 60000);
        const startAtISO = startTimeDate.toISOString();
        const endAtISO = endTimeDate.toISOString();

        if (!startAtISO || !endAtISO || isNaN(Date.parse(startAtISO)) || isNaN(Date.parse(endAtISO))) {
          console.error('[Location Confirm] Invalid ISO timestamps generated:', { startAtISO, endAtISO });
          setAvailableOwners([]);
          return;
        }

        const tier = selectedType ? (selectedType as 'standard' | 'lux' | 'grande') : getTierFromJetSkiType(jetSkiType);

        console.log('[TIME_ONLY_FLOW]', {
          startTime,
          durationMinutes,
          desiredStartAt: startAtISO,
          desiredEndAt: endAtISO,
          selectedType: tier,
        });

        const owners = await getAvailableOwnersForMap(startAtISO, endAtISO, tier);

        console.log('[MAP_RESULTS]', owners?.length || 0);
        setAvailableOwners(owners);

        if (owners && owners.length > 0) {
          const listingIds = owners
            .filter((owner) => owner.available_listings && Array.isArray(owner.available_listings))
            .flatMap((owner) => owner.available_listings.map((listing) => listing.listing_id));
          if (listingIds.length > 0) {
            preloadMultipleListings(listingIds).catch(() => {});
          }
        }

        const namesMap: Record<string, string> = {};
        await Promise.all(
          owners.map(async (owner) => {
            try {
              const profile = await getUserProfile(owner.owner_id);
              if (profile) {
                namesMap[owner.owner_id] =
                  profile.full_name || profile.username || profile.email?.split('@')[0] || 'Owner';
              } else {
                namesMap[owner.owner_id] = 'Owner';
              }
            } catch (error) {
              console.error('[Location Confirm] Error loading owner profile:', error);
              namesMap[owner.owner_id] = 'Owner';
            }
          })
        );
        setOwnerNames(namesMap);
      } catch (error) {
        console.error('[Location Confirm] Error fetching available owners:', error);
        setAvailableOwners([]);
      } finally {
        setIsLoadingOwners(false);
      }
    },
    [startTime, durationMinutes, selectedType, jetSkiType]
  );

  useEffect(() => {
    fetchAvailableOwners('initial');
  }, [fetchAvailableOwners]);

  const onRefreshAvailability = useCallback(() => {
    fetchAvailableOwners('manual');
  }, [fetchAvailableOwners]);

  const emptyStatePan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder(_, g) {
          if (isLoadingOwners) return false;
          return Math.abs(g.dy) > 6 && g.dy > 0 && g.dy > Math.abs(g.dx) * 0.55;
        },
        onPanResponderMove(_, g) {
          if (g.dy > 0) {
            emptyPullTranslateY.setValue(Math.min(g.dy * 0.42, 52));
          }
        },
        onPanResponderRelease(_, g) {
          Animated.spring(emptyPullTranslateY, {
            toValue: 0,
            useNativeDriver: false,
            friction: 8,
            tension: 90,
          }).start();
          if (!isLoadingOwners && g.dy > 36) {
            onRefreshAvailability();
          }
        },
        onPanResponderTerminate() {
          Animated.spring(emptyPullTranslateY, {
            toValue: 0,
            useNativeDriver: false,
            friction: 8,
            tension: 90,
          }).start();
        },
      }),
    [isLoadingOwners, onRefreshAvailability]
  );

  useEffect(() => {
    if (!showNoListingsOverlay) {
      emptyPullTranslateY.setValue(0);
    }
  }, [showNoListingsOverlay, emptyPullTranslateY]);

  const loadUserProfile = async () => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        // No logged-in user; mark profile as loaded so map pins can render
        setProfileLoaded(true);
        return;
      }
      
      const profile = await getUserProfile(user.id);
      if (profile) {
        if (profile.full_name) {
          setUserName(profile.full_name);
        }
        
        // Store current user info for owner pin detection
        if (profile.role) {
          setCurrentUser({
            id: String(user.id).trim(),
            role: profile.role,
          });
          
          // If user is an owner, load their own pickup locations
          if (profile.role === 'owner') {
            await loadOwnerOwnPickupLocations(user.id, selectedTier);
          }
        }
      }
    } catch (error) {
      // Silent fail - profile loading is not critical
    } finally {
      // Mark profile as loaded (success or fail) so map pins can render without delay
      setProfileLoaded(true);
    }
  };

  // Load owner's own pickup locations to show as black pins on map
  // Always load regardless of tier - owners should always see their pins
  const loadOwnerOwnPickupLocations = async (ownerId: string, _tier: 'standard' | 'lux' | 'grande' | null) => {
    try {
      const { data, error } = await supabase
        .from('owner_pickup_locations')
        .select('lat, lng, owner_id')
        .eq('owner_id', ownerId)
        .eq('is_active', true); // Only show active pickup locations
      
      if (error) {
        console.error('[Location Confirm] Error loading owner pickup locations:', error);
        setOwnerOwnPickupLocations([]);
        return;
      }
      
      if (data && data.length > 0) {
        const locations = data
          .map((loc) => ({
            lat: typeof loc.lat === 'string' ? parseFloat(loc.lat) : Number(loc.lat),
            lng: typeof loc.lng === 'string' ? parseFloat(loc.lng) : Number(loc.lng),
            owner_id: String(loc.owner_id ?? '').trim(),
          }))
          .filter(
            (loc) =>
              loc.owner_id.length > 0 &&
              Number.isFinite(loc.lat) &&
              Number.isFinite(loc.lng) &&
              loc.lat >= -90 &&
              loc.lat <= 90 &&
              loc.lng >= -180 &&
              loc.lng <= 180
          );
        setOwnerOwnPickupLocations(locations);
      } else {
        setOwnerOwnPickupLocations([]);
      }
    } catch (error) {
      console.error('[Location Confirm] Error loading owner pickup locations:', error);
      setOwnerOwnPickupLocations([]);
    }
  };

  // Handle listing selection from bottom sheet
  const handleSelectListing = useCallback(async (owner: AvailableOwner, listing: AvailableListing) => {
    // Preserve the owner so we can reopen bottom sheet when returning
    preservedOwnerRef.current = owner;
    // Close sheet first; do NOT clear selectedOwner immediately — unmounting the modal
    // while Reanimated (OwnerListingsBottomSheet) is still tearing down causes Hermes
    // "Runtime not ready" / hard crashes.
    setShowBottomSheet(false);

    // Extract the exact pin coordinates that were tapped
    const pinLat = owner.pickup_lat;
    const pinLng = owner.pickup_lng;
    
    // Log the exact coords being passed to navigation
    console.log('[PIN_TAP] passing to navigation', { 
      lat: pinLat, 
      lng: pinLng, 
      ownerId: owner.owner_id,
      listingId: listing.listing_id
    });
    
    // Preload listing data before navigation for instant display
    const { preloadViewListingData } = await import('../utils/viewListingCache');
    preloadViewListingData(listing.listing_id).catch(() => {
      // Silent fail - preloading is not critical
    });

    setTimeout(() => {
      setSelectedOwner(null);
    }, 480);

    InteractionManager.runAfterInteractions(() => {
      setTimeout(() => {
        router.push({
          pathname: '/view-listing',
          params: {
            listingId: listing.listing_id,
            ownerId: owner.owner_id,
            startTime: startTime,
            durationMinutes: String(durationMinutes),
            selectedType: selectedType || '',
            pickupLat: pinLat.toString(),
            pickupLng: pinLng.toString(),
          },
        });
      }, 120);
    });
  }, [startTime, durationMinutes, selectedType]);

  // Calculate end time for bottom sheet
  const endTime = useMemo(() => {
    if (!startTime) return '';
    try {
      const start = new Date(startTime);
      const end = new Date(start.getTime() + durationMinutes * 60000);
      return end.toISOString();
    } catch {
      return '';
    }
  }, [startTime, durationMinutes]);

  const handleCloseBottomSheet = useCallback(() => {
    setShowBottomSheet(false);
    setSelectedOwner(null);
    // Clear preserved owner when manually closing bottom sheet
    preservedOwnerRef.current = null;
  }, []);

  // Reopen bottom sheet when returning from ride details page
  useFocusEffect(
    useCallback(() => {
      // Check if we have a preserved owner and should reopen the bottom sheet
      if (preservedOwnerRef.current && availableOwners.length > 0) {
        // Find the owner in the current available owners list
        const owner = availableOwners.find(
          o => o.owner_id === preservedOwnerRef.current?.owner_id
        );
        
        if (owner) {
          // Small delay to ensure smooth transition
          setTimeout(() => {
            setSelectedOwner(owner);
            setShowBottomSheet(true);
          }, 300);
        } else {
          // Owner no longer available, clear preserved owner
          preservedOwnerRef.current = null;
        }
      }
    }, [availableOwners])
  );

  return (
    <Animated.View style={[styles.container, { opacity: fadeAnim }]}>
      {/* WebView Map - works in Expo Go */}
      <WebView
        ref={webViewRef}
        source={{ html: mapHTML }}
        style={styles.map}
        onMessage={handleWebViewMessage}
        javaScriptEnabled={true}
        domStorageEnabled={true}
        startInLoadingState={false}
        scrollEnabled={true}
        showsVerticalScrollIndicator={false}
        showsHorizontalScrollIndicator={false}
        bounces={false}
        cacheEnabled={true}
        cacheMode="LOAD_CACHE_ELSE_NETWORK"
      />

      {/* Top Header Overlay */}
      <View style={[styles.header, { paddingTop: insets.top + s(8) }]}>
        <TouchableOpacity
          onPress={() => router.back()}
          style={styles.backButton}
          activeOpacity={0.6}
        >
          <View style={styles.backButtonContainer}>
            <Ionicons name="arrow-back" size={s(24)} color="#FFFFFF" />
          </View>
        </TouchableOpacity>
        <View style={styles.headerTitleContainer}>
          <Text style={styles.headerTitle}>Choose Pickup Location</Text>
        </View>
        <View style={styles.backButton} />
      </View>

      {/* Faint Wakelink logo bottom right (above home indicator) */}
      <View
        style={[
          styles.logoOverlay,
          {
            bottom: insets.bottom + s(12),
            right: s(12) + (insets.right || 0),
          },
        ]}
        pointerEvents="none"
      >
        <Image source={require('../wakelinklogotransparentmain.png')} style={styles.logoOverlayImage} resizeMode="contain" />
        <View style={styles.logoOverlayCaptionWrap}>
          <Text style={styles.logoOverlayCaptionLine1}>{MAP_LOCATION_CONFIRM_ATTRIBUTION_LINE_1}</Text>
          <Text style={styles.logoOverlayCaptionLine2}>{MAP_LOCATION_CONFIRM_ATTRIBUTION_LINE_2}</Text>
        </View>
      </View>


      {/* Native iOS Bottom Sheet */}
      {selectedOwner && (
        <OwnerListingsBottomSheet
          visible={showBottomSheet}
          onClose={handleCloseBottomSheet}
          owner={selectedOwner}
          startTime={startTime}
          endTime={endTime}
          userLocation={isDefaultLocation() ? null : userLocation}
          onSelectListing={handleSelectListing}
        />
      )}

      {/* Loading/Empty State Overlay */}
      {isLoadingOwners && (
        <View style={[styles.loadingOverlay, { top: insets.top + s(60) }]}>
          <AnimatedLoadingSpinner size={s(16)} color="rgba(255, 255, 255, 0.7)" />
          <Text style={styles.loadingText}>Finding available jet skis</Text>
        </View>
      )}
      {showNoListingsOverlay && (
        <Animated.View
          pointerEvents="box-none"
          style={[styles.noListingsShell, { top: insets.top + s(62), opacity: noListingsFadeAnim }]}
        >
          <Animated.View
            style={[
              styles.noListingsCardOuter,
              { transform: [{ translateY: emptyPullTranslateY }] },
            ]}
          >
            {/* PanResponder on plain View (not Animated) so gestures register; Text uses pointerEvents none */}
            <View style={styles.statusOverlay} collapsable={false} {...emptyStatePan.panHandlers}>
              <View style={styles.statusTopRow}>
                <View style={styles.statusIconWrap} pointerEvents="none">
                  <Ionicons name="information-circle-outline" size={s(22)} color="rgba(255, 255, 255, 0.92)" />
                </View>
                <Text style={styles.statusTitle} pointerEvents="none">
                  {noListingsStatusCopy.title}
                </Text>
              </View>
              <Text style={styles.statusHint} pointerEvents="none">
                {noListingsStatusCopy.hint}
              </Text>
              <Text style={styles.statusRefreshHint} pointerEvents="none">
                Drag this box down to check again.
              </Text>
            </View>
          </Animated.View>
        </Animated.View>
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  map: {
    flex: 1,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: Theme.gradients.miamiOcean[0],
  },
  header: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: s(24),
    zIndex: 10,
  },
  backButton: {
    width: s(44),
    height: s(44),
  },
  backButtonContainer: {
    width: s(44),
    height: s(44),
    borderRadius: s(22),
    backgroundColor: 'rgba(0, 0, 0, 0.7)',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: s(1),
    borderColor: 'rgba(255, 255, 255, 0.1)',
  },
  headerTitleContainer: {
    flex: 1,
    alignItems: 'center',
    paddingHorizontal: s(16),
  },
  logoOverlay: {
    position: 'absolute',
    zIndex: 5,
    width: s(160),
    alignItems: 'center',
  },
  logoOverlayImage: {
    width: s(160),
    height: s(64),
    opacity: 0.22,
  },
  logoOverlayCaptionWrap: {
    marginTop: -s(6),
    width: '100%',
    alignItems: 'center',
  },
  logoOverlayCaptionLine1: {
    width: '100%',
    fontSize: ms(10),
    fontWeight: '500',
    color: '#FFFFFF',
    opacity: 0.22,
    textAlign: 'center',
    letterSpacing: 0.15,
  },
  logoOverlayCaptionLine2: {
    width: '100%',
    marginTop: s(3),
    fontSize: ms(10),
    fontWeight: '600',
    color: '#FFFFFF',
    opacity: 0.22,
    textAlign: 'center',
    letterSpacing: 0.2,
  },
  headerTitle: {
    fontSize: ms(20),
    fontWeight: '800',
    color: '#FFFFFF',
    letterSpacing: 0.3,
    textAlign: 'center',
    textShadowColor: 'rgba(0, 0, 0, 0.6)',
    textShadowOffset: { width: 0, height: s(2) },
    textShadowRadius: s(6),
    lineHeight: ms(20) * 1.3,
  },
  infoBox: {
    position: 'absolute',
    left: s(24),
    right: s(24),
    backgroundColor: 'rgba(0, 0, 0, 0.8)',
    borderRadius: s(24),
    paddingVertical: s(18),
    paddingHorizontal: s(24),
    alignItems: 'center',
    zIndex: 10,
    borderWidth: s(1),
    borderColor: 'rgba(255, 255, 255, 0.15)',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: s(4) },
    shadowOpacity: 0.25,
    shadowRadius: s(12),
    elevation: 8,
  },
  infoText: {
    fontSize: ms(12),
    fontWeight: '700',
    color: '#00B4DB',
    marginBottom: s(4),
    letterSpacing: 0.5,
    textTransform: 'uppercase',
    lineHeight: ms(12) * 1.3,
  },
  coordsText: {
    fontSize: ms(11),
    fontWeight: '500',
    color: 'rgba(255, 255, 255, 0.9)',
    fontFamily: 'monospace',
    lineHeight: ms(11) * 1.3,
  },
  loadingIndicator: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: s(4),
    justifyContent: 'center',
  },
  loadingSpinnerContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: s(4),
  },
  loadingOverlay: {
    position: 'absolute',
    left: s(20),
    right: s(20),
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    borderRadius: s(12),
    paddingVertical: s(10),
    paddingHorizontal: s(14),
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: s(8),
    zIndex: 9999,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: s(2) },
    shadowOpacity: 0.2,
    shadowRadius: s(4),
    elevation: 9999,
    borderWidth: s(1),
    borderColor: 'rgba(255, 255, 255, 0.08)',
  },
  loadingText: {
    fontSize: ms(16),
    fontWeight: '700',
    color: '#FFFFFF',
    letterSpacing: 0.1,
    textShadowColor: 'rgba(0, 0, 0, 0.6)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 4,
  },
  noListingsShell: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 9998,
  },
  noListingsCardOuter: {
    alignSelf: 'stretch',
    marginHorizontal: s(20),
  },
  statusOverlay: {
    backgroundColor: 'rgba(0, 0, 0, 0.78)',
    borderRadius: s(14),
    paddingVertical: s(12),
    paddingHorizontal: s(14),
    flexDirection: 'column',
    alignItems: 'stretch',
    gap: s(6),
    zIndex: 9999,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: s(4) },
    shadowOpacity: 0.3,
    shadowRadius: s(8),
    elevation: 9999,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.14)',
  },
  statusTopRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: s(10),
    width: '100%',
  },
  statusIconWrap: {
    width: s(26),
    alignItems: 'center',
    paddingTop: s(1),
  },
  statusTitle: {
    flex: 1,
    minWidth: 0,
    fontSize: ms(16),
    fontWeight: '700',
    color: '#FFFFFF',
    letterSpacing: 0.15,
    lineHeight: Math.round(ms(16) * 1.45),
    textShadowColor: 'rgba(0, 0, 0, 0.45)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  statusHint: {
    width: '100%',
    textAlign: 'center',
    fontSize: ms(13),
    fontWeight: '500',
    color: 'rgba(255, 255, 255, 0.78)',
    letterSpacing: 0.1,
    lineHeight: Math.round(ms(13) * 1.42),
    paddingTop: 0,
  },
  statusRefreshHint: {
    width: '100%',
    textAlign: 'center',
    fontSize: ms(12),
    fontWeight: '500',
    color: 'rgba(255, 255, 255, 0.62)',
    letterSpacing: 0.1,
    lineHeight: Math.round(ms(12) * 1.45),
    marginTop: s(4),
    marginBottom: 0,
  },
});
