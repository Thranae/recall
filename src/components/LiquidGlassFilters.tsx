import React, { useEffect, useState } from 'react';

function buildCapsuleDisplacementMap(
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
      // Negative inside capsule, 0 at perimeter
      const sdf = outsideDist + insideDist - radius;

      let nx = 0;
      let ny = 0;

      if (sdf <= 0 && sdf > -bezelPx) {
        // Depth ratio from inner flat edge (0) to outer glass rim (1)
        const t = 1 - Math.abs(sdf) / bezelPx;
        // Convex droplet curvature derivative (smooth, steeper near the edge)
        const curvature = Math.sin(t * Math.PI * 0.5) * t;

        if (qx > 0 && qy > 0) {
          const len = Math.hypot(qx, qy) || 1;
          nx = (Math.sign(px) * qx) / len;
          ny = (Math.sign(py) * qy) / len;
        } else if (qx > qy) {
          nx = Math.sign(px);
          ny = 0;
        } else {
          nx = 0;
          ny = Math.sign(py);
        }

        nx *= curvature;
        ny *= curvature;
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
    // Enable Chromium SVG displacement backdrop-filter only on engines that support it safely
    const ua = navigator.userAgent || '';
    const isAppleWebKit =
      (/iPad|iPhone|iPod|Macintosh/.test(ua) && /AppleWebKit/.test(ua) && !/Chrome|Edg|CriOS/.test(ua)) ||
      (navigator.vendor || '').includes('Apple');
    const isFirefox = /Firefox/i.test(ua);

    if (!isAppleWebKit && !isFirefox) {
      document.documentElement.classList.add('liquid-refract-enabled');
    }

    const bar = buildCapsuleDisplacementMap(320, 64, 0.52, 0.96);
    const pill = buildCapsuleDisplacementMap(160, 48, 0.58, 0.96);
    const card = buildCapsuleDisplacementMap(220, 220, 0.24, 0.34);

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
        <filter id="ios-liquid-glass-bar" x="-5%" y="-15%" width="110%" height="130%">
          <feImage
            href={maps.bar}
            x="0%"
            y="0%"
            width="100%"
            height="100%"
            preserveAspectRatio="none"
            result="barMap"
          />
          <feDisplacementMap
            in="SourceGraphic"
            in2="barMap"
            scale="22"
            xChannelSelector="R"
            yChannelSelector="G"
            result="refracted"
          />
          <feGaussianBlur in="refracted" stdDeviation="2.5" />
        </filter>

        <filter id="ios-liquid-glass-pill" x="-6%" y="-15%" width="112%" height="130%">
          <feImage
            href={maps.pill}
            x="0%"
            y="0%"
            width="100%"
            height="100%"
            preserveAspectRatio="none"
            result="pillMap"
          />
          <feDisplacementMap
            in="SourceGraphic"
            in2="pillMap"
            scale="14"
            xChannelSelector="R"
            yChannelSelector="G"
            result="refracted"
          />
          <feGaussianBlur in="refracted" stdDeviation="1.8" />
        </filter>

        <filter id="ios-liquid-glass-card" x="-4%" y="-4%" width="108%" height="108%">
          <feImage
            href={maps.card}
            x="0%"
            y="0%"
            width="100%"
            height="100%"
            preserveAspectRatio="none"
            result="cardMap"
          />
          <feDisplacementMap
            in="SourceGraphic"
            in2="cardMap"
            scale="16"
            xChannelSelector="R"
            yChannelSelector="G"
            result="refracted"
          />
          <feGaussianBlur in="refracted" stdDeviation="2.2" />
        </filter>
      </defs>
    </svg>
  );
};

