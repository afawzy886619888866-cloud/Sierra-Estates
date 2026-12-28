'use client';

import React from 'react';

/**
 * Second line of defence for the 3D scenes. The gate stops the known WebGL
 * failure; this stops any other throw inside a scene from taking the route
 * with it, which is what happened when the renderer could not be created.
 */
export class SceneErrorBoundary extends React.Component<
  { children: React.ReactNode; fallback?: React.ReactNode },
  { failed: boolean }
> {
  constructor(props: { children: React.ReactNode; fallback?: React.ReactNode }) {
    super(props);
    this.state = { failed: false };
  }

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch() {
    // The fallback is the user-facing result; nothing to log twice.
  }

  render() {
    if (this.state.failed) return <>{this.props.fallback ?? null}</>;
    return <>{this.props.children}</>;
  }
}

export default SceneErrorBoundary;
