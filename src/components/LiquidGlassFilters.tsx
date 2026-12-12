import React, { useEffect, useState } from 'react';

function buildLiquidLensMap(
  width: number,
  height: number,
  bezelWidthRatio: number,
  cornerRadiusRatio: number
): string {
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
  const radius = Math.min(halfW, halfH) * cornerRadiusRatio;
  const bezelPx = Math.min(halfW, halfH) * bezelWidthRatio;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const px = x + 0.5 - halfW;
      const py = y + 0.5 - halfH;

      const qx = Math.abs(px) - (halfW - radius);
      const qy = Math.abs(py) - (halfH - radius);

      const outX = Math.max(qx, 0);
      const outY = Math.max(qy, 0);
      const outsideDist = Math.hypot(outX, outY);
      const insideDist = Math.min(Math.max(qx, qy), 0);
      const sdf = outsideDist + insideDist - radius;

      // Subtle central convex magnification + strong curved liquid rim bending
      let nx = (px / halfW) * 0.14;
      let ny = (py / halfH) * 0.14;

      if (sdf <= 0 && sdf > -bezelPx) {
        const t = 1 - Math.abs(sdf) / bezelPx;
        // Steep liquid droplet meniscus curve near outer border
        const rimCurve = Math.pow(t, 1.35) * 0.92;

        let dirX = 0;
        let dirY = 0;
        if (qx > 0 && qy > 0) {
          const len = Math.hypot(qx, qy) || 1;
          dirX = (Math.sign(px) * qx) / len;
          dirY = (Math.sign(py) * qy) / len;
        } else if (qx > qy) {
          dirX = Math.sign(px);
        } else {
          dirY = Math.sign(py);
        }

        nx += dirX * rimCurve;
        ny += dirY * rimCurve;
      }

      const idx = (y * width + x) * 4;
      data[idx] = Math.max(0, Math.min(255, Math.round(128 - nx * 124)));
      data[idx + 1] = Math.max(0, Math.min(255, Math.round(128 - ny * 124)));
      data[idx + 2] = 128;
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  return canvas.toDataURL('image/png');
}

export const LiquidGlassFilters: React.FC = () => {
  const [maps, setMaps] = useState<{ bar: string; pill: string; card: string } | null>(null);

  useEffect(() => {
    const ua = navigator.userAgent || '';
    const isAppleWebKit =
      (/iPad|iPhone|iPod|Macintosh/.test(ua) && /AppleWebKit/.test(ua) && !/Chrome|Edg|CriOS/.test(ua)) ||
      (navigator.vendor || '').includes('Apple');
    const isFirefox = /Firefox/i.test(ua);

    if (!isAppleWebKit && !isFirefox) {
      document.documentElement.classList.add('liquid-refract-enabled');
    }

    const bar = buildLiquidLensMap(340, 68, 0.62, 0.96);
    const pill = buildLiquidLensMap(160, 48, 0.66, 0.96);
    const card = buildLiquidLensMap(220, 220, 0.28, 0.34);

    if (bar && pill && card) {
      setMaps({ bar, pill, card });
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
        {/* Crystal-clear liquid lens with zero heavy frost + subtle RGB chromatic dispersion */}
        <filter id="ios-liquid-glass-bar" x="-6%" y="-18%" width="112%" height="136%">
          <feImage href={maps.bar} x="0%" y="0%" width="100%" height="100%" preserveAspectRatio="none" result="barMap" />
          <feDisplacementMap in="SourceGraphic" in2="barMap" scale="38" xChannelSelector="R" yChannelSelector="G" result="dispRed" />
          <feColorMatrix in="dispRed" type="matrix" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="chRed" />
          <feDisplacementMap in="SourceGraphic" in2="barMap" scale="34" xChannelSelector="R" yChannelSelector="G" result="dispGreen" />
          <feColorMatrix in="dispGreen" type="matrix" values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0" result="chGreen" />
          <feDisplacementMap in="SourceGraphic" in2="barMap" scale="30" xChannelSelector="R" yChannelSelector="G" result="dispBlue" />
          <feColorMatrix in="dispBlue" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0" result="chBlue" />
          <feBlend in="chRed" in2="chGreen" mode="screen" result="rg" />
          <feBlend in="rg" in2="chBlue" mode="screen" result="rgbRefracted" />
          <feGaussianBlur in="rgbRefracted" stdDeviation="0.4" />
        </filter>

        <filter id="ios-liquid-glass-pill" x="-6%" y="-18%" width="112%" height="136%">
          <feImage href={maps.pill} x="0%" y="0%" width="100%" height="100%" preserveAspectRatio="none" result="pillMap" />
          <feDisplacementMap in="SourceGraphic" in2="pillMap" scale="26" xChannelSelector="R" yChannelSelector="G" result="refracted" />
          <feGaussianBlur in="refracted" stdDeviation="0.35" />
        </filter>

        <filter id="ios-liquid-glass-card" x="-4%" y="-4%" width="108%" height="108%">
          <feImage href={maps.card} x="0%" y="0%" width="100%" height="100%" preserveAspectRatio="none" result="cardMap" />
          <feDisplacementMap in="SourceGraphic" in2="cardMap" scale="22" xChannelSelector="R" yChannelSelector="G" result="refracted" />
          <feGaussianBlur in="refracted" stdDeviation="0.4" />
        </filter>
      </defs>
    </svg>
  );
};
