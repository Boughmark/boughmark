let evidence = [],
  category = "Events",
  zoom = 0.9,
  photoFilter = "All",
  currentPhoto,
  scale = 1;
const kinds = ["Events", "Notes", "Sources", "Citations"];
const byDate = (r) => Number(r.date.match(/\b\d{4}\b/)?.[0] || 9999);
const searchText = (s) =>
  s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const tabs = (options, selected, action) =>
  '<div class="switch">' +
  options
    .map(([k, label]) =>
      btn(action + ":" + k, label, k === selected ? "active" : ""),
    )
    .join("") +
  "</div>";
function research() {
  return (
    heading("Imported records · Owner only", "Research") +
    tabs(
      kinds.map((k) => [
        k,
        k + " <b>" + evidence.filter((r) => r.kind === k).length + "</b>",
      ]),
      category,
      "kind",
    ) +
    '<input id="query" type="search" aria-label="Search records" placeholder="Search by name, place, date or text"><section id="results"></section>'
  );
}
function entries(rows) {
  return (
    rows
      .slice()
      .sort((a, b) => byDate(a) - byDate(b))
      .map((r) =>
        btn(
          "entry:" + evidence.indexOf(r),
          `<span class="stamp">${esc(r.date || r.kind)}</span><span><strong>${esc(r.title)}</strong><span class="excerpt">${esc([r.place, r.people.map((id) => person(id)?.name).join(", "), r.body, ...r.links.map((i) => evidence[i].title)].filter(Boolean).join(" · "))}</span></span><span>›</span>`,
          "entry",
        ),
      )
      .join("") || "<p>No matching records.</p>"
  );
}
function results() {
  const q = searchText($("#query").value);
  $("#results").innerHTML = entries(
    evidence.filter(
      (r) =>
        r.kind === category &&
        searchText(
          [
            r.date,
            r.place,
            r.title,
            r.body,
            ...r.people.map((id) => person(id)?.name),
            ...r.links.map((i) => evidence[i].title),
          ].join(" "),
        ).includes(q),
    ),
  );
}
function associated(field, id) {
  const rows = evidence.filter((r) => r[field].includes(id));
  if (!rows.length) return "";
  const links = new Set(rows);
  for (const r of rows)
    for (const i of r.links)
      if (evidence[i].kind !== "Citations" || r.kind !== "Sources")
        links.add(evidence[i]);
  return (
    '<section class="timeline"><h3>Imported records</h3>' +
    entries([...links]) +
    "</section>"
  );
}
function entry(i) {
  const r = evidence[i];
  modal(`<small>${r.kind} · #${r.index + 1}</small><div class="flow">${btn("revise:" + i, "Edit record", "action")}${btn("versions:" + i, "History")}</div><p class="sync-state">${r.key ? (r.pending ? "Pending Gramps sync" : "Matches last Gramps sync") : "Boughmark only"}</p><h2>${esc(r.title)}</h2><p>${esc([r.date, r.place].filter(Boolean).join(" · "))}</p><div class="transcript">${esc(r.body)}</div>
${r.people.map((id) => row(person(id))).join("")}${tiles(db.photos.filter((p) => r.photos.includes(p.id)))}
${r.links.length ? "<h3>Related records</h3>" + entries(r.links.map((j) => evidence[j])) : ""}${btn("kind:" + r.kind, "Browse " + r.kind.toLowerCase() + " →")}`);
}
let depth = 3,
  autoScale = true;
// Lay out each household over the space reserved for its descendants.
function treeLayout(focus) {
  const seen = new Set(),
    rows = new Map(),
    cache = new Map();
  function kin(p) {
    if (!cache.has(p.id)) cache.set(p.id, relatives(p.id));
    return cache.get(p.id);
  }
  function claim(list) {
    return list.filter((x) => x && !seen.has(x.id) && seen.add(x.id));
  }
  const primary = claim([focus, ...kin(focus).Partners]);
  if (primary.length > 2) [primary[0], primary[1]] = [primary[1], primary[0]];
  const parents = primary.map((x) => claim(kin(x).Parents));
  const direct = claim(kin(focus).Children);
  const siblings = claim(kin(focus).Parents.flatMap((x) => kin(x).Children));
  function place(p, x, y) {
    if (!rows.has(y)) rows.set(y, []);
    rows.get(y).push({ p, x });
  }
  function pack(items) {
    return items.reduce((total, t) => total + t.width, 0);
  }
  function position(items, x) {
    let start = x - pack(items) / 2;
    for (const item of items) {
      item.draw(start + item.width / 2);
      start += item.width;
    }
  }
  function group(members, level, branches) {
    return {
      width: Math.max(members.length, pack(branches)),
      draw(x) {
        members.forEach((p, i) =>
          place(p, x + i - (members.length - 1) / 2, level),
        );
        position(branches, x);
      },
    };
  }
  function family(members, level, children) {
    const rank = (c) =>
      members.findIndex((m) => m !== focus && kin(c).Parents.includes(m));
    const kids =
      level < depth ? children || claim(kin(members[0]).Children) : [];
    kids.sort((a, b) => rank(a) - rank(b));
    const households = kids.map((c) => [c, ...claim(kin(c).Partners)]);
    return group(
      members,
      level,
      households.map((unit) => family(unit, level + 1)),
    );
  }
  const core = family(primary, 0, direct);
  const sides = siblings.map((s) => family([s, ...claim(kin(s).Partners)], 0));
  // Keep the focus next to their partner, with the focus's siblings on
  // the outside of the couple. Otherwise a sibling rail can cut across
  // the partner's incoming parent line.
  const at = primary.indexOf(focus);
  const left = parents.slice(0, at).some((unit) => unit.length);
  const right = parents.slice(at + 1).some((unit) => unit.length);
  const split = right ? sides.length : left ? 0 : Math.ceil(sides.length / 2);
  position([...sides.slice(0, split), core, ...sides.slice(split)], 0);

  // Anchor each parent group above its own children. Separate neighboring
  // groups only where their cards would overlap.
  let generation = primary.map((p, i) => ({ child: p, unit: parents[i] }));
  for (let level = 1; level <= depth && generation.length; level++) {
    const below = rows.get(1 - level);
    const blocks = generation
      .filter((g) => g.unit.length)
      .map(({ child, unit }) => {
        const children = below.filter(
          (n) =>
            n.p === child || kin(n.p).Parents.some((p) => unit.includes(p)),
        );
        const xs = children.map((n) => n.x);
        return { unit, x: (Math.min(...xs) + Math.max(...xs)) / 2 };
      });
    for (let i = 1; i < blocks.length; i++) {
      const prev = blocks[i - 1],
        block = blocks[i];
      block.x = Math.max(
        block.x,
        prev.x + (prev.unit.length + block.unit.length) / 2,
      );
    }
    generation = [];
    for (const { unit, x } of blocks) {
      unit.forEach((p, i) => {
        place(p, x + i - (unit.length - 1) / 2, -level);
        if (level < depth)
          generation.push({ child: p, unit: claim(kin(p).Parents) });
      });
    }
  }
  return [...rows.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, nodes]) => nodes.sort((a, b) => a.x - b.x));
}
function branchMap(p) {
  const rows = treeLayout(p),
    all = rows.flat();
  const min = Math.min(...all.map((n) => n.x)),
    max = Math.max(...all.map((n) => n.x));
  const card = ({ p: x, x: slot }) => {
    const dates = [x.birth, x.death].map(
      (d) => d?.match(/\b\d{4}\b/)?.[0] || "",
    );
    const years = dates[1] ? (dates[0] || "?") + " – " + dates[1] : dates[0];
    const photo = portraits(x.id)[0];
    return `<div class="node ${x === p ? "focus" : ""}" data-id="${x.id}" data-slot="${slot - min}" title="${esc(x.name)}"><button type="button" class="person" data-do="${x === p ? "profile" : "tree"}:${x.id}"><span class="face">${photo ? `<img loading="lazy" src="/api/photo/${photo.id}" alt="">` : esc(x.name[0])}</span><span><b>${esc(x.name)}</b>${years ? `<span class="muted">${years}</span>` : ""}</span></button></div>`;
  };
  return `<div class="workbench">
 <div class="treebar">
 <div class="treeTitle"><h1>Family tree</h1><span>${all.length} of ${db.people.length} people</span></div>
 <label class="depth"><select id="depth" aria-label="Generations">${[1, 2, 3, 4].map((n) => `<option value="${n}" ${depth === n ? "selected" : ""}>Up to ${2 * n + 1} generations</option>`).join("")}</select></label>
 <div class="lookup"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg><input id="find" type="search" autocomplete="off" placeholder="Find a person" aria-label="Find a person" aria-controls="list" aria-expanded="false"><section id="list" hidden></section></div>
 ${btn("new", "Add person", "action")}</div>
 <div class="pan" tabindex="0" aria-label="Family tree. Scroll or drag to explore"><div class="mapExtent"></div><div class="chart" data-columns="${max - min + 1}"><svg aria-hidden="true"></svg>${rows.map((nodes) => `<div class="generation">${nodes.map(card).join("")}</div>`).join("")}</div></div>
 <div class="maptools">${person(state.homePerson) ? btn("goHome", "Home") : ""}${btn("center", "Center")}${btn("fitTree", "Fit tree")}${btn("smaller", "−")}<output id="scale"></output>${btn("larger", "+")}</div>
 </div>`;
}
// Keep each stroke independent. An aligned only child needs no rail or bends.
// Using fixed layout slots avoids rounding drift between a couple and their child at fractional zoom.
function horizontal(left, right, y) {
  return left === right
    ? ""
    : `<line x1="${left}" y1="${y}" x2="${right}" y2="${y}"/>`;
}
function vertical(x, top, bottom) {
  return top === bottom
    ? ""
    : `<line x1="${x}" y1="${top}" x2="${x}" y2="${bottom}"/>`;
}
// Round only the outside elbows. A through-line at a junction stays straight.
function roundedRail(xs, start, y, stem, end) {
  const left = Math.min(stem, xs[0]),
    right = Math.max(stem, xs.at(-1));
  if (left === right)
    return vertical(stem, Math.min(start, end), Math.max(start, end));
  let lo = left,
    hi = right,
    lines = "";
  function leg(x, edge) {
    const inward = x === left ? 1 : x === right ? -1 : 0;
    const through = x === stem && (x === xs[0] || x === xs.at(-1));
    const radius =
      inward && !through
        ? Math.min(16, Math.abs(edge - y) - 3, (right - left) / 2)
        : 0;
    let tip = y;
    if (radius > 0) {
      tip += Math.sign(edge - y) * radius;
      const tangent = x + inward * radius;
      if (inward > 0) lo = tangent;
      else hi = tangent;
      const sweep = inward * (edge - y) > 0 ? 1 : 0;
      lines += `<path d="M${x} ${tip} A${radius} ${radius} 0 0 ${sweep} ${tangent} ${y}"/>`;
    }
    lines += vertical(x, Math.min(edge, tip), Math.max(edge, tip));
  }
  for (const x of xs) leg(x, start);
  leg(stem, end);
  return lines + horizontal(lo, hi, y);
}
function familyLines(xs, ys, from, bottom, rail, top, union) {
  const stem = (xs[0] + xs.at(-1)) / 2;
  let lines = "";
  if (!union && xs.length > 1) {
    const join = bottom + 12;
    lines = roundedRail(xs, bottom, join, stem, join);
    from = join;
  }
  return lines + roundedRail(ys, top, rail, stem, from);
}
function drawMap(fit = false) {
  const chart = $(".chart"),
    pan = $(".pan");
  if (!chart) return;
  const step = 178,
    width = Number(chart.dataset.columns) * step + 32;
  const height = chart.querySelectorAll(".generation").length * 116 + 36;
  const ratio = Math.min(pan.clientWidth / width, pan.clientHeight / height, 1);
  if (autoScale) zoom = Math.max(0.78, ratio);
  if (fit) zoom = ratio;
  chart.style.zoom = zoom;
  chart.style.width = width + "px";
  chart.style.height = height + "px";
  // Reserve scroll room on both sides even when home is a leaf at the edge.
  const f = $(".node.focus");
  const home = !fit && +f.dataset.id === state.homePerson;
  const extent = $(".mapExtent");
  extent.style.width = home ? width * zoom + pan.clientWidth + "px" : "0";
  extent.style.height = home ? height * zoom + pan.clientHeight + "px" : "0";
  chart.style.left =
    Math.max(0, (pan.clientWidth / zoom - (home ? 0 : width)) / 2) + "px";
  chart.style.top =
    Math.max(0, (pan.clientHeight / zoom - (home ? 0 : height)) / 2) + "px";
  for (const n of chart.querySelectorAll(".node"))
    n.style.marginLeft = +n.dataset.slot * step + 26 + "px";
  $("#scale").textContent = Math.round(zoom * 100) + "%";

  const svg = chart.querySelector("svg");
  const nodes = new Map(
    [...chart.querySelectorAll(".node")].map((n) => [+n.dataset.id, n]),
  );
  const path = [];
  const center = (n) => +n.dataset.slot * step + 26 + n.offsetWidth / 2;
  const rows = [...chart.querySelectorAll(".generation")];
  const pairs = new Set();
  for (const { a, b, kind } of db.links) {
    if (kind !== "partner") continue;
    const x = nodes.get(a),
      y = nodes.get(b);
    if (!x || !y || x.parentElement !== y.parentElement) continue;
    const [l, r] = center(x) < center(y) ? [x, y] : [y, x];
    if (l.nextElementSibling !== r) continue;
    pairs.add([l.dataset.id, r.dataset.id].join(","));
    path.push(
      `<g class="union">${horizontal(center(l) + l.offsetWidth / 2, center(r) - r.offsetWidth / 2, l.offsetTop + l.offsetHeight / 2)}</g>`,
    );
  }
  for (let i = 1; i < rows.length; i++) {
    const families = new Map();
    for (const child of rows[i].children) {
      const parents = relatives(+child.dataset.id)
        .Parents.map((p) => nodes.get(p.id))
        .filter((n) => n?.parentElement === rows[i - 1])
        .sort((a, b) => center(a) - center(b));
      if (!parents.length) continue;
      const key = parents.map((n) => n.dataset.id).join(",");
      if (!families.has(key)) families.set(key, { parents, children: [] });
      families.get(key).children.push(child);
    }
    let lane = 0;
    for (const [key, { parents, children }] of families) {
      const p = parents[0],
        bottom = p.offsetTop + p.offsetHeight,
        top = children[0].offsetTop;
      const rail =
        bottom +
        (top - bottom) * (0.38 + (0.36 * ++lane) / (families.size + 1));
      const xs = parents.map(center),
        ys = children.map(center);
      const union = pairs.has(key);
      const from = union ? p.offsetTop + p.offsetHeight / 2 : bottom;
      const lines = familyLines(xs, ys, from, bottom, rail, top, union);
      path.push(`<g class="branch">${lines}</g>`);
    }
  }
  svg.innerHTML = path.join("");
  const card = f.getBoundingClientRect(),
    viewport = pan.getBoundingClientRect();
  if (fit) pan.scrollTo(0, 0);
  else
    pan.scrollBy(
      card.left + card.width / 2 - viewport.left - pan.clientWidth / 2,
      card.top + card.height / 2 - viewport.top - pan.clientHeight / 2,
    );
  let drag;
  pan.onpointerdown = (e) => {
    if (e.pointerType === "mouse" && !e.target.closest("button")) {
      pan.setPointerCapture(e.pointerId);
      drag = [e.clientX + pan.scrollLeft, e.clientY + pan.scrollTop];
    }
  };
  pan.onpointermove = (e) => {
    if (drag) pan.scrollTo(drag[0] - e.clientX, drag[1] - e.clientY);
  };
  pan.onlostpointercapture = () => (drag = null);
}
function filtered() {
  const q = searchText($("#photoSearch")?.value || "");
  return db.photos.filter((ph) => {
    const names = db.tags
      .filter((t) => t.photo === ph.id)
      .map((t) => person(t.person).name);
    return (
      (photoFilter === "All" ||
        (photoFilter === "Tagged") === Boolean(names.length)) &&
      searchText([ph.title, ...names].join(" ")).includes(q)
    );
  });
}
function gallery() {
  const list = filtered();
  $("#gallery").innerHTML =
    list
      .map((ph) =>
        btn(
          "photo:" + ph.id,
          `<img loading="lazy" src="/api/photo/${ph.id}" alt="${esc(ph.title)}"><span>${esc(
            db.people
              .filter((p) => tagged(ph.id, p.id))
              .map((p) => p.name)
              .join(", ") || ph.title,
          )}</span>`,
          "print",
        ),
      )
      .join("") || "<p>No photographs match this view.</p>";
}
function viewer(ph) {
  currentPhoto = ph.id;
  scale = 1;
  const list = filtered(),
    pos = list.indexOf(ph);
  return `<div class="lightbox"><div class="frame"><div class="lens"><img class="full" src="/api/photo/${ph.id}" alt="${esc(ph.title)}"></div><div class="controls">${list.length > 1 && pos >= 0 ? btn("prev", "← Previous") + (pos + 1) + " / " + list.length + btn("next", "Next →") : ""}${btn("magnify", "Zoom in")}${btn("reset", "Fit")}</div></div><div class="caption">`;
}
function restoreZoom() {
  autoScale = state.treeView.zoom === null;
  if (!autoScale) zoom = state.treeView.zoom / 100;
}
// Serialize writes and skip superseded clicks while a request is in flight.
let pendingView = Promise.resolve();
function saveView(percent) {
  const view = { depth, zoom: percent };
  state.treeView = view;
  pendingView = pendingView.then(async () => {
    if (view !== state.treeView) return;
    try {
      await request("tree-view", JSON.stringify(view));
    } catch {
      if (view === state.treeView)
        notice(
          "Tree view could not be saved. Change zoom or generations to retry.",
        );
    }
  });
}
function browse(name, key, id) {
  if (name === "revise") {
    revise(id);
    return true;
  }
  if (name === "versions") {
    run(() => versions(id));
    return true;
  }
  if (name === "kind") {
    category = key.split(":")[1];
    render("research");
  } else if (name === "entry") entry(id);
  else if (["smaller", "larger", "center", "fitTree"].includes(name)) {
    if (name === "center") restoreZoom();
    else if (name !== "fitTree") {
      autoScale = false;
      const percent = Math.max(
        15,
        Math.min(180, Math.round(zoom * 100) + (name === "larger" ? 10 : -10)),
      );
      zoom = percent / 100;
      saveView(percent);
    }
    drawMap(name === "fitTree");
  } else if (name === "filter") {
    photoFilter = key.split(":")[1];
    const q = $("#photoSearch").value;
    render("photos");
    $("#photoSearch").value = q;
    gallery();
  } else if (name === "next" || name === "prev") {
    const list = filtered(),
      i = list.findIndex((x) => x.id === currentPhoto);
    if (i >= 0)
      photo(
        list[(i + (name === "next" ? 1 : -1) + list.length) % list.length].id,
      );
  } else if (name === "magnify" || name === "reset") {
    scale = name === "reset" ? 1 : Math.min(4, scale + 0.5);
    $(".lens img").style.width = scale * 100 + "%";
    $(".lens img").style.height = scale * 100 + "%";
    $(".lens").scrollTo(
      ($(".lens").scrollWidth - $(".lens").clientWidth) / 2,
      ($(".lens").scrollHeight - $(".lens").clientHeight) / 2,
    );
  } else return false;
  return true;
}
document.addEventListener("keydown", (e) => {
  if (
    !dialog.open ||
    !$(".lightbox") ||
    e.target.matches("input,select,textarea")
  )
    return;
  if (e.key === "ArrowLeft" || e.key === "ArrowRight")
    browse(e.key === "ArrowLeft" ? "prev" : "next");
});
window.addEventListener("resize", () => drawMap());
function anchorPerson() {
  const weight = new Map();
  for (const { a, b } of db.links)
    for (const id of [a, b]) weight.set(id, (weight.get(id) || 0) + 1);
  for (const { person } of db.tags)
    weight.set(person, (weight.get(person) || 0) + 0.15);
  return [...db.people].sort(
    (a, b) => (weight.get(b.id) || 0) - (weight.get(a.id) || 0),
  )[0];
}
const fieldName = (k) =>
  ({
    location: "Place",
    date: "Date",
    text: "Note text",
    page: "Page or reference",
    confidence: "Confidence (0–4)",
  })[k] || k[0].toUpperCase() + k.slice(1);
function revise(i) {
  const r = evidence[i];
  const fields = Object.entries(r.fields)
    .map(([k, v]) => {
      let input;
      if (k === "location")
        input = `<select name="location"><option value="">No place</option>${Object.entries(
          r.places,
        )
          .map(
            ([h, name]) =>
              `<option value="${esc(h)}" ${v === h ? "selected" : ""}>${esc(name)}</option>`,
          )
          .join("")}</select>`;
      else if (k === "confidence")
        input = `<select name="confidence">${[0, 1, 2, 3, 4].map((n) => `<option ${v === String(n) ? "selected" : ""}>${n}</option>`).join("")}</select>`;
      else if (k === "text" && r.styled)
        input = `<div class="transcript">${esc(v)}</div><p>Existing formatting is protected. Add a paragraph below, or revise the formatted text in Gramps.</p><textarea name="append" rows="5"></textarea>`;
      else
        input = `<textarea name="${k}" rows="${["text", "description", "body"].includes(k) ? 6 : 2}" ${k === "date" && r.key ? 'placeholder="YYYY, YYYY-MM or YYYY-MM-DD"' : ""}>${"\n" + esc(v)}</textarea>`;
      return `<label>${fieldName(k)}${input}</label>`;
    })
    .join("");
  modal(
    `<small>${r.kind} · #${r.index + 1}</small><h2>Edit record</h2><form id="revision" data-index="${i}">${fields}<p>${r.key ? "Save here first. Run desktop sync to update Gramps." : "These edits stay in Boughmark."} Original imports stay unchanged.</p><div class="flow"><button class="action">Save changes</button>${btn("entry:" + i, "Cancel")}</div></form>`,
  );
}
async function saveRevision(form, values) {
  const i = +form.dataset.index,
    r = evidence[i];
  if (values.append) values.text = r.fields.text + "\n" + values.append;
  delete values.append;
  const changes = Object.fromEntries(
    Object.entries(values).filter(
      ([k, v]) => v !== r.fields[k].replaceAll("\r\n", "\n"),
    ),
  );
  if (!Object.keys(changes).length) return entry(i);
  evidence = await request(
    "research",
    JSON.stringify({
      index: r.index,
      batch: r.batch,
      version: r.version,
      changes,
    }),
    { "Content-Type": "application/json" },
  );
  if ($("#query")) results();
  entry(i);
  notice("Changes saved");
}
async function versions(i) {
  const r = evidence[i];
  const history = await request(`research/${r.batch}/${r.index}/history`);
  modal(
    `<small>Previous versions · UTC</small><h2>${esc(r.title)}</h2>${btn("entry:" + i, "Back to record")}${
      history
        .map(
          (h) =>
            `<details class="previous"><summary>${esc(h.changed)} · ${esc(h.reason)}</summary>${Object.entries(
              h.fields,
            )
              .map(
                ([k, v]) =>
                  `<b>${fieldName(k)}</b><div class="transcript">${esc(k === "location" ? r.places[v] || "" : v)}</div>`,
              )
              .join("")}</details>`,
        )
        .join("") || "<p>No earlier edits.</p>"
    }`,
  );
}
