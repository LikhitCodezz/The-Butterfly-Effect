/** Thin client for the local FastAPI server. */

async function request(path, options = {}) {
  const response = await fetch(path, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    try {
      const body = await response.json();
      if (typeof body.detail === "string") message = body.detail;
      else if (Array.isArray(body.detail)) message = body.detail.map((d) => d.msg).join("; ");
    } catch {
      /* keep the generic message */
    }
    throw new Error(message);
  }
  if (response.status === 204) return null;
  return response.json();
}

export const api = {
  health: () => request("/api/health"),
  experiments: () => request("/api/experiments"),
  experiment: (id) => request(`/api/experiments/${encodeURIComponent(id)}`),
  presets: () => request("/api/presets"),
  explanations: () => request("/api/explanations"),
  daily: (date) => request(`/api/daily${date ? `?date=${date}` : ""}`),
  system: () => request("/api/system"),

  archive: {
    list: (params = {}) => {
      const query = new URLSearchParams();
      Object.entries(params).forEach(([key, value]) => {
        if (value !== undefined && value !== null && value !== "") query.set(key, value);
      });
      return request(`/api/archive?${query.toString()}`);
    },
    create: (payload) => request("/api/archive", { method: "POST", body: JSON.stringify(payload) }),
    remove: (id) => request(`/api/archive/${id}`, { method: "DELETE" }),
    clear: () => request("/api/archive/clear?confirm=true", { method: "POST" }),
    reproduce: (id) => request(`/api/archive/${id}/reproduce`, { method: "POST" }),
    exportUrl: "/api/archive/export",
    import: (payload) => request("/api/archive/import", { method: "POST", body: JSON.stringify(payload) }),
  },

  butterfly: {
    interventions: (experiment) => request(`/api/butterfly/interventions?experiment=${encodeURIComponent(experiment)}`),
    compare: (payload) => request("/api/butterfly/compare", { method: "POST", body: JSON.stringify(payload) }),
    outcomes: () => request("/api/butterfly/outcomes"),
  },
  random: (seed) => request("/api/random", { method: "POST", body: JSON.stringify({ seed }) }),

  sessions: {
    snapshot: (sessionId, payload) => request(`/api/sessions/${sessionId}/snapshot`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  },

  discovery: {
    options: () => request("/api/discovery/options"),
    start: (payload) => request("/api/discovery/jobs", { method: "POST", body: JSON.stringify(payload) }),
    poll: (id) => request(`/api/discovery/jobs/${id}`),
    cancel: (id) => request(`/api/discovery/jobs/${id}/cancel`, { method: "POST" }),
  },
};

export async function downloadArchive() {
  const response = await fetch(api.archive.exportUrl);
  if (!response.ok) throw new Error("Could not export the archive.");
  const blob = await response.blob();
  const stamp = new Date().toISOString().slice(0, 10);
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `butterfly-archive-${stamp}.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
