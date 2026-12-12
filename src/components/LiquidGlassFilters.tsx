import React, { useEffect, useState } from 'react';

interface LiquidLensOptions {
  width: number;
  height: number;
  bezelPx: number;
  cornerRadius: number;
  obbScale: number;
  domeRatio?: number;
  rimRatio?: number;
}

/**
 * Generates an iOS 26/27 Liquid Glass displacement map normalized for SVG
 * `primitiveUnits="objectBoundingBox"`, using a strictly monotonic Snell-style
 * convex bezel curve so refracted edges bend cleanly without inverted mirror ghosts.
 */
function buildObbIosLiquidMap({
  width,
  height,
  bezelPx,
  cornerRadius,
  obbScale,
  domeRatio = 0.12,
  rimRatio = 0.56,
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

  // Under primitiveUnits="objectBoundingBox", Chromium scales displacement by hypot(W, H) / sqrt(2)
  const diagLen = Math.hypot(width, height) / Math.SQRT2;
  const maxShiftDiag = 0.5 * obbScale * diagLen || 1;

  // Build strictly monotonic edge profile so sample distance increases smoothly from rim inward
  const rimShiftPx = bezelPx * rimRatio;
  const samples = 256;
  const rimCurve = new Float64Array(samples + 1);
  let prevSampleD = -1;
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const d = t * bezelPx;
    let targetSampleD = d + rimShiftPx * Math.pow(1 - t, 1.3);
    if (i > 0) {
      const minStep = (bezelPx / samples) * 0.14;
      if (targetSampleD < prevSampleD + minStep) targetSampleD = prevSampleD + minStep;
      if (targetSampleD > bezelPx) targetSampleD = bezelPx;
    }
    prevSampleD = targetSampleD;
    rimCurve[i] = Math.max(0, targetSampleD - d);
  }
  for (let i = Math.floor(samples * 0.85); i <= samples; i++) {
    const k = (i - samples * 0.85) / (samples * 0.15);
    rimCurve[i] *= 1 - k * k * (3 - 2 * k);
  }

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

      // Subtle convex droplet swell proportional to capsule height
      let shiftX = -(px / halfW) * (domeRatio * halfH * 0.28);
      let shiftY = -(py / halfH) * (domeRatio * halfH * 0.28);

      if (sdf <= 0 && -sdf < bezelPx) {
        const t = -sdf / bezelPx;
        const idxF = t * samples;
        const lo = Math.floor(idxF);
        const hi = Math.min(samples, lo + 1);
        const frac = idxF - lo;
        const rimShift = rimCurve[lo] * (1 - frac) + rimCurve[hi] * frac;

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

        shiftX -= nx * rimShift;
        shiftY -= ny * rimShift;
      }

      const vx = Math.max(-1, Math.min(1, shiftX / maxShiftDiag));
      const vy = Math.max(-1, Math.min(1, shiftY / maxShiftDiag));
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

    const bar = buildObbIosLiquidMap({
      width: 358,
      height: 60,
      bezelPx: 22,
      cornerRadius: 30,
      obbScale: 0.14,
      domeRatio: 0.14,
      rimRatio: 0.58,
    });
    const pill = buildObbIosLiquidMap({
      width: 120,
      height: 38,
      bezelPx: 13,
      cornerRadius: 19,
      obbScale: 0.26,
      domeRatio: 0.14,
      rimRatio: 0.60,
    });
    const orb = buildObbIosLiquidMap({
      width: 112,
      height: 112,
      bezelPx: 22,
      cornerRadius: 56,
      obbScale: 0.30,
      domeRatio: 0.16,
      rimRatio: 0.60,
    });
    const card = buildObbIosLiquidMap({
      width: 220,
      height: 220,
      bezelPx: 22,
      cornerRadius: 26,
      obbScale: 0.16,
      domeRatio: 0.08,
      rimRatio: 0.56,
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
        {/* objectBoundingBox sRGB iOS 27 Liquid Glass optical refraction (zero frost blur) */}
        <filter
          id="ios-liquid-glass-bar"
          x="0%"
          y="0%"
          width="100%"
          height="100%"
          primitiveUnits="objectBoundingBox"
          colorInterpolationFilters="sRGB"
        >
          <feImage href={maps.bar} x="0" y="0" width="1" height="1" preserveAspectRatio="none" result="barMap" />
          <feDisplacementMap in="SourceGraphic" in2="barMap" scale="0.14" xChannelSelector="R" yChannelSelector="G" />
        </filter>

        <filter
          id="ios-liquid-glass-pill"
          x="0%"
          y="0%"
          width="100%"
          height="100%"
          primitiveUnits="objectBoundingBox"
          colorInterpolationFilters="sRGB"
        >
          <feImage href={maps.pill} x="0" y="0" width="1" height="1" preserveAspectRatio="none" result="pillMap" />
          <feDisplacementMap in="SourceGraphic" in2="pillMap" scale="0.26" xChannelSelector="R" yChannelSelector="G" />
        </filter>

        <filter
          id="ios-liquid-glass-orb"
          x="0%"
          y="0%"
          width="100%"
          height="100%"
          primitiveUnits="objectBoundingBox"
          colorInterpolationFilters="sRGB"
        >
          <feImage href={maps.orb} x="0" y="0" width="1" height="1" preserveAspectRatio="none" result="orbMap" />
          <feDisplacementMap in="SourceGraphic" in2="orbMap" scale="0.30" xChannelSelector="R" yChannelSelector="G" />
        </filter>

        <filter
          id="ios-liquid-glass-card"
          x="0%"
          y="0%"
          width="100%"
          height="100%"
          primitiveUnits="objectBoundingBox"
          colorInterpolationFilters="sRGB"
        >
          <feImage href={maps.card} x="0" y="0" width="1" height="1" preserveAspectRatio="none" result="cardMap" />
          <feDisplacementMap in="SourceGraphic" in2="cardMap" scale="0.16" xChannelSelector="R" yChannelSelector="G" />
        </filter>
      </defs>
    </svg>
  );
};
