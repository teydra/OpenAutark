import {useVideoConfig} from 'remotion';
import {getSafeArea} from '../lib/safeArea';

export type SceneProps = {
  /** <1 compresses the scene's beats (used for the shortened vertical cut). */
  pace?: number;
};

/**
 * Shared scene helpers: size, safe area and `at(seconds)` -> frame (pace-aware).
 * `tallZoom` > 1 lays a scene out on a smaller virtual canvas in 9:16 and lets <Zoom> scale it up,
 * so cards built for 16:9 read on a phone. Width, height and safe area are then in virtual px.
 */
export const useScene = (pace = 1, tallZoom = 1) => {
  const {width, height, fps, durationInFrames} = useVideoConfig();
  const tall = height > width;
  const k = tall ? tallZoom : 1;
  const vw = width / k;
  const vh = height / k;
  const safe = getSafeArea(vw, vh);
  const at = (seconds: number) => Math.round(seconds * fps * pace);
  return {width: vw, height: vh, k, fps, durationInFrames, tall, safe, at};
};