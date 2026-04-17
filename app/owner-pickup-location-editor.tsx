import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  TouchableOpacity,
  TextInput,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  TouchableWithoutFeedback,
  Keyboard,
  ScrollView,
  Animated,
  Dimensions,
} from 'react-native';
import { alert } from '../utils/alert';
import Reanimated, { useSharedValue, useAnimatedStyle, withTiming, withSpring, Easing } from 'react-native-reanimated';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { WebView } from 'react-native-webview';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import { Theme } from '../constants/Theme';
import { WaveAnimation } from '../components/WaveAnimation';
import { supabase } from '../utils/supabase';
import { openAppleMaps, openGoogleMaps } from '../utils/linkingUtils';
import { HapticTouchableOpacity } from '../components/HapticTouchableOpacity';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { getCachedLocation, updateCachedLocation } from '../utils/locationCache';
import Constants from 'expo-constants';
import * as Location from 'expo-location';
import { reverseGeocode as reverseGeocodeUtil } from '../utils/geocoding';
import { AnimatedLoadingSpinner } from '../components/AnimatedLoadingSpinner';
import { DrivingTimeBox } from '../components/DrivingTimeBox';
import { setCachedPickupLocations, setCachedActivePickupLocationsCount } from '../utils/pickupLocationsCache';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getUserStorageKey } from '../utils/auth';
import { s } from '../utils/scale';
import { useOrientationCorrectedHeading } from '../hooks/useOrientationCorrectedHeading';

const { height: SCREEN_HEIGHT } = Dimensions.get('window');
const SWIPE_THRESHOLD = 80;
const INFO_CARD_SLIDE_HEIGHT = SCREEN_HEIGHT * 0.40; // Collapse to small bar at bottom

interface PingCenter {
  latitude: number;
  longitude: number;
}

export default function OwnerPickupLocationEditorScreen() {
  const params = useLocalSearchParams();
  const locationId = params.id as string | undefined;
  const isEditing = !!locationId;
  const viewLat = params.lat as string | undefined;
  const viewLng = params.lng as string | undefined;
  const viewName = params.name as string | undefined;
  const viewAddress = params.address as string | undefined;
  const isViewing = !isEditing && !!viewLat && !!viewLng;

  const insets = useSafeAreaInsets();
  const webViewRef = useRef<WebView>(null);
  const scrollViewRef = useRef<ScrollView>(null);
  
  // Initialize pingCenter: use provided lat/lng if viewing/editing, otherwise use cached location
  const getInitialPingCenter = (): PingCenter => {
    // If we have preloaded data from params (either viewing or editing), use it immediately
    if (viewLat && viewLng) {
      const lat = parseFloat(viewLat);
      const lng = parseFloat(viewLng);
      if (!isNaN(lat) && !isNaN(lng)) {
        return { latitude: lat, longitude: lng };
      }
    }
    return getCachedLocation();
  };
  
  // Initialize name and address from preloaded params if available
  const getInitialName = (): string => {
    if (isEditing && viewName !== undefined) {
      return viewName;
    }
    return viewName || '';
  };
  
  const getInitialAddress = (): string => {
    // Use preloaded address if available (for both viewing and editing)
    if (viewAddress !== undefined && viewAddress !== null && viewAddress !== '') {
      return viewAddress;
    }
    return '';
  };
  
  const [pingCenter, setPingCenter] = useState<PingCenter>(getInitialPingCenter());
  const [hasUserTappedMap, setHasUserTappedMap] = useState(false);
  const [mapReady, setMapReady] = useState(false);
  const cachedUserLoc = getCachedLocation();
  const [userLocation, setUserLocation] = useState<{ lat: number; lng: number }>({
    lat: cachedUserLoc.latitude,
    lng: cachedUserLoc.longitude,
  });
  const userHeading = useOrientationCorrectedHeading();
  const [name, setName] = useState(getInitialName());
  const [address, setAddress] = useState(getInitialAddress());
  const [isLoadingLocation, setIsLoadingLocation] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  // Only show loading if we don't have preloaded data
  const hasPreloadedData = !!(viewLat && viewLng && (isViewing || (isEditing && viewName !== undefined)));
  const [isLoading, setIsLoading] = useState(isEditing && !hasPreloadedData);
  const [isKeyboardOpen, setIsKeyboardOpen] = useState(false);
  const loadingLineAnim = useRef(new Animated.Value(0)).current;
  
  // Fade-in animation for map and content
  const contentOpacity = useSharedValue(hasPreloadedData ? 0 : 1);
  const mapOpacity = useSharedValue(hasPreloadedData ? 0 : 1);

  // Swipe-down to collapse info card (View and Add/Edit Pickup Location)
  const infoCardTranslateY = useSharedValue(0);
  const isCollapsed = useSharedValue(0); // 0 = expanded, 1 = collapsed

  const panGesture = useMemo(() => {
    return Gesture.Pan()
      .onUpdate((e) => {
        if (isCollapsed.value) {
          infoCardTranslateY.value = Math.max(0, INFO_CARD_SLIDE_HEIGHT + e.translationY);
        } else if (e.translationY > 0) {
          infoCardTranslateY.value = e.translationY;
        }
      })
      .onEnd((e) => {
        if (isCollapsed.value) {
          if (e.translationY < -SWIPE_THRESHOLD || e.velocityY < -300) {
            infoCardTranslateY.value = withTiming(0, { duration: 300, easing: Easing.out(Easing.cubic) });
            isCollapsed.value = 0;
          } else {
            infoCardTranslateY.value = withSpring(INFO_CARD_SLIDE_HEIGHT, { damping: 40, stiffness: 180 });
          }
        } else {
          if (e.translationY > SWIPE_THRESHOLD || e.velocityY > 300) {
            infoCardTranslateY.value = withTiming(INFO_CARD_SLIDE_HEIGHT, { duration: 400 });
            isCollapsed.value = 1;
          } else {
            infoCardTranslateY.value = withTiming(0, { duration: 300, easing: Easing.out(Easing.cubic) });
          }
        }
      });
  }, [infoCardTranslateY]);

  // Reverse geocode coordinates to get address using centralized rate-limited utility
  const reverseGeocode = useCallback(async (lat: number, lng: number) => {
    try {
      setIsLoadingLocation(true);
      const fullAddress = await reverseGeocodeUtil(lat, lng);
      setAddress(fullAddress);
    } catch (error: any) {
      console.error('Error reverse geocoding:', error);
      setAddress('');
    } finally {
      setIsLoadingLocation(false);
    }
  }, []);

  // Load existing location if editing and we don't have preloaded data
  useEffect(() => {
    if (isEditing && locationId && !hasPreloadedData) {
      loadExistingLocation();
    } else if ((isViewing || isEditing) && viewLat && viewLng && !address && !viewAddress) {
      // Only reverse geocode if we don't have a preloaded address
      const lat = parseFloat(viewLat);
      const lng = parseFloat(viewLng);
      if (!isNaN(lat) && !isNaN(lng)) {
        reverseGeocode(lat, lng);
      }
    }
  }, [isEditing, locationId, isViewing, viewLat, viewLng, hasPreloadedData, address, viewAddress, reverseGeocode]);

  // Trigger fade-in when map is ready (if we have preloaded data)
  useEffect(() => {
    if (hasPreloadedData && mapReady) {
      // Map is ready and we have preloaded data - trigger fade-in
      contentOpacity.value = withTiming(1, {
        duration: 400,
        easing: Easing.out(Easing.ease),
      });
      mapOpacity.value = withTiming(1, {
        duration: 400,
        easing: Easing.out(Easing.ease),
      });
    }
  }, [hasPreloadedData, mapReady, contentOpacity, mapOpacity]);

  // Animate loading line
  useEffect(() => {
    if (isLoadingLocation) {
      const animation = Animated.loop(
        Animated.sequence([
          Animated.timing(loadingLineAnim, {
            toValue: 1,
            duration: 1500,
            useNativeDriver: true,
          }),
          Animated.timing(loadingLineAnim, {
            toValue: 0,
            duration: 0,
            useNativeDriver: true,
          }),
        ])
      );
      animation.start();
      return () => animation.stop();
    } else {
      loadingLineAnim.setValue(0);
    }
  }, [isLoadingLocation]);

  const loadExistingLocation = async () => {
    try {
      setIsLoading(true);
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        router.replace('/login');
        return;
      }

      const { data, error } = await supabase
        .from('owner_pickup_locations')
        .select('*')
        .eq('id', locationId)
        .eq('owner_id', user.id)
        .single();

      if (error || !data) {
        alert('Error', 'Failed to load pickup location');
        router.back();
        return;
      }

      setName(data.name || '');
      setAddress(data.address || '');
      setPingCenter({ latitude: data.lat, longitude: data.lng });
      
      // Trigger fade-in after data loads
      contentOpacity.value = withTiming(1, {
        duration: 400,
        easing: Easing.out(Easing.ease),
      });
      mapOpacity.value = withTiming(1, {
        duration: 400,
        easing: Easing.out(Easing.ease),
      });
    } catch (error) {
      console.error('Error loading pickup location:', error);
      alert('Error', 'Failed to load pickup location');
      router.back();
    } finally {
      setIsLoading(false);
    }
  };

  const handleWebViewMessage = (event: any) => {
    try {
      const data = JSON.parse(event.nativeEvent.data);
      if (data.type === 'mapReady') {
        setMapReady(true);
        // Re-apply latest live values after any WebView remount/reload.
        const headingScript = userHeading != null
          ? `window.updateUserHeading && window.updateUserHeading(${userHeading});`
          : '';
        const injectScript = `
          window.updateUserLocation && window.updateUserLocation(${userLocation.lat}, ${userLocation.lng});
          ${headingScript}
        `;
        webViewRef.current?.injectJavaScript(injectScript);
        // Fade-in will be triggered by the useEffect that watches mapReady
      } else if (data.type === 'pingCenterChanged') {
        const newCenter: PingCenter = {
          latitude: data.latitude,
          longitude: data.longitude,
        };
        setPingCenter(newCenter);
        setHasUserTappedMap(true);
        reverseGeocode(newCenter.latitude, newCenter.longitude);
      }
    } catch (error) {
      console.error('Error handling WebView message:', error);
    }
  };

  // Marker is static - don't update it when pingCenter changes
  
  // Animated styles for fade-in
  const contentAnimatedStyle = useAnimatedStyle(() => ({
    opacity: contentOpacity.value,
  }));
  
  const mapAnimatedStyle = useAnimatedStyle(() => ({
    opacity: mapOpacity.value,
  }));

  const bottomContainerAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: infoCardTranslateY.value }],
  }));

  const openInAppleMaps = () => {
    if (!pingCenter) return;
    openAppleMaps(pingCenter.latitude, pingCenter.longitude);
  };

  const openInGoogleMaps = () => {
    if (!pingCenter) return;
    openGoogleMaps(pingCenter.latitude, pingCenter.longitude);
  };

  const handleSave = async () => {
    if (isSaving) return;

    try {
      setIsSaving(true);
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        alert('Error', 'You must be logged in');
        return;
      }

      const pickupData = {
        owner_id: user.id,
        name: name.trim() || null,
        address: address.trim() || null,
        lat: pingCenter.latitude,
        lng: pingCenter.longitude,
        radius_m: 1000, // Default, can be made configurable later
        is_active: true,
      };

      if (isEditing && locationId) {
        // Update existing
        const { error } = await supabase
          .from('owner_pickup_locations')
          .update({
            name: pickupData.name,
            address: pickupData.address,
            lat: pickupData.lat,
            lng: pickupData.lng,
          })
          .eq('id', locationId)
          .eq('owner_id', user.id);

        if (error) {
          console.error('Error updating pickup location:', error);
          alert('Error', 'Failed to update pickup location');
          return;
        }

        // Wait a moment for database to commit the transaction
        await new Promise(resolve => setTimeout(resolve, 300));

        // Preload the updated locations list before navigating back
        // This ensures the updated location is already in cache when user returns
        try {
          const { data: updatedLocations, error: fetchError } = await supabase
            .from('owner_pickup_locations')
            .select('id, owner_id, name, address, lat, lng, radius_m, is_active, created_at')
            .eq('owner_id', user.id)
            .order('created_at', { ascending: false });

          if (!fetchError && updatedLocations) {
            // Update in-memory cache
            setCachedPickupLocations(updatedLocations);
            
            // Update AsyncStorage cache
            const cacheKey = await getUserStorageKey('cached_pickup_locations');
            if (updatedLocations.length > 0) {
              await AsyncStorage.setItem(cacheKey, JSON.stringify(updatedLocations));
            }
            
            // Wait a bit more to ensure everything is ready
            await new Promise(resolve => setTimeout(resolve, 200));
          }
        } catch (cacheError) {
          // Non-critical - cache update failed but save was successful
          console.error('Error updating cache after save:', cacheError);
        }
      } else {
        const { error } = await supabase
          .from('owner_pickup_locations')
          .insert(pickupData);

        if (error) {
          console.error('Error creating pickup location:', error);
          alert('Error', 'Failed to create pickup location');
          return;
        }
      }

      // Wait a moment for database to commit the transaction
      await new Promise(resolve => setTimeout(resolve, 300));

      // Preload the updated locations list before navigating back
      // This ensures the location is already in cache when user returns
      try {
        const { data: updatedLocations, error: fetchError } = await supabase
          .from('owner_pickup_locations')
          .select('id, owner_id, name, address, lat, lng, radius_m, is_active, created_at')
          .eq('owner_id', user.id)
          .order('created_at', { ascending: false });

        if (!fetchError && updatedLocations) {
          // Update in-memory cache
          setCachedPickupLocations(updatedLocations);
          
          // Update AsyncStorage cache
          const cacheKey = await getUserStorageKey('cached_pickup_locations');
          if (updatedLocations.length > 0) {
            await AsyncStorage.setItem(cacheKey, JSON.stringify(updatedLocations));
          }
          
          // Wait a bit more to ensure everything is ready
          await new Promise(resolve => setTimeout(resolve, 200));
        }
      } catch (cacheError) {
        // Non-critical - cache update failed but save was successful
        console.error('Error updating cache after save:', cacheError);
      }

      router.back();
    } catch (error) {
      console.error('Error saving pickup location:', error);
      alert('Error', 'Failed to save pickup location');
    } finally {
      setIsSaving(false);
    }
  };

  const googleMapsKey = Constants.expoConfig?.extra?.googleMapsApiKey || process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY || '';

  const mapHTML = useMemo(() => {
    const defaultCoords = pingCenter || { latitude: 25.7617, longitude: -80.1918 };
    const userLoc = getCachedLocation();
    const userLat = userLoc.latitude;
    const userLng = userLoc.longitude;
    // Use higher zoom level (19) when viewing a location, more zoomed in (18) when creating/editing
    const zoomLevel = isViewing ? 19 : 18;
    const enableMapClicks = !isViewing;
    const showPin = isViewing || isEditing || hasUserTappedMap; // Show pin when viewing, editing, or after user taps to add
    // Blue marker color matching booking flow
    const markerColor = '#00D4FF';
    const glowRgba = 'rgba(0, 212, 255, 0.25)';
    const useGoogleMaps = !!googleMapsKey;
    
    return useGoogleMaps ? `
<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
  <script src="https://maps.googleapis.com/maps/api/js?key=${googleMapsKey}&callback=initGoogleMap" async defer></script>
  <style>*{margin:0;padding:0}body,html{width:100%;height:100%;overflow:hidden}#map{width:100%;height:100%;filter:saturate(0.72) brightness(1.03)}.gm-style-cc,.gm-style-cc a,.gm-style-pbc,.gm-style-pbc a,.gm-style-tt,a[title*="Google Maps"],[aria-label*="Google"],.gm-style img[src*="logo"]{display:none!important}</style>
</head>
<body>
  <div id="map"></div>
  <script>
    const initialLat = ${defaultCoords.latitude};
    const initialLng = ${defaultCoords.longitude};
    const userLat = ${userLat};
    const userLng = ${userLng};
    const zoomLevel = ${zoomLevel};
    const showPin = ${showPin};
    const enableMapClicks = ${enableMapClicks};
    let map, marker, userLocationMarker;
    let visualHeadingUnwrapped = null;
    let userMoveFrame = null;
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
        center: { lat: initialLat, lng: initialLng },
        zoom: zoomLevel,
        disableDefaultUI: true,
        gestureHandling: 'greedy',
        maxZoom: 19,
        styles: getStylesForZoom(zoomLevel),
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
      function normalizeDeg(d) { return ((d % 360) + 360) % 360; }
      function unwrapToNearest(cur, tgt) {
        const cn = normalizeDeg(cur);
        const delta = ((tgt - cn + 540) % 360) - 180;
        return cur + delta;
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
        if (point) { this.div.style.left = point.x + 'px'; this.div.style.top = point.y + 'px'; }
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
      userLocationMarker = new UserLocationOverlay(new google.maps.LatLng(userLat, userLng));
      userLocationMarker.setMap(map);
      map.addListener('bounds_changed', function() {
        if (userLocationMarker && userLocationMarker.draw) userLocationMarker.draw();
      });
      function easeInOutQuad(t) { return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; }
      function animateUserLocationTo(lat, lng) {
        if (!userLocationMarker) return;
        const start = userLocationMarker.position;
        const startLat = start.lat();
        const startLng = start.lng();
        const d = Math.sqrt(Math.pow(lat - startLat, 2) + Math.pow(lng - startLng, 2)) * 111320;
        const durationMs = Math.max(300, Math.min(1200, d * 20));
        const startedAt = performance.now();
        if (userMoveFrame != null) cancelAnimationFrame(userMoveFrame);
        const tick = function(now) {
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
        if (typeof lat === 'number' && typeof lng === 'number' && !isNaN(lat) && !isNaN(lng) && userLocationMarker) {
          if (userLocationMarker.position) animateUserLocationTo(lat, lng);
          else userLocationMarker.setPosition(new google.maps.LatLng(lat, lng));
        }
      };
      window.updateUserHeading = function(headingDeg) {
        if (userLocationMarker && userLocationMarker.setHeading) userLocationMarker.setHeading(headingDeg);
      };
      if (showPin) {
        const pinSvg = 'data:image/svg+xml,' + encodeURIComponent('<svg width="26" height="34" xmlns="http://www.w3.org/2000/svg"><path d="M12 1 C7.58 1 4 4.58 4 9 C4 15 12 33 12 33 C12 33 20 15 20 9 C20 4.58 16.42 1 12 1 Z" fill="#00D4FF" stroke="#FFF" stroke-width="2"/><circle cx="12" cy="11" r="3.5" fill="#FFF"/></svg>');
        marker = new google.maps.Marker({
          position: { lat: initialLat, lng: initialLng },
          map: map,
          icon: { url: pinSvg, scaledSize: new google.maps.Size(26, 34), anchor: new google.maps.Point(13, 34) },
        });
        marker.addListener('click', function() {
          map.panTo({ lat: initialLat, lng: initialLng });
          map.setZoom(zoomLevel);
        });
      }
      if (enableMapClicks) {
        map.addListener('click', function(e) {
          const rn = window.ReactNativeWebView || window.parent?.ReactNativeWebView;
          if (rn) rn.postMessage(JSON.stringify({ type: 'pingCenterChanged', latitude: e.latLng.lat(), longitude: e.latLng.lng() }));
        });
      }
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
    * {
      margin: 0;
      padding: 0;
      box-sizing: border-box;
    }
    body, html {
      width: 100%;
      height: 100%;
      overflow: hidden;
      background: #005C7A;
    }
    #map {
      width: 100%;
      height: 100%;
    }
    .leaflet-control-zoom {
      display: none !important;
    }
    .leaflet-control-attribution {
      display: none !important;
    }
    .pin-marker {
      background: transparent !important;
      border: none !important;
      cursor: pointer !important;
    }
    .leaflet-marker-icon {
      cursor: pointer !important;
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
    .leaflet-popup-content-wrapper {
      font-size: 16px !important;
      font-weight: 700 !important;
      text-shadow: 0 1px 2px rgba(0,0,0,0.8) !important;
    }
    .leaflet-popup-content {
      font-size: 16px !important;
      font-weight: 700 !important;
    }
  </style>
</head>
<body>
  <div id="map"></div>
  <script>
    let map;
    let marker = null;
    let userLocationMarker = null;
    let userLocationLayer = L.layerGroup();
    let userMoveFrame = null;
    let visualHeadingUnwrapped = null;
    let initialLat = ${defaultCoords.latitude};
    let initialLng = ${defaultCoords.longitude};
    let currentLat = initialLat;
    let currentLng = initialLng;
    let userLat = ${userLat};
    let userLng = ${userLng};

    // Create blue pin marker matching booking flow style
    function createMarkerIcon() {
      const pinSVG = '<svg width="26" height="34" viewBox="-1 -1 26 34" fill="none" xmlns="http://www.w3.org/2000/svg">' +
        // Subtle glow layer behind pin
        '<path d="M12 1 C7.58 1 4 4.58 4 9 C4 15 12 33 12 33 C12 33 20 15 20 9 C20 4.58 16.42 1 12 1 Z" fill="${glowRgba}" opacity="0.3"/>' +
        // Main pin body - blue with white stroke
        '<path d="M12 1 C7.58 1 4 4.58 4 9 C4 15 12 33 12 33 C12 33 20 15 20 9 C20 4.58 16.42 1 12 1 Z" fill="${markerColor}" stroke="#FFFFFF" stroke-width="2" stroke-linejoin="round"/>' +
        // Simple center dot
        '<circle cx="12" cy="11" r="3.5" fill="#FFFFFF"/>' +
        '</svg>';
      
      return L.divIcon({
        className: 'pin-marker',
        html: pinSVG,
        iconSize: [26, 34],
        iconAnchor: [13, 34],
        popupAnchor: [0, -34],
      });
    }

    function initMap() {
      map = L.map('map', {
        zoomControl: false,
        dragging: true,
        touchZoom: true,
        doubleClickZoom: true,
        scrollWheelZoom: false,
        boxZoom: false,
        keyboard: false,
        maxZoom: 19
      }).setView([initialLat, initialLng], ${zoomLevel});

      L.tileLayer('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png', {
        attribution: '© OpenStreetMap contributors © CARTO',
        subdomains: 'abcd',
        maxZoom: 19,
        updateWhenZooming: true,
        updateWhenIdle: true,
        keepBuffer: 4
      }).addTo(map);

      userLocationLayer.addTo(map);
      const userLocationIcon = L.divIcon({
        className: 'pin-marker user-location-marker',
        html: '<div class="user-location-container"><div class="heading-cone" id="user-heading-cone"></div><svg class="user-dot" width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="12" cy="12" r="9" fill="#00D4FF" stroke="#FFFFFF" stroke-width="3"/></svg></div>',
        iconSize: [60, 60],
        iconAnchor: [30, 30],
      });
      function addOrUpdateUserLocationMarker(lat, lng) {
        if (userLocationMarker) {
          userLocationMarker.setLatLng([lat, lng]);
          return;
        }
        userLocationMarker = L.marker([lat, lng], {
          icon: userLocationIcon,
          interactive: false,
          keyboard: false,
          riseOnHover: false,
          zIndexOffset: 2000
        }).addTo(userLocationLayer);
      }
      addOrUpdateUserLocationMarker(userLat, userLng);
      function easeInOutQuad(t) {
        return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      }
      function animateUserLocationTo(lat, lng) {
        if (!userLocationMarker) return;
        const start = userLocationMarker.getLatLng();
        const startLat = start.lat;
        const startLng = start.lng;
        const distanceMeters = map.distance([startLat, startLng], [lat, lng]);
        const durationMs = Math.max(220, Math.min(900, distanceMeters * 12));
        const startedAt = performance.now();
        if (userMoveFrame != null) cancelAnimationFrame(userMoveFrame);
        const tick = (now) => {
          const t = Math.min(1, (now - startedAt) / durationMs);
          const eased = easeInOutQuad(t);
          userLocationMarker.setLatLng([
            startLat + (lat - startLat) * eased,
            startLng + (lng - startLng) * eased
          ]);
          if (t < 1) {
            userMoveFrame = requestAnimationFrame(tick);
          } else {
            userMoveFrame = null;
          }
        };
        userMoveFrame = requestAnimationFrame(tick);
      }
      window.updateUserLocation = function(lat, lng) {
        if (typeof lat === 'number' && typeof lng === 'number' && !isNaN(lat) && !isNaN(lng)) {
          if (!userLocationMarker) {
            addOrUpdateUserLocationMarker(lat, lng);
            return;
          }
          animateUserLocationTo(lat, lng);
        }
      };
      function normalizeDeg(deg) {
        return ((deg % 360) + 360) % 360;
      }
      function unwrapToNearest(currentUnwrapped, targetNormalized) {
        const currentNormalized = normalizeDeg(currentUnwrapped);
        const shortestDelta = ((targetNormalized - currentNormalized + 540) % 360) - 180;
        return currentUnwrapped + shortestDelta;
      }
      window.updateUserHeading = function(headingDeg) {
        if (userLocationMarker && userLocationMarker._icon) {
          const cone = userLocationMarker._icon.querySelector('.heading-cone');
          if (!cone) return;
          const target = normalizeDeg(headingDeg ?? 0);
          if (visualHeadingUnwrapped == null) {
            visualHeadingUnwrapped = target;
            cone.style.transition = 'none';
          } else {
            visualHeadingUnwrapped = unwrapToNearest(visualHeadingUnwrapped, target);
            cone.style.transition = 'transform 280ms ease-out';
          }
          cone.style.transform = 'rotate(' + visualHeadingUnwrapped + 'deg)';
        }
      };

      ${showPin ? `
      // Add marker at initial location (only when viewing)
      marker = L.marker([initialLat, initialLng], {
        icon: createMarkerIcon(),
        draggable: false,
        interactive: true,
        keyboard: false,
        riseOnHover: false,
        zIndexOffset: 1000,
      }).addTo(map);
      
      // Explicitly disable dragging after creation
      if (marker.dragging) {
        marker.dragging.disable();
      }
      
      // Prevent any marker movement - lock it in place
      marker.setLatLng = function() {
        // Override setLatLng to prevent any movement
        return this;
      };
      
      // Click handler to zoom back to initial view
      const initialViewLat = ${defaultCoords.latitude};
      const initialViewLng = ${defaultCoords.longitude};
      const initialViewZoom = ${zoomLevel};
      marker.on('click', function() {
        map.setView([initialViewLat, initialViewLng], initialViewZoom, {
          animate: true,
          duration: 0.5,
          easeLinearity: 0.25
        });
      });
      ` : `
      // No marker when adding/editing - map is tappable
      `}

      ${enableMapClicks ? `
      // Map click handler for adding/editing - get coordinates and address
      map.on('click', function(e) {
        const clickedLat = e.latlng.lat;
        const clickedLng = e.latlng.lng;
        
        // Send coordinates to React Native
        const reactNativeWebView = window.ReactNativeWebView || window.parent?.ReactNativeWebView;
        if (reactNativeWebView) {
          reactNativeWebView.postMessage(JSON.stringify({
            type: 'pingCenterChanged',
            latitude: clickedLat,
            longitude: clickedLng,
          }));
        }
      });
      ` : ''}

      const reactNativeWebView = window.ReactNativeWebView || window.parent?.ReactNativeWebView;
      if (reactNativeWebView) {
        reactNativeWebView.postMessage(JSON.stringify({
          type: 'mapReady',
        }));
      }
    }

    // updatePingCenter function removed - marker is completely static

    window.addEventListener('load', initMap);
    if (document.readyState === 'complete') {
      initMap();
    }
  </script>
</body>
</html>
    `;
  }, [pingCenter?.latitude || 25.7617, pingCenter?.longitude || -80.1918, isViewing, isEditing, hasUserTappedMap, googleMapsKey]);

  // Trigger reverse geocode when ping center changes (only if we don't have a preloaded address)
  useEffect(() => {
    if (mapReady && pingCenter && !address && !viewAddress) {
      reverseGeocode(pingCenter.latitude, pingCenter.longitude);
    }
  }, [mapReady, pingCenter, address, viewAddress, reverseGeocode]);

  // Watch location for current-location marker (heading from useOrientationCorrectedHeading)
  // Skip watching when viewing only – use cached location so drive time loads once
  useEffect(() => {
    if (isViewing) return;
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
        console.warn('[Owner Pickup Location] Location watch failed:', err);
      }
    };

    startWatching();

    return () => {
      locationSub?.remove();
    };
  }, [isViewing]);

  // Update current-location marker when user location changes
  useEffect(() => {
    if (!webViewRef.current) return;
    webViewRef.current.injectJavaScript(
      `window.updateUserLocation && window.updateUserLocation(${userLocation.lat}, ${userLocation.lng});`
    );
  }, [userLocation.lat, userLocation.lng]);

  // Update heading cone when compass changes
  useEffect(() => {
    if (!webViewRef.current || userHeading == null) return;
    webViewRef.current.injectJavaScript(
      `window.updateUserHeading && window.updateUserHeading(${userHeading});`
    );
  }, [userHeading]);

  // Track keyboard state
  useEffect(() => {
    const keyboardWillShow = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow',
      () => setIsKeyboardOpen(true)
    );
    const keyboardWillHide = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide',
      () => {
        setIsKeyboardOpen(false);
        // Reset scroll position when keyboard closes
        setTimeout(() => {
          scrollViewRef.current?.scrollTo({ y: 0, animated: true });
        }, 100);
      }
    );

    return () => {
      keyboardWillShow.remove();
      keyboardWillHide.remove();
    };
  }, []);

  if (isLoading) {
    return (
      <View style={styles.container}>
        <View style={styles.loadingContainer}>
          <AnimatedLoadingSpinner />
        </View>
      </View>
    );
  }

  return (
    <TouchableWithoutFeedback onPress={Keyboard.dismiss}>
      <View style={styles.container}>
        <TouchableWithoutFeedback onPress={Keyboard.dismiss}>
          <Reanimated.View style={[styles.mapContainer, mapAnimatedStyle]}>
            <WebView
              ref={webViewRef}
              source={{ html: mapHTML }}
              style={styles.map}
              onMessage={handleWebViewMessage}
              javaScriptEnabled={true}
              domStorageEnabled={true}
              startInLoadingState={false}
              scrollEnabled={false}
              showsVerticalScrollIndicator={false}
              showsHorizontalScrollIndicator={false}
              bounces={false}
              cacheEnabled={true}
              cacheMode="LOAD_CACHE_ELSE_NETWORK"
            />
          </Reanimated.View>
        </TouchableWithoutFeedback>

        <SafeAreaView style={styles.safeArea} pointerEvents="box-none">
          <TouchableWithoutFeedback onPress={Keyboard.dismiss}>
            <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
              <TouchableOpacity
                onPress={() => router.back()}
                style={styles.backButton}
                activeOpacity={0.6}
              >
                <View style={styles.backButtonContainer}>
                  <Ionicons name="arrow-back" size={24} color="#FFFFFF" />
                </View>
              </TouchableOpacity>
              <View style={styles.headerTitleContainer}>
                <Text style={styles.headerTitle}>
                  {isViewing ? 'View Pickup Location' : isEditing ? 'Edit Pickup Location' : 'Add Pickup Location'}
                </Text>
                {!isViewing && (
                  <Text style={styles.headerHint}>Tap on map to pick location</Text>
                )}
              </View>
              <View style={styles.backButton} />
            </View>
          </TouchableWithoutFeedback>
        </SafeAreaView>

        <Reanimated.View style={[styles.bottomContainer, isViewing && styles.bottomContainerViewing, bottomContainerAnimatedStyle]}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.bottomContainerInner}
          keyboardVerticalOffset={0}
          enabled={false}
        >
          <GestureDetector gesture={panGesture}>
              <View style={styles.gestureWrapper}>
                <View style={styles.handleContainer}>
                  <View style={styles.handleBar} />
                </View>
                <ScrollView
              ref={scrollViewRef}
              style={styles.scrollContainer}
              contentContainerStyle={styles.scrollContent}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              scrollEnabled={isKeyboardOpen}
              bounces={isKeyboardOpen}
            >
            <TouchableWithoutFeedback onPress={Keyboard.dismiss}>
              <Reanimated.View style={[styles.infoCard, isViewing && styles.infoCardViewing, contentAnimatedStyle]}>
            <View style={styles.inputContainer}>
              <View style={styles.labelRow}>
                <Ionicons name="pricetag-outline" size={16} color={Theme.colors.textSecondary} />
                <Text style={styles.label}>Name (optional)</Text>
              </View>
              {isViewing ? (
                <View style={[styles.input, styles.nameViewContainer]}>
                  <Text style={styles.nameViewText} numberOfLines={1}>
                    {name || 'No name'}
                  </Text>
                </View>
              ) : (
                <TextInput
                  style={[styles.input, styles.nameInput]}
                  value={name}
                  onChangeText={setName}
                  placeholder="Enter location name"
                  placeholderTextColor={Theme.colors.textTertiary}
                  editable={!isViewing}
                />
              )}
            </View>

            <View style={styles.inputContainer}>
              <View style={styles.labelRow}>
                <Ionicons name="location-outline" size={16} color={Theme.colors.textSecondary} />
                <Text style={styles.label}>Address</Text>
              </View>
              {isLoadingLocation ? (
                <View style={styles.loadingAddress}>
                  <Animated.View
                    style={[
                      styles.loadingLine,
                      {
                        transform: [
                          {
                            translateX: loadingLineAnim.interpolate({
                              inputRange: [0, 1],
                              outputRange: [0, 280],
                            }),
                          },
                        ],
                      },
                    ]}
                  />
                </View>
              ) : (
                <View style={styles.addressContainer}>
                  <Text style={styles.addressText} numberOfLines={2}>
                    {address || 'Address will appear here'}
                  </Text>
                </View>
              )}
              <DrivingTimeBox
                destination={{ lat: pingCenter?.latitude ?? userLocation.lat, lng: pingCenter?.longitude ?? userLocation.lng }}
                isAtCurrentLocation={!isViewing && !isEditing && !hasUserTappedMap}
                labelWhenAtCurrentLocation="Drive time"
                subtitleWhenAtCurrentLocation="Tap - drop pin to calculate"
                fetchOnce={isViewing || hasUserTappedMap}
                refetchOnFocus={isViewing}
              />
              {pingCenter && (
                <View style={styles.mapButtonsContainer}>
                  <HapticTouchableOpacity
                    style={styles.appleMapButton}
                    onPress={openInAppleMaps}
                    activeOpacity={0.85}
                  >
                    <View style={styles.appleMapButtonGlass}>
                      <Ionicons name="map-outline" size={16} color="#FFFFFF" />
                      <Text style={styles.appleMapButtonText}>Apple Maps</Text>
                    </View>
                  </HapticTouchableOpacity>
                  <HapticTouchableOpacity
                    style={styles.googleMapButton}
                    onPress={openInGoogleMaps}
                    activeOpacity={0.85}
                  >
                    <View style={styles.googleMapButtonGlass}>
                      <Ionicons name="map-outline" size={16} color="#FFFFFF" />
                      <Text style={styles.googleMapButtonText}>Google Maps</Text>
                    </View>
                  </HapticTouchableOpacity>
                </View>
              )}
            </View>
            
            {!isViewing && (
              <TouchableOpacity
                style={[styles.saveButton, (isSaving || !address) && styles.saveButtonDisabled]}
                onPress={handleSave}
                disabled={isSaving || !address}
                activeOpacity={0.8}
              >
                {isSaving ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <Text style={styles.saveButtonText}>Save Location</Text>
                )}
              </TouchableOpacity>
            )}
              </Reanimated.View>
            </TouchableWithoutFeedback>
          </ScrollView>
              </View>
            </GestureDetector>
        </KeyboardAvoidingView>
        </Reanimated.View>
      </View>
    </TouchableWithoutFeedback>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#005C7A',
  },
  safeArea: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    pointerEvents: 'box-none',
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Theme.spacing.md,
    paddingBottom: Theme.spacing.sm,
    zIndex: 10,
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
  },
  backButton: {
    width: 40,
    height: 40,
  },
  backButtonContainer: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(0, 0, 0, 0.4)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitleContainer: {
    flex: 1,
    alignItems: 'center',
  },
  headerTitle: {
    fontSize: 20,
    fontWeight: '800',
    color: Theme.colors.textPrimary,
    textShadowColor: 'rgba(0, 0, 0, 0.6)',
    textShadowOffset: { width: 0, height: 2 },
    textShadowRadius: 6,
  },
  headerHint: {
    fontSize: 15,
    fontWeight: '700',
    color: 'rgba(255, 255, 255, 0.95)',
    marginTop: 4,
    letterSpacing: 0.2,
    textShadowColor: 'rgba(0, 0, 0, 0.5)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 4,
  },
  mapContainer: {
    flex: 1,
    width: '100%',
    height: '100%',
  },
  map: {
    flex: 1,
    width: '100%',
    height: '100%',
  },
  bottomContainer: {
    position: 'absolute',
    bottom: s(12),
    left: 0,
    right: 0,
    minHeight: '38%',
    maxHeight: '60%',
  },
  bottomContainerViewing: {
    bottom: 0,
  },
  bottomContainerInner: {
    flex: 1,
    maxHeight: '100%',
  },
  gestureWrapper: {
    flex: 1,
  },
  handleContainer: {
    alignItems: 'center',
    paddingVertical: s(12),
    paddingTop: s(16),
  },
  handleBar: {
    width: s(36),
    height: s(4),
    backgroundColor: 'rgba(255, 255, 255, 0.4)',
    borderRadius: 2,
  },
  scrollContainer: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    justifyContent: 'flex-end',
    paddingBottom: 0,
  },
  infoCard: {
    backgroundColor: Theme.colors.glassWhite,
    borderTopLeftRadius: Theme.borderRadius.xl,
    borderTopRightRadius: Theme.borderRadius.xl,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    borderBottomWidth: 0,
    padding: Theme.spacing.lg,
    paddingBottom: Theme.spacing.xl,
    ...Theme.shadows.glass,
  },
  infoCardViewing: {
    marginTop: 0,
  },
  hintContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Theme.spacing.xs,
    backgroundColor: Theme.colors.glassOverlay,
    borderRadius: Theme.borderRadius.md,
    padding: Theme.spacing.sm,
    marginBottom: Theme.spacing.lg,
  },
  hintText: {
    fontSize: 13,
    color: Theme.colors.textSecondary,
    flex: 1,
    opacity: 0.85,
  },
  inputContainer: {
    marginBottom: Theme.spacing.md,
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: Theme.spacing.xs,
  },
  label: {
    fontSize: 14,
    fontWeight: '600',
    color: Theme.colors.textSecondary,
    opacity: 0.9,
  },
  input: {
    backgroundColor: Theme.colors.glassOverlay,
    borderRadius: Theme.borderRadius.md,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    paddingVertical: Theme.spacing.sm,
    paddingHorizontal: Theme.spacing.md,
    color: Theme.colors.textPrimary,
    fontSize: 15,
    minHeight: 44,
  },
  inputDisabled: {
    opacity: 0.5,
    backgroundColor: 'rgba(255, 255, 255, 0.03)',
    color: '#000000',
  },
  nameInput: {
    minHeight: 52,
  },
  nameViewContainer: {
    backgroundColor: Theme.colors.glassOverlay,
    justifyContent: 'center',
    minHeight: 52,
  },
  nameViewText: {
    color: Theme.colors.textPrimary,
    fontSize: 15,
  },
  mapButtonsContainer: {
    flexDirection: 'row',
    gap: Theme.spacing.sm,
    marginTop: Theme.spacing.sm,
  },
  appleMapButton: {
    flex: 1,
    borderRadius: Theme.borderRadius.md,
    backgroundColor: Theme.colors.glassWhite,
    borderWidth: 2,
    borderColor: Theme.colors.neonBlue,
    overflow: 'hidden',
    minHeight: 44,
    ...Theme.shadows.glass,
    shadowColor: Theme.colors.neonBlue,
    shadowOpacity: 0.3,
  },
  appleMapButtonGlass: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Theme.spacing.xs,
    paddingVertical: Theme.spacing.sm,
    paddingHorizontal: Theme.spacing.md,
    backgroundColor: 'rgba(0, 0, 0, 0.35)',
    minHeight: 44,
  },
  appleMapButtonText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#FFFFFF',
    letterSpacing: 0.2,
  },
  googleMapButton: {
    flex: 1,
    borderRadius: Theme.borderRadius.md,
    backgroundColor: Theme.colors.glassWhite,
    borderWidth: 2,
    borderColor: '#34C759',
    overflow: 'hidden',
    minHeight: 44,
    ...Theme.shadows.glass,
    shadowColor: '#34C759',
    shadowOpacity: 0.3,
  },
  googleMapButtonGlass: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Theme.spacing.xs,
    paddingVertical: Theme.spacing.sm,
    paddingHorizontal: Theme.spacing.md,
    backgroundColor: 'rgba(0, 0, 0, 0.35)',
    minHeight: 44,
  },
  googleMapButtonText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#FFFFFF',
    letterSpacing: 0.2,
  },
  loadingAddress: {
    backgroundColor: Theme.colors.glassOverlay,
    borderRadius: Theme.borderRadius.md,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    padding: Theme.spacing.md,
    minHeight: 72,
    justifyContent: 'center',
    overflow: 'hidden',
  },
  loadingLine: {
    width: 40,
    height: 2,
    backgroundColor: Theme.colors.primaryBlue,
    borderRadius: 1,
    opacity: 0.8,
    position: 'absolute',
    left: 0,
  },
  addressContainer: {
    backgroundColor: Theme.colors.glassOverlay,
    borderRadius: Theme.borderRadius.md,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    padding: Theme.spacing.md,
    minHeight: 72,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Theme.spacing.sm,
  },
  addressText: {
    color: Theme.colors.textPrimary,
    fontSize: 16,
    flex: 1,
    lineHeight: 22,
  },
  checkIcon: {
    opacity: 0.8,
  },
  saveButton: {
    backgroundColor: '#00B4DB',
    borderRadius: Theme.borderRadius.lg,
    borderWidth: 2,
    borderColor: '#00B4DB',
    paddingVertical: Theme.spacing.md,
    paddingHorizontal: Theme.spacing.lg,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: -Theme.spacing.xs,
    minHeight: 48,
    shadowColor: '#00B4DB',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.4,
    shadowRadius: 8,
    elevation: 8,
  },
  saveButtonDisabled: {
    opacity: 0.6,
  },
  saveButtonText: {
    fontSize: 16,
    fontWeight: '700',
    color: '#FFFFFF',
    letterSpacing: 0.3,
  },
});

