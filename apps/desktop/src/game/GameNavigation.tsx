import { forwardRef } from 'react';
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from 'motion/react';

interface Tab { id:string; label:string }

const TabButton = forwardRef<HTMLButtonElement, {tab:Tab; active:boolean; select():void}>(
  function TabButton({tab,active,select},ref) {
    const present = useIsPresent();
    const reduced = useReducedMotion();
    return <motion.button ref={ref} type="button" inert={!present} className={active ? 'active' : ''}
      layout={reduced ? false : 'position'} initial={{opacity:reduced ? 1 : 0}} animate={{opacity:1}}
      exit={{opacity:0}} transition={{duration:reduced ? 0 : .17, ease:[.23,1,.32,1]}}
      onClick={select}>{tab.label}</motion.button>;
  }
);

export function GameNavigation({tabs,current,select}: {tabs:Tab[]; current:string; select(id:string):void}) {
  return <nav className="detail-tabs" data-game aria-label="详情内容">
    <AnimatePresence initial={false} mode="popLayout">
      {tabs.map(tab => <TabButton key={tab.id} tab={tab} active={current===tab.id} select={()=>select(tab.id)}/>)}
    </AnimatePresence>
  </nav>;
}
