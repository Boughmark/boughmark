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
  const groups = [
    ["Grandparents", unique(parents.flatMap((x) => relatives(x.id).Parents))],
    ["Parents", parents],
    ["Family", [p, ...partners]],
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
  for (const { a, b, kind } of db.links) {
    const x = nodes.get(a),
      y = nodes.get(b);
    if (!x || !y) continue;
    let l = x.offsetLeft + x.offsetWidth / 2,
      r = y.offsetLeft + y.offsetWidth / 2,
      t = x.offsetTop + x.offsetHeight,
      u = y.offsetTop;
    if (kind === "partner") {
      if (x.offsetTop !== u) continue;
      path.push(`<path class="union" d="M${l} ${t - 4}v17H${r}V${t - 4}"/>`);
    } else if (u > t) {
      const m = t + (u - t) * 0.55;
      path.push(`<path d="M${l} ${t}C${l} ${m} ${r} ${m} ${r} ${u}"/>`);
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
