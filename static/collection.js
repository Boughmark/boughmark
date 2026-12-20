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
function branchMap(p) {
  const { Parents, Partners, Children } = relatives(p.id);
  const seen = new Set([p.id]);
  const unique = (list) =>
    list.filter((x) => !seen.has(x.id) && seen.add(x.id));
  const parents = unique(Parents),
    partners = unique(Partners),
    children = unique(Children);
  const rank = (x) =>
    partners.findIndex((y) =>
      relatives(x.id).Parents.some((n) => n.id === y.id),
    );
  children.sort((a, b) => rank(a) - rank(b));
  const groups = [
    ["Grandparents", unique(parents.flatMap((x) => relatives(x.id).Parents))],
    ["Parents", parents],
    [
      "Family",
      partners.length > 1
        ? [partners[0], p, ...partners.slice(1)]
        : [p, ...partners],
    ],
    ["Children", children],
    [
      "Grandchildren",
      unique(children.flatMap((x) => relatives(x.id).Children)),
    ],
  ];
  return `<div class="workbench"><aside><input id="find" type="search" placeholder="Find a person" aria-label="Find a person"><section id="list"></section></aside>
<div class="map"><div class="toolbar"><b>${esc(p.name)}</b><div>${btn("smaller", "−")}${btn("center", "Center")}${btn("larger", "+")}</div></div>
<div class="pan" tabindex="0" aria-label="Family tree. Scroll or drag to explore"><div class="chart"><svg aria-hidden="true"></svg>${groups
    .filter(([, a]) => a.length)
    .map(
      ([label, a]) =>
        `<div class="generation">${a.map((x) => `<div class="node ${x === p ? "focus" : ""}" data-id="${x.id}"><small>${x === p ? "Selected" : label === "Family" ? "Partner" : label}</small>${row(x, x === p ? "profile" : "tree")}</div>`).join("")}</div>`,
    )
    .join("")}</div></div>
<footer>Select a relative to follow their branch. Open the highlighted card for details.</footer></div></div>`;
}
function drawMap() {
  const chart = $(".chart"),
    pan = $(".pan");
  if (!chart) return;
  chart.style.zoom = zoom;
  const svg = chart.querySelector("svg");
  const nodes = new Map(
    [...chart.querySelectorAll(".node")].map((n) => [+n.dataset.id, n]),
  );
  const path = [];
  const center = (n) => n.offsetLeft + n.offsetWidth / 2;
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
      `<path class="union" d="M${l.offsetLeft + l.offsetWidth} ${l.offsetTop + l.offsetHeight / 2}H${r.offsetLeft}"/>`,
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
      const stem = (xs[0] + xs.at(-1)) / 2;
      const union = pairs.has(key);
      const join = bottom + 12;
      let d = "";
      if (!union && xs.length > 1) {
        for (const x of xs) d += `M${x} ${bottom}V${join}`;
        d += `M${xs[0]} ${join}H${xs.at(-1)}`;
      }
      const from = union
        ? p.offsetTop + p.offsetHeight / 2
        : xs.length > 1
          ? join
          : bottom;
      const left = Math.min(stem, ys[0]),
        right = Math.max(stem, ys.at(-1));
      const radius = Math.min(9, (right - left) / 2, (rail - from) / 2);
      const turn = (x) => (x === left ? radius : x === right ? -radius : 0);
      const a = turn(stem);
      d += `M${stem} ${from}V${rail - Math.abs(a)}Q${stem} ${rail} ${stem + a} ${rail}M${left + radius} ${rail}H${right - radius}`;
      for (const x of ys) {
        const b = turn(x);
        d += `M${x + b} ${rail}Q${x} ${rail} ${x} ${rail + Math.abs(b)}V${top}`;
      }
      path.push(`<path class="branch" d="${d}"/>`);
    }
  }
  svg.innerHTML = path.join("");
  const f = $(".node.focus");
  pan.scrollTo(
    (f.offsetLeft + f.offsetWidth / 2) * zoom - pan.clientWidth / 2,
    (f.offsetTop + f.offsetHeight / 2) * zoom - pan.clientHeight / 2,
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
  else if (["smaller", "larger", "center"].includes(name)) {
    zoom =
      name === "center"
        ? 1
        : Math.max(0.5, Math.min(1.6, zoom + (name === "larger" ? 0.1 : -0.1)));
    drawMap();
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
window.addEventListener("resize", drawMap);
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
