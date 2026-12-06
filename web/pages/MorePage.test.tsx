// web/pages/MorePage.test.tsx — the phone's way to what the desktop rail holds.
//
// The ask: "There's no way to access admin controls on a mobile device." The
// rail only shows at lg, and it was the only link to Admin.
import { describe, expect, it } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { http, HttpResponse } from "msw";
import { server } from "../mocks/server";
import * as fx from "../mocks/fixtures";
import { SessionProvider } from "../lib/session";
import { MorePage } from "./MorePage";

function renderMore() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/more"]}>
        <SessionProvider>
          <MorePage />
        </SessionProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("MorePage", () => {
  it("links an owner to Admin, Settings, Vendors and Log out", async () => {
    renderMore();
    expect(await screen.findByRole("link", { name: /^Admin/ })).toHaveAttribute("href", "/admin");
    expect(screen.getByRole("link", { name: /^Settings/ })).toHaveAttribute("href", "/settings");
    expect(screen.getByRole("link", { name: /^Vendors/ })).toHaveAttribute("href", "/vendors");
    expect(screen.getByRole("button", { name: "Log out" })).toBeInTheDocument();
  });

  it("leaves Admin out for someone who is not an owner", async () => {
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
    renderMore();
    await screen.findByRole("link", { name: /^Settings/ });
    await waitFor(() => expect(screen.queryByRole("link", { name: /^Admin/ })).not.toBeInTheDocument());
  });
});
