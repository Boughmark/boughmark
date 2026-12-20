const $ = (q) => document.querySelector(q),
  main = $("main"),
  dialog = $("dialog");
let state,
  db,
  file,
  timer,
  page = "home";
const esc = (x) =>
  String(x ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
const btn = (action, text, cls = "link") =>
  `<button type="button" class="${cls}" data-do="${action}">${text}</button>`;
const heading = (label, title, extra = "") =>
  `<div class="row heading"><div><small class="tag">${label}</small><h1>${title}</h1></div>${extra}</div>`;
function notice(text) {
  const element = $("#toast");
  (dialog.open ? dialog : document.body).append(element);
  element.textContent = text;
  element.hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => (element.hidden = true), 5500);
}
function modal(html) {
  $("article").innerHTML = html;
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
}
async function request(path, body, headers = {}) {
  const r = await fetch(
    "/api/" + path,
    body === undefined
      ? {}
      : { method: "POST", body, headers, keepalive: path === "tree-view" },
  );
  if (!r.ok) {
    if (r.status === 401 && state?.signed) {
      location.reload();
      return;
    }
    const msg = await r.json().catch(() => ({}));
    throw Error(
      typeof msg.detail === "string"
        ? msg.detail
        : "Request failed. Please retry.",
    );
  }
  return r.json();
}
const security = (action, args = {}) =>
  request("security/" + action, JSON.stringify(args), {
    "Content-Type": "application/json",
  });
let setupKey = "";
function twoFactor(result) {
  setupKey = result.manualKey;
  return `<h2>Set up two-factor authentication (2FA)</h2><p>Scan this QR code with your authenticator app. Enter the six-digit code it generates below.</p><img class="qr" src="data:image/png;base64,${result.qr}" alt="2FA authenticator QR code"><div class="flow">${btn("copyKey", "Copy setup key")}</div><details id="manual"><summary>Can’t scan? Enter the key manually</summary><p>Choose a time-based account in your app. Keep this key private.</p><code></code></details>`;
}
async function copyValue(value, target) {
  try {
    await navigator.clipboard.writeText(value);
    notice("Copied. Keep it private.");
  } catch {
    const el = $(target);
    if (el.tagName === "INPUT") el.select();
    else el.open = true;
    notice("Select and copy the value manually.");
  }
}
document.addEventListener(
  "toggle",
  (e) => {
    if (e.target.id === "manual")
      e.target.querySelector("code").textContent = e.target.open
        ? setupKey
        : "";
  },
  true,
);
function theme(value) {
  document.documentElement.dataset.theme = value;
  for (const button of document.querySelectorAll(
    "#settings [data-do^='theme:']",
  ))
    button.setAttribute("aria-pressed", button.dataset.do === "theme:" + value);
  try {
    localStorage.setItem("theme", value);
  } catch {}
}
try {
  theme(localStorage.getItem("theme") === "light" ? "light" : "dark");
} catch {
  theme("dark");
}
async function start() {
  setupKey = "";
  if (location.hash.startsWith("#compare="))
    return guestComparison(location.hash.slice(9));
  state = await request("status");
  if (state.signed) {
    depth = state.treeView.depth;
    folded.clear();
    db = await request("archive");
    evidence = state.role === "owner" ? await request("research") : [];
    progress();
    document.body.dataset.role = state.role;
    render("tree");
    return;
  }
  welcome(
    state.setup
      ? `<small class="tag">Your private archive</small><h1>Every family has a story.</h1><p>Bring your family tree and photographs together on this computer. Set up the owner account with a password and an authenticator app.</p>${btn("setup", "Create my family tree →", "action")}`
      : loginPage(state.keys > 0),
  );
}
function loginPage(hasKeys) {
  const password = credentials(false);
  const passkey = btn(
    "unlock",
    '<svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="7" cy="8" r="4"/><path d="M1 21v-2a6 6 0 0 1 11-3M19 11v9l-2 2-2-2v-9a5 5 0 1 1 4 0Z"/><circle cx="17" cy="6" r="1"/></svg>Sign in with a passkey',
    "action passkey",
  );
  return `<div id="login"><small class="tag">Private archive</small><h1>Welcome back</h1>
 ${hasKeys ? `<div class="loginChoices"><section><h2>Passkey</h2><p>Use your device or password manager.</p>${passkey}</section><section><h2>Password &amp; 2FA</h2>${password}</section></div>` : password}
 <div class="flow">${btn("join", "Join the family")}${btn("recover", "Recover account")}</div></div>`;
}
async function refreshLogin() {
  const login = $("#login");
  if (!login || document.hidden || login.querySelector("input:focus")) return;
  const fresh = await request("status");
  if (login !== $("#login") || login.querySelector("input:focus")) return;
  if (fresh.signed) return location.reload();
  if (!state.keys && fresh.keys) {
    const keepPassword = [...login.querySelectorAll("input")].some(
      (input) => input.value !== input.defaultValue,
    );
    const form = $("#credentials");
    state = fresh;
    welcome(loginPage(true));
    if (keepPassword) {
      $("#credentials").replaceWith(form);
    }
  }
}
document.addEventListener("visibilitychange", () => run(refreshLogin));
window.addEventListener("pageshow", (e) => {
  if (e.persisted) run(refreshLogin);
});
function settings(open) {
  $("#settings").hidden = !open;
  $("#account").setAttribute("aria-expanded", String(open));
}
$("#account").addEventListener("click", () => settings($("#settings").hidden));
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !$("#settings").hidden) {
    settings(false);
    $("#account").focus();
  }
});
for (const event of ["click", "focusin"])
  document.addEventListener(event, (e) => {
    if (!$("#accountArea").contains(e.target)) settings(false);
  });
function welcome(content) {
  main.innerHTML = `<div class="welcome"><div class="cover"><small>Boughmark &nbsp; / &nbsp; Illustrated archive</small></div><div>${content}</div></div>`;
}
function credentials(setup) {
  return `<form id="credentials">${setup ? "" : '<label>Username<input name="name" autocomplete="username" value="Owner"></label>'}<label>${setup ? "Create a password · 14 characters minimum" : "Password"}<input name="password" autocomplete="${setup ? "new" : "current"}-password" type="password" required minlength="14" maxlength="256"></label><label>Authenticator code<input name="code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="one-time-code" required placeholder="6 digits"></label><button class="action">${setup ? "Finish setup" : "Sign in"} →</button></form>`;
}
async function setup(approved = false) {
  if (state.approvalRequired && !approved) {
    const approval = await security("request-owner");
    welcome(
      `<small class="tag">Owner setup</small><h2>Approve this browser</h2><p>On the server, run the command below from the application directory. Enter this request number only if you started this setup. It expires in five minutes.</p><div class="codes"><code>docker compose exec app python approval.py</code></div><h2>${esc(approval.request)}</h2><div class="flow">${btn("approved", "Continue after approval", "action")}${btn("setup", "Start over")}</div>`,
    );
    return;
  }
  const result = await security("begin");
  welcome(
    `<small class="tag">Owner setup</small>${twoFactor(result)}${credentials(true)}`,
  );
}
async function passkey(register) {
  if (
    !window.PublicKeyCredential?.[
      register ? "parseCreationOptionsFromJSON" : "parseRequestOptionsFromJSON"
    ]
  )
    throw Error("Use a current WebAuthn browser on localhost or HTTPS.");
  const kind = register ? "enroll" : "unlock";
  const opts = await security(kind);
  const credential = register
    ? await navigator.credentials.create({
        publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(opts),
      })
    : await navigator.credentials.get({
        publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(opts),
      });
  await security(kind + "-finish", credential.toJSON());
  if (register) {
    await refreshSecurity(
      "Passkey added successfully. You can now use it to sign in.",
    );
  } else await start();
}
function progress() {
  const button = $("#account"),
    steps = 2 + Number(state.keys > 0) + Number(state.remaining > 0);
  $("#accountArea").hidden = false;
  $("#accountName").textContent = state.name;
  $("#accountInitial").textContent =
    Array.from(state.name.trim())[0]?.toUpperCase() || "?";
  $("#accountStatus").textContent =
    steps === 4 ? "Setup complete" : steps + " of 4 steps complete";
  button.title = "Account settings";
  button.innerHTML =
    `<span class="avatar">${esc(Array.from(state.name.trim())[0]?.toUpperCase() || "?")}</span>` +
    (steps < 4
      ? `<span class="steps" title="Finish account setup">Setup ${steps}/4</span>`
      : "");
}
async function refreshSecurity(message = "") {
  state = await request("status");
  if (!state.signed) return location.reload();
  progress();
  account(message);
}
const keyName = (k) => k.label || "Passkey " + k.ref;
const keyDate = (t) =>
  new Date(t * 1000).toLocaleDateString(undefined, { dateStyle: "medium" });
function account(message = "") {
  const keys = state.passkeys
    .map(
      (k) =>
        `<div class="keyItem"><strong>${esc(keyName(k))}</strong><p>${k.created ? "Added " + keyDate(k.created) : "Previously registered"} · ${k.used ? "Last used " + keyDate(k.used) : "No use recorded"}</p><div class="flow">${btn("renameKey:" + k.ref, "Rename")}${btn("removeKey:" + k.ref, "Remove", "danger")}</div></div>`,
    )
    .join("");
  modal(`<div class="securityPanel"><h2>Security</h2><p>${esc(state.name)} · Password and authenticator enabled</p>
 ${message ? `<div class="success" role="status">✓ ${esc(message)}</div>` : ""}
 <section><h3>${state.keys} registered passkey${state.keys === 1 ? "" : "s"}</h3>
 ${keys || "<p>Use your device or password manager to sign in.</p>"}
 ${btn("enroll", state.keys ? "Add another passkey" : "Add passkey", "action")}</section>
 <section><h3>Recovery codes</h3><p>${state.remaining ? state.remaining + " unused codes available" : "Save a backup way to recover your account."}</p>
 ${state.remaining ? btn("reviewCodes", "Review recovery codes") : btn("codes", "Generate recovery codes")}</section>
 <p>To change passkeys or generate codes, sign in within the last five minutes.</p>
 <div class="flow">${state.role === "owner" ? btn("family", "Family access") : ""}${btn("logout", "Sign out")}</div></div>`);
}
function reviewCodes() {
  modal(
    `<h2>Recovery codes</h2><h3>${state.remaining} unused codes available</h3><p>For your protection, codes are shown only when generated. Check your saved copy. If you lost it, replace the entire set and save the new codes privately.</p><div class="flow">${btn("securityPanel", "Back to Security", "action")}${btn("codes", "Replace recovery codes", "danger")}</div>`,
  );
}
function renameKey(ref) {
  const key = state.passkeys.find((k) => k.ref === ref);
  modal(
    `<h2>Rename passkey</h2><form id="keyLabel" data-ref="${ref}"><label>Passkey name<input name="label" required maxlength="48" value="${esc(keyName(key))}"></label><button class="action">Save name</button>${btn("account", "Cancel")}</form>`,
  );
}
const person = (id) => db.people.find((p) => p.id === id);
const tagged = (photo, id) =>
  db.tags.some((t) => t.photo === photo && t.person === id);
const portraits = (id) => db.photos.filter((ph) => tagged(ph.id, id));
function row(p, action = "profile") {
  const first = portraits(p.id)[0];
  return btn(
    action + ":" + p.id,
    `<span class="face">${first ? `<img src="/api/photo/${first.id}" alt="">` : esc(p.name[0])}</span><span><b>${esc(p.name)}</b><span class="muted">${esc([p.birth, p.death].filter(Boolean).join(" – ") || "Dates unknown")}</span></span><span>›</span>`,
    "person",
  );
}
const tiles = (list) =>
  `<div class="tiles">${list.map((ph) => btn("photo:" + ph.id, `<span class="photo real"><img loading="lazy" src="/api/photo/${ph.id}" alt=""></span><h3>${esc(ph.title)}</h3>`, "tile")).join("")}</div>`;
function home() {
  const ph = db.photos[0];
  const cover = ph
    ? btn(
        "photo:" + ph.id,
        `<img src="/api/photo/${ph.id}" alt=""><span><small>Latest photograph</small><h2>${esc(ph.title)}</h2></span><span class="circle">↗</span>`,
        "photo real",
      )
    : btn(
        "photos",
        state.role === "viewer"
          ? "<span><small>Family archive</small><h2>Shared photographs</h2></span>"
          : '<span><small>Illustrative cover</small><h2>Add your first photograph</h2></span><span class="circle">↗</span>',
        "photo",
      );
  return (
    heading(
      "Private archive",
      "Our family",
      btn("import", "↑ &nbsp; Import GEDCOM", "action"),
    ) +
    `<div class="hero">${cover}<div class="panel"><div class="row"><h2>People</h2><small>${db.people.length}</small></div>${
      db.people
        .slice(0, 3)
        .map((p) => row(p))
        .join("") ||
      (state.role === "owner"
        ? "<p>Import a GEDCOM file to discover the people and relationships in your tree.</p>"
        : "<p>No people shared yet.</p>")
    }${db.people.length ? btn("tree", "Explore family tree →") : btn("import", "Choose a tree →")}</div></div><div class="row"><h2>Photographs</h2>${btn("photos", "Open library →")}</div>${tiles(db.photos.slice(0, 6))}`
  );
}
function relatives(id) {
  const group = { Parents: [], Partners: [], Children: [] };
  for (const l of db.links) {
    if (l.a !== id && l.b !== id) continue;
    group[
      l.kind === "partner" ? "Partners" : l.a === id ? "Children" : "Parents"
    ].push(person(l.a === id ? l.b : l.a));
  }
  return group;
}
function profile(id) {
  const p = person(id);
  modal(
    `<h2>${esc(p.name)}</h2>${btn("tree:" + id, "Show in tree →", "action")}<div class="flow">${state.homePerson === id ? btn("setHome", "Clear home person") : btn("setHome:" + id, "Set as home person")}${btn("edit:" + id, "Edit person")}${btn("relative:" + id, "Add relative")}${shareButton("people", id)}</div><div class="detail">${p.birth || p.place ? "Born · " + esc([p.birth, p.place].filter(Boolean).join(" / ")) : "Birth unknown"}${p.death ? "<br>Died · " + esc(p.death) : ""}${p.source ? `<details><summary>Birth evidence</summary>${esc(p.source)}</details>` : ""}</div>${associated("people", id)}${Object.entries(
      relatives(id),
    )
      .map(([k, list]) =>
        list.length
          ? "<small>" + k + "</small>" + list.map((x) => row(x)).join("")
          : "",
      )
      .join(
        "",
      )}<h3 class="record">Photographs</h3>${tiles(portraits(id))}${btn("photos", "Tag a photo →")}`,
  );
}
function tree(id) {
  const p = person(id) || person(state.homePerson) || anchorPerson();
  if (!p)
    return (
      heading("Archive", "Family tree", btn("new", "Add person", "action")) +
      "<p>No people yet.</p>" +
      btn("import", "Import GEDCOM", "action")
    );
  restoreZoom();
  return branchMap(p);
}
function showPeople(open) {
  if (!$("#find")) return;
  $("#list").hidden = !open;
  $("#find").setAttribute("aria-expanded", String(open));
}
document.addEventListener("focusin", (e) => {
  if (e.target.id === "find") listPeople(e.target.value);
  else if (!e.target.closest(".lookup")) showPeople(false);
});
document.addEventListener("pointerdown", (e) => {
  if (!e.target.closest(".lookup")) showPeople(false);
});
document.addEventListener("keydown", (e) => {
  if (!$("#find") || dialog.open) return;
  if (e.key === "/" && !e.target.matches("input,textarea,select")) {
    e.preventDefault();
    $("#find").focus();
    listPeople($("#find").value);
  }
  if (!e.target.closest(".lookup")) return;
  if (e.key === "Escape") {
    e.preventDefault();
    $("#find").focus();
    showPeople(false);
  }
  if (e.key === "Enter" && e.target.id === "find") $("#list .person")?.click();
  if (["ArrowDown", "ArrowUp"].includes(e.key)) {
    e.preventDefault();
    showPeople(true);
    const items = [...document.querySelectorAll("#list .person")];
    const index = items.indexOf(e.target);
    (items[index + (e.key === "ArrowDown" ? 1 : -1)] || $("#find")).focus();
  }
});
function listPeople(q = "") {
  showPeople(true);
  const list = db.people.filter((p) =>
    searchText(p.name).includes(searchText(q)),
  );
  $("#list").innerHTML =
    list.map((p) => row(p, "tree")).join("") || "<p>No matching people.</p>";
}
function photos() {
  return (
    heading(db.photos.length + " photographs", "Photo library") +
    `<div class="field upload"><label>Upload a photograph<input type="file" id="image" accept="image/jpeg,image/png,image/webp"></label><p>JPEG, PNG or WebP · Up to 16 MB and 24 megapixels. Your original stays available for download.</p></div>` +
    tabs(
      ["All", "Tagged", "Untagged"].map((x) => [x, x]),
      photoFilter,
      "filter",
    ) +
    '<input type="search" id="photoSearch" aria-label="Search photos" placeholder="Find a photo or person"><section id="gallery"></section>'
  );
}
function photo(id) {
  const ph = db.photos.find((p) => p.id === id);
  modal(
    `${viewer(ph)}<h2>${esc(ph.title)}</h2><a href="/api/photo/${id}?download=true">Download original</a><div>${shareButton("photos", id)}</div><h3 class="record">People in this photo</h3>${db.people
      .filter((p) => tagged(id, p.id))
      .map(
        (p) =>
          `<div class="row">${row(p)}${btn("tag:" + id + ":" + p.id, "Untag")}</div>`,
      )
      .join("")}${
      db.people.length
        ? `<form id="tag" data-photo="${id}" class="record"><label>Choose a person<select name="person" required><option value="">Select a name</option>${db.people
            .filter((p) => !tagged(id, p.id))
            .map(
              (p) =>
                `<option value="${p.id}">${esc(p.name)} · ${esc(p.birth)} #${p.id}</option>`,
            )
            .join(
              "",
            )}</select></label><button class="action">Tag person</button></form>`
        : btn("import", "Import people first →")
    }${associated("photos", id)}</div></div>`,
  );
}
function imports() {
  return (
    heading("GEDCOM 5.5.x and 7", "Import a tree") +
    `<div class="field"><p>Review people and relationships before saving. The archive keeps the original file. Include photos with relative paths inside a ZIP or GEDZIP. External links stay offline.</p><label>GEDCOM up to 8 MB or photo bundle up to 128 MB<input id="ged" type="file" accept=".ged,.gedcom,.zip,.gdz"></label><section id="plan"></section><div class="note"><h3>Export family archive</h3><p>Includes all people and private details. Photo bundles include the original files. Sign in again if more than five minutes have passed.</p><div class="flow">${["7", "5.5.1"].map((v) => `<button class="action" data-do="export:${v}:1">GEDCOM ${v} + photos</button><button class="link" data-do="export:${v}:0">GEDCOM ${v} only</button>`).join("")}</div></div><div class="note"><h3>Original files</h3>${db.imports.map((item) => `<p><a href="/api/original/${item.id}">Download import ${item.id} (.ged)</a></p>`).join("") || "<p>No imports yet.</p>"}</div></div>`
  );
}
async function review(selected) {
  file = selected;
  $("#plan").innerHTML = "";
  const info = await request("import/preview", selected);
  if (file !== selected || !$("#plan")) return;
  if (info.replay) {
    $("#plan").innerHTML =
      '<p class="alert">Already imported. No changes were made.</p>';
    return;
  }
  $("#plan").innerHTML =
    `<h2>Review import</h2><p>GEDCOM ${esc(info.version)} · ${info.count} people · ${info.links} relationships · ${info.media} media references</p>${info.media || info.extras.length ? `<p class="alert">${info.found} photo files · ${info.missing} unresolved paths. Remote URLs will not be fetched. ${esc(info.extras.join(", "))}</p>` : ""}<h3>${info.matches.length} possible duplicates</h3><p>Names are compared without accents or punctuation. Linking keeps the existing person’s details and adds relationships. Review dates and places before deciding.</p><form id="apply">${info.matches.map((m) => `<div class="panel match"><label>${esc([m.name, m.birth, m.place].filter(Boolean).join(" · "))}<select required name="${m.i}"><option value="">Choose how to import</option><option value="0">Keep as a separate person</option>${m.choices.map((c) => `<option value="${c.id}">Link to ${esc([c.name, c.birth, c.place].filter(Boolean).join(" · "))} (${c.id < 0 ? "file row " + -c.id : "#" + c.id})</option>`).join("")}</select></label></div>`).join("")}<button class="action">Save to archive</button></form>`;
}
function render(next, id, fit = false) {
  overview = next === "tree" && depth === 0 && fit;
  dialog.close();
  page = next;
  $("nav").innerHTML = Object.entries({
    tree: "Family tree",
    home: "Overview",
    photos: "Photos",
    ...(state.role === "owner"
      ? { connections: "Connections", research: "Research", import: "Import" }
      : {}),
  })
    .map(([k, v]) => btn(k, v, k === page ? "on" : ""))
    .join("");
  if (next === "connections") {
    main.innerHTML = "<p>Finding connections…</p>";
    return connections();
  }
  main.innerHTML = { home, tree, photos, research, import: imports }[next](id);
  if ($("#find")) {
    $("#find").onclick = (e) => listPeople(e.target.value);
    $("#depth").onchange = (e) => {
      depth = Number(e.target.value);
      folded.clear();
      saveView(state.treeView.zoom);
      render("tree", +$(".focus").dataset.id, depth === 0);
    };
    drawMap(overview);
  }
  if ($("#query")) results();
  if ($("#gallery")) gallery();
  scrollTo(0, 0);
}
async function tag(id, pid) {
  await request("tags/" + id + "/" + pid, "");
  db = await request("archive");
  render("photos");
  photo(id);
}
async function action(key) {
  const [name, ...args] = key.split(":");
  const [id, pid] = args.map(Number);
  if (name === "fold") {
    const branch = args.join(":");
    const selector = `[data-do="fold:${branch}"]`;
    const before = $(selector).getBoundingClientRect();
    if (folded.has(branch)) folded.delete(branch);
    else folded.add(branch);
    render("tree", id);
    const button = $(selector);
    if (button) {
      const after = button.getBoundingClientRect();
      $(".pan").scrollBy(after.left - before.left, after.top - before.top);
      button.focus({ preventScroll: true });
    }
    return;
  }
  if (name === "expandAll") {
    folded.clear();
    return render("tree", +$(".focus").dataset.id, true);
  }
  if ((name === "profile" || name === "tree") && $(".chart.mini") && id) {
    render("tree", id);
    if (zoom < 0.6) {
      autoScale = false;
      zoom = 0.85;
      drawMap();
    }
    return;
  }
  if (name === "goHome") return render("tree", state.homePerson);
  if (name === "setHome") {
    const saved = await request(
      "home-person",
      JSON.stringify({ person: id ?? null }),
    );
    state.homePerson = saved.homePerson;
    render("tree", id);
    notice(
      id
        ? "Home person saved. Your tree will open here."
        : "Home person cleared.",
    );
    return;
  }
  if (
    [
      "join",
      "recover",
      "cancel",
      "family",
      "codes",
      "revoke",
      "share",
    ].includes(name)
  )
    return extraAction(name, key, id, pid);
  if (name === "close") return dialog.close();
  if (name === "root") return state?.signed ? render("tree") : undefined;
  if (name === "theme") return theme(args[0]);
  if (name === "account" || name === "logout") settings(false);
  if (name === "copyKey") return copyValue(setupKey, "#manual");
  if (name === "copyInvite")
    return copyValue($("#inviteURL").value, "#inviteURL");
  if (name === "compareInvite") return inviteComparison();
  if (name === "compare") return connections(id);
  if (name === "disconnect") {
    if (
      confirm(
        "Revoke this link and delete any shared comparison and decisions?",
      )
    ) {
      await comparison("remove", { family: id });
      return connections();
    }
    return;
  }
  if (name === "decision") {
    await comparison("review", {
      family: id,
      local: pid,
      other: Number(args[2]),
      status: args[3],
    });
    return connections(id);
  }
  if (name === "home" && !state?.signed) return;
  if (name === "export") {
    const [, v, media] = key.split(":");
    const r = await fetch("/api/export?version=" + v + "&photos=" + media);
    if (!r.ok) throw Error((await r.json()).detail);
    const link = document.createElement("a");
    link.href = URL.createObjectURL(await r.blob());
    link.download =
      "boughmark-" +
      v +
      "." +
      (media === "0" ? "ged" : v === "7" ? "gdz" : "zip");
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    return;
  }
  if (name === "approved") return setup(true);
  if (name === "setup") return setup();
  if (name === "unlock") {
    const button = $("#login .passkey");
    if (!button || button.disabled) return;
    button.disabled = true;
    try {
      await passkey(false);
    } finally {
      button.disabled = false;
    }
    return;
  }
  if (name === "enroll") return passkey(true);
  if (name === "account") return refreshSecurity();
  if (name === "securityPanel") return account();
  if (name === "reviewCodes") return reviewCodes();
  if (name === "renameKey") return renameKey(id);
  if (name === "removeKey") {
    const key = state.passkeys.find((k) => k.ref === id);
    if (
      !confirm(
        "Remove " +
          keyName(key) +
          " from Boughmark? " +
          (state.keys === 1
            ? "This is your last passkey. Keep your password and authenticator ready. "
            : "") +
          "This does not delete the copy in your password manager.",
      )
    )
      return;
    await security("remove-key", { ref: id });
    return refreshSecurity("Passkey removed.");
  }
  if (name === "logout") {
    await pendingView;
    await security("logout");
    location.reload();
    return;
  }
  if (name === "edit" || name === "new") return editor(id);
  if (name === "relative") return editor(0, id);
  if (name === "profile") return profile(id);
  if (name === "photo") return photo(id);
  if (name === "tag") return tag(id, pid);
  if (!browse(name, key, id)) return render(name, id);
}
async function run(fn) {
  try {
    await fn();
  } catch (err) {
    notice(
      err.name === "NotAllowedError"
        ? "Passkey request cancelled or timed out."
        : err.message,
    );
  }
}
document.addEventListener("click", (e) => {
  const target = e.target.closest("[data-do]");
  if (target) run(() => action(target.dataset.do));
});
document.addEventListener("input", (e) => {
  if (e.target.id === "photoSearch") gallery();
  if (e.target.id === "query") results();
  if (e.target.id === "find") listPeople(e.target.value);
});
document.addEventListener("change", (e) =>
  run(async () => {
    const f = e.target.files?.[0];
    if (!f) return;
    if (e.target.id === "ged") await review(f);
    if (e.target.id === "image") {
      const result = await request(
        "photo?title=" + encodeURIComponent(f.name.replace(/\.[^.]+$/, "")),
        f,
      );
      db = await request("archive");
      render("photos");
      photo(result.id);
      if (result.replay) notice("This photograph is already in your archive.");
    }
  }),
);
document.addEventListener("submit", (e) => {
  e.preventDefault();
  const form = e.target;
  run(async () => {
    const values = Object.fromEntries(new FormData(form));
    if (form.id === "comparisonInvite") return createComparison(values.label);
    if (form.id === "revision") return saveRevision(form, values);
    if (["ticket", "invite"].includes(form.id)) return extraForm(form, values);
    if (form.id === "keyLabel") {
      await security("rename-key", {
        ref: Number(form.dataset.ref),
        label: values.label,
      });
      return refreshSecurity("Passkey renamed.");
    }
    if (form.id === "credentials") {
      const onboarding = state.setup || Boolean(enrollment);
      try {
        await security(
          enrollment ? enrollment + "-finish" : state.setup ? "setup" : "login",
          values,
        );
      } catch (err) {
        if (state.setup) await setup();
        else if (enrollment) ticket(enrollment);
        throw err;
      }
      await start();
      enrollment = "";
      if (onboarding) account();
    }
    if (form.id === "edit") {
      const result = await request(
        "person",
        JSON.stringify({
          ...values,
          id: Number(form.dataset.id),
          relative: Number(form.dataset.relative),
        }),
        { "Content-Type": "application/json" },
      );
      db = await request("archive");
      render("tree", result.id);
    }
    if (form.id === "tag")
      await tag(Number(form.dataset.photo), Number(values.person));
    if (form.id === "apply") {
      const choices = Object.fromEntries(
        Object.entries(values).map(([k, v]) => [k, Number(v)]),
      );
      const result = await request("import/apply", file, {
        "X-Decisions": JSON.stringify(choices),
      });
      file = null;
      evidence = await request("research");
      db = await request("archive");
      render("tree");
      notice(
        result.replay ? "Already imported" : `${result.added} people added`,
      );
    }
  });
});
window.addEventListener("hashchange", () => {
  if (location.hash.startsWith("#compare=")) location.reload();
});
run(start);
function editor(id, relative) {
  const p = person(id) || {};
  const fields = [
    ["name", "Full name"],
    ["birth", "Birth date"],
    ["place", "Birthplace"],
    ["death", "Death date"],
    ["source", "Birth evidence"],
  ];
  modal(
    `<h2>${id ? "Edit person" : relative ? "Add a relative" : "Add a person"}</h2><form id="edit" data-id="${id || 0}" data-relative="${relative || 0}">${relative ? `<label>Relationship to ${esc(person(relative).name)}<select name="role" required><option value="">Choose relationship</option><option value="parent">Parent</option><option value="partner">Partner</option><option value="child">Child</option></select></label>` : ""}${fields.map(([name, label]) => `<label>${label}<input name="${name}" maxlength="2048" value="${esc(p[name])}" ${name === "name" ? "required" : ""}></label>`).join("")}<button class="action">Save person</button></form>`,
  );
}
let enrollment = "";
const familyApi = (name, body = {}) =>
  request("family/" + name, JSON.stringify(body), {
    "Content-Type": "application/json",
  });
function ticket(kind) {
  enrollment = kind;
  const join = kind === "join";
  welcome(
    `<h2>${join ? "Join the family" : "Recover your account"}</h2><p>${join ? "Use the private invitation code from the archive owner." : "Use one of your saved recovery codes. Completing recovery replaces your password, authenticator and passkeys and signs out other sessions."}</p><form id="ticket"><label>${join ? "Invitation" : "Recovery"} code<input type="password" name="ticket" required autocomplete="off"></label><button class="action">Continue →</button>${btn("cancel", "Back")}</form>`,
  );
}
function shareButton(kind, id) {
  if (state.role !== "owner") return "";
  const on = db.shared.some((r) => r.kind === kind && r.item === id);
  return btn(
    "share:" + id + ":" + Number(!on) + ":" + kind,
    on ? "Stop sharing with viewers" : "Share with viewers",
  );
}
async function family() {
  const members = await familyApi("list");
  modal(`<h2>Family access</h2><p>Viewers see only people and photo previews you share. Open a person or photo to share it with all viewers. Editors see the whole archive, including originals, and can edit people and photos.</p>
 <form id="invite"><label>Username<input name="name" required minlength="2" maxlength="40" autocomplete="off"></label><label>Access<select name="role"><option value="viewer">Viewer · Selected items</option><option value="editor">Editor · All records</option></select></label><button class="action">Create invitation</button></form>
 ${[...members.members, ...members.pending].map((x) => `<div class="row note"><span>${esc(x.name)} · ${x.role} ${x.id ? "" : " · Pending"}</span>${btn("revoke:" + x.name, "Revoke")}</div>`).join("")}`);
}
async function extraAction(name, key, id, pid) {
  if (name === "join" || name === "recover") return ticket(name);
  if (name === "cancel") return location.reload();
  if (name === "family") return family();
  if (name === "codes") {
    if (
      state.remaining &&
      !confirm(
        "Replace all recovery codes? Your current codes will stop working immediately.",
      )
    )
      return;
    const { codes } = await security("codes");
    state.remaining = codes.length;
    progress();
    return modal(
      `<h2>Recovery codes</h2><p>Save these privately now. Any one code can reset this account. Recovery invalidates the entire set.</p><div class="codes">${codes.map((c) => `<code>${esc(c)}</code>`).join("")}</div>${btn("securityPanel", "I saved my codes", "action")}`,
    );
  }
  if (name === "revoke") {
    if (confirm("Remove this account or invitation and end its sessions?")) {
      await familyApi("revoke", { name: key.split(":")[1] });
      return family();
    }
    return;
  }
  if (name === "share") {
    const kind = key.split(":")[3];
    if (
      pid &&
      !confirm(
        "Make this " +
          (kind === "photos"
            ? "photo preview and title"
            : "person’s name, dates and birthplace") +
          " visible to every viewer?",
      )
    )
      return;
    await familyApi("share", { kind, item: id, on: Boolean(pid) });
    db = await request("archive");
    return kind === "photos" ? photo(id) : profile(id);
  }
}
async function extraForm(form, fields) {
  if (form.id === "invite") {
    const { code } = await familyApi("invite", fields);
    modal(
      `<h2>Invite ${esc(fields.name)}</h2><p>Share this one-use code privately. It expires in 24 hours. Choose Join the family on the sign-in screen.</p><div class="codes"><code>${esc(code)}</code></div>${btn("family", "Back to family access")}`,
    );
  }
  if (form.id === "ticket") {
    const result = await security(enrollment, { ticket: fields.ticket.trim() });
    welcome(
      `<small>${enrollment === "join" ? "Invitation" : "Recovery"}</small><h2>${esc(result.name)}</h2>${twoFactor(result)}${credentials(true)}${btn("cancel", "Cancel")}`,
    );
  }
}
dialog.addEventListener("close", () => {
  if (!dialog.open) $("article").replaceChildren();
});
