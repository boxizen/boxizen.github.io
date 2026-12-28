import { geoAzimuthalEqualArea, geoNaturalEarth1, geoPath } from "d3-geo";
import { feature } from "topojson-client";
import type { Topology, GeometryCollection } from "topojson-specification";
import type {
  Feature,
  FeatureCollection,
  Geometry,
  MultiPolygon,
  Polygon,
} from "geojson";
import worldAtlas from "world-atlas/countries-110m.json";

export type RawPlace =
  | string
  | {
      name: string;
      coords?: [number, number];
    };

export interface RawGroup {
  region: string;
  places: RawPlace[];
}

export interface RawTrip {
  year: number;
  periodLabel?: string;
  countryCode: string;
  country: string;
  places?: RawPlace[];
  groups?: RawGroup[];
}

export type CountryStatus = "visited" | "scheduled" | "wishlist";

export type RawWishlistItem =
  | string
  | {
      status?: "scheduled" | "wishlist";
      region?: string;
      year?: number;
      month?: string;
      countryCode: string;
      country: string;
      note?: string;
    };

export interface NormalizedPlace {
  name: string;
  region?: string;
  coords?: [number, number];
}

export interface CountryYearDetail {
  year: number;
  label: string;
  text: string;
  groups?: Array<{ region: string; places: string[] }>;
}

export interface CountryInfo {
  code: string;
  name: string;
  status: CountryStatus;
  colorVar: string;
  inApac: boolean;
  tripCount: number;
  years: number[];
  yearDetails: CountryYearDetail[];
  region?: string;
  wishlistNote?: string;
  wishlistYear?: number;
  wishlistMonth?: string;
}

export interface WishlistItemInfo {
  code: string;
  name: string;
  status: "scheduled" | "wishlist";
  region: string;
  month?: string;
  year?: number;
  note: string;
}

export interface WishlistGroupRow {
  key: string;
  label: string;
  isScheduled: boolean;
  count: number;
  countPadded: string;
  items: WishlistItemInfo[];
}

export interface PolarInsetData {
  code: string;
  name: string;
  status: CountryStatus;
  colorVar: string;
  cx: number;
  cy: number;
  r: number;
  clipR: number;
  labelY: number;
  d: string;
}

export interface TimelineYearItem {
  key: string;
  label: string;
  year: number;
  status: "visited" | "scheduled";
  countryCodes: string[];
  countryNames: string;
  placesSummary: string;
  details: Array<{
    code: string;
    country: string;
    text: string;
  }>;
}

export interface MapCountryPath {
  id: string;
  code: string | null;
  name: string;
  status: CountryStatus | "default";
  colorVar: string | null;
  d: string;
}

export interface MapHitTarget {
  code: string;
  name: string;
  x: number;
  y: number;
  r: number;
  area: number;
}

export interface CountryIndexItem {
  code: string;
  name: string;
  status: CountryStatus;
  colorVar: string;
}

export interface ProjectedPoint {
  x: number;
  y: number;
}

export interface CityMarker {
  id: string;
  name: string;
  countryCode: string;
  years: number[];
  x: number;
  y: number;
}

export interface TravelMapData {
  viewBox: { width: number; height: number };
  stats: {
    countryCount: number;
    placeCount: number;
    scheduledCount: number;
    openWishlistCount: number;
    wishlistCount: number;
    totalDestinations: number;
    visitedPercent: number;
    visitedBarPct: number;
    scheduledBarPct: number;
    scheduledLegendLabel: string;
    yearMin: number | null;
    yearMax: number | null;
    timelineStart: string | null;
    timelineEnd: string | null;
    hasWishlist: boolean;
    hasScheduled: boolean;
  };
  paths: MapCountryPath[];
  hitTargets: MapHitTarget[];
  countryIndex: CountryIndexItem[];
  wishlistGroups: WishlistGroupRow[];
  polarInset: PolarInsetData | null;
  sgMarker: (ProjectedPoint & { status: CountryStatus; colorVar: string }) | null;
  cities: CityMarker[];
  countries: Record<string, CountryInfo>;
  timeline: TimelineYearItem[];
}

/**
 * ISO 3166-1 Alpha-2 -> ISO 3166-1 Numeric (3-digit zero-padded, matching world-atlas countries-110m.json)
 */
export const ISO2_TO_NUMERIC: Record<string, string> = {
  AF: "004",
  AL: "008",
  AQ: "010",
  DZ: "012",
  AO: "024",
  AR: "032",
  AM: "051",
  AU: "036",
  AT: "040",
  AZ: "031",
  BS: "044",
  BD: "050",
  BY: "112",
  BE: "056",
  BZ: "084",
  BJ: "204",
  BT: "064",
  BO: "068",
  BA: "070",
  BW: "072",
  BR: "076",
  BN: "096",
  BG: "100",
  BF: "854",
  BI: "108",
  KH: "116",
  CM: "120",
  CA: "124",
  CF: "140",
  TD: "148",
  CL: "152",
  CN: "156",
  CO: "170",
  CG: "178",
  CD: "180",
  CR: "188",
  CI: "384",
  HR: "191",
  CU: "192",
  CY: "196",
  CZ: "203",
  DK: "208",
  DJ: "262",
  DO: "214",
  EC: "218",
  EG: "818",
  SV: "222",
  GQ: "226",
  ER: "232",
  EE: "233",
  SZ: "748",
  ET: "231",
  FK: "238",
  FJ: "242",
  FI: "246",
  FR: "250",
  GA: "266",
  GM: "270",
  GE: "268",
  DE: "276",
  GH: "288",
  GR: "300",
  GL: "304",
  GT: "320",
  GN: "324",
  GW: "624",
  GY: "328",
  HT: "332",
  HN: "340",
  HU: "348",
  IS: "352",
  IN: "356",
  ID: "360",
  IR: "364",
  IQ: "368",
  IE: "372",
  IL: "376",
  IT: "380",
  JM: "388",
  JP: "392",
  JO: "400",
  KZ: "398",
  KE: "404",
  KP: "408",
  KR: "410",
  KW: "414",
  KG: "417",
  LA: "418",
  LV: "428",
  LB: "422",
  LS: "426",
  LR: "430",
  LY: "434",
  LT: "440",
  LU: "442",
  MG: "450",
  MW: "454",
  MY: "458",
  ML: "466",
  MR: "478",
  MX: "484",
  MD: "498",
  MN: "496",
  ME: "499",
  MA: "504",
  MZ: "508",
  MM: "104",
  NA: "516",
  NP: "524",
  NL: "528",
  NC: "540",
  NZ: "554",
  NI: "558",
  NE: "562",
  NG: "566",
  MK: "807",
  NO: "578",
  OM: "512",
  PK: "586",
  PS: "275",
  PA: "591",
  PG: "598",
  PY: "600",
  PE: "604",
  PH: "608",
  PL: "616",
  PT: "620",
  PR: "630",
  QA: "634",
  RO: "642",
  RU: "643",
  RW: "646",
  SA: "682",
  SN: "686",
  RS: "688",
  SL: "694",
  SG: "702",
  SK: "703",
  SI: "705",
  SB: "090",
  SO: "706",
  ZA: "710",
  SS: "728",
  ES: "724",
  LK: "144",
  SD: "729",
  SR: "740",
  SE: "752",
  CH: "756",
  SY: "760",
  TW: "158",
  TJ: "762",
  TZ: "834",
  TH: "764",
  TL: "626",
  TG: "768",
  TT: "780",
  TN: "788",
  TR: "792",
  TM: "795",
  UG: "800",
  UA: "804",
  AE: "784",
  GB: "826",
  US: "840",
  UY: "858",
  UZ: "860",
  VU: "548",
  VE: "862",
  VN: "704",
  EH: "732",
  YE: "887",
  ZM: "894",
  ZW: "716",
};

const NUMERIC_TO_ISO2: Record<string, string> = Object.fromEntries(
  Object.entries(ISO2_TO_NUMERIC).map(([alpha2, num]) => [num, alpha2]),
);

const SG_COORDS: [number, number] = [103.8198, 1.3521];
const MAP_WIDTH = 820;
const MAP_HEIGHT = 400;

const COUNTRY_COLOR_VAR: Record<string, string> = {
  CN: "var(--map-c-cn)",
  JP: "var(--map-c-jp)",
  KR: "var(--map-c-kr)",
  TH: "var(--map-c-th)",
  ID: "var(--map-c-id)",
  SG: "var(--map-c-sg)",
  NZ: "var(--map-c-nz)",
};

const COUNTRY_INDEX_ORDER = ["CN", "JP", "KR", "TH", "ID", "SG", "NZ"];

const SMALL_COUNTRY_HIT_RADIUS: Record<string, number> = {
  CH: 14,
  KR: 16,
  JP: 18,
  TH: 18,
  NZ: 20,
};

const FALLBACK_TONE_COUNT = 8;

function resolveCountryColorVar(code: string, status: CountryStatus): string {
  if (status === "scheduled") return "var(--map-scheduled)";
  if (status === "wishlist") return "var(--map-wishlist)";
  if (COUNTRY_COLOR_VAR[code]) return COUNTRY_COLOR_VAR[code];
  const hash =
    (code.charCodeAt(0) * 31 + (code.charCodeAt(1) || 0)) % FALLBACK_TONE_COUNT;
  return `var(--map-tone-${hash})`;
}

function normalizePlace(place: RawPlace, region?: string): NormalizedPlace {
  if (typeof place === "string") {
    return { name: place.trim(), region };
  }
  return {
    name: place.name.trim(),
    region,
    coords: place.coords,
  };
}

export function extractTripPlaces(trip: RawTrip): NormalizedPlace[] {
  const out: NormalizedPlace[] = [];
  if (Array.isArray(trip.places)) {
    for (const p of trip.places) out.push(normalizePlace(p));
  }
  if (Array.isArray(trip.groups)) {
    for (const g of trip.groups) {
      for (const p of g.places) out.push(normalizePlace(p, g.region));
    }
  }
  return out;
}

function joinPlaceNames(names: string[]): string {
  return names.join(" · ");
}

export function formatTripSegment(trip: RawTrip): string {
  const parts: string[] = [];
  if (Array.isArray(trip.places) && trip.places.length > 0) {
    parts.push(joinPlaceNames(trip.places.map((p) => normalizePlace(p).name)));
  }
  if (Array.isArray(trip.groups) && trip.groups.length > 0) {
    for (const g of trip.groups) {
      const names = joinPlaceNames(g.places.map((p) => normalizePlace(p).name));
      if (names) parts.push(`${g.region}：${names}`);
    }
  }
  return parts.join(" / ");
}

function filterMetropolitanFrance(
  feat: Feature<Geometry, { name?: string }>,
): Feature<Geometry, { name?: string }> {
  if (feat.geometry.type !== "MultiPolygon") return feat;
  const multi = feat.geometry as MultiPolygon;
  const kept = multi.coordinates.filter((polygon) => {
    const outerRing = polygon[0];
    if (!outerRing || outerRing.length === 0) return false;
    const avgLon =
      outerRing.reduce((sum, pt) => sum + pt[0], 0) / outerRing.length;
    return avgLon >= -20;
  });
  if (kept.length === 0) return feat;
  if (kept.length === 1) {
    return {
      ...feat,
      geometry: {
        type: "Polygon",
        coordinates: kept[0],
      } as Polygon,
    };
  }
  return {
    ...feat,
    geometry: {
      type: "MultiPolygon",
      coordinates: kept,
    },
  };
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

export function buildTravelMapData(
  trips: RawTrip[] = [],
  wishlist: RawWishlistItem[] = [],
): TravelMapData {
  // 1. Aggregate countries (visited + wishlist)
  const countries: Record<string, CountryInfo> = {};
  const tripsByCountryYear = new Map<string, Map<number, RawTrip[]>>();
  const uniquePlaceKeys = new Set<string>();

  for (const trip of trips) {
    const code = trip.countryCode.toUpperCase();
    if (!countries[code]) {
      countries[code] = {
        code,
        name: trip.country,
        status: "visited",
        colorVar: resolveCountryColorVar(code, "visited"),
        inApac: true,
        tripCount: 0,
        years: [],
        yearDetails: [],
      };
    }
    countries[code].tripCount += 1;

    if (!tripsByCountryYear.has(code)) {
      tripsByCountryYear.set(code, new Map());
    }
    const yearMap = tripsByCountryYear.get(code)!;
    if (!yearMap.has(trip.year)) {
      yearMap.set(trip.year, []);
    }
    yearMap.get(trip.year)!.push(trip);

    for (const p of extractTripPlaces(trip)) {
      uniquePlaceKeys.add(`${code}::${p.name}`);
    }
  }

  for (const [code, yearMap] of tripsByCountryYear.entries()) {
    const sortedYears = [...yearMap.keys()].sort((a, b) => b - a);
    countries[code].years = sortedYears;
    countries[code].yearDetails = sortedYears.map((year) => {
      const entries = yearMap.get(year)!;
      const segments = entries.map(formatTripSegment).filter(Boolean);
      const groups: Array<{ region: string; places: string[] }> = [];
      for (const e of entries) {
        if (e.groups) {
          for (const g of e.groups) {
            groups.push({
              region: g.region,
              places: g.places.map((p) => normalizePlace(p).name),
            });
          }
        }
      }
      const label =
        entries.find((e) => e.periodLabel?.trim())?.periodLabel?.trim() ||
        String(year);
      return {
        year,
        label,
        text: segments.join(" / "),
        groups: groups.length ? groups : undefined,
      };
    });
  }

  // Optional wishlist items (visited trips always win on deduplication)
  const seenWishlistCodes = new Set<string>();
  const scheduledEntries: Array<WishlistItemInfo & { slotKey: string }> = [];
  const openWishlistEntries: WishlistItemInfo[] = [];

  for (const rawItem of wishlist) {
    if (typeof rawItem === "string") continue;
    const code = rawItem.countryCode.toUpperCase();
    if (countries[code] || seenWishlistCodes.has(code)) continue;
    seenWishlistCodes.add(code);

    const monthStr = rawItem.month ? String(rawItem.month).trim() : undefined;
    const parsedYear =
      rawItem.year ??
      (monthStr ? Number.parseInt(monthStr.slice(0, 4), 10) : undefined);
    const yearNum =
      typeof parsedYear === "number" && Number.isFinite(parsedYear)
        ? parsedYear
        : undefined;
    const resolvedStatus: "scheduled" | "wishlist" =
      rawItem.status === "scheduled" || rawItem.status === "wishlist"
        ? rawItem.status
        : monthStr || yearNum
          ? "scheduled"
          : "wishlist";
    const region = rawItem.region?.trim() || "其他";
    const slotKey = monthStr || (yearNum ? String(yearNum) : "计划");
    const defaultNote =
      resolvedStatus === "scheduled" ? `${slotKey} 计划行程` : "心愿目的地";
    const note = rawItem.note?.trim() || defaultNote;

    countries[code] = {
      code,
      name: rawItem.country,
      status: resolvedStatus,
      colorVar: resolveCountryColorVar(code, resolvedStatus),
      inApac: false,
      tripCount: 0,
      years: yearNum ? [yearNum] : [],
      yearDetails: [],
      region,
      wishlistNote: note,
      wishlistYear: yearNum,
      wishlistMonth: monthStr,
    };

    const item: WishlistItemInfo = {
      code,
      name: rawItem.country,
      status: resolvedStatus,
      region,
      month: monthStr,
      year: yearNum,
      note,
    };

    if (resolvedStatus === "scheduled") {
      scheduledEntries.push({ ...item, slotKey });
    } else {
      openWishlistEntries.push(item);
    }
  }

  // 2. Build reverse-chronological timeline nodes (scheduled slots first, then visited years newest -> oldest)
  const yearsDesc = [...new Set(trips.map((t) => t.year))].sort(
    (a, b) => b - a,
  );
  const visitedTimeline: TimelineYearItem[] = yearsDesc.map((year) => {
    const yearTrips = trips.filter((t) => t.year === year);
    const byCountry = new Map<
      string,
      { code: string; country: string; segments: string[]; placeNames: string[] }
    >();

    for (const t of yearTrips) {
      const code = t.countryCode.toUpperCase();
      if (!byCountry.has(code)) {
        byCountry.set(code, {
          code,
          country: t.country,
          segments: [],
          placeNames: [],
        });
      }
      const bucket = byCountry.get(code)!;
      const seg = formatTripSegment(t);
      if (seg) bucket.segments.push(seg);
      for (const p of extractTripPlaces(t)) {
        if (!bucket.placeNames.includes(p.name)) {
          bucket.placeNames.push(p.name);
        }
      }
    }

    const ordered = [...byCountry.values()];
    const allPlaces = ordered.flatMap((b) => b.placeNames);
    const periodLabel =
      yearTrips.find((t) => t.periodLabel?.trim())?.periodLabel?.trim() ||
      String(year);

    return {
      key: String(year),
      label: periodLabel,
      year,
      status: "visited",
      countryCodes: ordered.map((b) => b.code),
      countryNames: ordered.map((b) => b.country).join(" · "),
      placesSummary: allPlaces.join(" · "),
      details: ordered.map((b) => ({
        code: b.code,
        country: b.country,
        text: b.segments.join(" / "),
      })),
    };
  });

  // Group scheduled entries by month/year key (e.g. "2027.10" -> 瑞士 · 法国)
  const scheduledByKey = new Map<
    string,
    { year: number; entries: Array<WishlistItemInfo & { slotKey: string }> }
  >();
  for (const w of scheduledEntries) {
    if (!scheduledByKey.has(w.slotKey)) {
      scheduledByKey.set(w.slotKey, { year: w.year ?? 9999, entries: [] });
    }
    const bucket = scheduledByKey.get(w.slotKey)!;
    if (!bucket.entries.some((e) => e.code === w.code)) {
      bucket.entries.push(w);
    }
  }
  const plannedTimeline: TimelineYearItem[] = [...scheduledByKey.entries()]
    .sort((a, b) => b[1].year - a[1].year || b[0].localeCompare(a[0]))
    .map(([key, bucket]) => ({
      key,
      label: key,
      year: bucket.year,
      status: "scheduled",
      countryCodes: bucket.entries.map((e) => e.code),
      countryNames: bucket.entries.map((e) => e.name).join(" · "),
      placesSummary: bucket.entries[0]?.note || `${key} 计划行程`,
      details: bucket.entries.map((e) => ({
        code: e.code,
        country: e.name,
        text: e.note,
      })),
    }));

  const timeline: TimelineYearItem[] = [...plannedTimeline, ...visitedTimeline];

  // Build symmetric pure-Chinese wishlist groups (scheduled rows first, then open wishlist by region)
  const wishlistGroups: WishlistGroupRow[] = [];
  const scheduledSlotsAsc = [...scheduledByKey.entries()].sort(
    (a, b) => a[1].year - b[1].year || a[0].localeCompare(b[0]),
  );
  for (const [slotKey, bucket] of scheduledSlotsAsc) {
    const items: WishlistItemInfo[] = bucket.entries.map(
      ({ slotKey: _slot, ...rest }) => rest,
    );
    wishlistGroups.push({
      key: `scheduled:${slotKey}`,
      label: slotKey === "计划" ? "计划" : `${slotKey} 计划`,
      isScheduled: true,
      count: items.length,
      countPadded: String(items.length).padStart(2, "0"),
      items,
    });
  }
  const openByRegion = new Map<string, WishlistItemInfo[]>();
  for (const entry of openWishlistEntries) {
    if (!openByRegion.has(entry.region)) {
      openByRegion.set(entry.region, []);
    }
    openByRegion.get(entry.region)!.push(entry);
  }
  for (const [region, items] of openByRegion.entries()) {
    wishlistGroups.push({
      key: `region:${region}`,
      label: region,
      isScheduled: false,
      count: items.length,
      countPadded: String(items.length).padStart(2, "0"),
      items,
    });
  }

  // 3. Build Natural Earth 1 static SVG paths (strictly excluding Antarctica 010 from main map)
  const topology = worldAtlas as unknown as Topology<{
    countries: GeometryCollection<{ name?: string }>;
  }>;
  const rawCollection = feature(
    topology,
    topology.objects.countries,
  ) as unknown as FeatureCollection<Geometry, { name?: string }>;

  const antarcticaFeat = rawCollection.features.find(
    (f) => String(f.id ?? "").padStart(3, "0") === "010",
  );

  const filteredFeatures = rawCollection.features
    .filter((f) => String(f.id ?? "").padStart(3, "0") !== "010")
    .map((f) => {
      const numId = String(f.id ?? "").padStart(3, "0");
      return numId === "250" ? filterMetropolitanFrance(f) : f;
    });

  const landCollection: FeatureCollection<Geometry, { name?: string }> = {
    type: "FeatureCollection",
    features: filteredFeatures,
  };

  const projection = geoNaturalEarth1().fitExtent(
    [
      [10, 10],
      [MAP_WIDTH - 10, MAP_HEIGHT - 10],
    ],
    landCollection,
  );
  const pathGenerator = geoPath(projection).digits(1);

  const paths: MapCountryPath[] = [];
  const hitTargets: MapHitTarget[] = [];
  for (const feat of filteredFeatures) {
    const numId = String(feat.id ?? "").padStart(3, "0");
    const code = NUMERIC_TO_ISO2[numId] ?? null;
    const info = code ? countries[code] : undefined;
    const d = pathGenerator(feat);
    if (!d) continue;
    paths.push({
      id: numId,
      code,
      name: info?.name ?? feat.properties?.name ?? numId,
      status: info?.status ?? "default",
      colorVar: info ? info.colorVar : null,
      d,
    });

    // Determine whether this country sits inside the APAC zoom box (x >= 520) and create small-country hit target
    if (info && code && code !== "SG") {
      const centroid = pathGenerator.centroid(feat);
      if (
        centroid &&
        Number.isFinite(centroid[0]) &&
        Number.isFinite(centroid[1])
      ) {
        info.inApac = centroid[0] >= 520;
        const area = pathGenerator.area(feat);
        const explicitR = SMALL_COUNTRY_HIT_RADIUS[code];
        if (explicitR || area < 300) {
          hitTargets.push({
            code,
            name: info.name,
            x: round1(centroid[0]),
            y: round1(centroid[1]),
            r: explicitR ?? (area < 80 ? 16 : 18),
            area: round1(area),
          });
        }
      }
    }
  }
  // Larger area first so smaller countries sit higher in SVG paint/hit order
  hitTargets.sort((a, b) => b.area - a.area);

  // Build bottom-left South Pole azimuthal circular inset for Antarctica (AQ / 010)
  let polarInset: PolarInsetData | null = null;
  if (countries.AQ && antarcticaFeat) {
    countries.AQ.inApac = false;
    const cx = 122;
    const cy = 324;
    const r = 34;
    const clipR = 32.8;
    const pad = 6;
    const polarProjection = geoAzimuthalEqualArea()
      .rotate([0, 90, 0])
      .fitExtent(
        [
          [cx - r + pad, cy - r + pad],
          [cx + r - pad, cy + r - pad],
        ],
        antarcticaFeat,
      );
    const polarD = geoPath(polarProjection).digits(1)(antarcticaFeat);
    if (polarD) {
      polarInset = {
        code: "AQ",
        name: countries.AQ.name,
        status: countries.AQ.status,
        colorVar: countries.AQ.colorVar,
        cx,
        cy,
        r,
        clipR,
        labelY: cy + r + 15,
        d: polarD,
      };
    }
  }

  // Build minimalist country quick-index order (visited countries in preferred APAC order)
  const visitedList = Object.values(countries).filter(
    (c) => c.status === "visited",
  );
  const sortByPreferred = (a: CountryInfo, b: CountryInfo) => {
    const ia = COUNTRY_INDEX_ORDER.indexOf(a.code);
    const ib = COUNTRY_INDEX_ORDER.indexOf(b.code);
    if (ia !== -1 && ib !== -1) return ia - ib;
    if (ia !== -1) return -1;
    if (ib !== -1) return 1;
    return 0;
  };
  const countryIndex: CountryIndexItem[] = [...visitedList]
    .sort(sortByPreferred)
    .map((c) => ({
      code: c.code,
      name: c.name,
      status: c.status,
      colorVar: c.colorVar,
    }));

  // 4. Project Singapore small-country marker
  let sgMarker: TravelMapData["sgMarker"] = null;
  if (countries.SG) {
    const pt = projection(SG_COORDS);
    if (pt) {
      sgMarker = {
        x: round1(pt[0]),
        y: round1(pt[1]),
        status: countries.SG.status,
        colorVar: countries.SG.colorVar,
      };
    }
  }

  // 5. Project city micro-coordinate markers
  const cityMap = new Map<
    string,
    { name: string; countryCode: string; years: Set<number>; x: number; y: number }
  >();
  for (const trip of trips) {
    const code = trip.countryCode.toUpperCase();
    for (const p of extractTripPlaces(trip)) {
      if (!p.coords) continue;
      const pt = projection(p.coords);
      if (!pt) continue;
      const key = `${code}::${p.name}`;
      if (!cityMap.has(key)) {
        cityMap.set(key, {
          name: p.name,
          countryCode: code,
          years: new Set([trip.year]),
          x: round1(pt[0]),
          y: round1(pt[1]),
        });
      } else {
        cityMap.get(key)!.years.add(trip.year);
      }
    }
  }

  const cities: CityMarker[] = [...cityMap.entries()].map(([_key, c], idx) => ({
    id: `city-${idx}`,
    name: c.name,
    countryCode: c.countryCode,
    years: [...c.years].sort((a, b) => a - b),
    x: c.x,
    y: c.y,
  }));

  const visitedCount = visitedList.length;
  const scheduledCount = scheduledEntries.length;
  const openWishlistCount = openWishlistEntries.length;
  const wishlistCount = scheduledCount + openWishlistCount;
  const totalDestinations = visitedCount + wishlistCount;
  const visitedPercent =
    totalDestinations > 0
      ? Math.round((visitedCount / totalDestinations) * 100)
      : 0;
  const visitedBarPct =
    totalDestinations > 0
      ? Number(((visitedCount / totalDestinations) * 100).toFixed(2))
      : 0;
  const scheduledBarPct =
    totalDestinations > 0
      ? Number(((scheduledCount / totalDestinations) * 100).toFixed(2))
      : 0;
  const scheduledLegendLabel =
    scheduledSlotsAsc.length === 1 && scheduledSlotsAsc[0][0] !== "计划"
      ? `${scheduledSlotsAsc[0][0]} 计划`
      : "计划";

  const firstTimelineNode = timeline[0];
  const lastVisitedNode = visitedTimeline[visitedTimeline.length - 1];
  const timelineStart = lastVisitedNode
    ? lastVisitedNode.label
    : yearsDesc.length
      ? String(yearsDesc[yearsDesc.length - 1])
      : null;
  const timelineEnd = firstTimelineNode
    ? String(firstTimelineNode.year)
    : yearsDesc[0]
      ? String(yearsDesc[0])
      : null;

  return {
    viewBox: { width: MAP_WIDTH, height: MAP_HEIGHT },
    stats: {
      countryCount: visitedCount,
      placeCount: uniquePlaceKeys.size,
      scheduledCount,
      openWishlistCount,
      wishlistCount,
      totalDestinations,
      visitedPercent,
      visitedBarPct,
      scheduledBarPct,
      scheduledLegendLabel,
      yearMin: yearsDesc[yearsDesc.length - 1] ?? null,
      yearMax: yearsDesc[0] ?? null,
      timelineStart,
      timelineEnd,
      hasWishlist: wishlistCount > 0,
      hasScheduled: scheduledCount > 0,
    },
    paths,
    hitTargets,
    countryIndex,
    wishlistGroups,
    polarInset,
    sgMarker,
    cities,
    countries,
    timeline,
  };
}
