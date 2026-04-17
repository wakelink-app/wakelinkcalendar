import React, { useState, useCallback, useRef, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  ScrollView,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Modal,
  Pressable,
  Dimensions,
  Keyboard,
  useWindowDimensions,
  Image as RNImage,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { StatusBar } from 'expo-status-bar';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Image } from 'expo-image';
import {
  Video,
  ResizeMode,
  Audio,
  InterruptionModeIOS,
  InterruptionModeAndroid,
} from 'expo-av';
import * as VideoThumbnails from 'expo-video-thumbnails';
import * as FileSystem from 'expo-file-system/legacy';
import { Ionicons } from '@expo/vector-icons';
import { StreamOverlayIconButton } from '../components/StreamOverlayIconButton';
import {
  StreamLibraryPickerModal,
  type StreamLibraryPick,
} from '../components/StreamLibraryPickerModal';
import { Theme } from '../constants/Theme';
import {
  StreamsUiColors,
  STREAMS_SCREEN_GRADIENT,
  STREAMS_BRAND_GLOW_HEX,
  streamsNeonTitleGlow,
  streamsNeonBodyGlow,
  streamsNeonLabelGlow,
  streamsNeonHaloStrong,
} from '../constants/streamsUiColors';
import { StreamsTravelingBorderGlow } from '../components/StreamsTravelingBorderGlow';
import { alert } from '../utils/alert';
import { triggerLightPress } from '../utils/haptics';
import { supabase } from '../utils/supabase';
import {
  STREAM_MAX_VIDEO_SECONDS,
  STREAM_CAPTION_MAX,
  assertMediaUrlMatchesStoragePath,
  createStreamRecord,
  uploadStreamFile,
  uploadStreamThumbnailFile,
  generateStreamId,
  type StreamDurationHours,
} from '../services/streamsService';
import { preloadStreamsSession } from '../utils/streamsSessionStore';
import { requestStreamsFeedScrollToTop } from '../utils/streamsFeedRevalidateGate';
import { encodeStreamVideoForUpload, type StreamVideoEncodeResult } from '../services/streamVideoEncode';
import { normalizeStreamImageForUpload } from '../services/streamImageNormalize';
import {
  setStreamPublishNormalizeDebug,
  type StreamPublishNormalizeDebug,
} from '../utils/streamPublishNormalizeDebug';
import { pickRandomPhotoAmbientIndex } from '../constants/streamReelImageAmbient';
import { STREAM_REEL_MEDIA_SDR_FLATTEN } from '../constants/streamReelVideoSdr';
import { assertStreamUploadNotOriginalPickerAsset } from '../utils/streamUploadSourceGuard';

declare const __DEV__: boolean;

const DURATIONS: { label: string; hours: StreamDurationHours }[] = [
  { label: '3h', hours: 3 },
  { label: '6h', hours: 6 },
  { label: '9h', hours: 9 },
  { label: '12h', hours: 12 },
];

function isPickedDuration(h: StreamDurationHours | null): h is StreamDurationHours {
  return h !== null && DURATIONS.some((d) => d.hours === h);
}

/** Fails fast so Publish never spins forever on stuck compressor / upload / network. */
function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const id = setTimeout(() => {
      reject(new Error(`${label} timed out — check your connection and try again.`));
    }, ms);
    promise.then(
      (v) => {
        clearTimeout(id);
        resolve(v);
      },
      (e) => {
        clearTimeout(id);
        reject(e);
      },
    );
  });
}

/** `balanced` video encode can exceed a few minutes on large HDR sources. */
const PUBLISH_ENCODE_TIMEOUT_MS = 12 * 60 * 1000;
const PUBLISH_UPLOAD_TIMEOUT_MS = 8 * 60 * 1000;
const PUBLISH_PRELOAD_TIMEOUT_MS = 40 * 1000;
const PUBLISH_THUMB_UPLOAD_TIMEOUT_MS = 2 * 60 * 1000;

/**
 * `getUser()` validates with the server and often stalls on the first seconds after a QR / Expo cold start.
 * Prefer the locally restored session; only then fall back to `getUser` with a hard cap.
 */
async function getAuthenticatedUserIdForStreamsPublish(): Promise<string | null> {
  const { data: { session } } = await supabase.auth.getSession();
  if (session?.user?.id) return session.user.id;
  const raced = await Promise.race([
    supabase.auth.getUser(),
    new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), 5000)),
  ]);
  if (raced === 'timeout') return null;
  const { data, error } = raced;
  if (error || !data?.user?.id) return null;
  return data.user.id;
}

/** First frame for stream tile + fullscreen still (expo-video-thumbnails `time` is ms). */
const VIDEO_THUMB_TIME_MS = 0;

/** Library URIs (e.g. iOS ph://) often fail getThumbnailAsync; copy-to-cache then retry. */
async function ensureVideoPlaybackAudioMode(): Promise<void> {
  try {
    await Audio.setAudioModeAsync({
      allowsRecordingIOS: false,
      playsInSilentModeIOS: true,
      interruptionModeIOS: InterruptionModeIOS.MixWithOthers,
      staysActiveInBackground: false,
      interruptionModeAndroid: InterruptionModeAndroid.DuckOthers,
      shouldDuckAndroid: true,
      playThroughEarpieceAndroid: false,
    });
  } catch {
    /* preview still attempts without audio session tweak */
  }
}

/** Copy library asset to a real file so expo-av can decode frames + audio in a Modal. */
async function copyVideoToCacheForPlayback(sourceUri: string, mimeType: string): Promise<string | null> {
  const base = FileSystem.cacheDirectory;
  if (!base) return null;
  const lower = sourceUri.toLowerCase();
  const ext =
    mimeType.includes('quicktime') || lower.includes('.mov') || lower.endsWith('.mov') ? 'mov' : 'mp4';
  const dest = `${base}wakelink-fs-play-${Date.now()}.${ext}`;
  try {
    await FileSystem.copyAsync({ from: sourceUri, to: dest });
    return dest;
  } catch {
    return null;
  }
}

async function tryExtractVideoThumbnail(sourceUri: string, mimeType: string): Promise<string | null> {
  const tryTimes = [VIDEO_THUMB_TIME_MS, 33] as const;

  for (const t of tryTimes) {
    const opts = { time: t, quality: 0.82 as const };
    try {
      const { uri } = await VideoThumbnails.getThumbnailAsync(sourceUri, opts);
      return uri;
    } catch {
      /* try next time / copy path */
    }
  }

  const base = FileSystem.cacheDirectory;
  if (!base) return null;
  const lower = sourceUri.toLowerCase();
  const ext =
    mimeType.includes('quicktime') || lower.includes('.mov') || lower.endsWith('.mov') ? 'mov' : 'mp4';
  const dest = `${base}wakelink-stream-thumb-${Date.now()}.${ext}`;

  try {
    await FileSystem.copyAsync({ from: sourceUri, to: dest });
    for (const t of tryTimes) {
      const opts = { time: t, quality: 0.82 as const };
      try {
        const { uri } = await VideoThumbnails.getThumbnailAsync(dest, opts);
        return uri;
      } catch {
        /* try next */
      }
    }
    return null;
  } catch {
    return null;
  } finally {
    try {
      await FileSystem.deleteAsync(dest, { idempotent: true });
    } catch {
      /* ignore */
    }
  }
}

export default function StreamCreateScreen() {
  const U = StreamsUiColors;
  const router = useRouter();
  const params = useLocalSearchParams<{ streamsFeedReturn?: string | string[] }>();
  const insets = useSafeAreaInsets();
  const [localUri, setLocalUri] = useState<string | null>(null);
  const [mimeType, setMimeType] = useState<string>('');
  const [mediaType, setMediaType] = useState<'image' | 'video' | null>(null);
  const [durationHours, setDurationHours] = useState<StreamDurationHours | null>(null);
  const [caption, setCaption] = useState('');
  const [busy, setBusy] = useState(false);
  const [durationPickerOpen, setDurationPickerOpen] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [videoThumbUri, setVideoThumbUri] = useState<string | null>(null);
  const [videoThumbLoading, setVideoThumbLoading] = useState(false);
  const [fullscreenPreviewOpen, setFullscreenPreviewOpen] = useState(false);
  const [fullscreenVideoPlaying, setFullscreenVideoPlaying] = useState(false);
  /** file:// copy for fullscreen player; library URIs often show black + silent without this. */
  const [fsPlaybackUri, setFsPlaybackUri] = useState<string | null>(null);
  const [fsPlaybackPreparing, setFsPlaybackPreparing] = useState(false);
  /** After first play in fullscreen, hide library thumbnail on pause so the paused video frame stays visible. */
  const [fsSessionPlayStarted, setFsSessionPlayStarted] = useState(false);
  const [mediaShellSize, setMediaShellSize] = useState({ w: 0, h: 0 });

  const { width: windowW, height: windowH } = useWindowDimensions();
  const screenDims = Dimensions.get('screen');
  const fullscreenW = Math.max(windowW, screenDims.width);
  const fullscreenH = Math.max(windowH, screenDims.height);

  const scrollRef = useRef<ScrollView>(null);
  const captionBlockRef = useRef<View>(null);
  const scrollYRef = useRef(0);
  const captionScrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const libraryPickGenRef = useRef(0);
  const lastMediaLongPressAtRef = useRef(0);
  const fullscreenVideoRef = useRef<Video | null>(null);
  const fsCachePlaybackPathRef = useRef<string | null>(null);

  const closeFullscreenPreview = useCallback(() => {
    setFullscreenPreviewOpen(false);
    setFullscreenVideoPlaying(false);
    setFsSessionPlayStarted(false);
    setFsPlaybackUri(null);
    setFsPlaybackPreparing(false);
    const cachePath = fsCachePlaybackPathRef.current;
    if (cachePath) {
      fsCachePlaybackPathRef.current = null;
      void FileSystem.deleteAsync(cachePath, { idempotent: true });
    }
    const v = fullscreenVideoRef.current;
    if (v) {
      void v
        .setStatusAsync({ shouldPlay: false, positionMillis: 0 })
        .catch(() => {
          void v.pauseAsync().catch(() => undefined);
          void v.setPositionAsync(0).catch(() => undefined);
        });
    }
  }, []);

  const scrollCaptionAboveKeyboard = useCallback(() => {
    if (captionScrollTimerRef.current) {
      clearTimeout(captionScrollTimerRef.current);
      captionScrollTimerRef.current = null;
    }
    const tryScroll = (attempt: number) => {
      const winH = Dimensions.get('window').height;
      const kbH = Keyboard.metrics()?.height ?? 0;
      const wrap = captionBlockRef.current;
      const scroll = scrollRef.current;
      if (!wrap || !scroll) return;
      if (!kbH && attempt < 12) {
        captionScrollTimerRef.current = setTimeout(() => tryScroll(attempt + 1), 100);
        return;
      }
      if (!kbH) return;
      wrap.measureInWindow((_, y, __, h) => {
        const bottom = y + h;
        const pad = 16;
        const safeBottom = winH - kbH - pad;
        if (bottom > safeBottom) {
          const delta = bottom - safeBottom;
          scroll.scrollTo({ y: scrollYRef.current + delta, animated: true });
        }
      });
    };
    const delay = Platform.OS === 'ios' ? 320 : 120;
    captionScrollTimerRef.current = setTimeout(() => tryScroll(0), delay);
  }, []);

  const clearCaptionScrollTimer = useCallback(() => {
    if (captionScrollTimerRef.current) {
      clearTimeout(captionScrollTimerRef.current);
      captionScrollTimerRef.current = null;
    }
  }, []);

  useEffect(() => () => clearCaptionScrollTimer(), [clearCaptionScrollTimer]);

  useEffect(() => {
    if (fullscreenPreviewOpen && mediaType === 'video') {
      void ensureVideoPlaybackAudioMode();
    }
  }, [fullscreenPreviewOpen, mediaType]);

  useEffect(() => {
    if (fullscreenPreviewOpen && mediaType === 'video') {
      setFsSessionPlayStarted(false);
    }
  }, [fullscreenPreviewOpen, mediaType]);

  useEffect(() => {
    if (!fullscreenPreviewOpen || mediaType !== 'video' || !localUri) {
      return;
    }
    let cancelled = false;
    setFsPlaybackPreparing(true);
    setFsPlaybackUri(null);
    fsCachePlaybackPathRef.current = null;

    const mt = mimeType || (localUri.toLowerCase().includes('.mov') ? 'video/quicktime' : 'video/mp4');
    void (async () => {
      const copied = await copyVideoToCacheForPlayback(localUri, mt);
      if (cancelled) {
        if (copied) void FileSystem.deleteAsync(copied, { idempotent: true });
        return;
      }
      if (copied) fsCachePlaybackPathRef.current = copied;
      setFsPlaybackUri(copied ?? localUri);
      setFsPlaybackPreparing(false);
    })();

    return () => {
      cancelled = true;
    };
  }, [fullscreenPreviewOpen, mediaType, localUri, mimeType]);

  const handleFullscreenPlay = useCallback(async () => {
    if (fsPlaybackPreparing || !fsPlaybackUri) return;
    await ensureVideoPlaybackAudioMode();
    setFsSessionPlayStarted(true);
    setFullscreenVideoPlaying(true);

    const runPlayback = async () => {
      const v = fullscreenVideoRef.current;
      if (!v) return;
      try {
        let s = await v.getStatusAsync();
        if (!s.isLoaded) {
          await new Promise<void>((resolve) => setTimeout(resolve, 320));
          s = await v.getStatusAsync();
        }
        if (s.isLoaded) {
          const dur = typeof s.durationMillis === 'number' ? s.durationMillis : 0;
          const pos = s.positionMillis ?? 0;
          const nearEnd = dur > 0 && pos >= dur - 320;
          if (nearEnd || s.didJustFinish) {
            await v.setStatusAsync({ shouldPlay: true, positionMillis: 0 });
          } else {
            await v.setStatusAsync({ shouldPlay: true });
          }
        }
      } catch {
        try {
          await v.playAsync();
        } catch {
          /* shouldPlay prop still drives playback */
        }
      }
    };

    requestAnimationFrame(() => {
      void runPlayback();
    });
  }, [fsPlaybackPreparing, fsPlaybackUri]);

  const handleFullscreenPause = useCallback(() => {
    setFullscreenVideoPlaying(false);
    const v = fullscreenVideoRef.current;
    if (v) {
      void v.setStatusAsync({ shouldPlay: false }).catch(() => {
        void v.pauseAsync().catch(() => undefined);
      });
    }
  }, []);

  const durationLabel = durationHours === null ? '0' : DURATIONS.find((d) => d.hours === durationHours)!.label;
  const canPublish = Boolean(
    localUri && mediaType && caption.trim().length > 0 && isPickedDuration(durationHours)
  );

  const pickMedia = useCallback(() => {
    if (busy) return;
    setLibraryOpen(true);
  }, [busy]);

  const onMediaPreviewPress = useCallback(() => {
    if (Date.now() - lastMediaLongPressAtRef.current < 720) return;
    pickMedia();
  }, [pickMedia]);

  const onMediaPreviewLongPress = useCallback(() => {
    if (busy || !localUri || !mediaType) return;
    triggerLightPress();
    lastMediaLongPressAtRef.current = Date.now();
    Keyboard.dismiss();
    setFullscreenVideoPlaying(false);
    if (mediaType === 'video') {
      setFsSessionPlayStarted(false);
    }
    setFullscreenPreviewOpen(true);
  }, [busy, localUri, mediaType]);

  const onLibraryPick = useCallback(async (pick: StreamLibraryPick) => {
    const gen = ++libraryPickGenRef.current;
    setVideoThumbUri(null);
    setVideoThumbLoading(false);
    setLocalUri(pick.localUri);
    setMediaType(pick.mediaType);
    setMimeType(pick.mimeType);
    setLibraryOpen(false);

    if (pick.mediaType === 'video') {
      setVideoThumbLoading(true);
      try {
        const uri = await tryExtractVideoThumbnail(pick.localUri, pick.mimeType);
        if (libraryPickGenRef.current !== gen) return;
        setVideoThumbUri(uri);
      } finally {
        if (libraryPickGenRef.current === gen) setVideoThumbLoading(false);
      }
    }
  }, []);

  const leaveCreate = useCallback(() => {
    router.back();
  }, [router]);

  const publish = useCallback(async () => {
    if (!localUri || !mediaType) {
      alert('Add media', 'Choose a photo or video first.');
      return;
    }
    if (!isPickedDuration(durationHours)) {
      alert('Visible for', 'Choose how long your stream stays up.');
      return;
    }
    const durationChosen = durationHours;

    let processedUri = localUri;
    let uploadMime = mimeType || (mediaType === 'video' ? 'video/mp4' : 'image/jpeg');
    let ext = mediaType === 'video' ? (uploadMime.includes('quicktime') ? 'mov' : 'mp4') : 'jpg';

    let imageDetail: NonNullable<StreamPublishNormalizeDebug['image']> | null = null;
    let videoMetaForDebug = '';
    let videoEncodedToH264 = false;
    let videoEncResult: StreamVideoEncodeResult | undefined;

    setBusy(true);
    try {
      const originalPickedUri = localUri;
      const userId = await getAuthenticatedUserIdForStreamsPublish();
      if (!userId) {
        alert('Sign in required', 'Log in to post a stream.');
        return;
      }

      if (mediaType === 'image') {
        try {
          const n = await normalizeStreamImageForUpload(localUri);
          processedUri = n.uri;
          uploadMime = 'image/jpeg';
          ext = 'jpg';
          imageDetail = {
            normalized: n.normalized,
            pipeline: n.pipeline,
            extGuess: n.extGuess,
            width: n.width,
            height: n.height,
            outputWidth: n.outputWidth,
            outputHeight: n.outputHeight,
            hardwareCompressUsed: n.hardwareCompressUsed,
            forcedReencode: n.forcedReencode,
          };
          if (__DEV__) {
            console.warn('[stream-create] image normalized for upload', imageDetail);
          }
        } catch (e) {
          const msg = e instanceof Error ? e.message : 'Could not process this photo for upload.';
          alert('Photo processing', msg);
          return;
        }
      }

      let thumbUploadUri: string | null = videoThumbUri;
      if (mediaType === 'video') {
        videoEncResult = await withTimeout(
          encodeStreamVideoForUpload(processedUri),
          PUBLISH_ENCODE_TIMEOUT_MS,
          'Video processing',
        );

        if (videoEncResult.encodeRequired && !videoEncResult.encodedToH264) {
          const hdrHint = videoEncResult.hdrHeuristicLikely
            ? ' This clip looks like HDR / iPhone camera video (HEVC/MOV), which must be converted to SDR H.264 before upload.'
            : '';
          alert(
            'Video conversion failed',
            `Could not convert this video to SDR H.264.${hdrHint} Try another clip, a shorter length, or reinstall your development build.`,
          );
          return;
        }

        processedUri = videoEncResult.uri;
        videoEncodedToH264 = videoEncResult.encodedToH264;
        videoMetaForDebug = videoEncResult.metaLine ?? '';
        if (__DEV__) {
          console.warn('[stream-create] video encode result', {
            encodedToH264: videoEncResult.encodedToH264,
            encodeSucceeded: videoEncResult.encodeSucceeded,
            encodeRequired: videoEncResult.encodeRequired,
            encodeAttempted: videoEncResult.encodeAttempted,
            encodeRetried: videoEncResult.encodeRetried,
            encodePassCount: videoEncResult.encodePassCount,
            expoGoSkippedEncode: videoEncResult.expoGoSkippedEncode,
            hdrHeuristicLikely: videoEncResult.hdrHeuristicLikely,
            metaLine: videoEncResult.metaLine,
            sourceMetadata: videoEncResult.sourceMetadata,
          });
        }
        if (videoEncResult.encodedToH264) {
          uploadMime = 'video/mp4';
          ext = 'mp4';
        }
        try {
          const t2 = await tryExtractVideoThumbnail(processedUri, uploadMime);
          if (t2) thumbUploadUri = t2;
        } catch {
          /* keep library-generated thumb if re-grab fails */
        }
      }

      if (mediaType === 'image') {
        assertStreamUploadNotOriginalPickerAsset(originalPickedUri, processedUri, 'Stream publish');
      } else if (mediaType === 'video' && videoEncResult?.encodedToH264 === true) {
        assertStreamUploadNotOriginalPickerAsset(originalPickedUri, processedUri, 'Stream publish');
      }

      const streamId = generateStreamId();
      const uploadResult = await withTimeout(
        uploadStreamFile({
          userId,
          streamId,
          localUri: processedUri,
          mediaType,
          mimeType: uploadMime,
          fileExt: ext,
        }),
        PUBLISH_UPLOAD_TIMEOUT_MS,
        'Upload',
      );
      const { media_path } = uploadResult;
      if (__DEV__) {
        assertMediaUrlMatchesStoragePath(uploadResult.media_path, uploadResult.publicUrl);
        console.warn('[stream-create] stream media uploaded (SDR-normalize path)', {
          publicUrl: uploadResult.publicUrl,
          media_path: uploadResult.media_path,
          contentType: uploadResult.contentType,
          sizeBytes: uploadResult.sizeBytes,
          uploadMime,
          ext,
          imageNormalize: imageDetail,
          videoH264Out: mediaType === 'video' ? videoEncodedToH264 : undefined,
          videoMeta: mediaType === 'video' ? videoMetaForDebug : undefined,
        });
      }

      let thumb_path: string | null = null;
      if (mediaType === 'video' && thumbUploadUri) {
        try {
          const t = await withTimeout(
            uploadStreamThumbnailFile({
              userId,
              streamId,
              localUri: thumbUploadUri,
            }),
            PUBLISH_THUMB_UPLOAD_TIMEOUT_MS,
            'Poster upload',
          );
          thumb_path = t.thumb_path;
        } catch {
          /* reel still works without poster */
        }
      }

      await createStreamRecord({
        streamId,
        ownerId: userId,
        media_type: mediaType,
        media_path,
        thumb_path,
        caption: caption.slice(0, STREAM_CAPTION_MAX),
        duration_hours: durationChosen,
        photo_ambient_index: mediaType === 'image' ? pickRandomPhotoAmbientIndex() : null,
      });

      setStreamPublishNormalizeDebug({
        streamId,
        mediaType,
        originalPickedUri,
        normalizedLocalUriBeforeUpload: processedUri,
        uploadedMediaPath: media_path,
        uploadedPublicUrlPreview:
          uploadResult.publicUrl.length > 160
            ? `${uploadResult.publicUrl.slice(0, 160)}…`
            : uploadResult.publicUrl,
        image: imageDetail ?? undefined,
        video:
          mediaType === 'video' && videoEncResult
            ? {
                encodedToH264: videoEncodedToH264,
                encodeSucceeded: videoEncResult.encodeSucceeded,
                encodeRequired: videoEncResult.encodeRequired,
                encodeAttempted: videoEncResult.encodeAttempted,
                encodeRetried: videoEncResult.encodeRetried,
                encodePassCount: videoEncResult.encodePassCount,
                expoGoSkippedEncode: videoEncResult.expoGoSkippedEncode,
                metaLine: videoMetaForDebug,
                hdrHeuristicLikely: videoEncResult.hdrHeuristicLikely,
                sourceMetadata: videoEncResult.sourceMetadata,
              }
            : undefined,
      });

      try {
        await withTimeout(
          preloadStreamsSession({ force: true, surfaceId: streamId }),
          PUBLISH_PRELOAD_TIMEOUT_MS,
          'Feed refresh',
        );
      } catch (e) {
        void preloadStreamsSession({ force: true, surfaceId: streamId }).catch(() => undefined);
        if (__DEV__) {
          console.warn('[stream-create] post-publish preload slow or failed; retrying in background', e);
        }
      }
      requestStreamsFeedScrollToTop();
      leaveCreate();
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Upload failed';
      alert('Could not publish', msg);
    } finally {
      setBusy(false);
    }
  }, [localUri, mediaType, mimeType, caption, durationHours, leaveCreate, videoThumbUri]);

  return (
    <LinearGradient colors={STREAMS_SCREEN_GRADIENT} style={styles.flex}>
      <StatusBar style="light" />
      <StreamLibraryPickerModal
        visible={libraryOpen}
        onClose={() => setLibraryOpen(false)}
        onPick={onLibraryPick}
        maxVideoSeconds={STREAM_MAX_VIDEO_SECONDS}
      />
      <Modal
        visible={fullscreenPreviewOpen}
        animationType="fade"
        presentationStyle="fullScreen"
        statusBarTranslucent
        onRequestClose={closeFullscreenPreview}
      >
        <View style={[styles.fullscreenRoot, { width: fullscreenW, height: fullscreenH }]}>
          <View style={[styles.fullscreenCloseBar, { top: insets.top + 6 }]} pointerEvents="box-none">
            <TouchableOpacity
              onPress={closeFullscreenPreview}
              activeOpacity={0.88}
              accessibilityRole="button"
              accessibilityLabel="Close preview"
              hitSlop={{ top: 8, bottom: 8, left: 12, right: 12 }}
              style={styles.fullscreenClosePillTouch}
            >
              <View style={styles.fullscreenClosePillInner}>
                <Text style={styles.fullscreenClosePillText}>Close</Text>
              </View>
            </TouchableOpacity>
          </View>
          {fullscreenPreviewOpen && mediaType === 'image' && localUri ? (
            <Image
              source={{ uri: localUri }}
              style={{
                position: 'absolute',
                left: 0,
                top: 0,
                width: fullscreenW,
                height: fullscreenH,
              }}
              contentFit="cover"
            />
          ) : null}
          {fullscreenPreviewOpen && mediaType === 'video' && localUri ? (
            <View style={[styles.fullscreenVideoStage, { width: fullscreenW, height: fullscreenH }]}>
              {fsPlaybackPreparing || !fsPlaybackUri ? null : (
                <Video
                  key={fsPlaybackUri}
                  ref={fullscreenVideoRef}
                  style={{ width: fullscreenW, height: fullscreenH, zIndex: 1, backgroundColor: '#000000' }}
                  source={{ uri: fsPlaybackUri }}
                  resizeMode={ResizeMode.COVER}
                  shouldPlay={fullscreenVideoPlaying}
                  isLooping={false}
                  useNativeControls={false}
                  isMuted={false}
                  onLoad={(status) => {
                    if (!status.isLoaded) return;
                    const v = fullscreenVideoRef.current;
                    if (!v) return;
                    void v
                      .setStatusAsync({ shouldPlay: false, positionMillis: 0 })
                      .catch(() => {
                        void v.setPositionAsync(0).catch(() => undefined);
                      });
                  }}
                  onPlaybackStatusUpdate={(status) => {
                    if (!status.isLoaded) return;
                    if (status.didJustFinish) {
                      setFullscreenVideoPlaying(false);
                      const v = fullscreenVideoRef.current;
                      if (v) {
                        void v
                          .setStatusAsync({ shouldPlay: false, positionMillis: 0 })
                          .catch(() => {
                            void v.setPositionAsync(0).catch(() => undefined);
                          });
                      }
                    }
                  }}
                />
              )}
              {fsPlaybackUri && !fsPlaybackPreparing ? (
                <View
                  pointerEvents="none"
                  style={[
                    StyleSheet.absoluteFillObject,
                    STREAM_REEL_MEDIA_SDR_FLATTEN,
                    { zIndex: 2 },
                  ]}
                />
              ) : null}
              {videoThumbUri && !fullscreenVideoPlaying && !fsSessionPlayStarted ? (
                <Image
                  source={{ uri: videoThumbUri }}
                  style={[styles.fullscreenThumbCover, { width: fullscreenW, height: fullscreenH }]}
                  contentFit="cover"
                  pointerEvents="none"
                />
              ) : null}
              {fsPlaybackPreparing ? (
                <View style={styles.fullscreenPrepareOverlay} pointerEvents="none">
                  <ActivityIndicator color="#FFFFFF" size="large" />
                </View>
              ) : null}
              {!fullscreenVideoPlaying ? (
                <Pressable
                  style={[styles.fullscreenPlayOverlay, fsPlaybackPreparing && styles.fullscreenPlayDisabled]}
                  onPress={() => {
                    void handleFullscreenPlay();
                  }}
                  disabled={fsPlaybackPreparing || !fsPlaybackUri}
                  accessibilityRole="button"
                  accessibilityLabel="Play video"
                >
                  <View style={styles.fullscreenPlayCircle}>
                    <Ionicons name="play" size={44} color="#FFFFFF" style={{ marginLeft: 6 }} />
                  </View>
                </Pressable>
              ) : (
                <Pressable
                  style={styles.fullscreenPauseFab}
                  onPress={handleFullscreenPause}
                  hitSlop={12}
                  accessibilityRole="button"
                  accessibilityLabel="Pause video"
                >
                  <View style={styles.fullscreenPauseInner}>
                    <Ionicons name="pause" size={26} color="#FFFFFF" />
                  </View>
                </Pressable>
              )}
            </View>
          ) : null}
        </View>
      </Modal>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={insets.top}
      >
        <View
          style={[
            styles.stickyHeader,
            {
              paddingTop: insets.top + 12,
              paddingHorizontal: Theme.spacing.lg + 4,
              backgroundColor: U.voidBg,
              borderBottomColor: U.borderSoft,
            },
          ]}
        >
          <View style={styles.topRow}>
            <StreamOverlayIconButton
              icon="arrow-back"
              iconSize={22}
              onPress={leaveCreate}
              accessibilityLabel="Go back"
            />
            <View style={styles.titleBlock}>
              <Text
                style={[
                  styles.mediaPlaceholderTitle,
                  styles.createLabel,
                  { color: U.text },
                  streamsNeonBodyGlow,
                ]}
              >
                Create
              </Text>
              <Text
                style={[styles.title, { color: U.textTitle }, streamsNeonTitleGlow]}
                numberOfLines={1}
              >
                New stream
              </Text>
            </View>
            <View style={styles.topRowSpacer} />
          </View>
        </View>

        <ScrollView
          ref={scrollRef}
          style={styles.flex}
          contentContainerStyle={[styles.scroll, { paddingTop: 16, paddingBottom: insets.bottom + 32 }]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          onScroll={(e) => {
            scrollYRef.current = e.nativeEvent.contentOffset.y;
          }}
          scrollEventThrottle={24}
        >
          <Text
            style={[
              styles.mediaPlaceholderTitle,
              styles.hintLine,
              { color: U.text },
              streamsNeonBodyGlow,
            ]}
          >
            Up to {STREAM_MAX_VIDEO_SECONDS}s video · Visible for the lifetime you choose
          </Text>

          <View style={styles.mediaBoxWrap}>
            <View
              style={styles.mediaBoxShell}
              onLayout={(e) => {
                const { width: lw, height: lh } = e.nativeEvent.layout;
                if (lw > 1 && lh > 1) {
                  setMediaShellSize((s) => (s.w === lw && s.h === lh ? s : { w: lw, h: lh }));
                }
              }}
            >
              <TouchableOpacity
                style={[
                  styles.mediaBox,
                  { backgroundColor: U.surface, borderColor: U.borderSoft, zIndex: 1 },
                ]}
                onPress={onMediaPreviewPress}
                onLongPress={onMediaPreviewLongPress}
                delayLongPress={420}
                activeOpacity={0.88}
                disabled={busy}
              >
                <View style={styles.mediaBoxInner}>
                  {!localUri ? (
                    <View style={styles.mediaPlaceholder}>
                      <View
                        style={[
                          styles.mediaIconRing,
                          { borderColor: U.borderSoft, backgroundColor: U.surfaceRing },
                        ]}
                      >
                        <Ionicons name="add" size={28} color={U.accent} />
                      </View>
                      <Text style={[styles.mediaPlaceholderTitle, { color: U.text }, streamsNeonBodyGlow]}>
                        Add media
                      </Text>
                      <Text
                        style={[styles.mediaPlaceholderText, { color: U.textMuted }, streamsNeonBodyGlow]}
                      >
                        Photo or video
                      </Text>
                    </View>
                  ) : mediaType === 'video' ? (
                    <View style={styles.previewThumbWrap}>
                      <View style={styles.previewVideoFill} pointerEvents="none">
                        <Video
                          style={StyleSheet.absoluteFillObject}
                          source={{ uri: localUri }}
                          resizeMode={ResizeMode.COVER}
                          shouldPlay={false}
                          isMuted
                          useNativeControls={false}
                        />
                      </View>
                      {videoThumbUri ? (
                        <View style={styles.previewImageThumbOverlay} pointerEvents="none">
                          <Image
                            source={{ uri: videoThumbUri }}
                            style={StyleSheet.absoluteFillObject}
                            contentFit="cover"
                          />
                        </View>
                      ) : null}
                      {videoThumbLoading ? (
                        <View style={styles.previewThumbSpinnerOverlay} pointerEvents="none">
                          <ActivityIndicator color={U.accent} />
                        </View>
                      ) : null}
                      <View style={styles.videoThumbBadge} pointerEvents="none">
                        <Ionicons name="videocam" size={20} color="#FFFFFF" />
                      </View>
                      <View style={styles.mediaLongPressHint} pointerEvents="none">
                        <Text style={styles.mediaLongPressHintText}>Long press to view</Text>
                      </View>
                    </View>
                  ) : (
                    <View style={styles.previewWithHintWrap}>
                      <Image source={{ uri: localUri }} style={styles.previewImage} contentFit="cover" />
                      <View style={styles.mediaLongPressHint} pointerEvents="none">
                        <Text style={styles.mediaLongPressHintText}>Long press to view</Text>
                      </View>
                    </View>
                  )}
                </View>
              </TouchableOpacity>
              {mediaShellSize.w > 1 && mediaShellSize.h > 1 ? (
                <StreamsTravelingBorderGlow
                  width={mediaShellSize.w}
                  height={mediaShellSize.h}
                  borderRadius={20}
                  color={STREAMS_BRAND_GLOW_HEX}
                />
              ) : null}
            </View>
          </View>

          <View ref={captionBlockRef} collapsable={false}>
            <Text style={[styles.label, { color: U.textDim }, streamsNeonLabelGlow]}>Caption</Text>
            <TextInput
              style={[
                styles.input,
                {
                  color: U.text,
                  borderColor: U.border,
                  backgroundColor: U.surface,
                },
              ]}
              keyboardAppearance="dark"
              placeholder="Add a short caption"
              placeholderTextColor="rgba(255, 255, 255, 0.42)"
              value={caption}
              onChangeText={(t) => setCaption(t.slice(0, STREAM_CAPTION_MAX))}
              onFocus={scrollCaptionAboveKeyboard}
              onBlur={clearCaptionScrollTimer}
              multiline
              maxLength={STREAM_CAPTION_MAX}
              editable={!busy}
            />
            <Text style={[styles.count, { color: U.textDim }, streamsNeonLabelGlow]}>
              {caption.length} / {STREAM_CAPTION_MAX}
            </Text>
          </View>

          <Text style={[styles.label, { color: U.textDim }, streamsNeonLabelGlow]}>Visible for</Text>
          <TouchableOpacity
            style={[
              styles.durationField,
              {
                borderColor: U.border,
                backgroundColor: U.surface,
              },
            ]}
            onPress={() => !busy && setDurationPickerOpen(true)}
            disabled={busy}
            activeOpacity={0.88}
            accessibilityRole="button"
            accessibilityLabel="Visible for"
            accessibilityHint="Opens list of duration options"
          >
            <Text
              style={[
                styles.durationFieldText,
                { color: durationHours === null ? 'rgba(255, 255, 255, 0.42)' : U.text },
                durationHours !== null && streamsNeonBodyGlow,
              ]}
            >
              {durationLabel}
            </Text>
            <Ionicons name="chevron-down" size={20} color={U.textMuted} />
          </TouchableOpacity>

          <Modal
            visible={durationPickerOpen}
            animationType="fade"
            transparent
            onRequestClose={() => setDurationPickerOpen(false)}
          >
            <Pressable style={styles.pickerBackdrop} onPress={() => setDurationPickerOpen(false)}>
              <Pressable
                style={[styles.pickerSheet, { borderColor: U.borderSoft, backgroundColor: U.chromeFallback }]}
                onPress={(e) => e.stopPropagation()}
              >
                <Text style={[styles.pickerTitle, { color: U.textDim }, streamsNeonLabelGlow]}>
                  Visible for
                </Text>
                {DURATIONS.map((d, i) => (
                  <TouchableOpacity
                    key={d.hours}
                    style={[
                      styles.pickerRow,
                      i < DURATIONS.length - 1 && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: U.borderSoft },
                      durationHours === d.hours && { backgroundColor: U.accentFill },
                    ]}
                    onPress={() => {
                      setDurationHours(d.hours);
                      setDurationPickerOpen(false);
                    }}
                    activeOpacity={0.85}
                  >
                    <Text
                      style={[
                        styles.pickerRowText,
                        { color: durationHours === d.hours ? U.textTitle : U.text },
                        durationHours === d.hours ? streamsNeonTitleGlow : streamsNeonBodyGlow,
                      ]}
                    >
                      {d.label}
                    </Text>
                    {durationHours === d.hours ? (
                      <Ionicons name="checkmark" size={20} color={U.accent} />
                    ) : null}
                  </TouchableOpacity>
                ))}
              </Pressable>
            </Pressable>
          </Modal>

          <View style={[styles.publishShell, streamsNeonHaloStrong]} pointerEvents="box-none">
            <Pressable
              style={({ pressed }) => [
                styles.publishBtn,
                { backgroundColor: U.publishBg, borderColor: U.accent },
                (busy || !canPublish) && styles.publishBtnDisabled,
                pressed && canPublish && !busy && styles.publishBtnPressed,
              ]}
              disabled={busy || !canPublish}
              onPress={() => {
                if (busy || !canPublish) return;
                if (!isPickedDuration(durationHours)) return;
                void publish();
              }}
              accessibilityRole="button"
              accessibilityLabel="Publish stream"
              accessibilityState={{ disabled: busy || !canPublish }}
            >
              {busy ? (
                <ActivityIndicator color={U.publishFg} />
              ) : (
                <Text style={[styles.publishText, { color: U.publishFg }, streamsNeonLabelGlow]}>
                  Publish
                </Text>
              )}
            </Pressable>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  stickyHeader: {
    zIndex: 4,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  scroll: {
    paddingHorizontal: Theme.spacing.lg + 4,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginBottom: 28,
  },
  titleBlock: {
    flex: 1,
    alignItems: 'center',
    marginHorizontal: 8,
    paddingTop: 2,
  },
  createLabel: {
    fontWeight: '600',
    letterSpacing: 2.4,
    textTransform: 'uppercase',
    marginBottom: 4,
  },
  title: {
    fontSize: 22,
    fontWeight: '400',
    letterSpacing: 0.5,
  },
  topRowSpacer: {
    width: 46,
    height: 46,
  },
  hintLine: {
    marginBottom: 22,
    textAlign: 'center',
    lineHeight: 24,
    letterSpacing: 0.2,
  },
  mediaBoxWrap: {
    width: '100%',
    alignItems: 'center',
    marginBottom: 28,
  },
  mediaBoxShell: {
    position: 'relative',
    width: '90%',
    maxWidth: 300,
    aspectRatio: 9 / 16,
    maxHeight: 400,
    borderRadius: 20,
    overflow: 'visible',
  },
  mediaBox: {
    flex: 1,
    width: '100%',
    minHeight: 1,
    borderRadius: 20,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
  },
  mediaBoxInner: {
    flex: 1,
    width: '100%',
    minHeight: 1,
  },
  mediaPlaceholder: {
    flex: 1,
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 28,
    gap: 8,
  },
  mediaIconRing: {
    width: 64,
    height: 64,
    borderRadius: 32,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  mediaPlaceholderTitle: {
    fontSize: 17,
    fontWeight: '500',
    letterSpacing: 0.4,
  },
  mediaPlaceholderText: {
    fontSize: 14,
    textAlign: 'center',
    letterSpacing: 0.15,
  },
  previewThumbWrap: {
    flex: 1,
    width: '100%',
    minHeight: 1,
    position: 'relative',
    overflow: 'hidden',
  },
  previewVideoFill: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
  },
  previewImageThumbOverlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    zIndex: 1,
  },
  previewThumbSpinnerOverlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    zIndex: 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.22)',
  },
  videoThumbBadge: {
    position: 'absolute',
    bottom: 10,
    right: 10,
    zIndex: 3,
    backgroundColor: 'rgba(0, 0, 0, 0.52)',
    borderRadius: 20,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  previewImage: {
    width: '100%',
    height: '100%',
  },
  previewWithHintWrap: {
    flex: 1,
    width: '100%',
    minHeight: 1,
    position: 'relative',
  },
  mediaLongPressHint: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
    alignItems: 'center',
    zIndex: 4,
  },
  mediaLongPressHintText: {
    fontSize: 12,
    fontWeight: '500',
    letterSpacing: 0.35,
    textAlign: 'center',
    color: '#8F93A0',
    opacity: 0.65,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 10,
    overflow: 'hidden',
    backgroundColor: 'rgba(0, 0, 0, 0.22)',
  },
  label: {
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 2,
    textTransform: 'uppercase',
    marginBottom: 10,
  },
  input: {
    minHeight: 96,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 16,
    paddingVertical: 14,
    fontSize: 15,
    lineHeight: 22,
    textAlignVertical: 'top',
  },
  count: {
    alignSelf: 'flex-end',
    fontSize: 11,
    marginTop: 8,
    marginBottom: 24,
    letterSpacing: 0.5,
  },
  fullscreenRoot: {
    position: 'relative',
    backgroundColor: '#000000',
    overflow: 'hidden',
  },
  fullscreenCloseBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 20,
  },
  fullscreenClosePillTouch: {
    borderRadius: 999,
    overflow: 'hidden',
  },
  fullscreenClosePillInner: {
    paddingHorizontal: 22,
    paddingVertical: 12,
    borderRadius: 999,
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.25)',
  },
  fullscreenClosePillText: {
    fontSize: 14,
    fontWeight: '500',
    letterSpacing: 0.8,
    color: '#FFFFFF',
  },
  fullscreenVideoStage: {
    backgroundColor: '#000000',
    position: 'relative',
    overflow: 'hidden',
  },
  fullscreenThumbCover: {
    position: 'absolute',
    left: 0,
    top: 0,
    zIndex: 3,
  },
  fullscreenPlayOverlay: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.28)',
    zIndex: 4,
  },
  fullscreenPlayDisabled: {
    opacity: 0.5,
  },
  fullscreenPrepareOverlay: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.35)',
    zIndex: 5,
  },
  fullscreenPlayCircle: {
    width: 88,
    height: 88,
    borderRadius: 44,
    backgroundColor: 'rgba(255, 255, 255, 0.22)',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.35)',
  },
  fullscreenPauseFab: {
    position: 'absolute',
    bottom: 36,
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 4,
  },
  fullscreenPauseInner: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.25)',
  },
  durationField: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    marginBottom: 32,
  },
  durationFieldText: {
    fontSize: 16,
    fontWeight: '500',
    letterSpacing: 0.3,
  },
  pickerBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
    justifyContent: 'center',
    paddingHorizontal: 28,
  },
  pickerSheet: {
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    paddingBottom: 8,
  },
  pickerTitle: {
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 2,
    textTransform: 'uppercase',
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 8,
  },
  pickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 14,
    paddingHorizontal: 16,
  },
  pickerRowText: {
    fontSize: 16,
    fontWeight: '500',
    letterSpacing: 0.3,
  },
  publishShell: {
    alignSelf: 'stretch',
    borderRadius: 999,
  },
  publishBtn: {
    paddingVertical: 17,
    borderRadius: 999,
    alignItems: 'center',
    borderWidth: StyleSheet.hairlineWidth,
  },
  publishBtnDisabled: {
    opacity: 0.45,
  },
  publishBtnPressed: {
    opacity: 0.92,
  },
  publishText: {
    fontSize: 15,
    fontWeight: '600',
    letterSpacing: 1,
  },
});
