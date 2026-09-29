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

/** A single track entry from track.getsimilar */
export interface LastFmSimilarTrack {
  name: string;
  artist: { name: string; mbid?: string; url?: string };
  /** Relevance score as a numeric string, e.g. "0.812" — parse with parseFloat. */
  match: string;
  url?: string;
  mbid?: string;
}

/** Successful JSON response from track.getsimilar */
export interface LastFmSimilarTracksResponse {
  similartracks: {
    /** Absent (missing key) when there is no similar-track data for the given track. */
    track?: LastFmSimilarTrack | LastFmSimilarTrack[];
    '@attr': { artist: string; track: string };
  };
}

/** A single track entry from artist.gettoptracks */
export interface LastFmTopTrack {
  name: string;
  artist: { name: string; mbid?: string; url?: string };
  /** Play count as a numeric string. */
  playcount?: string;
  url?: string;
  mbid?: string;
  '@attr'?: { rank: string };
}

/** Successful JSON response from artist.gettoptracks */
export interface LastFmTopTracksResponse {
  toptracks: {
    /** Absent (missing key) when the artist has no track data. */
    track?: LastFmTopTrack | LastFmTopTrack[];
    '@attr': { artist: string };
  };
}
