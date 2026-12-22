import type { ReactElement, ReactNode } from "react";
import { Field } from "../../components/Form";
import { MoneyInput } from "../../components/NumericInput";

/** The boxes, figures and table cells the numbers tab's panels are built from. */

export function Panel(props: { title: string; children: ReactNode }): ReactElement {
  return (
    <section
      style={{
        border: "1px solid var(--line)",
        borderRadius: 14,
        background: "var(--panel)",
        padding: "14px 16px 16px",
      }}
    >
      <h3 className="kr-label" style={{ margin: "0 0 10px" }}>
        {props.title}
      </h3>
      {props.children}
    </section>
  );
}

export function Grid(props: { children: ReactNode; columns?: number }): ReactElement {
  return (
    <div
      style={{
        display: "grid",
        gap: 10,
        gridTemplateColumns: props.columns
          ? `repeat(auto-fit, minmax(min(200px, 100%), 1fr))`
          : "repeat(auto-fit, minmax(min(180px, 100%), 1fr))",
      }}
    >
      {props.children}
    </div>
  );
}

/** A headline figure with the plain-English reason it matters underneath. */
export function Stat(props: {
  label: string;
  value: string;
  note: string;
  tone?: "ok" | "bad";
}): ReactElement {
  return (
    <div
      style={{
        border: "1px solid var(--line)",
        borderRadius: 12,
        background: "var(--panel-2)",
        padding: "10px 12px",
      }}
    >
      <span className="kr-label" style={{ display: "block", fontSize: 9 }}>
        {props.label}
      </span>
      <span
        className="kr-tabular"
        style={{
          display: "block",
          fontSize: 21,
          fontWeight: 700,
          margin: "3px 0 2px",
          color: props.tone === "ok" ? "var(--ok)" : props.tone === "bad" ? "var(--crit)" : "var(--ink)",
        }}
      >
        {props.value}
      </span>
      <span style={{ display: "block", fontSize: 11.5, color: "var(--ink-3)" }}>{props.note}</span>
    </div>
  );
}

/** A number the model worked out, shown beside the inputs that produced it. */
export function Derived(props: { label: string; value: string; strong?: boolean }): ReactElement {
  return (
    <div
      style={{
        display: "flex",
        justifyContent: "space-between",
        gap: 10,
        padding: "5px 0",
        fontSize: 13,
        fontWeight: props.strong ? 700 : 400,
        color: props.strong ? "var(--ink)" : "var(--ink-2)",
      }}
    >
      <span>{props.label}</span>
      <span className="kr-tabular">{props.value}</span>
    </div>
  );
}

export function Note(props: { children: ReactNode }): ReactElement {
  return (
    <p style={{ margin: "10px 0 0", fontSize: 12, lineHeight: 1.5, color: "var(--ink-3)" }}>
      {props.children}
    </p>
  );
}

export function Money(props: { label: string; value: number; onChange: (cents: number) => void }): ReactElement {
  return (
    <Field label={props.label}>
      <MoneyInput valueCents={props.value} onChange={props.onChange} />
    </Field>
  );
}

export function Th(props: { children: ReactNode; align?: "right" }): ReactElement {
  return (
    <th className="kr-label" style={{ textAlign: props.align ?? "left", padding: "6px 8px", fontSize: 9 }}>
      {props.children}
    </th>
  );
}

export function Td(props: { children: ReactNode; align?: "right"; tone?: "ok" | "bad" }): ReactElement {
  return (
    <td
      className={props.align === "right" ? "kr-tabular" : undefined}
      style={{
        textAlign: props.align ?? "left",
        padding: "6px 8px",
        color: props.tone === "ok" ? "var(--ok)" : props.tone === "bad" ? "var(--crit)" : "var(--ink)",
      }}
    >
      {props.children}
    </td>
  );
}
