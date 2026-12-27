// Which way the mailbox lays out its two panes (Chef #4890).
//   phone    one pane at a time: the list, or the open letter (narrow screens)
//   stacked  list above the letter, both on screen (a portrait screen wide
//            enough for two panes, such as a tablet held upright)
//   side     list beside the letter (landscape tablets, desktops)
// Read from the window's own size, so turning a tablet switches it at once.
import React from 'react';

/** The narrowest portrait screen that stacks two panes; below it a phone shows one. */
export const STACK_MIN_WIDTH = 600;
/** The suite shell's phone breakpoint (`max-width: 899.95px`): side by side from here. */
export const SIDE_MIN_WIDTH = 900;
/** Side by side also needs this much height, so a big phone on its side
 *  (932×430) keeps one pane; the shortest landscape tablet is 1024×768. */
export const SIDE_MIN_HEIGHT = 500;

export function layoutFor({ width, height }) {
  if (width >= STACK_MIN_WIDTH && height > width) return 'stacked';
  return width >= SIDE_MIN_WIDTH && height >= SIDE_MIN_HEIGHT ? 'side' : 'phone';
}

const sizeNow = () => ({ width: window.innerWidth, height: window.innerHeight });

function useWindowSize() {
  const [size, setSize] = React.useState(sizeNow);
  React.useEffect(() => {
    const onChange = () => setSize((prev) => {
      const next = sizeNow();
      return next.width === prev.width && next.height === prev.height ? prev : next;
    });
    window.addEventListener('resize', onChange);
    window.addEventListener('orientationchange', onChange);
    return () => {
      window.removeEventListener('resize', onChange);
      window.removeEventListener('orientationchange', onChange);
    };
  }, []);
  return size;
}

/**
 * A screen on its side with too little height for bars above and below the
 * letter (any phone held sideways). The open letter then keeps one bar.
 */
export const isShort = ({ width, height }) => width > height && height < SIDE_MIN_HEIGHT;

/** The layout, and whether the screen is short, both current as the window turns. */
export function useMailScreen() {
  const size = useWindowSize();
  return { layout: layoutFor(size), short: isShort(size) };
}

/**
 * The compose is a full-screen sheet on a phone, upright or on its side, and
 * a 760px dialog on anything with room for one: from 600px wide (F30), given
 * the height a dialog needs.
 */
export const composeIsSheet = ({ width, height }) => width < STACK_MIN_WIDTH || height < SIDE_MIN_HEIGHT;

/** Whether the compose is a sheet, and whether the screen is too short to pin a foot under it. */
export function useComposeScreen() {
  const size = useWindowSize();
  return { sheet: composeIsSheet(size), short: size.height < SIDE_MIN_HEIGHT };
}

export function useMailLayout() {
  return useMailScreen().layout;
}
