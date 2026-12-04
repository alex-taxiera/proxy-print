import { afterEach, describe, expect, it, vi } from "vitest";

import { guardChildListMethods } from "./translation-dom-guard";

/** Just enough of a DOM node for the child-list methods. */
class FakeNode {
  parentNode: FakeNode | null = null;
  children: FakeNode[] = [];

  removeChild(child: FakeNode) {
    if (child.parentNode !== this) throw new Error("NotFoundError");
    this.children = this.children.filter((c) => c !== child);
    child.parentNode = null;
    return child;
  }

  insertBefore(node: FakeNode, child: FakeNode | null) {
    if (child && child.parentNode !== this) throw new Error("NotFoundError");
    const index = child ? this.children.indexOf(child) : this.children.length;
    this.children.splice(index, 0, node);
    node.parentNode = this;
    return node;
  }
}

guardChildListMethods(FakeNode.prototype as never);

const append = (parent: FakeNode, child: FakeNode) =>
  parent.insertBefore(child, null);

describe("guardChildListMethods", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("still removes and inserts real children", () => {
    const parent = new FakeNode();
    const a = append(parent, new FakeNode());
    const b = parent.insertBefore(new FakeNode(), a);

    expect(parent.children).toEqual([b, a]);
    parent.removeChild(a);
    expect(parent.children).toEqual([b]);
  });

  it("doesn't throw when a translator has moved the node", () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const parent = new FakeNode();
    const text = append(parent, new FakeNode());
    // What translation does: wrap the text node in a <font>.
    const font = new FakeNode();
    parent.removeChild(text);
    append(font, text);
    append(parent, font);

    expect(() => parent.removeChild(text)).not.toThrow();
    expect(() => parent.insertBefore(new FakeNode(), text)).not.toThrow();
  });
});
