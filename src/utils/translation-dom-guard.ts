type ChildListMethods = {
  removeChild: <T extends Node>(this: Node, child: T) => T;
  insertBefore: <T extends Node>(this: Node, node: T, child: Node | null) => T;
};

/**
 * Make removeChild and insertBefore tolerate nodes that have been moved.
 *
 * Page translation (Chrome, Edge, Google Translate) swaps text nodes for
 * <font> wrappers behind React's back. When React later removes or inserts
 * next to the text node it rendered, that node's parent is a <font>, and the
 * DOM throws NotFoundError, crashing the render. This is the workaround the
 * React team suggests (facebook/react#11538): skip the operation instead.
 * The translated text may go stale until the next render, which beats a
 * crash, and blocking translation would shut out users who rely on it.
 */
export const guardChildListMethods = (proto: ChildListMethods) => {
  const removeChild = proto.removeChild;
  const insertBefore = proto.insertBefore;

  proto.removeChild = function <T extends Node>(this: Node, child: T): T {
    if (child.parentNode !== this) {
      console.warn(
        "Skipped removing a node that is no longer a child (page translation?)",
        child,
      );
      return child;
    }
    return removeChild.call(this, child) as T;
  };

  proto.insertBefore = function <T extends Node>(
    this: Node,
    node: T,
    child: Node | null,
  ): T {
    if (child && child.parentNode !== this) {
      console.warn(
        "Skipped inserting before a node that is no longer a child (page translation?)",
        child,
      );
      return node;
    }
    return insertBefore.call(this, node, child) as T;
  };
};

export const installTranslationDomGuard = () => {
  if (typeof Node === "function") {
    guardChildListMethods(Node.prototype);
  }
};
