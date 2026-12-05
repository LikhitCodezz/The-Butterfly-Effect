/** The learning layer: explanation depth, the local glossary and contextual help. */

import { icon } from "./icons.js";
import * as ui from "./ui.js";

export const DEPTHS = [
  {
    id: "simple",
    label: "The simple version",
    invitation: "I'm just curious.",
    description: "Everyday language, concrete analogies and one thing to try. No equations.",
  },
  {
    id: "deeper",
    label: "What's actually happening?",
    invitation: "I want to understand how things work.",
    description: "The mechanism, the important parameters and the scientific words, defined as they appear.",
  },
  {
    id: "math",
    label: "The mathematics",
    invitation: "I want the technical details.",
    description: "The equations, numerical methods, boundary conditions and assumptions used by the engine.",
  },
];

const DEPTH_IDS = new Set(DEPTHS.map((depth) => depth.id));

export function depthFor(app) {
  const value = app?.settings?.explanationDepth;
  return DEPTH_IDS.has(value) ? value : "simple";
}

export function depthLabel(id) {
  return DEPTHS.find((depth) => depth.id === id)?.label || DEPTHS[0].label;
}

export function depthPickerHtml(active = "simple", { compact = false } = {}) {
  return `<div class="depth-picker ${compact ? "compact" : ""}" role="radiogroup" aria-label="Explanation depth">
    ${DEPTHS.map((depth) => `
      <button type="button" class="depth-option ${depth.id === active ? "active" : ""}" data-depth-option="${depth.id}" role="radio" aria-checked="${depth.id === active}">
        <span class="depth-invite">${ui.escapeHtml(depth.invitation)}</span>
        <span class="depth-name">${ui.escapeHtml(depth.label)}</span>
        ${compact ? "" : `<span class="depth-desc">${ui.escapeHtml(depth.description)}</span>`}
      </button>`).join("")}
  </div>`;
}

export function bindDepthPicker(root, app, onChange) {
  root.querySelectorAll("[data-depth-option]").forEach((button) => {
    button.addEventListener("click", () => {
      const depth = button.dataset.depthOption;
      if (!DEPTH_IDS.has(depth)) return;
      app.setSettings({ explanationDepth: depth });
      root.querySelectorAll("[data-depth-option]").forEach((other) => {
        const active = other === button;
        other.classList.toggle("active", active);
        other.setAttribute("aria-checked", String(active));
      });
      onChange?.(depth);
    });
  });
}

function glossaryFor(app) {
  return Array.isArray(app?.data?.glossary) ? app.data.glossary : [];
}

function experimentName(app, id) {
  return app?.data?.byId?.[id]?.name || id.replace(/_/g, " ");
}

function glossaryEntryHtml(app, entry, { open = false } = {}) {
  const term = entry.term || "";
  const simple = entry.simple || entry.definition || "";
  const deeper = entry.deeper || entry.definition || simple;
  const math = entry.math || "";
  const related = Array.isArray(entry.experiments) ? entry.experiments : [];
  return `<details class="glossary-entry" data-glossary-entry="${ui.escapeHtml(term.toLowerCase())}" ${open ? "open" : ""}>
    <summary>
      <span>${ui.escapeHtml(term)}</span>
      <span class="g-toggle" aria-hidden="true">+</span>
    </summary>
    <div class="g-body">
      <p class="g-simple">${ui.escapeHtml(simple)}</p>
      ${entry.analogy ? `<div class="g-analogy"><span class="g-kicker">An everyday picture</span><p>${ui.escapeHtml(entry.analogy)}</p></div>` : ""}
      <div class="g-more">
        <div class="g-kicker">A little deeper</div>
        <p>${ui.escapeHtml(deeper)}</p>
        ${math ? `<div class="g-math"><span class="g-kicker">The mathematics</span><div class="prose">${ui.renderProse(math)}</div></div>` : ""}
      </div>
      ${related.length ? `<div class="g-related"><span class="g-kicker">See it in</span>
        ${related.map((id) => `<a href="#/lab/${ui.escapeHtml(id)}" data-learn-link>${ui.escapeHtml(experimentName(app, id))}</a>`).join("")}
      </div>` : ""}
    </div>
  </details>`;
}

function glossaryListHtml(app, entries, { openTerm = "" } = {}) {
  if (!entries.length) {
    return `<div class="learn-empty"><strong>No term matches that search.</strong><span>Try a shorter word, or browse the list.</span></div>`;
  }
  return entries.map((entry) => glossaryEntryHtml(app, entry, {
    open: openTerm && entry.term.toLowerCase() === openTerm.toLowerCase(),
  })).join("");
}

function filterEntries(entries, query) {
  const q = query.trim().toLowerCase();
  if (!q) return entries;
  return entries.filter((entry) => [entry.term, entry.simple, entry.definition, entry.analogy, entry.deeper, entry.math]
    .filter(Boolean).join(" ").toLowerCase().includes(q));
}

/**
 * The single learning surface used by the header, the help rail and every
 * contextual glossary link. It is local-only and needs no network.
 */
export function openLearn(app, { tab = "guide", term = "" } = {}) {
  const entries = glossaryFor(app);
  let activeTab = tab === "glossary" ? "glossary" : "guide";
  let query = term || "";
  const depth = depthFor(app);

  const content = `
    <div class="learn-center">
      <div class="learn-tabs" role="tablist" aria-label="Learning resources">
        <button class="learn-tab ${activeTab === "guide" ? "active" : ""}" data-learn-tab="guide" role="tab" aria-selected="${activeTab === "guide"}">${icon("book", 14)} Guide</button>
        <button class="learn-tab ${activeTab === "glossary" ? "active" : ""}" data-learn-tab="glossary" role="tab" aria-selected="${activeTab === "glossary"}">${icon("search", 14)} Glossary <span class="learn-count">${entries.length}</span></button>
      </div>

      <section class="learn-pane" data-learn-pane="guide" ${activeTab === "guide" ? "" : "hidden"}>
        <p class="learn-lede">You do not need any background to explore this place. Start with what you can see, then choose how much science you want underneath it.</p>
        <div class="learn-section">
          <div class="label">Choose your depth</div>
          <p class="learn-small">This sets how explanations open. It never hides the simulation or locks a mode.</p>
          ${depthPickerHtml(depth)}
          <p class="learn-saved" data-depth-saved>Saved on this computer.</p>
        </div>
        <div class="learn-section">
          <div class="label">How to read a world</div>
          <div class="learn-steps">
            <div><span>01</span><p><strong>Watch first.</strong> Let it run. Notice what repeats, what travels and what disappears.</p></div>
            <div><span>02</span><p><strong>Change one thing.</strong> Move a single slider and give the world time to answer.</p></div>
            <div><span>03</span><p><strong>Ask why.</strong> Open <em>Learn</em> in the side panel. The three depths are always one click apart.</p></div>
          </div>
        </div>
        <div class="learn-section">
          <div class="label">A good first journey</div>
          <div class="learn-links">
            <a href="#/onechange" data-learn-link>${icon("sparkles", 14)} Experience one small change</a>
            <a href="#/lab/boids" data-learn-link>${icon("flask", 14)} Meet a flock with no leader</a>
            <a href="#/lab/reaction_diffusion" data-learn-link>${icon("layers", 14)} Grow a pattern from two chemicals</a>
          </div>
        </div>
        <div class="learn-section learn-actions">
          <button class="btn btn-sm" data-learn-tour>${icon("sparkles", 14)} Replay the introduction</button>
          <button class="btn btn-sm btn-ghost" data-learn-help>Keyboard &amp; shortcuts</button>
        </div>
      </section>

      <section class="learn-pane" data-learn-pane="glossary" ${activeTab === "glossary" ? "" : "hidden"}>
        <p class="learn-lede">Plain-language definitions, an everyday picture, and the deeper version when you want it. Everything is bundled locally.</p>
        <label class="learn-search">
          ${icon("search", 15)}
          <input type="search" data-glossary-search value="${ui.escapeHtml(query)}" placeholder="Search a word, e.g. chaos, entropy, attractor" aria-label="Search the glossary">
        </label>
        <div class="glossary-status" data-glossary-status>${entries.length} terms</div>
        <div class="glossary-entries" data-glossary-list>
          ${glossaryListHtml(app, filterEntries(entries, query), { openTerm: term })}
        </div>
      </section>
    </div>
  `;

  return ui.openDrawer("Learn", content, {
    onMount: (overlay, close) => {
      const tabs = overlay.querySelectorAll("[data-learn-tab]");
      const panes = overlay.querySelectorAll("[data-learn-pane]");
      const input = overlay.querySelector("[data-glossary-search]");
      const list = overlay.querySelector("[data-glossary-list]");
      const status = overlay.querySelector("[data-glossary-status]");
      const showTab = (name) => {
        activeTab = name;
        tabs.forEach((tab) => {
          const active = tab.dataset.learnTab === name;
          tab.classList.toggle("active", active);
          tab.setAttribute("aria-selected", String(active));
        });
        panes.forEach((pane) => { pane.hidden = pane.dataset.learnPane !== name; });
        if (name === "glossary") setTimeout(() => input?.focus(), 40);
      };
      tabs.forEach((tab) => tab.addEventListener("click", () => showTab(tab.dataset.learnTab)));

      const refresh = () => {
        const filtered = filterEntries(entries, query);
        if (list) list.innerHTML = glossaryListHtml(app, filtered, { openTerm: term });
        if (status) status.textContent = query.trim()
          ? `${filtered.length} of ${entries.length} terms`
          : `${entries.length} terms`;
        list?.querySelectorAll("[data-learn-link]").forEach((link) => {
          link.addEventListener("click", () => close());
        });
      };
      input?.addEventListener("input", () => { query = input.value; refresh(); });
      refresh();

      bindDepthPicker(overlay, app, (next) => {
        const saved = overlay.querySelector("[data-depth-saved]");
        if (saved) saved.textContent = `Saved: ${depthLabel(next)}.`;
      });

      overlay.querySelector("[data-learn-tour]")?.addEventListener("click", () => {
        close();
        app.openTutorial(true);
      });
      overlay.querySelector("[data-learn-help]")?.addEventListener("click", () => {
        close();
        app.openHelp();
      });
      if (term) {
        overlay.querySelector(`[data-glossary-entry="${CSS.escape(term.toLowerCase())}"]`)?.setAttribute("open", "");
      }
      showTab(activeTab);
    },
  });
}

export function openGlossary(app, term) {
  return openLearn(app, { tab: "glossary", term: term || "" });
}
