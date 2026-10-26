import { NativeModules, Platform } from 'react-native'

const nativeModule = NativeModules.ColorOSLyricModule as
  | {
      publish: (payload: string, generation: number) => Promise<boolean>
    }
  | undefined

export const publishColorOSLyric = async (payload: unknown, generation: number) => {
  if (Platform.OS !== 'android' || !nativeModule) return false

  try {
    return await nativeModule.publish(JSON.stringify(payload), generation)
  } catch (error) {
    console.warn('Failed to publish ColorOS lyric metadata', error)
    return false
  }
}
