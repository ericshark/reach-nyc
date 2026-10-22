import { Bike, CarFront, Footprints, TramFront } from "lucide-react";
import type { TravelMode } from "@reach/engine";
import { useApp } from "../../state/store.ts";

export const MODES: { id: TravelMode; label: string; icon: typeof Bike }[] = [
  { id: "walk", label: "Walk", icon: Footprints },
  { id: "bike", label: "Bike", icon: Bike },
  { id: "transit", label: "Transit", icon: TramFront },
  { id: "car", label: "Drive", icon: CarFront },
];

export function ModeSelector() {
  const mode = useApp((s) => s.mode);
  return (
    <div className="segmented" role="group" aria-label="Travel mode">
      {MODES.map(({ id, label, icon: Icon }) => (
        <button key={id} type="button" aria-pressed={mode === id} onClick={() => useApp.setState({ mode: id })}>
          <Icon size={18} strokeWidth={1.9} aria-hidden />
          {label}
        </button>
      ))}
    </div>
  );
}
