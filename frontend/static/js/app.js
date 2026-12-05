const API = "/api";
const $ = (id) => document.getElementById(id);
let currentUser = null;

function showAlert(message, type = "info") {
  const area = $("alertArea");
  area.replaceChildren();
  const box = document.createElement("div");
  box.className = `alert alert-${type} alert-dismissible fade show`;
  box.setAttribute("role", "alert");
  box.textContent = message;
  const close = document.createElement("button");
  close.type = "button";
  close.className = "btn-close";
  close.setAttribute("data-bs-dismiss", "alert");
  close.setAttribute("aria-label", "Close");
  close.addEventListener("click", () => box.remove());
  box.appendChild(close);
  area.appendChild(box);
}

async function request(path, options = {}) {
  const response = await fetch(`${API}${path}`, {
    credentials: "same-origin",
    ...options,
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.detail || data.message || "Request failed.");
  return data;
}

function setAuthTab(tab) {
  const login = tab === "login";
  $("loginForm").classList.toggle("d-none", !login);
  $("registerForm").classList.toggle("d-none", login);
  $("loginTab").classList.toggle("active", login);
  $("registerTab").classList.toggle("active", !login);
}

function showDashboard(user) {
  currentUser = user;
  $("authView").classList.add("d-none");
  $("dashboardView").classList.remove("d-none");
  $("logoutBtn").classList.remove("d-none");
  $("currentUserLabel").textContent = user.name;
  $("roleBadge").textContent = user.role;
  $("dashboardTitle").textContent = `Hello, ${user.name}`;
  $("dashboardSubtitle").textContent = user.role === "admin"
    ? "Manage accounts, active sessions and university announcements."
    : user.role === "scolarite"
      ? "Publish official information and keep students informed."
      : "Your space for university news and announcements.";

  const admin = user.role === "admin";
  const publisher = admin || user.role === "scolarite";
  $("adminNav").classList.toggle("d-none", !admin);
  $("adminSessionsPanel").classList.toggle("d-none", !admin);
  $("adminLogsPanel").classList.add("d-none");
  $("adminUsersPanel").classList.add("d-none");
  $("adminAnnouncementsPanel").classList.toggle("d-none", admin);
  $("announcementComposer").classList.toggle("d-none", !publisher);
  loadAnnouncements();
  if (admin) {
    loadSessions();
    loadUsers();
    loadLogs();
  }
}

function showLogin() {
  currentUser = null;
  $("authView").classList.remove("d-none");
  $("dashboardView").classList.add("d-none");
  $("logoutBtn").classList.add("d-none");
  $("currentUserLabel").textContent = "";
}

function makeCell(value, className = "") {
  const td = document.createElement("td");
  td.textContent = value;
  if (className) td.className = className;
  return td;
}

async function loadSessions() {
  const body = $("sessionsTable");
  body.replaceChildren();
  try {
    const data = await request("/admin/sessions");
    if (!data.sessions.length) {
      const row = document.createElement("tr");
      const cell = makeCell("No active sessions.", "text-center text-secondary py-4");
      cell.colSpan = 7; row.appendChild(cell); body.appendChild(row);
    }
    data.sessions.forEach((session) => {
      const row = document.createElement("tr");
      row.append(makeCell(session.user_name), makeCell(session.user_email), makeCell(session.role));
      row.appendChild(makeCell(session.session_id.slice(0, 12) + "…", "font-monospace small"));
      row.appendChild(makeCell(new Date(session.created_at).toLocaleString()));
      row.appendChild(makeCell(session.ttl > 0 ? `${Math.floor(session.ttl / 60)}m ${session.ttl % 60}s` : "Expired"));
      const action = document.createElement("td");
      const button = document.createElement("button");
      button.className = "btn btn-sm btn-outline-danger";
      button.textContent = "Revoke";
      button.addEventListener("click", () => revokeSession(session.session_id));
      action.appendChild(button); row.appendChild(action); body.appendChild(row);
    });
    $("sessionsCount").textContent = `${data.count} active session(s)`;
  } catch (error) { body.appendChild(makeCell(error.message, "text-danger")); }
}

async function loadLogs() {
  const body = $("logsTable");
  body.replaceChildren();
  try {
    const data = await request("/admin/logs?limit=100");
    if (!data.logs.length) {
      const row = document.createElement("tr");
      const cell = makeCell("No activity has been recorded yet.", "text-center text-secondary py-4");
      cell.colSpan = 6; row.appendChild(cell); body.appendChild(row);
    }
    data.logs.forEach((entry) => {
      const row = document.createElement("tr");
      row.append(makeCell(new Date(entry.created_at).toLocaleString()));
      row.append(makeCell(entry.actor_email ? `${entry.actor_name} · ${entry.actor_email}` : entry.actor_name || "System"));
      row.append(makeCell(entry.actor_role || "—"));
      row.append(makeCell(entry.action.replaceAll("_", " ")));
      row.append(makeCell(entry.target_type ? `${entry.target_type}: ${entry.target_id || "—"}` : "—"));
      const details = entry.details && Object.keys(entry.details).length
        ? Object.entries(entry.details).map(([key, value]) => `${key}: ${String(value)}`).join(" · ")
        : "—";
      row.append(makeCell(details));
      body.appendChild(row);
    });
    $("logsCount").textContent = `Showing ${data.count} recent event(s).`;
  } catch (error) {
    const row = document.createElement("tr");
    const cell = makeCell(error.message, "text-danger");
    cell.colSpan = 6; row.appendChild(cell); body.appendChild(row);
  }
}

function showAdminView(view) {
  const views = {
    sessions: $("adminSessionsPanel"),
    announcements: $("adminAnnouncementsPanel"),
    logs: $("adminLogsPanel"),
  };
  Object.entries(views).forEach(([key, panel]) => panel.classList.toggle("d-none", key !== view));
  $("adminUsersPanel").classList.toggle("d-none", view !== "logs");
  document.querySelectorAll("[data-admin-view]").forEach((button) => {
    const active = button.dataset.adminView === view;
    button.classList.toggle("active", active);
    button.setAttribute("aria-current", active ? "page" : "false");
  });
  if (view === "sessions") loadSessions();
  if (view === "announcements") loadAnnouncements();
  if (view === "logs") { loadLogs(); loadUsers(); }
}

async function revokeSession(id) {
  if (!confirm("Revoke this session? The user will be logged out.")) return;
  try {
    await request(`/admin/sessions/${encodeURIComponent(id)}`, { method: "DELETE" });
    showAlert("Session revoked successfully.", "success");
    loadSessions();
  } catch (error) { showAlert(error.message, "danger"); }
}

async function loadUsers() {
  const body = $("usersTable"); body.replaceChildren();
  try {
    const data = await request("/admin/users");
    data.users.forEach((user) => {
      const row = document.createElement("tr");
      row.append(makeCell(user.name), makeCell(user.email), makeCell(user.role));
      const roleCell = document.createElement("td");
      const select = document.createElement("select");
      select.className = "form-select form-select-sm";
      ["student", "scolarite", "admin"].forEach((role) => {
        const option = document.createElement("option");
        option.value = role; option.textContent = role; option.selected = role === user.role;
        select.appendChild(option);
      });
      select.addEventListener("change", async () => {
        try {
          await request(`/admin/users/${encodeURIComponent(user.id)}/role`, {
            method: "PATCH", body: JSON.stringify({ role: select.value }),
          });
          showAlert("Role updated. The account must log in again.", "success");
          loadUsers(); loadSessions();
        } catch (error) { showAlert(error.message, "danger"); loadUsers(); }
      });
      roleCell.appendChild(select); row.appendChild(roleCell);

      const statusCell = document.createElement("td");
      const disable = document.createElement("button");
      disable.className = "btn btn-sm btn-outline-warning";
      disable.textContent = "Disable account";
      disable.addEventListener("click", async () => {
        if (!confirm(`Disable ${user.email}?`)) return;
        try {
          await request(`/admin/users/${encodeURIComponent(user.id)}/status?disabled=true`, { method: "PATCH" });
          showAlert("Account disabled.", "success"); loadUsers(); loadSessions();
        } catch (error) { showAlert(error.message, "danger"); }
      });
      statusCell.appendChild(disable); row.appendChild(statusCell); body.appendChild(row);
    });
  } catch (error) { body.appendChild(makeCell(error.message, "text-danger")); }
}

async function loadAnnouncements() {
  const list = $("announcementsList"); list.replaceChildren();
  try {
    const data = await request("/announcements");
    if (!data.announcements.length) {
      const empty = document.createElement("p"); empty.className = "text-secondary mb-0";
      empty.textContent = "No announcements have been published yet."; list.appendChild(empty); return;
    }
    data.announcements.forEach((item) => {
      const article = document.createElement("article"); article.className = "announcement-item";
      const heading = document.createElement("div"); heading.className = "d-flex flex-wrap justify-content-between gap-2";
      const title = document.createElement("h3"); title.className = "h6 fw-bold mb-1"; title.textContent = item.title;
      const date = document.createElement("span"); date.className = "small text-secondary"; date.textContent = new Date(item.created_at).toLocaleString();
      heading.append(title, date);
      const content = document.createElement("p"); content.className = "announcement-content mb-2"; content.textContent = item.content;
      const meta = document.createElement("div"); meta.className = "small text-secondary"; meta.textContent = `Published by ${item.author} · ${item.audience === "all" ? "All users" : "Students"}`;
      article.append(heading, content, meta);
      if (currentUser && ["admin", "scolarite"].includes(currentUser.role)) {
        const actions = document.createElement("div"); actions.className = "d-flex gap-2 mt-3";
        const edit = document.createElement("button"); edit.className = "btn btn-sm btn-outline-primary";
        edit.textContent = "Edit"; edit.addEventListener("click", async () => {
          const titleValue = prompt("Edit announcement title:", item.title);
          if (titleValue === null) return;
          const contentValue = prompt("Edit announcement message:", item.content);
          if (contentValue === null) return;
          const audienceValue = prompt("Audience: enter 'students' or 'all'.", item.audience);
          if (audienceValue === null) return;
          if (!["students", "all"].includes(audienceValue.trim())) {
            showAlert("Audience must be 'students' or 'all'.", "warning"); return;
          }
          try {
            await request(`/announcements/${encodeURIComponent(item.id)}`, {
              method: "PUT",
              body: JSON.stringify({ title: titleValue.trim(), content: contentValue.trim(), audience: audienceValue.trim() }),
            });
            showAlert("Announcement updated.", "success"); loadAnnouncements();
          } catch (error) { showAlert(error.message, "danger"); }
        });
        const del = document.createElement("button"); del.className = "btn btn-sm btn-outline-danger";
        del.textContent = "Delete"; del.addEventListener("click", async () => {
          if (!confirm("Delete this announcement?")) return;
          try { await request(`/announcements/${encodeURIComponent(item.id)}`, { method: "DELETE" }); showAlert("Announcement deleted.", "success"); loadAnnouncements(); }
          catch (error) { showAlert(error.message, "danger"); }
        });
        actions.append(edit, del); article.appendChild(actions);
      }
      list.appendChild(article);
    });
  } catch (error) { const p = document.createElement("p"); p.className = "text-danger"; p.textContent = error.message; list.appendChild(p); }
}

$("loginTab").addEventListener("click", () => setAuthTab("login"));
$("registerTab").addEventListener("click", () => setAuthTab("register"));

$("loginForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    const data = await request("/auth/login", {
      method: "POST",
      body: JSON.stringify({ email: $("loginEmail").value.trim(), password: $("loginPassword").value }),
    });
    showDashboard(data.user); showAlert("Welcome back.", "success");
  } catch (error) { showAlert(error.message, "danger"); }
});

$("registerForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    const data = await request("/auth/register", {
      method: "POST",
      body: JSON.stringify({
        name: $("registerName").value.trim(),
        email: $("registerEmail").value.trim(),
        password: $("registerPassword").value,
      }),
    });
    showAlert(data.message, "success"); setAuthTab("login");
    $("loginEmail").value = $("registerEmail").value.trim();
    $("registerForm").reset();
  } catch (error) { showAlert(error.message, "danger"); }
});

$("logoutBtn").addEventListener("click", async () => {
  try { await request("/auth/logout", { method: "POST" }); }
  catch (error) { showAlert(error.message, "warning"); }
  showLogin(); setAuthTab("login");
});
$("refreshSessionsBtn").addEventListener("click", loadSessions);
$("refreshAnnouncementsBtn").addEventListener("click", loadAnnouncements);
$("refreshLogsBtn").addEventListener("click", loadLogs);
document.querySelectorAll("[data-admin-view]").forEach((button) => {
  button.addEventListener("click", () => showAdminView(button.dataset.adminView));
});

$("announcementForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    await request("/announcements", {
      method: "POST",
      body: JSON.stringify({
        title: $("announcementTitle").value.trim(),
        content: $("announcementContent").value.trim(),
        audience: $("announcementAudience").value,
      }),
    });
    $("announcementForm").reset();
    showAlert("Announcement published.", "success");
    loadAnnouncements();
  } catch (error) { showAlert(error.message, "danger"); }
});

(async function init() {
  try {
    const data = await request("/auth/me");
    showDashboard(data.user);
  } catch {
    showLogin();
    checkHealth();
  }
})();

async function checkHealth() {
  try { await request("/health"); }
  catch { showAlert("Database connection is not ready. Check MongoDB and Redis.", "warning"); }
}


const translations = {
  "University Portal": "Portail universitaire",
  "Welcome to your university portal": "Bienvenue sur votre portail universitaire",
  "Sign in to access your university information.": "Connectez-vous pour accéder aux informations de votre université.",
  "Login": "Connexion",
  "Student registration": "Inscription étudiant",
  "Email": "E-mail",
  "Password": "Mot de passe",
  "Sign in": "Se connecter",
  "Full name": "Nom complet",
  "University email": "E-mail universitaire",
  "At least 10 characters. New registrations receive the Student role.": "Au moins 10 caractères. Les nouveaux comptes reçoivent le rôle Étudiant.",
  "Create student account": "Créer un compte étudiant",
  "UNIVERSITY SPACE": "ESPACE UNIVERSITAIRE",
  "Dashboard": "Tableau de bord",
  "Session management": "Gestion des sessions",
  "Scolarité publications": "Publications de la scolarité",
  "User activity logs": "Journal d'activité",
  "Active sessions": "Sessions actives",
  "Review signed-in users and revoke a session immediately.": "Consultez les utilisateurs connectés et révoquez immédiatement une session.",
  "Refresh": "Actualiser",
  "User": "Utilisateur",
  "Role": "Rôle",
  "Session": "Session",
  "Created": "Créée le",
  "Expires in": "Expire dans",
  "No active sessions.": "Aucune session active.",
  "Expired": "Expirée",
  "Revoke": "Révoquer",
  "User activity logs": "Journal d'activité des utilisateurs",
  "Recent sign-ins, account changes, session actions and publication activity.": "Connexions récentes, modifications de comptes, actions sur les sessions et publications.",
  "Refresh logs": "Actualiser le journal",
  "Date": "Date",
  "Actor": "Auteur",
  "Action": "Action",
  "Target": "Cible",
  "Details": "Détails",
  "No activity has been recorded yet.": "Aucune activité enregistrée pour le moment.",
  "User management": "Gestion des utilisateurs",
  "Assign the Scolarité role or disable an account.": "Attribuez le rôle Scolarité ou désactivez un compte.",
  "Name": "Nom",
  "Current role": "Rôle actuel",
  "Change role": "Modifier le rôle",
  "Account": "Compte",
  "Disable account": "Désactiver le compte",
  "Publish a university announcement": "Publier une annonce universitaire",
  "Title": "Titre",
  "Message": "Message",
  "Students": "Étudiants",
  "All portal users": "Tous les utilisateurs du portail",
  "Publish announcement": "Publier l'annonce",
  "University announcements": "Annonces universitaires",
  "Latest news and information from your university.": "Actualités et informations récentes de votre université.",
  "Loading announcements…": "Chargement des annonces…",
  "No announcements have been published yet.": "Aucune annonce n'a encore été publiée.",
  "All users": "Tous les utilisateurs",
  "Edit": "Modifier",
  "Delete": "Supprimer",
  "Log out": "Déconnexion",
  "student": "étudiant",
  "scolarite": "scolarité",
  "admin": "administrateur",
  "Expired": "Expirée"
};

function translateText(value) {
  const text = value.trim();
  if (!text) return value;
  if (translations[text]) return value.replace(text, translations[text]);
  let match = text.match(/^Hello, (.+)$/);
  if (match) return value.replace(text, `Bonjour, ${match[1]}`);
  match = text.match(/^(.+) active session\(s\)$/);
  if (match) return value.replace(text, `${match[1]} session(s) active(s)`);
  match = text.match(/^Showing (\d+) recent event\(s\)\.$/);
  if (match) return value.replace(text, `Affichage de ${match[1]} événement(s) récent(s).`);
  match = text.match(/^(\d+)m (\d+)s$/);
  if (match) return value.replace(text, `${match[1]} min ${match[2]} s`);
  return value;
}

function applyLanguage(language) {
  const french = language === "fr";
  document.documentElement.lang = french ? "fr" : "en";
  document.documentElement.dir = "ltr";
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    if (french) {
      if (!node.__englishText) node.__englishText = node.nodeValue;
      node.nodeValue = translateText(node.__englishText);
    } else if (node.__englishText) {
      node.nodeValue = node.__englishText;
    }
  }
  const toggle = $("languageToggle");
  if (toggle) {
    if (toggle.firstChild) toggle.firstChild.nodeValue = french ? "EN" : "FR";
    else toggle.appendChild(document.createTextNode(french ? "EN" : "FR"));
    toggle.title = french ? "English" : "Français";
    toggle.setAttribute("aria-label", french ? "Switch language to English" : "Passer en français");
  }
  document.title = french ? "Portail universitaire" : "University Portal";
  window.currentLanguage = language;
}

const languageObserver = new MutationObserver(() => {
  if (window.currentLanguage === "fr") applyLanguage("fr");
});
languageObserver.observe(document.body, { childList: true, subtree: true });


$("languageToggle").addEventListener("click", () => {
  const nextLanguage = window.currentLanguage === "fr" ? "en" : "fr";
  applyLanguage(nextLanguage);
});
applyLanguage("en");
