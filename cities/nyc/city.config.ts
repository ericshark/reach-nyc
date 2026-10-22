import type { CityConfig } from "../../packages/pipeline/src/city.ts";

const MTA_TERMS = "MTA data feeds terms (free to use; no MTA logos or trade dress)";
const NYC_OPEN_DATA = "NYC Open Data terms of use";

const mtaBus = (id: string, label: string, file: string) => ({
  id,
  label,
  url: `https://rrgtfsfeeds.s3.amazonaws.com/${file}.zip`,
  license: MTA_TERMS,
  agencyLabel: "MTA Bus",
});

/**
 * New York City: the five boroughs. Transit covers MTA subway (including the Staten Island
 * Railway), all MTA buses, LIRR and Metro-North within the city, NYC Ferry, and the Staten
 * Island Ferry. PATH is configured but excluded by the validation gate while its published
 * schedule is expired.
 */
const nyc: CityConfig = {
  id: "nyc",
  name: "New York City",
  timezone: "America/New_York",
  bounds: { west: -74.2591, south: 40.4774, east: -73.7004, north: 40.9176 },
  center: [-73.9712, 40.7306],
  osm: {
    id: "osm",
    label: "OpenStreetMap (Geofabrik New York extract)",
    url: "https://download.geofabrik.de/north-america/us/new-york-latest.osm.pbf",
    license: "ODbL 1.0 — © OpenStreetMap contributors",
  },
  routingArea: {
    id: "boroughs-water",
    label: "NYC Borough Boundaries (water areas included)",
    url: "https://data.cityofnewyork.us/resource/wh2p-dxnf.geojson?$limit=50",
    license: NYC_OPEN_DATA,
    nameField: "boroname",
  },
  land: {
    id: "boroughs-land",
    label: "NYC Borough Boundaries (clipped to shoreline)",
    url: "https://data.cityofnewyork.us/resource/gthc-hcne.geojson?$limit=50",
    license: NYC_OPEN_DATA,
  },
  neighborhoods: {
    id: "nta-2020",
    label: "NYC 2020 Neighborhood Tabulation Areas",
    url: "https://data.cityofnewyork.us/resource/9nt8-h7nd.geojson?$limit=1000",
    license: NYC_OPEN_DATA,
    nameField: "ntaname",
    idField: "nta2020",
    groupField: "boroname",
    residentialField: "ntatype",
  },
  feeds: [
    {
      id: "subway",
      label: "MTA New York City Transit subway (incl. Staten Island Railway)",
      url: "https://rrgtfsfeeds.s3.amazonaws.com/gtfs_subway.zip",
      license: MTA_TERMS,
    },
    mtaBus("bus-bx", "MTA buses — Bronx", "gtfs_bx"),
    mtaBus("bus-b", "MTA buses — Brooklyn", "gtfs_b"),
    mtaBus("bus-m", "MTA buses — Manhattan", "gtfs_m"),
    mtaBus("bus-q", "MTA buses — Queens", "gtfs_q"),
    mtaBus("bus-si", "MTA buses — Staten Island", "gtfs_si"),
    mtaBus("bus-busco", "MTA Bus Company", "gtfs_busco"),
    {
      id: "lirr",
      label: "Long Island Rail Road",
      url: "https://rrgtfsfeeds.s3.amazonaws.com/gtfslirr.zip",
      license: MTA_TERMS,
    },
    {
      id: "mnr",
      label: "Metro-North Railroad",
      url: "https://rrgtfsfeeds.s3.amazonaws.com/gtfsmnr.zip",
      license: MTA_TERMS,
    },
    {
      id: "nycferry",
      label: "NYC Ferry",
      url: "http://nycferry.connexionz.net/rtt/public/resource/gtfs.zip",
      license: "NYC Ferry developer terms",
    },
    {
      id: "siferry",
      label: "Staten Island Ferry (NYC DOT)",
      url: "https://data.cityofnewyork.us/download/b57i-ri22/application/x-zip-compressed",
      license: NYC_OPEN_DATA,
    },
    {
      id: "path",
      label: "PATH (Port Authority of NY & NJ)",
      url: "http://data.trilliumtransit.com/gtfs/path-nj-us/path-nj-us.zip",
      license: "Port Authority of NY & NJ open data",
    },
  ],
  drivingZones: [
    { zone: 2, label: "Manhattan", areaName: "Manhattan" },
    {
      // Manhattan south of 60th Street, the congestion relief zone used for parking estimates.
      zone: 1,
      label: "Manhattan below 60th St",
      areaName: "Manhattan",
      ring: [
        [-74.06, 40.68],
        [-73.93, 40.68],
        [-73.93, 40.7461],
        [-74.02, 40.7861],
        [-74.06, 40.7861],
      ],
    },
  ],
  places: {
    foodStores: {
      id: "nys-food-stores",
      label: "NYS Agriculture & Markets Retail Food Stores",
      url: "https://data.ny.gov/resource/9a8c-vfzj.json?$limit=50000&$where=county%20in('NEW%20YORK','KINGS','QUEENS','BRONX','RICHMOND')",
      license: "NY Open Data terms of use",
    },
    facilities: {
      id: "nyc-facilities",
      label: "NYC Facilities Database (Dept. of City Planning)",
      url: "https://data.cityofnewyork.us/resource/ji82-xba5.json?$limit=50000&$where=facgroup%20in('HEALTH%20CARE','LIBRARIES','SCHOOLS%20(K-12)','CULTURAL%20INSTITUTIONS','HIGHER%20EDUCATION','DAY%20CARE%20AND%20PRE-KINDERGARTEN')",
      license: NYC_OPEN_DATA,
    },
    parks: {
      id: "nyc-parks",
      label: "NYC Parks Properties",
      url: "https://data.cityofnewyork.us/resource/enfh-gkve.geojson?$limit=5000",
      license: NYC_OPEN_DATA,
    },
  },
};

export default nyc;
