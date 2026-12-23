import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import DataTable from "../../src/components/DataTable";
import FilterBar from "../../src/components/FilterBar";
import VisualCard from "../../src/components/VisualCard";
import { resolveVisual } from "../../src/lib/filters";
import { acuityVisual, registry } from "./fixtures";

describe("DataTable", () => {
  it("shows withheld cells as text without numbers, with status icons labelled", () => {
    render(<DataTable visual={acuityVisual()} />);
    const table = screen.getByRole("table");
    const esi4 = within(table).getByText("ESI 4").closest("tr")!;
    expect(within(esi4).getAllByText("Suppressed")).toHaveLength(2);
    expect(esi4.textContent!.replace("ESI 4", "")).not.toMatch(/\d/);
    expect(within(table).getByText("Within target")).toHaveClass("sr-only");
  });
});

describe("FilterBar", () => {
  const filters = [
    { dimension: "acuity", label: "Triage acuity", description: "", values: [{ value: "ESI_2", label: "ESI 2", slice: "a" }] },
    { dimension: "shift", label: "Shift", description: "", values: [{ value: "DAY", label: "Day", slice: "b" }] },
  ];
  it("offers only governed values, no date control, and the active filter as a removable chip", async () => {
    const onChange = vi.fn();
    render(<FilterBar filters={filters} active={{ dimension: "acuity", value: "ESI_2" }} onChange={onChange} />);
    expect(screen.queryByLabelText(/date|month|year|week/i)).toBeNull();
    expect(screen.getByTestId("filter-chip")).toHaveTextContent("Triage acuity: ESI 2");
    // One way to clear a single filter: the chip itself (no separate Reset button, no instruction sentence).
    expect(screen.queryByRole("button", { name: "Reset filters" })).toBeNull();
    await userEvent.selectOptions(screen.getByLabelText("Shift"), "DAY");
    expect(onChange).toHaveBeenLastCalledWith({ dimension: "shift", value: "DAY" });
    await userEvent.click(screen.getByRole("button", { name: "Clear filter", description: "Triage acuity: ESI 2" }));
    expect(onChange).toHaveBeenLastCalledWith(null);
  });
  it("shows one page-level hint when no filter is active, and nothing on pages without filters", () => {
    const { container, rerender } = render(<FilterBar filters={filters} active={null} onChange={() => {}} />);
    expect(screen.getByText("Tip: Select a chart category to filter compatible visuals.")).toBeInTheDocument();
    rerender(<FilterBar filters={[]} active={null} onChange={() => {}} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe("VisualCard", () => {
  it("labels how a chart responds to the filter and offers the table from its menu", async () => {
    const resolved = resolveVisual(acuityVisual(), { dimension: "shift", value: "DAY" }, null);
    render(<VisualCard resolved={resolved} registry={registry} tokens={registry.design_tokens} crossFilter="acuity" activeFilter={{ dimension: "shift", value: "DAY" }} onFilter={() => {}} />);
    // One title (no eyebrow + question + title); the governed question stays in the card details.
    expect(screen.getByRole("heading", { name: "ED length of stay by acuity" })).toBeInTheDocument();
    expect(screen.queryByText("Do higher-acuity patients stay longer?")).toBeNull();
    expect(screen.getByTestId("mode-badge")).toHaveTextContent("Not filtered");
    expect(screen.getByTestId("mode-badge")).toHaveTextContent("Too few stays.");
    // No Chart/Table buttons, no per-card filter instruction, no "Why this chart".
    expect(screen.queryByRole("button", { name: "Table" })).toBeNull();
    expect(screen.queryByText(/Click a category/)).toBeNull();
    expect(screen.queryByText("Why this chart")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "More options: ED length of stay by acuity" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "View data" }));
    expect(screen.getByRole("table")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "More options: ED length of stay by acuity" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Details and limitations" }));
    expect(screen.getByTestId("card-details")).toHaveTextContent("Do higher-acuity patients stay longer?");
  });
});

describe("VisualCard alternate views", () => {
  it("offers the alternates as a toggle and reports the choice", async () => {
    const onSelect = vi.fn();
    const resolved = resolveVisual(acuityVisual(), null, null);
    render(
      <VisualCard
        resolved={resolved}
        registry={registry}
        tokens={registry.design_tokens}
        crossFilter={null}
        activeFilter={null}
        onFilter={() => {}}
        cardId="ed_los_distribution"
        alternates={{ labels: ["Histogram", "Box plot"], index: 0, onSelect }}
      />,
    );
    const toggle = screen.getByTestId("view-toggle");
    expect(within(toggle).getByRole("button", { name: "Histogram" })).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(within(toggle).getByRole("button", { name: "Box plot" }));
    expect(onSelect).toHaveBeenCalledWith(1);
    expect(screen.getByTestId("visual-card")).toHaveAttribute("data-card", "ed_los_distribution");
  });
});
