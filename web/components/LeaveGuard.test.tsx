// web/components/LeaveGuard.test.tsx — asking before in-app navigation drops unsaved work.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, Link, RouterProvider, MemoryRouter } from "react-router-dom";
import { LeaveGuard } from "./LeaveGuard";

/*
 * A data router builds a fetch Request for every navigation, passing an
 * AbortSignal. Under jsdom that signal is jsdom's, and Node 24's Request
 * (undici) refuses any AbortSignal but its own — a test-environment clash a
 * real browser never has. These tests navigate, so for them only, Request
 * drops a signal it would refuse.
 */
const NodeRequest = globalThis.Request;
beforeAll(() => {
  globalThis.Request = class extends NodeRequest {
    constructor(input: RequestInfo | URL, init?: RequestInit) {
      const { signal: _signal, ...rest } = init ?? {};
      super(input, rest);
    }
  } as typeof Request;
});
afterAll(() => {
  globalThis.Request = NodeRequest;
});

function setup(when: boolean, onSave?: () => Promise<unknown>) {
  const router = createMemoryRouter(
    [
      {
        path: "/deal",
        element: (
          <>
            <LeaveGuard when={when} what="the numbers" onSave={onSave} />
            <Link to="/overview">Overview</Link>
          </>
        ),
      },
      { path: "/overview", element: <p>Overview page</p> },
    ],
    { initialEntries: ["/deal"] },
  );
  render(<RouterProvider router={router} />);
  return router;
}

describe("LeaveGuard", () => {
  it("lets you go when nothing is unsaved", async () => {
    const user = userEvent.setup();
    setup(false);
    await user.click(screen.getByRole("link", { name: "Overview" }));
    expect(screen.getByText("Overview page")).toBeInTheDocument();
  });

  it("asks first when something is unsaved, and Stay keeps you there", async () => {
    const user = userEvent.setup();
    const router = setup(true);
    await user.click(screen.getByRole("link", { name: "Overview" }));
    expect(screen.getByRole("dialog", { name: "Leave without saving?" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Stay" }));
    expect(router.state.location.pathname).toBe("/deal");
  });

  it("saves, then goes", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn(() => Promise.resolve());
    setup(true, onSave);
    await user.click(screen.getByRole("link", { name: "Overview" }));
    await user.click(screen.getByRole("button", { name: "Save, then go" }));
    expect(onSave).toHaveBeenCalledOnce();
    expect(await screen.findByText("Overview page")).toBeInTheDocument();
  });

  it("does nothing, rather than throw, under a plain router", () => {
    render(
      <MemoryRouter>
        <LeaveGuard when what="the numbers" />
      </MemoryRouter>,
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
