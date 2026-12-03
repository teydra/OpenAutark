/** Safe zones. 16:9 = title-safe 5% per side. 9:16 = conservative Reels/TikTok/Shorts zone. */
export const SAFE_16_9 = {top: 0.05, right: 0.05, bottom: 0.05, left: 0.05} as const;
export const SAFE_9_16 = {top: 0.14, right: 0.06, bottom: 0.35, left: 0.06} as const;

export type SafeArea = {
  /** Distances from each edge, in px. */
  top: number;
  right: number;
  bottom: number;
  left: number;
  /** Safe rectangle: x/y of its top-left corner, and its size. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Centre of the safe rectangle. */
  cx: number;
  cy: number;
  vertical: boolean;
};

export const getSafeArea = (width: number, height: number): SafeArea => {
  const vertical = height > width;
  const f = vertical ? SAFE_9_16 : SAFE_16_9;
  const top = height * f.top;
  const bottom = height * f.bottom;
  const left = width * f.left;
  const right = width * f.right;
  const w = width - left - right;
  const h = height - top - bottom;
  return {top, right, bottom, left, x: left, y: top, width: w, height: h, cx: left + w / 2, cy: top + h / 2, vertical};
};
