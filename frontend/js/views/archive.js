/** Local archive: search, filter, reopen, delete, export and import. */

import { api, downloadArchive } from "../api.js";
import { icon } from "../icons.js";
import * as ui from "../ui.js";
import { emptyState, hydrate, previewCanvas, setPending } from "./common.js";

const KINDS = [
  ["", "All"],
  ["discovery", "Discoveries"],
  ["snapshot", "Snapshots"],
  ["comparison", "Comparisons"],
  ["favorite", "Favourites"],
];

export async function mountArchive(root, ctx) {
  const { data, route } = ctx;
  ui.setAccent("mint");
  const initialQuery = route.query.get("q") || "";
  const state = { q: initialQuery, kind: "", experiment: "", sort: "newest" };
  let destroyed = false;
  let lastItems = [];
  let fileInput = null;

  root.innerHTML = `
    <div class="view-scroll"><div class="page page-wide">
      <div class="section-head">
        <div>
          <span class="eyebrow">Local archive</span>
          <h1 style="font-size:clamp(32px,4vw,52px)">Everything you kept.</h1>
          <p class="lede" style="margin-top:12px;max-width:68ch">
            Snapshots, automatic discoveries and saved configurations live in a SQLite database on this computer.
            Nothing is uploaded, and the database survives restarts.
          </p>
        </div>
        <div class="hero-actions" style="margin:0">
          <button class="btn" id="archive-import">${icon("upload", 15)} Import</button>
          <button class="btn" id="archive-export">${icon("download", 15)} Export JSON</button>
          <button class="btn btn-ghost" id="archive-clear">${icon("trash", 15)} Clear</button>
        </div>
      </div>

      <div class="gallery-toolbar">
        <div class="filter-row" role="group" aria-label="Filter by kind">
          ${KINDS.map(([value, label]) => `<button class="filter-chip ${value === "" ? "active" : ""}" data-kind="${value}">${label}</button>`).join("")}
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
          <div class="search-field">
            ${icon("search", 15)}
            <input type="search" id="archive-search" value="${ui.escapeHtml(initialQuery)}" placeholder="Search titles, tags, experiments…" aria-label="Search the archive">
          </div>
          <select id="archive-experiment" aria-label="Filter by experiment" style="min-width:150px">
            <option value="">All experiments</option>
            ${data.experiments.map((exp) => `<option value="${exp.id}">${ui.escapeHtml(exp.name)}</option>`).join("")}
          </select>
          <select id="archive-sort" aria-label="Sort archive">
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
            <option value="score">Highest interest</option>
            <option value="title">Title A–Z</option>
          </select>
        </div>
      </div>

      <div class="gallery-toolbar" style="margin-top:-8px">
        <p class="tiny muted" id="archive-summary">Loading the archive…</p>
        <p class="tiny muted mono" style="font-size:10px">${ui.escapeHtml(data.system.storage.database)}</p>
      </div>

      <div id="archive-grid" class="archive-grid"></div>
      <div id="archive-empty" hidden></div>

      <p class="tiny muted" style="margin-top:24px;max-width:80ch;line-height:1.7">
        ${ui.escapeHtml(data.system.privacy)} Snapshot files are stored next to the database in
        <span class="mono">${ui.escapeHtml(data.system.storage.snapshots)}</span>.
      </p>
    </div></div>
  `;

  const grid = root.querySelector("#archive-grid");
  const emptyBox = root.querySelector("#archive-empty");
  const summary = root.querySelector("#archive-summary");
  const search = root.querySelector("#archive-search");

  function render(items, counts) {
    lastItems = items;
    const total = counts?.total ?? items.length;
    summary.textContent = `${items.length} shown · ${total} stored${counts?.discovery ? ` · ${counts.discovery} automatic discoveries` : ""}`;
    if (!items.length) {
      grid.innerHTML = "";
      emptyBox.hidden = false;
      const filtered = state.q || state.kind || state.experiment;
      emptyBox.innerHTML = emptyState(
        filtered ? "Nothing matches those filters" : "The archive is empty",
        filtered
          ? "Try a different search, or switch the kind filter back to All."
          : "Save a snapshot from the laboratory, or run the discovery engine and let it archive its best candidates.",
        filtered
          ? `<button class="btn btn-sm" id="archive-reset">Clear filters</button>`
          : `<a class="btn btn-sm" href="#/lab/life">${icon("flask", 14)} Open the laboratory</a>`,
      );
      emptyBox.querySelector("#archive-reset")?.addEventListener("click", () => {
        state.q = "";
        state.kind = "";
        state.experiment = "";
        search.value = "";
        root.querySelectorAll("[data-kind]").forEach((chip) => chip.classList.toggle("active", chip.dataset.kind === ""));
        root.querySelector("#archive-experiment").value = "";
        refresh();
      });
      return;
    }
    emptyBox.hidden = true;
    grid.innerHTML = items.map((item) => {
      const expName = data.byId[item.experiment]?.name || item.experiment;
      const score = typeof item.score === "number" ? `interest ${Math.round(item.score)}` : "";
      return `<article class="archive-card">
        <div class="archive-thumb">
          <span class="archive-kind">${ui.escapeHtml(item.kind)}</span>
          ${previewCanvas(item.preview, { w: 480, h: 300, alt: item.title })}
        </div>
        <div class="archive-body">
          <h3>${ui.escapeHtml(item.title)}</h3>
          <div class="archive-meta"><span>${ui.escapeHtml(expName)}</span><span>${ui.formatDate(item.created_at)}</span></div>
          <p class="archive-desc">${ui.escapeHtml(item.description || "No description was saved with this item.")}</p>
          <div class="archive-meta"><span>gen ${ui.formatNumber(item.generation)}</span><span>${score}</span></div>
          <div class="archive-actions">
            <button class="btn btn-sm" data-open="${item.id}" data-kind="${item.kind}">${icon("arrowUpRight", 13)} Open</button>
            <button class="btn btn-sm btn-ghost" data-delete="${item.id}" aria-label="Delete ${ui.escapeHtml(item.title)}">${icon("trash", 14)} Delete</button>
          </div>
        </div>
      </article>`;
    }).join("");
    hydrate(grid);

    grid.querySelectorAll("[data-open]").forEach((button) => {
      button.addEventListener("click", async () => {
        const item = lastItems.find((entry) => entry.id === button.dataset.open);
        if (!item) return;
        try {
          const reproduced = await api.archive.reproduce(item.id);
          if (item.kind === "comparison") {
            setPending({ experiment: item.experiment, config: reproduced.config, epsilon: reproduced.epsilon });
            location.hash = `#/butterfly/${item.experiment}`;
          } else {
            setPending({
              experiment: item.experiment,
              config: reproduced.config,
              ...(reproduced.mode === "snapshot" ? { archiveId: item.id } : {}),
            });
            location.hash = `#/lab/${item.experiment}`;
            ui.toast(reproduced.mode === "snapshot" ? "Restoring the saved state…" : "Replaying the saved configuration…");
          }
        } catch (error) {
          ui.toast(error.message, "error");
        }
      });
    });

    grid.querySelectorAll("[data-delete]").forEach((button) => {
      button.addEventListener("click", async () => {
        const item = lastItems.find((entry) => entry.id === button.dataset.delete);
        if (!item) return;
        const ok = await ui.confirmDialog({
          title: "Delete this item?",
          body: `“${ui.escapeHtml(item.title)}” and its snapshot file will be removed from this computer. This cannot be undone.`,
          confirmLabel: "Delete",
          danger: true,
        });
        if (!ok) return;
        try {
          await api.archive.remove(item.id);
          ui.toast("Item deleted");
          refresh();
        } catch (error) {
          ui.toast(error.message, "error");
        }
      });
    });
  }

  async function refresh() {
    try {
      const response = await api.archive.list(state);
      if (destroyed) return;
      render(response.items || [], response.counts || {});
    } catch (error) {
      if (destroyed) return;
      grid.innerHTML = `<div class="error-box"><strong>The archive could not be read.</strong><span>${ui.escapeHtml(error.message)}</span>
        <div class="actions"><button class="btn btn-sm" id="archive-retry">Retry</button></div></div>`;
      emptyBox.hidden = true;
      grid.querySelector("#archive-retry")?.addEventListener("click", refresh);
    }
  }

  const debounced = ui.debounce(() => {
    state.q = search.value.trim();
    refresh();
  }, 240);
  search.addEventListener("input", debounced);

  root.querySelectorAll("[data-kind]").forEach((chip) => {
    chip.addEventListener("click", () => {
      state.kind = chip.dataset.kind;
      root.querySelectorAll("[data-kind]").forEach((other) => other.classList.toggle("active", other === chip));
      refresh();
    });
  });
  root.querySelector("#archive-experiment").addEventListener("change", (event) => {
    state.experiment = event.target.value;
    refresh();
  });
  root.querySelector("#archive-sort").addEventListener("change", (event) => {
    state.sort = event.target.value;
    refresh();
  });

  root.querySelector("#archive-export").addEventListener("click", async () => {
    try {
      await downloadArchive();
      ui.toast("Archive exported");
    } catch (error) {
      ui.toast(error.message, "error");
    }
  });

  fileInput = document.createElement("input");
  fileInput.type = "file";
  fileInput.accept = "application/json,.json";
  fileInput.hidden = true;
  root.appendChild(fileInput);
  fileInput.addEventListener("change", async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const payload = JSON.parse(text);
      const result = await api.archive.import(payload);
      ui.toast(`Imported ${result.imported} item${result.imported === 1 ? "" : "s"}${result.skipped?.length ? `, skipped ${result.skipped.length}` : ""}`);
      refresh();
    } catch (error) {
      ui.toast(`Import failed: ${error.message}`, "error");
    } finally {
      fileInput.value = "";
    }
  });
  root.querySelector("#archive-import").addEventListener("click", () => fileInput.click());

  root.querySelector("#archive-clear").addEventListener("click", async () => {
    const ok = await ui.confirmDialog({
      title: "Delete the entire archive?",
      body: "Every saved snapshot, discovery and configuration will be deleted from this computer. Export first if you want a copy. This cannot be undone.",
      confirmLabel: "Delete everything",
      danger: true,
    });
    if (!ok) return;
    try {
      const result = await api.archive.clear();
      ui.toast(`Deleted ${result.deleted} item${result.deleted === 1 ? "" : "s"}`);
      refresh();
    } catch (error) {
      ui.toast(error.message, "error");
    }
  });

  grid.innerHTML = `<div class="skeleton" style="height:220px"></div><div class="skeleton" style="height:220px"></div><div class="skeleton" style="height:220px"></div>`;
  refresh();

  return () => {
    destroyed = true;
    debounced.cancel();
    fileInput?.remove();
  };
}
