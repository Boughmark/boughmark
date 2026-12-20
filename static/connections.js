const comparison = (action, body = {}) =>
  request("connections/" + action, JSON.stringify(body), {
    "Content-Type": "application/json",
  });
// Read only top-level names, birth years and family links. The file stays local.
function extractTree(text) {
  const people = [],
    links = [],
    ids = new Map(),
    families = [];
  let record,
    birth = false;
  for (const line of text.replace(/^\uFEFF/, "").split(/\r\n?|\n/)) {
    const [, level, xref, tag, value = ""] =
      line.match(/^(\d+)\s+(?:(@\S+@)\s+)?(\S+)(?:\s+(.*))?$/) || [];
    if (level === "0") {
      record = { tag, xref, parents: [], children: [] };
      birth = false;
      if (tag === "FAM") families.push(record);
      continue;
    }
    if (!record) continue;
    if (record.tag === "INDI") {
      if (level === "1") birth = tag === "BIRT";
      if (
        level === "1" &&
        tag === "NAME" &&
        record.xref &&
        !ids.has(record.xref)
      ) {
        const name = value.replaceAll("/", "").replace(/\s+/g, " ").trim();
        if (name) {
          ids.set(record.xref, people.length);
          people.push([name, record.year || ""]);
        }
      }
      if (birth && level === "2" && tag === "DATE") {
        record.year = value.match(/\b\d{4}\b/)?.[0] || "";
        if (ids.has(record.xref)) people[ids.get(record.xref)][1] = record.year;
      }
    } else if (record.tag === "FAM" && level === "1") {
      if (tag === "HUSB" || tag === "WIFE") record.parents.push(value.trim());
      if (tag === "CHIL") record.children.push(value.trim());
    }
  }
  for (const f of families) {
    const parents = f.parents.filter((k) => ids.has(k)).map((k) => ids.get(k));
    if (parents.length > 2)
      throw Error("Check the parent records in this GEDCOM.");
    if (parents.length === 2) links.push([...parents, "partner"]);
    for (const k of f.children)
      if (ids.has(k))
        for (const i of parents) links.push([i, ids.get(k), "parent"]);
  }
  if (!people.length || people.length > 5000 || links.length > 15000)
    throw Error(
      "Choose a UTF-8 GEDCOM with 1 to 5,000 named people and at most 15,000 links.",
    );
  return { people, links };
}
function guestComparison(token) {
  history.replaceState(null, "", location.pathname);
  welcome(
    `<small>Family invitation</small><h2>Compare our family trees</h2><p>Choose a UTF-8 GEDCOM (.ged) file up to 16 MB. Only the names, birth years and relationships you preview will go to this archive’s owner. Photos, notes and the file stay on your device.</p><input id="compareFile" type="file" accept=".ged"><div id="preview"></div>`,
  );
  const preview = $("#preview");
  $("#compareFile").onchange = () =>
    run(async () => {
      preview.replaceChildren();
      const file = $("#compareFile").files[0];
      if (!file) return;
      if (file.size > 16000000) throw Error("Choose a smaller GEDCOM.");
      const tree = extractTree(
        new TextDecoder("utf-8", { fatal: true }).decode(
          await file.arrayBuffer(),
        ),
      );
      if (file !== $("#compareFile").files[0]) return;
      const label = (i) => esc(tree.people[i].join(" "));
      preview.innerHTML = `<details><summary>Review ${tree.people.length} people and ${tree.links.length} relationships</summary><div class="summary-list">${tree.people.map((_, i) => label(i)).join("<br>")}<hr>${tree.links.map(([i, j, k]) => label(i) + " · " + k + " of " + label(j)).join("<br>")}</div></details><p>Include living relatives only with their permission. The owner can keep this comparison until they remove it. Backups may retain older copies. You won’t receive access to their tree.</p><label><input id="consent" type="checkbox"> I have permission to share these details with the owner.</label><button id="sendTree" class="action" disabled>Share for comparison</button>`;
      $("#consent").onchange = (e) =>
        ($("#sendTree").disabled = !e.target.checked);
      $("#sendTree").onclick = () =>
        run(async () => {
          if (!$("#consent").checked) return;
          await comparison("submit", { tree, token, consent: true });
          welcome(
            "<h2>Comparison shared</h2><p>The owner can now review potential connections. You can close this tab.</p>",
          );
        });
    });
}
async function connections(family = 0) {
  const { families, matches } = await comparison("list", { family });
  if (page !== "connections") return;
  const active = families.find((f) => f.id === family);
  const count = matches.filter((m) => m.status === "pending").length;
  const card = (m) =>
    `<section class="match"><small>${m.status === "pending" ? (family || m.connection ? "Possible connection" : "Possible duplicate") : m.status}</small><h3>${btn("profile:" + m.local, esc(person(m.local).name))} ↔ ${family ? esc(m.name) : btn("profile:" + m.other, esc(m.name))} ${esc(m.birth)}</h3><p>${esc(m.evidence.join(" · "))}</p>${m.branch.length ? `<details><summary>Explore possible relatives</summary><p>${esc(m.branch.join(" • "))}</p></details>` : ""}<div class="flow">${(m.status ===
    "pending"
      ? [
          ["confirmed", "Confirm connection"],
          ["dismissed", "Dismiss"],
        ]
      : [["pending", "Undo"]]
    )
      .map(([s, t]) =>
        btn(
          ["decision", family, m.local, m.other, s].join(":"),
          t,
          s === "confirmed" ? "action" : "link",
        ),
      )
      .join("")}</div></section>`;
  main.innerHTML =
    heading(
      "Private comparison",
      "Connections",
      btn("compareInvite", "Invite another family", "action"),
    ) +
    `<p>Review possible matches by name, birth year and relatives. Confirming saves a connection here. Your tree stays unchanged.</p><div class="flow">${btn("compare:0", "My tree", family ? "link" : "action")}${families.map((f) => btn("compare:" + f.id, esc(f.label) + " · " + f.state, f.id === family ? "action" : "link")).join("")}</div>${active ? btn("disconnect:" + family, active.state === "Received" ? "Remove comparison" : "Revoke invitation") : ""}<h2>${count} ${count === 1 ? "suggestion" : "suggestions"}</h2>${matches.length >= 500 ? "<p>Showing the first 500 matches.</p>" : ""}${matches.length ? "" : active?.state === "Waiting" ? "Waiting for this family to share a tree." : "No matches to review."}${[
      "pending",
      "confirmed",
      "dismissed",
    ]
      .map((s) =>
        matches
          .filter((m) => m.status === s)
          .map(card)
          .join(""),
      )
      .join("")}`;
}
function inviteComparison() {
  modal(
    `<h2>Invite another family</h2><p>Share a one-use link valid for seven days. They need network access to this site. They can submit a tree for comparison without seeing your records.</p><form id="comparisonInvite"><label>Family label<input required maxlength="60" name="label"></label><button class="action">Create private link</button></form>`,
  );
}
async function createComparison(label) {
  const { token } = await comparison("invite", { label });
  modal(
    `<h2>Share privately</h2><p>Copy this invitation before closing. Anyone with the link can submit once.</p><input id="inviteURL" readonly aria-label="Private link">${btn("copyInvite", "Copy link", "action")}`,
  );
  $("#inviteURL").value = location.origin + "/#compare=" + token;
  await connections();
}
