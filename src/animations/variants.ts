import type { Transition, Variants } from 'framer-motion';

export const APPLE_EASE_OUT: [number, number, number, number] = [0.23, 1, 0.32, 1];
export const APPLE_SPRING: Transition = {
  type: 'spring',
  stiffness: 380,
  damping: 32,
  mass: 0.85,
};
export const MOMENTUM_SPRING: Transition = {
  type: 'spring',
  bounce: 0.18,
  duration: 0.42,
};

export const pageVariants: Variants = {
  initial: { opacity: 0, y: 10 },
  animate: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.24, ease: APPLE_EASE_OUT },
  },
  exit: {
    opacity: 0,
    y: -6,
    transition: { duration: 0.16, ease: APPLE_EASE_OUT },
  },
};

export const fadeIn: Variants = {
  initial: { opacity: 0 },
  animate: { opacity: 1, transition: { duration: 0.2, ease: APPLE_EASE_OUT } },
  exit: { opacity: 0, transition: { duration: 0.15 } },
};

export const slideUp: Variants = {
  initial: { opacity: 0, y: 20 },
  animate: { opacity: 1, y: 0, transition: APPLE_SPRING },
};

export const slideInLeft: Variants = {
  initial: { opacity: 0, x: -24 },
  animate: { opacity: 1, x: 0, transition: APPLE_SPRING },
};

export const scaleIn: Variants = {
  initial: { opacity: 0, scale: 0.96 },
  animate: { opacity: 1, scale: 1, transition: APPLE_SPRING },
};

export const staggerContainer: Variants = {
  animate: {
    transition: { staggerChildren: 0.045 },
  },
};

export const staggerItem: Variants = {
  initial: { opacity: 0, y: 12 },
  animate: { opacity: 1, y: 0, transition: { duration: 0.22, ease: APPLE_EASE_OUT } },
};

