import type { ReactNode } from 'react';
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from 'motion/react';

export function DisclosureSection({ children }: { children: ReactNode }) {
  const present = useIsPresent();
  const reduceMotion = useReducedMotion();
  return <motion.div className="disclosure-body" inert={!present}
    initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }}
    transition={{ duration: reduceMotion ? 0 : 0.2, ease: [0.23, 1, 0.32, 1] }}>
    {children}
  </motion.div>;
}

export function DisclosureBody({ id, open, children }: { id: string; open: boolean; children: ReactNode }) {
  return <div id={id} inert={!open}>
    <AnimatePresence initial={false}>
      {open && <DisclosureSection>{children}</DisclosureSection>}
    </AnimatePresence>
  </div>;
}
