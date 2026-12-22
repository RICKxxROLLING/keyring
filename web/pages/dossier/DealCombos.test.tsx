// web/pages/dossier/DealCombos.test.tsx — the sliders and the combination finder.
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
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

async function setValue(user: User, label: RegExp | string, value: string): Promise<void> {
  const input = screen.getByLabelText(label);
  await user.clear(input);
  await user.type(input, value);
  await user.tab();
}

const slider = (name: string): HTMLInputElement => screen.getByRole("slider", { name });
const slide = (name: string, value: number): void => {
  fireEvent.change(slider(name), { target: { value: String(value) } });
};

describe("the sliders", () => {
  it("move the plan, both ways, and can be put back", async () => {
    const user = userEvent.setup();
    renderDeal();
    await screen.findByRole("slider", { name: "Slide the purchase price" });
    const before = (screen.getByLabelText(/^Purchase price/) as HTMLInputElement).value;

    slide("Slide the purchase price", Number(slider("Slide the purchase price").min));
    expect(screen.getByLabelText(/^Purchase price/)).not.toHaveValue(before);
    slide("Slide the down payment", 35);
    expect(screen.getByLabelText(/^Down payment \(%\)/)).toHaveValue("35");
    expect(screen.getByText("Unsaved changes.")).toBeInTheDocument();

    await setValue(user, /^Monthly rent/, "9000");
    expect(slider("Slide the monthly rent").value).toBe("900000");

    await user.click(screen.getByRole("button", { name: "Put these back to the saved numbers" }));
    expect(screen.getByLabelText(/^Purchase price/)).toHaveValue(before);
    expect(screen.queryByText("Unsaved changes.")).not.toBeInTheDocument();
  });

  it("keep their ends still while they are dragged", async () => {
    renderDeal();
    const { min, max } = await screen.findByRole<HTMLInputElement>("slider", { name: "Slide the purchase price" });
    slide("Slide the purchase price", Number(max));
    slide("Slide the purchase price", Number(min));
    expect(slider("Slide the purchase price")).toMatchObject({ min, max });
  });

  it("change plan B alone while it is on screen", async () => {
    const user = userEvent.setup();
    renderDeal();
    await user.click(await screen.findByRole("button", { name: "+ Compare a plan B" }));
    await user.click(screen.getByRole("button", { name: "Start plan B" }));
    slide("Slide the down payment", 45);
    const cmp = screen.getByRole("region", { name: "Plan A against plan B" });
    expect(within(cmp).getByText("45%")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Plan A/ }));
    expect(slider("Slide the down payment").value).not.toBe("45");
  });

  it("have no down payment to slide without a mortgage", async () => {
    const user = userEvent.setup();
    renderDeal();
    await user.click(await screen.findByRole("button", { name: "All cash" }));
    expect(slider("Slide the down payment")).toBeDisabled();
  });
});

describe("the combination finder", () => {
  async function open(user: User): Promise<void> {
    await screen.findByRole("slider", { name: "Slide the purchase price" });
    await setValue(user, /^Purchase price/, "400000");
    await setValue(user, /^Monthly rent/, "4200");
    await user.click(screen.getByRole("button", { name: "Set it up" }));
  }

  it("finds a combination and puts it on the page, then notices later changes", async () => {
    const user = userEvent.setup();
    renderDeal();
    await open(user);
    expect(screen.getByLabelText("Price from")).toHaveValue("360,000");
    await user.click(screen.getByRole("button", { name: "Find the best" }));

    expect(await screen.findByText(/^Best: \$360,000, .*down, renting at/, {}, { timeout: 12_000 })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Use this combination" }));
    expect(screen.getByLabelText(/^Purchase price/)).toHaveValue("360,000");
    // Using it is not a change to what it was worked out from.
    expect(screen.queryByText(/changed since this ran/)).not.toBeInTheDocument();

    await setValue(user, /^Vacancy rate/, "20");
    expect(screen.getByText(/changed since this ran/)).toBeInTheDocument();
  });

  it("says when the money up front rules everything out", async () => {
    const user = userEvent.setup();
    renderDeal();
    await open(user);
    await setValue(user, "Most money up front (0 = no limit)", "5000");
    await user.click(screen.getByRole("button", { name: "Find the best" }));
    expect(await screen.findByText(/needs more money up front than your limit/)).toBeInTheDocument();
  });

  it("does not offer a return on cash when the credit line pays for all of it", async () => {
    const user = userEvent.setup();
    renderDeal();
    await open(user);
    await user.click(screen.getByRole("button", { name: "Credit line (SBLOC)" }));
    expect(screen.getByRole("option", { name: /Highest return on your cash/ })).toBeDisabled();
  });
});
