"use strict";
// Alle Pfade relativ, damit es hinter HA-Ingress (/api/hassio_ingress/<token>/) funktioniert.

const $ = (s, el = document) => el.querySelector(s);
const view = $("#view");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const WD = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];
const LOCATIONS = ["Zuhause", "Studio", "Unterwegs"];
const TYPE_TXT = { fast: "Fasttag", eat: "Esstag" };

async function api(method, path, body) {
  const r = await fetch(path, {
    method,
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) { toast(data.error || "Fehler"); throw new Error(data.error); }
  return data;
}
const GET = (p) => api("GET", p);

function toast(msg) {
  const t = $("#toast"); t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), 2200);
}
function fmtDate(iso, opts = { weekday: "short", day: "2-digit", month: "2-digit" }) {
  return new Date(iso.length === 10 ? iso + "T12:00" : iso).toLocaleDateString("de-DE", opts);
}
const num = (v) => (v === "" || v == null ? null : Number(String(v).replace(",", ".")));
const fmtNum = (v) => (v == null ? "" : String(v).replace(".", ","));

// ------------------------------------------------------------ Sheet (Bottom-Dialog)
function openSheet(html, onMount) {
  const s = $("#sheet"); s.innerHTML = html; s.hidden = false; $("#sheet-bg").hidden = false;
  onMount && onMount(s);
}
function closeSheet() { $("#sheet").hidden = true; $("#sheet-bg").hidden = true; $("#sheet").innerHTML = ""; }
$("#sheet-bg").onclick = closeSheet;

// ------------------------------------------------------------ Pausen-Timer
let timerInt;
function startTimer(sec = 60) {
  const el = $("#timer"); let left = sec; clearInterval(timerInt);
  const draw = () => {
    el.innerHTML = `<span>Pause ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}</span>
      <span><button data-a="+15">+15 s</button> <button data-a="x">✕</button></span>`;
  };
  el.hidden = false; draw();
  el.onclick = (e) => {
    const a = e.target.dataset.a;
    if (a === "+15") { left += 15; draw(); }
    if (a === "x") { clearInterval(timerInt); el.hidden = true; }
  };
  timerInt = setInterval(() => {
    left--; if (left <= 0) { clearInterval(timerInt); el.hidden = true; navigator.vibrate?.([200, 100, 200]); toast("Pause vorbei 💪"); return; }
    draw();
  }, 1000);
}

// ------------------------------------------------------------ Mini-Diagramm (SVG)
function lineChart(points, unit = "") {
  if (points.length < 2) return `<div class="muted small">Ab zwei Einträgen gibt es hier ein Diagramm.</div>`;
  const W = 340, H = 160, P = 28;
  const ys = points.map((p) => p.y), min = Math.min(...ys), max = Math.max(...ys), span = max - min || 1;
  const x = (i) => P + (i * (W - P - 8)) / (points.length - 1);
  const y = (v) => H - 20 - ((v - min) / span) * (H - 40);
  const d = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.y).toFixed(1)}`).join(" ");
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
    <line class="grid" x1="${P}" x2="${W}" y1="${y(max)}" y2="${y(max)}"/>
    <line class="grid" x1="${P}" x2="${W}" y1="${y(min)}" y2="${y(min)}"/>
    <text x="0" y="${y(max) + 4}">${fmtNum(+max.toFixed(1))}</text>
    <text x="0" y="${y(min) + 4}">${fmtNum(+min.toFixed(1))}</text>
    <path class="line" d="${d}"/>
    ${points.map((p, i) => `<circle class="dot" cx="${x(i)}" cy="${y(p.y)}" r="3"/>`).join("")}
    <text x="${P}" y="${H - 4}">${fmtDate(points[0].x, { day: "2-digit", month: "2-digit" })}</text>
    <text x="${W - 40}" y="${H - 4}">${fmtDate(points.at(-1).x, { day: "2-digit", month: "2-digit" })}</text>
  </svg><div class="muted small">${unit}</div>`;
}

// ------------------------------------------------------------ Routing
const views = {};
async function render() {
  closeSheet();
  const [tab, id] = (location.hash.slice(1) || "heute").split("/");
  document.querySelectorAll("nav a").forEach((a) => {
    const t = a.dataset.tab;
    a.classList.toggle("active", t === tab || (t === "training" && (tab === "plan" || tab === "session")));
  });
  try { await (views[tab] || views.heute)(id); } catch (e) { console.error(e); }
  window.scrollTo(0, 0);
}
window.addEventListener("hashchange", render);
const setTitle = (t) => ($("#title").textContent = t);

// ------------------------------------------------------------ HEUTE
views.heute = async () => {
  setTitle("Heute");
  const t = await GET("api/today");
  const type = t.day.type;
  let fastBox = "";
  if (type === "fast") {
    fastBox = t.day.done === 1 ? `<div>✓ Geschafft – stark!</div>`
      : `<div class="row" style="margin-top:8px"><button data-fast="1">Fasttag geschafft</button>
         <button class="secondary" data-fast="0">Nicht geschafft</button></div>`;
  }
  view.innerHTML = `
    <div class="daytype ${type || "none"}">
      <div class="muted small">${fmtDate(t.date, { weekday: "long", day: "numeric", month: "long" })}</div>
      <div class="big">${type ? TYPE_TXT[type] : "Fasten nicht eingerichtet"}</div>
      ${type ? "" : `<a href="#fasten">Jetzt einrichten →</a>`}
      ${fastBox}
    </div>
    ${t.adf.start ? `<div class="strip" style="margin-bottom:12px">${t.next.map((d) =>
      `<div class="${d.type ? "badge " + d.type : ""}">${WD[(new Date(d.date + "T12:00").getDay() + 6) % 7]}<br>${d.type === "fast" ? "F" : d.type === "eat" ? "E" : "–"}</div>`).join("")}</div>` : ""}
    <div class="stats" style="margin-bottom:12px">
      <div class="stat"><b>${t.trained_today ? "✓" : "–"}</b><span class="muted small">Training heute</span></div>
      <div class="stat"><b>${t.week_count}</b><span class="muted small">diese Woche</span></div>
      <div class="stat"><b>${t.fast_streak}</b><span class="muted small">Fasttage in Folge</span></div>
    </div>
    ${t.active_session ? `<div class="card"><h2>Training läuft</h2><div class="muted">${esc(t.active_session.name)}</div>
      <button class="block" style="margin-top:8px" onclick="location.hash='session/${t.active_session.id}'">Weiter trainieren</button></div>` : ""}
    <div class="card"><h2>Training starten</h2><div id="quick-plans" class="muted small">Lade …</div></div>
    <div class="card"><h2>Körperwerte</h2>
      ${t.last_body ? `<div class="muted small">Zuletzt ${fmtDate(t.last_body.date)}: ${t.last_body.weight ? fmtNum(t.last_body.weight) + " kg" : ""} ${t.last_body.waist ? " · Bauch " + fmtNum(t.last_body.waist) + " cm" : ""}</div>` : ""}
      <button class="secondary block" style="margin-top:8px" id="add-body">Gewicht / Bauchumfang eintragen</button>
    </div>
    ${t.exercise_count < 50 ? `<div class="card"><h2>Übungsdatenbank</h2><div class="muted small">Noch keine Übungen von wger geladen.</div>
      <button class="secondary block" style="margin-top:8px" onclick="openSettings()">Jetzt laden</button></div>` : ""}`;
  view.querySelectorAll("[data-fast]").forEach((b) => (b.onclick = async () => {
    await api("PUT", `api/fasting/${t.date}`, { done: Number(b.dataset.fast) });
    toast(b.dataset.fast === "1" ? "Eingetragen 💪" : "Eingetragen – morgen ist ein neuer Tag"); render();
  }));
  $("#add-body").onclick = bodySheet;
  const plans = await GET("api/plans");
  $("#quick-plans").innerHTML = plans.length
    ? plans.map((p) => `<button class="secondary" style="margin:0 6px 6px 0" data-p="${p.id}">${esc(p.name)} <span class="small">· ${esc(p.location)}</span></button>`).join("")
    : `Noch keine Pläne. <a href="#training">Plan anlegen oder importieren →</a>`;
  view.querySelectorAll("[data-p]").forEach((b) => (b.onclick = () => startSession(b.dataset.p)));
};

function bodySheet() {
  openSheet(`<h2>Körperwerte</h2>
    <div class="row"><div class="grow"><label>Gewicht (kg)</label><input id="b-w" inputmode="decimal"></div>
    <div class="grow"><label>Bauchumfang (cm)</label><input id="b-u" inputmode="decimal"></div></div>
    <label>Datum</label><input id="b-d" type="date" value="${new Date().toLocaleDateString("sv-SE")}">
    <button class="block" style="margin-top:14px" id="b-save">Speichern</button>`, (s) => {
    $("#b-save", s).onclick = async () => {
      await api("POST", "api/body", { weight: num($("#b-w").value), waist: num($("#b-u").value), date: $("#b-d").value });
      closeSheet(); toast("Gespeichert"); render();
    };
  });
}

async function startSession(planId) {
  const r = await api("POST", "api/sessions", planId ? { plan_id: Number(planId) } : { name: "Freies Training" });
  if (r.resumed) toast("Es läuft noch ein Training – dort geht's weiter");
  location.hash = `session/${r.id}`;
}

// ------------------------------------------------------------ TRAINING (Pläne + Verlauf)
let locFilter = "Alle";
views.training = async () => {
  setTitle("Training");
  const [plans, sessions] = await Promise.all([GET("api/plans"), GET("api/sessions")]);
  const shown = plans.filter((p) => locFilter === "Alle" || p.location === locFilter);
  view.innerHTML = `
    <div class="chips" style="margin-bottom:10px">${["Alle", ...LOCATIONS].map((l) =>
      `<button class="chip ${l === locFilter ? "on" : ""}" data-l="${l}">${l}</button>`).join("")}</div>
    <div class="card"><div class="row spread"><h2>Pläne</h2>
      <span><button class="ghost" id="imp">Import</button><button class="ghost" id="new">+ Neu</button></span></div>
      ${shown.length ? shown.map((p) => `<div class="list-item" data-plan="${p.id}">
        <div class="grow"><b>${esc(p.name)}</b><div class="muted small">${esc(p.location)} · ${p.n_items} Übungen
        ${p.last_done ? " · zuletzt " + fmtDate(p.last_done) : ""}</div></div>
        <button data-start="${p.id}">Start</button></div>`).join("") : `<div class="empty">Noch keine Pläne</div>`}
    </div>
    <button class="secondary block" id="free" style="margin-bottom:12px">Freies Training starten</button>
    <div class="card"><h2>Verlauf</h2>
      ${sessions.length ? sessions.map((s) => `<div class="list-item" data-sess="${s.id}">
        <div class="grow"><b>${esc(s.name)}</b><div class="muted small">${fmtDate(s.started)} · ${esc(s.location)} ·
        ${s.sets_done} Sätze${s.volume ? " · " + Math.round(s.volume) + " kg Volumen" : ""}${s.finished ? "" : " · läuft"}</div></div></div>`).join("")
        : `<div class="empty">Noch keine Trainings</div>`}
    </div>`;
  view.querySelectorAll("[data-l]").forEach((b) => (b.onclick = () => { locFilter = b.dataset.l; render(); }));
  view.querySelectorAll("[data-plan]").forEach((el) => (el.onclick = (e) => {
    if (e.target.dataset.start) return startSession(e.target.dataset.start);
    location.hash = `plan/${el.dataset.plan}`;
  }));
  view.querySelectorAll("[data-sess]").forEach((el) => (el.onclick = () => (location.hash = `session/${el.dataset.sess}`)));
  $("#new").onclick = async () => {
    const r = await api("POST", "api/plans", { name: "Neuer Plan", location: locFilter === "Alle" ? "Zuhause" : locFilter });
    location.hash = `plan/${r.id}`;
  };
  $("#free").onclick = () => startSession(null);
  $("#imp").onclick = importSheet;
};

function importSheet() {
  openSheet(`<h2>Pläne importieren</h2>
    <div class="muted small">JSON vom Coach hier einfügen. Übungen werden per Name gesucht, unbekannte werden als eigene Übung angelegt.</div>
    <textarea id="imp-json" placeholder='{"plans":[{"name":"Rumpf A","location":"Zuhause","items":[{"exercise":"Dead Bug","sets":3,"reps":10,"knee_safe":true}]}]}'></textarea>
    <button class="block" style="margin-top:10px" id="imp-go">Importieren</button>`, (s) => {
    $("#imp-go", s).onclick = async () => {
      let data;
      try { data = JSON.parse($("#imp-json").value.replace(/^```(json)?|```$/gm, "")); } catch { return toast("Kein gültiges JSON"); }
      const r = await api("POST", "api/plans/import", data);
      closeSheet();
      toast(`${r.plans} Plan/Pläne importiert${r.created_exercises.length ? ", " + r.created_exercises.length + " neue Übungen" : ""}`);
      render();
    };
  });
}

// ------------------------------------------------------------ PLAN bearbeiten
views.plan = async (id) => {
  const p = await GET(`api/plans/${id}`);
  setTitle(p.name);
  const items = p.items.map((i) => ({ ...i }));
  const draw = () => {
    view.innerHTML = `
      <div class="card">
        <label>Name</label><input id="p-name" value="${esc(p.name)}">
        <label>Ort</label><select id="p-loc">${LOCATIONS.map((l) => `<option ${l === p.location ? "selected" : ""}>${l}</option>`).join("")}</select>
        <label>Notiz</label><input id="p-notes" value="${esc(p.notes)}">
      </div>
      <div class="card"><h2>Übungen</h2>
        ${items.length ? items.map((it, i) => `<div style="padding:8px 0;border-bottom:1px solid var(--line)">
          <div class="row"><div class="thumb" style="${it.has_image ? `background-image:url(img/${it.exercise_id})` : ""}">${it.has_image ? "" : "🏋︎"}</div>
            <div class="grow"><b>${esc(it.name)}</b> ${kneeBadge(it.knee_safe)}</div>
            <button class="icon" data-up="${i}">↑</button><button class="icon" data-del="${i}">✕</button></div>
          <div class="row" style="margin-top:6px">
            <div class="grow"><label>Sätze</label><input inputmode="numeric" data-f="sets" data-i="${i}" value="${it.sets ?? ""}"></div>
            <div class="grow"><label>Wdh.</label><input inputmode="numeric" data-f="reps" data-i="${i}" value="${it.reps ?? ""}"></div>
            <div class="grow"><label>kg</label><input inputmode="decimal" data-f="weight" data-i="${i}" value="${fmtNum(it.weight)}"></div>
            <div class="grow"><label>Sek.</label><input inputmode="numeric" data-f="duration_s" data-i="${i}" value="${it.duration_s ?? ""}"></div>
            <div class="grow"><label>Pause</label><input inputmode="numeric" data-f="rest_s" data-i="${i}" value="${it.rest_s ?? 60}"></div>
          </div></div>`).join("") : `<div class="empty">Noch keine Übungen</div>`}
        <button class="secondary block" style="margin-top:10px" id="p-add">+ Übung hinzufügen</button>
      </div>
      <button class="block" id="p-save">Speichern</button>
      <div class="row spread" style="margin-top:12px"><button class="danger" id="p-del">Plan löschen</button>
        <button class="ghost" id="p-start">Jetzt starten →</button></div>`;
    view.querySelectorAll("[data-f]").forEach((inp) => (inp.onchange = () => { items[inp.dataset.i][inp.dataset.f] = num(inp.value); }));
    view.querySelectorAll("[data-del]").forEach((b) => (b.onclick = () => { items.splice(b.dataset.del, 1); draw(); }));
    view.querySelectorAll("[data-up]").forEach((b) => (b.onclick = () => {
      const i = +b.dataset.up; if (i > 0) { [items[i - 1], items[i]] = [items[i], items[i - 1]]; draw(); }
    }));
    $("#p-add").onclick = () => pickExercise((ex) => { items.push({ exercise_id: ex.id, name: ex.name, knee_safe: ex.knee_safe, has_image: ex.has_image, sets: 3, reps: 10, rest_s: 60 }); draw(); });
    $("#p-save").onclick = save;
    $("#p-start").onclick = async () => { await save(); startSession(p.id); };
    $("#p-del").onclick = async () => { if (confirm("Plan wirklich löschen?")) { await api("DELETE", `api/plans/${p.id}`); location.hash = "training"; } };
  };
  const save = async () => {
    p.name = $("#p-name").value; p.location = $("#p-loc").value; p.notes = $("#p-notes").value;
    await api("PUT", `api/plans/${p.id}`, { name: p.name, location: p.location, notes: p.notes, items });
    setTitle(p.name); toast("Gespeichert");
  };
  draw();
};

const kneeBadge = (k) => (k === 1 ? `<span class="badge knee">knieschonend</span>` : k === 0 ? `<span class="badge avoid">meiden</span>` : "");

// ------------------------------------------------------------ SESSION (Training läuft)
views.session = async (id) => {
  const s = await GET(`api/sessions/${id}`);
  setTitle(s.name);
  const running = !s.finished;
  view.innerHTML = `
    <div class="muted small" style="margin:0 4px 10px">${fmtDate(s.started, { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })} · ${esc(s.location)}${running ? "" : " · abgeschlossen"}</div>
    ${s.exercises.map((ex) => `<div class="card">
      <div class="row" data-ex="${ex.exercise_id}" style="cursor:pointer">
        <div class="thumb" style="${ex.has_image ? `background-image:url(img/${ex.exercise_id})` : ""}">${ex.has_image ? "" : "🏋︎"}</div>
        <div class="grow"><b>${esc(ex.name)}</b> ${kneeBadge(ex.knee_safe)}
          ${ex.last.length ? `<div class="muted small">Letztes Mal: ${ex.last.map((l) => `${l.reps ?? "–"}×${l.weight != null ? fmtNum(l.weight) + "kg" : "KG"}`).join(", ")}</div>` : ""}</div>
      </div>
      <table class="sets"><tr><th>Satz</th><th>Wdh.</th><th>kg</th><th></th></tr>
        ${ex.sets.map((st) => `<tr class="${st.done ? "done" : ""}">
          <td>${st.set_no}</td>
          <td><input inputmode="numeric" data-set="${st.id}" data-f="reps" value="${st.reps ?? ""}" ${running ? "" : "disabled"}></td>
          <td><input inputmode="decimal" data-set="${st.id}" data-f="weight" value="${fmtNum(st.weight)}" placeholder="KG" ${running ? "" : "disabled"}></td>
          <td>${running ? `<button class="check ${st.done ? "on" : ""}" data-done="${st.id}">✓</button>` : st.done ? "✓" : ""}</td></tr>`).join("")}
      </table>
      ${running ? `<button class="ghost small" data-addset="${ex.exercise_id}" data-pos="${ex.position}">+ Satz</button>` : ""}
    </div>`).join("")}
    ${running ? `<button class="secondary block" id="s-addex" style="margin-bottom:10px">+ Übung hinzufügen</button>
      <button class="block" id="s-finish">Training beenden</button>
      <button class="danger block" id="s-cancel" style="margin-top:8px">Training verwerfen</button>`
      : `<button class="danger block" id="s-cancel">Training löschen</button>`}`;

  view.querySelectorAll("input[data-set]").forEach((inp) => (inp.onchange = () =>
    api("PATCH", `api/sets/${inp.dataset.set}`, { [inp.dataset.f]: num(inp.value) })));
  view.querySelectorAll("[data-done]").forEach((b) => (b.onclick = async () => {
    const on = !b.classList.contains("on");
    const tr = b.closest("tr");
    const vals = {};
    tr.querySelectorAll("input").forEach((i) => (vals[i.dataset.f] = num(i.value)));
    await api("PATCH", `api/sets/${b.dataset.done}`, { ...vals, done: on ? 1 : 0 });
    b.classList.toggle("on", on); tr.classList.toggle("done", on);
    if (on) startTimer(60);
  }));
  view.querySelectorAll("[data-addset]").forEach((b) => (b.onclick = async () => {
    await api("POST", `api/sessions/${s.id}/set`, { exercise_id: +b.dataset.addset, position: +b.dataset.pos }); render();
  }));
  view.querySelectorAll("[data-ex]").forEach((el) => (el.onclick = () => exerciseSheet(el.dataset.ex)));
  if (running) {
    $("#s-addex").onclick = () => pickExercise(async (ex) => { await api("POST", `api/sessions/${s.id}/exercise`, { exercise_id: ex.id, sets: 3 }); render(); });
    $("#s-finish").onclick = async () => {
      await api("POST", `api/sessions/${s.id}/finish`, {});
      $("#timer").hidden = true; clearInterval(timerInt);
      toast("Training gespeichert 💪"); location.hash = "heute";
    };
  }
  $("#s-cancel").onclick = async () => {
    if (confirm("Training wirklich löschen?")) { await api("DELETE", `api/sessions/${s.id}`); location.hash = "training"; }
  };
};


// ------------------------------------------------------------ Muskelfigur (Ersatz, wenn kein Bild da ist)
const MUSCLE_REGION = {
  "Brust": "ch", "Bauch": "ab", "Seitliche Bauchmuskeln": "ab", "Bizeps": "bi", "Oberarm (Brachialis)": "bi",
  "Schultern": "sh", "Trizeps": "tr", "Latissimus": "la", "Trapez": "la", "Unterer Rücken": "lb",
  "Sägemuskel": "ch", "Gesäß": "gl", "Beinbeuger": "hm", "Oberschenkel vorne": "qu",
  "Waden": "ca", "Waden (Soleus)": "ca",
};
const BACK_REGIONS = ["tr", "la", "lb", "gl", "hm", "ca"];
function muscleFigure(e, size = 40) {
  const reg = (list) => (list || []).map((m) => MUSCLE_REGION[m]).filter(Boolean);
  const p = reg(e.muscles), q = reg(e.muscles_secondary);
  const f = (k) => (p.includes(k) ? "var(--fast)" : q.includes(k) ? "var(--fast-soft)" : "none");
  const back = p.length ? BACK_REGIONS.includes(p[0]) : false;
  const st = 'stroke="var(--muted)" stroke-width="0.8"';
  const r = (x, y, w, h, k, rx = 2) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${k ? f(k) : "none"}" ${st}/>`;
  const body = back
    ? r(12, 14, 16, 16, "la", 3) + r(14, 31, 12, 7, "lb") + r(7, 15, 4, 12, "tr") + r(29, 15, 4, 12, "tr")
      + r(6, 28, 4, 11) + r(30, 28, 4, 11) + r(13, 38, 14, 8, "gl", 3)
      + r(13, 47, 6, 12, "hm", 3) + r(21, 47, 6, 12, "hm", 3) + r(13.5, 60, 5, 15, "ca", 2.5) + r(21.5, 60, 5, 15, "ca", 2.5)
    : r(12, 14, 16, 11, "ch", 3) + r(14, 26, 12, 12, "ab") + r(7, 15, 4, 12, "bi") + r(29, 15, 4, 12, "bi")
      + r(6, 28, 4, 11) + r(30, 28, 4, 11) + r(9, 12, 5, 5, "sh") + r(26, 12, 5, 5, "sh")
      + r(13, 40, 6, 18, "qu", 3) + r(21, 40, 6, 18, "qu", 3) + r(13.5, 60, 5, 15, null, 2.5) + r(21.5, 60, 5, 15, null, 2.5);
  return `<svg width="${size}" height="${size * 2}" viewBox="0 0 40 80" aria-hidden="true"><circle cx="20" cy="7" r="5" fill="none" ${st}/>${body}</svg>`;
}

// ------------------------------------------------------------ Bewegungs-Animation und Video
function heroHtml(e) {
  if (!e.image_count) return `<div class="hero fig">${muscleFigure(e, 70)}</div>`;
  if (e.image_count < 2) return `<img class="hero" src="img/${e.id}" alt="">`;
  const imgs = Array.from({ length: e.image_count }, (_, i) =>
    `<img src="img/${e.id}${i ? "/" + i : ""}" alt="" class="${i ? "" : "on"}">`).join("");
  return `<div class="hero flip" id="flip">${imgs}<span class="flip-tag" id="flip-tag">⏸ Bewegung</span></div>`;
}
function startFlip(s) {
  const box = $("#flip", s); if (!box) return;
  const imgs = [...box.querySelectorAll("img")]; let i = 0, paused = false;
  const t = setInterval(() => {
    if (!box.isConnected) return clearInterval(t);
    if (paused) return;
    imgs[i].classList.remove("on"); i = (i + 1) % imgs.length; imgs[i].classList.add("on");
  }, 1100);
  box.onclick = () => { paused = !paused; $("#flip-tag", s).textContent = paused ? "▶ Bewegung" : "⏸ Bewegung"; };
}
function katalogHtml(k) {
  const li = (a) => (a || []).map((x) => `<li>${esc(x)}</li>`).join("");
  const stufe = { knieschonend: "knieschonend", vorsicht: "Vorsicht", meiden: "meiden" }[k.knie] || "";
  return `${k.orte && k.orte.length ? `<div class="muted small" style="margin-top:4px">${esc(k.orte.join(" · "))}</div>` : ""}
    <label>Ausgangsposition</label><div class="desc">${esc(k.ausgangsposition)}</div>
    <label>Ausführung</label><ol class="steps">${li(k.schritte)}</ol>
    ${k.fehler && k.fehler.length ? `<label>Typische Fehler</label><ul class="steps">${li(k.fehler)}</ul>` : ""}
    ${k.atmung ? `<label>Atmung</label><div class="desc">${esc(k.atmung)}</div>` : ""}
    ${k.knie_hinweis ? `<div class="knee-note ${esc(k.knie)}"><b>Knie: ${stufe}</b><br>${esc(k.knie_hinweis)}</div>` : ""}`;
}
function youtubeId(url) {
  const m = String(url).match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/))([\w-]{11})/);
  return m ? m[1] : "";
}
function videoHtml(e) {
  const search = "https://www.youtube.com/results?search_query=" + encodeURIComponent(e.name + " Ausführung richtig");
  let player = "";
  const own = e.video_url || (e.katalog && e.katalog.video_url) || "";
  if (own) {
    const yt = youtubeId(own);
    player = yt
      ? `<div class="video"><iframe src="https://www.youtube-nocookie.com/embed/${yt}?rel=0&playsinline=1" allow="encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe></div>`
      : `<a href="${esc(own)}" target="_blank" rel="noopener">Video öffnen ↗</a>`;
  } else if (e.wger_video) {
    player = `<div class="video"><video src="${esc(e.wger_video)}" controls playsinline loop muted preload="metadata"></video></div>`;
  }
  const kanal = !e.video_url && e.katalog && e.katalog.video_kanal ? `<div class="muted small">Video: ${esc(e.katalog.video_kanal)}</div>` : "";
  return `<label>Ausführungsvideo</label>${player}${kanal}
    <div class="row" style="margin-top:6px"><input id="vid-url" class="grow" placeholder="YouTube-Link einfügen" value="${esc(e.video_url || "")}">
      <button class="secondary" id="vid-save">Speichern</button></div>
    <a class="small" href="${search}" target="_blank" rel="noopener">Passendes Video auf YouTube suchen ↗</a>`;
}

// ------------------------------------------------------------ ÜBUNGEN
const exFilter = { q: "", muscle: "", category: "", kat: false, knee: false, fav: false, images: false };
let filtersCache;
async function loadExercises() {
  const p = new URLSearchParams();
  if (exFilter.q) p.set("q", exFilter.q);
  if (exFilter.muscle) p.set("muscle", exFilter.muscle);
  if (exFilter.category) p.set("category", exFilter.category);
  if (exFilter.kat) p.set("kat", "1");
  if (exFilter.knee) p.set("knee", "1");
  if (exFilter.fav) p.set("fav", "1");
  if (exFilter.images) p.set("images", "1");
  return GET("api/exercises?" + p);
}
function exerciseFilterHtml(f) {
  return `<input id="ex-q" placeholder="Übung suchen …" value="${esc(exFilter.q)}">
    <div class="row" style="margin:8px 0">
      <select id="ex-m" class="grow"><option value="">Alle Muskeln</option>${f.muscles.map((m) => `<option ${m === exFilter.muscle ? "selected" : ""}>${esc(m)}</option>`).join("")}</select>
      <select id="ex-c" class="grow"><option value="">Alle Kategorien</option>${f.categories.map((m) => `<option ${m === exFilter.category ? "selected" : ""}>${esc(m)}</option>`).join("")}</select>
    </div>
    <div class="chips" style="margin-bottom:8px">
      <button class="chip ${exFilter.kat ? "on" : ""}" data-t="kat">✓ Katalog</button>
      <button class="chip ${exFilter.knee ? "on" : ""}" data-t="knee">Knieschonend</button>
      <button class="chip ${exFilter.fav ? "on" : ""}" data-t="fav">★ Favoriten</button>
      <button class="chip ${exFilter.images ? "on" : ""}" data-t="images">Mit Bild</button>
    </div>`;
}
function exerciseListHtml(list) {
  if (!list.length) return `<div class="empty">Keine Übungen gefunden</div>`;
  return list.map((e) => `<div class="list-item" data-id="${e.id}">
    <div class="thumb" style="${e.has_image ? `background-image:url(img/${e.id})` : ""}">${e.has_image ? "" : muscleFigure(e, 24)}</div>
    <div class="grow"><b>${e.favorite ? "★ " : ""}${esc(e.name)}</b> ${kneeBadge(e.knee_safe)}${e.katalog ? ' <span class="badge kat">Katalog</span>' : ""}
      <div class="muted small">${esc([...new Set([e.category, ...e.muscles])].filter(Boolean).join(" · "))}</div></div></div>`).join("");
}
function bindExerciseFilters(root, refresh) {
  let t;
  $("#ex-q", root).oninput = (e) => { exFilter.q = e.target.value; clearTimeout(t); t = setTimeout(refresh, 250); };
  $("#ex-m", root).onchange = (e) => { exFilter.muscle = e.target.value; refresh(); };
  $("#ex-c", root).onchange = (e) => { exFilter.category = e.target.value; refresh(); };
  root.querySelectorAll("[data-t]").forEach((b) => (b.onclick = () => {
    exFilter[b.dataset.t] = !exFilter[b.dataset.t]; b.classList.toggle("on"); refresh();
  }));
}

views.uebungen = async () => {
  setTitle("Übungen");
  filtersCache = await GET("api/exercises/filters");
  view.innerHTML = `${exerciseFilterHtml(filtersCache)}
    <div class="card"><div class="row spread"><h2>Übungen</h2><button class="ghost" id="ex-new">+ Eigene</button></div>
    <div id="ex-list" class="muted">Lade …</div></div>`;
  const refresh = async () => {
    const list = await loadExercises();
    $("#ex-list").innerHTML = exerciseListHtml(list);
    $("#ex-list").querySelectorAll("[data-id]").forEach((el) => (el.onclick = () => exerciseSheet(el.dataset.id)));
  };
  bindExerciseFilters(view, refresh);
  $("#ex-new").onclick = () => exerciseForm();
  refresh();
};

async function pickExercise(onPick) {
  filtersCache = filtersCache || (await GET("api/exercises/filters"));
  openSheet(`<h2>Übung wählen</h2>${exerciseFilterHtml(filtersCache)}<div id="pick-list"></div>`, (s) => {
    const refresh = async () => {
      const list = await loadExercises();
      $("#pick-list", s).innerHTML = exerciseListHtml(list);
      $("#pick-list", s).querySelectorAll("[data-id]").forEach((el) => (el.onclick = () => {
        closeSheet(); onPick(list.find((x) => x.id == el.dataset.id));
      }));
    };
    bindExerciseFilters(s, refresh); refresh();
  });
}

async function exerciseSheet(id) {
  const e = await GET(`api/exercises/${id}`);
  const hist = e.history;
  const best = hist.length ? Math.max(...hist.map((h) => h.max_weight || 0)) : 0;
  openSheet(`
    ${heroHtml(e)}
    <div class="row spread" style="margin-top:8px"><h2 style="margin:0">${esc(e.name)}</h2>
      <button class="icon" id="fav">${e.favorite ? "★" : "☆"}</button></div>
    <div class="muted small">${esc(e.category)}</div>
    ${e.muscles.length ? `<label>Zielmuskeln</label><div>${e.muscles.map((m) => `<span class="badge" style="margin:0 4px 4px 0">${esc(m)}</span>`).join("")}</div>` : ""}
    ${e.muscles_secondary.length ? `<label>Unterstützend</label><div class="small">${esc(e.muscles_secondary.join(", "))}</div>` : ""}
    ${e.equipment.length ? `<label>Equipment</label><div class="small">${esc(e.equipment.join(", "))}</div>` : ""}
    <label>Für meine Knie</label>
    <div class="chips">
      <button class="chip ${e.knee_safe === 1 ? "on" : ""}" data-k="1">knieschonend</button>
      <button class="chip ${e.knee_safe === 0 ? "on" : ""}" data-k="0">meiden</button>
      <button class="chip ${e.knee_safe == null ? "on" : ""}" data-k="">unklar</button>
    </div>
    ${e.katalog ? katalogHtml(e.katalog) : e.description ? `<label>Ausführung</label><div class="desc">${esc(e.description)}</div>` : ""}
    ${videoHtml(e)}
    <label>Eigene Notiz</label><input id="ex-note" value="${esc(e.notes)}" placeholder="z. B. Füße enger, nur halbe ROM">
    ${hist.length ? `<hr><h2>Fortschritt</h2><div class="muted small">${hist.length} Einheiten${best ? " · Bestwert " + fmtNum(best) + " kg" : ""}</div>
      ${best ? lineChart(hist.filter((h) => h.max_weight).map((h) => ({ x: h.day, y: h.max_weight })), "Höchstes Gewicht pro Einheit (kg)")
        : lineChart(hist.map((h) => ({ x: h.day, y: h.total_reps })), "Wiederholungen gesamt pro Einheit")}` : ""}
    ${e.custom ? `<button class="secondary block" style="margin-top:12px" id="ex-edit">Bearbeiten / Bild ändern</button>` : ""}
    ${e.license ? `<div class="muted small" style="margin-top:12px">Quelle: ${esc(e.license)}</div>` : ""}`, (s) => {
    $("#fav", s).onclick = async () => { e.favorite = e.favorite ? 0 : 1; await api("PATCH", `api/exercises/${e.id}`, { favorite: e.favorite }); $("#fav", s).textContent = e.favorite ? "★" : "☆"; };
    s.querySelectorAll("[data-k]").forEach((b) => (b.onclick = async () => {
      const v = b.dataset.k === "" ? null : Number(b.dataset.k);
      await api("PATCH", `api/exercises/${e.id}`, { knee_safe: v });
      s.querySelectorAll("[data-k]").forEach((x) => x.classList.toggle("on", x === b));
    }));
    $("#ex-note", s).onchange = (ev) => api("PATCH", `api/exercises/${e.id}`, { notes: ev.target.value });
    if (e.custom) $("#ex-edit", s).onclick = () => exerciseForm(e);
    startFlip(s);
    $("#vid-save", s).onclick = async () => {
      await api("PATCH", `api/exercises/${e.id}`, { video_url: $("#vid-url", s).value });
      toast("Video gespeichert"); exerciseSheet(e.id);
    };
  });
}

function resizeImage(file, max = 900) {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      res(c.toDataURL("image/jpeg", 0.85));
    };
    img.onerror = rej; img.src = URL.createObjectURL(file);
  });
}

function exerciseForm(e = null) {
  openSheet(`<h2>${e ? "Übung bearbeiten" : "Eigene Übung"}</h2>
    <label>Name</label><input id="f-name" value="${esc(e?.name)}">
    <label>Kategorie</label><input id="f-cat" value="${esc(e?.category)}" placeholder="z. B. Bauch, Rücken, Beine">
    <label>Zielmuskeln (mit Komma)</label><input id="f-mus" value="${esc((e?.muscles || []).join(", "))}">
    <label>Equipment (mit Komma)</label><input id="f-eq" value="${esc((e?.equipment || []).join(", "))}">
    <label>Beschreibung</label><textarea id="f-desc" style="font-family:inherit">${esc(e?.description)}</textarea>
    <label>Bild (Foto oder Screenshot)</label><input id="f-img" type="file" accept="image/*">
    <button class="block" style="margin-top:14px" id="f-save">Speichern</button>`, (s) => {
    $("#f-save", s).onclick = async () => {
      const list = (v) => v.split(",").map((x) => x.trim()).filter(Boolean);
      const body = { name: $("#f-name").value.trim(), category: $("#f-cat").value.trim(), muscles: list($("#f-mus").value),
        equipment: list($("#f-eq").value), description: $("#f-desc").value };
      if (!body.name) return toast("Name fehlt");
      const f = $("#f-img").files[0];
      if (f) body.image_data = await resizeImage(f);
      if (e) await api("PATCH", `api/exercises/${e.id}`, body); else await api("POST", "api/exercises", body);
      closeSheet(); toast("Gespeichert"); render();
    };
  });
}

// ------------------------------------------------------------ FASTEN
views.fasten = async () => {
  setTitle("Fasten");
  const today = new Date(); const iso = (d) => d.toLocaleDateString("sv-SE");
  const from = new Date(today); from.setDate(from.getDate() - ((today.getDay() + 6) % 7) - 14);
  const to = new Date(from); to.setDate(to.getDate() + 41);
  const f = await GET(`api/fasting?from=${iso(from)}&to=${iso(to)}`);
  const st = f.settings;
  const past = f.days.filter((d) => d.type === "fast" && d.date < iso(today));
  const done = past.filter((d) => d.done === 1).length;
  view.innerHTML = `
    <div class="card"><h2>Alternate Day Fasting</h2>
      <div class="row"><div class="grow"><label>Startdatum</label><input type="date" id="a-start" value="${esc(st.start)}"></div>
      <div class="grow"><label>Erster Tag ist</label><select id="a-first">
        <option value="fasttag" ${st.first === "fasttag" ? "selected" : ""}>Fasttag</option>
        <option value="esstag" ${st.first === "esstag" ? "selected" : ""}>Esstag</option></select></div></div>
      <label class="row" style="color:var(--text)"><input type="checkbox" id="a-active" style="width:auto" ${st.active ? "checked" : ""}> Aktiv (Pause z. B. im Urlaub)</label>
    </div>
    <div class="stats" style="margin-bottom:12px">
      <div class="stat"><b>${f.streak}</b><span class="muted small">in Folge</span></div>
      <div class="stat"><b>${done}/${past.length}</b><span class="muted small">geschafft (6 Wo.)</span></div>
      <div class="stat"><b>${past.length ? Math.round((done / past.length) * 100) : 0}%</b><span class="muted small">Quote</span></div>
    </div>
    <div class="card"><div class="cal">${WD.map((w) => `<div class="h">${w}</div>`).join("")}
      ${f.days.map((d) => `<div class="d ${d.type || ""} ${d.date === iso(today) ? "today" : ""}" data-d="${d.date}">
        ${+d.date.slice(8)}<small>${d.type === "fast" ? (d.done === 1 ? "✓" : d.done === 0 ? "✗" : "F") : d.type === "eat" ? "E" : ""}</small></div>`).join("")}
    </div><div class="muted small" style="margin-top:8px">Tippe auf einen Tag, um ihn abzuhaken oder zu tauschen.</div></div>`;
  const saveSettings = async () => {
    await api("PUT", "api/settings/adf", { start: $("#a-start").value, first: $("#a-first").value, active: $("#a-active").checked });
    render();
  };
  ["#a-start", "#a-first", "#a-active"].forEach((s) => ($(s).onchange = saveSettings));
  view.querySelectorAll("[data-d]").forEach((el) => (el.onclick = () => daySheet(f.days.find((d) => d.date === el.dataset.d))));
};

function daySheet(d) {
  openSheet(`<h2>${fmtDate(d.date, { weekday: "long", day: "numeric", month: "long" })}</h2>
    <label>Tagtyp</label>
    <div class="chips"><button class="chip ${d.type === "fast" ? "on" : ""}" data-ty="fast">Fasttag</button>
      <button class="chip ${d.type === "eat" ? "on" : ""}" data-ty="eat">Esstag</button>
      ${d.overridden ? `<button class="chip" data-ty="reset">Plan wiederherstellen</button>` : ""}</div>
    ${d.type === "fast" ? `<label>Geschafft?</label><div class="chips">
      <button class="chip ${d.done === 1 ? "on" : ""}" data-done="1">✓ Ja</button>
      <button class="chip ${d.done === 0 ? "on" : ""}" data-done="0">✗ Nein</button>
      <button class="chip ${d.done == null ? "on" : ""}" data-done="">offen</button></div>
      <label>kcal (optional)</label><input id="d-kcal" inputmode="numeric" value="${d.kcal ?? ""}">` : ""}
    <label>Notiz</label><input id="d-note" value="${esc(d.note)}">
    <button class="block" style="margin-top:14px" id="d-save">Speichern</button>`, (s) => {
    const body = {};
    s.querySelectorAll("[data-ty]").forEach((b) => (b.onclick = () => {
      if (b.dataset.ty === "reset") body.reset_type = true; else body.day_type = b.dataset.ty;
      s.querySelectorAll("[data-ty]").forEach((x) => x.classList.toggle("on", x === b));
    }));
    s.querySelectorAll("[data-done]").forEach((b) => (b.onclick = () => {
      body.done = b.dataset.done === "" ? null : Number(b.dataset.done);
      s.querySelectorAll("[data-done]").forEach((x) => x.classList.toggle("on", x === b));
    }));
    $("#d-save", s).onclick = async () => {
      if ($("#d-kcal", s)) body.kcal = num($("#d-kcal", s).value);
      body.note = $("#d-note", s).value;
      await api("PUT", `api/fasting/${d.date}`, body); closeSheet(); render();
    };
  });
}

// ------------------------------------------------------------ FORTSCHRITT
views.fortschritt = async () => {
  setTitle("Fortschritt");
  const [body, sessions] = await Promise.all([GET("api/body"), GET("api/sessions")]);
  const w = body.filter((b) => b.weight != null), u = body.filter((b) => b.waist != null);
  const diff = (arr, k) => (arr.length > 1 ? arr.at(-1)[k] - arr[0][k] : null);
  const dW = diff(w, "weight"), dU = diff(u, "waist");
  // Trainings pro Woche (letzte 8 Wochen)
  const weeks = [];
  const monday = new Date(); monday.setHours(12); monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  for (let i = 7; i >= 0; i--) {
    const s = new Date(monday); s.setDate(s.getDate() - 7 * i); const e = new Date(s); e.setDate(e.getDate() + 7);
    const n = sessions.filter((x) => x.finished && new Date(x.started) >= new Date(s.toDateString()) && new Date(x.started) < new Date(e.toDateString())).length;
    weeks.push({ label: `KW${kw(s)}`, n });
  }
  const maxN = Math.max(3, ...weeks.map((x) => x.n));
  view.innerHTML = `
    <div class="stats" style="margin-bottom:12px">
      <div class="stat"><b>${w.length ? fmtNum(w.at(-1).weight) : "–"}</b><span class="muted small">kg aktuell</span></div>
      <div class="stat"><b>${dW != null ? (dW > 0 ? "+" : "") + fmtNum(+dW.toFixed(1)) : "–"}</b><span class="muted small">kg gesamt</span></div>
      <div class="stat"><b>${dU != null ? (dU > 0 ? "+" : "") + fmtNum(+dU.toFixed(1)) : "–"}</b><span class="muted small">cm Bauch</span></div>
    </div>
    <div class="card"><h2>Gewicht</h2>${lineChart(w.map((b) => ({ x: b.date, y: b.weight })), "kg")}</div>
    <div class="card"><h2>Bauchumfang</h2>${lineChart(u.map((b) => ({ x: b.date, y: b.waist })), "cm")}</div>
    <div class="card"><h2>Trainings pro Woche</h2>
      <div class="row" style="align-items:flex-end;height:120px;gap:6px">${weeks.map((x) => `<div class="grow" style="text-align:center">
        <div style="height:${(x.n / maxN) * 90}px;background:var(--accent);border-radius:6px 6px 0 0;min-height:2px"></div>
        <div class="small">${x.n}</div><div class="muted" style="font-size:10px">${x.label}</div></div>`).join("")}</div></div>
    <button class="block" id="add-body" style="margin-bottom:12px">Werte eintragen</button>
    <div class="card"><h2>Einträge</h2>${body.length ? body.slice().reverse().map((b) => `<div class="list-item">
      <div class="grow">${fmtDate(b.date)}</div><div>${b.weight != null ? fmtNum(b.weight) + " kg" : ""} ${b.waist != null ? " · " + fmtNum(b.waist) + " cm" : ""}</div>
      <button class="icon" data-del="${b.id}">✕</button></div>`).join("") : `<div class="empty">Noch keine Einträge</div>`}</div>`;
  $("#add-body").onclick = bodySheet;
  view.querySelectorAll("[data-del]").forEach((b) => (b.onclick = async () => {
    if (confirm("Eintrag löschen?")) { await api("DELETE", `api/body/${b.dataset.del}`); render(); }
  }));
};
function kw(d) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
  return Math.ceil(((t - new Date(Date.UTC(t.getUTCFullYear(), 0, 1))) / 86400000 + 1) / 7);
}

// ------------------------------------------------------------ EINSTELLUNGEN
async function openSettings() {
  const st = await GET("api/import/status");
  openSheet(`<h2>Einstellungen</h2>
    <div class="card"><h2>Übungsdatenbank (wger.de)</h2>
      <div class="muted small" id="imp-st">${st.running ? `Lädt … ${st.done}/${st.total}` : st.error ? "Fehler: " + esc(st.error) : st.finished ? "Fertig geladen" : "Lädt Übungen mit Bildern und Muskelgruppen. Eigene Markierungen bleiben bei Updates erhalten."}</div>
      <button class="secondary block" style="margin-top:8px" id="imp-wger">Übungen laden / aktualisieren</button></div>
    <div class="card"><h2>Pläne importieren</h2><div class="muted small">JSON vom KI-Coach einfügen.</div>
      <button class="secondary block" style="margin-top:8px" id="imp-plans">Import öffnen</button></div>
    <div class="card"><h2>Daten exportieren</h2><div class="muted small">Alle Trainings, Pläne, Fasten- und Körperdaten als JSON, z. B. für den Coach.</div>
      <button class="secondary block" style="margin-top:8px" id="exp">Export herunterladen</button></div>`, (s) => {
    let poll;
    const watch = () => {
      clearInterval(poll);
      poll = setInterval(async () => {
        if ($("#sheet").hidden) return clearInterval(poll);
        const x = await GET("api/import/status");
        const el = $("#imp-st", s); if (!el) return clearInterval(poll);
        el.textContent = x.running ? `Lädt … ${x.done}/${x.total}` : x.error ? "Fehler: " + x.error : "Fertig geladen ✓";
        if (!x.running) { clearInterval(poll); filtersCache = null; }
      }, 1500);
    };
    if (st.running) watch();
    $("#imp-wger", s).onclick = async () => { await api("POST", "api/import/wger"); watch(); };
    $("#imp-plans", s).onclick = importSheet;
    $("#exp", s).onclick = async () => {
      const data = await GET("api/export");
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
      a.download = `fitness-export-${new Date().toLocaleDateString("sv-SE")}.json`; a.click();
    };
  });
}
$("#btn-settings").onclick = openSettings;

render();
