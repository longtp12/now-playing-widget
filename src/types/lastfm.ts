/** A single image object from Last.fm's image array */
export interface LastFmImage {
  '#text': string;
  size: 'small' | 'medium' | 'large' | 'extralarge' | 'mega' | '';
}

/** A single track entry from the recenttracks response */
export interface LastFmTrack {
  artist: { '#text': string; mbid: string };
  name: string;
  album: { '#text': string; mbid: string };
  image: LastFmImage[];
  mbid: string;
  url: string;
  streamable: string;
  /** Only present on scrobbled (past) tracks — missing on the now-playing entry */
  date?: { uts: string; '#text': string };
  /**
   * Only present on the most recent track while it is actively being scrobbled.
   * Absence means playback has stopped or the user is between tracks.
   */
  '@attr'?: { nowplaying: 'true' };
}

export interface LastFmRecentTracksAttr {
  user: string;
  totalPages: string;
  page: string;
  perPage: string;
  total: string;
}

/** Successful JSON response from user.getrecenttracks */
export interface LastFmRecentTracksResponse {
  recenttracks: {
    /**
     * With limit=1 this can be a single object instead of an array —
     * always normalise via normaliseTracks() before accessing.
     */
    track: LastFmTrack | LastFmTrack[];
    '@attr': LastFmRecentTracksAttr;
  };
}

/** Error JSON response from Last.fm (error codes 1–29) */
export interface LastFmErrorResponse {
  error: number;
  message: string;
}
