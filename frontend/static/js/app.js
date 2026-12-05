const API = "/api";

const alertArea = document.getElementById("alertArea");
const sessionsTable = document.getElementById("sessionsTable");
const sessionCount = document.getElementById("sessionCount");
const connectionStatus = document.getElementById("connectionStatus");

function showAlert(message, type = "info") {
  alertArea.innerHTML = "";
  const alert = document.createElement("div");
  alert.className = `alert alert-${type} alert-dismissible fade show`;
  alert.setAttribute("role", "alert");
  alert.textContent = message;
  const close = document.createElement("button");
  close.type = "button";
  close.className = "btn-close";
  close.setAttribute("data-bs-dismiss", "alert");
  close.setAttribute("aria-label", "Close");
  alert.appendChild(close);
  alertArea.appendChild(alert);
}

async function request(path, options = {}) {
  const response = await fetch(`${API}${path}`, {
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.detail || "The request failed.");
  }
  return data;
}

async function checkHealth() {
  try {
    await request("/health");
    connectionStatus.textContent = "Redis connected";
    connectionStatus.className = "badge text-bg-success";
  } catch {
    connectionStatus.textContent = "Redis unavailable";
    connectionStatus.className = "badge text-bg-danger";
  }
}

function makeCell(text, className = "") {
  const cell = document.createElement("td");
  cell.textContent = text;
  if (className) cell.className = className;
  return cell;
}

async function loadSessions() {
  sessionsTable.replaceChildren();
  try {
    const data = await request("/sessions");
    if (data.sessions.length === 0) {
      sessionsTable.appendChild(makeCell("No active sessions yet.", "text-center text-secondary py-4"));
      sessionsTable.firstChild.colSpan = 4;
    } else {
      data.sessions.forEach((session) => {
        const row = document.createElement("tr");
        row.appendChild(makeCell(session.user_id || "—"));
        const idCell = makeCell(session.session_id || "");
        idCell.className = "font-monospace small session-id";
        idCell.title = session.session_id || "";
        row.appendChild(idCell);
        row.appendChild(makeCell(session.ttl >= 0 ? `${session.ttl}s` : "No expiry"));

        const actions = document.createElement("td");
        actions.className = "text-nowrap";

        const checkButton = document.createElement("button");
        checkButton.className = "btn btn-sm btn-outline-primary me-1";
        checkButton.textContent = "Check";
        checkButton.addEventListener("click", () => checkSession(session.session_id));

        const refreshButton = document.createElement("button");
        refreshButton.className = "btn btn-sm btn-outline-success me-1";
        refreshButton.textContent = "Extend";
        refreshButton.addEventListener("click", () => refreshSession(session.session_id));

        const deleteButton = document.createElement("button");
        deleteButton.className = "btn btn-sm btn-outline-danger";
        deleteButton.textContent = "Delete";
        deleteButton.addEventListener("click", () => deleteSession(session.session_id));

        actions.append(checkButton, refreshButton, deleteButton);
        row.appendChild(actions);
        sessionsTable.appendChild(row);
      });
    }
    sessionCount.textContent = `${data.count} active session(s)`;
  } catch (error) {
    sessionsTable.appendChild(makeCell(error.message, "text-danger text-center py-4"));
    sessionsTable.firstChild.colSpan = 4;
    sessionCount.textContent = "Unable to load sessions";
  }
}

async function checkSession(sessionId) {
  try {
    const data = await request(`/sessions/${encodeURIComponent(sessionId)}`);
    const result = document.getElementById("checkResult");
    result.classList.remove("d-none");
    result.textContent = JSON.stringify(data, null, 2);
    document.getElementById("sessionIdCheck").value = sessionId;
  } catch (error) {
    showAlert(error.message, "danger");
  }
}

async function refreshSession(sessionId) {
  const value = window.prompt("New expiration in seconds (5–86400):", "300");
  if (value === null) return;
  const ttl = Number(value);
  if (!Number.isInteger(ttl) || ttl < 5 || ttl > 86400) {
    showAlert("Enter a whole number between 5 and 86400.", "warning");
    return;
  }
  try {
    await request(`/sessions/${encodeURIComponent(sessionId)}/refresh`, {
      method: "POST",
      body: JSON.stringify({ ttl_seconds: ttl }),
    });
    showAlert("Session expiration extended.", "success");
    await loadSessions();
  } catch (error) {
    showAlert(error.message, "danger");
  }
}

async function deleteSession(sessionId) {
  if (!window.confirm("Delete this session?")) return;
  try {
    await request(`/sessions/${encodeURIComponent(sessionId)}`, { method: "DELETE" });
    showAlert("Session deleted.", "success");
    await loadSessions();
  } catch (error) {
    showAlert(error.message, "danger");
  }
}

document.getElementById("createSessionForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const userId = document.getElementById("userId").value.trim();
  const ttl = Number(document.getElementById("ttlSeconds").value);
  try {
    const data = await request("/sessions", {
      method: "POST",
      body: JSON.stringify({ user_id: userId, ttl_seconds: ttl }),
    });
    document.getElementById("sessionIdCheck").value = data.session_id;
    showAlert(`Session created. ID: ${data.session_id}`, "success");
    await loadSessions();
    await checkSession(data.session_id);
  } catch (error) {
    showAlert(error.message, "danger");
  }
});

document.getElementById("checkSessionForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const sessionId = document.getElementById("sessionIdCheck").value.trim();
  if (sessionId) await checkSession(sessionId);
});

document.getElementById("refreshListBtn").addEventListener("click", loadSessions);

checkHealth();
loadSessions();
