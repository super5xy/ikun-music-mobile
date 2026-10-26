import playerState from '@/store/player/state'
import { publishColorOSLyric as publishNativeColorOSLyric } from '@/utils/nativeModules/colorOSLyric'

let currentTrackKey = ''
let sessionGeneration = 0
let publishSequence = 0

const hasTimedLyric = (lyric?: string | null) =>
  typeof lyric === 'string' && /(?:\[|<)\d{1,3}(?::\d{1,3}){1,2}(?:\.\d{1,3})?(?:\]|>)/.test(lyric)

const hasWordTimedLyric = (lyric?: string | null) =>
  typeof lyric === 'string' && /<\d{1,3}(?::\d{1,3}){1,2}(?:\.\d{1,3})?>/.test(lyric)

// ColorOS' official parser requires two-digit seconds. Providers sometimes
// return LRC such as [0:3.2] or [01:02:03], so normalize every timed tag
// before putting the payload on the MediaSession.
const timedTagRxp = /([\[<])(\d{1,3}(?::\d{1,3}){1,2}(?:[.:]\d{1,3})?)([\]>])/g
const normalizeTimedLyric = (lyric?: string | null) => {
  if (!lyric) return ''
  return lyric.replace(timedTagRxp, (_, open: string, value: string, close: string) => {
    const parts = value.split(':')
    const secondsPart = parts.pop() ?? '0'
    const secondsParts = secondsPart.split(/[.:]/)
    const seconds = Number.parseInt(secondsParts[0] || '0', 10)
    const milliseconds = (secondsParts[1] || '0').padEnd(3, '0').slice(0, 3)
    const minutes = Number.parseInt(parts.pop() || '0', 10) + Number.parseInt(parts.pop() || '0', 10) * 60
    return `${open}${minutes.toString().padStart(2, '0')}:${seconds
      .toString()
      .padStart(2, '0')}.${milliseconds}${close}`
  })
}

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
  const normalizedLyric = normalizeTimedLyric(lrc)
  const normalizedTranslation = normalizeTimedLyric(tlrc)
  const normalizedRaw = normalizeTimedLyric(rawlrc)
  const translationLyric = hasTimedLyric(normalizedTranslation)
    ? normalizedTranslation
    : undefined
  const rawLyric = hasWordTimedLyric(normalizedRaw) ? normalizedRaw : undefined
  const lyric = hasTimedLyric(normalizedLyric)
    ? normalizedLyric
    : hasTimedLyric(normalizedRaw)
      ? normalizedRaw
      : ''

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
  const published = await publishNativeColorOSLyric(payload, generation)
  if (sequence !== publishSequence) return false
  return published
}
