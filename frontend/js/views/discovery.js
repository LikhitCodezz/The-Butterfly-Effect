/** Discovery engine UI: real parameter sweeps with progress, results and reproduction. */

import { api } from "../api.js";
import { icon } from "../icons.js";
import * as ui from "../ui.js";
import { hydrate, previewCanvas, setPending } from "./common.js";

export async function mountDiscovery(root, ctx) {
  const { app, data } = ctx;
  ui.setAccent("violet");
  const experiments = data.experiments;
  const options = await api.discovery.options();
  let budget = "standard";
  let jobId = null;
  let timer = null;
  let destroyed = false;
  let lastResults = [];
  let lastJob = null;
  let announced = false;

  root.innerHTML = `
    <div class="view-scroll"><div class="page page-wide">
      <div class="section-head">
        <div>
          <span class="eyebrow">Discovery engine</span>
          <h1 style="font-size:clamp(32px,4vw,52px)">Let the engine look for you.</h1>
          <p class="lede" style="margin-top:12px;max-width:68ch">
            A search generates valid configurations, runs each one for real, measures what happens and ranks the results.
            Every candidate is reproducible from its stored seed and parameters.
          </p>
        </div>
        <div class="hero-actions" style="margin:0">
          <a class="btn btn-ghost" href="#/archive">${icon("layers", 15)} Discovered archive</a>
        </div>
      </div>

      <div class="discovery-layout">
        <aside class="panel-card">
          <div class="panel-card-head"><h3>New search</h3><span class="chip">local</span></div>
          <div class="panel-card-body">
            <div class="discovery-form">
              <div class="field">
                <label for="scan-experiment">Experiment</label>
                <select id="scan-experiment">
                  ${experiments.map((exp) => `<option value="${exp.id}" ${exp.id === "life" ? "selected" : ""}>${ui.escapeHtml(exp.name)}</option>`).join("")}
                </select>
              </div>
              <div class="field">
                <label for="scan-budget">Budget</label>
                <select id="scan-budget">
                  ${Object.entries(options.budgets).map(([key, entry]) => `<option value="${key}" ${key === "standard" ? "selected" : ""}>${ui.escapeHtml(entry.label)} · ${entry.runs} runs</option>`).join("")}
                </select>
              </div>
              <div class="field">
                <label for="scan-runs">Runs (optional)</label>
                <input id="scan-runs" type="number" min="2" max="40" step="1" placeholder="Use the budget default">
              </div>
              <div class="field">
                <label for="scan-seed">Seed (optional)</label>
                <input id="scan-seed" type="number" min="0" max="4294967295" step="1" placeholder="Random, but recorded">
              </div>
              <button class="btn btn-primary" id="scan-start">${icon("sparkles", 15)} Start search</button>
              <div id="scan-progress"></div>
              <div class="discovery-note">${ui.escapeHtml(options.disclaimer)}</div>
            </div>
          </div>
        </aside>

        <section>
          <div class="panel-card">
            <div class="panel-card-head"><h3>Discoveries</h3><span class="chip" id="scan-count">no search yet</span></div>
            <div class="panel-card-body" id="scan-results">
              <div class="empty-state">${icon("sparkles", 26)}<h3>The engine has not run yet</h3><p>Choose an experiment and start a search. Results appear here as each real simulation finishes.</p></div>
            </div>
          </div>
          <div class="panel-card" style="margin-top:16px">
            <div class="panel-card-head"><h3>How this works</h3></div>
            <div class="panel-card-body">
              <div class="idea-grid">
                <div class="idea"><span class="num">01 / SAMPLE</span><h3>Generate candidates</h3><p>Valid configurations are drawn from the experiment's own parameter ranges, seeded by the search seed.</p></div>
                <div class="idea"><span class="num">02 / RUN</span><h3>Measure behaviour</h3><p>Each candidate is actually integrated for the budget's step count. Metrics are computed from the live state, never estimated.</p></div>
                <div class="idea"><span class="num">03 / RANK</span><h3>Combine the evidence</h3><p>Normalised measurements are weighted into an exploratory interest score. The breakdown for each result shows exactly what contributed.</p></div>
              </div>
            </div>
          </div>
        </section>
      </div>
    </div></div>
  `;

  const startButton = root.querySelector("#scan-start");
  const progress = root.querySelector("#scan-progress");
  const resultsBox = root.querySelector("#scan-results");
  const countChip = root.querySelector("#scan-count");

  function renderProgress(job) {
    if (!job) {
      progress.innerHTML = "";
      return;
    }
    const statusText = {
      queued: "queued", running: "running", done: "complete", cancelled: "cancelled", error: "failed",
    }[job.status] || job.status;
    progress.innerHTML = `
      <div class="scan-progress">
        <div class="scan-meta"><span>${statusText} · run ${job.runs_done}/${job.runs_total}</span><span>${job.elapsed.toFixed(1)} s</span></div>
        <div class="progress-track"><div class="progress-fill" style="width:${Math.round((job.progress || 0) * 100)}%"></div></div>
        <div class="scan-meta" style="margin:8px 0 0"><span class="mono">seed ${job.seed}</span><span>${job.run_steps} steps/run</span></div>
        ${job.status === "running" || job.status === "queued" ? `<button class="btn btn-sm btn-ghost" id="scan-cancel" style="width:100%;margin-top:10px">Cancel search</button>` : ""}
        ${job.events?.length ? `<p class="tiny muted" style="margin-top:8px;line-height:1.5">${ui.escapeHtml(job.events[job.events.length - 1].message)}</p>` : ""}
        ${job.error ? `<p class="tiny" style="color:var(--danger);margin-top:6px">${ui.escapeHtml(job.error)}</p>` : ""}
      </div>`;
    progress.querySelector("#scan-cancel")?.addEventListener("click", async () => {
      try {
        await api.discovery.cancel(job.id);
        poll();
      } catch (error) {
        ui.toast(error.message, "error");
      }
    });
  }

  function renderResults(job) {
    lastJob = job;
    lastResults = job.results || [];
    countChip.textContent = `${lastResults.length} ranked · ${job.status}`;
    if (!lastResults.length) {
      resultsBox.innerHTML = job.status === "error"
        ? `<div class="error-box"><strong>The search stopped.</strong><span>${ui.escapeHtml(job.error || "Unknown error")}</span></div>`
        : `<div class="empty-state">${icon("sparkles", 26)}<h3>${job.status === "cancelled" ? "Search cancelled" : "No candidates finished yet"}</h3><p>${job.status === "cancelled" ? "The runs completed before cancellation are listed when available." : "Each run takes a few seconds; results appear as they finish."}</p></div>`;
      return;
    }
    resultsBox.innerHTML = `
      <div class="result-list">
        ${lastResults.map((result) => `
          <div class="result-card">
            <div class="result-thumb">${previewCanvas(result.preview, { w: 192, h: 144, alt: result.title })}</div>
            <div class="result-main">
              <div class="result-title">
                <h4>${ui.escapeHtml(result.title)}</h4>
                <span class="score-pill">interest <b>${Number(result.score).toFixed(0)}</b></span>
              </div>
              <div class="result-detail">${ui.escapeHtml(result.detail)}</div>
              <div class="result-tags">
                <span class="chip">${ui.escapeHtml(result.family || "candidate")}</span>
                <span class="chip">gen ${ui.formatNumber(result.generation)}</span>
                <span class="chip">${ui.formatNumber(result.elapsed_ms)} ms</span>
                <span class="chip">seed ${result.seed ?? "—"}</span>
              </div>
              <div class="breakdown" aria-label="Score contributions">
                ${(result.breakdown || []).map((part) => `<span title="${ui.escapeHtml(part.label)}: ${(part.value * 100).toFixed(0)}% (weight ${Math.round(part.weight * 100)}%)"><i style="--v:${Math.round(part.value * 100)}%"></i></span>`).join("")}
              </div>
            </div>
            <div class="result-actions">
              <button class="btn btn-sm btn-primary" data-open="${result.id}">Open ${icon("arrow", 13)}</button>
              <a class="btn btn-sm btn-ghost" href="#/archive">Archive</a>
            </div>
          </div>
        `).join("")}
      </div>
      ${job.archived?.length ? `<div class="discovery-note" style="margin-top:14px">${job.archived.length} top candidates were archived automatically. <a href="#/archive">Open the archive →</a></div>` : ""}
    `;
    hydrate(resultsBox);
    resultsBox.querySelectorAll("[data-open]").forEach((button) => {
      button.addEventListener("click", () => {
        const result = lastResults.find((item) => item.id === button.dataset.open);
        if (!result) return;
        setPending({ experiment: job.experiment, config: result.config });
        location.hash = `#/lab/${job.experiment}`;
      });
    });
  }

  async function poll() {
    if (!jobId || destroyed) return;
    try {
      const job = await api.discovery.poll(jobId);
      renderProgress(job);
      renderResults(job);
      if (job.status === "done" || job.status === "cancelled" || job.status === "error") {
        if (job.status === "done" && !announced) {
          announced = true;
          ui.toast(`Search complete · ${job.runs_done} candidates measured`);
        } else if (job.status === "cancelled" && !announced) {
          announced = true;
          ui.toast("Search cancelled");
        } else if (job.status === "error" && !announced) {
          announced = true;
          ui.toast(job.error || "The search failed", "error");
        }
        startButton.disabled = false;
        return;
      }
      timer = setTimeout(poll, 600);
    } catch (error) {
      ui.toast(`Could not read the search: ${error.message}`, "error");
      startButton.disabled = false;
    }
  }

  startButton.addEventListener("click", async () => {
    if (jobId) return;
    const experiment = root.querySelector("#scan-experiment").value;
    const runsRaw = root.querySelector("#scan-runs").value.trim();
    const seedRaw = root.querySelector("#scan-seed").value.trim();
    const payload = { experiment, budget };
    if (runsRaw) payload.runs = Number(runsRaw);
    if (seedRaw) payload.seed = Number(seedRaw);
    startButton.disabled = true;
    announced = false;
    try {
      const job = await api.discovery.start(payload);
      jobId = job.id;
      lastResults = [];
      renderProgress({ ...job, elapsed: 0 });
      renderResults({ ...job, results: [] });
      poll();
    } catch (error) {
      startButton.disabled = false;
      ui.toast(error.message, "error");
    }
  });

  root.querySelector("#scan-budget").addEventListener("change", (event) => {
    budget = event.target.value;
  });

  return () => {
    destroyed = true;
    if (timer) clearTimeout(timer);
  };
}
