export interface UpNextState {
  title: string | null;
  artist: string | null;
  artUrl: string | null;
}

export interface SetlistSong {
  /** Stable UUID assigned at add-time. */
  id: string;
  title: string;
  artist: string;
  album: string;
  artUrl: string | null;
}

export interface ItunesTrack {
  trackId: number;
  trackName: string;
  artistName: string;
  collectionName: string;
  artworkUrl100: string;
}

export interface ItunesSearchResponse {
  resultCount: number;
  results: ItunesTrack[];
}
