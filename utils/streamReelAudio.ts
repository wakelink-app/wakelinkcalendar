import { Audio, InterruptionModeAndroid, InterruptionModeIOS } from 'expo-av';

/** Shared reel playback ducking / silent-switch behavior for **video** and **photo + ambient**. */
export async function ensureReelAudioMode(): Promise<void> {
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
    /* still try playback */
  }
}
