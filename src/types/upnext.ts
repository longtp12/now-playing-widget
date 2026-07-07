export interface UpNextState {
  title: string | null;
  artist: string | null;
  artUrl: string | null;
}

export interface ItunesTrack {
  trackId: number;
  trackName: string;
  artistName: string;
  artworkUrl100: string;
}

export interface ItunesSearchResponse {
  resultCount: number;
  results: ItunesTrack[];
}
