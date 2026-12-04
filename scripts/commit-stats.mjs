// Panel de actividad de GitHub (incluye repos privados) en SVG, versión oscura y clara:
//   assets/commits-dark.svg y assets/commits-light.svg
//
// Cuenta los commits de la rama principal de cada repo (últimos 12 meses):
//  - Repos tuyos: todos los commits (no depende de que GitHub te los atribuya).
//  - Repos de otros donde colaboras: solo TUS commits (por tu cuenta o AUTHOR_EMAILS).
// Se omiten los forks.
//
// Variables de entorno:
//   GH_TOKEN      Token personal con acceso a tus repos (obligatorio)
//   GH_USER       Usuario de GitHub (por defecto: marcolopez123)
//   PRIVATE_MODE  show | anonymize | group   (por defecto: anonymize)
//   MAX_REPOS     Proyectos a mostrar (por defecto: 6)
//   OUT_DIR       Carpeta de salida (por defecto: assets)
//   EXCLUDE_REPOS Repos a ocultar, separados por coma (por defecto: el repo del perfil)
//   INCLUDE_REPOS Si se indica, SOLO se muestran estos repos (separados por coma).
//                 Para repos de otra persona usa "dueño/repo", ej: sebaezz/frontend-escala360
//   AUTHOR_EMAILS Emails con los que haces commits, separados por coma (opcional).
//                 Úsalo si tus commits en repos ajenos no están asociados a tu cuenta.
//   REPO_LABELS   Nombres para mostrar: "repo=Etiqueta; dueño/repo=Otra etiqueta"
//   MOCK_FILE     (solo pruebas) JSON con una respuesta simulada de la API
//   NOW           (solo pruebas) fecha "hoy" en formato YYYY-MM-DD

import { readFile, writeFile, mkdir } from "node:fs/promises";

const USER = process.env.GH_USER || "marcolopez123";
const PRIVATE_MODE = process.env.PRIVATE_MODE || "anonymize";
const MAX_REPOS = Number(process.env.MAX_REPOS || 6);
const OUT_DIR = process.env.OUT_DIR || "assets";
// Repos que no se muestran (por defecto, el propio repo del perfil). Separados por coma.
const EXCLUDE = (process.env.EXCLUDE_REPOS ?? USER).split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
const INCLUDE = (process.env.INCLUDE_REPOS || "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
const AUTHOR_EMAILS = (process.env.AUTHOR_EMAILS || "").split(",").map((x) => x.trim()).filter(Boolean);
const keysOf = (r) => [r.name.toLowerCase(), (r.nameWithOwner || r.name).toLowerCase()];
const wanted = (r) => {
  const k = keysOf(r);
  return INCLUDE.length ? INCLUDE.some((x) => k.includes(x)) : !EXCLUDE.some((x) => k.includes(x));
};
const LABELS = Object.fromEntries(
  (process.env.REPO_LABELS || "").split(";").map((x) => x.split("=").map((y) => y.trim())).filter(([k, v]) => k && v).map(([k, v]) => [k.toLowerCase(), v])
);
const TZ = "America/Santiago";
const TODAY = process.env.NOW || new Date().toLocaleDateString("en-CA", { timeZone: TZ });

const REPO_FIELDS = `name nameWithOwner isPrivate isFork owner { login } primaryLanguage { name color }`;

const QUERY_LIST = `
query ($cursor: String) {
  viewer {
    id login name
    avatarUrl(size: 112)
    repositories(
      first: 100, after: $cursor,
      affiliations: [OWNER, COLLABORATOR, ORGANIZATION_MEMBER],
      ownerAffiliations: [OWNER, COLLABORATOR, ORGANIZATION_MEMBER],
      orderBy: { field: PUSHED_AT, direction: DESC }
    ) {
      pageInfo { hasNextPage endCursor }
      nodes { ${REPO_FIELDS} }
    }
  }
}`;

const QUERY_REPO = `
query ($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) { ${REPO_FIELDS} }
}`;

const QUERY_HISTORY = `
query ($owner: String!, $name: String!, $since: GitTimestamp!, $hcursor: String, $author: CommitAuthor) {
  repository(owner: $owner, name: $name) {
    defaultBranchRef {
      target {
        ... on Commit {
          history(since: $since, first: 100, after: $hcursor, author: $author) {
            totalCount
            pageInfo { hasNextPage endCursor }
            nodes { committedDate }
          }
        }
      }
    }
  }
}`;

// ---------- Temas ----------
const THEMES = {
  dark: {
    bg: "#1a1b27", bg2: "#1f2133", tile: "#222538", border: "#2c3048",
    title: "#c0caf5", text: "#a9b1d6", muted: "#6b7394",
    track: "#262a3f", bar: "#7aa2f7", barSoft: "#4a62a6",
    heat: ["#20233a", "#33508f", "#4f73c4", "#7aa2f7", "#b4ccff"], lock: "#e0af68", glow: "#7aa2f7",
      },
  light: {
    bg: "#ffffff", bg2: "#f6f8fa", tile: "#f6f8fa", border: "#d8dee4",
    title: "#1f2328", text: "#424a53", muted: "#6e7781",
    track: "#eaeef2", bar: "#0969da", barSoft: "#8fb8ee",
    heat: ["#f0f3f6", "#a8c8f0", "#5f9be3", "#1f6fd1", "#0a3f8a"], lock: "#9a6700", glow: "#0969da",
      },
};

const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif";

// ---------- Datos ----------
async function gql(query, variables) {
  const token = process.env.GH_TOKEN;
  if (!token) throw new Error("Falta GH_TOKEN");
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: { Authorization: `bearer ${token}`, "Content-Type": "application/json", "User-Agent": "commit-stats" },
    body: JSON.stringify({ query, variables }),
  });
  const json = await res.json();
  if (!res.ok || json.errors) throw new Error(`Error de la API: ${JSON.stringify(json.errors || json)}`);
  return json.data;
}

const localDate = (iso) => new Date(iso).toLocaleDateString("en-CA", { timeZone: TZ });

async function commitDates(repo, since, author) {
  const [owner, name] = repo.nameWithOwner.split("/");
  const dates = [];
  let hcursor = null;
  do {
    const data = await gql(QUERY_HISTORY, { owner, name, since, hcursor, author });
    const h = data.repository?.defaultBranchRef?.target?.history;
    if (!h) break;
    dates.push(...h.nodes.map((n) => localDate(n.committedDate)));
    hcursor = h.pageInfo.hasNextPage ? h.pageInfo.endCursor : null;
  } while (hcursor);
  return dates;
}

// Devuelve { name, avatarUrl, repos: [{ name, nameWithOwner, isPrivate, lang, langColor, dates: [YYYY-MM-DD] }] }
async function loadData() {
  if (process.env.MOCK_FILE) return JSON.parse(await readFile(process.env.MOCK_FILE, "utf8"));

  const since = new Date(Date.parse(TODAY + "T00:00:00Z") - 365 * 86400000).toISOString();

  // 1) Repos tuyos y donde colaboras
  const candidates = new Map();
  let cursor = null, me;
  do {
    const data = await gql(QUERY_LIST, { cursor });
    me = data.viewer;
    for (const r of me.repositories.nodes) candidates.set(r.nameWithOwner.toLowerCase(), r);
    cursor = me.repositories.pageInfo.hasNextPage ? me.repositories.pageInfo.endCursor : null;
  } while (cursor);

  // 2) Repos pedidos como "dueño/repo" que no salieron en la lista
  for (const inc of INCLUDE.filter((x) => x.includes("/") && !candidates.has(x))) {
    const [owner, name] = inc.split("/");
    try {
      const data = await gql(QUERY_REPO, { owner, name });
      if (data.repository) candidates.set(inc, data.repository);
    } catch (e) {
      console.warn(`⚠️  No pude leer ${inc}: ${e.message}`);
    }
  }

  // 3) Commits de cada repo
  const myAuthor = AUTHOR_EMAILS.length ? { emails: AUTHOR_EMAILS } : { id: me.id };
  const repos = [];
  for (const r of candidates.values()) {
    if (!wanted(r) || (r.isFork && !INCLUDE.length)) continue;
    const mine = r.owner.login.toLowerCase() === me.login.toLowerCase();
    let dates = await commitDates(r, since, mine ? null : myAuthor);
    if (!mine && AUTHOR_EMAILS.length) {
      // además, los commits asociados a tu cuenta (sin duplicar si coinciden)
      const byId = await commitDates(r, since, { id: me.id });
      if (byId.length > dates.length) dates = byId;
    }
    if (!dates.length && !INCLUDE.length) continue;
    repos.push({
      name: r.name,
      nameWithOwner: r.nameWithOwner,
      isPrivate: r.isPrivate,
      lang: r.primaryLanguage?.name || "Otro",
      langColor: r.primaryLanguage?.color || "#8b949e",
      dates,
    });
  }

  if (INCLUDE.length) {
    const found = repos.flatMap(keysOf);
    const missing = INCLUDE.filter((n) => !found.includes(n));
    if (missing.length) console.warn(`⚠️  No encontré estos repos (revisa el nombre o el acceso del token): ${missing.join(", ")}`);
  }
  for (const r of repos) console.log(`  · ${r.nameWithOwner}: ${r.dates.length} commits`);
  return { name: me.name, avatarUrl: me.avatarUrl, repos };
}

async function avatarDataUri(url) {
  if (!url) return null;
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const type = res.headers.get("content-type") || "image/png";
    const buf = Buffer.from(await res.arrayBuffer());
    return `data:${type};base64,${buf.toString("base64")}`;
  } catch {
    return null;
  }
}

const dayDiff = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 86400000);
const monthKey = (d) => d.slice(0, 7);

// 12 ventanas móviles de 30 días que terminan hoy (evita la caída falsa del mes en curso)
function bucketIndex(date) {
  const d = dayDiff(TODAY, date);
  if (d < 0 || d >= 360) return -1;
  return 11 - Math.floor(d / 30);
}

function buildProjects(list) {
  let rows = list.map((r) => {
    const spark = new Array(12).fill(0);
    let last = null;
    for (const d of r.dates) {
      const b = bucketIndex(d);
      if (b >= 0) spark[b]++;
      if (!last || d > last) last = d;
    }
    const label = LABELS[(r.nameWithOwner || "").toLowerCase()] || LABELS[r.name.toLowerCase()];
    return { name: label || r.name, isPrivate: r.isPrivate, lang: r.lang, langColor: r.langColor, commits: r.dates.length, spark, last };
  });

  if (PRIVATE_MODE === "group") {
    const priv = rows.filter((r) => r.isPrivate);
    rows = rows.filter((r) => !r.isPrivate);
    if (priv.length) {
      rows.push({
        name: `Repos privados (${priv.length})`, isPrivate: true, lang: "Varios", langColor: "#8b949e",
        commits: priv.reduce((s, r) => s + r.commits, 0),
        spark: Array.from({ length: 12 }, (_, i) => priv.reduce((s, r) => s + r.spark[i], 0)),
        last: priv.map((r) => r.last).filter(Boolean).sort().pop() || null,
      });
    }
  }
  rows.sort((a, b) => b.commits - a.commits);
  const all = rows;
  rows = rows.slice(0, MAX_REPOS);
  if (PRIVATE_MODE === "anonymize") {
    let n = 0;
    rows = rows.map((r) => (r.isPrivate ? { ...r, name: `Proyecto privado ${++n}` } : r));
  }
  return { rows, all };
}

function languages(all) {
  const map = new Map();
  for (const r of all) {
    const cur = map.get(r.lang) || { name: r.lang, color: r.langColor, value: 0 };
    cur.value += r.commits;
    map.set(r.lang, cur);
  }
  let langs = [...map.values()].sort((a, b) => b.value - a.value);
  if (langs.length > 5) {
    const rest = langs.slice(4);
    langs = [...langs.slice(0, 4), { name: "Otros", color: "#8b949e", value: rest.reduce((s, l) => s + l.value, 0) }];
  }
  return langs;
}

function streaks(daySet) {
  const prev = (d) => new Date(Date.parse(d + "T12:00:00Z") - 86400000).toISOString().slice(0, 10);
  const sorted = [...daySet].filter((d) => d <= TODAY).sort();
  let longest = 0, run = 0, before = null;
  for (const d of sorted) {
    run = before && prev(d) === before ? run + 1 : 1;
    longest = Math.max(longest, run);
    before = d;
  }
  let current = 0;
  let d = daySet.has(TODAY) ? TODAY : prev(TODAY); // hoy aún sin commits no corta la racha
  while (daySet.has(d)) { current++; d = prev(d); }
  return { current, longest };
}

// ---------- Utilidades SVG ----------
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const trunc = (s, n) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
const fmt = (n) => n.toLocaleString("es-CL");
const textW = (s, size) => s.length * size * 0.53; // ancho aproximado

function ago(date) {
  if (!date) return "sin actividad";
  const d = dayDiff(TODAY, date);
  if (d <= 0) return "hoy";
  if (d === 1) return "ayer";
  if (d < 30) return `hace ${d} días`;
  const m = Math.round(d / 30);
  return m === 1 ? "hace 1 mes" : `hace ${m} meses`;
}

function hbar(x, y, w, h, r = 4) {
  if (w <= 0) return "";
  r = Math.min(r, w, h / 2);
  return `M${x},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h - r} Q${x + w},${y + h} ${x + w - r},${y + h} H${x} Z`;
}

function sparkline(values, x, y, w, h, t, delay) {
  const max = Math.max(1, ...values);
  const step = w / (values.length - 1);
  const pts = values.map((v, i) => [x + i * step, y + h - (v / max) * (h - 3) - 1.5]);
  const line = pts.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" ");
  const area = `${line} L${x + w},${y + h} L${x},${y + h} Z`;
  const [lx, ly] = pts[pts.length - 1];
  return `<path class="fade" style="animation-delay:${delay}s" d="${area}" fill="${t.bar}" fill-opacity="0.12"/>
<path class="draw" style="animation-delay:${delay}s" pathLength="1" d="${line}" fill="none" stroke="${t.bar}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
<circle class="fade" style="animation-delay:${(Number(delay) + 0.8).toFixed(2)}s" cx="${lx.toFixed(1)}" cy="${ly.toFixed(1)}" r="3" fill="${t.bar}" stroke="${t.bg}" stroke-width="2"/>`;
}

const LOCK = (x, y, color) =>
  `<g transform="translate(${x},${y})" fill="none" stroke="${color}" stroke-width="1.4" stroke-linecap="round">` +
  `<rect x="0.7" y="5" width="9" height="7" rx="1.6" fill="${color}" fill-opacity="0.15"/>` +
  `<path d="M2.7 5 V3.4 a2.5 2.5 0 0 1 5 0 V5"/></g>`;

const ICONS = {
  commit: `<circle cx="8" cy="8" r="3"/><path d="M1 8h4M11 8h4"/>`,
  repo: `<path d="M3 2.5h8.5a1 1 0 0 1 1 1V13H4.2A1.2 1.2 0 0 1 3 11.8z"/><path d="M3 11.8A1.2 1.2 0 0 1 4.2 10.6H12.5"/>`,
  flame: `<path d="M8 1.5c.4 2.2 3.5 3.6 3.5 7A3.5 3.5 0 0 1 4.5 8.5c0-1.3.6-2.2 1.3-2.9.1 1.1.7 1.8 1.4 1.9C7 5.5 7.3 3.3 8 1.5z"/>`,
  trophy: `<path d="M5 2.5h6v3.2a3 3 0 0 1-6 0z"/><path d="M5 3.5H3a2 2 0 0 0 2 2.5M11 3.5h2a2 2 0 0 1-2 2.5M8 8.7V11M5.5 13.5h5M6.5 11h3l.5 2.5h-4z"/>`,
};
const icon = (name, x, y, color) =>
  `<g transform="translate(${x},${y})" fill="none" stroke="${color}" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</g>`;

// ---------- Panel ----------
function renderCard(d, t, mode) {
  const W = 840, P = 32, IW = W - 2 * P;
  let y = 0;
  const parts = [];
  const add = (s) => parts.push(s);

  // --- Encabezado
  const av = 52;
  add(`<circle cx="${P + av / 2}" cy="${P + av / 2}" r="${av / 2 + 2}" fill="none" stroke="${t.bar}" stroke-opacity="0.6" stroke-width="1.5"/>`);
  if (d.avatar) {
    add(`<clipPath id="av-${mode}"><circle cx="${P + av / 2}" cy="${P + av / 2}" r="${av / 2 - 1}"/></clipPath>
<image href="${d.avatar}" x="${P}" y="${P}" width="${av}" height="${av}" clip-path="url(#av-${mode})" preserveAspectRatio="xMidYMid slice"/>`);
  } else {
    const ini = d.displayName.split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
    add(`<circle cx="${P + av / 2}" cy="${P + av / 2}" r="${av / 2 - 1}" fill="${t.bar}" fill-opacity="0.18"/>
<text x="${P + av / 2}" y="${P + av / 2 + 6}" text-anchor="middle" font-size="18" font-weight="700" fill="${t.bar}">${esc(ini)}</text>`);
  }
  add(`<text x="${P + av + 16}" y="${P + 22}" font-size="20" font-weight="700" fill="${t.title}">${esc(d.displayName)}</text>
<text x="${P + av + 16}" y="${P + 44}" font-size="12.5" fill="${t.muted}">@${esc(USER)} · Actividad de desarrollo · últimos 12 meses</text>
<g transform="translate(${W - P},${P + 18})">
  <rect x="-148" y="-14" width="148" height="24" rx="12" fill="${t.tile}" stroke="${t.border}"/>
  <circle cx="-134" cy="-2" r="3.5" fill="#3fb950"><animate attributeName="opacity" values="1;.35;1" dur="2s" repeatCount="indefinite"/></circle>
  <text x="-124" y="2" font-size="11" fill="${t.text}">Actualizado ${esc(d.updatedShort)}</text>
</g>`);
  y = P + av + 22;

  // --- KPIs
  const kpis = [
    { icon: "commit", value: fmt(d.total), label: "Commits", sub: "en 12 meses" },
    { icon: "repo", value: fmt(d.projectCount), label: "Proyectos", sub: `${d.privateCount} privados` },
    { icon: "flame", value: fmt(d.streak.current), label: "Racha actual", sub: d.streak.current === 1 ? "día seguido" : "días seguidos" },
    { icon: "trophy", value: fmt(d.streak.longest), label: "Racha récord", sub: "días seguidos" },
  ];
  const gap = 12, tw = (IW - gap * 3) / 4, th = 78;
  kpis.forEach((k, i) => {
    const x = P + i * (tw + gap);
    add(`<g class="fade" style="animation-delay:${(0.05 + i * 0.07).toFixed(2)}s">
<rect x="${x}" y="${y}" width="${tw}" height="${th}" rx="10" fill="${t.tile}" stroke="${t.border}"/>
${icon(k.icon, x + 16, y + 15, t.bar)}
<text x="${x + 38}" y="${y + 27}" font-size="11" font-weight="600" fill="${t.muted}" letter-spacing=".4">${esc(k.label.toUpperCase())}</text>
<text x="${x + 16}" y="${y + 61}" font-size="28" font-weight="700" fill="${t.title}" font-variant-numeric="tabular-nums">${esc(k.value)}</text>
<text x="${x + 16 + k.value.length * 17.5 + 8}" y="${y + 61}" font-size="11.5" fill="${t.muted}">${esc(k.sub)}</text>
</g>`);
  });
  y += th + 36;

  // --- Proyectos
  const C = { name: P + 32, spark: 312, sparkW: 132, bar: 474, barW: 210 };
  add(`<text x="${P}" y="${y}" font-size="14" font-weight="700" fill="${t.title}">Commits por proyecto</text>
<text x="${C.spark}" y="${y}" font-size="10.5" fill="${t.muted}" letter-spacing=".4">TENDENCIA 12 MESES</text>
<text x="${C.bar}" y="${y}" font-size="10.5" fill="${t.muted}" letter-spacing=".4">VOLUMEN</text>
<text x="${W - P}" y="${y}" text-anchor="end" font-size="10.5" fill="${t.muted}" letter-spacing=".4">COMMITS</text>`);
  y += 14;
  const rowH = 52;
  const max = Math.max(1, ...d.rows.map((r) => r.commits));
  if (!d.rows.length) {
    add(`<text x="${W / 2}" y="${y + 30}" text-anchor="middle" font-size="13" fill="${t.muted}">Aún no hay commits en los últimos 12 meses</text>`);
    y += 50;
  }
  d.rows.forEach((r, i) => {
    const top = y + i * rowH, cy = top + rowH / 2;
    const delay = (0.25 + i * 0.08).toFixed(2);
    const w = r.commits ? Math.max(4, Math.round((r.commits / max) * C.barW)) : 0;
    const pct = d.total ? Math.round((r.commits / d.total) * 100) : 0;
    const nameX = C.name + (r.isPrivate ? 17 : 0);
    if (i % 2 === 0) add(`<rect x="${P - 10}" y="${top + 2}" width="${IW + 20}" height="${rowH - 4}" rx="8" fill="${t.bg2}"/>`);
    add(`<g class="fade" style="animation-delay:${delay}s">
<text x="${P}" y="${cy - 3}" font-size="12" font-weight="600" fill="${t.muted}" font-variant-numeric="tabular-nums">${String(i + 1).padStart(2, "0")}</text>
${r.isPrivate ? LOCK(C.name - 1, cy - 19, t.lock) : ""}
<text x="${nameX}" y="${cy - 4}" font-size="14" font-weight="600" fill="${t.title}">${esc(trunc(r.name, r.isPrivate ? 24 : 26))}</text>
<circle cx="${C.name + 4}" cy="${cy + 11}" r="4" fill="${r.langColor}"/>
<text x="${C.name + 13}" y="${cy + 15}" font-size="11.5" fill="${t.muted}">${esc(r.lang)} · ${esc(ago(r.last))}</text>
<text x="${W - P - 44}" y="${cy + 5}" text-anchor="end" font-size="15" font-weight="700" fill="${t.title}" font-variant-numeric="tabular-nums">${fmt(r.commits)}</text>
<text x="${W - P}" y="${cy + 5}" text-anchor="end" font-size="12" fill="${t.muted}" font-variant-numeric="tabular-nums">${pct}%</text>
</g>
${sparkline(r.spark, C.spark, cy - 13, C.sparkW, 26, t, delay)}
<rect x="${C.bar}" y="${cy - 4}" width="${C.barW}" height="8" rx="4" fill="${t.track}"/>
<path class="grow" style="animation-delay:${delay}s" d="${hbar(C.bar, cy - 4, w, 8)}" fill="${t.bar}"/>`);
  });
  y += d.rows.length * rowH;
  if (d.hiddenCount) {
    add(`<text x="${C.name}" y="${y + 14}" font-size="11.5" fill="${t.muted}">+ ${d.hiddenCount} proyecto${d.hiddenCount > 1 ? "s" : ""} más</text>`);
    y += 14;
  }
  y += 40;

  // --- Lenguajes
  add(`<text x="${P}" y="${y}" font-size="14" font-weight="700" fill="${t.title}">Lenguajes por commits</text>`);
  y += 16;
  const totalL = d.langs.reduce((s, l) => s + l.value, 0) || 1;
  let lx = P;
  d.langs.forEach((l, i) => {
    const w = (l.value / totalL) * IW - (i < d.langs.length - 1 ? 2 : 0);
    const first = i === 0, lastSeg = i === d.langs.length - 1;
    const r = 5;
    const path = first && lastSeg
      ? `M${lx + r},${y} H${lx + w - r} A${r},${r} 0 0 1 ${lx + w - r},${y + 10} H${lx + r} A${r},${r} 0 0 1 ${lx + r},${y} Z`
      : first
      ? `M${lx + r},${y} H${lx + w} V${y + 10} H${lx + r} A${r},${r} 0 0 1 ${lx + r},${y} Z`
      : lastSeg
      ? `M${lx},${y} H${lx + w - r} A${r},${r} 0 0 1 ${lx + w - r},${y + 10} H${lx} Z`
      : `M${lx},${y} H${lx + w} V${y + 10} H${lx} Z`;
    add(`<path class="grow" style="animation-delay:${(0.6 + i * 0.1).toFixed(2)}s" d="${path}" fill="${l.color}"/>`);
    lx += w + 2;
  });
  y += 30;
  let gx = P;
  d.langs.forEach((l) => {
    const pct = `${Math.round((l.value / totalL) * 100)}%`;
    add(`<circle cx="${gx + 4}" cy="${y - 4}" r="4" fill="${l.color}"/>
<text x="${gx + 13}" y="${y}" font-size="12" fill="${t.text}">${esc(l.name)} <tspan fill="${t.muted}">${pct}</tspan></text>`);
    gx += 13 + textW(`${l.name} ${pct}`, 12) + 22;
  });
  y += 42;

  // --- Mapa de calor (commits por día, 53 semanas)
  add(`<text x="${P}" y="${y}" font-size="14" font-weight="700" fill="${t.title}">Commits del año</text>
<text x="${W - P}" y="${y}" text-anchor="end" font-size="11.5" fill="${t.muted}">${fmt(d.total)} commits · ${fmt(d.activeDays)} días activos · mejor mes: <tspan fill="${t.title}" font-weight="700">${esc(d.bestMonth)}</tspan></text>`);
  y += 24;
  const cell = 11, pitch = 14, gx0 = P + 30;
  const cMax = Math.max(1, ...d.grid.flat().map((c) => c.v));
  // escala raíz: los días con pocos commits igual se notan
  const level = (v) => (v === 0 ? 0 : Math.min(4, Math.max(1, Math.ceil(4 * Math.sqrt(v / cMax)))));
  let prevMonth = null;
  d.grid.forEach((week, wi) => {
    const mo = Number(week[0].date.slice(5, 7)) - 1;
    if (mo !== prevMonth) {
      if (prevMonth !== null && wi < d.grid.length - 2)
        add(`<text x="${gx0 + wi * pitch}" y="${y}" font-size="10.5" fill="${t.muted}">${MONTHS[mo]}</text>`);
      prevMonth = mo;
    }
  });
  y += 8;
  [["lun", 1], ["mié", 3], ["vie", 5]].forEach(([lbl, wd]) =>
    add(`<text x="${P}" y="${y + wd * pitch + 9}" font-size="10" fill="${t.muted}">${lbl}</text>`)
  );
  d.grid.forEach((week, wi) => {
    const cells = week
      .filter((c) => c.date <= TODAY)
      .map((c, k) => `<rect x="${gx0 + wi * pitch}" y="${y + c.wd * pitch}" width="${cell}" height="${cell}" rx="2.5" fill="${t.heat[level(c.v)]}"${c.v ? "" : ` stroke="${t.border}" stroke-opacity="0.5"`}><title>${c.date}: ${c.v} commit${c.v === 1 ? "" : "s"}</title></rect>`)
      .join("");
    add(`<g class="fade" style="animation-delay:${(0.7 + wi * 0.012).toFixed(3)}s">${cells}</g>`);
  });
  y += 7 * pitch + 18;
  const kx = W - P - 5 * pitch - 30;
  add(`<text x="${kx - 8}" y="${y}" text-anchor="end" font-size="10.5" fill="${t.muted}">Menos</text>`);
  t.heat.forEach((c, i) => add(`<rect x="${kx + i * pitch}" y="${y - 10}" width="${cell}" height="${cell}" rx="2.5" fill="${c}"/>`));
  add(`<text x="${kx + 5 * pitch + 4}" y="${y}" font-size="10.5" fill="${t.muted}">Más</text>
<text x="${P}" y="${y}" font-size="10.5" fill="${t.muted}">Commits en la rama principal de tus repos públicos y privados (sin forks).</text>`);
  y += 26;

  const H = y;
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-labelledby="t-${mode} d-${mode}">
<title id="t-${mode}">Actividad de desarrollo de ${esc(d.displayName)}</title>
<desc id="d-${mode}">${esc(`${d.total} commits en 12 meses. ` + d.rows.map((r) => `${r.name}: ${r.commits} commits`).join("; "))}</desc>
<defs>
  <radialGradient id="glow-${mode}" cx="0.08" cy="0" r="0.7">
    <stop offset="0" stop-color="${t.glow}" stop-opacity="${mode === "dark" ? 0.16 : 0.07}"/>
    <stop offset="1" stop-color="${t.glow}" stop-opacity="0"/>
  </radialGradient>
</defs>
<style>
  text { font-family: ${FONT}; }
  .grow { transform-box: fill-box; transform-origin: left center; animation: grow .9s cubic-bezier(.2,.8,.2,1) backwards; }
  .fade { animation: fade .6s ease-out backwards; }
  .rise { transform-box: fill-box; transform-origin: center bottom; animation: rise .8s cubic-bezier(.2,.8,.2,1) backwards; }
  @keyframes rise { from { transform: scaleY(0); } }
  .draw { stroke-dasharray: 1; animation: draw 1.1s ease-out backwards; }
  @keyframes grow { from { transform: scaleX(0); } }
  @keyframes fade { from { opacity: 0; } }
  @keyframes draw { from { stroke-dashoffset: 1; } }
</style>
<rect x="0.5" y="0.5" width="${W - 1}" height="${H - 1}" rx="14" fill="${t.bg}" stroke="${t.border}"/>
<rect x="0.5" y="0.5" width="${W - 1}" height="${H - 1}" rx="14" fill="url(#glow-${mode})"/>
${parts.join("\n")}
</svg>
`;
}

// ---------- Main ----------
const src = await loadData();
const repoList = src.repos.filter((r) => wanted(r) && (r.dates.length || INCLUDE.length));
const { rows, all } = buildProjects(repoList);
const allDates = repoList.flatMap((r) => r.dates);

const byMonth = new Map();
for (const d of allDates) byMonth.set(monthKey(d), (byMonth.get(monthKey(d)) || 0) + 1);
const [ty, tm] = TODAY.split("-").map(Number);
const months = Array.from({ length: 12 }, (_, i) => {
  const key = new Date(Date.UTC(ty, tm - 12 + i, 1)).toISOString().slice(0, 7);
  return { key, label: MONTHS[Number(key.slice(5, 7)) - 1], year: key.slice(0, 4), value: byMonth.get(key) || 0 };
});
const best = months.reduce((a, b) => (b.value > a.value ? b : a), months[0]);

// grilla de 53 semanas (domingo a sábado) que termina esta semana
const perDay = new Map();
for (const d of allDates) perDay.set(d, (perDay.get(d) || 0) + 1);
const todayMs = Date.parse(TODAY + "T12:00:00Z");
const startMs = todayMs - (52 * 7 + new Date(todayMs).getUTCDay()) * 86400000;
const grid = [];
for (let w = 0; w < 53; w++) {
  const week = [];
  for (let wd = 0; wd < 7; wd++) {
    const date = new Date(startMs + (w * 7 + wd) * 86400000).toISOString().slice(0, 10);
    week.push({ date, wd, v: perDay.get(date) || 0 });
  }
  grid.push(week);
}

const data = {
  displayName: src.name || USER,
  avatar: await avatarDataUri(src.avatarUrl),
  rows,
  hiddenCount: Math.max(0, all.length - rows.length),
  projectCount: all.length,
  privateCount: repoList.filter((r) => r.isPrivate).length,
  total: allDates.length,
  langs: languages(all),
  streak: streaks(new Set(allDates)),
  grid,
  activeDays: perDay.size,
  bestMonth: best.value ? `${best.label} ${best.year}` : "—",
  updatedShort: new Date(TODAY + "T12:00:00Z").toLocaleDateString("es-CL", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }),
};

await mkdir(OUT_DIR, { recursive: true });
for (const mode of ["dark", "light"]) {
  await writeFile(`${OUT_DIR}/commits-${mode}.svg`, renderCard(data, THEMES[mode], mode));
}
console.log(`Panel generado en ${OUT_DIR}/: ${all.length} proyectos, ${allDates.length} commits.`);
