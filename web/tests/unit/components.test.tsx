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
  it("offers only governed values, no date control, and a reset", async () => {
    const onChange = vi.fn();
    render(<FilterBar filters={filters} active={{ dimension: "acuity", value: "ESI_2" }} onChange={onChange} />);
    expect(screen.queryByLabelText(/date|month|year|week/i)).toBeNull();
    expect(screen.getByText(/Filtered to/)).toHaveTextContent("Triage acuity: ESI 2");
    await userEvent.selectOptions(screen.getByLabelText("Shift"), "DAY");
    expect(onChange).toHaveBeenLastCalledWith({ dimension: "shift", value: "DAY" });
    await userEvent.click(screen.getByRole("button", { name: "Reset filters" }));
    expect(onChange).toHaveBeenLastCalledWith(null);
  });
});

describe("VisualCard", () => {
  it("labels how a chart responds to the filter and offers a table view", async () => {
    const resolved = resolveVisual(acuityVisual(), { dimension: "shift", value: "DAY" }, null);
    render(<VisualCard resolved={resolved} registry={registry} tokens={registry.design_tokens} crossFilter="acuity" activeFilter={{ dimension: "shift", value: "DAY" }} onFilter={() => {}} />);
    expect(screen.getByRole("heading", { name: "Do higher-acuity patients stay longer?" })).toBeInTheDocument();
    expect(screen.getByTestId("mode-badge")).toHaveTextContent("All records");
    expect(screen.getByTestId("mode-badge")).toHaveTextContent("Too few stays.");
    await userEvent.click(screen.getByRole("button", { name: "Table" }));
    expect(screen.getByRole("table")).toBeInTheDocument();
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
