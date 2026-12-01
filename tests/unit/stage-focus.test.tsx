import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import { useRef } from "react";
import Stage from "@/components/offhours/Stage";

// The piece takes focus when the stage mounts, in JS time: no frame, transition or timer in the way. Under software
// WebGL a frame can stall for many seconds, so a hand-off that waited for the grow would leave keys typed before it
// dropped. The stage's phase ("opening" to "open") still follows the grow's end, for the visuals and the piece's boot.

const meta = { index: 1, label: "Test", title: "Test piece", how: [] };
const origin = { top: 100, left: 100, right: 200, bottom: 200, width: 100, height: 100, x: 100, y: 100, toJSON() {} } as DOMRect;
const Piece = () => <button data-autofocus>game</button>;

function endTransition(el: Element, propertyName: string, type = "transitionend") {
  const ev = new Event(type, { bubbles: true });
  Object.defineProperty(ev, "propertyName", { value: propertyName });
  el.dispatchEvent(ev);
}

// the tile that opened the stage, as Interests renders it: the page hands focus back here when the stage closes
function Opener({ onClose }: { onClose: () => void }) {
  const opener = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={opener}>tile</button>
      <Stage meta={meta} origin={origin} onClose={() => {
        opener.current?.focus();
        onClose();
      }}>
        <Piece />
      </Stage>
    </>
  );
}

describe("Stage focus hand-off", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    delete (HTMLElement.prototype as { getAnimations?: unknown }).getAnimations;
    delete (document as { hidden?: boolean }).hidden;
  });

  it("the piece has focus at mount, with no animation frame ever running", () => {
    // a stalled compositor: requestAnimationFrame is queued and never fires. Focus must not depend on it.
    vi.stubGlobal("requestAnimationFrame", () => 0);
    vi.stubGlobal("cancelAnimationFrame", () => {});
    HTMLElement.prototype.getAnimations = () => [{} as Animation];
    const { unmount } = render(
      <Stage meta={meta} origin={origin} onClose={() => {}}>
        <Piece />
      </Stage>,
    );
    expect(screen.getByText("game")).toHaveFocus();
    expect(screen.getByRole("dialog")).toHaveAttribute("data-stage", "opening");
    // put the frame back before the next test: the stub would otherwise outlive this stage's cleanup
    unmount();
    vi.unstubAllGlobals();
  });

  it("the phase waits for the grow to end, however long a timer would have said", () => {
    HTMLElement.prototype.getAnimations = () => [{} as Animation];
    render(
      <Stage meta={meta} origin={origin} onClose={() => {}}>
        <Piece />
      </Stage>,
    );
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveAttribute("data-stage", "opening");

    act(() => endTransition(dialog, "clip-path"));
    expect(dialog).toHaveAttribute("data-stage", "open");
    expect(screen.getByText("game")).toHaveFocus();
  });

  it("ignores a child's transition and other properties when marking the stage open", () => {
    HTMLElement.prototype.getAnimations = () => [{} as Animation];
    render(
      <Stage meta={meta} origin={origin} onClose={() => {}}>
        <Piece />
      </Stage>,
    );
    const dialog = screen.getByRole("dialog");
    act(() => endTransition(dialog, "opacity"));
    act(() => endTransition(screen.getByText("game"), "clip-path"));
    expect(dialog).toHaveAttribute("data-stage", "opening");
  });

  it("with no grow to run, the stage is open once it has shown", async () => {
    // no origin rect: no transition happens. The stage shows on the next animation frame, so wait on state.
    vi.useRealTimers();
    render(
      <Stage meta={meta} origin={null} onClose={() => {}}>
        <Piece />
      </Stage>,
    );
    await waitFor(() => expect(screen.getByRole("dialog")).toHaveAttribute("data-stage", "open"));
    expect(screen.getByText("game")).toHaveFocus();
  });

  it("a close during the grow: the stage is closing, the shrink's end does not reopen it, and focus goes back to the opener", () => {
    HTMLElement.prototype.getAnimations = () => [{} as Animation];
    const onClose = vi.fn();
    render(<Opener onClose={onClose} />);
    const dialog = screen.getByRole("dialog");
    expect(screen.getByText("game")).toHaveFocus();
    act(() => {
      dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(dialog).toHaveAttribute("data-stage", "closing");
    act(() => endTransition(dialog, "clip-path"));
    expect(dialog).toHaveAttribute("data-stage", "closing");
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.getByText("tile")).toHaveFocus();
  });

  it("a cancelled grow marks the stage open (transitioncancel), and a child's cancel does not", () => {
    HTMLElement.prototype.getAnimations = () => [{} as Animation];
    render(
      <Stage meta={meta} origin={origin} onClose={() => {}}>
        <Piece />
      </Stage>,
    );
    const dialog = screen.getByRole("dialog");
    act(() => endTransition(screen.getByText("game"), "clip-path", "transitioncancel"));
    expect(dialog).toHaveAttribute("data-stage", "opening");
    act(() => endTransition(dialog, "clip-path", "transitioncancel"));
    expect(dialog).toHaveAttribute("data-stage", "open");
  });

  it("a grow with zero duration runs no animation, so the stage is open once it shows", async () => {
    // origin given, but CSS sets the duration to 0: the browser runs no transition and sends no transitionend
    HTMLElement.prototype.getAnimations = () => [];
    vi.useRealTimers();
    render(
      <Stage meta={meta} origin={origin} onClose={() => {}}>
        <Piece />
      </Stage>,
    );
    await waitFor(() => expect(screen.getByRole("dialog")).toHaveAttribute("data-stage", "open"));
    expect(screen.getByText("game")).toHaveFocus();
  });

  it("a stage opened in a hidden tab is open at once: no frame will show it", () => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    HTMLElement.prototype.getAnimations = () => [{} as Animation];
    render(
      <Stage meta={meta} origin={origin} onClose={() => {}}>
        <Piece />
      </Stage>,
    );
    expect(screen.getByRole("dialog")).toHaveAttribute("data-stage", "open");
    expect(screen.getByText("game")).toHaveFocus();
  });

  it("the stage is open when the grow finishes even if no transitionend reaches it", async () => {
    // a frame has to run for the settle to be checked: real timers, the stage is waited on by state
    vi.useRealTimers();
    // the grow's own animation finishes and drops out of the element's animations, but its event never comes:
    // the settle must come from the animation's `finished`, not from catching one event
    let running: Animation[] = [];
    let finish!: () => void;
    const fin = new Promise<void>((r) => (finish = r));
    HTMLElement.prototype.getAnimations = () => running;
    running = [{ playState: "running", finished: fin } as unknown as Animation];
    render(
      <Stage meta={meta} origin={origin} onClose={() => {}}>
        <Piece />
      </Stage>,
    );
    const dialog = screen.getByRole("dialog");
    await new Promise((r) => setTimeout(r, 0));
    expect(dialog).toHaveAttribute("data-stage", "opening");
    running = [];
    await act(async () => finish());
    await waitFor(() => expect(dialog).toHaveAttribute("data-stage", "open"));
    expect(screen.getByText("game")).toHaveFocus();
  });

  it("a grow the browser cancels with no event still opens the stage (its finished promise rejects)", async () => {
    // a frame has to run for the settle to be checked: real timers, the stage is waited on by state
    vi.useRealTimers();
    let running: Animation[] = [];
    HTMLElement.prototype.getAnimations = () => running;
    const cancelled = Promise.reject(new DOMException("cancelled", "AbortError"));
    cancelled.catch(() => {}); // the test awaits the stage, not the rejection: keep it from reading as unhandled
    running = [{ playState: "idle", finished: cancelled } as unknown as Animation];
    render(
      <Stage meta={meta} origin={origin} onClose={() => {}}>
        <Piece />
      </Stage>,
    );
    await waitFor(() => expect(screen.getByRole("dialog")).toHaveAttribute("data-stage", "open"));
    expect(screen.getByText("game")).toHaveFocus();
  });

  it("a close during a grow that then finishes never marks the stage open", async () => {
    // a frame has to run for the settle to be checked: real timers, the stage is waited on by state
    vi.useRealTimers();
    let running: Animation[] = [];
    let finish!: () => void;
    const fin = new Promise<void>((r) => (finish = r));
    HTMLElement.prototype.getAnimations = () => running;
    running = [{ playState: "running", finished: fin } as unknown as Animation];
    render(
      <Stage meta={meta} origin={origin} onClose={() => {}}>
        <Piece />
      </Stage>,
    );
    const dialog = screen.getByRole("dialog");
    await new Promise((r) => setTimeout(r, 0));
    act(() => {
      dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    running = [];
    await act(async () => finish());
    await new Promise((r) => setTimeout(r, 0));
    expect(dialog).toHaveAttribute("data-stage", "closing");
  });
});
