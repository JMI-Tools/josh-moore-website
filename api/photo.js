import { createHash } from "node:crypto";
const workflow = "81b3a7a9-e13e-4e29-a488-1b655e1fbb87";
const keys = {
  delivery: "KjJHq2oxiknNxXjIhu1y",
  first: "F529ry4HAmItjCr1bxQx",
  latest: "rZ2rKBetsTI6cctQ3Bwo",
  signup: "An55gONV6jvpLQXXbPXM",
  source: "mikebFzMohJD658ITrQ3",
  magnet: "n85oZE3blBdBMTW1c5UF",
};
const sources = {
  instagram: "ig",
  facebook: "fb",
  linkedin: "linkedin",
  tiktok: "tiktok",
  youtube: "yt",
  threads: "threads",
  direct: "direct",
};
const windowCounts = new Map();
function limited(key, max) {
  const now = Date.now();
  if (windowCounts.size > 2000)
    for (const [k, v] of windowCounts)
      if (v.until < now) windowCounts.delete(k);
  let entry = windowCounts.get(key);
  if (!entry || entry.until < now) {
    entry = { until: now + 600000, count: 0 };
    windowCounts.set(key, entry);
  }
  return ++entry.count > max;
}
async function ghl(path, data, method = "POST") {
  const response = await fetch("https://services.leadconnectorhq.com/" + path, {
    method,
    headers: {
      Authorization: "Bearer " + process.env.GHL_API_KEY,
      Version: "2021-07-28",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(5500),
  });
  if (!response.ok)
    throw Error(
      path.split("/").at(-1) === workflow
        ? "delivery " + response.status
        : method + " " + response.status
    );
  return response.json();
}
export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).end();
  const origin = req.headers.origin;
  if (
    !["https://www.itsjoshmoore.com", "https://itsjoshmoore.com"].includes(
      origin
    ) ||
    !req.headers["content-type"]?.startsWith("application/json")
  )
    return res.status(403).end();
  const data = req.body || {},
    email = String(data.email || "")
      .trim()
      .toLowerCase(),
    firstName = String(data.firstName || "").trim();
  if (
    data.company ||
    !/^.{1,80}$/u.test(firstName) ||
    /[<>{}@:/]/.test(firstName) ||
    email.length > 254 ||
    !/^\S+@[^\s@]+\.[^\s@]+$/.test(email) ||
    email.split("@").length !== 2
  )
    return res.status(400).end();
  if (
    limited(
      req.headers["x-real-ip"] || req.headers["x-forwarded-for"] || "unknown",
      30
    ) ||
    limited(createHash("sha256").update(email).digest("hex"), 4)
  )
    return res.status(429).end();
  const locationId = process.env.GHL_LOCATION_ID?.trim();
  if (locationId !== "ZMC6g2k92L4QG28Bxe0x" || !process.env.GHL_API_KEY)
    return res.status(503).end();
  const clean = k =>
    typeof data[k] === "string" && /^[a-z0-9_-]{1,64}$/i.test(data[k])
      ? data[k].toLowerCase()
      : "";
  const source = Object.hasOwn(sources, clean("utm_source"))
    ? clean("utm_source")
    : "direct";
  const medium = [
    "comment_dm",
    "dm",
    "bio",
    "post",
    "email",
    "comment",
  ].includes(clean("utm_medium"))
    ? clean("utm_medium")
    : "direct";
  const stamp = new Date().toISOString();
  const touch = [
    source,
    clean("channel"),
    medium,
    clean("via"),
    "ai_photography",
    clean("utm_content"),
    stamp,
  ]
    .filter(Boolean)
    .join(" | ");
  let step = "contact";
  try {
    const { contact: c } = await ghl("contacts/upsert", { locationId, email });
    if (c?.locationId && c.locationId !== locationId)
      throw Error("location mismatch");
    if (!c?.id || c.email?.toLowerCase() !== email)
      throw Error("contact mismatch");
    if (
      !Array.isArray(c.tags) ||
      !Array.isArray(c.customFields) ||
      typeof c.dnd !== "boolean"
    ) {
      const full = await ghl(
        "contacts/" + encodeURIComponent(c.id),
        undefined,
        "GET"
      );
      if (!full?.contact || full.contact.id !== c.id) throw Error("no record");
      Object.assign(c, full.contact);
    }
    const path = "contacts/" + encodeURIComponent(c.id);
    const tags = c.tags || [],
      values = new Map((c.customFields || []).map(f => [f.id, f.value]));
    const suppressed =
      c.dnd ||
      ["active", "permanent"].includes(
        c.dndSettings?.Email?.status?.toLowerCase()
      ) ||
      tags.some(t => /unsubscrib|opt.out|do.not.email/i.test(t));
    const recentlyDelivered =
      Date.now() - Date.parse(values.get(keys.delivery)) < 300000;
    const subscribed = tags.includes("newsletter-subscriber");
    const enroll = !subscribed && !suppressed && !values.get(keys.signup);
    const fields = { latest: touch };
    if (!values.get(keys.first)) fields.first = touch;
    if (!values.get(keys.source)) fields.source = sources[source];
    if (!values.get(keys.magnet)) fields.magnet = "photo";
    step = "attribution";
    await ghl(
      path,
      {
        ...(!c.firstName ? { firstName } : {}),
        customFields: Object.entries(fields).map(([k, field_value]) => ({
          id: keys[k],
          field_value,
        })),
      },
      "PUT"
    );
    const add = [
      "magnet:photo",
      "interest:real-estate-photography",
      "source:" + sources[source],
      "acquisition:" + medium,
    ];
    if (enroll) add.push("newsletter-subscriber");
    await ghl(path + "/tags", { tags: add });
    if (enroll)
      await ghl(
        path,
        { customFields: [{ id: keys.signup, field_value: stamp }] },
        "PUT"
      );
    step = "history";
    await ghl(path + "/notes", {
      body:
        "Photo toolkit | " +
        touch +
        " | /photo | Weekly Groundwork Ledger disclosed at signup. " +
        (suppressed
          ? "Email suppressed"
          : enroll
            ? "New subscriber"
            : subscribed
              ? "Already subscribed"
              : "Prior preference preserved"),
    });
    if (!suppressed && !recentlyDelivered) {
      step = "delivery";
      const r = await ghl(path + "/workflow/" + workflow, {});
      if (!(r.succeeded || r.succeded || r.success))
        throw Error("enrollment unconfirmed");
      await ghl(
        path,
        { customFields: [{ id: keys.delivery, field_value: stamp }] },
        "PUT"
      ).catch(() => console.warn("photo timestamp unavailable"));
    }
    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error("photo signup", step, err.message?.slice(0, 46));
    return res.status(502).json({ ok: false });
  }
}
