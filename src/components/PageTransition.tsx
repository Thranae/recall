import React from 'react';
import { motion } from 'framer-motion';
import { pageVariants } from '../animations/variants';
import { cn } from '../utils/cn';

interface PageTransitionProps {
  children: React.ReactNode;
  className?: string;
}

export const PageTransition: React.FC<PageTransitionProps> = ({ children, className }) => {
  return (
    <motion.div
      initial="initial"
      animate="animate"
      exit="exit"
      variants={pageVariants}
      className={cn('w-full', className)}
    >
      {children}
    </motion.div>
  );
};

