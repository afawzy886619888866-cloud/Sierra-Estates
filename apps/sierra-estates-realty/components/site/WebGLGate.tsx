'use client';

import React, { useEffect, useState } from 'react';
import { detectWebGL } from '@/lib/site/webgl-support';

/**
 * Renders its children only when the browser can create a WebGL context, and
 * the fallback otherwise. The probe runs in an effect so the first client
 * render matches the server render (both render nothing), and it runs before
 * any canvas mounts, so three.js never gets the chance to throw.
 */
export function WebGLGate({
  children,
  fallback = null,
}: {
  children: React.ReactNode;
  fallback?: React.ReactNode;
}) {
  const [supported, setSupported] = useState<boolean | null>(null);

  useEffect(() => {
    setSupported(detectWebGL());
  }, []);

  if (supported === null) return null;
  return <>{supported ? children : fallback}</>;
}

export default WebGLGate;
