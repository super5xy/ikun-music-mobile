import { NativeModules, Platform } from 'react-native'

const nativeModule = NativeModules.TrackPlayerModule as
  | {
      updateNowPlayingLyricInfo: (payload: string, generation: number) => Promise<boolean>
    }
  | undefined

// The method is added by dependencies-patch.js during npm install. Keeping
// this call on TrackPlayerModule guarantees that both updates use one session.

export const publishColorOSLyric = async (payload: unknown, generation: number) => {
  if (Platform.OS !== 'android') return false
  if (!nativeModule?.updateNowPlayingLyricInfo) {
    console.warn('TrackPlayer lyric metadata patch is unavailable; run npm install again')
    return false
  }

  try {
    return await nativeModule.updateNowPlayingLyricInfo(JSON.stringify(payload), generation)
  } catch (error) {
    console.warn('Failed to publish ColorOS lyric metadata', error)
    return false
  }
}
