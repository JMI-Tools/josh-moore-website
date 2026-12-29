import { motion, useReducedMotion, type HTMLMotionProps } from "framer-motion";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { isArriving } from "@/routes";

type RevealProps = Omit<HTMLMotionProps<"div">, "children"> & {
  children: ReactNode;
  /** Seconds to wait before this block animates. Stagger siblings with 0.08 steps. */
  delay?: number;
  /** Pixels the block rises as it fades in. */
  distance?: number;
};

/**
 * Fade-and-rise on first scroll into view. One motion, once, and none at all
 * for visitors who asked for reduced motion. Wrap a block, not every line.
 *
 * On the page a visitor lands on, the text is already on screen before the app starts
 * (scripts/prerender-seo.ts), so a block there starts out visible. Once the app has
 * drawn it, only the blocks still below the screen are hidden, ready to fade in when
 * they are reached. Nothing the visitor can see ever disappears and comes back.
 */
export function Reveal({ children, delay = 0, distance = 16, ...rest }: RevealProps) {
  const reduced = useReducedMotion();
  const [startsVisible] = useState(isArriving);
  const [shown, setShown] = useState(startsVisible);
  const block = useRef<HTMLDivElement>(null);

  // Before the browser paints. Runs on the first draw only.
  useLayoutEffect(() => {
    if (!startsVisible || !block.current) return;
    if (block.current.getBoundingClientRect().top >= window.innerHeight) setShown(false);
  }, [startsVisible]);

  if (reduced) {
    const { className, style } = rest;
    return (
      <div className={className as string | undefined} style={style as React.CSSProperties | undefined}>
        {children}
      </div>
    );
  }
  const hidden = { opacity: 0, y: distance };
  return (
    <motion.div
      ref={block}
      initial={startsVisible ? false : hidden}
      animate={shown ? { opacity: 1, y: 0 } : hidden}
      onViewportEnter={() => setShown(true)}
      viewport={{ once: true, margin: "0px 0px -10% 0px" }}
      transition={shown ? { duration: 0.55, ease: [0.22, 1, 0.36, 1], delay } : { duration: 0 }}
      {...rest}
    >
      {children}
    </motion.div>
  );
}

export default Reveal;
