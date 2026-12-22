// In-memory session config (no localStorage used anywhere)
const state = {
  owner: "",
  repo: "",
  branch: "main",
  path: "data.json",
  token: "",
  sha: null,
  data: { records: [], lastUpdated: null }
};

const el = (id) => document.getElementById(id);

function setStatus(message, type = "") {
  const statusEl = el("status");
  statusEl.textContent = message;
  statusEl.className = `status ${type}`.trim();
}

function getApiUrl() {
  return `https://api.github.com/repos/${state.owner}/${state.repo}/contents/${state.path}`;
}

function encodeBase64Unicode(str) {
  return btoa(unescape(encodeURIComponent(str)));
}

function decodeBase64Unicode(b64) {
  return decodeURIComponent(escape(atob(b64.replace(/\n/g, ""))));
}

async function loadFromGitHub() {
  const res = await fetch(`${getApiUrl()}?ref=${encodeURIComponent(state.branch)}`, {
    headers: {
      Authorization: `Bearer ${state.token}`,
      Accept: "application/vnd.github+json"
    }
  });

  if (!res.ok) {
    throw new Error(`GitHub load failed (${res.status}). Check repo name, branch, file path, and token.`);
  }

  const file = await res.json();
  state.sha = file.sha;
  const parsed = JSON.parse(decodeBase64Unicode(file.content));
  state.data = {
    records: Array.isArray(parsed.records) ? parsed.records : [],
    lastUpdated: parsed.lastUpdated || null
  };
}

async function saveToGitHub(commitMessage) {
  state.data.lastUpdated = new Date().toISOString();
  const content = encodeBase64Unicode(JSON.stringify(state.data, null, 2));

  const res = await fetch(getApiUrl(), {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${state.token}`,
      Accept: "application/vnd.github+json",
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      message: commitMessage,
      content,
      sha: state.sha,
      branch: state.branch
    })
  });

  if (!res.ok) {
    throw new Error(`GitHub save failed (${res.status}). Click Refresh and try again.`);
  }

  const result = await res.json();
  state.sha = result.content.sha;
}

function renderRecords() {
  const tbody = el("records-body");
  tbody.innerHTML = "";
  el("last-synced").textContent = state.data.lastUpdated
    ? new Date(state.data.lastUpdated).toLocaleString()
    : "Never";

  if (state.data.records.length === 0) {
    const tr = document.createElement("tr");
    tr.innerHTML = `<td colspan="5" style="color:#6b7280;">No records yet. Add one above.</td>`;
    tbody.appendChild(tr);
    return;
  }

  state.data.records.forEach((rec) => {
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td>${escapeHtml(rec.id)}</td>
      <td>${escapeHtml(rec.name)}</td>
      <td>${escapeHtml(rec.value)}</td>
      <td>${escapeHtml(new Date(rec.updatedAt).toLocaleString())}</td>
      <td><button class="danger" data-id="${escapeHtml(rec.id)}">Delete</button></td>
    `;
    tbody.appendChild(tr);
  });

  tbody.querySelectorAll("button.danger").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.dataset.id;
      try {
        setStatus("Deleting record...");
        await loadFromGitHub();
        state.data.records = state.data.records.filter((r) => r.id !== id);
        await saveToGitHub(`Delete record ${id}`);
        renderRecords();
        setStatus("Record deleted & synced to GitHub", "ok");
      } catch (err) {
        setStatus(err.message, "err");
      }
    });
  });
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

el("btn-connect").addEventListener("click", async () => {
  state.owner = el("owner").value.trim();
  state.repo = el("repo").value.trim();
  state.branch = el("branch").value.trim() || "main";
  state.path = el("path").value.trim() || "data.json";
  state.token = el("token").value.trim();

  if (!state.owner || !state.repo || !state.token) {
    setStatus("Please fill in owner, repository name, and token.", "err");
    return;
  }

  try {
    setStatus("Connecting to GitHub...");
    await loadFromGitHub();
    el("entry-section").hidden = false;
    el("data-section").hidden = false;
    renderRecords();
    setStatus("Connected & synced with GitHub", "ok");
  } catch (err) {
    setStatus(err.message, "err");
  }
});

el("btn-refresh").addEventListener("click", async () => {
  try {
    setStatus("Refreshing from GitHub...");
    await loadFromGitHub();
    renderRecords();
    setStatus("Refreshed latest data", "ok");
  } catch (err) {
    setStatus(err.message, "err");
  }
});

el("record-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = el("record-name").value.trim();
  const value = el("record-value").value.trim();
  if (!name || !value) return;

  try {
    setStatus("Saving to GitHub...");
    await loadFromGitHub();
    const newRecord = {
      id: Date.now().toString(36),
      name,
      value,
      updatedAt: new Date().toISOString()
    };
    state.data.records.push(newRecord);
    await saveToGitHub(`Add record: ${name}`);
    el("record-form").reset();
    renderRecords();
    setStatus("Saved directly to GitHub", "ok");
  } catch (err) {
    setStatus(err.message, "err");
  }
});
