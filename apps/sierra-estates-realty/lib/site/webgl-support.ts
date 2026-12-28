/**
 * Can this browser give us a WebGL context?
 *
 * three.js throws when it cannot build a WebGLRenderer, and that throw is not
 * catchable from the component that renders the scene: react-three-fiber
 * creates the renderer inside its own commit, so the error reaches the app
 * level error boundary and replaces the whole route with "Something went
 * wrong". Probing first and not mounting the canvas at all is the only place
 * the failure can be absorbed, because nothing throws if nothing renders.
 *
 * Returns false on the server. Callers must probe in an effect, never during
 * render, so the markup matches on hydration.
 */
let cached: boolean | null = null;

export function detectWebGL(): boolean {
  if (typeof document === 'undefined') return false;
  if (cached !== null) return cached;
  try {
    const probe = document.createElement('canvas');
    const gl = (probe.getContext('webgl2') ||
      probe.getContext('webgl') ||
      probe.getContext('experimental-webgl')) as WebGLRenderingContext | null;
    if (!gl) {
      cached = false;
      return cached;
    }
    // Give the probe context straight back; browsers cap how many live
    // contexts a page may hold and the real scene needs the slot.
    const lose = gl.getExtension('WEBGL_lose_context');
    if (lose) lose.loseContext();
    cached = true;
    return cached;
  } catch {
    cached = false;
    return cached;
  }
}
