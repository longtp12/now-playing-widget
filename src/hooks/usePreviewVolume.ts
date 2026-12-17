import { createContext, useCallback, useContext, useState } from 'react';

const KEY = 'ampero.previewVolume';

function load(): number {
  try {
    const raw = localStorage.getItem(KEY);
    const v = Number(raw);
    return raw !== null && Number.isFinite(v) ? Math.min(Math.max(v, 0), 1) : 0.8;
  } catch {
    return 0.8;
  }
}

/** The master volume of the song previews on /ampero, 0–1, remembered in this browser. */
export function usePreviewVolumeState(): [number, (volume: number) => void] {
  const [volume, setVolumeState] = useState(load);
  const setVolume = useCallback((v: number) => {
    const next = Math.min(Math.max(v, 0), 1);
    setVolumeState(next);
    try {
      localStorage.setItem(KEY, String(next));
    } catch {
      // Not remembered.
    }
  }, []);
  return [volume, setVolume];
}

export const PreviewVolumeContext = createContext(1);

/** The preview master volume set on the page (1 where there is none). */
export function usePreviewVolume(): number {
  return useContext(PreviewVolumeContext);
}
