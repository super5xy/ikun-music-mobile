// Patch TrackPlayer so lyricInfo is written through its existing MediaSession.
const fs = require('node:fs/promises')
const path = require('node:path')

const rootPath = path.join(__dirname, './')
const trackPlayerPath = path.join(rootPath, 'node_modules/react-native-track-player/android/src/main/java/com/guichaguri/trackplayer')

const patches = [
  {
    filePath: path.join(trackPlayerPath, 'module/MusicModule.java'),
    marker: 'updateNowPlayingLyricInfo',
    find: '    @ReactMethod\n    public void removeUpcomingTracks',
    insert: `    @ReactMethod
    public void updateNowPlayingLyricInfo(String lyricInfo, int generation, final Promise callback) {
      waitForConnection(() -> callback.resolve(binder.updateNowPlayingLyricInfo(lyricInfo, generation)));
    }

`,
  },
  {
    filePath: path.join(trackPlayerPath, 'service/MusicBinder.java'),
    marker: 'updateNowPlayingLyricInfo',
    find: '    public int getRatingType() {',
    insert: `    public boolean updateNowPlayingLyricInfo(String lyricInfo, long generation) {
        MetadataManager metadata = manager.getMetadata();
        boolean updated = metadata.updateNowPlayingLyricInfo(getPlayback(), lyricInfo, generation);
        if (updated) metadata.setActive(true);
        return updated;
    }

`,
  },
  {
    filePath: path.join(trackPlayerPath, 'service/metadata/MetadataManager.java'),
    marker: 'updateNowPlayingLyricInfo',
    find: '    private MediaMetadataCompat.Builder prevMetadata = null;',
    insert: '    private long lyricGeneration = -1;',
    extra: {
      find: '    private void updatePlaybackState(ExoPlayback playback) {',
      insert: `    public boolean updateNowPlayingLyricInfo(ExoPlayback playback, String lyricInfo, long generation) {
      if (lyricInfo == null || lyricInfo.isEmpty() || generation < lyricGeneration) return false;

      MediaMetadataCompat current = session.getController().getMetadata();
      MediaMetadataCompat.Builder metadata = current == null
        ? (prevMetadata == null ? new MediaMetadataCompat.Builder() : prevMetadata)
        : new MediaMetadataCompat.Builder(current);
      metadata.putString("lyricInfo", lyricInfo);
      prevMetadata = metadata;
      lyricGeneration = generation;
      session.setMetadata(metadata.build());
      updatePlaybackState(playback);
      updateNotification();
      return true;
    }

`,
    },
  },
  {
    filePath: path.join(trackPlayerPath, 'service/metadata/MetadataManager.java'),
    marker: 'preserveLyricInfoInTitles',
    find: '      metadata.putLong(METADATA_KEY_DURATION, duration);',
    insert: `      // preserveLyricInfoInTitles
      MediaMetadataCompat current = session.getController().getMetadata();
      if (current != null && current.containsKey("lyricInfo")) {
        metadata.putString("lyricInfo", current.getString("lyricInfo"));
      }
`,
  },
  {
    filePath: path.join(trackPlayerPath, 'service/metadata/MetadataManager.java'),
    marker: 'preserveLyricInfoInMetadata',
    find: '        MediaMetadataCompat.Builder metadata = track.toMediaMetadata();',
    replaceWith: `        MediaMetadataCompat.Builder metadata = track.toMediaMetadata();
        // preserveLyricInfoInMetadata
        MediaMetadataCompat current = session.getController().getMetadata();
        if (current != null && current.containsKey("lyricInfo")) {
          String lyricInfo = current.getString("lyricInfo");
          try {
            org.json.JSONObject payload = new org.json.JSONObject(lyricInfo);
            String songName = payload.optString("songName", "");
            String title = track.title == null ? "" : track.title;
            String artist = track.artist == null ? "" : track.artist;
            if (!songName.isEmpty() && (title.equals(songName) || artist.contains(songName))) {
              metadata.putString("lyricInfo", lyricInfo);
            }
          } catch (Exception ignored) {
            // Ignore malformed custom metadata and keep normal playback metadata.
          }
        }`,
  },
]

;(async () => {
  for (const patch of patches) {
    const relativePath = patch.filePath.replace(rootPath, '')
    try {
      let source = (await fs.readFile(patch.filePath, 'utf8')).replace(/\r\n/g, '\n')
      if (source.includes(patch.marker)) {
        console.log(`Patch already applied: ${relativePath}`)
        continue
      }
      if (!source.includes(patch.find)) throw new Error('target source block not found')
      source = patch.replaceWith
        ? source.replace(patch.find, patch.replaceWith)
        : source.replace(patch.find, patch.insert + '\n' + patch.find)
      if (patch.extra) {
        if (!source.includes(patch.extra.find)) throw new Error('secondary source block not found')
        source = source.replace(patch.extra.find, patch.extra.insert + '\n' + patch.extra.find)
      }
      await fs.writeFile(patch.filePath, source)
      console.log(`Patched ${relativePath}`)
    } catch (err) {
      console.error(`Patch ${relativePath} failed: ${err.message}`)
      process.exitCode = 1
    }
  }
  console.log('\nDependencies patch finished.\n')
})()
