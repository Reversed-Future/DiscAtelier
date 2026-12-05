import { motion, useIsPresent, useReducedMotion } from 'motion/react';
import type { ComponentPropsWithoutRef } from 'react';
import './paneSwitch.css';

export function SwitchPane({ children, className, role, 'aria-label': label, tabIndex }: Pick<
  ComponentPropsWithoutRef<'div'>, 'children' | 'className' | 'role' | 'aria-label' | 'tabIndex'
>) {
  const present = useIsPresent();
  const reduced = useReducedMotion();
  return <motion.div className={className} inert={!present} role={role} aria-label={label} tabIndex={tabIndex}
    initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: reduced ? 0 : .105, ease: 'linear' } }}
    transition={{ duration: reduced ? 0 : .135, ease: [0.23, 1, 0.32, 1] }}>{children}</motion.div>;
}
