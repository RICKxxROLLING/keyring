// web/components/LeaveGuard.test.tsx — asking before in-app navigation drops unsaved work.
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, Link, RouterProvider, MemoryRouter } from "react-router-dom";
import { LeaveGuard } from "./LeaveGuard";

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
