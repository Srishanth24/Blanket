export const CATEGORIES = ["BLANKET", "JACKET", "SWEATER"];
export const URGENCIES = ["LOW", "MEDIUM", "HIGH", "CRITICAL"];
export const AREAS = ["Gachibowli", "Hitech City", "Madhapur", "Kondapur", "Secunderabad"];
export const ROLES = ["DONOR", "SHELTER", "VOLUNTEER", "ADMIN"];

export const URGENCY_WEIGHT = { LOW: 1, MEDIUM: 2, HIGH: 3, CRITICAL: 4 };

export const DEMO_USERS = [
  {
    userId: "usr_asha",
    name: "Asha Rao",
    email: "asha@gachibowli-centre.example",
    role: "DONOR",
    area: "Gachibowli",
    org: "Gachibowli Collection Centre",
  },
  {
    userId: "usr_priya",
    name: "Priya Menon",
    email: "priya@madhapur-point.example",
    role: "DONOR",
    area: "Madhapur",
    org: "Madhapur Donation Point",
  },
  {
    userId: "usr_imran",
    name: "Imran Qureshi",
    email: "imran@hitec-shelter.example",
    role: "SHELTER",
    area: "Hitech City",
    org: "Hitech Night Shelter",
  },
  {
    userId: "usr_meera",
    name: "Meera Iyer",
    email: "meera@volunteer.example",
    role: "VOLUNTEER",
    area: "Gachibowli",
    org: "Independent volunteer",
  },
  {
    userId: "usr_kabir",
    name: "Kabir Singh",
    email: "kabir@volunteer.example",
    role: "VOLUNTEER",
    area: "Kondapur",
    org: "Independent volunteer",
  },
  {
    userId: "usr_admin",
    name: "Nila Reddy",
    email: "admin@blanketrun.example",
    role: "ADMIN",
    area: "Hyderabad",
    org: "Blanket Run",
  },
];

export function categoryAreaKey(category, area) {
  return `${category}#${area}`;
}

export function compatibleAreas(area) {
  if (AREAS.includes(area)) return AREAS;
  return [area];
}
