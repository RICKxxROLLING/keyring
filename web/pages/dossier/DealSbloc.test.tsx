// web/pages/dossier/DealSbloc.test.tsx — the credit line on the numbers tab.
import { describe, expect, it } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { http, HttpResponse } from "msw";
import { server } from "../../mocks/server";
import { DossierPage } from "../DossierPage";
import { DealTab } from "./DealTab";

function renderDeal(propertyId = "prp_00000006") {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[`/p/${propertyId}/deal`]}>
        <Routes>
          <Route path="/p/:propertyId" element={<DossierPage />}>
            <Route path="deal" element={<DealTab />} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

type User = ReturnType<typeof userEvent.setup>;

async function setValue(user: User, label: RegExp, value: string): Promise<void> {
  const input = screen.getByLabelText(label);
  await user.clear(input);
  await user.type(input, value);
  await user.tab();
}

describe("funding the upfront money from a credit line", () => {
  it("is off until picked, then shows its terms and results", async () => {
    const user = userEvent.setup();
    renderDeal();
    const pick = await screen.findByRole("button", { name: "Credit line (SBLOC)" });
    expect(screen.queryByRole("heading", { name: "The credit line" })).not.toBeInTheDocument();

    await user.click(pick);
    const panel = screen.getByRole("heading", { name: "The credit line" }).closest("section")!;
    expect(within(panel).getByText("enter the investments you'd pledge")).toBeInTheDocument();
    expect(screen.getByText("none of your own cash is in")).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "Credit line (interest)" })).toBeInTheDocument();
    expect(screen.queryByLabelText(/^Years to pay it off/)).not.toBeInTheDocument();
  });

  it("warns when the deal needs more than the line allows", async () => {
    const user = userEvent.setup();
    renderDeal();
    await user.click(await screen.findByRole("button", { name: "Credit line (SBLOC)" }));
    await setValue(user, /^Investments pledged/, "50000");
    expect(screen.getByRole("alert")).toHaveTextContent(/more than the line allows/);
    await setValue(user, /^Investments pledged/, "2000000");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("counts the investments' growth against the interest, everywhere the line shows", async () => {
    const user = userEvent.setup();
    renderDeal();
    await user.click(await screen.findByRole("button", { name: "Credit line (SBLOC)" }));
    await setValue(user, /^Credit line rate \(%\)/, "7");
    const panel = screen.getByRole("heading", { name: "The credit line" }).closest("section")!;
    expect(panel).toHaveTextContent(/which covers the line's/);
    await setValue(user, /^Your investments earn now/, "-10");
    await setValue(user, /^Settling to/, "4");
    expect(panel).toHaveTextContent(/which does not cover the line's/);
    const stress = screen.getByRole("heading", { name: "Stress test" }).closest("section")!;
    expect(stress).toHaveTextContent(/start at the -10% a year they earn now, settle to 4%/);
  });

  it("gives the sliders a color above green when the rent pays the line too", async () => {
    const user = userEvent.setup();
    renderDeal();
    const rent = await screen.findByRole("slider", { name: "Slide the monthly rent" });
    expect(rent.parentElement).not.toHaveTextContent(/pays the line/);
    await user.click(screen.getByRole("button", { name: "Credit line (SBLOC)" }));
    await setValue(user, /^Purchase price/, "300000");
    await setValue(user, /^Monthly rent/, "4200");
    const zones = screen.getByRole("slider", { name: "Slide the monthly rent" }).parentElement!;
    expect(zones).toHaveTextContent(/Profitable with growth \$.*Rent pays the line too from \$/);
  });

  it("charges own cash for the growth it gives up", async () => {
    const user = userEvent.setup();
    renderDeal();
    const now = await screen.findByLabelText(/^Your investments earn now/);
    expect(now).toBeInTheDocument();
    const panel = screen.getByRole("heading", { name: /^Ten years/ }).closest("section")!;
    const compared = (): string => within(panel).getByText("Compared with staying invested").parentElement!.textContent!;
    const before = compared();
    await setValue(user, /^Settling to/, "20");
    expect(compared()).not.toBe(before);
    await user.click(screen.getByRole("button", { name: "Credit line (SBLOC)" }));
    expect(within(panel).queryByText("Growth you give up")).not.toBeInTheDocument();
  });

  it("saves the line's terms with the analysis", async () => {
    const user = userEvent.setup();
    let sent: Record<string, unknown> | null = null;
    server.use(
      http.put("/api/properties/:propertyId/deal", async ({ request }) => {
        sent = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ ok: true, data: { version: 1 } });
      }),
    );
    renderDeal("prp_00000005");
    await user.click(await screen.findByRole("button", { name: "Credit line (SBLOC)" }));
    await setValue(user, /^Share from the line/, "80");
    await setValue(user, /^Credit line rate/, "6.75");
    await user.selectOptions(screen.getByLabelText(/^Paying it back/), "pay_down");
    await setValue(user, /^Years to pay it off/, "7");
    await setValue(user, /^Your investments earn now/, "-4.5");
    await setValue(user, /^Settling to/, "9");
    await user.click(screen.getByRole("button", { name: "Save this analysis" }));
    await waitFor(() => expect(sent).not.toBeNull());
    expect(sent).toMatchObject({
      upfrontFunding: "sbloc",
      sblocSharePct: 80,
      sblocRatePct: 6.75,
      sblocRepayment: "pay_down",
      sblocPaydownYears: 7,
      sblocGrowthPct: -4.5,
      sblocGrowthLongRunPct: 9,
    });
  });

  it("can be plan B's only change, and the comparison names it", async () => {
    const user = userEvent.setup();
    renderDeal();
    await user.click(await screen.findByRole("button", { name: "+ Compare a plan B" }));
    await user.click(screen.getByRole("button", { name: "Start plan B" }));
    await user.click(screen.getByRole("button", { name: "Credit line (SBLOC)" }));
    const cmp = screen.getByRole("region", { name: "Plan A against plan B" });
    expect(within(cmp).getByText("Upfront money from")).toBeInTheDocument();
    expect(within(cmp).getByText("Borrowed on the credit line")).toBeInTheDocument();
    expect(within(cmp).getByText("credit line")).toBeInTheDocument();
  });
});
