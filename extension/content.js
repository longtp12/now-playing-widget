// Content script for youtube.com and music.youtube.com.
// Reads the player, builds a snapshot of what is playing and hands it to
// background.js, which writes it to Supabase. Writes are sparse: on track
// change, play / pause / seek / rate change, and a heartbeat while playing.
// The widget interpolates the position between writes.

(() => {
  const IS_MUSIC = location.hostname === 'music.youtube.com';
  const SOURCE = IS_MUSIC ? 'ytmusic' : 'youtube';
  const HEARTBEAT_MS = 15_000;
  const POLL_MS = 1_000;
  const EVENT_DEBOUNCE_MS = 250;

  /** @type {Snapshot|null} */
  let lastSent = null;
  let lastSentAt = 0;
  let lastSentKey = '';
  let isPublisher = false;
  let debounceTimer = 0;
  let pollTimer = 0;
  // Mirrors the popup's "Go live" toggle. While off nothing is sent (and lastSent* stay
  // untouched, so the current track is published as soon as it flips on).
  let live = false;

  /**
   * @typedef {{ videoId: string|null, title: string, artist: string, album: string,
   *   artworkUrl: string|null, source: 'youtube'|'ytmusic', status: 'playing'|'paused'|'offline',
   *   positionMs: number|null, durationMs: number|null, playbackRate: number }} Snapshot
   */

  // ── Metadata ────────────────────────────────────────────────────────────────

  const text = (el) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

  /** Largest artwork entry from a MediaMetadata.artwork array. */
  function pickArtwork(artwork) {
    if (!artwork?.length) return null;
    let best = artwork[0];
    let bestArea = 0;
    for (const a of artwork) {
      const [w, h] = (a.sizes ?? '').split('x').map(Number);
      const area = (w || 0) * (h || 0);
      if (area >= bestArea) {
        best = a;
        bestArea = area;
      }
    }
    return best.src || null;
  }

  /** lh3.googleusercontent.com art ends in =w60-h60 style params; ask for 600px. */
  function upgradeGoogleArt(url) {
    return url.replace(/=w\d+-h\d+[^/]*$/, '=w600-h600-l90-rj');
  }

  const isVideoThumb = (url) => /\/vi(_webp)?\//.test(url);

  function readYouTubeDom() {
    return {
      title: text(
        document.querySelector('ytd-watch-metadata h1') ??
          document.querySelector('h1.title yt-formatted-string'),
      ),
      artist: text(
        document.querySelector('ytd-watch-metadata #owner ytd-channel-name a') ??
          document.querySelector('#owner #channel-name a'),
      ),
      album: '',
      art: null,
    };
  }

  function readMusicDom() {
    const bar = document.querySelector('ytmusic-player-bar');
    if (!bar) return { title: '', artist: '', album: '', art: null };
    // Byline reads "Artist • Album • Year" (video results omit the album)
    const [artist = '', album = ''] = text(bar.querySelector('.byline'))
      .split(' • ')
      .map((s) => s.trim());
    return {
      title: text(bar.querySelector('.title')),
      artist,
      // Video results put "1.8B views" / "19M likes" where the album would be
      album: /\b(views?|likes?|plays?)\b/i.test(album) ? '' : album,
      art: bar.querySelector('img.image')?.src ?? null,
    };
  }

  // "(Official Video)", "[Lyrics]", "【Official MV】" (CJK uploads) and a bare trailing "Official Music Video"
  const NOISE =
    /\s*[([【]\s*(?:official\s+)?(?:music\s+)?(?:video|audio|lyric\s+video|lyrics?|visuali[sz]er|mv|m\/v|hd|4k)\b[^)\]】]*[)\]】]/gi;
  const TRAILING_NOISE = /\s+(?:official\s+)?(?:music\s+)?(?:video|mv)\s*$/i;

  /** Turn a raw video title + channel into a best-effort { title, artist }. */
  function cleanYouTube(title, channel) {
    const isTopic = /\s-\sTopic$/i.test(channel);
    let artist = channel.replace(/\s-\sTopic$/i, '').trim();
    let clean = title.replace(NOISE, '').replace(TRAILING_NOISE, '').trim();
    if (!isTopic) {
      // "Artist - Title" is the common upload format for music videos
      const m = clean.match(/^(.+?)\s[-–—]\s(.+)$/);
      if (m) {
        artist = m[1].trim();
        clean = m[2].trim();
      }
    }
    return { title: clean || title, artist };
  }

  function readMeta(videoId) {
    const ms = navigator.mediaSession?.metadata;
    const dom = IS_MUSIC ? readMusicDom() : readYouTubeDom();

    let title = ms?.title || dom.title;
    let artist = ms?.artist || dom.artist;
    let album = ms?.album || dom.album;
    let art = pickArtwork(ms?.artwork) ?? dom.art;

    if (!IS_MUSIC) ({ title, artist } = cleanYouTube(title, artist));
    // 16:9 video thumbnails look best from mqdefault (hqdefault has letterbox bars,
    // which show up when the disc crops to a square). Real album art passes through.
    if ((!art || isVideoThumb(art)) && videoId) {
      art = `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`;
    } else if (art && IS_MUSIC) {
      art = upgradeGoogleArt(art);
    }

    return { title, artist, album, art };
  }

  // ── Snapshot ────────────────────────────────────────────────────────────────

  function getVideo() {
    return document.querySelector('video.html5-main-video') ?? document.querySelector('video');
  }

  const adShowing = () => !!document.querySelector('.html5-video-player.ad-showing');

  /** @returns {Snapshot|null} null when nothing watchable is on the page */
  function snapshot() {
    // Home, search, Shorts etc. aren't a now-playing track. YT Music keeps its
    // player bar on every page, so only the watch-page check applies to youtube.com.
    if (!IS_MUSIC && !location.pathname.startsWith('/watch')) return null;
    const video = getVideo();
    if (!video || !video.currentSrc) return null;

    const videoId = new URLSearchParams(location.search).get('v');
    const { title, artist, album, art } = readMeta(videoId);
    if (!title) return null;

    return {
      videoId,
      title,
      artist,
      album,
      artworkUrl: art,
      source: SOURCE,
      status: video.paused || video.ended ? 'paused' : 'playing',
      positionMs: Math.round(video.currentTime * 1000),
      // Live streams report Infinity; NaN before metadata has loaded
      durationMs:
        Number.isFinite(video.duration) && video.duration > 0
          ? Math.round(video.duration * 1000)
          : null,
      playbackRate: video.playbackRate || 1,
    };
  }

  // Everything that should trigger a write when it changes. Position is excluded
  // on purpose: seeks are caught by the `seeked` event instead.
  const keyOf = (s) =>
    [s.videoId, s.title, s.artist, s.status, s.durationMs, s.playbackRate].join('|');

  // ── Publishing ──────────────────────────────────────────────────────────────

  function send(s) {
    if (!live) return;
    try {
      chrome.runtime.sendMessage({ type: 'snapshot', snapshot: s }).catch(() => {});
    } catch {
      // Extension was reloaded or removed: this content script is orphaned.
      stop();
      return;
    }
    lastSent = s;
    lastSentAt = Date.now();
    lastSentKey = keyOf(s);
    isPublisher = s.status !== 'offline';
  }

  /** Position the last-sent snapshot has reached by now, assuming it kept playing. */
  function estimatedPosition(s) {
    if (s.positionMs == null || s.status !== 'playing') return s.positionMs;
    return s.positionMs + (Date.now() - lastSentAt) * s.playbackRate;
  }

  function sendOffline() {
    if (!isPublisher || !lastSent) return;
    send({ ...lastSent, status: 'offline', positionMs: estimatedPosition(lastSent) });
  }

  /**
   * @param {boolean} force write even if nothing but the position changed
   * @param {boolean} adopt publish even when paused and this tab hasn't published yet
   *   (used when going live, so a paused-but-visible track shows up immediately)
   */
  function tick(force, adopt = false) {
    if (adShowing()) {
      // Ad audio isn't the song: freeze the widget on the last known position.
      if (isPublisher && lastSent?.status === 'playing') {
        send({ ...lastSent, status: 'paused', positionMs: estimatedPosition(lastSent) });
      }
      return;
    }

    const s = snapshot();
    if (!s) {
      sendOffline();
      return;
    }
    // A tab that never played shouldn't overwrite whatever another tab published.
    if (!isPublisher && !adopt && s.status !== 'playing') return;

    const changed = keyOf(s) !== lastSentKey;
    const heartbeatDue = s.status === 'playing' && Date.now() - lastSentAt >= HEARTBEAT_MS;
    if (force || changed || heartbeatDue) send(s);
  }

  function onMediaEvent(e) {
    if (!(e.target instanceof HTMLVideoElement)) return;
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => tick(true), EVENT_DEBOUNCE_MS);
  }

  function onStorageChange(changes, area) {
    if (area !== 'local' || !changes.enabled) return;
    live = changes.enabled.newValue === true;
    if (live) {
      tick(true, document.visibilityState === 'visible');
    } else {
      // background.js clears the widget; forget that this tab was publishing
      isPublisher = false;
    }
  }

  // The popup asks the active tab what it sees, so "nothing happens" can be diagnosed.
  function onRuntimeMessage(message, _sender, respond) {
    if (message?.type !== 'debug') return false;
    const ad = adShowing();
    respond({
      live,
      isPublisher,
      ad,
      hasVideo: !!getVideo(),
      lastSentAt,
      snapshot: ad ? null : snapshot(),
    });
    return false;
  }

  function stop() {
    chrome.runtime.onMessage.removeListener(onRuntimeMessage);
    chrome.storage.onChanged.removeListener(onStorageChange);
    clearInterval(pollTimer);
    clearTimeout(debounceTimer);
    for (const type of MEDIA_EVENTS) document.removeEventListener(type, onMediaEvent, true);
    document.removeEventListener('yt-navigate-finish', onMediaEvent);
    window.removeEventListener('pagehide', sendOffline);
  }

  // Media events don't bubble, but capturing on document survives YouTube
  // swapping the <video> element.
  const MEDIA_EVENTS = [
    'play',
    'pause',
    'seeked',
    'ratechange',
    'durationchange',
    'loadedmetadata',
    'emptied',
    'ended',
  ];
  for (const type of MEDIA_EVENTS) document.addEventListener(type, onMediaEvent, true);
  // YouTube is a SPA: navigation between videos doesn't reload the page.
  document.addEventListener('yt-navigate-finish', onMediaEvent);
  window.addEventListener('pagehide', sendOffline);

  chrome.runtime.onMessage.addListener(onRuntimeMessage);
  chrome.storage.onChanged.addListener(onStorageChange);
  chrome.storage.local.get('enabled').then(({ enabled }) => {
    live = enabled === true;
    if (live) tick(true, document.visibilityState === 'visible');
  });

  // Catches track changes that fire no media event (YT Music autoplay reusing the
  // same <video>) and drives the heartbeat.
  pollTimer = setInterval(() => tick(false), POLL_MS);
})();
