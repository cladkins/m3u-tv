import React from 'react';
import { act, create, ReactTestInstance, ReactTestRenderer } from 'react-test-renderer';

type KeyHandler = (event: { eventType: string; eventKeyAction: number }) => void;

export const vega = {
  backHandlers: [] as Array<() => boolean>,
  keyHandlers: new Set<{ current: KeyHandler }>(),
  focusedTags: [] as unknown[],
};

// Stands in for @amazon-devices/react-native-kepler.
export function keplerMock() {
  const react = jest.requireActual<typeof React>('react');
  return {
    BackHandler: {
      addEventListener: (_: string, handler: () => boolean) => {
        vega.backHandlers.push(handler);
        return { remove: () => (vega.backHandlers = vega.backHandlers.filter((h) => h !== handler)) };
      },
    },
    FocusManager: { focus: (tag: unknown) => vega.focusedTags.push(tag) },
    useTVEventHandler: (handler: KeyHandler) => {
      const ref = react.useRef(handler);
      ref.current = handler;
      react.useEffect(() => {
        vega.keyHandlers.add(ref);
        return () => {
          vega.keyHandlers.delete(ref);
        };
      }, []);
    },
  };
}

export function pressKey(eventType: string): void {
  act(() => {
    for (const handler of [...vega.keyHandlers]) handler.current({ eventType, eventKeyAction: 0 });
  });
}

// Returns whether the app handled it; unhandled, Vega closes the app.
export function pressBack(): boolean {
  let handled = false;
  act(() => {
    handled = [...vega.backHandlers].reverse().some((handler) => handler());
  });
  return handled;
}

export async function settle(ms = 0): Promise<void> {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
}

let mounted: ReactTestRenderer | null = null;
let focused: ReactTestInstance | null = null;

export async function unmount(): Promise<void> {
  await act(async () => mounted?.unmount());
  mounted = null;
  focused = null;
}

// Moves the focus the way the remote does: the old item loses it first.
export async function focus(node: ReactTestInstance): Promise<void> {
  await act(async () => {
    try {
      focused?.props.onBlur({ nativeEvent: {} });
    } catch {
      // It left the screen.
    }
    node.props.onFocus({ nativeEvent: {} });
  });
  focused = node;
}

export async function render(element: React.ReactElement): Promise<ReactTestRenderer> {
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = create(element);
  });
  mounted = tree;
  await settle(10);
  return tree;
}

function textOf(node: ReactTestInstance | string): string {
  return typeof node === 'string' ? node : node.children.map(textOf).join('');
}

function isHidden(node: ReactTestInstance | null): boolean {
  for (let n = node; n; n = n.parent) {
    const style = [n.props?.style].flat(Infinity) as Array<{ display?: string } | undefined>;
    if (style.some((s) => s && s.display === 'none')) return true;
  }
  return false;
}

// The text on screen, leaving out screens kept mounted beneath the top one.
export function visibleText(tree: ReactTestRenderer): string[] {
  return tree.root
    .findAll((n) => (n.type as unknown) === 'Text' && !isHidden(n))
    .map(textOf);
}

// The visible focusable whose text contains `label`.
export function focusable(tree: ReactTestRenderer, label: string, position = 0): ReactTestInstance {
  const found = tree.root.findAll(
    (n) =>
      typeof n.props.onFocus === 'function' &&
      typeof n.props.onClick === 'function' &&
      typeof n.type === 'string' &&
      !isHidden(n) &&
      textOf(n).includes(label),
  );
  if (!found[position]) throw new Error(`Nothing to focus with "${label}" in: ${visibleText(tree).join(' | ')}`);
  return found[position];
}

export async function select(tree: ReactTestRenderer, label: string, position = 0): Promise<void> {
  const node = focusable(tree, label, position);
  await focus(node);
  await act(async () => {
    node.props.onClick({ nativeEvent: {}, preventDefault() {}, stopPropagation() {} });
  });
  await settle(10);
}

// Menu on the remote, which does what holding Select does.
export async function longPress(tree: ReactTestRenderer, label: string): Promise<void> {
  await focus(focusable(tree, label));
  pressKey('menu');
  await settle(10);
}
