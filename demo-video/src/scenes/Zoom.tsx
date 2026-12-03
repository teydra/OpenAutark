import React from 'react';

/** Scales a scene's content by k from the top-left corner (k = 1 renders it as is). Pair with useScene(pace, tallZoom). */
export const Zoom: React.FC<{k: number; children: React.ReactNode}> = ({k, children}) =>
  k === 1 ? (
    <>{children}</>
  ) : (
    <div style={{position: 'absolute', left: 0, top: 0, width: `${100 / k}%`, height: `${100 / k}%`, transform: `scale(${k})`, transformOrigin: '0 0'}}>
      {children}
    </div>
  );