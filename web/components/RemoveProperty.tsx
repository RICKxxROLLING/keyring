import { useState, type ReactElement } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { PropertyView } from "../../shared/types";
import { apiDelete, ApiClientError } from "../lib/api";
import { qk } from "../lib/query";
import { useOptionalSession } from "../lib/session";
import { Button } from "./Button";
import { ErrorNotice, Field, TextInput } from "./Form";

/**
 * Deleting a property, at the foot of its details dialog.
 *
 * Before this the only delete in the UI was on a prospect's banner, after it
 * had been passed on — a property you held could not be removed at all, on any
 * screen. The details dialog is reachable from every property's header on
 * phones and desktops alike, so this is where it goes.
 *
 * Owners only, because the server reserves DELETE /api/properties/:id to
 * owners. Two steps, and the second asks for the property's name typed out:
 * this cascades to every unit, lease, payment, note and file on it, and there
 * is no undo short of restoring a backup.
 */
export function RemovePropertySection({
  property,
  onRemoved,
}: {
  property: PropertyView;
  onRemoved: () => void;
}): ReactElement | null {
  const isOwner = useOptionalSession()?.session?.user.role === "owner";
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [confirming, setConfirming] = useState(false);
  const [typed, setTyped] = useState("");

  const remove = useMutation({
    mutationFn: () => apiDelete<unknown>(`/api/properties/${property.id}`),
    onSuccess: () => {
      queryClient.removeQueries({ queryKey: qk.dossier(property.id) });
      void queryClient.invalidateQueries({ queryKey: qk.dashboard });
      void queryClient.invalidateQueries({ queryKey: qk.properties });
      onRemoved();
      void navigate("/");
    },
  });

  if (!isOwner) return null;

  const matches = typed.trim().toLowerCase() === property.name.trim().toLowerCase();
  const isProspect = property.stage === "prospect" && property.archivedAt === null;

  return (
    <section
      aria-labelledby="remove-property-heading"
      style={{
        marginTop: 28,
        paddingTop: 18,
        borderTop: "1px solid var(--line)",
      }}
    >
      <h3 id="remove-property-heading" style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>
        Remove this property
      </h3>
      <p style={{ margin: "6px 0 0", fontSize: 13, color: "var(--ink-2)" }}>
        Deletes {property.name} and everything on it: units, tenants, leases, rent, expenses,
        numbers, notes, photos and files. This can't be undone.
        {isProspect &&
          " If you just decided not to buy it, “We passed on it” on its banner takes it off the ring and keeps the numbers."}
      </p>

      {remove.isError && (
        <div style={{ marginTop: 12 }}>
          <ErrorNotice
            message={
              remove.error instanceof ApiClientError
                ? remove.error.message
                : "Couldn't delete this property."
            }
          />
        </div>
      )}

      {!confirming ? (
        <div style={{ marginTop: 12 }}>
          <Button type="button" variant="danger" onClick={() => setConfirming(true)}>
            Delete property…
          </Button>
        </div>
      ) : (
        <div style={{ marginTop: 12 }}>
          <Field label={`Type "${property.name}" to confirm`}>
            <TextInput
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
            />
          </Field>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 12 }}>
            <Button
              type="button"
              variant="danger"
              disabled={!matches || remove.isPending}
              onClick={() => remove.mutate()}
            >
              {remove.isPending ? "Deleting…" : "Delete it for good"}
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setConfirming(false);
                setTyped("");
              }}
            >
              Cancel
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
