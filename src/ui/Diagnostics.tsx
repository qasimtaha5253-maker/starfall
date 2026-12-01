import { useEffect, useState } from 'react';
import { getEngine } from '../state/engineApi';
import { viewportInfo } from './viewportGuard';

const ENABLED = typeof location !== 'undefined' && new URLSearchParams(location.search).has('diag');

/**
 * On-screen diagnostics (`?diag`): resolution, GPU memory use, tile cache,
 * WebGL context losses, viewport zoom, the recognised touch gesture and the last UI error — so a phone
 * screenshot is enough to see what went wrong.
 */
export function Diagnostics() {
  const [text, setText] = useState('');
  useEffect(() => {
    if (!ENABLED) return;
    const id = setInterval(() => {
      const e = getEngine();
      const gl = e.renderer.getContext();
      const info = e.renderer.info;
      const mem = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
      setText(
        [
          `tier ${e.quality.tier}${e.quality.msaa ? ` msaa${e.quality.msaa}` : ''} · dpr ${e.renderer.getPixelRatio().toFixed(2)}`,
          `buffer ${gl.drawingBufferWidth}×${gl.drawingBufferHeight}`,
          `gpu tex ${info.memory.textures} · geo ${info.memory.geometries}`,
          `tiles ${(e.earthLayer.tiles.cachedBytes / 1048576).toFixed(0)} MB`,
          `ctx lost ${e.diag.contextLost} · restored ${e.diag.contextRestored}${gl.isContextLost() ? ' · LOST NOW' : ''}`,
          `viewport ×${viewportInfo.scale.toFixed(2)} @${viewportInfo.offsetLeft.toFixed(0)},${viewportInfo.offsetTop.toFixed(0)}`,
          `gesture ${e.input.gesture}`,
          mem ? `js heap ${(mem.usedJSHeapSize / 1048576).toFixed(0)} MB` : '',
          e.diag.lastError ? `last error: ${e.diag.lastError}` : '',
        ]
          .filter(Boolean)
          .join('\n'),
      );
    }, 200);
    return () => clearInterval(id);
  }, []);
  if (!ENABLED) return null;
  return <pre className="diag mono">{text}</pre>;
}
