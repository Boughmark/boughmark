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
    body === undefined ? {} : { method: "POST", body, headers },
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
async function start() {
  state = await request("status");
  if (state.signed) {
    db = await request("archive");
    $("#account").hidden = false;
    document.body.dataset.role = state.role;
    render("home");
    return;
  }
  welcome(
    state.setup
      ? `<small class="tag">Your private archive</small><h1>Every family has a story.</h1><p>Bring your family tree and photographs together on this computer. Set up the owner account with a password and an authenticator app.</p>${btn("setup", "Create my archive →", "action")}`
      : `<small class="tag">Private archive</small><h1>Welcome back</h1><p>Sign in to your family archive.</p>${state.keys ? btn("unlock", "Sign in with a passkey", "action") + "<p>Or use your password and authenticator</p>" : ""}${credentials(false)}<div class="flow">${btn("join", "Join the family")}${btn("recover", "Recover account")}</div>`,
  );
}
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
    `<small class="tag">Owner setup</small><h2>Secure your archive</h2><p>Scan this code in your authenticator app. Keep access to it and add a backup passkey after signing in. After signing in, generate and save recovery codes in Security.</p><img class="qr" src="data:image/png;base64,${result.qr}" alt="Authenticator enrollment QR">${credentials(true)}`,
  );
}
async function passkey(register) {
  if (!window.PublicKeyCredential?.parseCreationOptionsFromJSON)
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
    state = await request("status");
    account();
    notice("Passkey registered.");
  } else await start();
}
function account() {
  modal(
    `<small>${esc(state.name)} · ${state.role}</small><h2>Security</h2><div class="flow">${state.role === "owner" ? btn("family", "Family access", "action") : ""}${btn("codes", "Generate recovery codes")}</div><p>Password and authenticator verification are enabled. You can also use a passkey verified by your device.</p><h3>${state.keys} registered passkey${state.keys === 1 ? "" : "s"}</h3><div class="flow">${btn("enroll", "Add passkey", "action")}${btn("logout", "Sign out")}</div><p>Adding a passkey requires a sign-in within the last five minutes. Sessions end after eight hours or on server restart.</p>`,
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
    `<h2>${esc(p.name)}</h2>${btn("tree:" + id, "Show in tree →", "action")}<div class="flow">${btn("edit:" + id, "Edit person")}${btn("relative:" + id, "Add relative")}${shareButton("people", id)}</div><div class="detail">${p.birth || p.place ? "Born · " + esc([p.birth, p.place].filter(Boolean).join(" / ")) : "Birth unknown"}${p.death ? "<br>Died · " + esc(p.death) : ""}${p.source ? `<details><summary>Birth evidence</summary>${esc(p.source)}</details>` : ""}</div>${Object.entries(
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
  const p = person(id) || db.people[0];
  if (!p)
    return (
      heading("Archive", "Family tree", btn("new", "Add person", "action")) +
      "<p>No people yet.</p>" +
      btn("import", "Import GEDCOM", "action")
    );
  const group = relatives(p.id);
  const branch = (label, list) =>
    list.length
      ? `<small>${label}</small><div class="branch">${list.map((x) => row(x, "tree")).join("")}</div>`
      : "";
  return (
    heading(
      String(db.people.length) + " people",
      "Family tree",
      btn("new", "Add person", "action"),
    ) +
    `<div class="tree">${branch("Parents", group.Parents)}${group.Parents.length ? '<div class="connector"></div>' : ""}<div class="branch focus">${row(p)}</div>${group.Children.length ? '<div class="connector"></div>' : ""}${branch("Children", group.Children)}<div class="record">${branch("Partners", group.Partners)}</div><p>Select the highlighted person for details or a relative to follow their branch.</p></div><h2>People</h2><input id="find" type="search" placeholder="Find a person" aria-label="Find a person"><section id="list"></section>`
  );
}
function listPeople(q = "") {
  const list = db.people.filter((p) =>
    p.name.toLowerCase().includes(q.toLowerCase()),
  );
  $("#list").innerHTML =
    list
      .slice(0, 100)
      .map((p) => row(p, "tree"))
      .join("") +
      (list.length > 100
        ? "<p>Showing the first 100. Refine your search.</p>"
        : "") || "<p>No matching people.</p>";
}
function photos() {
  return (
    heading("Photo library", "Photographs") +
    `<div class="field upload"><label>Upload a photograph<input type="file" id="image" accept="image/jpeg,image/png,image/webp"></label><p>JPEG, PNG or WebP · Up to 16 MB and 24 megapixels. Your original stays available for download.</p></div>` +
    tiles(db.photos)
  );
}
function photo(id) {
  const ph = db.photos.find((p) => p.id === id);
  modal(
    `<img class="full" src="/api/photo/${id}" alt="${esc(ph.title)}"><h2>${esc(ph.title)}</h2><a href="/api/photo/${id}?download=true">Download original</a><div>${shareButton("photos", id)}</div><h3 class="record">People in this photo</h3>${db.people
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
    }`,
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
function render(next, id) {
  dialog.close();
  page = next;
  $("nav").innerHTML = Object.entries({
    home: "Home",
    tree: "Family tree",
    photos: "Photos",
    ...(state.role === "owner" ? { import: "Import" } : {}),
  })
    .map(([k, v]) => btn(k, v, k === page ? "on" : ""))
    .join("");
  main.innerHTML = { home, tree, photos, import: imports }[next](id);
  if ($("#find")) listPeople();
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
  if (!state.signed && name === "home") return;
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
  if (name === "unlock" || name === "enroll") return passkey(name === "enroll");
  if (name === "account") return account();
  if (name === "logout") {
    await security("logout");
    location.reload();
    return;
  }
  if (name === "edit" || name === "new") return editor(id);
  if (name === "relative") return editor(0, id);
  if (name === "profile") return profile(id);
  if (name === "photo") return photo(id);
  if (name === "tag") return tag(id, pid);
  render(name, id);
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
    if (["ticket", "invite"].includes(form.id)) return extraForm(form, values);
    if (form.id === "credentials") {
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
      if (!state.keys) account();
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
      db = await request("archive");
      render("tree");
      notice(
        result.replay ? "Already imported" : `${result.added} people added`,
      );
    }
  });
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
    if (!confirm("Replace all saved recovery codes?")) return;
    const { codes } = await security("codes");
    return modal(
      `<h2>Recovery codes</h2><p>Save these privately now. Any one code can reset this account. Recovery invalidates the entire set.</p><div class="codes">${codes.map((c) => `<code>${esc(c)}</code>`).join("")}</div>${btn("close", "I saved my codes", "action")}`,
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
      `<small>${enrollment === "join" ? "Invitation" : "Recovery"}</small><h2>${esc(result.name)}</h2><p>Scan the new QR with your authenticator. Choose a new password of at least 14 characters.</p><img class="qr" src="data:image/png;base64,${result.qr}" alt="Authenticator enrollment QR">${credentials(true)}${btn("cancel", "Cancel")}`,
    );
  }
}
dialog.addEventListener("close", () => {
  if (!dialog.open) $("article").replaceChildren();
});
