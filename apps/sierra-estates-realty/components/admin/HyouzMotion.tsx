'use client';

import React from 'react';
import { motion, AnimatePresence } from 'framer-motion';

export { AnimatePresence };

export function HyouzBeacon({
  color = '#10B981',
  size = 8,
  glow = true,
}: {
  color?: string;
  size?: number;
  glow?: boolean;
}) {
  return (
    <span
      style={{
        display: 'inline-block',
        width: size,
        height: size,
        borderRadius: '50%',
        backgroundColor: color,
        boxShadow: glow ? `0 0 ${size * 1.4}px ${color}` : undefined,
        flexShrink: 0,
      }}
    />
  );
}

export function HyouzCounter({ value }: { value: number | string }) {
  return <span>{typeof value === 'number' ? value.toLocaleString() : value}</span>;
}

export function HyouzCard({
  children,
  className = '',
  style,
  glowColor,
  onClick,
}: {
  children: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
  glowColor?: string;
  onClick?: () => void;
}) {
  return (
    <motion.div
      whileHover={{ y: -2 }}
      transition={{ duration: 0.18 }}
      onClick={onClick}
      className={className}
      style={{
        boxShadow: glowColor ? `0 8px 28px ${glowColor}` : undefined,
        ...style,
      }}
    >
      {children}
    </motion.div>
  );
}

export function HyouzMagneticButton({
  children,
  onClick,
  disabled,
  className = '',
  style,
  type = 'button',
}: {
  children: React.ReactNode;
  onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void;
  disabled?: boolean;
  className?: string;
  style?: React.CSSProperties;
  type?: 'button' | 'submit' | 'reset';
}) {
  return (
    <motion.button
      type={type}
      whileTap={disabled ? undefined : { scale: 0.97 }}
      onClick={onClick}
      disabled={disabled}
      className={className}
      style={style}
    >
      {children}
    </motion.button>
  );
}

export function HyouzPageTransition({
  children,
  transitionKey,
}: {
  children: React.ReactNode;
  transitionKey: string;
}) {
  return (
    <motion.div
      key={transitionKey}
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -4 }}
      transition={{ duration: 0.18 }}
    >
      {children}
    </motion.div>
  );
}
