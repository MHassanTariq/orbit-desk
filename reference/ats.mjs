// Public ATS board readers. Every engine here exposes an unauthenticated JSON
// board endpoint, so harvesting costs nothing and needs no key.

// Greenhouse returns its body HTML-escaped, so entities must be decoded BEFORE
// tags are stripped -- otherwise "&lt;div&gt;" survives tag removal, decodes to
// "<div>" and lands in the stored description as literal markup.
const entities = (s) =>
  (s || "")
    .replace(/&nbsp;/g, " ")
    .replace(/&#39;|&rsquo;|&lsquo;|&apos;/g, "'")
    .replace(/&quot;|&ldquo;|&rdquo;/g, '"')
    .replace(/&ndash;|&mdash;/g, "-")
    .replace(/&bull;/g, "*")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)));

export const strip = (h) => {
  let t = entities(h);
  // Decode, strip, decode again: a double-encoded body needs both passes, and
  // a block tag must become a space so sentences do not fuse together.
  t = t.replace(/<(?:br|\/p|\/div|\/li|\/h[1-6]|\/tr)[^>]*>/gi, " \n");
  t = t.replace(/<[^>]+>/g, " ");
  t = entities(t);
  t = t.replace(/<[^>]+>/g, " ");
  return t.replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
};

async function get(url, { timeout = 20000 } = {}) {
  try {
    const r = await fetch(url, {
      signal: AbortSignal.timeout(timeout),
      headers: { "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) orbit-desk/1.0" },
    });
    if (!r.ok) return null;
    return await r.json();
  } catch {
    return null;
  }
}

// Each reader returns [] for "board exists but is empty" and null for
// "no such board", because the universe cache has to tell those apart.
const readers = {
  greenhouse: {
    probe: (s) => `https://boards-api.greenhouse.io/v1/boards/${s}/jobs`,
    url: (s) => `https://boards-api.greenhouse.io/v1/boards/${s}/jobs?content=true`,
    parse: (j) =>
      (j?.jobs || []).map((x) => ({
        externalId: String(x.id),
        title: x.title,
        location: x.location?.name || "",
        url: x.absolute_url,
        applyUrl: x.absolute_url,
        posted: x.updated_at || x.first_published || null,
        body: strip(x.content),
      })),
  },

  lever: {
    probe: (s) => `https://api.lever.co/v0/postings/${s}?mode=json`,
    url: (s) => `https://api.lever.co/v0/postings/${s}?mode=json`,
    parse: (j) =>
      (j || []).map((x) => ({
        externalId: x.id,
        title: x.text,
        location: x.categories?.location || "",
        url: x.hostedUrl,
        // Lever's form lives at /apply; the hosted page is a cookie-walled wrapper.
        applyUrl: x.applyUrl || (x.hostedUrl ? `${x.hostedUrl.replace(/\/$/, "")}/apply` : null),
        posted: x.createdAt ? new Date(x.createdAt).toISOString() : null,
        body: strip(x.descriptionPlain || x.description),
      })),
  },

  ashby: {
    probe: (s) => `https://api.ashbyhq.com/posting-api/job-board/${s}`,
    url: (s) => `https://api.ashbyhq.com/posting-api/job-board/${s}?includeCompensation=true`,
    parse: (j) =>
      (j?.jobs || []).map((x) => ({
        externalId: x.id,
        title: x.title,
        location: [x.location, ...(x.secondaryLocations || []).map((s) => s.location)]
          .filter(Boolean)
          .join(" / "),
        url: x.jobUrl || x.applyUrl,
        applyUrl: x.applyUrl || x.jobUrl,
        posted: x.publishedAt || null,
        body: strip(x.descriptionPlain || x.descriptionHtml),
        salaryText: x.compensation?.compensationTierSummary || null,
      })),
  },

  workable: {
    probe: (s) => `https://apply.workable.com/api/v1/widget/accounts/${s}?details=true`,
    url: (s) => `https://apply.workable.com/api/v1/widget/accounts/${s}?details=true`,
    parse: (j) =>
      (j?.jobs || []).map((x) => ({
        externalId: x.shortcode || x.id,
        title: x.title,
        location: [x.city, x.state, x.country].filter(Boolean).join(", ") || (x.location?.location || ""),
        url: x.url || x.application_url,
        applyUrl: x.application_url || x.url,
        posted: x.published_on || x.created_at || null,
        body: strip(x.description || x.requirements),
      })),
  },

  smartrecruiters: {
    probe: (s) => `https://api.smartrecruiters.com/v1/companies/${s}/postings?limit=1`,
    url: (s) => `https://api.smartrecruiters.com/v1/companies/${s}/postings?limit=100`,
    parse: (j) =>
      (j?.content || []).map((x) => ({
        externalId: x.id,
        title: x.name,
        location: [x.location?.city, x.location?.region, x.location?.country]
          .filter(Boolean)
          .join(", "),
        url: x.ref || `https://jobs.smartrecruiters.com/${x.company?.identifier || ""}/${x.id}`,
        applyUrl: `https://jobs.smartrecruiters.com/${x.company?.identifier || ""}/${x.id}`,
        posted: x.releasedDate || null,
        body: "", // SmartRecruiters needs a per-posting call for the body; done lazily below
        needsBody: `https://api.smartrecruiters.com/v1/companies/${x.company?.identifier || ""}/postings/${x.id}`,
      })),
  },

  recruitee: {
    probe: (s) => `https://${s}.recruitee.com/api/offers/`,
    url: (s) => `https://${s}.recruitee.com/api/offers/`,
    parse: (j) =>
      (j?.offers || []).map((x) => ({
        externalId: String(x.id),
        title: x.title,
        location: [x.city, x.country_code].filter(Boolean).join(", "),
        url: x.careers_url || x.url,
        applyUrl: x.careers_apply_url || x.careers_url || x.url,
        posted: x.published_at || null,
        body: strip(x.description + " " + (x.requirements || "")),
      })),
  },

  personio: {
    // Personio publishes XML, not JSON. Handled by fetchXml below.
    xml: true,
    probe: (s) => `https://${s}.jobs.personio.de/xml`,
    url: (s) => `https://${s}.jobs.personio.de/xml`,
  },

  teamtailor: {
    // Teamtailor's public JSON API needs a token; the sitemap-ish feed does not.
    xml: true,
    probe: (s) => `https://${s}.teamtailor.com/jobs.rss`,
    url: (s) => `https://${s}.teamtailor.com/jobs.rss`,
  },
};

async function fetchXml(url) {
  try {
    const r = await fetch(url, {
      signal: AbortSignal.timeout(20000),
      headers: { "user-agent": "Mozilla/5.0 orbit-desk/1.0" },
    });
    if (!r.ok) return null;
    return await r.text();
  } catch {
    return null;
  }
}

const tag = (xml, name) => {
  const m = xml.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`, "i"));
  if (!m) return "";
  return strip(m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1"));
};

function parsePersonio(xml) {
  const out = [];
  for (const m of xml.matchAll(/<position>([\s\S]*?)<\/position>/gi)) {
    const p = m[1];
    const id = tag(p, "id");
    out.push({
      externalId: id,
      title: tag(p, "name"),
      location: [tag(p, "office"), tag(p, "department")].filter(Boolean).join(" / "),
      url: tag(p, "url"),
      applyUrl: tag(p, "url"),
      posted: tag(p, "createdAt") || null,
      body: strip(p.replace(/<[^>]+>/g, " ")),
    });
  }
  return out;
}

function parseRss(xml) {
  const out = [];
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)) {
    const p = m[1];
    const link = tag(p, "link");
    out.push({
      externalId: (link.match(/\/jobs\/(\d+)/) || [])[1] || link,
      title: tag(p, "title"),
      location: tag(p, "category"),
      url: link,
      applyUrl: link ? `${link.replace(/\/$/, "")}/applications/new` : null,
      posted: tag(p, "pubDate") || null,
      body: tag(p, "description"),
    });
  }
  return out;
}

export const ATS_TYPES = Object.keys(readers);

// Does this slug have a board on this engine? Returns a count, or null.
export async function probe(type, slug) {
  const r = readers[type];
  if (!r) return null;
  if (r.xml) {
    const xml = await fetchXml(r.probe(slug));
    if (!xml || !/<(position|item)\b/i.test(xml)) return null;
    return (type === "personio" ? parsePersonio(xml) : parseRss(xml)).length;
  }
  const j = await get(r.probe(slug), { timeout: 12000 });
  if (j === null) return null;
  const parsed = r.parse(j);
  return Array.isArray(parsed) ? parsed.length : null;
}

export async function fetchBoard(type, slug) {
  const r = readers[type];
  if (!r) return [];
  if (r.xml) {
    const xml = await fetchXml(r.url(slug));
    if (!xml) return [];
    return (type === "personio" ? parsePersonio(xml) : parseRss(xml)).map((j) => ({ ...j, ats: { type, slug } }));
  }
  const j = await get(r.url(slug));
  if (!j) return [];
  let jobs = r.parse(j).map((x) => ({ ...x, ats: { type, slug } }));

  // SmartRecruiters hides the body behind a second call. Only pay for it on
  // postings that survive the title gate, which the caller applies later --
  // so fetch bodies for at most 12 per board and leave the rest empty.
  const needing = jobs.filter((x) => x.needsBody).slice(0, 12);
  for (const n of needing) {
    const d = await get(n.needsBody, { timeout: 12000 });
    if (d) {
      const sections = d.jobAd?.sections || {};
      n.body = strip(
        [sections.companyDescription?.text, sections.jobDescription?.text, sections.qualifications?.text]
          .filter(Boolean)
          .join(" "),
      );
    }
    delete n.needsBody;
  }
  for (const x of jobs) delete x.needsBody;
  return jobs;
}
