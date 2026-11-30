// Location text -> ISO-2 countries. Keeps every country in a multi-country
// listing. Unrecognised text is kept as raw and gets no country.

const NAMES: Record<string, string> = {
  "united kingdom": "GB", uk: "GB", "great britain": "GB", england: "GB", scotland: "GB", wales: "GB", "northern ireland": "GB",
  ireland: "IE", germany: "DE", deutschland: "DE", netherlands: "NL", "the netherlands": "NL", holland: "NL", france: "FR",
  spain: "ES", portugal: "PT", italy: "IT", belgium: "BE", luxembourg: "LU", switzerland: "CH", austria: "AT", denmark: "DK",
  sweden: "SE", norway: "NO", finland: "FI", iceland: "IS", poland: "PL", "czech republic": "CZ", czechia: "CZ", estonia: "EE",
  latvia: "LV", lithuania: "LT", greece: "GR", romania: "RO", hungary: "HU", bulgaria: "BG", croatia: "HR", slovenia: "SI",
  slovakia: "SK", cyprus: "CY", malta: "MT", "united states": "US", "united states of america": "US", usa: "US", us: "US",
  canada: "CA", mexico: "MX", brazil: "BR", argentina: "AR", chile: "CL", colombia: "CO", australia: "AU", "new zealand": "NZ",
  singapore: "SG", japan: "JP", "south korea": "KR", india: "IN", pakistan: "PK", "united arab emirates": "AE", uae: "AE",
  "saudi arabia": "SA", qatar: "QA", israel: "IL", turkey: "TR", "south africa": "ZA", nigeria: "NG", kenya: "KE", egypt: "EG",
  "hong kong": "HK", taiwan: "TW", china: "CN", malaysia: "MY", indonesia: "ID", philippines: "PH", vietnam: "VN", thailand: "TH",
};

const CITIES: Record<string, string> = {
  london: "GB", manchester: "GB", edinburgh: "GB", cambridge: "GB", oxford: "GB", bristol: "GB", glasgow: "GB", leeds: "GB", birmingham: "GB",
  dublin: "IE", cork: "IE", berlin: "DE", munich: "DE", "münchen": "DE", hamburg: "DE", frankfurt: "DE", cologne: "DE", "köln": "DE", stuttgart: "DE",
  amsterdam: "NL", rotterdam: "NL", utrecht: "NL", eindhoven: "NL", "the hague": "NL", delft: "NL", paris: "FR", lyon: "FR",
  madrid: "ES", barcelona: "ES", lisbon: "PT", porto: "PT", milan: "IT", rome: "IT", brussels: "BE", zurich: "CH", "zürich": "CH", geneva: "CH",
  vienna: "AT", copenhagen: "DK", stockholm: "SE", oslo: "NO", helsinki: "FI", warsaw: "PL", krakow: "PL", prague: "CZ", tallinn: "EE",
  "new york": "US", "san francisco": "US", seattle: "US", boston: "US", austin: "US", chicago: "US", "los angeles": "US", denver: "US",
  toronto: "CA", vancouver: "CA", montreal: "CA", sydney: "AU", melbourne: "AU", auckland: "NZ", dubai: "AE", "abu dhabi": "AE",
  bangalore: "IN", bengaluru: "IN", tokyo: "JP", "tel aviv": "IL", lahore: "PK", karachi: "PK", islamabad: "PK",
};

const US_STATES = /\b(AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC)\b/;

export function countriesIn(text: string): string[] {
  const out = new Set<string>();
  const parts = (text || "").split(/\s*(?:[\/;|•]|\bor\b|\band\b|,\s*(?=[A-Z][a-z]+\s*(?:[\/;|]|$)))\s*/);
  for (const raw of [text, ...parts]) {
    const t = (raw || "").toLowerCase().replace(/[()]/g, " ").replace(/\s+/g, " ").trim();
    for (const [k, v] of Object.entries(NAMES)) {
      if (k.length <= 3 ? new RegExp(`(^|[^a-z])${k}([^a-z]|$)`).test(t) : t.includes(k)) out.add(v);
    }
    for (const [k, v] of Object.entries(CITIES)) if (new RegExp(`(^|[^a-z])${k}([^a-z]|$)`).test(t)) out.add(v);
  }
  // "Austin, TX": a US state code after a comma.
  if (/,\s*[A-Z]{2}\b/.test(text) && US_STATES.test(text.split(",").slice(1).join(","))) out.add("US");
  // "CA" alone is ambiguous (Canada / California): only via names above.
  return [...out].sort();
}

export function toLocations(raws: string[]): { raw: string; country: string | null }[] {
  const out: { raw: string; country: string | null }[] = [];
  for (const raw of raws.filter(Boolean)) {
    const cs = countriesIn(raw);
    if (!cs.length) out.push({ raw, country: null });
    for (const c of cs) out.push({ raw, country: c });
  }
  return out;
}
