import playerState from '@/store/player/state'
import { publishColorOSLyric as publishNativeColorOSLyric } from '@/utils/nativeModules/colorOSLyric'

let currentTrackKey = ''
let sessionGeneration = 0
let publishSequence = 0

const hasTimedLyric = (lyric?: string | null) =>
  typeof lyric === 'string' && /(?:\[|<)\d{1,3}(?::\d{1,3}){1,2}(?:\.\d{1,3})?(?:\]|>)/.test(lyric)

const getTrackKey = () => {
  const { id, name, singer } = playerState.musicInfo
  return `${id ?? ''}|${name}|${singer}`
}

const getGeneration = () => {
  const trackKey = getTrackKey()
  if (trackKey !== currentTrackKey) {
    currentTrackKey = trackKey
    sessionGeneration += 1
  }
  return sessionGeneration
}

/** Publish the current song's complete lyric payload on TrackPlayer's MediaSession. */
export const publishCurrentColorOSLyric = async () => {
  const { id, name, singer, album, lrc, tlrc, rawlrc } = playerState.musicInfo
  if (!id) return false

  const generation = getGeneration()
  const sequence = ++publishSequence
  const duration = playerState.progress.maxPlayTime
  const lyric = lrc ?? ''
  const translationLyric = hasTimedLyric(tlrc) ? tlrc : undefined
  const rawLyric = hasTimedLyric(rawlrc) ? rawlrc : undefined

  const payload = {
    songName: name,
    artist: singer,
    album,
    songId: id,
    lyricType: 0,
    lyric,
    ...(rawLyric ? { rawLyric } : {}),
    ...(translationLyric ? { translationLyric } : {}),
    provider: 'com.ikunshare.music.mobile',
    source: 'ikun-music-mobile',
    trackKey: `${getTrackKey()}|${duration || ''}`,
    sessionGeneration: generation,
    noLyric: !hasTimedLyric(lyric),
  }
  const serializedPayload = JSON.stringify(payload)
  const published = await publishNativeColorOSLyric(payload, generation)
  if (sequence !== publishSequence) return false
  return published
}
