// web/pages/dossier/DealSliders.test.tsx — the sliders and the stress test.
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

  it("say where the deal works, and shift as another number moves", async () => {
    const user = userEvent.setup();
    renderDeal();
    await screen.findByRole("slider", { name: "Slide the purchase price" });
    await setValue(user, /^Purchase price/, "300000");
    await setValue(user, /^Monthly rent/, "4200");
    const zones = (): string => slider("Slide the purchase price").parentElement!.textContent!;
    const before = zones();
    expect(before).toMatch(/Loses money from \$/);
    slide("Slide the monthly rent", 5_000_00);
    expect(zones()).not.toBe(before);
  });

  it("have no down payment to slide without a mortgage", async () => {
    const user = userEvent.setup();
    renderDeal();
    await user.click(await screen.findByRole("button", { name: "All cash" }));
    expect(slider("Slide the down payment")).toBeDisabled();
    expect(slider("Slide the down payment").parentElement).not.toHaveTextContent(/Profitable|Tight|Loses money/);
  });
});

describe("the stress test", () => {
  const panel = (): HTMLElement => screen.getByRole("heading", { name: "Stress test" }).closest("section")!;
  const rate = (): number => Number(/in (\d+)% of/.exec(panel().textContent!)![1]);

  async function open(user: User): Promise<void> {
    await screen.findByRole("heading", { name: "Stress test" });
    await setValue(user, /^Purchase price/, "300000");
    await setValue(user, /^Monthly rent/, "4600");
  }

  it("passes a sound deal and fails it as the sliders ruin it", async () => {
    const user = userEvent.setup();
    renderDeal();
    await open(user);
    expect(within(panel()).getByText("Pass")).toBeInTheDocument();
    const before = rate();
    slide("Slide the monthly rent", 3_000_00);
    expect(within(panel()).getByText("Fail")).toBeInTheDocument();
    expect(rate()).toBeLessThan(before);
  });

  it("lets the bar and the swings be changed", async () => {
    const user = userEvent.setup();
    renderDeal();
    await open(user);
    const before = rate();
    await setValue(user, "Least cash flow that counts / mo", "5000");
    expect(within(panel()).getByText("Fail")).toBeInTheDocument();
    await setValue(user, "Must pass this often (%)", "0");
    expect(within(panel()).getByText("Pass")).toBeInTheDocument();
    await setValue(user, "Least cash flow that counts / mo", "0");
    await setValue(user, "Rent (±%)", "60");
    expect(rate()).toBeLessThan(before);
  });

  it("asks for a price and rent before judging anything", async () => {
    const user = userEvent.setup();
    renderDeal();
    await open(user);
    await setValue(user, /^Monthly rent/, "0");
    expect(within(panel()).getByText(/Enter a price and a rent/)).toBeInTheDocument();
  });
});
