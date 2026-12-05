/** Experiments gallery with category filters, search and a random entry point. */

import { icon } from "../icons.js";
import * as ui from "../ui.js";
import { experimentCard, hydrate } from "./common.js";

export async function mountExperiments(root, ctx) {
  const { data } = ctx;
  ui.setAccent("cyan");
  const categories = [...new Set(data.experiments.map((exp) => exp.category))];
  const totalPresets = Object.values(data.presets.presets || {}).reduce((sum, list) => sum + list.length, 0);

  root.innerHTML = `
    <div class="view-scroll">
      <div class="page">
        <div class="section-head">
          <div>
            <span class="eyebrow">The collection</span>
            <h1 style="font-size:clamp(32px,4vw,52px)">Experiments</h1>
            <p class="lede" style="margin-top:12px;max-width:66ch">
              Eight independent models, each with its own rules, measurements and vocabulary.
              Pick one and it begins immediately; every parameter is live and every preset is a real configuration.
            </p>
          </div>
          <div class="hero-actions" style="margin:0">
            <button class="btn" id="random-experiment">${icon("shuffle", 16)} Random experiment</button>
          </div>
        </div>

        <div class="gallery-toolbar">
          <div class="filter-row" role="group" aria-label="Filter by category">
            <button class="filter-chip active" data-category="all">All <span class="muted">${data.experiments.length}</span></button>
            ${categories.map((category) => `
              <button class="filter-chip" data-category="${ui.escapeHtml(category)}">${ui.escapeHtml(category)}</button>
            `).join("")}
          </div>
          <div class="search-field">
            ${icon("search", 15)}
            <input type="search" id="experiment-search" placeholder="Search experiments, rules, behaviours…" aria-label="Search experiments">
          </div>
        </div>

        <div class="card-grid" id="experiment-grid">
          ${data.experiments.map((exp, index) => experimentCard(exp, index)).join("")}
        </div>
        <div id="experiment-empty" hidden></div>

        <div class="gallery-toolbar" style="margin-top:34px">
          <p class="tiny muted">${data.experiments.length} experiments · ${totalPresets} curated presets · ${data.daily ? "daily discovery available" : ""}</p>
          <a class="btn btn-sm btn-ghost" href="#/discovery">${icon("sparkles", 14)} Explore automatically</a>
        </div>
      </div>
    </div>
  `;

  hydrate(root);
  const grid = root.querySelector("#experiment-grid");
  const empty = root.querySelector("#experiment-empty");
  const search = root.querySelector("#experiment-search");
  let category = "all";
  let query = "";

  const apply = () => {
    const needle = query.trim().toLowerCase();
    let shown = 0;
    Array.from(grid.children).forEach((card, index) => {
      const exp = data.experiments[index];
      const matchCategory = category === "all" || exp.category === category;
      const haystack = `${exp.name} ${exp.tagline} ${exp.synopsis} ${exp.category} ${exp.complexity}`.toLowerCase();
      const matchText = !needle || haystack.includes(needle);
      const visible = matchCategory && matchText;
      card.style.display = visible ? "" : "none";
      if (visible) shown += 1;
    });
    empty.hidden = shown !== 0;
    if (!shown) {
      empty.innerHTML = `<div class="empty-state">${icon("search", 24)}<h3>No experiment matches that</h3><p>Try “cellular”, “flock”, “chaos” or clear the search.</p><button class="btn btn-sm" id="clear-search">Clear filters</button></div>`;
      empty.querySelector("#clear-search")?.addEventListener("click", () => {
        search.value = "";
        query = "";
        category = "all";
        root.querySelectorAll("[data-category]").forEach((chip) => chip.classList.toggle("active", chip.dataset.category === "all"));
        apply();
      });
    }
  };

  root.querySelectorAll("[data-category]").forEach((chip) => {
    chip.addEventListener("click", () => {
      category = chip.dataset.category;
      root.querySelectorAll("[data-category]").forEach((other) => other.classList.toggle("active", other === chip));
      apply();
    });
  });
  search.addEventListener("input", () => {
    query = search.value;
    apply();
  });

  root.querySelector("#random-experiment").addEventListener("click", () => {
    const pool = [];
    Object.entries(data.presets.presets || {}).forEach(([expId, list]) => {
      list.forEach((preset) => pool.push({ expId, preset }));
    });
    if (!pool.length) return;
    const choice = pool[Math.floor(Math.random() * pool.length)];
    ui.toast(`${choice.preset.name} · ${data.byId[choice.expId].name}`);
    location.hash = `#/lab/${choice.expId}?preset=${encodeURIComponent(choice.preset.id)}`;
  });

  return () => {};
}
