import {
  Apple,
  BookOpen,
  Coffee,
  Dumbbell,
  GraduationCap,
  HeartPulse,
  Hospital,
  Pill,
  School,
  ShoppingBag,
  Store,
  Theater,
  Trees,
  Utensils,
  Wine,
  Baby,
  type LucideIcon,
} from "lucide-react";

/**
 * Sixteen categories fold into six color families (categorical slots 2–7 of the validated
 * palette; blue is reserved for travel time). Within a family, icons and labels carry identity.
 */
export const FAMILIES = {
  food: { label: "Food", light: "#eb6834", dark: "#d95926" },
  health: { label: "Health", light: "#e34948", dark: "#e66767" },
  parks: { label: "Parks", light: "#008300", dark: "#1baf7a" },
  learning: { label: "Learning", light: "#6250d6", dark: "#9085e9" },
  shopping: { label: "Shopping", light: "#eda100", dark: "#c98500" },
  leisure: { label: "Leisure", light: "#e87ba4", dark: "#d55181" },
} as const;
export type Family = keyof typeof FAMILIES;

export const CATEGORY_INFO: Record<string, { family: Family; icon: LucideIcon }> = {
  grocery: { family: "food", icon: Apple },
  convenience: { family: "food", icon: Store },
  restaurant: { family: "food", icon: Utensils },
  cafe: { family: "food", icon: Coffee },
  bar: { family: "food", icon: Wine },
  pharmacy: { family: "health", icon: Pill },
  health: { family: "health", icon: HeartPulse },
  hospital: { family: "health", icon: Hospital },
  park: { family: "parks", icon: Trees },
  school: { family: "learning", icon: School },
  library: { family: "learning", icon: BookOpen },
  childcare: { family: "learning", icon: Baby },
  college: { family: "learning", icon: GraduationCap },
  shopping: { family: "shopping", icon: ShoppingBag },
  culture: { family: "leisure", icon: Theater },
  gym: { family: "leisure", icon: Dumbbell },
};

export const CATEGORY_COLORS = FAMILIES;

export function categoryColor(id: string, dark = document.documentElement.dataset.theme === "dark"): string {
  const family = FAMILIES[CATEGORY_INFO[id]?.family ?? "food"];
  return dark ? family.dark : family.light;
}

/** The everyday essentials shown by default. */
export const DEFAULT_CATEGORIES = ["grocery", "pharmacy", "health", "park", "school"];
