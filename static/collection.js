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
// Reserve the direct ancestors first, so a side branch cannot claim them.
function treeLayout(focus) {
  const seen = new Set(),
    cache = new Map();
  function kin(p) {
    if (!cache.has(p.id)) cache.set(p.id, relatives(p.id));
    return cache.get(p.id);
  }
  function claim(list) {
    return list.filter((p) => p && !seen.has(p.id) && seen.add(p.id));
  }
  const primary = claim([focus, ...kin(focus).Partners]);
  if (primary.length > 2) [primary[0], primary[1]] = [primary[1], primary[0]];
  const levels = [[primary]];
  for (let i = 0; i < depth; i++) {
    const parents = levels[0]
      .flat()
      .map((p) => claim(kin(p).Parents))
      .filter((unit) => unit.length);
    if (!parents.length) break;
    levels.unshift(parents);
  }
  const last = levels.length - 1 + depth;
  // Walk back down from each ancestor. Keep siblings outside the couple
  // so each partner's incoming branch stays on its own side.
  for (let i = 1; i <= last; i++) {
    const spine = levels[i] || [],
      next = [],
      placed = new Set();
    const direct = new Map();
    for (const unit of spine)
      for (const child of unit)
        for (const parent of kin(child).Parents)
          direct.set(parent, { child, unit });
    const above = new Set(levels[i - 1].flat());
    const pending = spine.filter(
      (unit) => !unit.some((c) => kin(c).Parents.some((p) => above.has(p))),
    );
    let previousChild;
    const anchors = levels[i - 1].map((family) =>
      family.map((p) => direct.get(p)).find(Boolean),
    );
    // A couple can have ancestral families far apart in the row above.
    // Branches between those two lines would split the couple. Stop those
    // branches here until the user focuses on one of those relatives.
    const enclosed = new Set();
    let start;
    anchors.forEach((link, j) => {
      if (!link) return;
      if (link.unit === previousChild)
        for (let k = start + 1; k < j; k++) enclosed.add(k);
      previousChild = link.unit;
      start = j;
    });
    for (const [j, family] of levels[i - 1].entries()) {
      const link = anchors[j];
      if (enclosed.has(j)) continue;
      const kids = claim(family.flatMap((p) => kin(p).Children));
      const sides = kids.map((c) => [c, ...claim(kin(c).Partners)]);
      if (!link) {
        next.push(...sides);
        continue;
      }
      const { child, unit } = link;
      while (
        pending.length &&
        spine.indexOf(pending[0]) < spine.indexOf(unit)
      ) {
        const missing = pending.shift();
        next.push(missing);
        placed.add(missing);
      }
      const split =
        unit.length === 1
          ? Math.ceil(sides.length / 2)
          : unit[0] === child
            ? sides.length
            : 0;
      next.push(...sides.slice(0, split));
      if (!placed.has(unit)) {
        next.push(unit);
        placed.add(unit);
      }
      next.push(...sides.slice(split));
    }
    // A generation can have an incomplete pedigree on either side.
    for (const [index, unit] of spine.entries()) {
      if (placed.has(unit)) continue;
      const following = spine.slice(index + 1).find((u) => placed.has(u));
      next.splice(following ? next.indexOf(following) : next.length, 0, unit);
    }
    if (!next.length) break;
    levels[i] = next;
  }
  return packRows(levels, kin);
}
// The whole tree uses household nodes. Each visible partner group stays
// together and each account only sees people supplied by its archive API.
const folded = new Set();
let branchControls = new Map(),
  overview = false;
function entireTree(focus) {
  const people = new Map(db.people.map((p) => [p.id, p]));
  const partners = new Map(db.people.map((p) => [p, []]));
  const houses = new Map(),
    units = [];
  for (const { a, b, kind } of db.links) {
    const x = people.get(a),
      y = people.get(b);
    if (!x || !y || kind !== "partner") continue;
    partners.get(x).push(y);
    partners.get(y).push(x);
  }
  for (const p of db.people) {
    if (houses.has(p)) continue;
    const h = { members: [p], neighbors: new Map(), branches: new Map() };
    houses.set(p, h);
    units.push(h);
    for (const member of h.members)
      for (const partner of partners.get(member)) {
        if (houses.has(partner)) continue;
        houses.set(partner, h);
        h.members.push(partner);
      }
    if (h.members.length === 3) {
      const center = h.members.findIndex((p) => partners.get(p).length === 2);
      if (center >= 0)
        [h.members[1], h.members[center]] = [h.members[center], h.members[1]];
    }
  }
  for (const { a, b, kind } of db.links) {
    if (kind !== "parent") continue;
    const x = houses.get(people.get(a)),
      y = houses.get(people.get(b));
    if (!x || !y || x === y) continue;
    x.neighbors.set(y, { delta: 1, person: x.members[0] });
    y.neighbors.set(x, { delta: -1, person: people.get(b) });
  }
  // Orient folds away from a stable root. A second route or a cycle
  // never creates a second copy of a person.
  const visited = new Set(),
    roots = [];
  const root = houses.get(people.get(state.homePerson)) || units[0];
  for (const first of [root, ...units]) {
    if (visited.has(first)) continue;
    roots.push(first);
    visited.add(first);
    first.level = 0;
    const queue = [first];
    for (const h of queue)
      for (const [next, { delta, person: p }] of h.neighbors) {
        if (visited.has(next)) continue;
        visited.add(next);
        queue.push(next);
        next.level = h.level + delta;
        const key = p.id + ":" + delta;
        if (!h.branches.has(key))
          h.branches.set(key, { key, p, delta, units: [] });
        h.branches.get(key).units.push(next);
        next.parent = h;
        next.via = key;
        next.anchor = p;
      }
    for (const h of queue.reverse()) {
      h.size = (h.size || 0) + 1;
      if (h.parent) h.parent.size = (h.parent.size || 0) + h.size;
    }
  }
  // Search and Home reopen only the path needed to reveal their target.
  for (let h = houses.get(focus); h?.parent; h = h.parent) folded.delete(h.via);
  branchControls = new Map();
  const levels = new Map();
  function visit(h, side = 0) {
    if (!levels.has(h.level)) levels.set(h.level, []);
    const relatives = [];
    for (const branch of h.branches.values()) {
      const { key, p, units } = branch;
      if (!branchControls.has(p)) branchControls.set(p, []);
      branchControls.get(p).push(branch);
      if (!folded.has(key)) relatives.push(...units);
    }
    const above = relatives.filter((u) => u.level < h.level);
    const below = relatives.filter((u) => u.level > h.level);
    above.sort((a, b) => b.size - a.size);
    below.sort((a, b) => b.size - a.size);
    const left = [],
      right = [];
    for (const [j, u] of above.entries()) {
      const dir = j === 0 ? side || -1 : -(side || -1);
      (dir < 0 ? left : right).push(u);
      if (h.members.length === 2 && h.members[dir < 0 ? 0 : 1] !== u.anchor)
        h.members.reverse();
    }
    for (const [j, u] of below.entries()) {
      const dir = side || (j % 2 ? 1 : -1);
      (dir < 0 ? left : right).push(u);
    }
    for (const child of left) visit(child, -1);
    levels.get(h.level).push(h.members);
    for (const child of right.reverse()) visit(child, 1);
  }
  for (const first of roots) visit(first);
  const rows = [...levels].sort(([a], [b]) => a - b).map(([, row]) => row);
  return packRows(orderHouseholds(rows), (p) => relatives(p.id));
}
// Alternate between parent and child order to keep sibling sets together.
// Preserve the best ordering if a later sweep moves an overlap elsewhere.
function orderHouseholds(rows) {
  const links = new Map(db.people.map((p) => [p, { up: [], down: [] }]));
  const index = new Map(db.people.map((p) => [p.id, p]));
  for (const { a, b, kind } of db.links) {
    const x = index.get(a),
      y = index.get(b);
    if (kind !== "parent" || !x || !y) continue;
    links.get(x).down.push(y);
    links.get(y).up.push(x);
  }
  const slots = (row) => new Map(row.flat().map((p, i) => [p, i]));
  function sort(row, adjacent, side) {
    const ranks = slots(adjacent);
    const score = (members) => {
      const values = members
        .flatMap((p) => links.get(p)[side])
        .map((p) => ranks.get(p))
        .filter(Number.isFinite);
      return values.length
        ? values.reduce((x, y) => x + y) / values.length
        : null;
    };
    const known = row
      .filter((u) => score(u) !== null)
      .sort((a, b) => score(a) - score(b));
    let j = 0;
    for (const [i, unit] of row.entries()) {
      if (score(unit) !== null) row[i] = known[j++];
      const pair = row[i];
      if (side === "up" && pair.length === 2) {
        const [l, r] = pair.map((p) => score([p]));
        if (l !== null && r !== null && l > r) pair.reverse();
      }
    }
  }
  function crossings() {
    let n = 0;
    for (let i = 1; i < rows.length; i++) {
      const rank = slots(rows[i - 1]),
        prev = [];
      for (const child of rows[i].flat()) {
        const x = links
          .get(child)
          .up.map((p) => rank.get(p))
          .filter(Number.isFinite);
        if (!x.length) continue;
        const center = (Math.min(...x) + Math.max(...x)) / 2;
        for (const v of prev) if (v > center) n++;
        prev.push(center);
      }
    }
    return n;
  }
  let best = rows.map((row) => row.map((u) => u.slice())),
    count = crossings();
  for (let pass = 0; pass < 8 && count; pass++) {
    if (pass % 2)
      for (let i = rows.length - 2; i >= 0; i--)
        sort(rows[i], rows[i + 1], "down");
    else for (let i = 1; i < rows.length; i++) sort(rows[i], rows[i - 1], "up");
    const n = crossings();
    if (n < count) {
      count = n;
      best = rows.map((row) => row.map((u) => u.slice()));
    }
  }
  return best;
}

function foldButtons(p) {
  if (depth !== 0) return "";
  return (branchControls.get(p) || [])
    .map(({ key, delta }) => {
      const open = !folded.has(key);
      const label =
        (open ? "Collapse " : "Expand ") +
        (delta < 0 ? "parent" : "child") +
        " branch of " +
        esc(p.name);
      return `<button class="fold ${delta < 0 ? "up" : "down"}" data-do="fold:${key}" aria-label="${label}" title="${label}" aria-expanded="${open}">${open ? "−" : "+"}</button>`;
    })
    .join("");
}
function packRows(levels, kin) {
  // Center parents over their children. Pack neighboring households as a
  // single block whenever the desired centers would overlap.
  const positions = new Map(),
    rows = [];
  for (const units of levels.reverse()) {
    let offset = 0;
    const blocks = [];
    for (const unit of units) {
      const xs = unit
        .flatMap((p) => kin(p).Children.map((c) => positions.get(c)))
        .filter(Number.isFinite);
      const center = offset + (unit.length - 1) / 2;
      const target = xs.length
        ? (Math.min(...xs) + Math.max(...xs)) / 2 - center
        : null;
      const block = {
        unit,
        offset,
        sum: target ?? 0,
        n: target === null ? 0 : 1,
      };
      blocks.push(block);
      offset += unit.length;
    }
    let previous = null;
    for (const block of blocks) {
      if (!block.n) continue;
      while (previous && previous.sum / previous.n > block.sum / block.n) {
        block.sum += previous.sum;
        block.n += previous.n;
        previous.n = 0;
        previous = previous.before;
      }
      block.before = previous;
      previous = block;
    }
    const row = [];
    let shift = previous ? previous.sum / previous.n : -(offset - 1) / 2;
    for (const block of blocks.reverse()) {
      if (block.n) shift = block.sum / block.n;
      const { unit } = block;
      unit.forEach((p, j) => {
        const x = Math.round((shift + block.offset + j) * 2) / 2;
        positions.set(p, x);
        row.push({ p, x });
      });
    }
    rows.unshift(row.sort((a, b) => a.x - b.x));
  }
  return rows;
}
function branchMap(p) {
  const rows = depth === 0 ? entireTree(p) : treeLayout(p),
    all = rows.flat();
  const min = Math.min(...all.map((n) => n.x)),
    max = Math.max(...all.map((n) => n.x));
  const card = ({ p: x, x: slot }) => {
    const dates = [x.birth, x.death].map(
      (d) => d?.match(/\b\d{4}\b/)?.[0] || "",
    );
    const years = dates[1] ? (dates[0] || "?") + " – " + dates[1] : dates[0];
    const photo = portraits(x.id)[0];
    return `<div class="node ${x === p ? "focus" : ""}" data-id="${x.id}" data-slot="${slot - min}" title="${esc(x.name)}"><button type="button" class="person" aria-label="${esc(x.name)}" data-do="${x === p ? "profile" : "tree"}:${x.id}"><span class="face">${photo ? `<img loading="lazy" src="/api/photo/${photo.id}" alt="">` : esc(x.name[0])}</span><span><b>${esc(x.name)}</b>${years ? `<span class="muted">${years}</span>` : ""}</span></button>${foldButtons(x)}</div>`;
  };
  return `<div class="workbench${depth === 0 ? " whole" : ""}">
 <div class="treebar">
 <div class="treeTitle"><h1>Family tree</h1><span>${all.length} of ${db.people.length} people</span>${depth === 0 && folded.size ? btn("expandAll", "Expand all") : ""}</div>
 <label class="depth"><select id="depth" aria-label="Generations"><option value="0" ${depth === 0 ? "selected" : ""}>Entire tree</option>${[1, 2, 3, 4].map((n) => `<option value="${n}" ${depth === n ? "selected" : ""}>Up to ${2 * n + 1} generations</option>`).join("")}</select></label>
 <div class="lookup"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg><input id="find" type="search" autocomplete="off" placeholder="Find a person" aria-label="Find a person" aria-controls="list" aria-expanded="false"><section id="list" hidden></section></div>
 ${btn("new", "Add person", "action")}</div>
 <div class="pan" tabindex="0" aria-label="Family tree. Scroll or drag to explore"><div class="mapExtent"></div><div class="chart${max - min >= 11 ? " compact" : ""}" data-columns="${max - min + 1}"><svg aria-hidden="true"></svg>${rows.map((nodes) => `<div class="generation">${nodes.map(card).join("")}</div>`).join("")}</div></div>
 ${depth === 0 ? '<div class="treeHint">Select a card to zoom in</div>' : ""}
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
  const compact = chart.classList.contains("compact");
  const step = compact ? 154 : 178,
    width = Number(chart.dataset.columns) * step + 32;
  const count = chart.querySelectorAll(".generation").length;
  let height = count * (compact ? 108 : 116) + 36;
  const ratio = Math.min(pan.clientWidth / width, pan.clientHeight / height, 1);
  if (autoScale) zoom = Math.max(0.78, ratio);
  if (fit) zoom = ratio;
  const mini = depth === 0 && zoom < 0.42;
  chart.classList.toggle("mini", mini);
  chart.style.gap = "";
  if (depth === 0) $(".treeHint").hidden = !mini;
  if (mini) {
    // Fill the vertical space independently of the width of a generation.
    const spacing = Math.max(
      108,
      Math.min(126, (pan.clientHeight * 0.68) / count) / zoom,
    );
    height = Math.max(height, count * spacing);
    chart.style.gap = spacing - 60 + "px";
    chart.style.setProperty("--hairline", 1 / zoom + "px");
    chart.style.setProperty("--mark", Math.max(60, 12 / zoom) + "px");
  }
  chart.style.zoom = zoom;
  chart.style.width = width + "px";
  chart.style.height = height + "px";
  // Reserve scroll room on both sides even when home is a leaf at the edge.
  const f = $(".node.focus");
  const home = !fit && (depth === 0 || +f.dataset.id === state.homePerson);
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
    // When two runs overlap, the branch travelling right must pass
    // below its neighbor. Reverse the order for branches travelling left.
    const lanes = new Map(),
      runs = [];
    let lastRight = -Infinity,
      lane = 0;
    for (const { parents, children } of families.values()) {
      const stem = (center(parents[0]) + center(parents.at(-1))) / 2;
      if (Math.min(stem, center(children[0])) <= lastRight)
        lane += stem > center(children.at(-1)) ? 1 : -1;
      else lane = 0;
      lastRight = Math.max(stem, center(children.at(-1)));
      if (depth === 0) {
        // Entire-tree rails can span several other households. Reserve a
        // distinct lane for every overlapping interval, even non-neighbors.
        const left = Math.min(stem, center(children[0]));
        const direction = stem > center(children.at(-1)) ? 1 : -1;
        while (
          runs.some(
            (r) => r.lane === lane && r.right >= left && r.left <= lastRight,
          )
        )
          lane += direction;
        runs.push({ left, right: lastRight, lane });
      }
      lanes.set(children, lane);
    }
    const offsets = [...lanes.values()];
    const minLane = Math.min(0, ...offsets),
      maxLane = Math.max(0, ...offsets);
    for (const [key, { parents, children }] of families) {
      const p = parents[0],
        bottom = p.offsetTop + p.offsetHeight,
        top = children[0].offsetTop;
      const rail =
        bottom +
        (top - bottom) *
          (0.5 +
            ((lanes.get(children) - (minLane + maxLane) / 2) * 0.22) /
              (maxLane - minLane || 1));
      const xs = parents.map(center),
        ys = children.map(center);
      const union = pairs.has(key);
      const from = union ? p.offsetTop + p.offsetHeight / 2 : bottom;
      const lines = familyLines(xs, ys, from, bottom, rail, top, union);
      const ref = "rail-" + path.length;
      const gap =
        depth === 0 ? `<use class="crossingGap" href="#${ref}"/>` : "";
      path.push(`${gap}<g id="${ref}" class="branch">${lines}</g>`);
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
  const hint = $(".treeHint");
  pan.onpointerover = mini
    ? (e) => {
        const card = e.target.closest(".node");
        hint.textContent = card ? card.title : "Select a card to zoom in";
      }
    : null;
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
    overview = depth === 0 && name === "fitTree";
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
window.addEventListener("resize", () => drawMap(overview));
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
