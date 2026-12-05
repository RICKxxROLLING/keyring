import { useContext, useState, type ReactElement } from "react";
import { UNSAFE_DataRouterContext, useBlocker } from "react-router-dom";
import { Button } from "./Button";
import { Dialog } from "./Dialog";

/**
 * Asks before you navigate away inside the app while there is unsaved work.
 *
 * Leaving the app altogether (reload, closing the tab) is the page's own
 * beforeunload; this covers the links inside it, such as another tab of the
 * same property, which used to drop the work without a word.
 *
 * useBlocker needs a data router. Under a plain router (component tests
 * render pages in a MemoryRouter) the guard does nothing rather than throw.
 */
export function LeaveGuard(props: {
  when: boolean;
  /** What is unsaved, for the question: "the numbers", "this note". */
  what: string;
  /** Save, then carry on to where you were going. Omit to offer only stay/leave. */
  onSave?: () => Promise<unknown>;
}): ReactElement | null {
  const dataRouter = useContext(UNSAFE_DataRouterContext);
  if (!dataRouter) return null;
  return <Guard {...props} />;
}

function Guard(props: { when: boolean; what: string; onSave?: () => Promise<unknown> }): ReactElement | null {
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      props.when && currentLocation.pathname !== nextLocation.pathname,
  );
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  if (blocker.state !== "blocked") return null;

  return (
    <Dialog open onClose={() => blocker.reset()} title="Leave without saving?">
      <p style={{ margin: "0 0 14px", fontSize: 14, color: "var(--ink-2)" }}>
        You changed {props.what} and haven&apos;t saved. If you leave now, those changes are lost.
      </p>
      {failed && (
        <p role="alert" style={{ margin: "0 0 12px", fontSize: 13, color: "var(--crit)" }}>
          That didn&apos;t save. Stay to see why.
        </p>
      )}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "flex-end" }}>
        <Button type="button" variant="secondary" onClick={() => blocker.reset()}>
          Stay
        </Button>
        <Button type="button" variant="danger" onClick={() => blocker.proceed()}>
          Leave without saving
        </Button>
        {props.onSave && (
          <Button
            type="button"
            disabled={saving}
            onClick={() => {
              setSaving(true);
              setFailed(false);
              props.onSave!().then(
                () => blocker.proceed(),
                () => {
                  setSaving(false);
                  setFailed(true);
                },
              );
            }}
          >
            {saving ? "Saving…" : "Save, then go"}
          </Button>
        )}
      </div>
    </Dialog>
  );
}
