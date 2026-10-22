import type { PlaceCategory } from "@reach/engine";

export const CATEGORIES: PlaceCategory[] = [
  { id: "grocery", label: "Groceries", essential: true },
  { id: "pharmacy", label: "Pharmacies", essential: true },
  { id: "health", label: "Clinics & doctors", essential: true },
  { id: "hospital", label: "Hospitals", essential: true },
  { id: "park", label: "Parks", essential: true },
  { id: "school", label: "Schools", essential: true },
  { id: "library", label: "Libraries", essential: true },
  { id: "childcare", label: "Childcare & pre-K", essential: false },
  { id: "convenience", label: "Delis & convenience", essential: false },
  { id: "restaurant", label: "Restaurants", essential: false },
  { id: "cafe", label: "Cafés", essential: false },
  { id: "bar", label: "Bars & nightlife", essential: false },
  { id: "gym", label: "Gyms & fitness", essential: false },
  { id: "shopping", label: "Shopping", essential: false },
  { id: "culture", label: "Arts & culture", essential: false },
  { id: "college", label: "Colleges", essential: false },
];

export type CategoryId =
  | "grocery"
  | "pharmacy"
  | "health"
  | "hospital"
  | "park"
  | "school"
  | "library"
  | "childcare"
  | "convenience"
  | "restaurant"
  | "cafe"
  | "bar"
  | "gym"
  | "shopping"
  | "culture"
  | "college";

export const categoryIndex = (id: CategoryId) => CATEGORIES.findIndex((c) => c.id === id);

const RETAIL = new Set([
  "clothes",
  "shoes",
  "department_store",
  "mall",
  "electronics",
  "books",
  "hardware",
  "doityourself",
  "furniture",
  "variety_store",
  "gift",
  "jewelry",
  "mobile_phone",
  "sports",
  "toys",
  "cosmetics",
  "florist",
  "optician",
  "bicycle",
  "stationery",
  "houseware",
  "pet",
  "second_hand",
  "boutique",
  "fabric",
  "music",
  "video_games",
  "computer",
  "garden_centre",
  "general",
  "wholesale",
  "beauty",
  "hairdresser",
  "laundry",
  "dry_cleaning",
  "bakery",
  "butcher",
  "seafood",
  "wine",
  "alcohol",
  "cheese",
  "confectionery",
  "pastry",
  "tea",
  "spices",
  "frozen_food",
]);

const titleCase = (value: string) => value.replaceAll("_", " ").replace(/^\w/, (c) => c.toUpperCase());

/** Category and display kind for an OpenStreetMap feature, or null when not a destination we track. */
export function classifyOsm(tags: Record<string, string>): { category: CategoryId; kind: string } | null {
  const { amenity, shop, leisure, tourism, healthcare } = tags;
  if (shop === "supermarket") return { category: "grocery", kind: "Supermarket" };
  if (shop === "grocery" || shop === "greengrocer" || shop === "health_food" || shop === "organic")
    return { category: "grocery", kind: shop === "greengrocer" ? "Produce market" : "Grocery store" };
  if (amenity === "marketplace") return { category: "grocery", kind: "Market" };
  if (shop === "convenience" || shop === "deli") return { category: "convenience", kind: shop === "deli" ? "Deli" : "Convenience store" };
  if (amenity === "pharmacy" || shop === "chemist" || healthcare === "pharmacy") return { category: "pharmacy", kind: "Pharmacy" };
  if (amenity === "hospital" || healthcare === "hospital") return { category: "hospital", kind: tags.emergency === "yes" ? "Hospital with ER" : "Hospital" };
  if (amenity === "clinic" || healthcare === "clinic" || healthcare === "centre") return { category: "health", kind: "Clinic" };
  if (amenity === "doctors" || healthcare === "doctor") return { category: "health", kind: "Doctor" };
  if (amenity === "dentist" || healthcare === "dentist") return { category: "health", kind: "Dentist" };
  if (healthcare === "urgent_care" || tags["healthcare:speciality"] === "urgent_care") return { category: "health", kind: "Urgent care" };
  if (amenity === "school") return { category: "school", kind: "School" };
  if (amenity === "library") return { category: "library", kind: "Library" };
  if (amenity === "kindergarten" || amenity === "childcare") return { category: "childcare", kind: "Childcare" };
  if (amenity === "university" || amenity === "college") return { category: "college", kind: amenity === "university" ? "University" : "College" };
  if (amenity === "restaurant" || amenity === "food_court")
    return { category: "restaurant", kind: tags.cuisine ? titleCase(tags.cuisine.split(";")[0]) : "Restaurant" };
  if (amenity === "fast_food") return { category: "restaurant", kind: "Fast food" };
  if (amenity === "cafe" || shop === "coffee") return { category: "cafe", kind: "Café" };
  if (amenity === "bar" || amenity === "pub" || amenity === "biergarten") return { category: "bar", kind: amenity === "pub" ? "Pub" : "Bar" };
  if (amenity === "nightclub") return { category: "bar", kind: "Nightclub" };
  if (leisure === "fitness_centre") return { category: "gym", kind: "Gym" };
  if (leisure === "sports_centre") return { category: "gym", kind: "Sports center" };
  if (amenity === "cinema") return { category: "culture", kind: "Cinema" };
  if (amenity === "theatre") return { category: "culture", kind: "Theater" };
  if (amenity === "arts_centre") return { category: "culture", kind: "Arts center" };
  if (amenity === "music_venue") return { category: "culture", kind: "Music venue" };
  if (tourism === "museum") return { category: "culture", kind: "Museum" };
  if (tourism === "gallery") return { category: "culture", kind: "Gallery" };
  if (shop && RETAIL.has(shop)) return { category: "shopping", kind: titleCase(shop) };
  return null;
}

export const PARK_KINDS: Record<string, string> = {
  "Flagship Park": "Major park",
  "Community Park": "Park",
  "Neighborhood Park": "Neighborhood park",
  "Nature Area": "Nature area",
  Playground: "Playground",
  "Jointly Operated Playground": "Playground",
  "Recreational Field/Courts": "Fields & courts",
  "Waterfront Facility": "Waterfront park",
  Garden: "Community garden",
  "Triangle/Plaza": "Plaza",
  Mall: "Promenade",
  "Historic House Park": "Historic house park",
};
