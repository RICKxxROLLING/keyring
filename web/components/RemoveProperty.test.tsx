// web/components/RemoveProperty.test.tsx — deleting a property you hold.
//
// The ask: "no way to remove a property on mobile". There was no way on any
// screen for an owned property; the details dialog now carries one, owner-only,
// behind a typed-name confirmation.
import { describe, expect, it } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { http, HttpResponse } from "msw";
import type { PropertyView } from "../../shared/types";
import { server } from "../mocks/server";
import * as fx from "../mocks/fixtures";
import { SessionProvider } from "../lib/session";
import { RemovePropertySection } from "./RemoveProperty";

const OWNED = "prp_00000001";
const property = (): PropertyView => fx.properties.find((x) => x.id === OWNED)!;

function renderSection(onRemoved: () => void = () => {}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[`/p/${OWNED}`]}>
        <SessionProvider>
          <Routes>
            <Route
              path="/p/:propertyId"
              element={<RemovePropertySection property={property()} onRemoved={onRemoved} />}
            />
            <Route path="/" element={<p>The keyring</p>} />
          </Routes>
        </SessionProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("RemovePropertySection", () => {
  it("deletes only after the name is typed, then returns to the ring", async () => {
    let deletes = 0;
    server.use(
      http.delete(`/api/properties/${OWNED}`, () => {
        deletes += 1;
        return HttpResponse.json({ ok: true, data: { id: OWNED, deleted: true } });
      }),
    );
    let removed = false;
    renderSection(() => {
      removed = true;
    });

    await userEvent.click(await screen.findByRole("button", { name: "Delete property…" }));
    const confirm = screen.getByRole("button", { name: "Delete it for good" });
    expect(confirm).toBeDisabled();

    await userEvent.type(screen.getByLabelText(/to confirm/), "Maple Street");
    expect(confirm).toBeDisabled();
    await userEvent.type(screen.getByLabelText(/to confirm/), " duplex");
    expect(confirm).toBeEnabled();
    expect(deletes).toBe(0);

    await userEvent.click(confirm);
    expect(await screen.findByText("The keyring")).toBeInTheDocument();
    expect(deletes).toBe(1);
    expect(removed).toBe(true);
  });

  it("cancel backs out without sending anything", async () => {
    let deletes = 0;
    server.use(
      http.delete(`/api/properties/${OWNED}`, () => {
        deletes += 1;
        return HttpResponse.json({ ok: true, data: { id: OWNED, deleted: true } });
      }),
    );
    renderSection();
    await userEvent.click(await screen.findByRole("button", { name: "Delete property…" }));
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "Delete property…" })).toBeInTheDocument();
    expect(deletes).toBe(0);
  });

  it("is not offered to someone who is not an owner", async () => {
    server.use(
      http.get("/api/auth/me", () =>
        HttpResponse.json({
          ok: true,
          data: {
            user: { ...fx.users[0]!, role: "manager" },
            csrfToken: "mock-csrf-token",
            expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
            serverTime: new Date().toISOString(),
            timezone: "America/New_York",
          },
        }),
      ),
    );
    const { container } = renderSection();
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });
});
