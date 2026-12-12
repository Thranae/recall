import React, { useEffect, useState } from 'react';

interface LiquidLensOptions {
  width: number;
  height: number;
  bezelPx: number;
  cornerRadius: number;
  domeStrength?: number;
  ior?: number;
  maxIncidentDeg?: number;
}

/**
 * Generates an iOS 26 Liquid Glass SVG displacement map using Snell's Law refraction
 * over a smooth convex squircle bezel edge (monotonic, non-folding rim bend + subtle center lens).
 */
function buildIosSnellLensMap({
  width,
  height,
  bezelPx,
  cornerRadius,
  domeStrength = 0.03,
  ior = 1.52,
  maxIncidentDeg = 58,
}: LiquidLensOptions): string {
  if (typeof document === 'undefined') return '';
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  const img = ctx.createImageData(width, height);
  const data = img.data;

  const halfW = width / 2;
  const halfH = height / 2;
  const maxTheta1 = (maxIncidentDeg * Math.PI) / 180;
  const maxSnell = Math.tan(maxTheta1 - Math.asin(Math.sin(maxTheta1) / ior)) || 1;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const px = x + 0.5 - halfW;
      const py = y + 0.5 - halfH;

      const qx = Math.abs(px) - (halfW - cornerRadius);
      const qy = Math.abs(py) - (halfH - cornerRadius);

      const outX = Math.max(qx, 0);
      const outY = Math.max(qy, 0);
      const outsideDist = Math.hypot(outX, outY);
      const insideDist = Math.min(Math.max(qx, qy), 0);
      const sdf = outsideDist + insideDist - cornerRadius;

      // Whisper-subtle convex liquid pillow across the center plateau
      let vx = -(px / halfW) * domeStrength;
      let vy = -(py / halfH) * domeStrength;

      if (sdf <= 0) {
        const distFromEdge = -sdf;
        if (distFromEdge < bezelPx) {
          const t = distFromEdge / bezelPx; // 0 at outer rim -> 1 at inner bezel edge
          const u = 1 - t;

          // Smooth C2 squircle-matched incident angle avoiding ray-crossing fold artifacts
          const theta1 = maxTheta1 * Math.pow(u, 1.35);
          const theta2 = Math.asin(Math.sin(theta1) / ior);
          const snellMag = Math.tan(theta1 - theta2) / maxSnell;

          // Outward unit normal along the rounded-rect SDF
          let nx = 0;
          let ny = 0;
          if (qx > 0 && qy > 0) {
            const len = Math.hypot(qx, qy) || 1;
            nx = (Math.sign(px) * qx) / len;
            ny = (Math.sign(py) * qy) / len;
          } else if (qx > qy) {
            nx = Math.sign(px);
          } else {
            ny = Math.sign(py);
          }

          // Refracted light inside glass bends inward (-nx, -ny)
          vx -= nx * snellMag * (1 - domeStrength);
          vy -= ny * snellMag * (1 - domeStrength);
        }
      }

      const idx = (y * width + x) * 4;
      data[idx] = Math.max(0, Math.min(255, Math.round(128 + vx * 127)));
      data[idx + 1] = Math.max(0, Math.min(255, Math.round(128 + vy * 127)));
      data[idx + 2] = 128;
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  return canvas.toDataURL('image/png');
}

export const LiquidGlassFilters: React.FC = () => {
  const [maps, setMaps] = useState<{
    bar: string;
    pill: string;
    orb: string;
    card: string;
  } | null>(null);

  useEffect(() => {
    const ua = navigator.userAgent || '';
    const isAppleWebKit =
      (/iPad|iPhone|iPod|Macintosh/.test(ua) && /AppleWebKit/.test(ua) && !/Chrome|Edg|CriOS/.test(ua)) ||
      (navigator.vendor || '').includes('Apple');
    const isFirefox = /Firefox/i.test(ua);

    if (!isAppleWebKit && !isFirefox) {
      document.documentElement.classList.add('liquid-refract-enabled');
    }

    const bar = buildIosSnellLensMap({
      width: 360,
      height: 60,
      bezelPx: 18,
      cornerRadius: 30,
      domeStrength: 0.03,
    });
    const pill = buildIosSnellLensMap({
      width: 150,
      height: 40,
      bezelPx: 11,
      cornerRadius: 20,
      domeStrength: 0.03,
    });
    const orb = buildIosSnellLensMap({
      width: 120,
      height: 120,
      bezelPx: 20,
      cornerRadius: 60,
      domeStrength: 0.05,
    });
    const card = buildIosSnellLensMap({
      width: 220,
      height: 220,
      bezelPx: 18,
      cornerRadius: 26,
      domeStrength: 0.02,
    });

    if (bar && pill && orb && card) {
      setMaps({ bar, pill, orb, card });
    }

    return () => {
      document.documentElement.classList.remove('liquid-refract-enabled');
    };
  }, []);

  if (!maps) return null;

  return (
    <svg
      aria-hidden="true"
      width="0"
      height="0"
      className="pointer-events-none fixed -top-[9999px] -left-[9999px] opacity-0"
      colorInterpolationFilters="sRGB"
    >
      <defs>
        {/* Pixel-exact 1:1 sRGB Snell's Law Liquid Glass filters (zero frost blur) */}
        <filter id="ios-liquid-glass-bar" x="0%" y="0%" width="100%" height="100%" colorInterpolationFilters="sRGB">
          <feImage href={maps.bar} x="0%" y="0%" width="100%" height="100%" preserveAspectRatio="none" result="barMap" />
          <feDisplacementMap in="SourceGraphic" in2="barMap" scale="21" xChannelSelector="R" yChannelSelector="G" />
        </filter>

        <filter id="ios-liquid-glass-pill" x="0%" y="0%" width="100%" height="100%" colorInterpolationFilters="sRGB">
          <feImage href={maps.pill} x="0%" y="0%" width="100%" height="100%" preserveAspectRatio="none" result="pillMap" />
          <feDisplacementMap in="SourceGraphic" in2="pillMap" scale="13" xChannelSelector="R" yChannelSelector="G" />
        </filter>

        <filter id="ios-liquid-glass-orb" x="0%" y="0%" width="100%" height="100%" colorInterpolationFilters="sRGB">
          <feImage href={maps.orb} x="0%" y="0%" width="100%" height="100%" preserveAspectRatio="none" result="orbMap" />
          <feDisplacementMap in="SourceGraphic" in2="orbMap" scale="18" xChannelSelector="R" yChannelSelector="G" />
        </filter>

        <filter id="ios-liquid-glass-card" x="0%" y="0%" width="100%" height="100%" colorInterpolationFilters="sRGB">
          <feImage href={maps.card} x="0%" y="0%" width="100%" height="100%" preserveAspectRatio="none" result="cardMap" />
          <feDisplacementMap in="SourceGraphic" in2="cardMap" scale="18" xChannelSelector="R" yChannelSelector="G" />
        </filter>
      </defs>
    </svg>
  );
};
