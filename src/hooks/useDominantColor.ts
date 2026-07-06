import { useState, useEffect } from 'react';

export type RgbColor = [number, number, number];

/**
 * Extracts the most vibrant (highest saturation × brightness) pixel color from
 * an image URL by drawing it onto a tiny 16×16 canvas and scanning the pixels.
 *
 * Uses crossOrigin="anonymous" so Last.fm CDN images don't taint the canvas.
 * Falls back to null on CORS errors or when no image is provided.
 */
export function useDominantColor(imageUrl: string | null): RgbColor | null {
  const [color, setColor] = useState<RgbColor | null>(null);

  useEffect(() => {
    if (!imageUrl) {
      setColor(null);
      return;
    }

    let cancelled = false;
    const img = new Image();
    img.crossOrigin = 'anonymous';

    img.onload = () => {
      if (cancelled) return;
      try {
        const canvas = document.createElement('canvas');
        // Sample at very low resolution — good enough for dominant color, cheap to compute
        canvas.width = 16;
        canvas.height = 16;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        ctx.drawImage(img, 0, 0, 16, 16);
        const { data } = ctx.getImageData(0, 0, 16, 16);

        let bestScore = -1;
        let bestColor: RgbColor = [56, 136, 255]; // sensible blue fallback

        for (let i = 0; i < data.length; i += 4) {
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const a = data[i + 3];

          if (a < 128) continue; // ignore mostly-transparent pixels

          const max = Math.max(r, g, b);
          const min = Math.min(r, g, b);
          const saturation = max === 0 ? 0 : (max - min) / max;
          const brightness = max / 255;

          // Prefer pixels that are both saturated and reasonably bright
          const score = saturation * brightness;
          if (score > bestScore) {
            bestScore = score;
            bestColor = [r, g, b];
          }
        }

        setColor(bestColor);
      } catch {
        // Canvas tainted by CORS — fall back gracefully
        setColor(null);
      }
    };

    img.onerror = () => {
      if (!cancelled) setColor(null);
    };

    img.src = imageUrl;

    return () => {
      cancelled = true;
    };
  }, [imageUrl]);

  return color;
}
